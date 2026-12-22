//! What the tests of the other modules need from the system. Only Unix has it until the second
//! stage of ADR 0336, so a test that uses it is behind `#[cfg(unix)]`.
use std::path::{Path, PathBuf};

pub use std::os::unix::net::{UnixListener, UnixStream};

/// Makes `link` a symbolic link to `target`, and fails the test when it cannot.
pub fn symlink(target: impl AsRef<Path>, link: impl AsRef<Path>) {
    std::os::unix::fs::symlink(target, link).unwrap();
}

/// Makes a FIFO.
pub fn make_fifo(path: &Path) {
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    // SAFETY: the name is NUL terminated and lives until the call returns.
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
}

/// Gives a file or a directory the permission bits.
pub fn set_mode(path: impl AsRef<Path>, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
}

/// Writes a shell script that stands in for a program, and gives its path.
pub fn fake_tool(dir: &Path, name: &str, script: &str) -> PathBuf {
    let path = dir.join(name);
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(&path, format!("#!/bin/sh\n{script}")).unwrap();
    set_mode(&path, 0o755);
    path
}

/// Whether a process is in the table, a zombie included.
pub fn process_exists(pid: i32) -> bool {
    // SAFETY: signal 0 only asks whether the process exists.
    unsafe { libc::kill(pid, 0) == 0 }
}
