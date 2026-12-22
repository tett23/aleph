//! What the tests of the other modules need from the system. A test that uses what Windows does
//! not have here is behind `#[cfg(unix)]` (docs/adr/0336).
use std::path::{Path, PathBuf};
use std::time::SystemTime;

#[cfg(unix)]
pub use std::os::unix::net::{UnixListener, UnixStream};

/// Makes `link` a symbolic link to `target`, and fails the test when it cannot.
#[cfg(unix)]
pub fn symlink(target: impl AsRef<Path>, link: impl AsRef<Path>) {
    std::os::unix::fs::symlink(target, link).unwrap();
}

/// Makes `link` a symbolic link to `target`, and fails the test when it cannot. Windows has one
/// kind of link for a folder and one for a file; a target that is not there is taken for a file.
/// Without the developer mode, Windows gives the right to make a link to an administrator alone.
#[cfg(windows)]
pub fn symlink(target: impl AsRef<Path>, link: impl AsRef<Path>) {
    let link = link.as_ref();
    // a relative target with a / leads nowhere
    let target = PathBuf::from(target.as_ref().to_str().unwrap().replace('/', "\\"));
    let from_link = link.parent().unwrap().join(&target);
    let made = if from_link.is_dir() {
        std::os::windows::fs::symlink_dir(&target, link)
    } else {
        std::os::windows::fs::symlink_file(&target, link)
    };
    made.unwrap_or_else(|error| {
        panic!(
            "cannot make the link {} (is the developer mode on?): {error}",
            link.display()
        )
    });
}

/// Removes a symbolic link and leaves its target.
pub fn remove_link(link: &Path) {
    assert!(link.is_symlink(), "{} is not a link", link.display());
    // Windows removes a link to a folder as a folder
    if cfg!(windows) && link.is_dir() {
        std::fs::remove_dir(link).unwrap();
    } else {
        std::fs::remove_file(link).unwrap();
    }
}

/// Makes a FIFO.
#[cfg(unix)]
pub fn make_fifo(path: &Path) {
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    // SAFETY: the name is NUL terminated and lives until the call returns.
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
}

/// Gives a file or a directory the permission bits.
#[cfg(unix)]
pub fn set_mode(path: impl AsRef<Path>, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
}

/// Writes a shell script that stands in for a program, and gives the path to run. The script gets
/// the arguments, the standard input and the environment, and its status is the program's.
#[cfg(unix)]
pub fn fake_tool(dir: &Path, name: &str, script: &str) -> PathBuf {
    let path = fake_tool_path(dir, name);
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(&path, format!("#!/bin/sh\n{script}")).unwrap();
    set_mode(&path, 0o755);
    path
}

/// Reads the arguments out of the text that a batch file has as `%*`, the way Rust writes them for
/// one: an argument with anything but plain letters is in quotes, a quote in it is doubled, and so
/// are the backslashes before a quote. The shell of Git for Windows would read the same text with
/// rules of its own, taking `*`, `@` and `'` as special.
#[cfg(any(windows, test))]
pub(super) const READ_ARGUMENTS: &str = r#"q='"'
rest=$ALEPH_FAKE_TOOL_ARGS
unset ALEPH_FAKE_TOOL_ARGS
set --
while :; do
  rest=${rest#"${rest%%[! ]*}"}
  [ -n "$rest" ] || break
  case $rest in
  "$q"*)
    rest=${rest#?}
    word=
    while :; do
      part=${rest%%"$q"*}
      rest=${rest#"$part"}
      rest=${rest#?}
      slashes=${part##*[!\\]}
      word=$word${part%"$slashes"}
      while [ -n "$slashes" ]; do
        word=$word\\
        slashes=${slashes#??}
      done
      case $rest in
      "$q"*) word=$word$q rest=${rest#?} ;;
      *) break ;;
      esac
    done
    ;;
  *)
    word=${rest%% *}
    rest=${rest#"$word"}
    ;;
  esac
  set -- "$@" "$word"
done
unset q rest word part slashes
"#;

/// Writes a shell script that stands in for a program, and gives the path to run. The script gets
/// the arguments, the standard input and the environment, and its status is the program's. An
/// argument with a line break does not reach it: Rust refuses one for a batch file.
#[cfg(windows)]
pub fn fake_tool(dir: &Path, name: &str, script: &str) -> PathBuf {
    use std::hash::{DefaultHasher, Hash, Hasher};
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(
        dir.join(name),
        format!("#!/bin/sh\nPATH=/usr/bin:$PATH\n{READ_ARGUMENTS}{script}"),
    )
    .unwrap();
    // another script makes another program, for a caller that compares the bytes of the program
    let mut hash = DefaultHasher::new();
    script.hash(&mut hash);
    let path = fake_tool_path(dir, name);
    let lines = [
        "@echo off".to_string(),
        format!("rem {:016x}", hash.finish()),
        "set ALEPH_FAKE_TOOL_ARGS=%*".to_string(),
        "set \"ALEPH_FAKE_TOOL=%~dpn0\"".to_string(),
        format!("\"{}\" \"%ALEPH_FAKE_TOOL:\\=/%\"", shell().display()),
        "exit %ERRORLEVEL%".to_string(),
    ];
    std::fs::write(&path, lines.map(|line| line + "\r\n").concat()).unwrap();
    path
}

/// The path that [`fake_tool`] gives.
pub fn fake_tool_path(dir: &Path, name: &str) -> PathBuf {
    let extension = if cfg!(windows) { ".cmd" } else { "" };
    dir.join(format!("{name}{extension}"))
}

/// `path` as one word of a script, in the form that the shell of Git for Windows takes too.
pub fn quoted(path: &Path) -> String {
    let text = path.to_str().unwrap();
    let text = if cfg!(windows) {
        text.trim_start_matches(r"\\?\").replace('\\', "/")
    } else {
        text.to_owned()
    };
    format!("'{}'", text.replace('\'', r"'\''"))
}

/// A function of the shell, `json WORD`, that writes a word as the content of a string of JSON, for
/// a script that answers with a path it was given.
pub const JSON_WORD: &str = r#"json() { printf '%s' "$1" | sed 's/\\/\\\\/g'; }
"#;

/// The shell that runs the scripts of the tests.
#[cfg(unix)]
pub fn shell() -> PathBuf {
    "/bin/sh".into()
}
#[cfg(windows)]
pub fn shell() -> PathBuf {
    git_for_windows().join("sh.exe")
}

/// A program that gives back its standard input.
#[cfg(unix)]
pub fn cat() -> PathBuf {
    "/bin/cat".into()
}
#[cfg(windows)]
pub fn cat() -> PathBuf {
    git_for_windows().join("cat.exe")
}

/// The Unix programs of Git for Windows. The tests need them, and fail without them.
#[cfg(windows)]
fn git_for_windows() -> PathBuf {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let on_path = std::env::split_paths(&path)
        .filter(|dir| dir.join("git.exe").is_file())
        .flat_map(|dir| dir.ancestors().map(Path::to_owned).collect::<Vec<_>>());
    let installed = std::env::var_os("ProgramFiles").map(|dir| Path::new(&dir).join("Git"));
    on_path
        .chain(installed)
        .map(|dir| dir.join(r"usr\bin"))
        .find(|dir| dir.join("sh.exe").is_file())
        .expect("the tests need the sh.exe of Git for Windows")
}

/// Whether a process is in the table, a zombie included.
#[cfg(unix)]
pub fn process_exists(pid: i32) -> bool {
    // SAFETY: signal 0 only asks whether the process exists.
    unsafe { libc::kill(pid, 0) == 0 }
}

/// Gives a file or a directory the time of its last change.
pub fn set_modified(path: &Path, time: SystemTime) {
    let mut options = std::fs::OpenOptions::new();
    #[cfg(unix)]
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_BACKUP_SEMANTICS, FILE_WRITE_ATTRIBUTES,
        };
        options
            .access_mode(FILE_WRITE_ATTRIBUTES)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS);
    }
    options.open(path).unwrap().set_modified(time).unwrap();
}
