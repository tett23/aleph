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
    assert!(registry
        .grant(&first.channel, scope, Permission::SheetWrite)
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
    let registry = Registry::default();
    let opened = registry
        .open(Some(PathBuf::from("/workspace/a.gm")))
        .unwrap();
    let scope = opened.scope.as_deref().unwrap();
    for other in PERMISSIONS.iter().filter(|p| **p != Permission::SheetRead) {
        assert!(registry.grant(&opened.channel, scope, *other).is_err());
    }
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
    let error = registry
        .grant(&opened.channel, scope, Permission::PlotWrite)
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
