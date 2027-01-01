//! The record of a move or rename that stays on disk until all its writes are confirmed, and the recovery
//! of one that a terminated process left unfinished (docs/adr/0265).
use super::{at, change, cleanup, inside, moved, read_optional, relocate, DiskWrite, Result};
use crate::platform::{self, FileId};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// The file system identity of the moved item, which its new name keeps.
#[derive(Clone, Copy, Deserialize, Eq, PartialEq, Serialize)]
pub struct Identity {
    device: u64,
    inode: u128,
}

impl From<FileId> for Identity {
    fn from(id: FileId) -> Self {
        Self {
            device: id.volume,
            inode: id.index,
        }
    }
}

impl Identity {
    fn at(path: &Path) -> Option<Self> {
        platform::file_id_at(path).ok().map(Self::from)
    }
}

#[derive(Deserialize, Serialize)]
pub struct Relocation {
    pub from: PathBuf,
    pub to: PathBuf,
    pub identity: Identity,
}

#[derive(Deserialize, Serialize)]
pub struct Record {
    pub workspace: PathBuf,
    pub relocation: Option<Relocation>,
    /// The writes in the order they are applied, at their paths before the relocation.
    pub writes: Vec<DiskWrite>,
    /// The `.aleph` folders that the writes may create, at their paths before the relocation.
    pub folders: Vec<PathBuf>,
}

/// The `.aleph` folders that do not exist yet and that a new file of the writes would create.
pub fn missing_folders(writes: &[DiskWrite]) -> Vec<PathBuf> {
    let mut missing: Vec<PathBuf> = Vec::new();
    for write in writes.iter().filter(|w| w.before.is_none()) {
        for folder in super::missing_folders(&write.path) {
            if !missing.contains(&folder) {
                missing.push(folder);
            }
        }
    }
    missing
}

fn named(records: &Path, workspace: &Path, extension: &str) -> PathBuf {
    records.join(format!(
        "{}.{extension}",
        crate::sha256::hex(workspace.as_os_str().as_encoded_bytes())
    ))
}

/// One record for each workspace, named by the SHA-256 of the workspace's resolved path: the conversions
/// name a workspace by it, and the moves by the path in the settings (docs/adr/0339).
fn file(records: &Path, workspace: &Path) -> PathBuf {
    match workspace.canonicalize() {
        Ok(resolved) => named(records, &resolved, "json"),
        Err(_) => named(records, workspace, "json"),
    }
}

/// The file whose lock keeps every other process from the workspace, given by its resolved path
/// (docs/adr/0339). It stays, since a removal could leave two holders with a file each.
pub fn lock_file(records: &Path, resolved: &Path) -> PathBuf {
    named(records, resolved, "lock")
}

/// The unfinished records of a workspace. One of an older Aleph has the name of the path as it is given.
pub fn pending(records: &Path, workspace: &Path) -> Vec<PathBuf> {
    let mut found = vec![file(records, workspace), named(records, workspace, "json")];
    found.dedup();
    found.retain(|path| fs::symlink_metadata(path).is_ok());
    found
}

fn load(path: &Path) -> Result<Record> {
    let bytes = fs::read(path).map_err(|e| at(path, e))?;
    serde_json::from_slice(&bytes).map_err(|e| at(path, e))
}

/// A record on disk. Only `finish` removes it, so a terminated process leaves it behind.
pub struct Journal(PathBuf);

impl Journal {
    pub fn begin(records: &Path, record: &Record) -> Result<Self> {
        fs::create_dir_all(records).map_err(|e| at(records, e))?;
        let path = file(records, &record.workspace);
        if fs::symlink_metadata(&path).is_ok() {
            return Err(at(&path, "error[A03089]: 未完の復旧記録があります"));
        }
        let bytes = serde_json::to_vec(record).map_err(|e| at(&path, e))?;
        let partial = path.with_extension("partial");
        (|| -> io::Result<()> {
            let mut out = File::create(&partial)?;
            out.write_all(&bytes)?;
            out.sync_all()?;
            fs::rename(&partial, &path)?;
            platform::sync_dir(records)
        })()
        .map_err(|e| at(&path, e))?;
        Ok(Self(path))
    }

    pub fn finish(self) -> Result<()> {
        fs::remove_file(&self.0).map_err(|e| at(&self.0, e))
    }
}

/// Removes the record of an operation that is complete or completely undone.
pub fn settle(journal: Option<Journal>) -> Result<()> {
    journal.map_or(Ok(()), Journal::finish)
}

/// Whether the moved file is at its new path, when neither path has its identity: a write of the file itself
/// put another file in its place, so its text before or after that write tells it, at the only one of the two
/// paths that has anything (docs/adr/0342).
fn rewritten(relocation: &Relocation, writes: &[DiskWrite]) -> Option<bool> {
    let own = writes.iter().find(|w| w.path == relocation.from)?;
    let is_own = |text: &String| [&own.before, &own.after].contains(&&Some(text.clone()));
    let text = |p: &Path| read_optional(p).ok();
    match (text(&relocation.from)?, text(&relocation.to)?) {
        (Some(text), None) if is_own(&text) => Some(false),
        (None, Some(text)) if is_own(&text) => Some(true),
        _ => None,
    }
}

/// Where a stopped exchange may have left a file: [`platform::set_aside`], or what a test gives for it.
pub type SetAside = fn(&Path) -> Option<PathBuf>;

/// The writes to files that existed, each with the paths where its file may be: a folder may have moved with
/// the file in it.
fn rewrites(record: &Record) -> impl Iterator<Item = (&DiskWrite, Vec<PathBuf>)> {
    record
        .writes
        .iter()
        .filter(|w| w.before.is_some())
        .map(|w| {
            let after = record
                .relocation
                .as_ref()
                .map(|r| moved(&w.path, &r.from, &r.to))
                .filter(|p| *p != w.path);
            (w, after.into_iter().chain([w.path.clone()]).collect())
        })
}

/// Gives each file that only its name set aside still has its own name back (docs/adr/0339 I5).
fn restore(record: &Record, set_aside: SetAside) -> Result<()> {
    let missing =
        |p: &PathBuf| fs::symlink_metadata(p).is_err_and(|e| e.kind() == io::ErrorKind::NotFound);
    for (_, paths) in rewrites(record) {
        if !paths.iter().all(missing) {
            continue;
        }
        let kept = paths.iter().find_map(|path| {
            let aside = set_aside(path)?;
            fs::symlink_metadata(&aside)
                .is_ok_and(|m| m.is_file())
                .then_some((aside, path))
        });
        if let Some((aside, path)) = kept {
            inside(&record.workspace, path, true)?;
            relocate(&aside, path)?;
        }
    }
    Ok(())
}

/// [`restore`] for every unfinished record of the workspace, and nothing else of the recovery.
pub fn restore_pending(records: &Path, workspace: &Path, set_aside: SetAside) -> Result<()> {
    pending(records, workspace)
        .iter()
        .try_for_each(|path| restore(&load(path)?, set_aside))
}

/// Puts an unfinished move or rename back from its record: the writes in reverse order, then the item's
/// path. When an item differs from both the text before and the text after its write, or the moved item
/// is found at neither path, nothing is changed and the conflicting paths are reported (docs/adr/0265 I2).
/// A file that a stopped exchange set aside gets its name back before all that (docs/adr/0339).
fn put_back(path: &Path, set_aside: SetAside) -> Result<()> {
    let record = load(path)?;
    restore(&record, set_aside)?;
    let relocated = record.relocation.as_ref().map_or(Some(false), |r| {
        match (
            Identity::at(&r.from) == Some(r.identity),
            Identity::at(&r.to) == Some(r.identity),
        ) {
            (true, false) => Some(false),
            (false, true) => Some(true),
            (false, false) => rewritten(r, &record.writes),
            (true, true) => None,
        }
    });
    let place = |p: &Path| match (&record.relocation, relocated) {
        (Some(r), Some(true)) => moved(p, &r.from, &r.to),
        _ => p.to_owned(),
    };
    let mut conflicts: Vec<PathBuf> = record
        .relocation
        .iter()
        .filter(|_| relocated.is_none())
        .map(|r| r.to.clone())
        .collect();
    let mut back = Vec::new();
    for write in &record.writes {
        let current = place(&write.path);
        match read_optional(&current) {
            Ok(text) if text == write.before => {}
            Ok(text) if text == write.after => back.push((current, write)),
            _ => conflicts.push(current),
        }
    }
    // What an exchange set aside, beside a file that has its name: only the texts of the write may go.
    let mut spare = Vec::new();
    for (write, paths) in rewrites(&record) {
        for aside in paths.iter().filter_map(|p| set_aside(p)) {
            match read_optional(&aside) {
                Ok(None) => {}
                Ok(Some(text)) if [&write.before, &write.after].contains(&&Some(text.clone())) => {
                    spare.push((aside, text));
                }
                _ => conflicts.push(aside),
            }
        }
    }
    if !conflicts.is_empty() {
        let list = conflicts
            .iter()
            .map(|p| p.display().to_string())
            .collect::<Vec<_>>()
            .join("、");
        return Err(format!(
            "error[A03090]: 中断した移動か改名を元に戻せないため、復旧を保留しました。中断した後に変わった項目：{list}。復旧の記録：{}",
            path.display()
        ));
    }
    for (aside, text) in &spare {
        inside(&record.workspace, aside, false)?;
        cleanup(aside, Some(text))?;
    }
    for (current, write) in back.iter().rev() {
        inside(&record.workspace, current, write.after.is_none())?;
        change(
            current,
            write.after.as_deref(),
            write.before.as_deref(),
            &mut None,
        )?;
    }
    for folder in record.folders.iter().rev() {
        // Only an empty folder goes; a file added to it since keeps it.
        let _ = fs::remove_dir(place(folder));
    }
    if let (Some(r), Some(true)) = (&record.relocation, relocated) {
        inside(&record.workspace, &r.to, false)?;
        inside(&record.workspace, &r.from, true)?;
        relocate(&r.to, &r.from)?;
    }
    fs::remove_file(path).map_err(|e| at(path, e))
}

/// Puts back what the unfinished records of the workspace tell, as [`put_back`] does. True when there was one.
pub fn recover(records: &Path, workspace: &Path) -> Result<bool> {
    recover_with(records, workspace, platform::set_aside)
}

pub fn recover_with(records: &Path, workspace: &Path, set_aside: SetAside) -> Result<bool> {
    let found = pending(records, workspace);
    found
        .iter()
        .try_for_each(|path| put_back(path, set_aside))?;
    Ok(!found.is_empty())
}
