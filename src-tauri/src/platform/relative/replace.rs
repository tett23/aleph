//! Puts a folder in the place of another by two renames, for a system that cannot exchange two
//! items in one step (docs/adr/0336). The old folder keeps a fixed name beside its own between the
//! two, so [`restore`] can put it back after a stop. The caller holds the lock of `dir` throughout.
use super::super::EntryKind;
use super::{entry_kind, names, open_dir, remove, rename_new};
use std::ffi::{OsStr, OsString};
use std::fs::File;
use std::io::{ErrorKind, Result};

/// The name of the whole old folder while `target` is being replaced.
fn set_aside(target: &OsStr) -> OsString {
    [OsStr::new(".aleph-previous-"), target]
        .into_iter()
        .collect()
}

/// The name of the old folder while it is being removed. It may have lost a part of its content,
/// so nothing puts it back.
fn discarded(target: &OsStr) -> OsString {
    [OsStr::new(".aleph-discarded-"), target]
        .into_iter()
        .collect()
}

fn if_there(result: Result<()>) -> Result<()> {
    match result {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

/// Puts back the old folder that a stopped [`replace`] set aside, when `target` is missing.
pub fn restore(dir: &File, target: &OsStr) -> Result<()> {
    match entry_kind(dir, target) {
        Err(error) if error.kind() == ErrorKind::NotFound => {
            if_there(rename_new(dir, &set_aside(target), target))
        }
        result => result.map(drop),
    }
}

/// Moves `source` to `target`, which exists, and removes what was there. Calls `step` after each of
/// the two renames; an error of `step` stands for a stop there, and nothing is put right after it.
pub fn replace(
    dir: &File,
    source: &OsStr,
    target: &OsStr,
    step: &mut impl FnMut() -> Result<()>,
) -> Result<()> {
    // what an earlier replacement could not remove
    discard(dir, target)?;
    rename_new(dir, target, &set_aside(target))?;
    step()?;
    if let Err(error) = rename_new(dir, source, target) {
        // should this fail too, the next holder of the lock restores it
        let _ = restore(dir, target);
        return Err(error);
    }
    step()?;
    // The new folder is in its place. What cannot be removed now goes at the next replacement.
    let _ = discard(dir, target);
    Ok(())
}

fn discard(dir: &File, target: &OsStr) -> Result<()> {
    let old = discarded(target);
    if_there(remove_tree(dir, &old))?;
    if_there(rename_new(dir, &set_aside(target), &old))?;
    if_there(remove_tree(dir, &old))
}

/// Removes an entry with all that is below it. A link goes without its target.
fn remove_tree(dir: &File, name: &OsStr) -> Result<()> {
    let folder = entry_kind(dir, name)? == EntryKind::Directory;
    if folder {
        let folder = open_dir(dir, name)?;
        let mut entries = Vec::new();
        names(&folder, |entry| {
            entries.push(entry.to_owned());
            true
        })?;
        entries
            .iter()
            .try_for_each(|entry| remove_tree(&folder, entry))?;
    }
    remove(dir, name, folder)
}
