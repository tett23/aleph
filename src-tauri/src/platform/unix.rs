//! The Unix side of the platform module.
use super::{FileId, Stamp};
use std::ffi::OsString;
use std::fs::{DirBuilder, File, Metadata, OpenOptions};
use std::io::{self, Result};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

pub fn file_id(file: &File) -> Result<FileId> {
    file.metadata().map(|metadata| id(&metadata))
}

fn id(metadata: &Metadata) -> FileId {
    FileId {
        volume: metadata.dev(),
        index: metadata.ino().into(),
    }
}

pub fn stamp(file: &File) -> Result<Stamp> {
    let nanoseconds =
        |seconds: i64, rest: i64| i128::from(seconds) * 1_000_000_000 + i128::from(rest);
    file.metadata().map(|metadata| Stamp {
        id: id(&metadata),
        len: metadata.len(),
        attributes: metadata.mode(),
        modified: nanoseconds(metadata.mtime(), metadata.mtime_nsec()),
        changed: nanoseconds(metadata.ctime(), metadata.ctime_nsec()),
    })
}

/// Opens a file or a directory to read, refusing a symbolic link at its last name. Does not wait
/// for the writer of a FIFO; the caller checks the kind of what it opened.
pub fn open_nofollow(path: &Path) -> Result<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
}

/// Whether the path leads to a file that someone may execute.
pub fn is_executable(path: &Path) -> bool {
    std::fs::metadata(path)
        .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
}

/// The permission bits (0777), to create a copy of the file or the directory with.
pub fn permission_bits(metadata: &Metadata) -> u32 {
    metadata.permissions().mode() & 0o777
}

/// Creates a new file that only its owner can read and write (0600).
pub fn create_private_file(path: &Path) -> Result<File> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
}

/// Creates a new directory that only its owner can use (0700).
pub fn create_private_dir(path: &Path) -> Result<()> {
    DirBuilder::new().mode(0o700).create(path)
}

/// The bytes of a path as the system keeps them. Fails only on Windows.
pub fn path_bytes(path: &Path) -> Result<Vec<u8>> {
    Ok(path.as_os_str().as_bytes().to_vec())
}

/// The path that the bytes name. Fails only on Windows.
#[allow(dead_code, reason = "GD of ADR 0336 moves the callers here")]
pub fn path_from_bytes(bytes: &[u8]) -> Result<PathBuf> {
    Ok(OsString::from_vec(bytes.to_vec()).into())
}

/// Holds the lock of a directory until it is dropped.
#[derive(Debug)]
pub struct DirLock(File);

/// Waits for the lock of a directory. `cache` is where Windows is to keep its lock files.
#[allow(dead_code, reason = "GB of ADR 0336 moves the caller here")]
pub fn lock_dir(dir: &File, _cache: &Path) -> Result<DirLock> {
    let dir = dir.try_clone()?;
    loop {
        // SAFETY: dir owns the descriptor.
        if unsafe { libc::flock(dir.as_raw_fd(), libc::LOCK_EX) } == 0 {
            return Ok(DirLock(dir));
        }
        let error = io::Error::last_os_error();
        if error.kind() != io::ErrorKind::Interrupted {
            return Err(error);
        }
    }
}

impl Drop for DirLock {
    fn drop(&mut self) {
        // SAFETY: the guard owns a descriptor of the locked directory. The unlock is explicit
        // because a duplicate of the descriptor would keep the lock past the close.
        unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
    }
}
