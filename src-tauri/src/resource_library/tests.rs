use super::*;
use crate::fsops::testdir;

#[test]
fn adr0149_i1_i2_images_are_distinct_and_copy_requires_overwrite() {
    let temp = testdir::fresh("library-images");
    let shared = temp.join("shared");
    let workspace = temp.join("workspace");
    let project = workspace.join("book");
    put(&shared, "images/logo.svg", "shared logo");
    put(&shared, "images/chart.jpg", "jpeg");
    put(&shared, "images/print.pdf", "pdf");
    put(&project, "manifest.toml", "[metadata]\nlanguage = 'ja'\n");
    put(&project, "images/logo.svg", "project logo");
    put(&project, "images/photo.png", "photo");
    let roots = Roots {
        workspaces: vec![workspace],
        shared: Some(shared.clone()),
        plugins: temp.join("plugins"),
        disabled: vec![],
    };
    let catalog = inventory(&roots);
    let logos: Vec<_> = catalog
        .items
        .iter()
        .filter(|asset| asset.name == "logo.svg")
        .collect();
    assert_eq!(logos.len(), 2);
    assert!(logos
        .iter()
        .all(|asset| asset.kind == Kind::Image && asset.relative == Path::new("images/logo.svg")));
    assert!(logos.iter().any(|asset| asset.shared));
    assert!(logos
        .iter()
        .any(|asset| asset.project.as_deref() == Some(project.as_path())));
    for name in ["chart.jpg", "print.pdf", "photo.png"] {
        assert!(catalog
            .items
            .iter()
            .any(|asset| asset.name == name && asset.kind == Kind::Image));
    }
    let source = shared.join("images/logo.svg");
    let pending = plan(&roots, &source, &project).unwrap();
    assert!(pending.overwrite);
    assert_eq!(pending.changes[0].state, "changed");
    assert!(
        apply(&roots, &source, &project, &pending.revision, false, |_| Ok(
            ()
        ))
        .is_err()
    );
    assert_eq!(
        fs::read_to_string(project.join("images/logo.svg")).unwrap(),
        "project logo"
    );
    apply(&roots, &source, &project, &pending.revision, true, |_| {
        Ok(())
    })
    .unwrap();
    assert_eq!(
        fs::read_to_string(project.join("images/logo.svg")).unwrap(),
        "shared logo"
    );
    let photo = project.join("images/photo.png");
    let into_shared = plan(&roots, &photo, &shared).unwrap();
    assert!(!into_shared.overwrite);
    apply(
        &roots,
        &photo,
        &shared,
        &into_shared.revision,
        false,
        |_| Ok(()),
    )
    .unwrap();
    assert_eq!(
        fs::read_to_string(shared.join("images/photo.png")).unwrap(),
        "photo"
    );
}

fn put(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

#[test]
fn adr0136_i1_catalog_resolves_scope_and_preserves_distinct_names() {
    let temp = testdir::fresh("library-catalog");
    let a = temp.join("first");
    let b = temp.join("second");
    let plugins = temp.join("aleph");
    put(&a, "manifest.toml", "[metadata]\nlanguage = 'ja'\n");
    put(&a, "functions/shared.emet", "a");
    put(&a, "build/generated.emet", "generated");
    put(
        &b,
        "book/manifest.toml",
        "[plugins.mark]\npath = 'plugins/mark.wasm'\n[plugins.missing]\npath = 'plugins/missing.wasm'\n[plugins.remote]\ngit = 'https://example.com/remote'\n",
    );
    put(&b, "book/functions/shared.emet", "b");
    put(&b, "book/plugins/mark.wasm", "wasm");
    put(&b, "outside.emet", "workspace-only");
    put(&plugins, "writer.js", "export function activate() {}");
    // windows-pending: ADR 0336 symbolic links in tests wait for the second stage
    #[cfg(unix)]
    crate::platform::testkit::symlink(plugins.join("writer.js"), b.join("escape.emet"));
    let roots = Roots {
        workspaces: vec![a, b],
        shared: None,
        plugins,
        disabled: vec![],
    };
    let catalog = inventory(&roots);
    assert!(catalog.errors.is_empty());
    assert_eq!(
        catalog
            .items
            .iter()
            .filter(|a| a.name == "shared.emet")
            .count(),
        2
    );
    assert!(catalog
        .items
        .iter()
        .any(|a| a.name == "outside.emet" && a.project.is_none()));
    assert!(catalog
        .items
        .iter()
        .any(|a| a.name == "mark.wasm"
            && a.declaration.as_ref().is_some_and(|d| d.local && d.placed)));
    assert!(catalog.items.iter().any(|a| {
        a.name == "missing" && a.declaration.as_ref().is_some_and(|d| d.local && !d.placed)
    }));
    assert!(catalog.items.iter().any(|a| {
        a.name == "remote"
            && a.declaration
                .as_ref()
                .is_some_and(|d| !d.local && !d.placed)
    }));
    assert!(catalog
        .items
        .iter()
        .any(|a| a.name == "writer.js" && a.kind == Kind::Aleph));
    assert!(!catalog
        .items
        .iter()
        .any(|a| matches!(a.name.as_str(), "generated.emet" | "escape.emet")));
}

#[test]
fn adr0136_i3_i4_planned_copy_rejects_stale_target_without_mutating_manifest() {
    let temp = testdir::fresh("library-copy");
    let shared = temp.join("shared");
    let workspace = temp.join("workspace");
    let destination = workspace.join("project");
    put(&shared, "plugins/mark.wasm", "ours");
    put(
        &destination,
        "manifest.toml",
        "[metadata]\nlanguage = 'ja'\n",
    );
    let roots = Roots {
        workspaces: vec![workspace],
        shared: Some(shared.clone()),
        plugins: temp.join("aleph"),
        disabled: vec![],
    };
    let source = shared.join("plugins/mark.wasm");
    let p = plan(&roots, &source, &destination).unwrap();
    put(
        &destination,
        "plugins/mark.wasm",
        "changed while confirming",
    );
    assert!(apply(&roots, &source, &destination, &p.revision, true, |_| Ok(())).is_err());
    assert_eq!(
        fs::read_to_string(destination.join("plugins/mark.wasm")).unwrap(),
        "changed while confirming"
    );
    assert!(!fs::read_to_string(destination.join("manifest.toml"))
        .unwrap()
        .contains("[plugins."));
}

#[test]
fn adr0136_i6_multi_file_project_copy_rolls_back_its_previous_write() {
    let temp = testdir::fresh("library-rollback");
    let shared = temp.join("shared");
    let destination = temp.join("workspace");
    put(&shared, "plugins/mark.wasm", "ours");
    put(&destination, "plugins/mark.wasm", "old");
    let manifest = "[metadata]\nlanguage = 'ja'\n";
    put(&destination, "manifest.toml", manifest);
    let roots = Roots {
        workspaces: vec![destination.clone()],
        shared: Some(shared.clone()),
        plugins: temp.join("aleph"),
        disabled: vec![],
    };
    let source = shared.join("plugins/mark.wasm");
    let (_, edits) = prepare(&roots, &source, &destination).unwrap();
    assert!(commit(edits, |path, bytes| {
        if path.ends_with("manifest.toml") {
            Err("write failed".to_owned())
        } else {
            replace(path, bytes)
        }
    })
    .is_err());
    assert_eq!(
        fs::read_to_string(destination.join("plugins/mark.wasm")).unwrap(),
        "old"
    );
    assert_eq!(
        fs::read_to_string(destination.join("manifest.toml")).unwrap(),
        manifest
    );
}

#[test]
fn adr0136_a2_distinguishes_equal_wasm_and_missing_or_conflicting_declaration() {
    let temp = testdir::fresh("library-declaration");
    let shared = temp.join("shared");
    let workspace = temp.join("workspace");
    let matching = workspace.join("matching");
    let conflicting = workspace.join("conflicting");
    let source = shared.join("plugins/mark.wasm");
    put(&shared, "plugins/mark.wasm", "same wasm");
    put(&matching, "plugins/mark.wasm", "same wasm");
    put(&matching, "manifest.toml", "[metadata]\nlanguage = 'ja'\n");
    put(
        &conflicting,
        "manifest.toml",
        "[plugins.mark]\npath = 'plugins/different.wasm'\n",
    );
    let roots = Roots {
        workspaces: vec![workspace],
        shared: Some(shared),
        plugins: temp.join("aleph"),
        disabled: vec!["separate.js".to_owned()],
    };
    assert!(plan(&roots, &source, &conflicting).is_err());
    let pending = plan(&roots, &source, &matching).unwrap();
    assert_eq!(pending.changes.len(), 2);
    assert!(!pending.overwrite);
    apply(&roots, &source, &matching, &pending.revision, false, |_| {
        Ok(())
    })
    .unwrap();
    let manifest = fs::read_to_string(matching.join("manifest.toml")).unwrap();
    assert!(manifest.contains("path = \"plugins/mark.wasm\""));
    assert_eq!(roots.disabled, ["separate.js"]);
}

// ADR 0136
#[test]
fn font_licenses_must_be_siblings_inside_a_registered_folder() {
    let temp = testdir::fresh("library-font-license");
    let shared = temp.join("shared");
    put(&shared, "fonts/Writer-Regular.otf", "font");
    put(&shared, "fonts/LICENSE-writer.txt", "writer license");
    put(&shared, "fonts/LICENSE-other.txt", "other license");
    let source = shared.join("fonts/Writer-Regular.otf");
    let roots = Roots {
        workspaces: vec![],
        shared: Some(shared.clone()),
        plugins: temp.join("aleph"),
        disabled: vec![],
    };
    assert_eq!(
        font_licenses(&roots, &source).unwrap(),
        vec![shared.join("fonts/LICENSE-writer.txt")]
    );
    assert!(font_licenses(&roots, &temp.join("Writer-Regular.otf")).is_err());
}

#[test]
fn adr0138_i1_invalid_or_stale_selection_does_not_write() {
    let temp = testdir::fresh("library-wasm-invalid");
    let shared = temp.join("library");
    let other = temp.join("changed");
    fs::create_dir(&shared).unwrap();
    fs::create_dir(&other).unwrap();
    put(&temp, "bad.txt", "not a Wasm candidate");
    put(&temp, "picked.wasm", "Wasm bytes");
    let folder = temp.join("folder.wasm");
    fs::create_dir(&folder).unwrap();
    assert!(add_golem_wasm(&shared, None, &temp.join("picked.wasm")).is_err());
    assert!(add_golem_wasm(&shared, Some(&other), &temp.join("picked.wasm")).is_err());
    assert!(add_golem_wasm(&shared, Some(&shared), &temp.join("bad.txt")).is_err());
    assert!(add_golem_wasm(&shared, Some(&shared), &folder).is_err());
    // windows-pending: ADR 0336 symbolic links in tests wait for the second stage
    #[cfg(unix)]
    {
        let symlink = temp.join("linked.wasm");
        crate::platform::testkit::symlink(temp.join("picked.wasm"), &symlink);
        assert!(add_golem_wasm(&shared, Some(&shared), &symlink).is_err());
    }
    assert!(!shared.join("plugins").exists());
    assert!(!other.join("plugins").exists());
}

// windows-pending: ADR 0336 relative refuses until its second stage
#[cfg(unix)]
#[test]
fn adr0138_i2_uses_next_available_name_and_preserves_existing_files() {
    let temp = testdir::fresh("library-wasm-conflict");
    let shared = temp.join("library");
    let source = temp.join("inbox/brush.WASM");
    put(&temp, "inbox/brush.WASM", "new");
    put(&shared, "plugins/brush.WASM", "original");
    put(&shared, "plugins/brush-2.WASM", "second");
    put(&shared, "manifest.toml", "preserved");
    let name = add_golem_wasm(&shared, Some(&shared), &source).unwrap();
    assert_eq!(name, "brush-3.WASM");
    assert_eq!(
        fs::read(shared.join("plugins/brush-3.WASM")).unwrap(),
        b"new"
    );
    assert_eq!(
        fs::read(shared.join("plugins/brush.WASM")).unwrap(),
        b"original"
    );
    assert_eq!(
        fs::read(shared.join("plugins/brush-2.WASM")).unwrap(),
        b"second"
    );
    assert_eq!(
        fs::read(shared.join("manifest.toml")).unwrap(),
        b"preserved"
    );
}

#[test]
fn adr0152_i1_i2_empty_folder_is_available_but_missing_or_regular_file_is_not() {
    let tmp = testdir::fresh("library-first-open");
    let empty = tmp.join("empty");
    let missing = tmp.join("missing");
    let file = tmp.join("file");
    fs::create_dir(&empty).unwrap();
    fs::write(&file, "not a directory").unwrap();

    for (shared, offer) in [
        (None, true),
        (Some(missing), true),
        (Some(file), true),
        (Some(empty), false),
    ] {
        let opened = std::sync::atomic::AtomicBool::new(false);
        assert_eq!(offer_shared_folder(&opened, shared.as_deref()), offer);
        assert!(!offer_shared_folder(&opened, None));
    }
}

#[test]
fn adr0154_i4_ktav_state_is_neither_listed_nor_a_copy_source() {
    let temp = testdir::fresh("ktav-inventory");
    let shared = temp.join("shared");
    let workspace = temp.join("project");
    put(&shared, ".ktav/local/fonts/private.ttf", "private");
    put(&shared, "fonts/shared.ttf", "shared");
    put(&workspace, "manifest.toml", "[metadata]\nlanguage = 'ja'\n");
    let roots = Roots {
        workspaces: vec![temp.clone(), workspace.clone()],
        shared: Some(shared.clone()),
        plugins: temp.join("plugins"),
        disabled: vec![],
    };
    let catalog = inventory(&roots);
    assert!(catalog.items.iter().any(|item| item.name == "shared.ttf"));
    assert!(!catalog.items.iter().any(|item| item.name == "private.ttf"));
    assert!(plan(
        &roots,
        &shared.join(".ktav/local/fonts/private.ttf"),
        &workspace
    )
    .is_err());
}

#[test]
fn adr0154_i2_package_documents_follow_the_font_in_a_project_copy() {
    let temp = testdir::fresh("ktav-package-licenses");
    let shared = temp.join("shared");
    let target = temp.join("project");
    let package = format!("fonts/ktav-{}", "a".repeat(64));
    put(&shared, &format!("{package}/Font.ttf"), "font");
    put(&shared, &format!("{package}/LICENSE-OFL.txt"), "license");
    put(&shared, &format!("{package}/NOTICE.txt"), "notice");
    put(&target, "manifest.toml", "[metadata]\nlanguage = 'ja'\n");
    let roots = Roots {
        workspaces: vec![target.clone()],
        shared: Some(shared.clone()),
        plugins: temp.join("plugins"),
        disabled: vec![],
    };
    let source = shared.join(package).join("Font.ttf");
    assert_eq!(font_licenses(&roots, &source).unwrap().len(), 2);
    let plan = plan(&roots, &source, &target).unwrap();
    assert!(!plan.license_missing);
    assert_eq!(plan.changes.len(), 3);
}

#[test]
fn adr0163_i1_i2_uses_a_workspace_asset_as_a_copy_source() {
    let temp = testdir::fresh("tree-library-copy");
    let shared = temp.join("shared");
    let workspace = temp.join("workspace");
    let source = workspace.join("sample.emet");
    let destination = shared.join("functions/sample.emet");
    fs::create_dir_all(&shared).unwrap();
    put(&workspace, "sample.emet", "workspace source");
    let roots = Roots {
        workspaces: vec![workspace],
        shared: Some(shared.clone()),
        plugins: temp.join("plugins"),
        disabled: vec![],
    };

    let pending = plan(&roots, &source, &shared).unwrap();
    assert!(!pending.overwrite);
    apply(&roots, &source, &shared, &pending.revision, false, |_| {
        Ok(())
    })
    .unwrap();
    assert_eq!(
        fs::read_to_string(&destination).unwrap(),
        "workspace source"
    );
    assert_eq!(fs::read_to_string(&source).unwrap(), "workspace source");

    fs::write(&source, "changed workspace source").unwrap();
    let conflict = plan(&roots, &source, &shared).unwrap();
    assert!(conflict.overwrite);
    assert!(
        apply(&roots, &source, &shared, &conflict.revision, false, |_| Ok(
            ()
        ))
        .is_err()
    );
    assert_eq!(fs::read_to_string(destination).unwrap(), "workspace source");
    assert_eq!(
        fs::read_to_string(source).unwrap(),
        "changed workspace source"
    );
}

#[test]
fn adr0189_i2_a_workspace_the_inventory_cannot_read_puts_the_os_text_after_alephs() {
    let temp = testdir::fresh("adr0189-library-unreadable");
    let missing = temp.join("missing");
    let roots = Roots {
        workspaces: vec![missing.clone()],
        shared: None,
        plugins: temp.join("plugins"),
        disabled: vec![],
    };
    let catalog = inventory(&roots);
    assert_eq!(catalog.errors.len(), 1, "{:?}", catalog.errors);
    let error = &catalog.errors[0];
    assert!(
        error.starts_with(&format!("{} を読めませんでした。", missing.display())),
        "{error}"
    );
    assert!(
        error.contains("ください（") && error.ends_with('）'),
        "{error}"
    );
}

#[test]
fn adr0189_i1_a_shared_library_not_set_says_which_buttons_set_it() {
    assert_eq!(
        not_set(),
        "共有ライブラリのフォルダが設定されていません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で設定してから、もう一度操作してください"
    );
    assert!(make_failed(Path::new("/l"), "denied").ends_with("（denied）"));
}
