//! The Windows side of the platform module (docs/adr/0336).
use super::{FileId, Stamp};
use std::fs::{File, Metadata, OpenOptions};
use std::io::{self, Result};
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::os::windows::io::AsRawHandle;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::Duration;
use windows_sys::Win32::Storage::FileSystem::{
    FileBasicInfo, FileIdInfo, GetFileInformationByHandleEx, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_BASIC_INFO, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_ID_INFO,
    FILE_INFO_BY_HANDLE_CLASS,
};

/// Reads one information class of an open file.
///
/// # Safety
///
/// `T` must be the structure that `class` fills, and all zeros must be a value of it.
unsafe fn information<T>(file: &File, class: FILE_INFO_BY_HANDLE_CLASS) -> Result<T> {
    // SAFETY: the caller promises that all zeros are a value of T.
    let mut value: T = unsafe { std::mem::zeroed() };
    let size = u32::try_from(size_of::<T>()).map_err(io::Error::other)?;
    // SAFETY: the file owns the handle, and the buffer is a writable T of the given size, which
    // the caller promises is the structure of the class.
    let read = unsafe {
        GetFileInformationByHandleEx(file.as_raw_handle(), class, (&raw mut value).cast(), size)
    };
    if read == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(value)
    }
}

/// The 128-bit ID, because the 64-bit one is not unique on ReFS.
pub fn file_id(file: &File) -> Result<FileId> {
    // SAFETY: FILE_ID_INFO is the structure of FileIdInfo and holds only integers.
    let info: FILE_ID_INFO = unsafe { information(file, FileIdInfo) }?;
    Ok(FileId {
        volume: info.VolumeSerialNumber,
        index: u128::from_le_bytes(info.FileId.Identifier),
    })
}

pub fn stamp(file: &File) -> Result<Stamp> {
    // SAFETY: FILE_BASIC_INFO is the structure of FileBasicInfo and holds only integers.
    let info: FILE_BASIC_INFO = unsafe { information(file, FileBasicInfo) }?;
    Ok(Stamp {
        id: file_id(file)?,
        len: file.metadata()?.len(),
        attributes: info.FileAttributes,
        modified: info.LastWriteTime.into(),
        changed: info.ChangeTime.into(),
    })
}

/// Opens a file or a directory to read, refusing a reparse point at its last name. The caller
/// checks the kind of what it opened.
pub fn open_nofollow(path: &Path) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        // Without FILE_FLAG_BACKUP_SEMANTICS a directory does not open, as it does on Unix.
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)?;
    if file.metadata()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "リンクなどの再解析ポイントは開けません",
        ));
    }
    Ok(file)
}

/// Whether the path leads to a program: Windows has no execute permission to read, so a regular
/// file whose extension is `exe` is one.
pub fn is_executable(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
        && std::fs::metadata(path).is_ok_and(|metadata| metadata.is_file())
}

/// Always 0777: Windows has no permission bits, and what is created takes the ACL of its folder.
pub fn permission_bits(_metadata: &Metadata) -> u32 {
    0o777
}

/// Creates a new file with the ACL that its folder gives. Do not write a secret to it: what the
/// ACL lets other users read is not checked.
pub fn create_private_file(path: &Path) -> Result<File> {
    OpenOptions::new().write(true).create_new(true).open(path)
}

/// Creates a new directory with the ACL that its parent gives. Do not keep a secret in it, for
/// the reason of [`create_private_file`].
pub fn create_private_dir(path: &Path) -> Result<()> {
    std::fs::create_dir(path)
}

/// Refuses the assistant, which another ADR is to bring to Windows: it keeps API keys and the
/// writer's text in private folders, ends groups of processes and talks over a UNIX socket.
fn refuse_assistant<T>() -> Result<T> {
    // ADR 0189: not an error text
    Err(super::unsupported("アシスタント"))
}

pub fn keep_to_owner(_dir: &Path) -> Result<()> {
    refuse_assistant()
}

pub fn assistant_supported() -> Result<()> {
    refuse_assistant()
}

pub fn spawn_group(_command: &mut Command) -> Result<Child> {
    refuse_assistant()
}

pub fn kill_group(_child: &Child) -> Result<()> {
    refuse_assistant()
}

pub fn ask_socket(_socket: &Path, _request: &[u8], _timeout: Duration) -> Result<Vec<u8>> {
    refuse_assistant()
}

/// Unknown: only the assistant asks, to choose a model.
pub fn free_disk_bytes(_dir: &Path) -> Option<u64> {
    None
}

/// Does nothing: a directory already has the ACL that its parent gives.
pub fn share_dir(_dir: &File) -> Result<()> {
    Ok(())
}

/// The path in UTF-8, with its separators as they are. A path with an unpaired surrogate fails.
pub fn path_bytes(path: &Path) -> Result<Vec<u8>> {
    path.to_str()
        .map(|text| text.as_bytes().to_vec())
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("パスを UTF-8 にできません：{}", path.display()),
            )
        })
}

/// The path that the UTF-8 bytes name.
pub fn path_from_bytes(bytes: &[u8]) -> Result<PathBuf> {
    std::str::from_utf8(bytes)
        .map(PathBuf::from)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

/// Holds the lock of a directory. No value exists until Windows has the lock.
#[derive(Debug)]
pub enum DirLock {}

/// Refuses until the second stage of ADR 0336 keeps the lock files in `cache`.
pub fn lock_dir(_dir: &File, _cache: &Path) -> Result<DirLock> {
    // ADR 0189: not an error text
    Err(super::unsupported("build フォルダの排他ロック"))
}
