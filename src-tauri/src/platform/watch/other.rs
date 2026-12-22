//! The refusal to watch, where Aleph has no way to watch yet.
use super::Event;
use std::io::Result;
use std::path::PathBuf;

/// A running watch. No value exists until the system has one.
pub enum Watcher {}

/// Refuses; the saves still check the disk first (docs/adr/0063).
pub fn watch(
    _roots: &[PathBuf],
    _latency: f64,
    _on: impl Fn(Vec<Event>) + Send + Sync + 'static,
) -> Result<Watcher> {
    // ADR 0189: not an error text
    Err(super::super::unsupported("ファイルの変更の見張り"))
}
