//! Exchanges two files by three renames, for a system that cannot do it in one step
//! (docs/adr/0339). The first file keeps a fixed name beside its own in between, so it can be found
//! after a stop.
use super::rename_new;
use std::io::{Error, ErrorKind, Result};
use std::path::{Path, PathBuf};

/// The name of what `path` named while it is being exchanged.
pub fn set_aside(path: &Path) -> Option<PathBuf> {
    let mut name = std::ffi::OsString::from(".aleph-previous-");
    name.push(path.file_name()?);
    Some(path.with_file_name(name))
}

/// Exchanges two files, and replaces nothing else. Calls `step` after each of the first two renames;
/// an error of `step` stands for a stop there, and nothing is put right after it. A rename that fails
/// takes back the ones before it.
pub fn exchange(a: &Path, b: &Path, step: &mut impl FnMut() -> Result<()>) -> Result<()> {
    let aside = set_aside(a).ok_or(ErrorKind::InvalidInput)?;
    let failed = |error: Error, back: Result<()>| match back {
        Ok(()) => error,
        Err(_) => left(&error, &aside),
    };
    rename_new(a, &aside).map_err(|error| match error.kind() {
        ErrorKind::AlreadyExists => left(&error, &aside),
        _ => error,
    })?;
    step()?;
    rename_new(b, a).map_err(|error| failed(error, rename_new(&aside, a)))?;
    step()?;
    rename_new(&aside, b)
        .map_err(|error| failed(error, rename_new(a, b).and_then(|()| rename_new(&aside, a))))
}

/// The error with the path of what stays set aside.
fn left(error: &Error, aside: &Path) -> Error {
    Error::new(
        error.kind(),
        format!("{error}\n{} が残っています", aside.display()), // ADR 0376: no code
    )
}
