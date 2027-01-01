//! Publish a verified output batch with one directory rename.
use super::{local_path, Result, Step};
use crate::platform::{self, DirLock, EntryKind};
use crate::{messages, project_init::relative};
use std::collections::BTreeSet;
use std::ffi::{OsStr, OsString};
use std::fs::File;
use std::io::{self as std_io, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

const BUILD: &str = "build";

/// The project folder that could not be locked: Aleph's text, then the OS's (docs/adr/0189).
fn unlocked(cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A09065]: プロジェクトのフォルダをロックできませんでした。もう一度操作してください",
        cause,
    )
}

/// An output that could not be copied or put in place.
fn unplaced(path: &Path, cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        &format!(
            "error[A09067]: 成果物 {} を build フォルダに置けませんでした。書く権限と空き容量を確かめてから、もう一度ビルドしてください",
            path.display()
        ),
        cause,
    )
}

/// The staged outputs that could not be read.
fn unstaged(cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A09068]: Golem の成果物を一時フォルダから読めませんでした。もう一度ビルドしてください",
        cause,
    )
}

/// An output Golem named that does not match the checked plan.
fn unplanned(path: &Path) -> String {
    format!(
        "error[A09069]: Golem の成果物 {} が、確かめた出力の形式と合いません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください",
        path.display()
    )
}

/// Waits for the lock of `root`, and puts back the build folder that a stopped publication set
/// aside. Windows keeps the lock in `cache`, which has to be the cache of the app for every caller
/// (docs/adr/0336).
pub(super) fn lock(root: &File, cache: &Path) -> Result<DirLock> {
    let lock = platform::lock_dir(root, cache).map_err(unlocked)?;
    relative::restore_dir(root, OsStr::new(BUILD)).map_err(|error| {
        messages::with_cause(
            "error[A09066]: 前の成果物の build フォルダを元に戻せませんでした。成果物を開いているほかのアプリを閉じてから、もう一度操作してください",
            error,
        )
    })?;
    Ok(lock)
}

fn names(dir: &File) -> std_io::Result<Vec<OsString>> {
    let mut entries = Vec::new();
    relative::names(dir, |entry| {
        entries.push(entry.to_owned());
        true
    })?;
    Ok(entries)
}

fn optional_directory(dir: &File, name: &OsStr) -> std_io::Result<Option<File>> {
    match relative::open_dir(dir, name) {
        Ok(child) => Ok(Some(child)),
        Err(error) if error.kind() == std_io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn copy_entry(
    from: &File,
    to: &File,
    name: &OsStr,
    path: &Path,
    mut regular: impl FnMut(&Path) -> Result<()>,
) -> Result<()> {
    copy_entry_with(from, to, name, path, &mut regular)
}

fn copy_entry_with(
    from: &File,
    to: &File,
    name: &OsStr,
    path: &Path,
    regular: &mut impl FnMut(&Path) -> Result<()>,
) -> Result<()> {
    let err = |error| unplaced(path, error);
    match relative::entry_kind(from, name).map_err(err)? {
        EntryKind::Directory => {
            let source = relative::open_dir(from, name).map_err(err)?;
            relative::new_dir(to, name, 0o755).map_err(err)?;
            let target = relative::open_dir(to, name).map_err(err)?;
            for entry in names(&source).map_err(err)? {
                copy_entry_with(&source, &target, &entry, &path.join(&entry), regular)?;
            }
        }
        EntryKind::File => {
            regular(path)?;
            let mut source = relative::open_entry(from, name).map_err(err)?;
            if !source.metadata().map_err(err)?.is_file() {
                return Err(unplaced(path, "error[A09004]: 通常のファイルではありません"));
            }
            let mut target = relative::new_file(to, name, 0o644).map_err(err)?;
            std_io::copy(&mut source, &mut target).map_err(err)?;
        }
        _ => {
            return Err(format!(
                "error[A09071]: {} は通常のファイルでもフォルダでもないため、build フォルダに置けません。この項目を消してから、もう一度ビルドしてください",
                path.display()
            ))
        }
    }
    Ok(())
}

/// The folder of a target's output, from `build/`: "pdf:bunko" is written to
/// "pdf-outputs/bunko", "html" to "html" (docs/adr/0332).
pub(super) fn output_dir(target: &str) -> PathBuf {
    match target.strip_prefix("pdf:") {
        Some(name) => Path::new("pdf-outputs").join(name),
        None => PathBuf::from(target),
    }
}

/// The folder in `build/` of the lists that are not beside their outputs. It is no target.
pub(super) const FONT_BOMS: &str = "font-bom";

/// The folder of the list of a target's fonts, from `build/`. That of HTML is not in the site, which
/// is put on a server as it is (docs/adr/0375).
pub(super) fn font_bom_dir(target: &str) -> PathBuf {
    match target {
        "html" => Path::new(FONT_BOMS).join(target),
        _ => output_dir(target),
    }
}

/// The output folders one build replaces, from `build/`, with those of the lists of their fonts. A
/// galley, which Golem plans as a PDF, replaces its own folder alone.
pub(super) fn output_dirs(targets: &BTreeSet<String>, galley: bool) -> BTreeSet<PathBuf> {
    if galley {
        targets
            .contains("pdf")
            .then(|| PathBuf::from("galley"))
            .into_iter()
            .collect()
    } else {
        targets
            .iter()
            .flat_map(|target| [output_dir(target), font_bom_dir(target)])
            .collect()
    }
}

/// Where an entry of a build folder is, seen from the output folders.
enum Place {
    Output,
    /// An entry that has an output folder below it but is not a folder.
    Blocking,
    Outside,
}

/// Takes the entries of `from`, a build folder or the folder `at` in it, into `to`.
/// A folder that has output folders below it is made in `to` and gone through;
/// `take` decides what happens to every other entry. `unread` words a failure to
/// read `from`.
fn merge(
    from: &File,
    to: &File,
    at: &Path,
    dirs: &BTreeSet<PathBuf>,
    unread: &impl Fn(std_io::Error) -> String,
    take: &mut impl FnMut(&File, &File, &OsStr, &Path, Place) -> Result<()>,
) -> Result<()> {
    let shown = |path: &Path| Path::new("build").join(path);
    for entry in names(from).map_err(unread)? {
        let path = at.join(&entry);
        let err = |error| unplaced(&shown(&path), error);
        let place = if dirs.contains(&path) {
            Place::Output
        } else if !dirs.iter().any(|dir| dir.starts_with(&path)) {
            Place::Outside
        } else if relative::entry_kind(from, &entry).map_err(unread)? != EntryKind::Directory {
            Place::Blocking
        } else {
            let source = relative::open_dir(from, &entry).map_err(unread)?;
            match relative::new_dir(to, &entry, 0o755) {
                Err(error) if error.kind() != std_io::ErrorKind::AlreadyExists => {
                    return Err(err(error))
                }
                _ => (),
            }
            let target = relative::open_dir(to, &entry).map_err(err)?;
            merge(&source, &target, &path, dirs, unread, take)?;
            continue;
        };
        take(from, to, &entry, &shown(&path), place)?;
    }
    Ok(())
}

/// Puts the staged outputs in place of the earlier ones. `check` is asked at each step before the
/// first rename, and its error places nothing; from that rename on, nothing stops this
/// (docs/adr/0353).
pub(super) fn outputs(
    project: &Path,
    root: &File,
    cache: &Path,
    stage: &Path,
    dirs: &BTreeSet<PathBuf>,
    files: &[PathBuf],
    check: &mut dyn FnMut(Step) -> Result<()>,
) -> Result<()> {
    let mut expected = BTreeSet::new();
    for path in files {
        let inside = path.strip_prefix("build").is_ok_and(|relative| {
            dirs.iter()
                .any(|dir| relative != dir && relative.starts_with(dir))
        });
        if !inside || local_path(path).is_err() || !expected.insert(path.clone()) {
            return Err(unplanned(path));
        }
    }
    let build = OsStr::new(BUILD);
    let staged = relative::directory(stage).map_err(unstaged)?;
    let from = optional_directory(&staged, build).map_err(unstaged)?;
    let Some(from) = from else {
        return if expected.is_empty() {
            check(Step::Ready)
        } else {
            Err("error[A09072]: Golem が成果物を作りませんでした。「下部パネルを開く」でビルドログを確かめてから、もう一度ビルドしてください".into())
        };
    };

    let _lock = lock(root, cache)?;
    check(Step::Locked)?;
    let unscratched = |error: std_io::Error| {
        messages::with_cause(
            &format!(
                "error[A09073]: {} の中に一時フォルダを作れませんでした。書く権限と空き容量を確かめてから、もう一度ビルドしてください",
                project.display()
            ),
            error,
        )
    };
    let scratch = tempfile::Builder::new()
        .prefix(".aleph-output-")
        .tempdir_in(project)
        .map_err(unscratched)?;
    let scratch_name =
        local_path(Path::new(scratch.path().file_name().unwrap())).map_err(|error| {
            messages::internal_with_cause("error[A09074]: 一時フォルダの名前を扱えません", error)
        })?;
    let combined = relative::open_dir(root, scratch_name).map_err(unscratched)?;
    let unread = |error: std_io::Error| {
        messages::with_cause(
            "error[A09075]: 前の成果物の build フォルダを読めませんでした。読む権限を確かめてから、もう一度ビルドしてください",
            error,
        )
    };
    let previous = optional_directory(root, build).map_err(unread)?;
    if let Some(previous) = &previous {
        merge(
            previous,
            &combined,
            Path::new(""),
            dirs,
            &unread,
            &mut |from, to, entry, path, place| {
                match place {
                Place::Output => Ok(()),
                Place::Blocking => Err(format!(
                    "error[A09070]: {} がフォルダでないため、その中に成果物を置けません。この項目を消すか名前を変えてから、もう一度ビルドしてください",
                    path.display()
                )),
                Place::Outside => copy_entry(from, to, entry, path, |_| Ok(())),
            }
            },
        )?;
    }

    merge(
        &from,
        &combined,
        Path::new(""),
        dirs,
        &unstaged,
        &mut |from, to, entry, path, place| {
            if !matches!(place, Place::Output) {
                return Err(unplanned(path));
            }
            copy_entry(from, to, entry, path, |file| {
                if !expected.remove(file) {
                    return Err(format!(
                        "error[A09076]: Golem の成果物 {} が、完了の知らせにありません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください",
                        file.display()
                    ));
                }
                Ok(())
            })
        },
    )?;
    if let Some(missing) = expected.first() {
        return Err(format!(
            "error[A09077]: Golem が完了を知らせた成果物 {} が見つかりません。「下部パネルを開く」でビルドログを確かめてから、もう一度ビルドしてください",
            missing.display()
        ));
    }
    check(Step::Combined)?;
    let output = Path::new(build);
    let replaced = previous.is_some();
    // closes the folder that is to be renamed
    match previous {
        Some(previous) => {
            let permissions = previous.metadata().map_err(unread)?.permissions();
            platform::set_dir_permissions(&combined, permissions)
        }
        None => platform::share_dir(&combined),
    }
    .map_err(|error| unplaced(output, error))?;
    check(Step::Ready)?;
    if replaced {
        relative::replace_dir(root, scratch_name, build)
    } else {
        relative::rename_new(root, scratch_name, build)
    }
    .map_err(|error| unplaced(output, error))
}

pub(super) fn save_choices(root: &File, bytes: &[u8]) -> Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let unsaved = |error: std_io::Error| {
        messages::with_cause(
            &format!(
                "error[A09078]: 出力フォントの選択を {} に書けませんでした。書く権限と空き容量を確かめてから、もう一度版を選んでください",
                super::RECORD
            ),
            error,
        )
    };
    let directory = OsStr::new(".aleph");
    match relative::new_dir(root, directory, 0o700) {
        Ok(()) => (),
        Err(error) if error.kind() == std_io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(unsaved(error)),
    }
    let directory = relative::open_dir(root, directory).map_err(unsaved)?;
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let name = format!(".font-approvals.{}.{n}.tmp", std::process::id());
    let name = OsStr::new(&name);
    let mut file = relative::new_file(&directory, name, 0o600).map_err(unsaved)?;
    let written = file
        .write_all(bytes)
        .and_then(|_| file.sync_all())
        .and_then(|_| {
            relative::rename_replace(&directory, name, OsStr::new("font-approvals.json"))
        });
    if written.is_err() {
        let _ = relative::remove(&directory, name, false);
    }
    written.map_err(unsaved)
}
