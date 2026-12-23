//! The record of a move or rename that stays on disk until all its writes are confirmed, and the recovery
//! of one that a terminated process left unfinished (docs/adr/0265).
use super::{
    at, cleanup, inside, moved, read_optional, relocate, write_checked, DiskWrite, Result,
};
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
    writes
        .iter()
        .filter(|w| w.before.is_none())
        .filter_map(|w| w.path.parent())
        .filter(|p| p.file_name().is_some_and(|n| n == ".aleph") && !p.is_dir())
        .map(Path::to_owned)
        .collect()
}

/// One record for each workspace, named by the SHA-256 of the workspace's path.
fn file(records: &Path, workspace: &Path) -> PathBuf {
    records.join(format!(
        "{}.json",
        crate::sha256::hex(workspace.as_os_str().as_encoded_bytes())
    ))
}

/// A record on disk. Only `finish` removes it, so a terminated process leaves it behind.
pub struct Journal(PathBuf);

impl Journal {
    pub fn begin(records: &Path, record: &Record) -> Result<Self> {
        fs::create_dir_all(records).map_err(|e| at(records, e))?;
        let path = file(records, &record.workspace);
        if fs::symlink_metadata(&path).is_ok() {
            return Err(at(&path, "未完の復旧記録があります"));
        }
        let bytes = serde_json::to_vec(record).map_err(|e| at(&path, e))?;
        let partial = path.with_extension("partial");
        (|| -> io::Result<()> {
            let mut out = File::create(&partial)?;
            out.write_all(&bytes)?;
            out.sync_all()?;
            fs::rename(&partial, &path)?;
            File::open(records)?.sync_all()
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
    let is_own = |text: &String| own.before.as_ref() == Some(text) || own.after == *text;
    let text = |p: &Path| read_optional(p).ok();
    match (text(&relocation.from)?, text(&relocation.to)?) {
        (Some(text), None) if is_own(&text) => Some(false),
        (None, Some(text)) if is_own(&text) => Some(true),
        _ => None,
    }
}

/// Puts an unfinished move or rename back from its record: the writes in reverse order, then the item's
/// path. When an item differs from both the text before and the text after its write, or the moved item
/// is found at neither path, nothing is changed and the conflicting paths are reported (docs/adr/0265 I2).
/// True when a record was found and put back.
pub fn recover(records: &Path, workspace: &Path) -> Result<bool> {
    let path = file(records, workspace);
    let record: Record = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| at(&path, e))?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(at(&path, e)),
    };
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
            Ok(Some(text)) if text == write.after => back.push((current, write)),
            _ => conflicts.push(current),
        }
    }
    if !conflicts.is_empty() {
        let list = conflicts
            .iter()
            .map(|p| p.display().to_string())
            .collect::<Vec<_>>()
            .join("、");
        return Err(format!(
            "中断した移動か改名を元に戻せないため、復旧を保留しました。中断した後に変わった項目：{list}。復旧の記録：{}",
            path.display()
        ));
    }
    for (current, write) in back.iter().rev() {
        inside(&record.workspace, current, false)?;
        match &write.before {
            Some(text) => write_checked(current, Some(&write.after), text, &mut None)?,
            None => cleanup(current, Some(&write.after))?,
        }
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
    fs::remove_file(&path).map_err(|e| at(&path, e))?;
    Ok(true)
}
