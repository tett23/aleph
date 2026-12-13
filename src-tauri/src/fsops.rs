//! Files and directories for the frontend.

use crate::messages;
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use ignore::Match;
use serde::Serialize;
use std::io::{ErrorKind, Write};
use std::path::Path;

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub path: String,
    pub name: String,
    pub dir: bool,
    pub children: Vec<Entry>,
}

/// Directories the tree does not show (docs/adr/0004), besides names starting with '.'.
/// A project's own `build/` is shown all the same (docs/adr/0077).
const HIDDEN_DIRS: [&str; 4] = ["build", "node_modules", "target", "dist"];

pub(crate) fn shown(name: &str, dir: bool, show_hidden: bool, project: bool) -> bool {
    !name.starts_with(".aleph-template-")
        && (show_hidden || !name.starts_with('.'))
        && !(dir && HIDDEN_DIRS.contains(&name) && !(project && name == "build"))
}

/// Where a walk stands: whether a folder above is a project, and whether it is
/// inside a project's `build/`, which the .gitignore setting leaves shown (docs/adr/0077).
#[derive(Clone, Copy)]
struct Within {
    project: bool,
    build: bool,
}

#[cfg(unix)]
fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (std::fs::metadata(a), std::fs::metadata(b)) {
        (Ok(a), Ok(b)) => a.dev() == b.dev() && a.ino() == b.ino(),
        _ => false,
    }
}

#[cfg(not(unix))]
fn same_file(a: &Path, b: &Path) -> bool {
    a.canonicalize().ok() == b.canonicalize().ok()
}

/// How deep the tree goes (docs/adr/0045).
pub const MAX_DEPTH: usize = 64;

/// The tree under `p`: directories first, then by name. Symbolic links are
/// neither followed nor shown (docs/adr/0045). Files must be regular (docs/adr/0255).
pub fn tree(p: &Path) -> Vec<Entry> {
    tree_with_visibility(p, false, true)
}

pub fn tree_with_visibility(p: &Path, show_hidden: bool, show_ignored: bool) -> Vec<Entry> {
    let within = Within {
        project: false,
        build: false,
    };
    tree_at(p, 0, show_hidden, show_ignored, &[], within)
}

fn tree_at(
    p: &Path,
    level: usize,
    show_hidden: bool,
    show_ignored: bool,
    parents: &[Gitignore],
    within: Within,
) -> Vec<Entry> {
    if level >= MAX_DEPTH {
        return vec![];
    }
    // a project inside a project is not one (docs/adr/0004)
    let project = !within.project
        && std::fs::symlink_metadata(p.join("manifest.toml"))
            .is_ok_and(|m| m.is_file() && !m.file_type().is_symlink());
    let ignore_file = p.join(".gitignore");
    let matcher = (!show_ignored
        && std::fs::symlink_metadata(&ignore_file)
            .is_ok_and(|m| m.is_file() && !m.file_type().is_symlink()))
    .then(|| {
        let mut builder = GitignoreBuilder::new(p);
        builder.add(&ignore_file);
        builder.build().ok()
    })
    .flatten();
    let matchers: Vec<&Gitignore> = matcher.iter().chain(parents.iter().rev()).collect();
    let mut items: Vec<Entry> = std::fs::read_dir(p)
        .map(|rd| {
            rd.filter_map(Result::ok)
                .filter_map(|e| {
                    let kind = e.file_type().ok()?;
                    let dir = kind.is_dir();
                    if !dir && !kind.is_file() {
                        return None;
                    }
                    let path = e.path();
                    let name = e.file_name().to_string_lossy().to_string();
                    if !shown(&name, dir, show_hidden, project) {
                        return None;
                    }
                    let build = within.build || (project && dir && name == "build");
                    if !show_ignored
                        && !build
                        && matchers
                            .iter()
                            .map(|m| m.matched(&path, dir))
                            .find(|m| !m.is_none())
                            .is_some_and(|m| matches!(m, Match::Ignore(_)))
                    {
                        return None;
                    }
                    Some(Entry {
                        children: if dir {
                            let mut ancestors = parents.to_vec();
                            if let Some(ref m) = matcher {
                                ancestors.push(m.clone());
                            }
                            let inner = Within {
                                project: within.project || project,
                                build,
                            };
                            tree_at(
                                &path,
                                level + 1,
                                show_hidden,
                                show_ignored,
                                &ancestors,
                                inner,
                            )
                        } else {
                            vec![]
                        },
                        path: path.to_string_lossy().into(),
                        name,
                        dir,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    items.sort_by(|a, b| b.dir.cmp(&a.dir).then(a.name.cmp(&b.name)));
    items
}

// ---- the texts of the file operations (docs/adr/0189) ----

/// Aleph's own reason a file operation stops, already with its next step: shown as it is.
#[derive(Debug)]
struct Own(String);

impl std::fmt::Display for Own {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Own {}

fn own(kind: ErrorKind, text: String) -> std::io::Error {
    std::io::Error::new(kind, Own(text))
}

/// The text shown for `e`: Aleph's own reason as it is, else `other`'s text with the OS's after it.
fn text_of(e: std::io::Error, other: impl FnOnce(std::io::Error) -> String) -> String {
    match e.get_ref().and_then(|r| r.downcast_ref::<Own>()) {
        Some(Own(text)) => text.clone(),
        None => other(e),
    }
}

pub fn read_failed(path: &str) -> impl FnOnce(std::io::Error) -> String + '_ {
    move |e| {
        text_of(e, |e| {
            messages::with_cause(&format!("{path} を読めませんでした。ファイルがあるかと、読む権限があるかを確かめてください"), e)
        })
    }
}

pub fn write_failed(path: &str) -> impl FnOnce(std::io::Error) -> String + '_ {
    move |e| {
        text_of(e, |e| {
            messages::with_cause(&format!("{path} に書けませんでした。書く権限と空き容量を確かめてから、もう一度保存してください"), e)
        })
    }
}

pub fn make_dir_failed(path: &str) -> impl FnOnce(std::io::Error) -> String + '_ {
    move |e| {
        text_of(e, |e| {
            messages::with_cause(
                &format!(
                    "{path} のフォルダを作れませんでした。書く権限と空き容量を確かめてください"
                ),
                e,
            )
        })
    }
}

pub fn create_failed(path: &str) -> impl FnOnce(std::io::Error) -> String + '_ {
    move |e| {
        text_of(e, |e| {
            messages::with_cause(&format!("{path} を作れませんでした。同じ名前の項目が無いかと、書く権限を確かめてください"), e)
        })
    }
}

pub fn rename_failed(path: &str) -> impl FnOnce(std::io::Error) -> String + '_ {
    move |e| {
        text_of(e, |e| {
            messages::with_cause(&format!("{path} の名前を変えられませんでした。書く権限を確かめてから、もう一度「名前を変える」を選んでください"), e)
        })
    }
}

/// A rename of an item the registered workspaces do not hold.
pub fn rename_outside(path: &str) -> String {
    format!("{path} はワークスペースの中に無いため、名前を変えられません。Finder で名前を変えてください")
}

pub fn move_failed<'a>(from: &'a str, to: &'a str) -> impl FnOnce(std::io::Error) -> String + 'a {
    move |e| {
        text_of(e, |e| {
            messages::with_cause(&format!("{from} を {to} に移せませんでした。書く権限と空き容量を確かめてから、もう一度操作してください"), e)
        })
    }
}

pub fn remove_failed(path: &str) -> impl FnOnce(std::io::Error) -> String + '_ {
    move |e| {
        text_of(e, |e| {
            messages::with_cause(
                &format!(
                    "{path} を消せませんでした。書く権限を確かめてから、もう一度操作してください"
                ),
                e,
            )
        })
    }
}

pub fn copy_failed<'a>(from: &'a str, to: &'a str) -> impl FnOnce(std::io::Error) -> String + 'a {
    move |e| {
        text_of(e, |e| {
            messages::with_cause(&format!("{from} を {to} にコピーできませんでした。書く権限と空き容量を確かめてから、もう一度コピーしてください"), e)
        })
    }
}

/// The trash's folder (docs/adr/0033) could not be made.
pub fn trash_failed(e: impl std::fmt::Display) -> String {
    messages::with_cause("ゴミ箱のフォルダを用意できませんでした。空き容量と、~/Library/Application Support に書けるかを確かめてください", e)
}

/// A temporary folder in the app's cache could not be made.
pub fn temp_failed(e: impl std::fmt::Display) -> String {
    messages::with_cause(
        "一時のフォルダを作れませんでした。空き容量を確かめてください",
        e,
    )
}

/// A temporary folder's name from the screen that is not one plain name.
pub fn temp_name_refused(name: &str) -> String {
    messages::internal(&format!(
        "一時のフォルダの名前として使えない名前です：{name}"
    ))
}

/// A write of bytes whose request has no path or no bytes.
pub fn bytes_request_broken() -> String {
    messages::internal("画像の書き込みの要求に、書く先のパスか中身がありません")
}

/// Refuses to write where a symbolic link is (docs/adr/0045).
pub fn not_link(path: &Path) -> std::io::Result<()> {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.file_type().is_symlink() => Err(own(
            ErrorKind::Other,
            format!(
                "{} はシンボリックリンクのため書きません。リンク先のファイルを開いて編集してください",
                path.display()
            ),
        )),
        _ => Ok(()),
    }
}

/// Renames one entry within its parent, without replacing an existing entry.
/// The registered workspace root itself cannot be moved by this operation.
pub fn rename_path(from: &Path, to: &Path, workspace: &Path) -> std::io::Result<()> {
    let invalid = |text: &str| own(ErrorKind::InvalidInput, text.to_owned());
    let name = to.file_name().and_then(|n| n.to_str()).unwrap_or_default();
    if name.is_empty() || name == "." || name == ".." || name.contains('/') || name.contains('\\') {
        return Err(invalid(
            "新しい名前が一つの名前ではないため、名前を変えられません。/ を含まない名前を入れてください",
        ));
    }
    not_link(from)?;
    let from = from.canonicalize()?;
    let workspace = workspace.canonicalize()?;
    let parent = to
        .parent()
        .ok_or_else(|| invalid(&messages::internal("改名の先に親フォルダがありません")))?
        .canonicalize()?;
    if from == workspace || !from.starts_with(&workspace) || from.parent() != Some(parent.as_path())
    {
        return Err(invalid(
            "ワークスペースそのものか、ほかのフォルダへの改名のため、名前を変えられません。同じフォルダの中での名前を入れてください",
        ));
    }
    let project = from
        .ancestors()
        .take_while(|p| p.starts_with(&workspace))
        .filter(|p| p.join("manifest.toml").is_file())
        .last();
    if project.is_some_and(|root| {
        from.parent().is_some_and(|parent| same_file(parent, root))
            && ["plot.csv", "manifest.toml", "style.toml"]
                .iter()
                .any(|name| same_file(&from, &root.join(name)))
    }) {
        return Err(invalid(
            "manifest.toml、plot.csv、style.toml は Golem が名前で読むプロジェクトの設定ファイルのため、名前を変えられません。名前はそのままにしてください",
        ));
    }
    let to = parent.join(name);
    if std::fs::symlink_metadata(&to).is_ok() {
        return Err(own(
            ErrorKind::AlreadyExists,
            "同じ名前の項目がすでにあるため、名前を変えられません。ほかの名前を入れてください"
                .into(),
        ));
    }
    rename_without_replacing(&from, &to)
}

#[cfg(target_os = "macos")]
pub(crate) fn rename_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::raw::{c_char, c_int, c_uint};
    use std::os::unix::ffi::OsStrExt;

    extern "C" {
        fn renamex_np(from: *const c_char, to: *const c_char, flags: c_uint) -> c_int;
    }
    const RENAME_EXCL: c_uint = 0x0000_0004;
    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    // RENAME_EXCL makes the existence check atomic with the rename on macOS.
    if unsafe { renamex_np(from.as_ptr(), to.as_ptr(), RENAME_EXCL) } == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(target_os = "linux")]
pub(crate) fn rename_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    extern "C" {
        fn renameat2(
            from_fd: i32,
            from: *const std::ffi::c_char,
            to_fd: i32,
            to: *const std::ffi::c_char,
            flags: u32,
        ) -> i32;
    }
    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    // SAFETY: both C strings live until the operation returns.
    if unsafe { renameat2(-100, from.as_ptr(), -100, to.as_ptr(), 1) } == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub(crate) fn rename_without_replacing(_: &Path, _: &Path) -> std::io::Result<()> {
    Err(own(
        ErrorKind::Unsupported,
        "この OS では置き換えをしない改名を使えないため、名前を変えられません。macOS の Aleph で名前を変えてください".into(),
    ))
}

pub fn create_entry(path: &Path, dir: bool) -> std::io::Result<()> {
    let name = path
        .file_name()
        .and_then(|part| part.to_str())
        .unwrap_or_default();
    if name.is_empty() || name == "." || name == ".." || name.contains('\\') {
        return Err(own(
            ErrorKind::InvalidInput,
            "名前が一つの名前ではないため、項目を作れません。ほかの名前を入れてください".into(),
        ));
    }
    let parent = path.parent().ok_or_else(|| {
        own(
            ErrorKind::InvalidInput,
            messages::internal("作る項目に親フォルダがありません"),
        )
    })?;
    not_link(parent)?;
    if dir {
        std::fs::create_dir(path)
    } else {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map(|_| ())
    }
}

pub fn write_text(path: &Path, content: &str) -> std::io::Result<()> {
    not_link(path)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, content)
}

/// Creates a text file and its parent directories without replacing any existing file.
pub fn write_new_text(path: &Path, content: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?
        .write_all(content.as_bytes())
}

/// Writes bytes (a pasted image, docs/adr/0031), making the parent directories.
pub fn write_bytes(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    not_link(path)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, bytes)
}

/// A percent-encoded UTF-8 string decoded (the path sent in a header); None when broken.
pub fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Moves a file or folder (to the trash and back, docs/adr/0033), making the
/// parent; across volumes, by copying and then removing.
pub fn move_path(from: &Path, to: &Path) -> std::io::Result<()> {
    not_link(to)?;
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    match std::fs::rename(from, to) {
        Ok(()) => Ok(()),
        Err(e) if e.raw_os_error() == Some(18) => copy_then_remove(from, to),
        Err(e) => Err(e),
    }
}

/// A move across volumes (EXDEV): the copy is made whole before the source goes.
pub fn copy_then_remove(from: &Path, to: &Path) -> std::io::Result<()> {
    fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
        if from.is_dir() {
            std::fs::create_dir_all(to)?;
            for e in std::fs::read_dir(from)? {
                let e = e?;
                copy(&e.path(), &to.join(e.file_name()))?;
            }
            Ok(())
        } else {
            if let Some(parent) = to.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::copy(from, to).map(|_| ())
        }
    }
    copy(from, to)?;
    remove_path(from)
}

/// Removes a file or a folder with all it holds.
pub fn remove_path(path: &Path) -> std::io::Result<()> {
    if path.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}

pub fn copy_file(from: &Path, to: &Path) -> std::io::Result<()> {
    not_link(to)?;
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::copy(from, to).map(|_| ())
}

pub fn list_dir(path: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(path)
        .map(|rd| {
            rd.filter_map(Result::ok)
                .filter(|e| e.file_type().is_ok_and(|t| !t.is_symlink()))
                .map(|e| e.path().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

#[cfg(test)]
pub mod testdir {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static N: AtomicUsize = AtomicUsize::new(0);

    /// A fresh directory under the system's temporary directory.
    pub fn fresh(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "aleph-test-{}-{}-{}",
            std::process::id(),
            tag,
            N.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0189_i2_an_os_error_follows_alephs_text_in_parentheses() {
        let d = testdir::fresh("adr0189-read");
        let missing = d.join("none.gm");
        let e = std::fs::read(&missing).unwrap_err();
        let shown = read_failed(&missing.to_string_lossy())(e);
        let head = format!(
            "{} を読めませんでした。ファイルがあるかと、読む権限があるかを確かめてください（",
            missing.display()
        );
        assert!(shown.starts_with(&head), "{shown}");
        assert!(shown.ends_with('）') && shown.len() > head.len() + "）".len());
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0189_i1_alephs_own_reason_is_shown_alone_with_its_next_step() {
        let d = testdir::fresh("adr0189-rename");
        std::fs::write(d.join("a.gm"), "").unwrap();
        std::fs::write(d.join("b.gm"), "").unwrap();
        let e = rename_path(&d.join("a.gm"), &d.join("b.gm"), &d).unwrap_err();
        assert_eq!(e.kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(
            rename_failed("a.gm")(e),
            "同じ名前の項目がすでにあるため、名前を変えられません。ほかの名前を入れてください"
        );
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0189_i1_a_name_that_is_not_one_name_says_what_to_enter() {
        let e = create_entry(Path::new("/w/.."), false).unwrap_err();
        assert_eq!(
            create_failed("/w/..")(e),
            "名前が一つの名前ではないため、項目を作れません。ほかの名前を入れてください"
        );
    }

    #[test]
    fn adr0093_i1_i2_new_sheet_preserves_existing_content_on_collision() {
        let root = testdir::fresh("new-sheet");
        let sheet = root.join("chapters/01.gm");
        write_new_text(&sheet, "# manuscript\n").unwrap();
        let collision = write_new_text(&sheet, "# replacement\n").unwrap_err();
        assert_eq!(collision.kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read_to_string(&sheet).unwrap(), "# manuscript\n");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn adr0065_i1_i2_creates_one_entry_and_preserves_existing() {
        let root = testdir::fresh("tree-create");
        let nested = root.join("draft");
        std::fs::create_dir(&nested).unwrap();
        for parent in [&root, &nested] {
            let sheet = parent.join("opening.gm");
            create_entry(&sheet, false).unwrap();
            assert_eq!(std::fs::read(&sheet).unwrap(), b"");
            std::fs::write(&sheet, "original").unwrap();
            assert!(create_entry(&sheet, false).is_err());
            assert_eq!(std::fs::read_to_string(&sheet).unwrap(), "original");
            let folder = parent.join("images");
            create_entry(&folder, true).unwrap();
            assert!(create_entry(&folder, true).is_err());
            assert_eq!(
                std::fs::read_dir(parent).unwrap().count(),
                if parent == &root { 3 } else { 2 }
            );
        }
        assert!(create_entry(&root.join("missing/child"), false).is_err());
        assert!(!root.join("missing").exists());
    }

    #[test]
    fn adr0070_i1_protects_only_the_project_root_files() {
        let d = testdir::fresh("rename-protected");
        let project = d.join("project");
        write_text(&project.join("manifest.toml"), "manifest.toml").unwrap();
        for name in ["plot.csv", "manifest.toml", "style.toml"] {
            write_text(&project.join(name), name).unwrap();
            assert!(rename_path(
                &project.join(name),
                &project.join(format!("new-{name}")),
                &d
            )
            .is_err());
            assert_eq!(std::fs::read_to_string(project.join(name)).unwrap(), name);
            if name != "manifest.toml" {
                write_text(&project.join("draft").join(name), name).unwrap();
                rename_path(
                    &project.join("draft").join(name),
                    &project.join("draft").join(format!("new-{name}")),
                    &d,
                )
                .unwrap();
            }
        }
        let alternate_case = project.join("PLOT.CSV");
        if alternate_case.exists() {
            assert!(rename_path(&alternate_case, &project.join("renamed.csv"), &d).is_err());
            assert_eq!(
                std::fs::read_to_string(project.join("plot.csv")).unwrap(),
                "plot.csv"
            );
        }
        write_text(&project.join("draft/manifest.toml"), "nested").unwrap();
        write_text(&project.join("draft/style.toml"), "style").unwrap();
        rename_path(
            &project.join("draft/style.toml"),
            &project.join("draft/body.toml"),
            &d,
        )
        .unwrap();
    }

    #[test]
    fn adr0070_i3_cancelled_or_invalid_destination_never_changes_contents() {
        let d = testdir::fresh("rename-invalid");
        write_text(&d.join("a.gm"), "first").unwrap();
        write_text(&d.join("b.gm"), "second").unwrap();
        for to in [
            d.join("a.gm"),
            d.join("b.gm"),
            d.join("../outside.gm"),
            d.join("sub/x.gm"),
        ] {
            assert!(rename_path(&d.join("a.gm"), &to, &d).is_err());
        }
        assert_eq!(std::fs::read_to_string(d.join("a.gm")).unwrap(), "first");
        assert_eq!(std::fs::read_to_string(d.join("b.gm")).unwrap(), "second");
    }

    #[test]
    fn adr0070_i3_cannot_overwrite_a_protected_destination() {
        let d = testdir::fresh("rename-target");
        write_text(&d.join("project/manifest.toml"), "manifest").unwrap();
        write_text(&d.join("project/plot.csv"), "plot").unwrap();
        write_text(&d.join("project/draft.csv"), "draft").unwrap();
        assert!(rename_path(
            &d.join("project/draft.csv"),
            &d.join("project/plot.csv"),
            &d
        )
        .is_err());
        assert_eq!(
            std::fs::read_to_string(d.join("project/plot.csv")).unwrap(),
            "plot"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("project/draft.csv")).unwrap(),
            "draft"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn adr0070_i3_rename_flag_refuses_a_destination_created_after_validation() {
        let d = testdir::fresh("rename-race");
        write_text(&d.join("source.gm"), "source").unwrap();
        write_text(&d.join("destination.gm"), "destination").unwrap();
        assert!(rename_without_replacing(&d.join("source.gm"), &d.join("destination.gm")).is_err());
        assert_eq!(
            std::fs::read_to_string(d.join("source.gm")).unwrap(),
            "source"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("destination.gm")).unwrap(),
            "destination"
        );
    }

    #[test]
    fn adr0070_i4_folder_rename_keeps_descendant_files() {
        let d = testdir::fresh("rename-folder");
        write_text(&d.join("project/manifest.toml"), "project").unwrap();
        write_text(&d.join("project/chapters/part/one.gm"), "draft").unwrap();
        rename_path(&d.join("project"), &d.join("novel"), &d).unwrap();
        assert_eq!(
            std::fs::read_to_string(d.join("novel/chapters/part/one.gm")).unwrap(),
            "draft"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("novel/manifest.toml")).unwrap(),
            "project"
        );
    }

    #[test]
    fn adr0067_i2_visibility_follows_nested_gitignore_and_hidden_conditions() {
        let d = testdir::fresh("visibility");
        for (path, text) in [
            (".gitignore", "ignored/\n*.md\n!keep.md\n"),
            ("ignored/a.gm", "a"),
            (".draft.md", "draft"),
            ("keep.md", "keep"),
            ("nested/.gitignore", "hide.md\n"),
            ("nested/hide.md", "hide"),
            ("nested/keep.gm", "keep"),
            ("build/a.gm", "fixed"),
        ] {
            write_text(&d.join(path), text).unwrap();
        }
        let names = |hidden, ignored| {
            fn paths(entries: &[Entry]) -> Vec<String> {
                entries
                    .iter()
                    .flat_map(|entry| {
                        let mut out = vec![entry.path.clone()];
                        out.extend(paths(&entry.children));
                        out
                    })
                    .collect()
            }
            paths(&tree_with_visibility(&d, hidden, ignored))
                .iter()
                .map(|p| p.strip_prefix(d.to_str().unwrap()).unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        let default = names(false, true);
        assert!(default.contains(&"/ignored/a.gm".into()));
        assert!(default.contains(&"/nested/hide.md".into()));
        assert!(!default.contains(&"/.draft.md".into()));
        assert!(!default.contains(&"/build".into()));
        let filtered = names(true, false);
        assert!(filtered.contains(&"/.gitignore".into()));
        assert!(!filtered.contains(&"/.draft.md".into()));
        assert!(!names(false, false).contains(&"/.draft.md".into()));
        assert!(!names(false, true).contains(&"/.draft.md".into()));
        assert!(names(true, true).contains(&"/.draft.md".into()));
        assert!(filtered.contains(&"/keep.md".into()));
        assert!(!filtered.contains(&"/ignored".into()));
        assert!(!filtered.contains(&"/nested/hide.md".into()));
        assert!(!filtered.contains(&"/build".into()));
    }

    #[cfg(unix)]
    #[test]
    fn adr0067_i2_symlinked_gitignore_is_not_read() {
        use std::os::unix::fs::symlink;
        let d = testdir::fresh("gitignore-symlink");
        write_text(&d.join("outside.rules"), "hidden.gm\n").unwrap();
        write_text(&d.join("ws/hidden.gm"), "text").unwrap();
        symlink(d.join("outside.rules"), d.join("ws/.gitignore")).unwrap();
        let paths = tree_with_visibility(&d.join("ws"), false, false);
        assert!(paths.iter().any(|entry| entry.name == "hidden.gm"));
    }

    #[test]
    fn tree_hides_dot_and_build_directories_and_sorts_directories_first() {
        let d = testdir::fresh("tree");
        for p in [
            "b/x.gm",
            "a.gm",
            ".git/HEAD",
            "build/out.pdf",
            "node_modules/m.js",
            "c/.hidden",
            "target/t",
            "dist/d",
        ] {
            write_text(&d.join(p), "x").unwrap();
        }
        let t = tree(&d);
        let names: Vec<_> = t.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["b", "c", "a.gm"]);
        assert_eq!(t[0].children.len(), 1);
        assert!(t[1].children.is_empty(), ".hidden is not shown");
    }

    #[test]
    fn adr0150_i3_staging_is_hidden_even_with_hidden_files_enabled() {
        let root = testdir::fresh("template-stage-tree");
        write_text(
            &root.join(".aleph-template-12-1/manifest.toml"),
            "title = 'unfinished'",
        )
        .unwrap();
        write_text(&root.join(".ordinary/keep.gm"), "keep").unwrap();
        let names: Vec<_> = tree_with_visibility(&root, true, true)
            .into_iter()
            .map(|entry| entry.name)
            .collect();
        assert!(names.contains(&".ordinary".to_owned()));
        assert!(!names
            .iter()
            .any(|name| name.starts_with(".aleph-template-")));
    }

    fn all_paths(entries: &[Entry], root: &Path) -> Vec<String> {
        entries
            .iter()
            .flat_map(|e| {
                std::iter::once(
                    Path::new(&e.path)
                        .strip_prefix(root)
                        .unwrap()
                        .to_string_lossy()
                        .to_string(),
                )
                .chain(all_paths(&e.children, root))
            })
            .collect()
    }

    #[cfg(unix)]
    #[test]
    fn adr0255_i1_tree_includes_only_regular_files_and_keeps_visibility_rules() {
        let root = testdir::fresh("tex-tree");
        for path in [
            "book/manifest.toml",
            "book/.gitignore",
            "book/draft/a.TEX",
            "book/other/a.tex",
            "book/.hidden/a.tex",
            "book/ignored.tex",
            "book/build/output.tex",
            "book/target/hidden.tex",
        ] {
            write_text(&root.join(path), "text").unwrap();
        }
        write_text(&root.join("book/.gitignore"), "ignored.tex\nbuild/\n").unwrap();
        std::os::unix::fs::symlink("ignored.tex", root.join("book/link.tex")).unwrap();
        let fifo =
            std::ffi::CString::new(root.join("book/pipe.tex").as_os_str().as_encoded_bytes())
                .unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);

        for (show_hidden, show_ignored) in
            [(false, false), (false, true), (true, false), (true, true)]
        {
            let paths = all_paths(
                &tree_with_visibility(&root, show_hidden, show_ignored),
                &root,
            );
            let has = |path: &str| paths.iter().any(|p| p == path);
            assert!(has("book/draft/a.TEX"));
            assert!(has("book/other/a.tex"));
            assert!(has("book/build/output.tex"));
            assert_eq!(has("book/.hidden/a.tex"), show_hidden);
            assert_eq!(has("book/ignored.tex"), show_ignored);
            assert!(!has("book/target/hidden.tex"));
            assert!(!has("book/link.tex"));
            assert!(!has("book/pipe.tex"));
        }
    }

    #[test]
    fn adr0077_i1_a_projects_build_is_listed_with_every_kind_and_others_are_not() {
        let d = testdir::fresh("build-shown");
        for p in [
            "novel/manifest.toml",
            "novel/build/pdf/x.pdf",
            "novel/build/html/index.html",
            "novel/build/.cache",
            "novel/chapters/build/inner.gm",
            "notes/build/out.pdf",
            "novel/node_modules/m.js",
            "novel/target/t",
            "novel/dist/d",
        ] {
            write_text(&d.join(p), "x").unwrap();
        }
        let paths = all_paths(&tree(&d), &d);
        for p in [
            "novel/build",
            "novel/build/pdf/x.pdf",
            "novel/build/html/index.html",
        ] {
            assert!(paths.contains(&p.to_string()), "{p} in {paths:?}");
        }
        for p in [
            "novel/build/.cache",
            "novel/chapters/build",
            "notes/build",
            "novel/node_modules",
            "novel/target",
            "novel/dist",
        ] {
            assert!(!paths.contains(&p.to_string()), "{p} not in {paths:?}");
        }
        let hidden = all_paths(&tree_with_visibility(&d, true, true), &d);
        assert!(hidden.contains(&"novel/build/.cache".to_string()));
    }

    #[test]
    fn adr0077_i1_a_root_project_shows_its_build_but_not_a_nested_projects() {
        let d = testdir::fresh("build-root");
        for p in [
            "manifest.toml",
            "build/text/a.txt",
            "inner/manifest.toml",
            "inner/build/b.pdf",
        ] {
            write_text(&d.join(p), "x").unwrap();
        }
        let paths = all_paths(&tree(&d), &d);
        assert!(paths.contains(&"build/text/a.txt".to_string()));
        assert!(!paths.contains(&"inner/build".to_string()));
    }

    #[test]
    fn adr0077_i1_the_gitignore_setting_does_not_hide_a_projects_build() {
        let d = testdir::fresh("build-ignored");
        write_text(&d.join("novel/manifest.toml"), "x").unwrap();
        write_text(&d.join("novel/.gitignore"), "build/\n*.pdf\n").unwrap();
        write_text(&d.join("novel/build/pdf/x.pdf"), "x").unwrap();
        write_text(&d.join("novel/a.pdf"), "x").unwrap();
        let paths = all_paths(&tree_with_visibility(&d, false, false), &d);
        assert!(paths.contains(&"novel/build/pdf/x.pdf".to_string()));
        assert!(!paths.contains(&"novel/a.pdf".to_string()));
    }

    #[cfg(unix)]
    #[test]
    fn adr0077_i1_symlinks_in_a_projects_build_are_not_listed() {
        use std::os::unix::fs::symlink;
        let d = testdir::fresh("build-symlink");
        write_text(&d.join("novel/manifest.toml"), "x").unwrap();
        write_text(&d.join("novel/build/a.pdf"), "x").unwrap();
        symlink(d.join("novel/build/a.pdf"), d.join("novel/build/link.pdf")).unwrap();
        let paths = all_paths(&tree(&d), &d);
        assert!(paths.contains(&"novel/build/a.pdf".to_string()));
        assert!(!paths.contains(&"novel/build/link.pdf".to_string()));
    }

    #[test]
    fn a_file_named_build_is_shown() {
        let d = testdir::fresh("buildfile");
        write_text(&d.join("build"), "x").unwrap();
        assert_eq!(tree(&d).len(), 1);
    }

    #[test]
    fn write_and_copy_make_parent_directories() {
        let d = testdir::fresh("write");
        write_text(&d.join("a/b/c.txt"), "日本語").unwrap();
        copy_file(&d.join("a/b/c.txt"), &d.join("x/y/z.txt")).unwrap();
        assert_eq!(
            std::fs::read_to_string(d.join("x/y/z.txt")).unwrap(),
            "日本語"
        );
    }

    #[test]
    fn list_dir_is_sorted_and_empty_for_a_missing_directory() {
        let d = testdir::fresh("list");
        write_text(&d.join("b"), "").unwrap();
        write_text(&d.join("a"), "").unwrap();
        let v = list_dir(&d);
        assert!(v[0].ends_with("/a") && v[1].ends_with("/b"));
        assert!(list_dir(&d.join("none")).is_empty());
    }

    #[test]
    fn write_bytes_makes_parent_directories_and_writes_the_bytes() {
        let d = testdir::fresh("bytes");
        let p = d.join("images/a.png");
        write_bytes(&p, &[0x89, b'P', b'N', b'G']).unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), vec![0x89, b'P', b'N', b'G']);
    }

    #[test]
    fn percent_decoding_reads_utf8_and_refuses_broken_input() {
        assert_eq!(
            percent_decode("/w/%E7%94%BB%E5%83%8F/a%20b.png").as_deref(),
            Some("/w/画像/a b.png")
        );
        assert_eq!(percent_decode("plain"), Some("plain".to_string()));
        assert_eq!(percent_decode("%E7%9"), None);
        assert_eq!(percent_decode("%FF"), None);
    }

    #[test]
    fn moving_a_folder_makes_the_parent_and_keeps_its_contents() {
        let d = testdir::fresh("move");
        write_text(&d.join("src/a/b.gm"), "x").unwrap();
        move_path(&d.join("src/a"), &d.join("trash/1/a")).unwrap();
        assert!(!d.join("src/a").exists());
        assert_eq!(
            std::fs::read_to_string(d.join("trash/1/a/b.gm")).unwrap(),
            "x"
        );
    }

    #[test]
    fn copying_then_removing_is_the_same_as_a_move() {
        let d = testdir::fresh("copymove");
        write_text(&d.join("src/a/b.gm"), "x").unwrap();
        write_text(&d.join("src/a/c/d.md"), "y").unwrap();
        copy_then_remove(&d.join("src/a"), &d.join("dst/a")).unwrap();
        assert!(!d.join("src/a").exists());
        assert_eq!(
            std::fs::read_to_string(d.join("dst/a/c/d.md")).unwrap(),
            "y"
        );
    }

    #[test]
    fn removing_a_file_or_a_folder() {
        let d = testdir::fresh("remove");
        write_text(&d.join("f.gm"), "x").unwrap();
        write_text(&d.join("dir/g.gm"), "y").unwrap();
        remove_path(&d.join("f.gm")).unwrap();
        remove_path(&d.join("dir")).unwrap();
        assert!(!d.join("f.gm").exists() && !d.join("dir").exists());
    }
}

#[cfg(test)]
mod link_tests {
    // symbolic links are not followed nor written through (docs/adr/0045)
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn a_looping_link_ends_the_tree_and_is_not_shown() {
        let d = testdir::fresh("loop");
        write_text(&d.join("a.gm"), "x").unwrap();
        symlink(&d, d.join("again")).unwrap();
        let t = tree(&d);
        assert_eq!(
            t.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            vec!["a.gm"]
        );
    }

    #[test]
    fn links_to_the_outside_are_not_shown_nor_listed() {
        let d = testdir::fresh("outlinks");
        write_text(&d.join("out/secret.md"), "x").unwrap();
        write_text(&d.join("ws/a.md"), "x").unwrap();
        symlink(d.join("out"), d.join("ws/docs")).unwrap();
        symlink(d.join("out/secret.md"), d.join("ws/memo.md")).unwrap();
        let names: Vec<_> = tree(&d.join("ws")).into_iter().map(|e| e.name).collect();
        assert_eq!(names, vec!["a.md"]);
        assert_eq!(list_dir(&d.join("ws")).len(), 1);
    }

    #[test]
    fn the_tree_stops_at_its_depth_limit() {
        let d = testdir::fresh("deep");
        let deep = (0..70).fold(d.clone(), |p, i| p.join(format!("d{i}")));
        write_text(&deep.join("x.gm"), "x").unwrap();
        fn depth(es: &[Entry]) -> usize {
            es.iter().map(|e| 1 + depth(&e.children)).max().unwrap_or(0)
        }
        assert_eq!(depth(&tree(&d)), MAX_DEPTH);
    }

    #[test]
    fn writing_through_a_link_is_refused_and_its_target_stays() {
        let d = testdir::fresh("writelink");
        write_text(&d.join("target.txt"), "original").unwrap();
        write_text(&d.join("src.txt"), "new").unwrap();
        symlink(d.join("target.txt"), d.join("memo.md")).unwrap();
        assert!(write_text(&d.join("memo.md"), "x").is_err());
        assert!(write_bytes(&d.join("memo.md"), b"x").is_err());
        assert!(copy_file(&d.join("src.txt"), &d.join("memo.md")).is_err());
        assert!(move_path(&d.join("src.txt"), &d.join("memo.md")).is_err());
        assert_eq!(
            std::fs::read_to_string(d.join("target.txt")).unwrap(),
            "original"
        );
        assert!(d.join("src.txt").exists());
    }
}
