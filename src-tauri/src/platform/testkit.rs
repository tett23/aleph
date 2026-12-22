//! What the tests of the other modules need from the system. Only Unix has it until the second
//! stage of ADR 0336, so a test that uses it is behind `#[cfg(unix)]`.
use std::path::Path;

/// Makes `link` a symbolic link to `target`, and fails the test when it cannot.
pub fn symlink(target: impl AsRef<Path>, link: impl AsRef<Path>) {
    std::os::unix::fs::symlink(target, link).unwrap();
}

/// Gives a file or a directory the permission bits.
pub fn set_mode(path: impl AsRef<Path>, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
}
