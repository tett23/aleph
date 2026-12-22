//! Watching folders for the changes that other programs make (docs/adr/0063): FSEvents on macOS.
//! Windows refuses until an ADR of its own decides how to watch there (docs/adr/0336).
#[cfg(target_os = "macos")]
mod macos;
#[cfg(not(target_os = "macos"))]
mod other;

#[cfg(target_os = "macos")]
pub use macos::*;
#[cfg(not(target_os = "macos"))]
pub use other::*;

// The flags have the values of FSEvents.

/// The folder must be scanned again: events below it were dropped or merged.
pub const MUST_SCAN_SUBDIRS: u32 = 0x01;
/// The item was renamed: a move gives one such event at its old path and one at its new (docs/adr/0108).
pub const ITEM_RENAMED: u32 = 0x800;
/// The change was made by this process (the stream marks itself).
pub const OWN_EVENT: u32 = 0x0008_0000;

/// A changed path, the event's flags (`MUST_SCAN_SUBDIRS` among them), its ID (later events have larger
/// ones), and the inode of the file it is about, when FSEvents gave one.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(
    not(target_os = "macos"),
    allow(dead_code, reason = "only a watch that runs makes an event")
)]
pub struct Event {
    pub path: String,
    pub flags: u32,
    pub id: u64,
    pub inode: Option<u64>,
}
