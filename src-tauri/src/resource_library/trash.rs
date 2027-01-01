//! Shared library assets moved to Aleph's trash and back (ADR 0173).
use super::{locked, scan, templates, Inventory, Kind, Roots};
use crate::messages::{internal, internal_with_cause, with_cause};
use serde::{Deserialize, Serialize};
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

type Result<T> = std::result::Result<T, String>;

const RECORD: &str = "entry.json";
static SEQ: AtomicU64 = AtomicU64::new(0);
static MOVING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// What the confirmation shows, and the revision that the move must still match.
#[derive(Debug, Serialize)]
pub struct Plan {
    pub name: String,
    #[serde(serialize_with = "crate::web_path::one")]
    pub relative: PathBuf,
    pub files: usize,
    pub revision: String,
}

/// Where a trashed asset came from: the shared library and its path there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Origin {
    #[serde(serialize_with = "crate::web_path::one")]
    pub library: PathBuf,
    #[serde(serialize_with = "crate::web_path::one")]
    pub relative: PathBuf,
    pub name: String,
}

/// The trash's record (ADR 0033), with the asset's origin added.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    #[serde(serialize_with = "crate::web_path::one")]
    pub original: PathBuf,
    pub deleted_at: u64,
    #[serde(serialize_with = "crate::web_path::one")]
    pub workspace: PathBuf,
    pub kind: String,
    pub chapters: Option<serde_json::Value>,
    pub notes: Option<serde_json::Value>,
    pub asset: Origin,
}

/// The file operations a move uses, so that a test can make one of them fail.
pub(super) struct Io {
    pub rename: fn(&Path, &Path) -> io::Result<()>,
    pub copy: fn(&Path, &Path) -> io::Result<()>,
    pub write: fn(&Path, &[u8]) -> io::Result<()>,
    pub remove: fn(&Path) -> io::Result<()>,
}

fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
    if fs::symlink_metadata(from)?.is_dir() {
        fs::create_dir(to)?;
        fs::read_dir(from)?.try_for_each(|entry| {
            let entry = entry?;
            copy_tree(&entry.path(), &to.join(entry.file_name()))
        })
    } else {
        fs::copy(from, to).map(|_| ())
    }
}

pub(super) const REAL: Io = Io {
    rename: |from, to| fs::rename(from, to),
    copy: copy_tree,
    write: |path, bytes| fs::write(path, bytes),
    remove: crate::fsops::remove_path,
};

/// The thing moved for an asset: its file, or the folder that holds it with its documents.
struct Unit {
    library: PathBuf,
    path: PathBuf,
    relative: PathBuf,
    name: String,
    template: bool,
}

fn unread(path: &Path, error: io::Error) -> String {
    with_cause(
        &format!(
            "error[A07124]: {} を読めませんでした。読む権限を確かめてから、もう一度選んでください",
            path.display()
        ),
        error,
    )
}

fn linked(path: &Path) -> String {
    format!(
        "error[A07125]: {} はシンボリックリンクを含むため移しません。リンクを実体に置き換えてから、もう一度選んでください",
        path.display()
    )
}

fn across_volumes(error: &io::Error) -> bool {
    error.kind() == io::ErrorKind::CrossesDevices
}

fn normal(relative: &Path) -> bool {
    !relative.as_os_str().is_empty()
        && relative
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

/// Refuses a symbolic link on the way from the library to `relative`, at it, or inside it.
fn no_links(library: &Path, relative: &Path) -> Result<()> {
    let mut path = library.to_owned();
    for part in relative.components() {
        path.push(part);
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.file_type().is_symlink() => return Err(linked(&path)),
            Ok(_) => (),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(unread(&path, error)),
        }
    }
    fn inside(path: &Path) -> Result<()> {
        let meta = fs::symlink_metadata(path).map_err(|e| unread(path, e))?;
        if meta.file_type().is_symlink() {
            return Err(linked(path));
        }
        if !meta.is_dir() {
            return Ok(());
        }
        fs::read_dir(path)
            .map_err(|e| unread(path, e))?
            .try_for_each(|entry| inside(&entry.map_err(|e| unread(path, e))?.path()))
    }
    inside(&path)
}

/// The shared assets as the library lists them now.
fn listed(library: &Path) -> (Vec<super::Asset>, Vec<templates::Template>) {
    let mut catalog = Inventory {
        shared: Some(library.to_owned()),
        ..Default::default()
    };
    scan(library, library, None, true, &mut catalog);
    let templates = templates::list(library, &mut catalog.errors);
    (catalog.items, templates)
}

/// The folder that a catalog or composite font is kept in with its documents and recipe.
fn font_folder(library: &Path, asset: &Path) -> Option<PathBuf> {
    let parent = asset.parent()?;
    let fonts = library.join("fonts");
    let catalog =
        crate::ktav_library::is_catalog_package(parent) && parent.parent() == Some(&fonts);
    let composite = parent.parent() == Some(&fonts.join("composites"))
        && asset.file_name().is_some_and(|name| {
            name == "font.ttf" || name == "font.otf" || name == "virtual-composite.toml"
        });
    (catalog || composite).then(|| parent.to_owned())
}

fn resolve(roots: &Roots, library: &Path, asset: &Path) -> Result<Unit> {
    let shared = roots
        .shared
        .as_deref()
        .filter(|shared| *shared == library)
        .ok_or("error[A07126]: 共有ライブラリが切り替わりました。一覧を更新してから、もう一度選んでください")?;
    let (items, templates) = listed(shared);
    let template = templates.iter().any(|t| t.path == asset);
    let item = items
        .iter()
        .find(|a| a.shared && a.kind != Kind::Aleph && a.path == asset);
    if !template && item.is_none() {
        return Err(format!(
            "error[A07127]: {} を共有ライブラリのアセットとして確かめられません。ライブラリの「更新」を押してから、もう一度選んでください",
            asset.display()
        ));
    }
    let path = item
        .filter(|a| a.kind == Kind::Font)
        .and_then(|_| font_folder(shared, asset))
        .unwrap_or_else(|| asset.to_owned());
    let relative = path
        .strip_prefix(shared)
        .map_err(|_| {
            internal(&format!(
                "error[A07128]: {} が共有ライブラリの外にあります",
                path.display()
            ))
        })?
        .to_owned();
    if !normal(&relative) {
        return Err(format!(
            "error[A07129]: {} は共有ライブラリの中の項目ではありません。共有ライブラリの中の項目を選んでください",
            path.display()
        ));
    }
    no_links(shared, &relative)?;
    let name = asset
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| nameless(asset))?;
    Ok(Unit {
        library: shared.to_owned(),
        path,
        relative,
        name,
        template,
    })
}

fn nameless(path: &Path) -> String {
    internal(&format!(
        "error[A07130]: {} の名前を読み取れません",
        path.display()
    ))
}

/// Every file in a unit, by its path inside it, sorted.
fn files(path: &Path) -> Result<Vec<PathBuf>> {
    fn walk(root: &Path, path: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
        let meta = fs::symlink_metadata(path).map_err(|e| unread(path, e))?;
        if meta.is_dir() {
            for entry in fs::read_dir(path).map_err(|e| unread(path, e))? {
                walk(root, &entry.map_err(|e| unread(path, e))?.path(), out)?;
            }
        } else {
            out.push(path.strip_prefix(root).unwrap_or(path).to_owned());
        }
        Ok(())
    }
    let mut out = vec![];
    walk(path, path, &mut out)?;
    out.sort();
    Ok(out)
}

fn revision(unit: &Unit) -> Result<(usize, String)> {
    let list = files(&unit.path)?;
    let mut hash = DefaultHasher::new();
    unit.relative.hash(&mut hash);
    for file in &list {
        file.hash(&mut hash);
        // A single file is listed by an empty path: itself.
        let path = match file.as_os_str().is_empty() {
            true => unit.path.clone(),
            false => unit.path.join(file),
        };
        fs::read(&path)
            .map_err(|e| unread(&path, e))?
            .hash(&mut hash);
    }
    Ok((list.len(), format!("{:016x}", hash.finish())))
}

/// A template with an open sheet stays (I4): its tabs must be closed first.
fn closed(unit: &Unit, open: &[PathBuf]) -> Result<()> {
    let canonical = unit.path.canonicalize().ok();
    let inside = |p: &PathBuf| {
        p.starts_with(&unit.path)
            || canonical
                .as_ref()
                .zip(p.canonicalize().ok())
                .is_some_and(|(root, p)| p.starts_with(root))
    };
    match unit.template && open.iter().any(inside) {
        true => Err(format!(
            "error[A07131]: テンプレート「{}」のシートが開いています。そのタブを閉じてから、もう一度ゴミ箱に移してください",
            unit.name
        )),
        false => Ok(()),
    }
}

pub fn plan(roots: &Roots, library: &Path, asset: &Path, open: &[PathBuf]) -> Result<Plan> {
    let unit = resolve(roots, library, asset)?;
    closed(&unit, open)?;
    let (files, revision) = revision(&unit)?;
    Ok(Plan {
        name: unit.name,
        relative: unit.relative,
        files,
        revision,
    })
}

#[allow(clippy::too_many_arguments)]
pub(super) fn trash_with(
    roots: &Roots,
    library: &Path,
    asset: &Path,
    revision: &str,
    open: &[PathBuf],
    bin: &Path,
    now: u64,
    io: &Io,
) -> Result<Entry> {
    let _guard = locked(&MOVING)?;
    let unit = resolve(roots, library, asset)?;
    closed(&unit, open)?;
    if self::revision(&unit)?.1 != revision {
        return Err(format!(
            "error[A07132]: {} が確認の後に変わりました。ライブラリの「更新」を押してから、もう一度選んでください",
            asset.display()
        ));
    }
    fs::create_dir_all(bin).map_err(|e| {
        with_cause(&format!("error[A07133]: ゴミ箱のフォルダ {} を作れませんでした。書く権限と空き容量を確かめてから、もう一度ゴミ箱に移してください", bin.display()), e)
    })?;
    let (id, dir) = (0..64)
        .map(|_| format!("{now}-asset-{}", SEQ.fetch_add(1, Ordering::Relaxed)))
        .find_map(|id| {
            let dir = bin.join(&id);
            fs::create_dir(&dir).ok().map(|_| (id, dir))
        })
        .ok_or_else(|| {
            format!(
                "error[A07134]: ゴミ箱 {} に項目を作れませんでした。書く権限を確かめてから、もう一度ゴミ箱に移してください",
                bin.display()
            )
        })?;
    let entry = Entry {
        id,
        original: unit.path.clone(),
        deleted_at: now,
        workspace: unit.library.clone(),
        kind: "asset".to_owned(),
        chapters: None,
        notes: None,
        asset: Origin {
            library: unit.library.clone(),
            relative: unit.relative.clone(),
            name: unit.name.clone(),
        },
    };
    let record = serde_json::to_vec_pretty(&entry)
        .map_err(|e| internal_with_cause("error[A07135]: ゴミ箱の記録を作れませんでした", e))?;
    let leaf = unit.path.file_name().ok_or_else(|| nameless(&unit.path))?;
    let payload = dir.join(leaf);
    let abandon = |error: String| {
        let _ = fs::remove_dir_all(&dir);
        Err(error)
    };
    let fail = |error: io::Error| {
        with_cause(&format!("error[A07136]: {} をゴミ箱に移せませんでした。アセットは元の場所にあります。書く権限と空き容量を確かめてから、もう一度ゴミ箱に移してください", unit.relative.display()), error)
    };
    match (io.rename)(&unit.path, &payload) {
        Ok(()) => {
            if let Err(error) = (io.write)(&dir.join(RECORD), &record) {
                return match (io.rename)(&payload, &unit.path) {
                    Ok(()) => abandon(fail(error)),
                    Err(back) => Err(with_cause(
                        &format!("error[A07137]: {} をゴミ箱に記録できず、元の場所にも戻せませんでした。{} から元の場所へ手で戻してください", unit.relative.display(), payload.display()),
                        format!("{error}; {back}"),
                    )),
                };
            }
        }
        Err(error) if across_volumes(&error) => {
            // Across volumes: the copy and its record are whole before the source goes.
            if let Err(error) =
                (io.copy)(&unit.path, &payload).and_then(|_| (io.write)(&dir.join(RECORD), &record))
            {
                return abandon(fail(error));
            }
            if let Err(error) = (io.remove)(&unit.path) {
                return Err(with_cause(&format!("error[A07138]: {} の写しをゴミ箱に置きましたが、元の場所から除けませんでした。ゴミ箱の項目を完全に消すか、元の場所の残りを手で除いてください", unit.relative.display()), error));
            }
        }
        Err(error) => return abandon(fail(error)),
    }
    Ok(entry)
}

pub fn trash(
    roots: &Roots,
    library: &Path,
    asset: &Path,
    revision: &str,
    open: &[PathBuf],
    bin: &Path,
    now: u64,
) -> Result<Entry> {
    trash_with(roots, library, asset, revision, open, bin, now, &REAL)
}

fn read_entry(bin: &Path, id: &str) -> Result<(PathBuf, Entry)> {
    if !normal(Path::new(id)) || Path::new(id).components().count() != 1 {
        return Err(internal("error[A07139]: ゴミ箱の項目の ID の形が違います"));
    }
    let dir = bin.join(id);
    let text = fs::read(dir.join(RECORD)).map_err(|e| {
        with_cause(&format!("error[A07140]: ゴミ箱の項目 {} を読めませんでした。ゴミ箱を開きなおして、項目を選びなおしてください", dir.display()), e)
    })?;
    let entry: Entry = serde_json::from_slice(&text).map_err(|e| {
        with_cause(
            &format!(
                "error[A07141]: ゴミ箱の項目 {} の記録が壊れています。ゴミ箱の項目の中身を手で戻してください",
                dir.display()
            ),
            e,
        )
    })?;
    if entry.kind != "asset" || entry.id != id {
        return Err(format!(
            "error[A07142]: ゴミ箱の項目 {} は共有アセットの項目ではありません。ゴミ箱を開きなおして、項目を選びなおしてください",
            dir.display()
        ));
    }
    Ok((dir, entry))
}

pub(super) fn restore_with(roots: &Roots, bin: &Path, id: &str, io: &Io) -> Result<Entry> {
    let _guard = locked(&MOVING)?;
    let (dir, entry) = read_entry(bin, id)?;
    let origin = &entry.asset;
    if roots.shared.as_deref() != Some(origin.library.as_path()) {
        return Err(format!(
            "error[A07143]: {} は共有ライブラリが切り替わっているため戻せません。設定で元の共有ライブラリ {} に戻してから、もう一度戻してください",
            origin.name,
            origin.library.display()
        ));
    }
    if !normal(&origin.relative) {
        return Err(format!(
            "error[A07144]: {} の元の場所が共有ライブラリの外のため、戻せません。ゴミ箱の項目の中身を手で戻してください",
            origin.relative.display()
        ));
    }
    no_links(&origin.library, &origin.relative)?;
    let dest = origin.library.join(&origin.relative);
    match fs::symlink_metadata(&dest) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => (),
        Ok(_) => {
            return Err(format!(
                "error[A07145]: {} の元の場所に同じ名前の項目があるため戻せません。その項目の名前を変えるか移してから、もう一度戻してください",
                origin.relative.display()
            ))
        }
        Err(error) => {
            return Err(with_cause(&format!("error[A07146]: {} の元の場所を確かめられませんでした。共有ライブラリのフォルダを読む権限を確かめてから、もう一度戻してください", origin.relative.display()), error))
        }
    }
    let leaf = origin
        .relative
        .file_name()
        .ok_or_else(|| nameless(&origin.relative))?;
    let payload = dir.join(leaf);
    fs::symlink_metadata(&payload).map_err(|e| {
        with_cause(
            &format!(
                "error[A07147]: ゴミ箱の {} がありません。ゴミ箱を開きなおして、項目を選びなおしてください",
                payload.display()
            ),
            e,
        )
    })?;
    let parent = dest.parent().ok_or_else(|| {
        internal(&format!(
            "error[A07148]: 元の場所 {} に親のフォルダがありません",
            dest.display()
        ))
    })?;
    fs::create_dir_all(parent).map_err(|e| {
        with_cause(&format!("error[A07149]: {} を作れませんでした。共有ライブラリのフォルダに書く権限を確かめてから、もう一度戻してください", parent.display()), e)
    })?;
    let fail = |error: io::Error| {
        with_cause(&format!("error[A07150]: {} を戻せませんでした。アセットはゴミ箱に残っています。書く権限と空き容量を確かめてから、もう一度戻してください", origin.relative.display()), error)
    };
    match (io.rename)(&payload, &dest) {
        Ok(()) => (),
        Err(error) if across_volumes(&error) => {
            if let Err(error) = (io.copy)(&payload, &dest) {
                let _ = crate::fsops::remove_path(&dest);
                return Err(fail(error));
            }
        }
        Err(error) => return Err(fail(error)),
    }
    let _ = fs::remove_dir_all(&dir);
    Ok(entry)
}

pub fn restore(roots: &Roots, bin: &Path, id: &str) -> Result<Entry> {
    restore_with(roots, bin, id, &REAL)
}

#[cfg(test)]
mod tests;
