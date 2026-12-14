//! Publish a verified output batch with one directory rename.
use super::{failure, io, local_path, Result};
use crate::project_init::relative;
use std::collections::BTreeSet;
use std::ffi::{OsStr, OsString};
use std::fs::File;
use std::io::{self as std_io, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub(super) struct Lock(File);

pub(super) fn lock(root: &File) -> Result<Lock> {
    let root = io(root.try_clone())?;
    loop {
        // SAFETY: root owns the descriptor.
        if unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_EX) } == 0 {
            return Ok(Lock(root));
        }
        let error = std_io::Error::last_os_error();
        if error.kind() != std_io::ErrorKind::Interrupted {
            return Err(error.to_string());
        }
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        // SAFETY: the guard owns a descriptor of the locked directory.
        unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
    }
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
    let err = |error| failure(path, error);
    match relative::entry_kind(from, name).map_err(err)? {
        libc::S_IFDIR => {
            let source = relative::open_dir(from, name).map_err(err)?;
            relative::new_dir(to, name, 0o755).map_err(err)?;
            let target = relative::open_dir(to, name).map_err(err)?;
            for entry in names(&source).map_err(err)? {
                copy_entry_with(&source, &target, &entry, &path.join(&entry), regular)?;
            }
        }
        libc::S_IFREG => {
            regular(path)?;
            let mut source = relative::open_entry(from, name).map_err(err)?;
            if !source.metadata().map_err(err)?.is_file() {
                return Err(failure(path, "通常のファイルではありません"));
            }
            let mut target = relative::new_file(to, name, 0o644).map_err(err)?;
            std_io::copy(&mut source, &mut target).map_err(err)?;
        }
        _ => return Err(failure(path, "出力先に通常でない項目があります")),
    }
    Ok(())
}

pub(super) fn outputs(
    project: &Path,
    root: &File,
    stage: &Path,
    targets: &BTreeSet<String>,
    files: &[PathBuf],
    recheck: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let mut expected = BTreeSet::new();
    for path in files {
        local_path(path)?;
        let Ok(relative) = path.strip_prefix("build") else {
            return Err(failure(path, "ビルドの成果物ではありません"));
        };
        let mut components = relative.iter();
        let target = components.next().and_then(OsStr::to_str);
        if !target.is_some_and(|target| targets.contains(target))
            || components.next().is_none()
            || !expected.insert(path.clone())
        {
            return Err(failure(path, "検査した出力先と一致しません"));
        }
    }
    let build = OsStr::new("build");
    let staged = io(relative::directory(stage))?;
    let from = optional_directory(&staged, build).map_err(|error| failure(stage, error))?;
    let Some(from) = from else {
        return if expected.is_empty() {
            recheck()
        } else {
            Err("Golem の成果物が生成されていません".into())
        };
    };

    let _lock = lock(root)?;
    let scratch = io(tempfile::Builder::new()
        .prefix(".aleph-output-")
        .tempdir_in(project))?;
    let scratch_name = local_path(Path::new(scratch.path().file_name().unwrap()))?;
    let combined = io(relative::open_dir(root, scratch_name))?;
    let previous =
        optional_directory(root, build).map_err(|error| failure(Path::new(build), error))?;
    if let Some(previous) = &previous {
        for entry in io(names(previous))? {
            if !entry.to_str().is_some_and(|name| targets.contains(name)) {
                copy_entry(
                    previous,
                    &combined,
                    &entry,
                    &Path::new(build).join(&entry),
                    |_| Ok(()),
                )?;
            }
        }
    }

    for entry in io(names(&from))? {
        let path = Path::new(build).join(&entry);
        if !entry.to_str().is_some_and(|name| targets.contains(name)) {
            return Err(failure(&path, "検査した出力先と一致しません"));
        }
        copy_entry(&from, &combined, &entry, &path, |file| {
            if !expected.remove(file) {
                return Err(failure(file, "Golem の完了通知にない成果物です"));
            }
            Ok(())
        })?;
    }
    if let Some(missing) = expected.first() {
        return Err(failure(missing, "Golem の成果物が見つかりません"));
    }
    if let Some(previous) = &previous {
        io(combined.set_permissions(io(previous.metadata())?.permissions()))?;
    } else {
        io(combined.set_permissions(std::fs::Permissions::from_mode(0o755)))?;
    }
    recheck()?;
    if previous.is_some() {
        io(relative::exchange(root, scratch_name, build))
    } else {
        io(relative::rename_new(root, scratch_name, build))
    }
}

pub(super) fn save_choices(root: &File, bytes: &[u8]) -> Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let directory = OsStr::new(".aleph");
    match relative::new_dir(root, directory, 0o700) {
        Ok(()) => (),
        Err(error) if error.kind() == std_io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error.to_string()),
    }
    let directory = io(relative::open_dir(root, directory))?;
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let name = format!(".font-approvals.{}.{n}.tmp", std::process::id());
    let name = OsStr::new(&name);
    let mut file = io(relative::new_file(&directory, name, 0o600))?;
    let written = file
        .write_all(bytes)
        .and_then(|_| file.sync_all())
        .and_then(|_| {
            relative::rename_replace(&directory, name, OsStr::new("font-approvals.json"))
        });
    if written.is_err() {
        let _ = relative::remove(&directory, name, false);
    }
    io(written)
}
