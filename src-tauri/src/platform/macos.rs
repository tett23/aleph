//! What only macOS has: the memory it reports, and the processes of WebKit (docs/adr/0226).
use std::ffi::CString;
use std::io::{self, Result};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

/// The physical memory in bytes (`sysctlbyname("hw.memsize")`).
pub fn system_ram_bytes() -> Option<u64> {
    let mut value: u64 = 0;
    let mut size = size_of::<u64>();
    // SAFETY: the name is NUL terminated, and value is writable for the size given.
    let read = unsafe {
        libc::sysctlbyname(
            c"hw.memsize".as_ptr(),
            (&raw mut value).cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    (read == 0 && size == size_of::<u64>() && value > 0).then_some(value)
}

/// Whether the stamp of a file in `dir` is another one after every change: on APFS, whose time of
/// the last change of the metadata nothing sets back (`statfs`).
pub fn stamps_tell_changes(dir: &Path) -> bool {
    let Ok(name) = CString::new(dir.as_os_str().as_bytes()) else {
        return false;
    };
    // SAFETY: statfs holds only integers and arrays of them, so all zeros are a value of it.
    let mut stat: libc::statfs = unsafe { std::mem::zeroed() };
    // SAFETY: the name is NUL terminated, and stat is a writable statfs.
    if unsafe { libc::statfs(name.as_ptr(), &mut stat) } != 0 {
        return false;
    }
    let kind: Vec<u8> = stat.f_fstypename.iter().map(|c| *c as u8).collect();
    kind.starts_with(b"apfs\0")
}

/// The path of the executable of the process `pid` (`proc_pidpath`).
pub fn executable_path(pid: i32) -> Option<String> {
    let mut buffer = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: the buffer is writable for the size given
    let written = unsafe {
        libc::proc_pidpath(
            pid,
            buffer.as_mut_ptr().cast(),
            libc::PROC_PIDPATHINFO_MAXSIZE as u32,
        )
    };
    (pid > 0 && written > 0)
        .then(|| String::from_utf8_lossy(&buffer[..written as usize]).into_owned())
}

/// Sends `SIGKILL` to one process. The caller has checked which process `pid` is.
pub fn kill_process(pid: i32) -> Result<()> {
    if pid <= 0 {
        // kill(2) reads these as a group or as every process
        return Err(io::ErrorKind::InvalidInput.into());
    }
    // SAFETY: kill(2) takes no pointer, and a positive PID names one process.
    match unsafe { libc::kill(pid, libc::SIGKILL) } {
        0 => Ok(()),
        _ => Err(io::Error::last_os_error()),
    }
}
