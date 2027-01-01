use crate::messages::INTERNAL_REPORT;
use crate::plugin_approval::{
    app_for, extension_setting, open_extension, plugin_source, requested, well_formed, Access,
    OpenApp, Permission, Session, PERMISSIONS, RETIRED,
};
use std::path::{Path, PathBuf};

const READ: Permission = Permission::SheetRead;

fn scope() -> PathBuf {
    PathBuf::from("/test/manuscript.gm")
}

/// A session with one channel of `one.js` whose `sheet.read` of `scope()`
/// was answered with `allow`.
fn decided(allow: bool) -> (Session, String) {
    let mut session = Session::default();
    let a = session.open("one.js", "source").unwrap().channel;
    let _waiting = session.request(&a, READ, scope()).unwrap();
    session
        .reply(&session.prompt().unwrap().id, allow, true)
        .unwrap();
    (session, a)
}

#[test]
fn adr0120_i1_pending_requests_are_grouped_and_cannot_be_used() {
    let mut session = Session::default();
    let a = session.open("one.js", "source").unwrap().channel;
    let b = session.open("one.js", "source").unwrap().channel;
    let Access::Waiting(mut first) = session.request(&a, READ, scope()).unwrap() else {
        panic!("expected prompt")
    };
    let prompt = session.prompt().unwrap();
    let Access::Waiting(mut second) = session.request(&b, READ, scope()).unwrap() else {
        panic!("expected same prompt")
    };
    assert_eq!(session.prompt().unwrap().id, prompt.id);
    assert!(!session.allows(&a, READ, &scope(), &prompt.id));
    assert!(session.issue(&a, READ, &scope()).unwrap().is_none());
    session.reply(&prompt.id, true, true).unwrap();
    assert!(first.try_recv().is_ok());
    assert!(second.try_recv().is_ok());
    let grant = session.issue(&a, READ, &scope()).unwrap().unwrap();
    assert!(session.allows(&a, READ, &scope(), &grant));
    assert!(!session.allows(&b, READ, &scope(), &grant));
    assert!(session.prompt().is_none());
}

#[test]
fn adr0120_i2_only_the_visible_live_prompt_can_be_answered() {
    let mut session = Session::default();
    let a = session.open("one.js", "source").unwrap().channel;
    let b = session.open("two.js", "source").unwrap().channel;
    let Access::Waiting(mut first) = session.request(&a, READ, scope()).unwrap() else {
        panic!("expected prompt")
    };
    let former = session.prompt().unwrap().id;
    let Access::Waiting(mut second) = session.request(&b, READ, scope()).unwrap() else {
        panic!("expected queue")
    };
    assert_eq!(session.prompt().unwrap().id, former);
    session.close(&a);
    assert!(first.try_recv().is_err());
    assert!(session.reply(&former, true, true).is_err());
    let next = session.prompt().unwrap().id;
    session.reply(&next, true, false).unwrap();
    assert!(second.try_recv().is_ok());
    assert!(session.issue(&b, READ, &scope()).unwrap().is_none());
    assert!(session.decisions().is_empty());
}

#[test]
fn adr0120_i3_reuse_binds_the_loaded_source_name_and_scope() {
    let (mut session, a) = decided(true);
    let same = session.open("one.js", "source").unwrap().channel;
    assert!(matches!(
        session.request(&same, READ, scope()).unwrap(),
        Access::Decided(Some(_))
    ));
    let changed = session.open("one.js", "changed").unwrap().channel;
    let renamed = session.open("two.js", "source").unwrap().channel;
    assert!(matches!(
        session.request(&changed, READ, scope()).unwrap(),
        Access::Waiting(_)
    ));
    assert!(matches!(
        session.request(&renamed, READ, scope()).unwrap(),
        Access::Waiting(_)
    ));
    assert!(matches!(
        session
            .request(&a, READ, PathBuf::from("/test/other.gm"))
            .unwrap(),
        Access::Waiting(_)
    ));
}

#[test]
fn adr0120_i4_new_process_state_forgets_approvals_denials_and_grants() {
    let mut first = Session::default();
    let a = first.open("one.js", "source").unwrap().channel;
    let rejected = Path::new("/test/rejected.gm");
    for (path, allow) in [(scope(), true), (rejected.into(), false)] {
        let _waiting = first.request(&a, READ, path).unwrap();
        first
            .reply(&first.prompt().unwrap().id, allow, true)
            .unwrap();
    }
    assert!(matches!(
        first.request(&a, READ, rejected.into()).unwrap(),
        Access::Decided(None)
    ));
    let grant = first.issue(&a, READ, &scope()).unwrap().unwrap();
    let mut restarted = Session::default();
    let a = restarted.open("one.js", "source").unwrap().channel;
    assert!(restarted.decisions().is_empty());
    assert!(!restarted.allows(&a, READ, &scope(), &grant));
    assert!(matches!(
        restarted.request(&a, READ, scope()).unwrap(),
        Access::Waiting(_)
    ));
    assert!(matches!(
        restarted.request(&a, READ, rejected.into()).unwrap(),
        Access::Waiting(_)
    ));
}

#[test]
fn adr0120_i5_forgetting_an_approval_invalidates_all_related_grants() {
    let mut session = Session::default();
    let a = session.open("one.js", "source").unwrap().channel;
    let b = session.open("one.js", "source").unwrap().channel;
    let _waiting = session.request(&a, READ, scope()).unwrap();
    let prompt = session.prompt().unwrap().id;
    session.reply(&prompt, true, true).unwrap();
    let first = session.issue(&a, READ, &scope()).unwrap().unwrap();
    let second = session.issue(&b, READ, &scope()).unwrap().unwrap();
    assert_eq!(session.forget(&prompt).as_deref(), Some("one.js"));
    assert!(!session.allows(&a, READ, &scope(), &first));
    assert!(!session.allows(&b, READ, &scope(), &second));
    assert!(matches!(
        session.request(&b, READ, scope()).unwrap(),
        Access::Waiting(_)
    ));
}

#[test]
fn adr0118_i1_each_id_names_one_permission_and_one_set_of_operations() {
    let ids: Vec<&str> = PERMISSIONS.iter().map(|p| p.id()).collect();
    let unique: std::collections::HashSet<&str> = ids.iter().copied().collect();
    assert_eq!(unique.len(), ids.len());
    for permission in PERMISSIONS {
        assert_eq!(requested(permission.id()), Ok(*permission));
    }
    let (mut session, a) = decided(true);
    let token = session.issue(&a, READ, &scope()).unwrap().unwrap();
    assert!(session.allows(&a, READ, &scope(), &token));
    for other in PERMISSIONS.iter().filter(|p| **p != READ) {
        assert!(!session.allows(&a, *other, &scope(), &token));
    }
}

#[test]
fn adr0118_i2_malformed_unknown_and_retired_ids_are_rejected() {
    for id in [
        "Sheet.read",
        "sheet.read ",
        " sheet.read",
        "sheet.Read",
        "sheet",
        "sheet.read.all",
        "sheet.*",
        "sheet.delete",
        "readSheetText",
        "writeSheetText",
        "",
    ] {
        let error = requested(id).unwrap_err();
        assert!(error.contains(id), "{error}");
    }
    for id in RETIRED {
        assert!(requested(id).is_err());
    }
    assert!(well_formed("clipboard.write-text"));
    assert!(well_formed("a1.b-2"));
    for id in [
        "Sheet.read",
        "sheet.read ",
        "-a.b",
        "a.-b",
        "1a.b",
        "a.b.c",
        "a_b.c",
    ] {
        assert!(!well_formed(id), "{id}");
    }
}

#[test]
fn adr0118_i2_a_permission_outside_the_grant_is_refused_before_it_is_issued() {
    let mut session = Session::default();
    let a = session.open("one.js", "source").unwrap().channel;
    for other in PERMISSIONS.iter().filter(|p| **p != READ) {
        assert!(session.request(&a, *other, scope()).is_err());
        assert!(session.issue(&a, *other, &scope()).unwrap().is_none());
    }
    assert!(session.prompt().is_none());
}

#[test]
fn adr0118_i3_two_channels_with_the_same_grant_lose_it_separately() {
    let (mut session, a) = decided(true);
    let b = session.open("one.js", "source").unwrap().channel;
    let first_grant = session.issue(&a, READ, &scope()).unwrap().unwrap();
    let second_grant = session.issue(&b, READ, &scope()).unwrap().unwrap();
    session.close(&a);
    assert!(!session.allows(&a, READ, &scope(), &first_grant));
    assert!(session.allows(&b, READ, &scope(), &second_grant));
}

#[test]
fn adr0118_a2_a_denial_names_the_permission_id_and_the_target() {
    let (mut session, a) = decided(true);
    for (permission, id) in [
        (Permission::SheetWrite, "sheet.write"),
        (Permission::PlotWrite, "plot.write"),
    ] {
        let error = match session.request(&a, permission, scope()) {
            Err(error) => error,
            Ok(_) => panic!("{id} was not refused"),
        };
        assert!(error.contains(id), "{error}");
        assert!(error.contains("/test/manuscript.gm"), "{error}");
    }
}

/// The IDs in the first column of the specification's table headed `title`.
fn table_ids(spec: &str, title: &str) -> std::collections::BTreeSet<String> {
    let header = format!("| {title} |");
    let mut lines = spec.lines().skip_while(|line| !line.starts_with(&header));
    assert!(lines.next().is_some(), "no table headed {title}");
    lines
        .skip(1)
        .take_while(|line| line.starts_with('|'))
        .filter_map(|line| {
            let cell = line.trim_start_matches('|').split('|').next()?.trim();
            Some(cell.strip_prefix('`')?.strip_suffix('`')?.to_string())
        })
        .collect()
}

#[test]
fn adr0118_a1_the_specification_table_lists_the_ids_rust_accepts() {
    let spec = include_str!("../../docs/specifications.md");
    let rust: std::collections::BTreeSet<String> =
        PERMISSIONS.iter().map(|p| p.id().to_string()).collect();
    assert_eq!(table_ids(spec, "権限 ID"), rust);
    let retired: std::collections::BTreeSet<String> =
        RETIRED.iter().map(|id| id.to_string()).collect();
    assert_eq!(table_ids(spec, "廃止した権限 ID"), retired);
    assert!(rust.is_disjoint(&retired));
}

#[test]
fn adr0222_i2_only_sheet_read_is_granted_whatever_the_approval() {
    let (mut session, a) = decided(true);
    assert!(matches!(
        session.request(&a, READ, scope()).unwrap(),
        Access::Decided(Some(_))
    ));
    for other in PERMISSIONS.iter().filter(|p| **p != READ) {
        assert!(session.request(&a, *other, scope()).is_err(), "{other:?}");
        assert!(session.issue(&a, *other, &scope()).unwrap().is_none());
    }
    assert!(session.prompt().is_none());
    assert_eq!(session.decisions().len(), 1);
}

#[test]
fn adr0222_i2_i3_an_approval_for_one_id_is_not_used_for_another() {
    let (mut session, a) = decided(true);
    let grant = session.issue(&a, READ, &scope()).unwrap().unwrap();
    assert!(session
        .request(&a, Permission::SheetWrite, scope())
        .is_err());
    assert!(!session.allows(&a, Permission::SheetWrite, &scope(), &grant));
    assert!(session.allows(&a, READ, &scope(), &grant));
}

#[test]
fn adr0222_i3_a_denial_for_one_id_is_not_used_for_another() {
    let (mut session, a) = decided(false);
    assert!(matches!(
        session.request(&a, READ, scope()).unwrap(),
        Access::Decided(None)
    ));
    for other in PERMISSIONS.iter().filter(|p| **p != READ) {
        let error = match session.request(&a, *other, scope()) {
            Err(error) => error,
            Ok(_) => panic!("the sheet.read denial answered {other:?}"),
        };
        assert!(error.contains(other.id()), "{error}");
    }
}

/// The strings of `PERMISSION_IDS` in app/plugins/contributions.ts.
fn frontend_ids() -> std::collections::BTreeSet<String> {
    let source = include_str!("../../app/plugins/contributions.ts");
    let from = source.find("PERMISSION_IDS = [").expect("PERMISSION_IDS");
    let list = &source[from..];
    let list = &list[..list.find("] as const").expect("end of PERMISSION_IDS")];
    list.split('"')
        .skip(1)
        .step_by(2)
        .map(str::to_string)
        .collect()
}

#[test]
fn adr0222_i4_rust_the_specification_and_the_frontend_list_the_same_ids() {
    let spec = include_str!("../../docs/specifications.md");
    let rust: std::collections::BTreeSet<String> =
        PERMISSIONS.iter().map(|p| p.id().to_string()).collect();
    assert_eq!(rust.len(), 10);
    assert_eq!(table_ids(spec, "権限 ID"), rust);
    assert_eq!(frontend_ids(), rust);
}

/// A session with one channel of `opener.js` and a `.gm` file in a fresh folder.
fn opener() -> (Session, String, tempfile::TempDir, PathBuf) {
    let mut session = Session::default();
    let channel = session.open("opener.js", "source").unwrap().channel;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("chapter.gm");
    std::fs::write(&file, "本文").unwrap();
    (session, channel, dir, file)
}

fn obsidian() -> Vec<OpenApp> {
    vec![OpenApp {
        plugin: "opener.js".into(),
        extension: ".gm".into(),
        app: PathBuf::from("/Applications/Obsidian.app"),
    }]
}

#[test]
fn adr0119_i4_a_reference_opens_the_chosen_file_with_the_set_app_once() {
    let (mut session, channel, _dir, file) = opener();
    let reference = session.target(&channel, &file).unwrap();
    let (plugin, path) = session.take(&channel, &reference).unwrap();
    assert_eq!(
        (plugin.as_str(), path.as_path()),
        ("opener.js", file.as_path())
    );
    assert_eq!(
        app_for(&obsidian(), &plugin, &path).unwrap(),
        Path::new("/Applications/Obsidian.app")
    );
    // a reference works once
    assert!(session.take(&channel, &reference).is_err());
}

#[test]
fn adr0119_i4_a_reference_is_refused_after_the_chosen_file_is_renamed() {
    let (mut session, channel, dir, file) = opener();
    let reference = session.target(&channel, &file).unwrap();
    std::fs::rename(&file, dir.path().join("renamed.gm")).unwrap();
    assert!(session.take(&channel, &reference).is_err());

    // another file put under the old name is not the chosen one
    let renamed = dir.path().join("renamed.gm");
    let reference = session.target(&channel, &renamed).unwrap();
    std::fs::rename(&renamed, dir.path().join("moved.gm")).unwrap();
    std::fs::write(&renamed, "別の本文").unwrap();
    assert!(session.take(&channel, &reference).is_err());
}

#[test]
fn adr0119_i4_a_reference_works_only_on_its_own_live_channel() {
    let (mut session, channel, _dir, file) = opener();
    let other = session.open("other.js", "source").unwrap().channel;
    let reference = session.target(&channel, &file).unwrap();
    assert!(session.take(&other, &reference).is_err());
    session.close(&channel);
    assert!(session.take(&channel, &reference).is_err());
    assert!(session.target(&channel, &file).is_err());
}

#[test]
fn adr0119_i4_only_the_app_set_for_the_plugin_and_extension_is_used() {
    let apps = obsidian();
    assert!(app_for(&apps, "opener.js", Path::new("/w/p/a.GM")).is_ok());
    let error = app_for(&apps, "opener.js", Path::new("/w/p/a.md")).unwrap_err();
    assert!(error.contains(".md"), "{error}");
    assert!(app_for(&apps, "other.js", Path::new("/w/p/a.gm")).is_err());
    assert!(app_for(&apps, "opener.js", Path::new("/w/p/gm")).is_err());
}

#[test]
fn adr0119_i5_open_extensions_match_without_regard_to_case() {
    assert_eq!(open_extension(".GM").as_deref(), Some(".gm"));
    assert_eq!(open_extension(".g_m-2").as_deref(), Some(".g_m-2"));
    for bad in ["gm", ".", ".g m", ".gm/", ""] {
        assert_eq!(open_extension(bad), None, "{bad}");
    }
}

#[test]
fn adr0189_i2_a_plugin_file_that_cannot_be_read_puts_the_os_text_after_alephs() {
    let dir = tempfile::tempdir().unwrap();
    let error = plugin_source(dir.path(), "missing.js").unwrap_err();
    assert!(
        error.starts_with("error[A08020]: プラグイン missing.js のファイルを読めませんでした。設定の「Aleph プラグイン」で「読みなおす」を押してください（"),
        "{error}"
    );
    assert!(error.ends_with('）'), "{error}");
    std::fs::write(
        dir.path().join("found.js"),
        "export const activate = () => {};",
    )
    .unwrap();
    assert_eq!(
        plugin_source(dir.path(), "found.js").unwrap(),
        "export const activate = () => {};"
    );
}

#[test]
fn adr0189_i3_a_malformed_extension_in_a_setting_asks_for_a_report() {
    let error = extension_setting("gm").unwrap_err();
    assert!(error.contains(INTERNAL_REPORT), "{error}");
    assert!(
        error.starts_with("error[A08025]: 拡張子の形が正しくありません：「gm」。"),
        "{error}"
    );
    assert_eq!(extension_setting(".GM").unwrap(), ".gm");
}

#[test]
fn adr0189_i1_i2_a_plugin_not_installed_and_a_folder_not_made_say_what_to_do() {
    assert_eq!(
        crate::plugin_approval::not_installed("a.js"),
        "error[A08029]: a.js は入っていないプラグインです。ライブラリを開きなおして、プラグインの一覧を確かめてください"
    );
    assert!(crate::plugin_approval::folder_failed("denied").ends_with("（denied）"));
}
