//! The tests of the platform module use only std, so that scripts/check-windows-platform.sh can
//! check them for Windows too.
use super::*;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// A new directory that is removed with its content at the end of a test.
pub(super) struct Scratch(pub PathBuf);

impl Scratch {
    pub fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "aleph-platform-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn file(&self, name: &str, text: &str) -> PathBuf {
        let path = self.0.join(name);
        fs::write(&path, text).unwrap();
        path
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// A link to a directory, of the kind that needs no privilege.
#[cfg(unix)]
fn link_directory(target: &Path, link: &Path) {
    std::os::unix::fs::symlink(target, link).unwrap();
}
#[cfg(windows)]
fn link_directory(target: &Path, link: &Path) {
    let made = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .args([link, target])
        .output()
        .unwrap();
    assert!(made.status.success(), "{made:?}");
}

fn id_of(path: &Path) -> FileId {
    file_id(&File::open(path).unwrap()).unwrap()
}

#[test]
fn adr0336_i3_a_file_opened_twice_has_one_id() {
    let scratch = Scratch::new();
    let path = scratch.file("a.txt", "a");
    let id = id_of(&path);
    assert_eq!(id, id_of(&path));
    assert_ne!(id, id_of(&scratch.file("b.txt", "a")));
    fs::write(&path, "changed").unwrap();
    assert_eq!(id, id_of(&path), "writing keeps the ID");
    fs::rename(&path, scratch.0.join("c.txt")).unwrap();
    assert_eq!(id, id_of(&scratch.0.join("c.txt")), "renaming keeps the ID");
}

#[test]
fn adr0336_i3_another_file_under_the_same_name_has_another_id() {
    let scratch = Scratch::new();
    let path = scratch.file("a.txt", "a");
    // held open, so that the system cannot give its number to the next file
    let first = File::open(&path).unwrap();
    fs::remove_file(&path).unwrap();
    let second = File::open(scratch.file("a.txt", "a")).unwrap();
    assert_ne!(file_id(&first).unwrap(), file_id(&second).unwrap());
    fs::rename(scratch.file("b.txt", "a"), &path).unwrap();
    assert_ne!(file_id(&second).unwrap(), id_of(&path));
}

#[test]
fn adr0336_i3_a_directory_has_an_id() {
    let scratch = Scratch::new();
    let (a, b) = (scratch.0.join("a"), scratch.0.join("b"));
    fs::create_dir(&a).unwrap();
    fs::create_dir(&b).unwrap();
    let id = |path: &Path| file_id(&open_nofollow(path).unwrap()).unwrap();
    assert_eq!(id(&a), id(&a));
    assert_ne!(id(&a), id(&b));
}

#[test]
fn adr0336_i3_a_path_gives_the_id_of_its_file_without_following_a_link() {
    let scratch = Scratch::new();
    let path = scratch.file("a.txt", "a");
    assert_eq!(file_id_at(&path).unwrap(), id_of(&path));
    let (directory, link) = (scratch.0.join("d"), scratch.0.join("link"));
    fs::create_dir(&directory).unwrap();
    link_directory(&directory, &link);
    let id = file_id_at(&directory).unwrap();
    assert_eq!(id, file_id(&open_nofollow(&directory).unwrap()).unwrap());
    assert_ne!(file_id_at(&link).unwrap(), id);
    fs::remove_dir(&directory).unwrap();
    assert!(file_id_at(&link).is_ok(), "the target is gone");
    let missing = file_id_at(&directory).unwrap_err();
    assert_eq!(missing.kind(), io::ErrorKind::NotFound);
}

// unix-only: Windows has no permission bits
#[cfg(unix)]
#[test]
fn adr0336_i3_a_file_without_permission_to_read_still_has_an_id() {
    let scratch = Scratch::new();
    let path = scratch.file("a.txt", "a");
    let id = id_of(&path);
    testkit::set_mode(&path, 0o000);
    assert_eq!(file_id_at(&path).unwrap(), id);
}

// windows-pending: ADR 0336 the atomic renames refuse
#[cfg(unix)]
#[test]
fn a_new_name_replaces_nothing_and_an_exchange_loses_nothing() {
    check_atomic_renames().unwrap();
    let scratch = Scratch::new();
    let (a, b) = (scratch.file("a", "first"), scratch.file("b", "second"));
    let read = |path: &Path| fs::read_to_string(path).unwrap();
    assert_eq!(
        rename_new(&a, &b).unwrap_err().kind(),
        io::ErrorKind::AlreadyExists
    );
    assert_eq!((read(&a), read(&b)), ("first".into(), "second".into()));
    exchange(&a, &b).unwrap();
    assert_eq!((read(&a), read(&b)), ("second".into(), "first".into()));
    let c = scratch.0.join("c");
    assert_eq!(
        exchange(&a, &c).unwrap_err().kind(),
        io::ErrorKind::NotFound
    );
    rename_new(&a, &c).unwrap();
    assert_eq!((a.exists(), read(&c)), (false, "second".into()));
}

// windows-pending: ADR 0336 a group of processes is refused
#[cfg(unix)]
#[test]
fn killing_a_group_ends_what_its_leader_started() {
    use std::io::Read;
    use std::process::{Command, Stdio};
    let mut command = Command::new("/bin/sh");
    command
        .args(["-c", "sleep 600 & echo started; wait"])
        .stdout(Stdio::piped());
    let mut child = spawn_group(&mut command).unwrap();
    let mut out = child.stdout.take().unwrap();
    let mut started = [0; 8];
    out.read_exact(&mut started).unwrap();
    kill_group(&child).unwrap();
    child.wait().unwrap();
    // the pipe closes only when the sleep that inherited it has ended too
    assert_eq!(out.read_to_end(&mut Vec::new()).unwrap(), 0);
}

// ADR 0336
#[test]
fn a_stamp_changes_with_the_content_the_time_and_the_attributes() {
    let scratch = Scratch::new();
    let path = scratch.file("a.txt", "abc");
    let read = || stamp(&File::open(&path).unwrap()).unwrap();
    let first = read();
    assert_eq!(first, read());
    assert_eq!((first.id, first.len), (id_of(&path), 3));

    fs::write(&path, "abcd").unwrap();
    assert_eq!((read().id, read().len), (first.id, 4));

    let file = File::options().write(true).open(&path).unwrap();
    file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000_000))
        .unwrap();
    let old = read();
    assert!(old.modified < first.modified);
    assert!(old.changed >= first.changed);

    let writable = fs::metadata(&path).unwrap().permissions();
    let mut read_only = writable.clone();
    read_only.set_readonly(true);
    fs::set_permissions(&path, read_only).unwrap();
    let locked = read();
    // Windows does not remove a read-only file
    fs::set_permissions(&path, writable).unwrap();
    assert_ne!(locked.attributes, old.attributes);
    assert_eq!(locked.modified, old.modified);
}

// ADR 0336
#[test]
fn open_nofollow_opens_files_and_directories_and_refuses_links() {
    use std::io::Read;
    let scratch = Scratch::new();
    let mut text = String::new();
    open_nofollow(&scratch.file("a.txt", "text"))
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    assert_eq!(text, "text");

    let directory = scratch.0.join("d");
    fs::create_dir(&directory).unwrap();
    assert!(open_nofollow(&directory)
        .unwrap()
        .metadata()
        .unwrap()
        .is_dir());

    let link = scratch.0.join("link");
    link_directory(&directory, &link);
    assert!(link.is_dir(), "the link leads to the directory");
    assert!(open_nofollow(&link).is_err());

    let missing = open_nofollow(&scratch.0.join("missing")).unwrap_err();
    assert_eq!(missing.kind(), io::ErrorKind::NotFound);
}

// unix-only: a FIFO is not an entry of a folder on Windows
#[cfg(unix)]
#[test]
fn open_nofollow_does_not_wait_for_a_fifo_and_refuses_a_link_to_a_file() {
    let scratch = Scratch::new();
    let fifo = scratch.0.join("fifo");
    testkit::make_fifo(&fifo);
    assert!(!open_nofollow(&fifo).unwrap().metadata().unwrap().is_file());

    let link = scratch.0.join("link.txt");
    std::os::unix::fs::symlink(scratch.file("a.txt", "a"), &link).unwrap();
    assert_eq!(
        open_nofollow(&link).unwrap_err().raw_os_error(),
        Some(libc::ELOOP)
    );
}

// ADR 0336
#[test]
fn only_a_regular_file_that_can_run_is_executable() {
    let scratch = Scratch::new();
    assert!(is_executable(&std::env::current_exe().unwrap()));
    assert!(!is_executable(&scratch.file("a.txt", "a")));
    assert!(!is_executable(&scratch.0.join("missing.exe")));
    let directory = scratch.0.join("directory.exe");
    fs::create_dir(&directory).unwrap();
    assert!(!is_executable(&directory));
}

// unix-only: Windows has no execute bits
#[cfg(unix)]
#[test]
fn any_execute_bit_makes_a_file_executable() {
    use std::os::unix::fs::PermissionsExt;
    let scratch = Scratch::new();
    let path = scratch.file("tool", "a");
    for (mode, expected) in [
        (0o644, false),
        (0o744, true),
        (0o654, true),
        (0o645, true),
        (0o755, true),
    ] {
        fs::set_permissions(&path, fs::Permissions::from_mode(mode)).unwrap();
        assert_eq!(is_executable(&path), expected, "{mode:o}");
    }
}

// Windows reads the extension: ADR 0336
#[cfg(windows)]
#[test]
fn the_extension_exe_makes_a_file_executable() {
    let scratch = Scratch::new();
    assert!(is_executable(&scratch.file("a.exe", "a")));
    assert!(is_executable(&scratch.file("b.EXE", "a")));
    assert!(!is_executable(&scratch.file("c.cmd", "a")));
    assert!(!is_executable(&scratch.file("exe", "a")));
}

// ADR 0336
#[test]
fn permission_bits_leave_out_the_kind_of_the_entry() {
    let scratch = Scratch::new();
    let path = scratch.file("a", "a");
    #[cfg(unix)]
    testkit::set_mode(&path, 0o750);
    let expected = if cfg!(unix) { 0o750 } else { 0o777 };
    assert_eq!(permission_bits(&fs::metadata(&path).unwrap()), expected);
}

// ADR 0336
#[test]
fn private_files_and_directories_are_new() {
    use std::io::Write;
    let scratch = Scratch::new();
    let (file, directory) = (scratch.0.join("a"), scratch.0.join("d"));
    create_private_file(&file).unwrap().write_all(b"a").unwrap();
    assert_eq!(
        create_private_file(&file).unwrap_err().kind(),
        io::ErrorKind::AlreadyExists
    );
    assert_eq!(fs::read(&file).unwrap(), b"a", "the file is as it was");
    create_private_dir(&directory).unwrap();
    assert_eq!(
        create_private_dir(&directory).unwrap_err().kind(),
        io::ErrorKind::AlreadyExists
    );
    assert_eq!(
        create_private_dir(&scratch.0.join("missing/d"))
            .unwrap_err()
            .kind(),
        io::ErrorKind::NotFound
    );
}

// unix-only: Windows takes the ACL of the parent instead of a mode
#[cfg(unix)]
#[test]
fn private_files_and_directories_are_for_their_owner_alone() {
    use std::os::unix::fs::PermissionsExt;
    let scratch = Scratch::new();
    let (file, directory) = (scratch.0.join("a"), scratch.0.join("d"));
    create_private_file(&file).unwrap();
    create_private_dir(&directory).unwrap();
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!((mode(&file), mode(&directory)), (0o600, 0o700));
}

// ADR 0336
#[test]
fn a_path_survives_its_bytes() {
    for text in ["", "a/b.gm", "原稿/一章 「序」.gm", "a/"] {
        let bytes = path_bytes(Path::new(text)).unwrap();
        assert_eq!(bytes, text.as_bytes());
        assert_eq!(
            path_from_bytes(&bytes).unwrap().as_os_str(),
            Path::new(text).as_os_str()
        );
    }
}

// unix-only: a name on Windows is not a string of bytes
#[cfg(unix)]
#[test]
fn a_path_that_is_not_utf8_survives_its_bytes() {
    let bytes = b"a/\xff\xfe.gm";
    assert_eq!(path_bytes(&path_from_bytes(bytes).unwrap()).unwrap(), bytes);
}

// Windows gives paths as UTF-8: ADR 0336
#[cfg(windows)]
#[test]
fn a_path_that_is_not_utf8_is_an_error() {
    use std::os::windows::ffi::OsStringExt;
    let unpaired = PathBuf::from(std::ffi::OsString::from_wide(&[0x61, 0xd800]));
    assert_eq!(
        path_bytes(&unpaired).unwrap_err().kind(),
        io::ErrorKind::InvalidData
    );
    assert_eq!(
        path_from_bytes(b"\xff").unwrap_err().kind(),
        io::ErrorKind::InvalidData
    );
}

// ADR 0336
#[test]
fn a_refusal_names_the_feature() {
    let error = unsupported("アシスタント");
    assert_eq!(error.kind(), io::ErrorKind::Unsupported);
    assert_eq!(
        error.to_string(),
        "Windows の Aleph では、まだアシスタントを使えません。macOS の Aleph で行ってください"
    );
}

#[cfg(windows)]
#[test]
fn adr0336_i2_every_operation_of_relative_and_the_lock_refuse() {
    use std::ffi::OsStr;
    let scratch = Scratch::new();
    scratch.file("a", "a");
    let dir = open_nofollow(&scratch.0).unwrap();
    let (a, b) = (OsStr::new("a"), OsStr::new("b"));
    let results = [
        ("directory", relative::directory(&scratch.0).map(drop)),
        ("open_dir", relative::open_dir(&dir, a).map(drop)),
        ("open_entry", relative::open_entry(&dir, a).map(drop)),
        ("entry_kind", relative::entry_kind(&dir, a).map(drop)),
        ("read_link", relative::read_link(&dir, a).map(drop)),
        ("names", relative::names(&dir, |_| true)),
        ("parent", relative::parent(&dir, Path::new("a")).map(drop)),
        ("writable", relative::writable(&dir)),
        ("new_dir", relative::new_dir(&dir, b, 0o755)),
        ("new_file", relative::new_file(&dir, b, 0o644).map(drop)),
        ("rename_new", relative::rename_new(&dir, a, b)),
        ("exchange", relative::exchange(&dir, a, b)),
        ("rename_replace", relative::rename_replace(&dir, a, b)),
        ("remove", relative::remove(&dir, a, false)),
        ("lock_dir", lock_dir(&dir, &scratch.0).map(drop)),
    ];
    for (name, result) in results {
        assert_eq!(
            result.unwrap_err().kind(),
            io::ErrorKind::Unsupported,
            "{name}"
        );
    }
    assert_eq!(fs::read(scratch.0.join("a")).unwrap(), b"a");
    assert!(!scratch.0.join("b").exists());
}

#[cfg(windows)]
#[test]
fn adr0336_i2_every_operation_of_the_assistant_refuses() {
    use std::process::Command;
    use std::time::Duration;
    let scratch = Scratch::new();
    let program = std::env::current_exe().unwrap();
    let mut child = Command::new(&program).arg("--list").spawn().unwrap();
    let results = [
        ("assistant_supported", assistant_supported()),
        ("keep_to_owner", keep_to_owner(&scratch.0)),
        (
            "spawn_group",
            spawn_group(Command::new(&program).arg("--list")).map(drop),
        ),
        ("kill_group", kill_group(&child)),
        (
            "ask_socket",
            ask_socket(&scratch.0.join("s.sock"), b"", Duration::from_secs(1)).map(drop),
        ),
    ];
    child.wait().unwrap();
    for (name, result) in results {
        assert_eq!(
            result.unwrap_err().kind(),
            io::ErrorKind::Unsupported,
            "{name}"
        );
    }
}

// ADR 0336: the identifiers of the plugins' channels are made of these
#[test]
fn random_bytes_differ_from_call_to_call() {
    let take = || {
        let mut bytes = [0u8; 16];
        random_bytes(&mut bytes).unwrap();
        bytes
    };
    let first = take();
    assert_ne!(first, [0u8; 16]);
    assert_ne!(first, take());
}

// unix-only: the bits of a mode
#[cfg(unix)]
#[test]
fn a_directory_kept_to_its_owner_has_no_bits_for_others() {
    use std::os::unix::fs::PermissionsExt;
    let scratch = Scratch::new();
    fs::set_permissions(&scratch.0, fs::Permissions::from_mode(0o755)).unwrap();
    keep_to_owner(&scratch.0).unwrap();
    let mode = fs::metadata(&scratch.0).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o700);
}

// ADR 0226: kill(2) reads such a number as a group or as every process
#[cfg(target_os = "macos")]
#[test]
fn a_pid_that_is_not_one_process_is_not_killed() {
    // i32::MIN names no group either, should the check be gone
    assert_eq!(
        kill_process(i32::MIN).unwrap_err().kind(),
        io::ErrorKind::InvalidInput
    );
}

#[cfg(windows)]
#[test]
fn adr0336_i2_the_atomic_renames_and_the_watch_refuse() {
    let scratch = Scratch::new();
    let (a, b) = (scratch.file("a", "a"), scratch.0.join("b"));
    let results = [
        ("check_atomic_renames", check_atomic_renames()),
        ("rename_new", rename_new(&a, &b)),
        ("exchange", exchange(&a, &a)),
        (
            "watch",
            watch::watch(std::slice::from_ref(&scratch.0), 0.1, |_| ()).map(drop),
        ),
    ];
    for (name, result) in results {
        assert_eq!(
            result.unwrap_err().kind(),
            io::ErrorKind::Unsupported,
            "{name}"
        );
    }
    assert_eq!(fs::read(&a).unwrap(), b"a");
    assert!(!b.exists());
}

// windows-pending: ADR 0336 relative refuses until its second stage
#[cfg(unix)]
#[test]
fn an_entry_is_named_by_its_kind_without_following_it() {
    use std::ffi::OsStr;
    let scratch = Scratch::new();
    scratch.file("file", "a");
    fs::create_dir(scratch.0.join("directory")).unwrap();
    link_directory(Path::new("directory"), &scratch.0.join("link"));
    link_directory(Path::new("missing"), &scratch.0.join("broken"));
    testkit::make_fifo(&scratch.0.join("fifo"));
    let dir = relative::directory(&scratch.0).unwrap();
    let kind = |name| relative::entry_kind(&dir, OsStr::new(name));
    assert_eq!(
        ["file", "directory", "link", "broken", "fifo"].map(|name| kind(name).unwrap()),
        [
            EntryKind::File,
            EntryKind::Directory,
            EntryKind::Link,
            EntryKind::Link,
            EntryKind::Other
        ]
    );
    assert_eq!(kind("missing").unwrap_err().kind(), io::ErrorKind::NotFound);
}

// windows-pending: ADR 0336 the lock refuses until its second stage
#[cfg(unix)]
#[test]
fn adr0336_i6_a_directory_gives_its_lock_to_one_holder_at_a_time() {
    use std::sync::mpsc;
    use std::time::Duration;
    let scratch = Scratch::new();
    let lock = |path: &Path| lock_dir(&File::open(path).unwrap(), path).unwrap();
    let first = lock(&scratch.0);
    let (sender, receiver) = mpsc::channel();
    std::thread::scope(|scope| {
        scope.spawn(move || {
            let second = lock(&scratch.0);
            sender.send(()).unwrap();
            drop(second);
        });
        assert_eq!(
            receiver.recv_timeout(Duration::from_millis(200)),
            Err(mpsc::RecvTimeoutError::Timeout)
        );
        drop(first);
        receiver.recv_timeout(Duration::from_secs(60)).unwrap();
    });
}
