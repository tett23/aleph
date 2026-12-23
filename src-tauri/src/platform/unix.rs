//! The Unix side of the platform module.
use super::{FileId, NotOpened, Stamp};
use std::ffi::{CString, OsStr, OsString};
use std::fs::{DirBuilder, File, Metadata, OpenOptions, Permissions};
use std::io::{self, Read, Result, Write};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::Duration;

pub fn file_id(file: &File) -> Result<FileId> {
    file.metadata().map(|metadata| id(&metadata))
}

/// The ID of what a path names, without following a link at its last name. Needs no permission to
/// read it.
pub fn file_id_at(path: &Path) -> Result<FileId> {
    std::fs::symlink_metadata(path).map(|metadata| id(&metadata))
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

/// The stamp of a file that this handle wrote. Closes the handle, which Windows needs.
pub fn stamp_written(file: File) -> Result<Stamp> {
    stamp(&file)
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

/// Moves an item, and fails when something already has the new name.
pub fn rename_new(from: &Path, to: &Path) -> Result<()> {
    #[cfg(target_os = "macos")]
    let flag = libc::RENAME_EXCL;
    #[cfg(not(target_os = "macos"))]
    let flag = libc::RENAME_NOREPLACE;
    rename_flagged(from, to, flag)
}

/// Exchanges two items in one step. Leaves both as they were when it fails.
pub fn exchange(a: &Path, b: &Path) -> Result<()> {
    #[cfg(target_os = "macos")]
    let flag = libc::RENAME_SWAP;
    #[cfg(not(target_os = "macos"))]
    let flag = libc::RENAME_EXCHANGE;
    rename_flagged(a, b, flag)
}

/// Where a stopped [`exchange`] may have left what `path` named: nowhere, since it is one step here.
pub fn set_aside(_path: &Path) -> Option<PathBuf> {
    None
}

/// Writes the names in a directory to the disk.
pub fn sync_dir(dir: &Path) -> Result<()> {
    File::open(dir)?.sync_all()
}

/// Whether a folder cannot move while it, or one below it, is the working directory of a process.
pub const WORKING_DIRECTORY_STAYS: bool = false;

fn rename_flagged(from: &Path, to: &Path, flags: libc::c_uint) -> Result<()> {
    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    // SAFETY: both C strings live until the operation returns.
    #[cfg(target_os = "macos")]
    let status = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), flags) };
    // SAFETY: as above.
    #[cfg(not(target_os = "macos"))]
    let status = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            from.as_ptr(),
            libc::AT_FDCWD,
            to.as_ptr(),
            flags,
        )
    };
    if status == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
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

/// Leaves an existing directory to its owner alone (0700).
pub fn keep_to_owner(dir: &Path) -> Result<()> {
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
}

/// Whether this system can run the assistant. Fails only on Windows.
pub fn assistant_supported() -> Result<()> {
    Ok(())
}

/// Opens a checked URL, PDF or folder with the program the system has for it. The caller checks
/// it, because Windows would start a program that it is given.
pub fn open_item(target: &OsStr) -> std::result::Result<(), NotOpened> {
    run_open(&mut open_command(target))
}

/// Shows an item, selected, in the file manager.
pub fn reveal_item(path: &Path) -> std::result::Result<(), NotOpened> {
    run_open(&mut reveal_command(path))
}

pub(super) fn open_command(target: &OsStr) -> Command {
    let mut command = Command::new("/usr/bin/open");
    command.arg(target);
    command
}

pub(super) fn reveal_command(path: &Path) -> Command {
    let mut command = Command::new("/usr/bin/open");
    command.arg("-R").arg(path);
    command
}

/// Runs `open` to its end, which does not wait for the app that it starts.
pub(super) fn run_open(command: &mut Command) -> std::result::Result<(), NotOpened> {
    let output = command.output().map_err(NotOpened::NotStarted)?;
    if output.status.success() {
        Ok(())
    } else {
        let printed = String::from_utf8_lossy(&output.stderr);
        Err(NotOpened::Refused(printed.trim().to_owned()))
    }
}

/// Whether a plugin can open a file with an app that the writer chose. Fails only on Windows.
pub fn open_with_app_supported() -> Result<()> {
    Ok(())
}

/// A program that [`spawn_group`] started, and the process group that it leads (docs/adr/0340).
/// What the program leaves behind goes on when this is dropped.
#[derive(Debug)]
pub struct Group {
    pub child: Child,
}

/// Starts a program as the leader of a process group of its own, so that what it starts can end
/// with it.
pub fn spawn_group(command: &mut Command) -> Result<Group> {
    command
        .process_group(0)
        .spawn()
        .map(|child| Group { child })
}

impl Group {
    /// Sends `SIGKILL` to the whole group.
    pub fn kill(&self) -> Result<()> {
        // SAFETY: kill(2) takes no pointer; the group is the one that the child leads.
        match unsafe { libc::kill(-(self.child.id() as i32), libc::SIGKILL) } {
            0 => Ok(()),
            _ => Err(io::Error::last_os_error()),
        }
    }
}

/// Sends a request to the UNIX socket at `socket` and reads the answer to its end. `timeout`
/// bounds each read and each write.
pub fn ask_socket(socket: &Path, request: &[u8], timeout: Duration) -> Result<Vec<u8>> {
    let mut stream = UnixStream::connect(socket)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    stream.write_all(request)?;
    let mut answer = Vec::new();
    stream.read_to_end(&mut answer)?;
    Ok(answer)
}

/// The bytes free for `dir`, or for its nearest ancestor that exists (`statvfs`).
pub fn free_disk_bytes(dir: &Path) -> Option<u64> {
    let target = dir.ancestors().find(|path| path.exists())?;
    let name = CString::new(target.as_os_str().as_bytes()).ok()?;
    // SAFETY: statvfs holds only integers, so all zeros are a value of it.
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: the name is NUL terminated, and stat is a writable statvfs.
    if unsafe { libc::statvfs(name.as_ptr(), &mut stat) } != 0 {
        return None;
    }
    let unit = if stat.f_frsize > 0 {
        stat.f_frsize as u64
    } else {
        stat.f_bsize as u64
    };
    (stat.f_bavail as u64).checked_mul(unit)
}

/// Fills the buffer with random bytes that nobody can guess.
pub fn random_bytes(buffer: &mut [u8]) -> Result<()> {
    File::open("/dev/urandom")?.read_exact(buffer)
}

/// Lets everyone list and enter a directory that was private (0755).
pub fn share_dir(dir: &File) -> Result<()> {
    dir.set_permissions(std::fs::Permissions::from_mode(0o755))
}

/// Gives a directory the permissions of another. Windows leaves it the ACL of its parent.
pub fn set_dir_permissions(dir: &File, permissions: Permissions) -> Result<()> {
    dir.set_permissions(permissions)
}

/// The bytes of a path as the system keeps them. Fails only on Windows.
pub fn path_bytes(path: &Path) -> Result<Vec<u8>> {
    Ok(path.as_os_str().as_bytes().to_vec())
}

/// The path that the bytes name. Fails only on Windows.
pub fn path_from_bytes(bytes: &[u8]) -> Result<PathBuf> {
    Ok(OsString::from_vec(bytes.to_vec()).into())
}

/// Holds the lock of a directory until it is dropped.
#[derive(Debug)]
pub struct DirLock(File);

/// Waits for the lock of a directory. `cache` is where Windows keeps its lock files.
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
