//! The Windows side of the platform module (docs/adr/0336).
use super::{relative, FileId, NotOpened, Stamp};
use std::ffi::OsStr;
use std::fs::{File, Metadata, OpenOptions, Permissions};
use std::io::{self, Result};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::{ChildExt, CommandExt};
use std::path::{Component, Path, PathBuf, Prefix};
use std::process::{Child, Command};
use std::time::Duration;
use windows_sys::core::BOOL;
use windows_sys::Win32::Security::Cryptography::{
    BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG,
};
use windows_sys::Win32::Storage::FileSystem::{
    FileBasicInfo, FileIdInfo, GetFileInformationByHandleEx, DELETE, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_BASIC_INFO, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_ID_INFO,
    FILE_INFO_BY_HANDLE_CLASS, FILE_READ_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE,
};
use windows_sys::Win32::System::Com::{
    CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject, JOBOBJECT_BASIC_LIMIT_INFORMATION,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Threading::{ResumeThread, CREATE_SUSPENDED};
use windows_sys::Win32::UI::Shell::Common::ITEMIDLIST;
use windows_sys::Win32::UI::Shell::{
    ILFree, SHOpenFolderAndSelectItems, SHParseDisplayName, ShellExecuteExW, SEE_MASK_FLAG_NO_UI,
    SEE_MASK_NOASYNC, SHELLEXECUTEINFOW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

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

/// The ID of what a path names, without following a reparse point at its last name. Asks for no
/// access to the content, so it needs no permission to read it.
pub fn file_id_at(path: &Path) -> Result<FileId> {
    OpenOptions::new()
        .access_mode(0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
        .and_then(|file| file_id(&file))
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

/// The stamp of a file that this handle wrote, which it closes: Windows may give a file its time of
/// writing only when the handles that wrote it are closed.
pub fn stamp_written(file: File) -> Result<Stamp> {
    // From the old handle and not from the name, which may lead to another file by now.
    let same = relative::reopen(&file, FILE_READ_ATTRIBUTES)?;
    drop(file);
    stamp(&same)
}

/// Opens a file or a directory to read, refusing a reparse point at its last name. The caller
/// checks the kind of what it opened.
pub fn open_nofollow(path: &Path) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        // Without FILE_FLAG_BACKUP_SEMANTICS a directory does not open, as it does on Unix.
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)?;
    not_reparse_point(file)
}

/// Gives back what was opened without following it, unless it is a reparse point.
pub(super) fn not_reparse_point(file: File) -> Result<File> {
    if file.metadata()?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "error[A03167]: リンクなどの再解析ポイントは開けません",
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

/// Moves an item, and fails when something already has the new name.
pub fn rename_new(from: &Path, to: &Path) -> Result<()> {
    let name = to.file_name().ok_or(io::ErrorKind::InvalidInput)?;
    let folder = to
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let folder = OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(folder)?;
    // The item itself, should it be a link.
    let item = OpenOptions::new()
        .access_mode(DELETE)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(from)?;
    relative::move_new(&item, &folder, name)
}

pub use super::renames::set_aside;

/// Exchanges two files by three renames (docs/adr/0339): a stop between them leaves what `a` named at
/// [`set_aside`]. Leaves `a` as it was when it fails, unless the renames back fail too.
pub fn exchange(a: &Path, b: &Path) -> Result<()> {
    super::renames::exchange(a, b, &mut || Ok(()))
}

/// Does nothing: Windows documents no way to write the names in a directory to the disk.
pub fn sync_dir(_dir: &Path) -> Result<()> {
    Ok(())
}

/// Whether a folder cannot move while it, or one below it, is the working directory of a process.
pub const WORKING_DIRECTORY_STAYS: bool = true;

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
/// writer's text in private folders and talks over a UNIX socket.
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

/// Opens a checked URL, PDF or folder with the program the system has for it. The caller checks
/// it, because the shell starts a program that it is given.
pub fn open_item(target: &OsStr) -> std::result::Result<(), NotOpened> {
    on_shell_thread(|| execute(target)).map_err(|error| NotOpened::Refused(error.to_string()))
}

/// Shows an item, selected, in Explorer. Does not open the item itself.
pub fn reveal_item(path: &Path) -> std::result::Result<(), NotOpened> {
    on_shell_thread(|| ShellItem::named(path)?.select())
        .map_err(|error| NotOpened::Refused(error.to_string()))
}

/// Runs what calls the shell on a thread of its own, where COM is ready whatever the caller's
/// thread did with it.
pub(super) fn on_shell_thread(work: impl FnOnce() -> Result<()> + Send) -> Result<()> {
    std::thread::scope(|scope| {
        std::thread::Builder::new()
            .spawn_scoped(scope, || {
                let mode = COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE;
                // SAFETY: the reserved pointer is null, as it has to be.
                hresult_ok(unsafe { CoInitializeEx(std::ptr::null(), mode as u32) })?;
                let result = work();
                // SAFETY: COM was initialized on this thread, and what `work` got from it is gone.
                unsafe { CoUninitialize() };
                result
            })?
            .join()
            .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
    })
}

/// The error of a call that answers with an HRESULT.
fn hresult_ok(status: windows_sys::core::HRESULT) -> Result<()> {
    if status < 0 {
        // FormatMessageW, which gives the text of an error, takes an HRESULT too.
        Err(io::Error::from_raw_os_error(status))
    } else {
        Ok(())
    }
}

/// Opens a target with the verb `open`: no arguments, and no expansion of variables. Starts a
/// target that is a program.
pub(super) fn execute(target: &OsStr) -> Result<()> {
    let file = terminated(shell_name(target))?;
    let verb: Vec<u16> = "open\0".encode_utf16().collect();
    let mut info = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(size_of::<SHELLEXECUTEINFOW>()).map_err(io::Error::other)?,
        // NOASYNC because this thread ends soon and has no message loop
        fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        lpVerb: verb.as_ptr(),
        lpFile: file.as_ptr(),
        nShow: SW_SHOWNORMAL,
        ..Default::default()
    };
    // SAFETY: the structure has its own size, and its strings are NUL terminated and outlive the
    // call.
    if unsafe { ShellExecuteExW(&mut info) } == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

/// An item of the shell, as the list of IDs that leads to it.
pub(super) struct ShellItem(*mut ITEMIDLIST);

impl ShellItem {
    /// The item that a path names; fails when there is none. COM has to be ready on the thread.
    pub(super) fn named(path: &Path) -> Result<Self> {
        let name = terminated(shell_name(path.as_os_str()))?;
        let mut item = std::ptr::null_mut();
        // SAFETY: the name is NUL terminated, item is writable, and the binding context and the
        // attributes may be null.
        hresult_ok(unsafe {
            SHParseDisplayName(
                name.as_ptr(),
                std::ptr::null_mut(),
                &mut item,
                0,
                std::ptr::null_mut(),
            )
        })?;
        Ok(Self(item))
    }

    /// Opens the folder that holds the item, with the item selected.
    fn select(&self) -> Result<()> {
        // SAFETY: self owns the list. Without children, the list itself names what to select.
        hresult_ok(unsafe { SHOpenFolderAndSelectItems(self.0, 0, std::ptr::null(), 0) })
    }
}

impl Drop for ShellItem {
    fn drop(&mut self) {
        // SAFETY: SHParseDisplayName allocated the list, and self owns it.
        unsafe { ILFree(self.0) };
    }
}

/// What the shell is given for a target: a path with `\` for `/` and without the prefix `\\?\`,
/// which the shell does not take, and anything else, which is a URL, as it is.
pub(super) fn shell_name(target: &OsStr) -> Vec<u16> {
    let path = Path::new(target);
    let wide = target.encode_wide();
    if !path.is_absolute() {
        return wide.collect();
    }
    let wide: Vec<u16> = wide
        .map(|unit| {
            if unit == u16::from(b'/') {
                u16::from(b'\\')
            } else {
                unit
            }
        })
        .collect();
    let prefix = match path.components().next() {
        Some(Component::Prefix(prefix)) => Some(prefix.kind()),
        _ => None,
    };
    match prefix {
        Some(Prefix::VerbatimDisk(_)) => wide["\\\\?\\".len()..].to_vec(),
        Some(Prefix::VerbatimUNC(..)) => "\\\\"
            .encode_utf16()
            .chain(wide["\\\\?\\UNC\\".len()..].iter().copied())
            .collect(),
        _ => wide,
    }
}

/// Ends a string for Windows, and refuses one that would end before.
fn terminated(mut text: Vec<u16>) -> Result<Vec<u16>> {
    if text.contains(&0) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    text.push(0);
    Ok(text)
}

/// Refuses: Windows has nothing like an `.app`, and whether a plugin may start any `.exe` is not
/// decided (docs/adr/0341).
pub fn open_with_app_supported() -> Result<()> {
    // ADR 0189: not an error text
    Err(super::unsupported("プラグインから別のアプリで開く操作"))
}

/// A program that [`spawn_group`] started, and the job that holds it and what it starts
/// (docs/adr/0340). Dropping this ends those that still run.
#[derive(Debug)]
pub struct Group {
    pub child: Child,
    job: OwnedHandle,
}

/// Starts a program in a job of its own, so that what it starts can end with it.
pub fn spawn_group(command: &mut Command) -> Result<Group> {
    spawn_in_job(command, new_job()?)
}

/// Makes a job whose processes end when its handle is closed. A child does not inherit the handle.
fn new_job() -> Result<OwnedHandle> {
    // SAFETY: both pointers may be null, for the default security and for no name.
    let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if job.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the call above made the handle, and nothing else owns it.
    let job = unsafe { OwnedHandle::from_raw_handle(job) };
    let limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        BasicLimitInformation: JOBOBJECT_BASIC_LIMIT_INFORMATION {
            LimitFlags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            ..Default::default()
        },
        ..Default::default()
    };
    let size = u32::try_from(size_of_val(&limits)).map_err(io::Error::other)?;
    // SAFETY: the handle is a job, and the buffer is the structure of the class, of the given size.
    succeeded(unsafe {
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size,
        )
    })?;
    Ok(job)
}

/// Starts a program that runs only once it is in the job: what it starts is then in the job too.
pub(super) fn spawn_in_job(command: &mut Command, job: OwnedHandle) -> Result<Group> {
    let mut child = command.creation_flags(CREATE_SUSPENDED).spawn()?;
    if let Err(error) = enter_and_resume(&child, &job) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok(Group { child, job })
}

fn enter_and_resume(child: &Child, job: &OwnedHandle) -> Result<()> {
    // SAFETY: both handles are open for the call.
    succeeded(unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) })?;
    // SAFETY: the child owns the handle of its first thread.
    match unsafe { ResumeThread(child.main_thread_handle().as_raw_handle()) } {
        u32::MAX => Err(io::Error::last_os_error()),
        _ => Ok(()),
    }
}

fn succeeded(result: BOOL) -> Result<()> {
    if result == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

impl Group {
    /// Ends every process of the job.
    pub fn kill(&self) -> Result<()> {
        // SAFETY: the handle is a job that this owns.
        succeeded(unsafe { TerminateJobObject(self.job.as_raw_handle(), 1) })
    }
}

pub fn ask_socket(_socket: &Path, _request: &[u8], _timeout: Duration) -> Result<Vec<u8>> {
    refuse_assistant()
}

/// Unknown: only the assistant asks, to choose a model.
pub fn free_disk_bytes(_dir: &Path) -> Option<u64> {
    None
}

/// Fills the buffer with random bytes that nobody can guess.
pub fn random_bytes(buffer: &mut [u8]) -> Result<()> {
    let length = u32::try_from(buffer.len()).map_err(io::Error::other)?;
    // SAFETY: the buffer is writable for the given length, and the generator that the system
    // prefers takes no handle.
    let status = unsafe {
        BCryptGenRandom(
            std::ptr::null_mut(),
            buffer.as_mut_ptr(),
            length,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status < 0 {
        Err(io::Error::other(format!("NTSTATUS {status:#010x}")))
    } else {
        Ok(())
    }
}

/// Does nothing: a directory already has the ACL that its parent gives.
pub fn share_dir(_dir: &File) -> Result<()> {
    Ok(())
}

/// Does nothing: a directory has no permission bits, and its read-only attribute protects nothing.
pub fn set_dir_permissions(_dir: &File, _permissions: Permissions) -> Result<()> {
    Ok(())
}

/// The path in UTF-8, with its separators as they are. A path with an unpaired surrogate fails.
pub fn path_bytes(path: &Path) -> Result<Vec<u8>> {
    path.to_str()
        .map(|text| text.as_bytes().to_vec())
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!(
                    "error[A03170]: パスを UTF-8 にできません：{}",
                    path.display()
                ),
            )
        })
}

/// The path that the UTF-8 bytes name.
pub fn path_from_bytes(bytes: &[u8]) -> Result<PathBuf> {
    std::str::from_utf8(bytes)
        .map(PathBuf::from)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

/// Holds the lock of a directory until it is dropped.
#[derive(Debug)]
pub struct DirLock(File);

/// Waits for the lock of a directory: that of a file in `cache` with the name of the directory's
/// ID, because LockFileEx is only documented for files. Every holder has to give the same `cache`.
/// The file stays, since a removal could leave two holders with a file each.
pub fn lock_dir(dir: &File, cache: &Path) -> Result<DirLock> {
    let FileId { volume, index } = file_id(dir)?;
    let locks = cache.join("locks");
    std::fs::create_dir_all(&locks)?;
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        // not FILE_SHARE_DELETE: nobody removes the file of a lock that is held or waited for
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .open(locks.join(format!("{volume:016x}-{index:032x}")))?;
    file.lock()?;
    Ok(DirLock(file))
}

impl Drop for DirLock {
    fn drop(&mut self) {
        // Explicit, because Windows may take its time to unlock a file that is only closed.
        let _ = self.0.unlock();
    }
}
