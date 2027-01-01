//! The differences between operating systems, kept in one place (docs/adr/0336).
//!
//! Every function has the same signature on Unix and Windows. Where Windows cannot keep what a
//! caller relies on, its side refuses with [`unsupported`] instead of doing less in silence.
//! This module does not refer to `crate::`, so that scripts/check-windows-platform.sh can check
//! it for Windows without building the rest of Aleph.
use std::io;

#[cfg(target_os = "macos")]
mod macos;
pub mod relative;
#[cfg(any(windows, test))]
pub mod renames;
#[cfg(test)]
pub mod testkit;
#[cfg(test)]
mod tests;
#[cfg(unix)]
mod unix;
pub mod watch;
#[cfg(windows)]
mod windows;

#[cfg(target_os = "macos")]
pub use macos::*;
#[cfg(unix)]
pub use unix::*;
#[cfg(windows)]
pub use windows::*;

/// What a name in a directory is, without following it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EntryKind {
    File,
    Directory,
    /// A symbolic link; on Windows any reparse point.
    Link,
    #[cfg_attr(
        windows,
        allow(dead_code, reason = "a folder of Windows has no other kind of entry")
    )]
    Other,
}

/// Which file a handle refers to: the device and the inode on Unix, the volume's serial number
/// and the 128-bit file ID on Windows.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct FileId {
    pub volume: u64,
    pub index: u128,
}

/// What tells that an open file was changed or replaced.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Stamp {
    pub id: FileId,
    pub len: u64,
    /// `st_mode` on Unix, the file attributes on Windows.
    pub attributes: u32,
    /// The time of the last write, and that of the last change to the content or the metadata:
    /// nanoseconds since 1970 on Unix, 100-nanosecond steps since 1601 on Windows. They only
    /// serve to be compared with another stamp of the same system.
    pub modified: i128,
    pub changed: i128,
}

/// Why `open_item` or `reveal_item` did not open anything (docs/adr/0341).
#[derive(Debug)]
pub enum NotOpened {
    /// `/usr/bin/open` did not start.
    #[cfg_attr(
        windows,
        allow(dead_code, reason = "Windows opens without starting a program")
    )]
    NotStarted(io::Error),
    /// The system refused, for the reason it gave.
    Refused(String),
}

impl std::fmt::Display for NotOpened {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotStarted(error) => error.fmt(f),
            Self::Refused(reason) => reason.fmt(f),
        }
    }
}

/// The physical memory in bytes: unknown outside macOS.
#[cfg(not(target_os = "macos"))]
pub fn system_ram_bytes() -> Option<u64> {
    None
}

/// Whether the stamp of a file is another one after every change: only known of macOS.
#[cfg(not(target_os = "macos"))]
pub fn stamps_tell_changes(_dir: &std::path::Path) -> bool {
    false
}

/// The refusal of a feature that Aleph on Windows does not have yet.
#[cfg_attr(
    not(windows),
    allow(dead_code, reason = "only the Windows side of a feature refuses")
)]
pub fn unsupported(feature: &str) -> io::Error {
    io::Error::new(
        io::ErrorKind::Unsupported,
        format!(
            "error[A03166]: Windows の Aleph では、まだ{feature}を使えません。macOS の Aleph で行ってください"
        ),
    )
}
