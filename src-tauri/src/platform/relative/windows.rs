//! The Windows side refuses every operation until the second stage of ADR 0336 writes them with
//! NtCreateFile and FILE_RENAME_INFO: opening by path would follow a link put there meanwhile.
use super::super::EntryKind;
use std::ffi::{OsStr, OsString};
use std::fs::File;
use std::io::Result;
use std::path::Path;

fn refuse<T>() -> Result<T> {
    Err(super::super::unsupported(
        // ADR 0189: not an error text
        "開いたフォルダを基準にしたファイルの操作",
    ))
}

pub fn directory(_path: &Path) -> Result<File> {
    refuse()
}

pub fn open_dir(_dir: &File, _path: &OsStr) -> Result<File> {
    refuse()
}

pub fn open_entry(_dir: &File, _path: &OsStr) -> Result<File> {
    refuse()
}

pub fn entry_kind(_dir: &File, _entry: &OsStr) -> Result<EntryKind> {
    refuse()
}

pub fn read_link(_dir: &File, _entry: &OsStr) -> Result<OsString> {
    refuse()
}

pub fn names(_dir: &File, _visit: impl FnMut(&OsStr) -> bool) -> Result<()> {
    refuse()
}

pub fn parent(_anchor: &File, _path: &Path) -> Result<File> {
    refuse()
}

pub fn writable(_dir: &File) -> Result<()> {
    refuse()
}

pub fn new_dir(_dir: &File, _path: &OsStr, _mode: u32) -> Result<()> {
    refuse()
}

pub fn new_file(_dir: &File, _path: &OsStr, _mode: u32) -> Result<File> {
    refuse()
}

pub fn rename_new(_dir: &File, _source: &OsStr, _target: &OsStr) -> Result<()> {
    refuse()
}

pub fn exchange(_dir: &File, _source: &OsStr, _target: &OsStr) -> Result<()> {
    refuse()
}

pub fn rename_replace(_dir: &File, _source: &OsStr, _target: &OsStr) -> Result<()> {
    refuse()
}

pub fn remove(_dir: &File, _path: &OsStr, _directory: bool) -> Result<()> {
    refuse()
}
