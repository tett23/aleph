//! Operations on a name in a directory that is held open, which stay in that directory even if
//! another process replaces its path.
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

#[cfg(unix)]
pub use unix::*;
#[cfg(windows)]
pub use windows::*;
