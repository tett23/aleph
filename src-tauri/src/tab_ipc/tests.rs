use super::*;

#[test]
fn adr0115_i6_grant_requires_its_own_channel_scope_and_operation() {
    let registry = Registry::default();
    let first = registry
        .open(Some(PathBuf::from("/workspace/a.gm")))
        .unwrap();
    let second = registry
        .open(Some(PathBuf::from("/workspace/b.gm")))
        .unwrap();
    let scope = first.scope.as_deref().unwrap();
    let other_scope = second.scope.as_deref().unwrap();
    let token = registry
        .grant(&first.channel, scope, Permission::SheetRead)
        .unwrap();
    let permission = Permission::SheetRead;
    assert_eq!(
        registry
            .authorize(&first.channel, scope, &token, permission)
            .unwrap(),
        PathBuf::from("/workspace/a.gm")
    );
    assert!(registry
        .authorize(&first.channel, other_scope, &token, permission)
        .is_err());
    assert!(registry
        .authorize(&second.channel, other_scope, &token, permission)
        .is_err());
    assert!(registry
        .authorize(&first.channel, scope, &token, Permission::SheetWrite)
        .is_err());
    assert!(registry.grant(&second.channel, scope, permission).is_err());
    let nothing = Reach::default();
    let allowed = Allowed {
        reach: &nothing,
        workspaces: &[],
    };
    assert!(registry
        .issue(&first.channel, scope, Permission::SheetWrite, &allowed)
        .is_err());
}

#[test]
fn adr0115_i6_close_revokes_the_channel_and_its_grants() {
    let registry = Registry::default();
    let first = registry
        .open(Some(PathBuf::from("/workspace/a.gm")))
        .unwrap();
    let second = registry
        .open(Some(PathBuf::from("/workspace/a.gm")))
        .unwrap();
    let scope = first.scope.as_deref().unwrap();
    let other_scope = second.scope.as_deref().unwrap();
    let permission = Permission::SheetRead;
    let token = registry.grant(&first.channel, scope, permission).unwrap();
    let other_token = registry
        .grant(&second.channel, other_scope, permission)
        .unwrap();
    registry.close(&first.channel).unwrap();
    assert!(registry
        .authorize(&first.channel, scope, &token, permission)
        .is_err());
    assert!(registry.grant(&first.channel, scope, permission).is_err());
    assert!(registry
        .authorize(&second.channel, other_scope, &other_token, permission)
        .is_ok());
}

#[test]
fn adr0115_i7_same_scope_is_allowed_independently_of_ui_type() {
    let registry = Registry::default();
    let target = PathBuf::from("/workspace/a.gm");
    let editor = registry.open(Some(target.clone())).unwrap();
    let preview = registry.open(Some(target.clone())).unwrap();
    let empty = registry.open(None).unwrap();
    let permission = Permission::SheetRead;
    for channel in [&editor, &preview] {
        let scope = channel.scope.as_deref().unwrap();
        let token = registry.grant(&channel.channel, scope, permission).unwrap();
        assert_eq!(
            registry
                .authorize(&channel.channel, scope, &token, permission)
                .unwrap(),
            target
        );
    }
    assert!(registry
        .grant(&empty.channel, editor.scope.as_deref().unwrap(), permission)
        .is_err());
    assert!(!editor.channel.eq(&preview.channel));
}

#[cfg(unix)]
#[test]
fn adr0115_i6_the_saved_sheet_is_read_and_a_replaced_path_is_rejected() {
    use std::os::unix::fs::symlink;

    let root = crate::fsops::testdir::fresh("tab-ipc")
        .canonicalize()
        .unwrap();
    let a = root.join("a.gm");
    let b = root.join("b.gm");
    fs::write(&a, "初めのシート").unwrap();
    fs::write(&b, "別のシート").unwrap();
    let reach = Reach {
        roots: vec![root.clone()],
        ..Reach::default()
    };
    let approved = approved_text(&reach, &a).unwrap();
    assert_eq!(read_bound_sheet(&reach, &approved).unwrap(), "初めのシート");
    assert!(read_bound_sheet(&Reach::default(), &approved).is_err());
    fs::remove_file(&a).unwrap();
    symlink(&b, &a).unwrap();
    assert!(read_bound_sheet(&reach, &approved).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0118_i1_each_id_names_one_permission_and_one_set_of_operations() {
    let ids: Vec<&str> = PERMISSIONS.iter().map(|p| p.id()).collect();
    let unique: std::collections::HashSet<&str> = ids.iter().copied().collect();
    assert_eq!(unique.len(), ids.len());
    for permission in PERMISSIONS {
        assert_eq!(requested(permission.id()), Ok(*permission));
    }
    let registry = Registry::default();
    let opened = registry
        .open(Some(PathBuf::from("/workspace/a.gm")))
        .unwrap();
    let scope = opened.scope.as_deref().unwrap();
    let token = registry
        .grant(&opened.channel, scope, Permission::SheetRead)
        .unwrap();
    assert!(registry
        .authorize(&opened.channel, scope, &token, Permission::SheetRead)
        .is_ok());
    for other in PERMISSIONS.iter().filter(|p| **p != Permission::SheetRead) {
        assert!(registry
            .authorize(&opened.channel, scope, &token, *other)
            .is_err());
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
    let root = fresh_root("tab-ipc-outside");
    let sheet = root.join("a.gm");
    fs::write(&sheet, "本文").unwrap();
    let reach = within(&root);
    let allowed = Allowed {
        reach: &reach,
        workspaces: &[],
    };
    let registry = Registry::default();
    let opened = registry.open(Some(sheet)).unwrap();
    let scope = opened.scope.as_deref().unwrap();
    let issued = [Permission::SheetRead, Permission::SheetWrite];
    for permission in PERMISSIONS.iter().filter(|p| !issued.contains(p)) {
        assert!(registry
            .issue(&opened.channel, scope, *permission, &allowed)
            .is_err());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0118_i3_two_channels_with_the_same_grant_lose_it_separately() {
    let registry = Registry::default();
    let sheet = PathBuf::from("/workspace/a.gm");
    let first = registry.open(Some(sheet.clone())).unwrap();
    let second = registry.open(Some(sheet.clone())).unwrap();
    let first_scope = first.scope.as_deref().unwrap();
    let second_scope = second.scope.as_deref().unwrap();
    let permission = Permission::SheetRead;
    let first_grant = registry
        .grant(&first.channel, first_scope, permission)
        .unwrap();
    let second_grant = registry
        .grant(&second.channel, second_scope, permission)
        .unwrap();
    registry.close(&first.channel).unwrap();
    assert!(registry
        .authorize(&first.channel, first_scope, &first_grant, permission)
        .is_err());
    assert_eq!(
        registry
            .authorize(&second.channel, second_scope, &second_grant, permission)
            .unwrap(),
        sheet
    );
}

#[test]
fn adr0118_a2_a_denial_names_the_permission_id_and_the_target() {
    let registry = Registry::default();
    let opened = registry
        .open(Some(PathBuf::from("/workspace/a.gm")))
        .unwrap();
    let scope = opened.scope.as_deref().unwrap();
    let token = registry
        .grant(&opened.channel, scope, Permission::SheetRead)
        .unwrap();
    let error = registry
        .authorize(&opened.channel, scope, &token, Permission::SheetWrite)
        .unwrap_err();
    assert!(error.contains("sheet.write"), "{error}");
    assert!(error.contains("/workspace/a.gm"), "{error}");
    let nothing = Reach::default();
    let allowed = Allowed {
        reach: &nothing,
        workspaces: &[],
    };
    let error = registry
        .issue(&opened.channel, scope, Permission::PlotWrite, &allowed)
        .unwrap_err();
    assert!(error.contains("plot.write"), "{error}");
    assert!(error.contains("/workspace/a.gm"), "{error}");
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
    let spec = include_str!("../../../docs/specifications.md");
    let rust: std::collections::BTreeSet<String> =
        PERMISSIONS.iter().map(|p| p.id().to_string()).collect();
    assert_eq!(table_ids(spec, "権限 ID"), rust);
    let retired: std::collections::BTreeSet<String> =
        RETIRED.iter().map(|id| id.to_string()).collect();
    assert_eq!(table_ids(spec, "廃止した権限 ID"), retired);
    assert!(rust.is_disjoint(&retired));
}

fn fresh_root(tag: &str) -> PathBuf {
    crate::fsops::testdir::fresh(tag).canonicalize().unwrap()
}

fn within(root: &Path) -> Reach {
    Reach {
        roots: vec![root.to_path_buf()],
        ..Reach::default()
    }
}

/// Opens a channel bound to `target` and issues `permission` on it.
fn issued(
    registry: &Registry,
    allowed: &Allowed,
    target: &Path,
    permission: Permission,
) -> Result<(Opened, String)> {
    let opened = registry.open(Some(bindable(allowed, target)?))?;
    let scope = opened.scope.clone().unwrap();
    let grant = registry.issue(&opened.channel, &scope, permission, allowed)?;
    Ok((opened, grant))
}

#[test]
fn adr0115_i6_sheet_write_is_issued_for_a_writable_sheet_and_saves_only_it() {
    let root = fresh_root("tab-ipc-write");
    let sheet = root.join("a.gm");
    let other = root.join("b.gm");
    fs::write(&sheet, "初め").unwrap();
    fs::write(&other, "別").unwrap();
    let reach = within(&root);
    let allowed = Allowed {
        reach: &reach,
        workspaces: &[],
    };
    let registry = Registry::default();
    let (opened, grant) = issued(&registry, &allowed, &sheet, Permission::SheetWrite).unwrap();
    let scope = opened.scope.as_deref().unwrap();
    let target = registry
        .authorize(&opened.channel, scope, &grant, Permission::SheetWrite)
        .unwrap();
    write_bound_sheet(&reach, &target, "書いた").unwrap();
    assert_eq!(fs::read_to_string(&sheet).unwrap(), "書いた");
    assert_eq!(fs::read_to_string(&other).unwrap(), "別");
    // A read grant on the same channel is separate, and does not let it save.
    let read = registry
        .issue(&opened.channel, scope, Permission::SheetRead, &allowed)
        .unwrap();
    assert!(registry
        .authorize(&opened.channel, scope, &read, Permission::SheetWrite)
        .is_err());
    assert!(registry
        .authorize(&opened.channel, scope, &grant, Permission::SheetWrite)
        .is_ok());
    // Closing the channel revokes the write grant.
    registry.close(&opened.channel).unwrap();
    assert!(registry
        .authorize(&opened.channel, scope, &grant, Permission::SheetWrite)
        .is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0115_i6_a_sheet_the_writer_may_only_read_is_not_given_sheet_write() {
    let root = fresh_root("tab-ipc-dropped");
    let sheet = root.join("a.gm");
    fs::write(&sheet, "落としたシート").unwrap();
    // Files dropped from Finder are read only.
    let reach = Reach {
        dropped: vec![root.clone()],
        ..Reach::default()
    };
    let allowed = Allowed {
        reach: &reach,
        workspaces: &[],
    };
    let registry = Registry::default();
    assert!(issued(&registry, &allowed, &sheet, Permission::SheetRead).is_ok());
    let error = issued(&registry, &allowed, &sheet, Permission::SheetWrite).unwrap_err();
    assert!(error.contains("sheet.write"), "{error}");
    assert!(write_bound_sheet(&reach, &sheet, "x").is_err());
    assert_eq!(fs::read_to_string(&sheet).unwrap(), "落としたシート");
    fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn adr0115_i6_a_save_does_not_follow_a_replaced_path() {
    use std::os::unix::fs::symlink;

    let root = fresh_root("tab-ipc-write-link");
    let sheet = root.join("a.gm");
    let other = root.join("b.gm");
    fs::write(&sheet, "初め").unwrap();
    fs::write(&other, "別").unwrap();
    let reach = within(&root);
    fs::remove_file(&sheet).unwrap();
    symlink(&other, &sheet).unwrap();
    assert!(write_bound_sheet(&reach, &sheet, "書いた").is_err());
    assert_eq!(fs::read_to_string(&other).unwrap(), "別");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0115_i6_plot_permissions_cover_only_the_projects_two_files() {
    let root = fresh_root("tab-ipc-plot");
    let project = root.join("p");
    fs::create_dir_all(&project).unwrap();
    let plot = project.join("plot.csv");
    let sheet = project.join("a.gm");
    fs::write(&plot, "id,title\n").unwrap();
    fs::write(&sheet, "本文").unwrap();
    let reach = within(&root);
    let allowed = Allowed {
        reach: &reach,
        workspaces: &[],
    };
    let registry = Registry::default();
    // Only a channel bound to a project's plot.csv gets the plot permissions.
    for permission in [Permission::PlotRead, Permission::PlotWrite] {
        let error = issued(&registry, &allowed, &sheet, permission).unwrap_err();
        assert!(error.contains(permission.id()), "{error}");
    }
    let (opened, read) = issued(&registry, &allowed, &plot, Permission::PlotRead).unwrap();
    let scope = opened.scope.as_deref().unwrap();
    let target = registry
        .authorize(&opened.channel, scope, &read, Permission::PlotRead)
        .unwrap();
    assert_eq!(
        read_plot(&reach, &target, PlotFile::Plot)
            .unwrap()
            .as_deref(),
        Some("id,title\n")
    );
    assert_eq!(
        read_plot(&reach, &target, PlotFile::Calendar).unwrap(),
        None
    );
    // The read grant does not save.
    assert!(registry
        .authorize(&opened.channel, scope, &read, Permission::PlotWrite)
        .is_err());
    let write = registry
        .issue(&opened.channel, scope, Permission::PlotWrite, &allowed)
        .unwrap();
    let target = registry
        .authorize(&opened.channel, scope, &write, Permission::PlotWrite)
        .unwrap();
    write_plot(&reach, &target, PlotFile::Calendar, "序\n破\n").unwrap();
    assert_eq!(
        fs::read_to_string(project.join("plot-calendar.txt")).unwrap(),
        "序\n破\n"
    );
    assert_eq!(
        read_plot(&reach, &target, PlotFile::Calendar)
            .unwrap()
            .as_deref(),
        Some("序\n破\n")
    );
    assert_eq!(fs::read_to_string(&sheet).unwrap(), "本文");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0115_i6_plot_write_is_not_issued_for_a_project_the_writer_may_only_read() {
    let root = fresh_root("tab-ipc-plot-dropped");
    let plot = root.join("plot.csv");
    fs::write(&plot, "id\n").unwrap();
    let reach = Reach {
        dropped: vec![root.clone()],
        ..Reach::default()
    };
    let allowed = Allowed {
        reach: &reach,
        workspaces: &[],
    };
    let registry = Registry::default();
    assert!(issued(&registry, &allowed, &plot, Permission::PlotRead).is_ok());
    assert!(issued(&registry, &allowed, &plot, Permission::PlotWrite).is_err());
    assert!(write_plot(&reach, &plot, PlotFile::Plot, "x").is_err());
    assert_eq!(fs::read_to_string(&plot).unwrap(), "id\n");
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0115_i6_git_read_is_issued_for_a_chosen_workspace_and_only_reads() {
    let root = fresh_root("tab-ipc-git");
    let workspace = root.join("ws");
    let inner = workspace.join("sub");
    fs::create_dir_all(&inner).unwrap();
    let sheet = workspace.join("a.gm");
    fs::write(&sheet, "本文").unwrap();
    let reach = within(&root);
    let workspaces = [workspace.clone()];
    let allowed = Allowed {
        reach: &reach,
        workspaces: &workspaces,
    };
    let registry = Registry::default();
    // A folder the writer did not choose as a workspace is not bound.
    assert!(bindable(&allowed, &inner).is_err());
    assert!(bindable(&allowed, &root).is_err());
    // A sheet is not a workspace.
    let error = issued(&registry, &allowed, &sheet, Permission::GitRead).unwrap_err();
    assert!(error.contains("git.read"), "{error}");
    let (opened, grant) = issued(&registry, &allowed, &workspace, Permission::GitRead).unwrap();
    let scope = opened.scope.as_deref().unwrap();
    let target = registry
        .authorize(&opened.channel, scope, &grant, Permission::GitRead)
        .unwrap();
    assert_eq!(target, workspace);
    assert!(matches!(
        git_read(&reach, &target, git::Operation::Repository),
        Ok(git::Response::Repository(None))
    ));
    for operation in [
        git::Operation::Initialize,
        git::Operation::Identity,
        git::Operation::History,
        git::Operation::Commit {
            message: "x".into(),
            automatic: false,
            scope: None,
        },
        git::Operation::Push { credentials: None },
        git::Operation::Pull { credentials: None },
    ] {
        assert!(git_read(&reach, &target, operation).is_err());
    }
    assert!(!workspace.join(".git").exists());
    // The sheet permissions are not issued on a workspace.
    for permission in [Permission::SheetRead, Permission::SheetWrite] {
        assert!(registry
            .issue(&opened.channel, scope, permission, &allowed)
            .is_err());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0115_i6_unspecified_permissions_are_never_issued() {
    let root = fresh_root("tab-ipc-pending");
    let workspace = root.join("ws");
    fs::create_dir_all(&workspace).unwrap();
    let sheet = workspace.join("a.gm");
    let plot = workspace.join("plot.csv");
    fs::write(&sheet, "本文").unwrap();
    fs::write(&plot, "id\n").unwrap();
    let reach = within(&root);
    let workspaces = [workspace.clone()];
    let allowed = Allowed {
        reach: &reach,
        workspaces: &workspaces,
    };
    for permission in [
        Permission::DocumentProcess,
        Permission::LspUse,
        Permission::PreviewRender,
        Permission::ClipboardWriteText,
    ] {
        for target in [&sheet, &plot, &workspace] {
            let error = condition(permission, target, &allowed).unwrap_err();
            assert!(error.contains(permission.id()), "{error}");
        }
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0115_i7_the_same_target_and_conditions_give_the_same_decision_on_any_channel() {
    let root = fresh_root("tab-ipc-same");
    let workspace = root.join("ws");
    fs::create_dir_all(&workspace).unwrap();
    let sheet = workspace.join("a.gm");
    let plot = workspace.join("plot.csv");
    fs::write(&sheet, "本文").unwrap();
    fs::write(&plot, "id\n").unwrap();
    let reach = within(&root);
    let workspaces = [workspace.clone()];
    let allowed = Allowed {
        reach: &reach,
        workspaces: &workspaces,
    };
    let registry = Registry::default();
    for target in [&sheet, &plot, &workspace] {
        for permission in PERMISSIONS {
            // Two channels, as from an editor tab and a preview tab.
            let first = issued(&registry, &allowed, target, *permission).is_ok();
            let second = issued(&registry, &allowed, target, *permission).is_ok();
            assert_eq!(first, second, "{} on {}", permission.id(), target.display());
        }
    }
    assert!(issued(&registry, &allowed, &sheet, Permission::SheetWrite).is_ok());
    assert!(issued(&registry, &allowed, &plot, Permission::PlotWrite).is_ok());
    assert!(issued(&registry, &allowed, &workspace, Permission::GitRead).is_ok());
    fs::remove_dir_all(root).unwrap();
}
