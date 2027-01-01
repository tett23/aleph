//! Operations through NtCreateFile, which opens one name in the directory of a handle. Every open
//! asks for the reparse point itself (FILE_OPEN_REPARSE_POINT) and fails should the system meet
//! one on the way (OBJ_DONT_REPARSE), so a link put there meanwhile is not followed.
use super::super::windows::not_reparse_point;
use super::super::{open_nofollow, EntryKind};
use super::replace;
use std::ffi::{OsStr, OsString};
use std::fs::File;
use std::io::{self, Result};
use std::mem::offset_of;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::MetadataExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::{Component, Path};
use std::ptr::null;
use windows_sys::Wdk::Foundation::OBJECT_ATTRIBUTES;
use windows_sys::Wdk::Storage::FileSystem::{
    FileDispositionInformation, FileDispositionInformationEx, FileRenameInformation,
    FileRenameInformationEx, NtCreateFile, NtSetInformationFile, FILE_CREATE, FILE_DIRECTORY_FILE,
    FILE_DISPOSITION_DELETE, FILE_DISPOSITION_IGNORE_READONLY_ATTRIBUTE,
    FILE_DISPOSITION_INFORMATION, FILE_DISPOSITION_INFORMATION_EX,
    FILE_DISPOSITION_POSIX_SEMANTICS, FILE_INFORMATION_CLASS, FILE_OPEN, FILE_OPEN_REPARSE_POINT,
    FILE_RENAME_INFORMATION, FILE_RENAME_INFORMATION_0, FILE_RENAME_POSIX_SEMANTICS,
    FILE_RENAME_REPLACE_IF_EXISTS, FILE_SYNCHRONOUS_IO_NONALERT, NTCREATEFILE_CREATE_DISPOSITION,
    NTCREATEFILE_CREATE_OPTIONS, SYMLINK_FLAG_RELATIVE,
};
use windows_sys::Win32::Foundation::{
    RtlNtStatusToDosError, ERROR_DIRECTORY, ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_FILES, NTSTATUS,
    OBJ_CASE_INSENSITIVE, OBJ_DONT_REPARSE, UNICODE_STRING,
};
use windows_sys::Win32::Storage::FileSystem::{
    FileFullDirectoryInfo, GetFileInformationByHandleEx, DELETE, FILE_ACCESS_RIGHTS, FILE_ADD_FILE,
    FILE_ADD_SUBDIRECTORY, FILE_ATTRIBUTE_NORMAL, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FULL_DIR_INFO,
    FILE_GENERIC_READ, FILE_GENERIC_WRITE, FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES,
    FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, MAXIMUM_REPARSE_DATA_BUFFER_SIZE,
    SYNCHRONIZE,
};
use windows_sys::Win32::System::Ioctl::FSCTL_GET_REPARSE_POINT;
use windows_sys::Win32::System::SystemServices::{
    IO_REPARSE_TAG_MOUNT_POINT, IO_REPARSE_TAG_SYMLINK,
};
use windows_sys::Win32::System::IO::{DeviceIoControl, IO_STATUS_BLOCK};

/// The object that a handle refers to, named from that handle.
const ITSELF: &[u16] = (&[0u16] as &[u16]).split_at(0).0;

fn unusable(name: &OsStr) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        format!(
            "error[A03136]: {} は Windows で使えない名前です",
            name.display()
        ),
    )
}

/// The name of one entry. NtCreateFile would read a separator as the way to another directory and
/// a colon as a stream of the file.
fn component(name: &OsStr) -> Result<Vec<u16>> {
    let wide: Vec<u16> = name.encode_wide().collect();
    let separates = |unit: &u16| [b'\\', b'/', b':', 0].map(u16::from).contains(unit);
    if wide.is_empty() || name == "." || name == ".." || wide.iter().any(separates) {
        return Err(unusable(name));
    }
    Ok(wide)
}

/// The name of an entry to make. NtCreateFile would make a name that no other program can open,
/// such as `CON` and `a.`: those are what Windows changes when it completes a path.
fn new_component(name: &OsStr) -> Result<Vec<u16>> {
    let wide = component(name)?;
    if std::path::absolute(name)?.file_name() != Some(name) {
        return Err(unusable(name));
    }
    Ok(wide)
}

fn check(status: NTSTATUS) -> Result<()> {
    if status < 0 {
        // SAFETY: the call takes a number and gives one.
        let code = unsafe { RtlNtStatusToDosError(status) };
        Err(io::Error::from_raw_os_error(code as i32))
    } else {
        Ok(())
    }
}

/// Opens or creates `name`, or the object of the handle for [`ITSELF`]. The handle is not
/// inherited, and lets others read, write, rename and remove the file as on Unix.
fn open(
    dir: &File,
    name: &[u16],
    access: FILE_ACCESS_RIGHTS,
    disposition: NTCREATEFILE_CREATE_DISPOSITION,
    options: NTCREATEFILE_CREATE_OPTIONS,
) -> Result<File> {
    let length =
        u16::try_from(size_of_val(name)).map_err(|_| unusable(&OsString::from_wide(name)))?;
    let name = UNICODE_STRING {
        Length: length,
        MaximumLength: length,
        Buffer: name.as_ptr().cast_mut(),
    };
    let attributes = OBJECT_ATTRIBUTES {
        Length: size_of::<OBJECT_ATTRIBUTES>() as u32,
        RootDirectory: dir.as_raw_handle(),
        ObjectName: &name,
        Attributes: OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE,
        SecurityDescriptor: null(),
        SecurityQualityOfService: null(),
    };
    let mut handle = std::ptr::null_mut();
    let mut status = IO_STATUS_BLOCK::default();
    // SAFETY: the attributes, the name they point to and the handle of dir live until the call
    // returns, the call only reads the name, and the two results are writable.
    check(unsafe {
        NtCreateFile(
            &mut handle,
            access | SYNCHRONIZE,
            &attributes,
            &mut status,
            null(),
            FILE_ATTRIBUTE_NORMAL,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            disposition,
            options | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
            null(),
            0,
        )
    })?;
    // SAFETY: the call succeeded, so the handle is open and only this File owns it.
    Ok(unsafe { File::from_raw_handle(handle) })
}

/// Another handle to the same file or directory, with its own access and position.
pub(in super::super) fn reopen(file: &File, access: FILE_ACCESS_RIGHTS) -> Result<File> {
    open(file, ITSELF, access, FILE_OPEN, 0)
}

fn kind(file: &File) -> Result<EntryKind> {
    let metadata = file.metadata()?;
    Ok(
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            EntryKind::Link
        } else if metadata.is_dir() {
            EntryKind::Directory
        } else {
            EntryKind::File
        },
    )
}

fn not_a_directory() -> io::Error {
    io::Error::from_raw_os_error(ERROR_DIRECTORY as i32)
}

pub fn directory(path: &Path) -> Result<File> {
    let file = open_nofollow(path)?;
    if file.metadata()?.is_dir() {
        Ok(file)
    } else {
        Err(not_a_directory())
    }
}

pub fn open_dir(dir: &File, path: &OsStr) -> Result<File> {
    let name = component(path)?;
    open(
        dir,
        &name,
        FILE_GENERIC_READ,
        FILE_OPEN,
        FILE_DIRECTORY_FILE,
    )
    .and_then(not_reparse_point)
}

pub fn open_entry(dir: &File, path: &OsStr) -> Result<File> {
    open(dir, &component(path)?, FILE_GENERIC_READ, FILE_OPEN, 0).and_then(not_reparse_point)
}

/// Classifies an entry without following it. Asks for no access to its content.
pub fn entry_kind(dir: &File, entry: &OsStr) -> Result<EntryKind> {
    open(dir, &component(entry)?, FILE_READ_ATTRIBUTES, FILE_OPEN, 0).and_then(|file| kind(&file))
}

/// Room for one answer of the system, aligned for the structures at its head.
#[repr(C, align(8))]
struct Buffer([u8; Buffer::SIZE]);

impl Buffer {
    const SIZE: usize = 64 * 1024;

    fn new() -> Box<Self> {
        Box::new(Self([0; Self::SIZE]))
    }
}

const _: () = assert!(Buffer::SIZE >= MAXIMUM_REPARSE_DATA_BUFFER_SIZE as usize);

fn u16_at(bytes: &[u8], at: usize) -> Option<u16> {
    let end = at.checked_add(2)?;
    Some(u16::from_ne_bytes(bytes.get(at..end)?.try_into().ok()?))
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let end = at.checked_add(4)?;
    Some(u32::from_ne_bytes(bytes.get(at..end)?.try_into().ok()?))
}

fn wide_at(bytes: &[u8], at: usize, length: usize) -> Option<Vec<u16>> {
    let (units, _) = bytes.get(at..at.checked_add(length)?)?.as_chunks();
    Some(units.iter().copied().map(u16::from_ne_bytes).collect())
}

/// What the link says, like readlink(2): a relative target as it is, an absolute one as a path
/// that other programs take. Fails for a reparse point that is no link.
pub fn read_link(dir: &File, entry: &OsStr) -> Result<OsString> {
    let not_a_link = || {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "error[A03137]: リンクではありません",
        )
    };
    let file = open(dir, &component(entry)?, FILE_READ_ATTRIBUTES, FILE_OPEN, 0)?;
    if kind(&file)? != EntryKind::Link {
        return Err(not_a_link());
    }
    let mut buffer = Buffer::new();
    let mut length = 0;
    // SAFETY: the file owns the handle, the buffer is writable for the given size, the call takes
    // no input, and the handle is synchronous, so nothing is written after the return.
    let read = unsafe {
        DeviceIoControl(
            file.as_raw_handle(),
            FSCTL_GET_REPARSE_POINT,
            null(),
            0,
            buffer.0.as_mut_ptr().cast(),
            Buffer::SIZE as u32,
            &mut length,
            std::ptr::null_mut(),
        )
    };
    if read == 0 {
        return Err(io::Error::last_os_error());
    }
    link_target(&buffer.0[..length as usize]).ok_or_else(not_a_link)
}

/// The target in a REPARSE_DATA_BUFFER. After the tag and 4 bytes come the offset and the length
/// of the target, those of the name to show, the flags of a symbolic link alone, and the names.
fn link_target(bytes: &[u8]) -> Option<OsString> {
    let (flags, names) = match u32_at(bytes, 0)? {
        IO_REPARSE_TAG_SYMLINK => (u32_at(bytes, 16)?, 20),
        IO_REPARSE_TAG_MOUNT_POINT => (0, 16),
        _ => return None,
    };
    let (offset, length) = (u16_at(bytes, 8)?, u16_at(bytes, 10)?);
    let target = wide_at(bytes, names + usize::from(offset), length.into())?;
    let target = OsString::from_wide(&target);
    if flags & SYMLINK_FLAG_RELATIVE != 0 {
        return Some(target);
    }
    // An absolute target begins with the prefix of the kernel's names.
    let Some(path) = target.to_str().and_then(|text| text.strip_prefix(r"\??\")) else {
        return Some(target);
    };
    Some(if let Some(share) = path.strip_prefix(r"UNC\") {
        format!(r"\\{share}").into()
    } else if path.as_bytes().get(1) == Some(&b':') {
        path.into()
    } else {
        format!(r"\\?\{path}").into()
    })
}

/// Visits names from a held directory without resolving its path again.
pub fn names(dir: &File, mut visit: impl FnMut(&OsStr) -> bool) -> Result<()> {
    // The position in the list belongs to the handle, so each visit has one of its own.
    let dir = reopen(dir, FILE_LIST_DIRECTORY)?;
    let mut buffer = Buffer::new();
    let mut first = true;
    loop {
        // SAFETY: dir owns the handle, and the buffer is writable for the given size and aligned
        // for FILE_FULL_DIR_INFO.
        let read = unsafe {
            GetFileInformationByHandleEx(
                dir.as_raw_handle(),
                FileFullDirectoryInfo,
                buffer.0.as_mut_ptr().cast(),
                Buffer::SIZE as u32,
            )
        };
        if read == 0 {
            let error = io::Error::last_os_error();
            return match error.raw_os_error().map(|code| code as u32) {
                Some(ERROR_NO_MORE_FILES) => Ok(()),
                // the root of a volume has no "." to list when it is empty
                Some(ERROR_FILE_NOT_FOUND) if first => Ok(()),
                _ => Err(error),
            };
        }
        first = false;
        let mut rest = &buffer.0[..];
        loop {
            let (name, next) = listed(rest).ok_or(io::ErrorKind::InvalidData)?;
            if name != "." && name != ".." && !visit(&name) {
                return Ok(());
            }
            if next == 0 {
                break;
            }
            rest = rest.get(next..).ok_or(io::ErrorKind::InvalidData)?;
        }
    }
}

/// The name in the FILE_FULL_DIR_INFO at the head of the bytes, and where the next one is: 0 for
/// the last.
fn listed(bytes: &[u8]) -> Option<(OsString, usize)> {
    let next = u32_at(bytes, offset_of!(FILE_FULL_DIR_INFO, NextEntryOffset))?;
    let length = u32_at(bytes, offset_of!(FILE_FULL_DIR_INFO, FileNameLength))?;
    let name = wide_at(
        bytes,
        offset_of!(FILE_FULL_DIR_INFO, FileName),
        length as usize,
    )?;
    Some((OsString::from_wide(&name), next as usize))
}

pub fn parent(anchor: &File, path: &Path) -> Result<File> {
    path.parent()
        .unwrap_or(Path::new(""))
        .components()
        .try_fold(anchor.try_clone()?, |dir, part| match part {
            Component::Normal(name) => open_dir(&dir, name),
            _ => Err(io::Error::other("生成先の相対パスが不正です")),
        })
}

/// Whether the ACL lets this process make files and directories in the directory.
pub fn writable(dir: &File) -> Result<()> {
    reopen(dir, FILE_ADD_FILE | FILE_ADD_SUBDIRECTORY).map(drop)
}

/// Creates a directory with the ACL that its parent gives: Windows has no mode (docs/adr/0336).
pub fn new_dir(dir: &File, path: &OsStr, _mode: u32) -> Result<()> {
    open(
        dir,
        &new_component(path)?,
        FILE_READ_ATTRIBUTES,
        FILE_CREATE,
        FILE_DIRECTORY_FILE,
    )
    .map(drop)
}

/// Creates a file with the ACL that its parent gives, as [`new_dir`] does.
pub fn new_file(dir: &File, path: &OsStr, _mode: u32) -> Result<File> {
    open(
        dir,
        &new_component(path)?,
        // the attributes, for the metadata and the stamp of what is written
        FILE_GENERIC_WRITE | FILE_READ_ATTRIBUTES,
        FILE_CREATE,
        // FILE_NON_DIRECTORY_FILE would tell of a directory with the name by another error
        0,
    )
}

/// Moves an entry without replacing anything at the destination name.
pub fn rename_new(dir: &File, source: &OsStr, target: &OsStr) -> Result<()> {
    let item = open(dir, &component(source)?, DELETE, FILE_OPEN, 0)?;
    move_new(&item, dir, target)
}

/// Puts the folder `source` in the place of the folder `target` and removes the old one. The caller
/// holds the lock of `dir`: for a moment nothing has the name `target`. Fails while a program has a
/// file below either folder open.
pub fn replace_dir(dir: &File, source: &OsStr, target: &OsStr) -> Result<()> {
    replace::replace(dir, source, target, &mut || Ok(()))
}

/// Puts back the folder that a stopped [`replace_dir`] took away. Call it with the lock of `dir`
/// before `target` is read.
pub fn restore_dir(dir: &File, target: &OsStr) -> Result<()> {
    replace::restore(dir, target)
}

/// Replaces a file even while others have it open and share its removal: they keep the old one.
/// Fails on a target that is read-only, and on a directory.
pub fn rename_replace(dir: &File, source: &OsStr, target: &OsStr) -> Result<()> {
    let item = open(dir, &component(source)?, DELETE, FILE_OPEN, 0)?;
    let target = new_component(target)?;
    let flags = FILE_RENAME_REPLACE_IF_EXISTS | FILE_RENAME_POSIX_SEMANTICS;
    rename(&item, dir, &target, FileRenameInformationEx, flags)
        // a file system such as FAT has only the older call
        .or_else(|_| {
            let flags = FILE_RENAME_REPLACE_IF_EXISTS;
            rename(&item, dir, &target, FileRenameInformation, flags)
        })
}

/// Gives an item, open with DELETE, a name in `dir` that nothing has.
pub(in super::super) fn move_new(item: &File, dir: &File, name: &OsStr) -> Result<()> {
    rename(item, dir, &new_component(name)?, FileRenameInformation, 0)
}

/// Renames an open item into `dir`. The older class reads the first byte of the flags as
/// ReplaceIfExists, which is FILE_RENAME_REPLACE_IF_EXISTS alone.
fn rename(
    item: &File,
    dir: &File,
    name: &[u16],
    class: FILE_INFORMATION_CLASS,
    flags: u32,
) -> Result<()> {
    let length = size_of_val(name);
    let size = size_of::<FILE_RENAME_INFORMATION>() + length;
    // whole u64, to be aligned for the handle in the structure
    let mut buffer = vec![0u64; size.div_ceil(size_of::<u64>())];
    let information: *mut FILE_RENAME_INFORMATION = buffer.as_mut_ptr().cast();
    // SAFETY: the buffer is aligned and holds the structure with the whole name after it, and the
    // name lies elsewhere.
    unsafe {
        (*information).Anonymous = FILE_RENAME_INFORMATION_0 { Flags: flags };
        (*information).RootDirectory = dir.as_raw_handle();
        (*information).FileNameLength = length as u32;
        let target = (&raw mut (*information).FileName).cast::<u16>();
        target.copy_from_nonoverlapping(name.as_ptr(), name.len());
    }
    // SAFETY: the buffer is filled above for the size given, and both classes read this structure.
    unsafe { set_information(item, information.cast(), size, class) }
}

/// Removes what has the name: a file or a link, or an empty directory. The name is free at the
/// return even while others have the file open and share its removal.
pub fn remove(dir: &File, path: &OsStr, directory: bool) -> Result<()> {
    let access = DELETE | FILE_READ_ATTRIBUTES;
    let item = open(dir, &component(path)?, access, FILE_OPEN, 0)?;
    match (kind(&item)?, directory) {
        (EntryKind::Directory, false) => return Err(io::ErrorKind::IsADirectory.into()),
        (EntryKind::Directory, true) | (_, false) => (),
        (_, true) => return Err(not_a_directory()),
    }
    let posix = FILE_DISPOSITION_INFORMATION_EX {
        Flags: FILE_DISPOSITION_DELETE
            | FILE_DISPOSITION_POSIX_SEMANTICS
            | FILE_DISPOSITION_IGNORE_READONLY_ATTRIBUTE,
    };
    let older = FILE_DISPOSITION_INFORMATION { DeleteFile: true };
    // SAFETY: each class reads the structure given with its size.
    unsafe {
        set_information(
            &item,
            (&raw const posix).cast(),
            size_of_val(&posix),
            FileDispositionInformationEx,
        )
        // a file system such as FAT has only the older call
        .or_else(|_| {
            set_information(
                &item,
                (&raw const older).cast(),
                size_of_val(&older),
                FileDispositionInformation,
            )
        })
    }
}

/// # Safety
///
/// `information` must point to `size` bytes that hold what `class` reads.
unsafe fn set_information(
    file: &File,
    information: *const core::ffi::c_void,
    size: usize,
    class: FILE_INFORMATION_CLASS,
) -> Result<()> {
    let size = u32::try_from(size).map_err(io::Error::other)?;
    let mut status = IO_STATUS_BLOCK::default();
    // SAFETY: the file owns the handle, the status is writable, and the caller promises the rest.
    check(unsafe {
        NtSetInformationFile(file.as_raw_handle(), &mut status, information, size, class)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A REPARSE_DATA_BUFFER whose print name comes before the target, as the order is free.
    fn reparse(tag: u32, flags: Option<u32>, target: &str) -> Vec<u8> {
        let wide =
            |text: &str| -> Vec<u8> { text.encode_utf16().flat_map(u16::to_ne_bytes).collect() };
        let (print, target) = (wide("shown"), wide(target));
        let lengths = [
            print.len() as u16,
            target.len() as u16,
            0,
            print.len() as u16,
        ];
        let mut bytes = tag.to_ne_bytes().to_vec();
        bytes.extend([0; 4]);
        bytes.extend(lengths.into_iter().flat_map(u16::to_ne_bytes));
        bytes.extend(flags.into_iter().flat_map(u32::to_ne_bytes));
        bytes.extend(print);
        bytes.extend(target);
        bytes
    }

    // ADR 0336
    #[test]
    fn a_link_target_is_a_path_that_programs_take() {
        for (target, expected) in [
            (r"\??\C:\a b\原稿", r"C:\a b\原稿"),
            (r"\??\UNC\server\share\a", r"\\server\share\a"),
            (r"\??\Volume{1}\a", r"\\?\Volume{1}\a"),
        ] {
            let symlink = reparse(IO_REPARSE_TAG_SYMLINK, Some(0), target);
            let junction = reparse(IO_REPARSE_TAG_MOUNT_POINT, None, target);
            assert_eq!(link_target(&symlink).unwrap(), expected);
            assert_eq!(link_target(&junction).unwrap(), expected);
        }
        let relative = reparse(IO_REPARSE_TAG_SYMLINK, Some(SYMLINK_FLAG_RELATIVE), r"..\a");
        assert_eq!(link_target(&relative).unwrap(), r"..\a");
    }

    // ADR 0336
    #[test]
    fn a_reparse_point_that_is_no_link_or_is_cut_short_has_no_target() {
        let whole = reparse(IO_REPARSE_TAG_SYMLINK, Some(0), r"\??\C:\a");
        for length in 0..whole.len() {
            assert_eq!(link_target(&whole[..length]), None, "{length}");
        }
        // IO_REPARSE_TAG_APPEXECLINK
        assert_eq!(link_target(&reparse(0x8000_001b, Some(0), "a")), None);
    }

    // ADR 0336
    #[test]
    fn a_name_that_windows_would_change_is_not_made() {
        for name in ["", ".", "..", r"a\b", "a/b", "a:b", "C:", "a\0b"] {
            assert!(component(OsStr::new(name)).is_err(), "{name:?}");
        }
        for name in ["a.", "a ", "CON", "nul"] {
            assert!(component(OsStr::new(name)).is_ok(), "{name:?}");
            let error = new_component(OsStr::new(name)).unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::InvalidInput, "{name:?}");
        }
        for name in ["a", ".aleph", "原稿 一.gm", "a..b", "console"] {
            assert!(new_component(OsStr::new(name)).is_ok(), "{name:?}");
        }
    }
}
