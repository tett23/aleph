//! Applies a checked move and its disk edits inside one workspace (ADR 0100).
use crate::fsops::{Entry, MAX_DEPTH};
use crate::platform::{self, FileId};
use crate::web_path::web_path;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File, TryLockError};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

type Result<T> = std::result::Result<T, String>;
const MANIFEST: &str = "manifest.toml";
static ACTIVE: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn at(path: &Path, why: impl std::fmt::Display) -> String {
    format!("{}: {why}", path.display())
}

#[derive(Serialize)]
pub struct Inventory {
    pub entries: Vec<Entry>,
    #[serde(serialize_with = "crate::web_path::many")]
    pub projects: Vec<PathBuf>,
}

#[derive(Deserialize)]
pub struct Plan {
    pub workspace: PathBuf,
    pub from: PathBuf,
    pub to: PathBuf,
    /// A rename in the same folder (docs/adr/0071) instead of a move into another folder (docs/adr/0100).
    #[serde(default)]
    pub rename: bool,
    pub documents: Vec<Document>,
    pub directories: Vec<Directory>,
    pub writes: Vec<DiskWrite>,
}

/// The reference edits after a move made outside Aleph (docs/adr/0108): no move, only writes checked
/// against the texts the plan read.
#[derive(Deserialize)]
pub struct WritePlan {
    pub workspace: PathBuf,
    pub documents: Vec<Document>,
    pub writes: Vec<DiskWrite>,
}

#[derive(Deserialize)]
pub struct Document {
    pub path: PathBuf,
    pub text: String,
}

#[derive(Deserialize)]
pub struct Directory {
    pub path: PathBuf,
    pub entries: Vec<DirectoryEntry>,
}

#[derive(Clone, Deserialize, Eq, Ord, PartialEq, PartialOrd)]
pub struct DirectoryEntry {
    pub path: PathBuf,
    pub kind: String,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct DiskWrite {
    pub path: PathBuf,
    pub before: Option<String>,
    /// `None` takes the file away (docs/adr/0368).
    pub after: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub moved: bool,
    pub error: Option<String>,
    #[serde(serialize_with = "crate::web_path::many")]
    pub remaining_writes: Vec<PathBuf>,
}

fn children(dir: &Path) -> Result<Vec<DirectoryEntry>> {
    let mut entries = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| at(dir, e))? {
        let entry = entry.map_err(|e| at(dir, e))?;
        let path = entry.path();
        let kind = entry.file_type().map_err(|e| at(&path, e))?;
        let kind = if kind.is_symlink() {
            "symlink"
        } else if kind.is_dir() {
            "directory"
        } else if kind.is_file() {
            "file"
        } else {
            // A special filesystem entry is not a source file, but cannot be
            // represented in the move contract's directory inventory.
            return Err(at(
                &path,
                "error[A03107]: 通常のファイルまたはフォルダではありません",
            ));
        };
        path.to_str()
            .ok_or_else(|| at(&path, "error[A03108]: UTF-8 のパスではありません"))?;
        entries.push(DirectoryEntry {
            path,
            kind: kind.into(),
        });
    }
    entries.sort();
    Ok(entries)
}

/// A rename without the plan that updates every reference in the workspace (docs/adr/0265).
pub fn rename_without_plan() -> String {
    crate::messages::internal("error[A03043]: ファイルの名前を、参照を更新する計画なしに変えようとしました。改名には、ワークスペース内のすべての参照を更新できる計画が必要です")
}

/// Enumerates actual projects, those inside a project included but not the copies in a
/// project's `build/` (docs/adr/0355), and the default tree without suppressing I/O errors.
pub fn inventory(root: &Path) -> Result<Inventory> {
    fn walk(
        dir: &Path,
        level: usize,
        in_build: bool,
        visible: bool,
        projects: &mut Vec<PathBuf>,
    ) -> Result<Vec<Entry>> {
        let entries = children(dir)?;
        let project = !in_build
            && entries
                .iter()
                .any(|e| e.kind == "file" && e.path.file_name().is_some_and(|n| n == MANIFEST));
        if project {
            projects.push(dir.to_owned());
        }
        let mut tree = Vec::new();
        for e in entries {
            let name = e.path.file_name().unwrap().to_str().unwrap();
            let is_dir = e.kind == "directory";
            let include = visible
                && level < MAX_DEPTH
                && e.kind != "symlink"
                && crate::fsops::shown(name, is_dir, false, project);
            let below = if is_dir {
                let build = in_build || (project && name == "build");
                walk(&e.path, level + 1, build, include, projects)?
            } else {
                Vec::new()
            };
            if let Some(path) = web_path(&e.path).filter(|_| include) {
                tree.push(Entry {
                    path,
                    name: name.into(),
                    dir: is_dir,
                    children: below,
                });
            }
        }
        tree.sort_by(|a, b| b.dir.cmp(&a.dir).then(a.name.cmp(&b.name)));
        Ok(tree)
    }
    let mut projects = Vec::new();
    let entries = walk(root, 0, false, true, &mut projects)?;
    Ok(Inventory { entries, projects })
}

/// A path below the registered root, with all existing suffix components checked.
fn inside(root: &Path, path: &Path, missing: bool) -> Result<()> {
    let rest = path.strip_prefix(root).map_err(|e| at(path, e))?;
    let mut cursor = root.to_owned();
    let mut parts = rest.components().peekable();
    while let Some(part) = parts.next() {
        let Component::Normal(name) = part else {
            return Err(at(path, "error[A03109]: 不正な相対パスです"));
        };
        cursor.push(name);
        match fs::symlink_metadata(&cursor) {
            Ok(m) if m.file_type().is_symlink() => {
                return Err(at(&cursor, "error[A03110]: シンボリックリンクは使えません"))
            }
            Ok(m) if parts.peek().is_some() && !m.is_dir() => {
                return Err(at(&cursor, "error[A03111]: 親フォルダではありません"))
            }
            Ok(_) => {}
            Err(e) if missing && e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(at(&cursor, e)),
        }
    }
    Ok(())
}

fn read_optional(path: &Path) -> Result<Option<String>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => fs::read_to_string(path).map(Some).map_err(|e| at(path, e)),
        Ok(_) => Err(at(path, "error[A03112]: 通常のファイルではありません")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(at(path, e)),
    }
}

pub fn inspect_text(root: &Path, path: &Path) -> Result<Option<String>> {
    inside(root, path, true)?;
    read_optional(path)
}

fn owner<'a>(path: &Path, projects: &'a [PathBuf]) -> Option<&'a Path> {
    projects
        .iter()
        .filter(|p| path.starts_with(p))
        .max_by_key(|p| p.components().count())
        .map(PathBuf::as_path)
}

fn validate(plan: &Plan, registered: &[PathBuf]) -> Result<()> {
    let Plan {
        workspace,
        from,
        to,
        ..
    } = plan;
    let to_parent = to
        .parent()
        .ok_or_else(|| at(to, "error[A03113]: 親フォルダがありません"))?;
    if !registered.contains(workspace)
        || registered.iter().any(|r| r.starts_with(from))
        || owner(from, registered) != Some(workspace)
        || owner(to_parent, registered) != Some(workspace)
    {
        return Err(at(
            from,
            "error[A03114]: 同じ登録済みワークスペース内で移動してください",
        ));
    }
    if !fs::symlink_metadata(workspace)
        .map_err(|e| at(workspace, e))?
        .is_dir()
    {
        return Err(at(workspace, "error[A03115]: 通常のフォルダではありません"));
    }
    if plan.rename {
        if from == workspace
            || from.parent() != Some(to_parent)
            || to.file_name().is_none()
            || from.file_name() == to.file_name()
        {
            return Err(at(
                to,
                "error[A03119]: 同じフォルダの中で別の名前を付けてください",
            ));
        }
    } else if from == workspace
        || from.file_name() != to.file_name()
        || from.parent() == Some(to_parent)
        || to.starts_with(from)
    {
        return Err(at(
            to,
            "error[A03116]: 同名の項目を別の親フォルダに移動してください",
        ));
    }
    inside(workspace, from, false)?;
    inside(workspace, to_parent, false)?;
    if !to_parent.is_dir() {
        return Err(at(to_parent, "error[A03111]: 親フォルダではありません"));
    }
    match fs::symlink_metadata(to) {
        Ok(_) => return Err(at(to, "error[A03117]: 同じ名前の項目があります")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(at(to, e)),
    }
    let projects = inventory(workspace)?.projects;
    let setting = |path: &Path| {
        owner(path, &projects).is_some_and(|root| path.parent() == Some(root))
            && path.file_name().is_some_and(|n| {
                ["manifest.toml", "style.toml", "plot.csv"]
                    .iter()
                    .any(|p| n == *p)
            })
    };
    if setting(from) {
        return Err(at(
            from,
            "error[A03118]: プロジェクト直下の設定ファイルは移動できません",
        ));
    }
    if plan.rename && setting(to) {
        return Err(at(
            to,
            "error[A03120]: プロジェクト直下の設定ファイルの名前には変えられません",
        ));
    }
    if owner(to_parent, &projects).is_some() && projects.iter().any(|p| p.starts_with(from)) {
        return Err(at(
            to,
            "error[A03123]: プロジェクトを含む項目は、ほかのプロジェクトの中へ移動できません",
        ));
    }
    Ok(())
}

pub fn moved(path: &Path, from: &Path, to: &Path) -> PathBuf {
    path.strip_prefix(from).map_or_else(
        |_| path.to_owned(),
        |tail| {
            if tail.as_os_str().is_empty() {
                to.to_owned()
            } else {
                to.join(tail)
            }
        },
    )
}

fn relocate(from: &Path, to: &Path) -> Result<()> {
    platform::rename_new(from, to).map_err(|e| {
        if e.kind() == io::ErrorKind::CrossesDevices {
            at(
                to,
                "error[A03124]: 異なるファイルシステムへは移動できません",
            )
        } else {
            at(to, e)
        }
    })
}

fn temporary(path: &Path, content: &str, permissions: Option<fs::Permissions>) -> Result<PathBuf> {
    loop {
        let serial = SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let temporary = path.with_file_name(format!(".aleph-move-{}-{serial}", std::process::id()));
        let mut file = match File::options()
            .write(true)
            .create_new(true)
            .open(&temporary)
        {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(at(&temporary, e)),
        };
        if let Err(error) = file.write_all(content.as_bytes()).and_then(|()| {
            if let Some(mode) = permissions {
                file.set_permissions(mode)
            } else {
                Ok(())
            }
        }) {
            let remove = fs::remove_file(&temporary)
                .err()
                .map(|e| format!("\n{}", at(&temporary, e)))
                .unwrap_or_default();
            return Err(format!("{}{remove}", at(&temporary, error)));
        }
        return Ok(temporary);
    }
}

fn cleanup(path: &Path, expected: Option<&str>) -> Result<()> {
    if read_optional(path)?.as_deref() != expected {
        return Err(at(
            path,
            "error[A03125]: 編集後に変更されたため保持しました",
        ));
    }
    let serial = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let held = path.with_file_name(format!(".aleph-move-{}-{serial}", std::process::id()));
    relocate(path, &held)?;
    let result = (|| {
        if read_optional(&held)?.as_deref() != expected {
            return Err(at(
                path,
                "error[A03125]: 編集後に変更されたため保持しました",
            ));
        }
        fs::remove_file(&held).map_err(|e| at(path, e))
    })();
    if let Err(error) = result {
        return match relocate(&held, path) {
            Ok(()) => Err(error),
            Err(restore) => Err(format!(
                "error[A03126]: {error}\n{restore}\n{} に保持しました",
                held.display()
            )),
        };
    }
    Ok(())
}

/// `published` gets the identity of the file that holds the new text, once it is at `path`, and also when an
/// exchange fails without leaving the old text there (docs/adr/0339).
fn write_checked(
    path: &Path,
    before: Option<&str>,
    after: &str,
    published: &mut Option<FileId>,
) -> Result<()> {
    write_with(platform::exchange, path, before, after, published)
}

/// Changes the text of a file from one to the other, where `None` is no file. A write that goes back is
/// the change the other way.
fn change(
    path: &Path,
    from: Option<&str>,
    to: Option<&str>,
    published: &mut Option<FileId>,
) -> Result<()> {
    match to {
        Some(text) => write_checked(path, from, text, published),
        None => cleanup(path, from),
    }
}

/// The folders of a new file that are missing, the outermost first, from the `.aleph` of its root down.
fn missing_folders(path: &Path) -> Vec<PathBuf> {
    let mut missing: Vec<PathBuf> = path
        .ancestors()
        .skip(1)
        .take_while(|p| p.components().any(|c| c.as_os_str() == ".aleph") && !p.is_dir())
        .map(Path::to_owned)
        .collect();
    missing.reverse();
    missing
}

/// Creates the missing folders of a new file, and adds them to `created`.
fn create_folders(path: &Path, created: &mut Vec<PathBuf>) -> Result<()> {
    for folder in missing_folders(path) {
        match fs::create_dir(&folder) {
            Ok(()) => created.push(folder),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(at(&folder, e)),
        }
    }
    Ok(())
}

fn write_with(
    exchange: impl Fn(&Path, &Path) -> io::Result<()>,
    path: &Path,
    before: Option<&str>,
    after: &str,
    published: &mut Option<FileId>,
) -> Result<()> {
    if read_optional(path)?.as_deref() != before {
        return Err(at(path, "error[A03127]: 計画取得後に本文が変わりました"));
    }
    let permissions = if before.is_some() {
        Some(fs::metadata(path).map_err(|e| at(path, e))?.permissions())
    } else {
        None
    };
    let temp = temporary(path, after, permissions)?;
    // The new text's file keeps its identity through the renames below, so it is read before them.
    let id = match platform::file_id_at(&temp) {
        Ok(id) => id,
        Err(e) => {
            return match cleanup(&temp, Some(after)) {
                Ok(()) => Err(at(&temp, e)),
                Err(left) => Err(format!("{}\n{left}", at(&temp, e))),
            }
        }
    };
    if before.is_none() {
        if let Err(e) = relocate(&temp, path) {
            return match cleanup(&temp, Some(after)) {
                Ok(()) => Err(e),
                Err(left) => Err(format!("{e}\n{left}")),
            };
        }
        *published = Some(id);
        return Ok(());
    }
    // The renames back can fail as well, so what the path has now tells whether it has to go back later.
    let untouched = || matches!(read_optional(path), Ok(ref text) if text.as_deref() == before);
    if let Err(error) = exchange(path, &temp) {
        if !untouched() {
            *published = Some(id);
        }
        if matches!(read_optional(&temp), Ok(None)) {
            return Err(at(path, error));
        }
        return match cleanup(&temp, Some(after)) {
            Ok(()) => Err(at(path, error)),
            Err(left) => Err(format!("{}\n{left}", at(path, error))),
        };
    }
    let displaced = read_optional(&temp);
    if !matches!(displaced, Ok(ref text) if text.as_deref() == before) {
        // Restore the concurrent version only while our new version is still there.
        if read_optional(path)?.as_deref() == Some(after) {
            exchange(path, &temp).map_err(|e| {
                if !untouched() {
                    *published = Some(id);
                }
                format!(
                    "{}\n{}",
                    at(path, e),
                    at(&temp, "error[A03128]: 元の内容をここに保持しました")
                )
            })?;
            cleanup(&temp, Some(after))?;
            return Err(at(path, "error[A03129]: 計画の適用中に本文が変わりました"));
        }
        return Err(format!(
            "{}\n{}",
            at(path, "error[A03125]: 編集後に変更されたため保持しました"),
            at(&temp, "error[A03128]: 元の内容をここに保持しました")
        ));
    }
    *published = Some(id);
    cleanup(&temp, before)
}

/// The hold on a workspace: against this process by `ACTIVE`, against the others by the lock of a file.
struct Active {
    root: PathBuf,
    lock: Option<File>,
}

impl Drop for Active {
    fn drop(&mut self) {
        // Explicit and first: Windows may take its time to unlock a file that is only closed.
        if let Some(lock) = &self.lock {
            let _ = lock.unlock();
        }
        if let Ok(mut active) = ACTIVE.get().unwrap().lock() {
            active.remove(&self.root);
        }
    }
}

/// The item that moves, as it is before the move.
struct Item {
    id: FileId,
    directory: bool,
}

impl Item {
    fn at(path: &Path) -> io::Result<Self> {
        Ok(Self {
            id: platform::file_id_at(path)?,
            directory: fs::symlink_metadata(path)?.is_dir(),
        })
    }

    /// A write of the moved file itself puts another file at its new path: that one is the item from then on
    /// (docs/adr/0342).
    fn wrote(&mut self, path: &Path, to: &Path, id: FileId) {
        if path == to {
            self.id = id;
        }
    }

    fn is_at(&self, path: &Path) -> bool {
        platform::file_id_at(path).is_ok_and(|id| id == self.id)
    }
}

fn check_after_relocation(plan: &Plan, item: &Item, dirs: &[PathBuf]) -> Result<()> {
    for doc in &plan.documents {
        let path = moved(&doc.path, &plan.from, &plan.to);
        let expected = plan
            .writes
            .iter()
            .find(|w| w.path == doc.path)
            .map_or(Some(doc.text.as_str()), |w| w.after.as_deref());
        if inspect_text(&plan.workspace, &path)?.as_deref() != expected {
            return Err(at(
                &path,
                "error[A03130]: 移動処理中に検査対象の本文が変わりました",
            ));
        }
    }
    for dir in &plan.directories {
        let path = moved(&dir.path, &plan.from, &plan.to);
        inside(&plan.workspace, &path, false)?;
        let mut expected: Vec<DirectoryEntry> = dir
            .entries
            .iter()
            .filter(|entry| entry.path != plan.from)
            .map(|entry| DirectoryEntry {
                path: moved(&entry.path, &plan.from, &plan.to),
                kind: entry.kind.clone(),
            })
            .collect();
        let mut add = |entry: PathBuf, kind: &str| {
            if entry.parent() == Some(path.as_path()) {
                expected.push(DirectoryEntry {
                    path: entry,
                    kind: kind.into(),
                });
            }
        };
        add(
            plan.to.clone(),
            if item.directory { "directory" } else { "file" },
        );
        for dir in dirs {
            add(dir.clone(), "directory");
        }
        for write in plan.writes.iter().filter(|w| w.before.is_none()) {
            add(moved(&write.path, &plan.from, &plan.to), "file");
        }
        expected.sort();
        if children(&path)? != expected {
            return Err(at(
                &path,
                "error[A03131]: 移動処理中に検査対象のフォルダの項目が変わりました",
            ));
        }
    }
    if !item.is_at(&plan.to) {
        return Err(at(&plan.to, "error[A03132]: 移動した項目を確認できません"));
    }
    Ok(())
}

fn stages(
    plan: &Plan,
    registered: &[PathBuf],
    records: Option<&Path>,
    mut before_write: impl FnMut(&Path) -> Result<()>,
) -> Result<Outcome> {
    validate(plan, registered)?;
    for d in &plan.documents {
        if inspect_text(&plan.workspace, &d.path)?.as_deref() != Some(d.text.as_str()) {
            return Err(at(&d.path, "error[A03127]: 計画取得後に本文が変わりました"));
        }
    }
    for d in &plan.directories {
        inside(&plan.workspace, &d.path, false)?;
        let mut expected = d.entries.clone();
        expected.sort();
        if children(&d.path)? != expected {
            return Err(at(
                &d.path,
                "error[A03133]: 計画取得後にフォルダの項目が変わりました",
            ));
        }
    }
    let mut paths = HashSet::new();
    for edit in &plan.writes {
        if !paths.insert(&edit.path) {
            return Err(at(
                &edit.path,
                "error[A03134]: 同じファイルを二重に編集できません",
            ));
        }
        if inspect_text(&plan.workspace, &edit.path)? != edit.before {
            return Err(at(
                &edit.path,
                "error[A03127]: 計画取得後に本文が変わりました",
            ));
        }
    }
    let mut item = Item::at(&plan.from).map_err(|e| at(&plan.from, e))?;
    let journal = records
        .map(|dir| {
            recovery::Journal::begin(
                dir,
                &recovery::Record {
                    workspace: plan.workspace.clone(),
                    relocation: Some(recovery::Relocation {
                        from: plan.from.clone(),
                        to: plan.to.clone(),
                        identity: item.id.into(),
                    }),
                    writes: plan.writes.clone(),
                    folders: recovery::missing_folders(&plan.writes),
                },
            )
        })
        .transpose()?;
    if let Err(error) = relocate(&plan.from, &plan.to) {
        return Err(match recovery::settle(journal) {
            Ok(()) => error,
            Err(left) => format!("{error}\n{left}"),
        });
    }
    let mut applied = Vec::new();
    let mut dirs = Vec::new();
    let edit = (|| {
        for edit in &plan.writes {
            let path = moved(&edit.path, &plan.from, &plan.to);
            before_write(&path)?;
            if !item.is_at(&plan.to) {
                return Err(at(&plan.to, "error[A03132]: 移動した項目を確認できません"));
            }
            inside(&plan.workspace, &path, true)?;
            if edit.before.is_none() {
                create_folders(&path, &mut dirs)?;
            }
            let mut published = None;
            let result = change(
                &path,
                edit.before.as_deref(),
                edit.after.as_deref(),
                &mut published,
            );
            if let Some(id) = published {
                item.wrote(&path, &plan.to, id);
            }
            if published.is_some() || (result.is_ok() && edit.after.is_none()) {
                applied.push((path, edit));
            }
            result?;
        }
        check_after_relocation(plan, &item, &dirs)
    })();
    let Err(error) = edit else {
        return Ok(Outcome {
            moved: true,
            error: recovery::settle(journal).err(),
            remaining_writes: Vec::new(),
        });
    };
    let mut errors = vec![error];
    let mut remaining_writes = Vec::new();
    for (path, edit) in applied.into_iter().rev() {
        if path.starts_with(&plan.to) && !item.is_at(&plan.to) {
            errors.push(at(
                &path,
                "error[A03135]: 移動した項目を確認できないため戻せません",
            ));
            remaining_writes.push(edit.path.clone());
            continue;
        }
        let mut published = None;
        let r = inside(&plan.workspace, &path, edit.after.is_none()).and_then(|()| {
            change(
                &path,
                edit.after.as_deref(),
                edit.before.as_deref(),
                &mut published,
            )
        });
        if let Some(id) = published {
            item.wrote(&path, &plan.to, id);
        }
        if let Err(e) = r {
            remaining_writes.push(edit.path.clone());
            errors.push(e);
        }
    }
    for dir in dirs.into_iter().rev() {
        if let Err(e) = fs::remove_dir(&dir) {
            errors.push(at(&dir, e));
        }
    }
    if item.is_at(&plan.to) {
        if let Err(e) = inside(&plan.workspace, &plan.to, false)
            .and_then(|()| inside(&plan.workspace, &plan.from, true))
            .and_then(|()| relocate(&plan.to, &plan.from))
        {
            errors.push(e);
        }
    }
    let moved = item.is_at(&plan.to);
    if !moved && !item.is_at(&plan.from) {
        errors.push(format!(
            "error[A03136]: 移動した項目の所在を確認できません：{} / {}",
            plan.from.display(),
            plan.to.display()
        ));
    }
    // Only an operation put back in full drops its record; otherwise the next one recovers from it.
    if errors.len() == 1 {
        if let Err(left) = recovery::settle(journal) {
            errors.push(left);
        }
    }
    Ok(Outcome {
        moved,
        error: Some(errors.join("\n")),
        remaining_writes,
    })
}

/// Checks the plan's texts, then writes each edit in turn; on a failure the written ones go back in reverse
/// (docs/adr/0108 I6). `moved` is always false.
pub(crate) fn write_stages(
    plan: &WritePlan,
    registered: &[PathBuf],
    records: Option<&Path>,
    mut before_write: impl FnMut(&Path) -> Result<()>,
) -> Result<Outcome> {
    if !registered.contains(&plan.workspace)
        || !fs::symlink_metadata(&plan.workspace)
            .map_err(|e| at(&plan.workspace, e))?
            .is_dir()
    {
        return Err(at(
            &plan.workspace,
            "error[A03137]: 登録済みのワークスペースではありません",
        ));
    }
    for d in &plan.documents {
        if inspect_text(&plan.workspace, &d.path)?.as_deref() != Some(d.text.as_str()) {
            return Err(at(&d.path, "error[A03127]: 計画取得後に本文が変わりました"));
        }
    }
    let mut paths = HashSet::new();
    for edit in &plan.writes {
        if !paths.insert(&edit.path) {
            return Err(at(
                &edit.path,
                "error[A03134]: 同じファイルを二重に編集できません",
            ));
        }
        if owner(&edit.path, registered) != Some(plan.workspace.as_path()) {
            return Err(at(
                &edit.path,
                "error[A03138]: ワークスペースの外は編集できません",
            ));
        }
        if inspect_text(&plan.workspace, &edit.path)? != edit.before {
            return Err(at(
                &edit.path,
                "error[A03127]: 計画取得後に本文が変わりました",
            ));
        }
    }
    let journal = records
        .map(|dir| {
            recovery::Journal::begin(
                dir,
                &recovery::Record {
                    workspace: plan.workspace.clone(),
                    relocation: None,
                    writes: plan.writes.clone(),
                    folders: recovery::missing_folders(&plan.writes),
                },
            )
        })
        .transpose()?;
    let mut applied: Vec<&DiskWrite> = Vec::new();
    let mut dirs = Vec::new();
    let edit = (|| {
        for edit in &plan.writes {
            before_write(&edit.path)?;
            inside(&plan.workspace, &edit.path, true)?;
            if edit.before.is_none() {
                create_folders(&edit.path, &mut dirs)?;
            }
            let mut published = None;
            let result = change(
                &edit.path,
                edit.before.as_deref(),
                edit.after.as_deref(),
                &mut published,
            );
            if published.is_some() || (result.is_ok() && edit.after.is_none()) {
                applied.push(edit);
            }
            result?;
        }
        Ok(())
    })();
    let Err(error) = edit else {
        return Ok(Outcome {
            moved: false,
            error: recovery::settle(journal).err(),
            remaining_writes: Vec::new(),
        });
    };
    let mut errors = vec![error];
    let mut remaining_writes = Vec::new();
    for edit in applied.into_iter().rev() {
        let r = inside(&plan.workspace, &edit.path, edit.after.is_none()).and_then(|()| {
            change(
                &edit.path,
                edit.after.as_deref(),
                edit.before.as_deref(),
                &mut None,
            )
        });
        if let Err(e) = r {
            remaining_writes.push(edit.path.clone());
            errors.push(e);
        }
    }
    for dir in dirs.into_iter().rev() {
        if let Err(e) = fs::remove_dir(&dir) {
            errors.push(at(&dir, e));
        }
    }
    if errors.len() == 1 {
        if let Err(left) = recovery::settle(journal) {
            errors.push(left);
        }
    }
    Ok(Outcome {
        moved: false,
        error: Some(errors.join("\n")),
        remaining_writes,
    })
}

/// Holds the workspace for one move, rename, write or recovery at a time. With `records`, also against
/// another Aleph, which would take the record of a running operation for that of a stopped one
/// (docs/adr/0339 I6).
fn hold(records: Option<&Path>, workspace: &Path) -> Result<Active> {
    let root = workspace.canonicalize().map_err(|e| at(workspace, e))?;
    let busy = at(&root, "error[A03139]: ワークスペースで移動を実行中です");
    let inserted = ACTIVE
        .get_or_init(Mutex::default)
        .lock()
        .map_err(|e| e.to_string())?
        .insert(root.clone());
    if !inserted {
        return Err(busy);
    }
    let mut active = Active { root, lock: None };
    if let Some(records) = records {
        fs::create_dir_all(records).map_err(|e| at(records, e))?;
        let path = recovery::lock_file(records, &active.root);
        let file = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&path)
            .map_err(|e| at(&path, e))?;
        file.try_lock().map_err(|e| match e {
            TryLockError::WouldBlock => busy,
            TryLockError::Error(e) => at(&path, e),
        })?;
        active.lock = Some(file);
    }
    Ok(active)
}

/// Gives the files that a terminated process left under the name of a stopped exchange their own names back,
/// when Aleph starts (docs/adr/0339 I5). The rest of the recovery waits for the next move.
pub fn restore_at_start(records: &Path, workspace: &Path) -> Result<()> {
    restore_with(records, workspace, platform::set_aside)
}

fn restore_with(records: &Path, workspace: &Path, set_aside: recovery::SetAside) -> Result<()> {
    if recovery::pending(records, workspace).is_empty() {
        return Ok(());
    }
    let _active = hold(Some(records), workspace)?;
    recovery::restore_pending(records, workspace, set_aside)
}

/// Puts back what a terminated process left unfinished in the workspace (docs/adr/0265 I2).
pub fn recover_held(records: &Path, workspace: &Path) -> Result<bool> {
    let _active = hold(Some(records), workspace)?;
    recover(records, workspace)
}

/// Writes the reference edits of a move made outside Aleph (docs/adr/0108), one workspace at a time.
/// With `records`, an operation left unfinished goes back first and this one is recorded until it is
/// complete (docs/adr/0265).
pub fn apply_writes(
    plan: &WritePlan,
    registered: &[PathBuf],
    records: Option<&Path>,
) -> Result<Outcome> {
    let _active = hold(records, &plan.workspace)?;
    if let Some(dir) = records {
        recover(dir, &plan.workspace)?;
    }
    write_stages(plan, registered, records, |_| Ok(()))
}

/// A move (docs/adr/0100) or a rename (docs/adr/0071), recorded with `records` as `apply_writes` is.
pub fn apply(plan: &Plan, registered: &[PathBuf], records: Option<&Path>) -> Result<Outcome> {
    let _active = hold(records, &plan.workspace)?;
    if let Some(dir) = records {
        recover(dir, &plan.workspace)?;
    }
    stages(plan, registered, records, |_| Ok(()))
}

mod recovery;
pub use recovery::recover;

/// The lock that another Aleph would hold on the workspace.
#[cfg(test)]
pub fn lock_as_another(records: &Path, workspace: &Path) -> File {
    let path = recovery::lock_file(records, &workspace.canonicalize().unwrap());
    let file = File::create(path).unwrap();
    file.try_lock().unwrap();
    file
}

#[cfg(test)]
mod tests;
