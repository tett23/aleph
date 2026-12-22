//! Project snapshots in the app-wide library (ADR 0150).
use super::{project_target, regular, unlisted, Roots};
use crate::ktav_library::{unmade_in_library, unopened_library};
use crate::messages::with_cause;
use crate::platform::EntryKind;
use crate::project_init::relative;
use serde::Serialize;
use std::fs;
use std::fs::File;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// The template workspace was chosen as a workspace of its own.
pub fn not_a_workspace() -> String {
    "テンプレートワークスペースは、ワークスペースとして足せません。ライブラリの「プロジェクトテンプレート」で「テンプレートワークスペースを開く」を押してください".to_owned()
}

/// The library chosen has its template folder registered as an ordinary workspace.
pub fn registered_as_workspace() -> String {
    "選んだ共有ライブラリのテンプレートフォルダが、ワークスペースとして登録されています。設定の「ワークスペース」で、そのフォルダを「外す」で外してから、もう一度共有ライブラリを設定してください".to_owned()
}

/// A project asked for at the root of the template workspace.
pub fn project_at_root() -> String {
    "テンプレートワークスペースの直下は Golem プロジェクトにできません。中にフォルダを作り、そのフォルダで「Golem プロジェクトに初期化」を選んでください".to_owned()
}

#[derive(Debug, Clone, Serialize)]
pub struct Template {
    pub name: String,
    #[serde(serialize_with = "crate::web_path::one")]
    pub path: PathBuf,
}

static STAGE: AtomicU64 = AtomicU64::new(0);

fn name_component(name: &str) -> bool {
    let path = Path::new(name);
    !name.is_empty()
        && !name.starts_with(".aleph-template-")
        && path.file_name() == Some(std::ffi::OsStr::new(name))
        && path.components().count() == 1
        && matches!(path.components().next(), Some(Component::Normal(_)))
}

fn directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_dir())
}

fn unread(path: &Path, error: io::Error) -> String {
    with_cause(
        &format!(
            "{} を読めませんでした。読む権限を確かめてから、もう一度操作してください",
            path.display()
        ),
        error,
    )
}

fn unmade(path: &Path, error: io::Error) -> String {
    with_cause(
        &format!(
            "{} を作れませんでした。書く権限と空き容量を確かめてから、もう一度操作してください",
            path.display()
        ),
        error,
    )
}

fn unopened(path: &Path, error: io::Error) -> String {
    with_cause(
        &format!(
            "{} を開けませんでした。フォルダがあるかを確かめてから、もう一度操作してください",
            path.display()
        ),
        error,
    )
}

fn source_files(directory: &File, from: &Path, to: &Path, root: bool) -> Result<(), String> {
    let mut entries = Vec::new();
    relative::names(directory, |name| {
        entries.push(name.to_os_string());
        true
    })
    .map_err(|error| unread(from, error))?;
    for name in entries {
        if name == ".git" || name == ".aleph" {
            continue;
        }
        let source = from.join(&name);
        let target = to.join(&name);
        let kind =
            relative::entry_kind(directory, &name).map_err(|error| unread(&source, error))?;
        if root && name == "build" && kind == EntryKind::Directory {
            continue;
        }
        if kind == EntryKind::Directory {
            let child =
                relative::open_dir(directory, &name).map_err(|error| unread(&source, error))?;
            fs::create_dir(&target).map_err(|error| unmade(&target, error))?;
            source_files(&child, &source, &target, false)?;
        } else if kind == EntryKind::File {
            let mut input =
                relative::open_entry(directory, &name).map_err(|error| unread(&source, error))?;
            let metadata = input.metadata().map_err(|error| unread(&source, error))?;
            if !metadata.is_file() {
                return Err(format!(
                    "{} が通常のファイルではないため、写せません。その項目をプロジェクトの外に移してから、もう一度操作してください",
                    source.display()
                ));
            }
            let mut output = File::create(&target).map_err(|error| unmade(&target, error))?;
            io::copy(&mut input, &mut output).map_err(|error| {
                with_cause(
                    &format!(
                        "{} を写せませんでした。空き容量を確かめてから、もう一度操作してください",
                        source.display()
                    ),
                    error,
                )
            })?;
            output
                .set_permissions(metadata.permissions())
                .map_err(|error| unmade(&target, error))?;
        } else {
            return Err(format!(
                "{} はシンボリックリンクか通常でない項目のため、写せません。リンクを実体に置き換えるか移してから、もう一度操作してください",
                source.display()
            ));
        }
    }
    Ok(())
}

struct Staging(PathBuf);

impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn publish(source: &Path, parent: &Path, name: &str) -> Result<PathBuf, String> {
    let no_manifest = || {
        format!(
            "{} に manifest.toml がないため、プロジェクトとして写せません。Golem のプロジェクトのフォルダを選んでください",
            source.display()
        )
    };
    if !directory(source) || !regular(&source.join("manifest.toml")) {
        return Err(no_manifest());
    }
    if !directory(parent) {
        return Err(format!(
            "保存先のフォルダ {} がありません。フォルダがあるかを確かめてから、もう一度操作してください",
            parent.display()
        ));
    }
    let source_root = source
        .canonicalize()
        .map_err(|error| unopened(source, error))?;
    let parent_root = parent
        .canonicalize()
        .map_err(|error| unopened(parent, error))?;
    if parent_root.starts_with(&source_root) {
        return Err(format!(
            "{} はコピー元の内側にあるため、保存できません。コピー元の外のフォルダを選んでください",
            parent.display()
        ));
    }
    let held = relative::directory(&source_root).map_err(|error| unopened(source, error))?;
    if relative::entry_kind(&held, std::ffi::OsStr::new("manifest.toml"))
        .map_err(|error| unread(&source.join("manifest.toml"), error))?
        != EntryKind::File
    {
        return Err(no_manifest());
    }
    let destination = parent.join(name);
    if fs::symlink_metadata(&destination).is_ok() {
        return Err(format!(
            "{} と同じ名前の項目があります。別の名前を入力してください",
            destination.display()
        ));
    }
    for _ in 0..32 {
        let temporary = parent.join(format!(
            ".aleph-template-{}-{}",
            std::process::id(),
            STAGE.fetch_add(1, Ordering::Relaxed)
        ));
        match fs::create_dir(&temporary) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(unmade(&temporary, error)),
            Ok(()) => {
                let stage = Staging(temporary);
                source_files(&held, source, &stage.0, true)?;
                crate::fsops::rename_without_replacing(&stage.0, &destination).map_err(|error| {
                    with_cause(&format!("{} に置けませんでした。同じ名前の項目が無いかを確かめてから、もう一度操作してください", destination.display()), error)
                })?;
                return Ok(destination);
            }
        }
    }
    Err(format!(
        "{} に作業用フォルダを作れませんでした。フォルダの中の .aleph-template- で始まる項目を消してから、もう一度操作してください",
        parent.display()
    ))
}

pub(crate) fn ensure_workspace(shared: &Path) -> Result<PathBuf, String> {
    let path = shared.join("templates");
    let name = std::ffi::OsStr::new("templates");
    let root = relative::directory(shared).map_err(|error| unopened_library(shared, error))?;
    match relative::new_dir(&root, name, 0o777) {
        Ok(()) => (),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(unmade_in_library(&path, error)),
    }
    relative::open_dir(&root, name).map_err(|error| unmade_in_library(&path, error))?;
    Ok(path)
}

pub fn list(shared: &Path, errors: &mut Vec<String>) -> Vec<Template> {
    let folder = shared.join("templates");
    if fs::symlink_metadata(&folder).is_ok_and(|meta| !meta.file_type().is_dir()) {
        errors.push(format!(
            "{} がフォルダではないため、テンプレートを一覧できません。その項目を移してから、ライブラリの「更新」を押してください",
            folder.display()
        ));
        return vec![];
    }
    let entries = match fs::read_dir(&folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return vec![],
        Err(error) => {
            errors.push(unlisted(&folder, error));
            return vec![];
        }
    };
    let mut templates = vec![];
    for entry in entries {
        match entry {
            Ok(entry) => {
                let path = entry.path();
                if entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".aleph-template-")
                {
                    continue;
                }
                if directory(&path) && regular(&path.join("manifest.toml")) {
                    templates.push(Template {
                        name: entry.file_name().to_string_lossy().into_owned(),
                        path,
                    });
                }
            }
            Err(error) => errors.push(unlisted(&folder, error)),
        }
    }
    templates.sort_by(|a, b| (&a.name, &a.path).cmp(&(&b.name, &b.path)));
    templates
}

pub fn register(roots: &Roots, source: &Path, name: &str) -> Result<PathBuf, String> {
    if !name_component(name) || !project_target(roots, source) || !directory(source) {
        return Err("テンプレートを登録できません。登録済みワークスペースのプロジェクトを選び、テンプレート名に / を含まない一つの名前を入力してください".to_owned());
    }
    let shared = roots
        .shared
        .as_deref()
        .ok_or("共有ライブラリが設定されていないため、テンプレートを登録できません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で、共有ライブラリを決めてください")?;
    if !directory(shared) {
        return Err(format!(
            "共有ライブラリのフォルダ {} がありません。ライブラリの「フォルダを選ぶ…」で選びなおしてください",
            shared.display()
        ));
    }
    let source_root = source
        .canonicalize()
        .map_err(|error| unopened(source, error))?;
    let shared_root = shared
        .canonicalize()
        .map_err(|error| unopened_library(shared, error))?;
    if source_root.starts_with(shared_root.join("templates")) {
        return Err(format!(
            "{} はテンプレートのため、テンプレートとして登録できません。テンプレートは「テンプレートワークスペースを開く」で開いて編集してください",
            source.display()
        ));
    }
    if shared_root.starts_with(source_root) {
        return Err(format!(
            "共有ライブラリ {} がコピー元の内側にあるため、保存できません。共有ライブラリを含まないプロジェクトを選んでください",
            shared.display()
        ));
    }
    let folder = ensure_workspace(shared)?;
    publish(source, &folder, name)
}

pub fn create(
    roots: &Roots,
    source: &Path,
    workspace: &Path,
    name: &str,
) -> Result<PathBuf, String> {
    if !name_component(name)
        || !roots.workspaces.iter().any(|root| root == workspace)
        || !directory(workspace)
    {
        return Err("プロジェクトを作成できません。登録済みワークスペースを選び、新しいフォルダ名に / を含まない一つの名前を入力してください".to_owned());
    }
    let shared = roots
        .shared
        .as_deref()
        .ok_or("共有ライブラリが設定されていないため、テンプレートからプロジェクトを作成できません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で、共有ライブラリを決めてください")?;
    if crate::guard::matches_template_workspace(shared, workspace) {
        return Err("テンプレートワークスペースにはプロジェクトを作成できません。作成先に通常のワークスペースを選んでください".to_owned());
    }
    let not_template = || {
        format!(
            "{} は共有ライブラリのテンプレートではありません。ライブラリの「更新」を押してから、テンプレートを選びなおしてください",
            source.display()
        )
    };
    if !directory(&shared.join("templates")) {
        return Err(not_template());
    }
    let Some(template_name) = source
        .parent()
        .filter(|parent| *parent == shared.join("templates"))
        .and_then(|_| source.file_name())
        .and_then(|name| name.to_str())
    else {
        return Err(not_template());
    };
    if !name_component(template_name) || !directory(source) {
        return Err(not_template());
    }
    publish(source, workspace, name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    #[cfg(unix)]
    use crate::platform::{self, testkit};

    #[test]
    fn adr0189_i1_a_template_workspace_says_where_to_open_it() {
        assert!(not_a_workspace().contains("「テンプレートワークスペースを開く」"));
        assert!(registered_as_workspace().contains("設定の「ワークスペース」"));
        assert!(project_at_root().contains("「Golem プロジェクトに初期化」"));
    }

    fn put(root: &Path, rel: &str, bytes: &[u8]) {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    // windows-pending: ADR 0336 relative refuses until its second stage
    #[cfg(unix)]
    #[test]
    fn adr0151_i1_ensures_a_directory_without_following_links() {
        let temp = testdir::fresh("template-workspace");
        let shared = temp.join("shared");
        fs::create_dir(&shared).unwrap();
        let path = shared.join("templates");
        assert_eq!(ensure_workspace(&shared).unwrap(), path);
        put(&path, "kept", b"untouched");
        assert_eq!(ensure_workspace(&shared).unwrap(), path);
        assert_eq!(fs::read(path.join("kept")).unwrap(), b"untouched");
        fs::remove_dir_all(&path).unwrap();
        fs::write(&path, b"file").unwrap();
        assert!(ensure_workspace(&shared).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"file");
        fs::remove_file(&path).unwrap();
        let elsewhere = temp.join("elsewhere");
        fs::create_dir(&elsewhere).unwrap();
        testkit::symlink(&elsewhere, &path);
        assert!(ensure_workspace(&shared).is_err());
        assert!(fs::read_dir(&elsewhere).unwrap().next().is_none());
    }

    // windows-pending: ADR 0336 relative refuses until its second stage
    #[cfg(unix)]
    #[test]
    fn adr0151_i2_changes_are_used_only_by_future_copies() {
        let temp = testdir::fresh("template-edit-workspace");
        let normal = temp.join("normal");
        let shared = temp.join("shared");
        let original = normal.join("book");
        fs::create_dir(&shared).unwrap();
        put(&original, "manifest.toml", b"title = 'A'\n");
        put(&original, "chapter.gm", b"Original");
        let roots = Roots {
            workspaces: vec![normal.clone()],
            shared: Some(shared.clone()),
            plugins: temp.join("plugins"),
            disabled: vec![],
        };
        let template = register(&roots, &original, "Base").unwrap();
        let before = create(&roots, &template, &normal, "Before").unwrap();
        put(&template, "chapter.gm", b"Edited");
        let after = create(&roots, &template, &normal, "After").unwrap();
        assert_eq!(fs::read(original.join("chapter.gm")).unwrap(), b"Original");
        assert_eq!(fs::read(before.join("chapter.gm")).unwrap(), b"Original");
        assert_eq!(fs::read(after.join("chapter.gm")).unwrap(), b"Edited");
    }

    // windows-pending: ADR 0336 relative refuses until its second stage
    #[cfg(unix)]
    #[test]
    fn adr0151_i3_keeps_templates_out_of_the_enclosing_registered_workspace_inventory() {
        let temp = testdir::fresh("template-parent-registered");
        let shared = temp.join("shared");
        fs::create_dir(&shared).unwrap();
        let template_root = ensure_workspace(&shared).unwrap();
        let template = template_root.join("New");
        put(&template, "manifest.toml", b"title = 'New'\n");
        let mut roots = Roots {
            workspaces: vec![temp.clone()],
            shared: Some(shared),
            plugins: temp.join("plugins"),
            disabled: vec![],
        };
        let catalog = super::super::inventory(&roots);
        assert!(catalog.projects.is_empty());
        assert_eq!(catalog.templates[0].path, template);
        assert!(register(&roots, &template, "Another").is_err());
        roots.workspaces.push(template_root.clone());
        assert!(create(&roots, &template, &template_root, "Another").is_err());
    }

    // windows-pending: ADR 0336 relative refuses until its second stage
    #[cfg(unix)]
    #[test]
    fn adr0150_i1_i2_register_and_create_preserve_files_and_exclude_state() {
        let temp = testdir::fresh("project-template");
        let first = temp.join("first");
        let second = temp.join("second");
        let shared = temp.join("shared");
        fs::create_dir_all(&second).unwrap();
        fs::create_dir_all(&shared).unwrap();
        let project = first.join("book");
        put(&project, "manifest.toml", b"title = 'A'\n");
        put(&project, "style.toml", b"[page]\n");
        put(&project, "chapters/01.gm", "本文".as_bytes());
        put(&project, "images/logo.png", &[0, 1, 2]);
        put(&project, "fonts/face.ttf", &[3, 4, 5]);
        put(&project, "scripts/run.sh", b"#!/bin/sh\nexit 0\n");
        testkit::set_mode(project.join("scripts/run.sh"), 0o755);
        put(&project, ".git/config", b"secret");
        put(&project, ".aleph/state", b"state");
        put(&project, "build/output.pdf", b"pdf");
        put(&project, "chapters/build/keep.gm", b"keep");
        let roots = Roots {
            workspaces: vec![first, second.clone()],
            shared: Some(shared.clone()),
            plugins: temp.join("plugins"),
            disabled: vec![],
        };
        let saved = register(&roots, &project, "Reusable").unwrap();
        assert_eq!(saved, shared.join("templates/Reusable"));
        assert_eq!(list(&shared, &mut vec![]).len(), 1);
        let catalog = super::super::inventory(&roots);
        assert_eq!(catalog.templates.len(), 1);
        assert!(!catalog
            .items
            .iter()
            .any(|item| item.path.starts_with(&saved)));
        let made = create(&roots, &saved, &second, "new-book").unwrap();
        for rel in [
            "manifest.toml",
            "style.toml",
            "chapters/01.gm",
            "images/logo.png",
            "fonts/face.ttf",
            "scripts/run.sh",
            "chapters/build/keep.gm",
        ] {
            assert_eq!(
                fs::read(project.join(rel)).unwrap(),
                fs::read(made.join(rel)).unwrap(),
                "{rel}"
            );
        }
        let script = fs::metadata(made.join("scripts/run.sh")).unwrap();
        assert_eq!(platform::permission_bits(&script) & 0o111, 0o111);
        for rel in [".git", ".aleph", "build"] {
            assert!(!made.join(rel).exists(), "{rel}");
        }
    }

    // windows-pending: ADR 0336 relative refuses until its second stage
    #[cfg(unix)]
    #[test]
    fn adr0150_i2_i3_links_and_collisions_leave_source_and_destination_untouched() {
        let temp = testdir::fresh("template-invalid");
        let first = temp.join("first");
        let second = temp.join("second");
        let shared = temp.join("shared");
        fs::create_dir_all(&second).unwrap();
        fs::create_dir_all(&shared).unwrap();
        let project = first.join("book");
        put(&project, "manifest.toml", b"title = 'A'\n");
        let roots = Roots {
            workspaces: vec![first, second.clone()],
            shared: Some(shared.clone()),
            plugins: temp.join("plugins"),
            disabled: vec![],
        };
        testkit::symlink(project.join("manifest.toml"), project.join("linked.gm"));
        assert!(register(&roots, &project, "Bad").is_err());
        assert!(!shared.join("templates/Bad").exists());
        assert_eq!(fs::read_dir(shared.join("templates")).unwrap().count(), 0);
        fs::remove_file(project.join("linked.gm")).unwrap();
        let saved = register(&roots, &project, "Good").unwrap();
        put(&second, "taken/keep", b"old");
        assert!(create(&roots, &saved, &second, "taken").is_err());
        assert_eq!(fs::read(second.join("taken/keep")).unwrap(), b"old");
        assert!(register(&roots, &project, "Good").is_err());
        assert_eq!(
            fs::read(project.join("manifest.toml")).unwrap(),
            b"title = 'A'\n"
        );
        assert!(register(&roots, &project, "../escape").is_err());
    }

    #[test]
    fn adr0150_i3_rejects_a_library_nested_in_the_source_before_staging() {
        let temp = testdir::fresh("template-recursion");
        let workspace = temp.join("workspace");
        let project = workspace.join("book");
        let shared = project.join("library");
        put(&project, "manifest.toml", b"title = 'A'\n");
        fs::create_dir_all(&shared).unwrap();
        let roots = Roots {
            workspaces: vec![workspace],
            shared: Some(shared.clone()),
            plugins: temp.join("plugins"),
            disabled: vec![],
        };
        assert!(register(&roots, &project, "Nested").is_err());
        assert!(!shared.join("templates").exists());
        assert!(!shared.join("templates/Nested").exists());
        assert_eq!(
            fs::read(project.join("manifest.toml")).unwrap(),
            b"title = 'A'\n"
        );
    }

    // windows-pending: ADR 0336 symbolic links in tests wait for the second stage
    #[cfg(unix)]
    #[test]
    fn adr0150_i2_template_folder_link_and_stage_are_not_inventory_entries() {
        let temp = testdir::fresh("template-inventory");
        let shared = temp.join("shared");
        let real = temp.join("real");
        put(&real, "reusable/manifest.toml", b"title = 'A'\n");
        fs::create_dir_all(&shared).unwrap();
        testkit::symlink(&real, shared.join("templates"));
        let mut errors = vec![];
        assert!(list(&shared, &mut errors).is_empty());
        assert_eq!(errors.len(), 1);
        let workspace = temp.join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let roots = Roots {
            workspaces: vec![workspace.clone()],
            shared: Some(shared.clone()),
            plugins: temp.join("plugins"),
            disabled: vec![],
        };
        assert!(create(
            &roots,
            &shared.join("templates/reusable"),
            &workspace,
            "book"
        )
        .is_err());
        fs::remove_file(shared.join("templates")).unwrap();
        put(
            &shared,
            "templates/.aleph-template-123/manifest.toml",
            b"title = 'stage'\n",
        );
        put(&shared, "templates/Good/manifest.toml", b"title = 'good'\n");
        let listed = list(&shared, &mut vec![]);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "Good");
    }

    #[cfg(windows)]
    #[test]
    fn adr0336_i2_registration_refuses_and_leaves_the_library_empty() {
        let temp = testdir::fresh("template-refused");
        let (workspace, shared) = (temp.join("workspace"), temp.join("shared"));
        let project = workspace.join("book");
        put(&project, "manifest.toml", b"title = 'A'\n");
        fs::create_dir(&shared).unwrap();
        let roots = Roots {
            workspaces: vec![workspace],
            shared: Some(shared.clone()),
            plugins: temp.join("plugins"),
            disabled: vec![],
        };
        let error = register(&roots, &project, "Base").unwrap_err();
        assert!(error.contains("Windows の Aleph では、まだ"), "{error}");
        assert_eq!(fs::read_dir(&shared).unwrap().count(), 0);
    }
}
