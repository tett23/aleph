//! The tests of the platform module use only std, so that scripts/check-windows-platform.sh can
//! check them for Windows too.
use super::*;
use std::ffi::OsStr;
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

// ADR 0336
#[test]
fn a_new_name_replaces_nothing_and_moves_a_link_itself() {
    let scratch = Scratch::new();
    let (a, b) = (scratch.file("a", "first"), scratch.file("b", "second"));
    let read = |path: &Path| fs::read_to_string(path).unwrap();
    assert_eq!(
        rename_new(&a, &b).unwrap_err().kind(),
        io::ErrorKind::AlreadyExists
    );
    assert_eq!((read(&a), read(&b)), ("first".into(), "second".into()));
    let folder = scratch.0.join("folder");
    fs::create_dir(&folder).unwrap();
    assert_eq!(
        rename_new(&a, &folder).unwrap_err().kind(),
        io::ErrorKind::AlreadyExists
    );
    let c = folder.join("c");
    assert_eq!(
        rename_new(&scratch.0.join("missing"), &c)
            .unwrap_err()
            .kind(),
        io::ErrorKind::NotFound
    );
    rename_new(&a, &c).unwrap();
    assert_eq!((a.exists(), read(&c)), (false, "first".into()));

    let (link, moved) = (scratch.0.join("link"), scratch.0.join("moved"));
    link_directory(&folder, &link);
    rename_new(&link, &moved).unwrap();
    assert!(fs::symlink_metadata(&link).is_err());
    assert_eq!(read(&moved.join("c")), "first");
    let renamed = scratch.0.join("renamed");
    rename_new(&folder, &renamed).unwrap();
    assert_eq!(read(&renamed.join("c")), "first");
}

// ADR 0336
#[test]
fn an_exchange_loses_nothing() {
    let scratch = Scratch::new();
    let (a, b) = (scratch.file("a", "first"), scratch.file("b", "second"));
    let read = |path: &Path| fs::read_to_string(path).unwrap();
    exchange(&a, &b).unwrap();
    assert_eq!((read(&a), read(&b)), ("second".into(), "first".into()));
    let missing = scratch.0.join("missing");
    assert_eq!(
        exchange(&a, &missing).unwrap_err().kind(),
        io::ErrorKind::NotFound
    );
}

/// The names in a directory with the texts of the files, sorted.
fn listing(dir: &Path) -> Vec<(String, String)> {
    let mut found: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap())
        .map(|entry| {
            let name = entry.file_name().into_string().unwrap();
            (name, fs::read_to_string(entry.path()).unwrap())
        })
        .collect();
    found.sort();
    found
}

fn named<const N: usize>(files: [(&str, &str); N]) -> Vec<(String, String)> {
    files.map(|(name, text)| (name.into(), text.into())).into()
}

#[test]
fn adr0339_i1_an_exchange_stopped_after_a_rename_keeps_both_files_whole() {
    let states = [
        named([(".aleph-previous-a", "first"), ("b", "second")]),
        named([(".aleph-previous-a", "first"), ("a", "second")]),
        named([("a", "second"), ("b", "first")]),
    ];
    for (stop, expected) in states.into_iter().enumerate() {
        let scratch = Scratch::new();
        let (a, b) = (scratch.file("a", "first"), scratch.file("b", "second"));
        let mut calls = 0..;
        let result = renames::exchange(&a, &b, &mut || match calls.next() {
            Some(call) if call == stop => Err(io::ErrorKind::Interrupted.into()),
            _ => Ok(()),
        });
        assert_eq!(result.is_err(), stop < 2, "stop {stop}");
        assert_eq!(listing(&scratch.0), expected, "stop {stop}");
        assert_eq!(
            renames::set_aside(&a),
            Some(scratch.0.join(".aleph-previous-a"))
        );
    }
}

#[test]
fn adr0339_i1_a_failed_second_rename_puts_the_first_file_back() {
    let scratch = Scratch::new();
    let a = scratch.file("a", "first");
    let missing = scratch.0.join("missing");
    let error = renames::exchange(&a, &missing, &mut || Ok(())).unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::NotFound);
    assert!(!error.to_string().contains(".aleph-previous-a"), "{error}");
    assert_eq!(listing(&scratch.0), named([("a", "first")]));
}

#[test]
fn adr0339_i2_an_item_with_the_name_set_aside_stops_the_exchange() {
    let scratch = Scratch::new();
    let (a, b) = (scratch.file("a", "first"), scratch.file("b", "second"));
    let aside = scratch.file(".aleph-previous-a", "other");
    let before = listing(&scratch.0);
    let error = renames::exchange(&a, &b, &mut || panic!("a rename was done")).unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
    assert!(
        error.to_string().contains(aside.to_str().unwrap()),
        "{error}"
    );
    assert_eq!(listing(&scratch.0), before);
}

#[test]
fn adr0339_i1_i2_a_file_made_outside_between_the_renames_is_kept() {
    // At the name of a after the first rename, then at that of b after the second one: neither the
    // exchange nor its way back can go on.
    let states = [
        ("a", [("a", "outside"), ("b", "second")]),
        ("b", [("a", "second"), ("b", "outside")]),
    ];
    for (stop, (made, [left, right])) in states.into_iter().enumerate() {
        let scratch = Scratch::new();
        let (a, b) = (scratch.file("a", "first"), scratch.file("b", "second"));
        let mut calls = 0..;
        let error = renames::exchange(&a, &b, &mut || match calls.next() {
            Some(call) if call == stop => fs::write(scratch.0.join(made), "outside"),
            _ => Ok(()),
        })
        .unwrap_err();
        assert!(error.to_string().contains(".aleph-previous-a"), "{error}");
        assert_eq!(
            listing(&scratch.0),
            named([(".aleph-previous-a", "first"), left, right])
        );
    }
}

/// Starts a shell script in a group of its own, and waits until it has written `started`.
fn start_group(scratch: &Scratch, script: &str) -> (Group, std::process::ChildStdout) {
    use std::io::Read;
    use std::process::{Command, Stdio};
    let tool = testkit::fake_tool(&scratch.0, "tool", script);
    let mut group = spawn_group(Command::new(tool).stdout(Stdio::piped())).unwrap();
    let mut out = group.child.stdout.take().unwrap();
    let mut started = [0; 8];
    out.read_exact(&mut started).unwrap();
    assert_eq!(&started, b"started\n");
    (group, out)
}

/// Waits for the end of a pipe, which comes only when every process that inherited it has ended.
fn assert_ends(mut out: impl std::io::Read + Send + 'static) {
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut rest = Vec::new();
        let _ = sender.send(out.read_to_end(&mut rest).map(|_| rest));
    });
    let rest = receiver
        .recv_timeout(std::time::Duration::from_secs(60))
        .expect("a process of the group still runs");
    assert_eq!(rest.unwrap(), b"");
}

/// A program that waits for its child, and one that ends before it.
const LEAVE_A_CHILD: [&str; 2] = [
    "sleep 600 &\necho started\nwait\n",
    "sleep 600 &\necho started\n",
];

#[test]
fn adr0340_i1_killing_a_group_ends_what_its_leader_started() {
    let scratch = Scratch::new();
    let (mut group, out) = start_group(&scratch, LEAVE_A_CHILD[0]);
    group.kill().unwrap();
    group.child.wait().unwrap();
    assert_ends(out);
}

#[test]
fn adr0340_i1_killing_a_group_ends_what_a_leader_that_ended_first_left() {
    let scratch = Scratch::new();
    let (mut group, out) = start_group(&scratch, LEAVE_A_CHILD[1]);
    assert!(group.child.wait().unwrap().success());
    group.kill().unwrap();
    assert_ends(out);
}

// On Unix what the leader left goes on
#[cfg(windows)]
#[test]
fn adr0340_i2_dropping_a_group_ends_what_its_leader_left() {
    for (index, script) in LEAVE_A_CHILD.into_iter().enumerate() {
        let scratch = Scratch::new();
        let (mut group, out) = start_group(&scratch, script);
        if index == 1 {
            assert!(group.child.wait().unwrap().success());
        }
        drop(group);
        assert_ends(out);
    }
}

#[test]
fn adr0340_i3_a_missing_program_is_an_error() {
    let scratch = Scratch::new();
    let missing = scratch.0.join("missing.exe");
    let error = spawn_group(&mut std::process::Command::new(missing)).unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::NotFound);
}

#[cfg(windows)]
#[test]
fn adr0340_i3_a_program_that_cannot_enter_its_job_never_runs() {
    use std::os::windows::io::OwnedHandle;
    use std::process::Command;
    let scratch = Scratch::new();
    let ran = scratch.0.join("ran");
    let tool = testkit::fake_tool(
        &scratch.0,
        "tool",
        &format!("echo ran > {}\n", testkit::quoted(&ran)),
    );
    let (out, writer) = io::pipe().unwrap();
    let mut command = Command::new(tool);
    command.stdout(writer);
    // the handle of a file, which is no job
    let no_job = OwnedHandle::from(File::open(scratch.file("a.txt", "a")).unwrap());
    windows::spawn_in_job(&mut command, no_job).unwrap_err();
    // the command holds the end of the pipe that this process writes to
    drop(command);
    assert_ends(out);
    assert!(!ran.exists(), "the program ran");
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
fn the_stamp_of_a_written_file_stays_until_the_file_changes() {
    use std::io::Write;
    let scratch = Scratch::new();
    let dir = relative::directory(&scratch.0).unwrap();
    let mut file = relative::new_file(&dir, OsStr::new("a"), 0o644).unwrap();
    // the time of writing is later than that of the creation
    std::thread::sleep(std::time::Duration::from_millis(50));
    file.write_all(b"abc").unwrap();
    let written = stamp_written(file).unwrap();
    assert_eq!(written.len, 3);
    let read = || stamp(&relative::open_entry(&dir, OsStr::new("a")).unwrap()).unwrap();
    assert_eq!(read(), written);
    fs::write(scratch.0.join("a"), "abcd").unwrap();
    assert_ne!(read(), written);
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
        "error[A03166]: Windows の Aleph では、まだアシスタントを使えません。macOS の Aleph で行ってください"
    );
}

#[cfg(windows)]
#[test]
fn adr0336_i2_every_operation_of_the_assistant_refuses() {
    use std::time::Duration;
    let scratch = Scratch::new();
    let results = [
        ("assistant_supported", assistant_supported()),
        ("keep_to_owner", keep_to_owner(&scratch.0)),
        (
            "ask_socket",
            ask_socket(&scratch.0.join("s.sock"), b"", Duration::from_secs(1)).map(drop),
        ),
    ];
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
fn adr0336_i2_the_watch_refuses() {
    let scratch = Scratch::new();
    let result = watch::watch(std::slice::from_ref(&scratch.0), 0.1, |_| ());
    assert_eq!(
        result.map(drop).unwrap_err().kind(),
        io::ErrorKind::Unsupported
    );
}

// ADR 0336
#[test]
fn an_entry_is_named_by_its_kind_without_following_it() {
    let scratch = Scratch::new();
    scratch.file("file", "a");
    for name in ["directory", "missing"] {
        fs::create_dir(scratch.0.join(name)).unwrap();
    }
    link_directory(&scratch.0.join("directory"), &scratch.0.join("link"));
    link_directory(&scratch.0.join("missing"), &scratch.0.join("broken"));
    fs::remove_dir(scratch.0.join("missing")).unwrap();
    let dir = relative::directory(&scratch.0).unwrap();
    let kind = |name| relative::entry_kind(&dir, OsStr::new(name));
    assert_eq!(
        ["file", "directory", "link", "broken"].map(|name| kind(name).unwrap()),
        [
            EntryKind::File,
            EntryKind::Directory,
            EntryKind::Link,
            EntryKind::Link,
        ]
    );
    assert_eq!(kind("missing").unwrap_err().kind(), io::ErrorKind::NotFound);
    #[cfg(unix)]
    {
        testkit::make_fifo(&scratch.0.join("fifo"));
        assert_eq!(kind("fifo").unwrap(), EntryKind::Other);
    }
}

/// The names in a held folder, in order.
fn listed(dir: &File) -> Vec<String> {
    let mut names = Vec::new();
    relative::names(dir, |name| {
        names.push(name.to_str().unwrap().to_owned());
        true
    })
    .unwrap();
    names.sort();
    names
}

fn text_of(dir: &File, name: &str) -> String {
    use std::io::Read;
    let mut text = String::new();
    relative::open_entry(dir, OsStr::new(name))
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    text
}

#[test]
fn adr0336_i5_no_operation_follows_a_link_at_the_name() {
    let scratch = Scratch::new();
    let real = scratch.0.join("real");
    fs::create_dir(&real).unwrap();
    fs::write(real.join("a"), "a").unwrap();
    link_directory(&real, &scratch.0.join("link"));
    assert!(relative::directory(&scratch.0.join("link")).is_err());
    let dir = relative::directory(&scratch.0).unwrap();
    let (link, moved) = (OsStr::new("link"), OsStr::new("moved"));
    assert!(relative::open_dir(&dir, link).is_err());
    assert!(relative::open_entry(&dir, link).is_err());
    assert!(relative::parent(&dir, Path::new("link/a")).is_err());
    assert_eq!(
        text_of(&relative::parent(&dir, Path::new("real/a")).unwrap(), "a"),
        "a"
    );
    let target = relative::read_link(&dir, link).unwrap();
    assert_eq!(
        fs::canonicalize(target).unwrap(),
        fs::canonicalize(&real).unwrap()
    );
    assert_eq!(
        relative::read_link(&dir, OsStr::new("real"))
            .unwrap_err()
            .kind(),
        io::ErrorKind::InvalidInput
    );
    for made in [
        relative::new_file(&dir, link, 0o644).map(drop),
        relative::new_dir(&dir, link, 0o755),
        relative::rename_new(&dir, OsStr::new("real"), link),
    ] {
        assert_eq!(made.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
    }

    // the link itself moves and goes, and a link is no directory to remove
    relative::rename_new(&dir, link, moved).unwrap();
    assert_eq!(listed(&dir), ["moved", "real"]);
    assert!(relative::remove(&dir, moved, true).is_err());
    relative::remove(&dir, moved, false).unwrap();
    assert_eq!(listed(&dir), ["real"]);
    assert_eq!(fs::read_to_string(real.join("a")).unwrap(), "a");
}

#[test]
fn adr0336_i5_operations_stay_in_the_held_folder_after_its_path_leads_elsewhere() {
    use std::io::Write;
    for linked in [false, true] {
        let scratch = Scratch::new();
        let (path, away) = (scratch.0.join("held"), scratch.0.join("away"));
        let other = scratch.0.join("other");
        let fill = |folder: &Path, text: &str| {
            fs::create_dir(folder).unwrap();
            fs::create_dir(folder.join("sub")).unwrap();
            for name in ["read", "source", "target", "gone", "sub/a"] {
                fs::write(folder.join(name), text).unwrap();
            }
        };
        fill(&path, "held");
        let dir = relative::directory(&path).unwrap();
        fs::rename(&path, &away).unwrap();
        if linked {
            fill(&other, "other");
            link_directory(&other, &path);
        } else {
            fill(&path, "other");
        }

        let name = |name: &'static str| OsStr::new(name);
        assert_eq!(text_of(&dir, "read"), "held");
        let sub = relative::parent(&dir, Path::new("sub/a")).unwrap();
        assert_eq!(text_of(&sub, "a"), "held");
        relative::writable(&dir).unwrap();
        relative::new_file(&dir, name("new"), 0o644)
            .unwrap()
            .write_all(b"held")
            .unwrap();
        relative::new_dir(&dir, name("made"), 0o755).unwrap();
        relative::rename_new(&dir, name("new"), name("renamed")).unwrap();
        relative::rename_replace(&dir, name("source"), name("target")).unwrap();
        relative::remove(&dir, name("gone"), false).unwrap();
        relative::new_dir(&sub, name("deep"), 0o755).unwrap();

        let expected = ["made", "read", "renamed", "sub", "target"];
        assert_eq!(listed(&dir), expected, "linked: {linked}");
        assert_eq!(listed(&relative::directory(&away).unwrap()), expected);
        assert!(away.join("sub/deep").is_dir());
        for file in ["renamed", "target"] {
            assert_eq!(fs::read_to_string(away.join(file)).unwrap(), "held");
        }
        let untouched = fs::canonicalize(&path).unwrap();
        assert_eq!(
            listed(&relative::directory(&untouched).unwrap()),
            ["gone", "read", "source", "sub", "target"]
        );
        assert_eq!(fs::read_dir(untouched.join("sub")).unwrap().count(), 1);
        assert_eq!(
            fs::read_to_string(untouched.join("target")).unwrap(),
            "other"
        );
    }
}

// ADR 0336: the callers tell these kinds apart
#[test]
fn an_operation_in_a_held_folder_fails_with_the_same_kind_on_every_system() {
    use io::ErrorKind::{AlreadyExists, DirectoryNotEmpty, NotADirectory, NotFound};
    let scratch = Scratch::new();
    scratch.file("file", "file");
    fs::create_dir(scratch.0.join("full")).unwrap();
    scratch.file("full/a", "a");
    let dir = relative::directory(&scratch.0).unwrap();
    let [file, full, missing] = ["file", "full", "missing"].map(OsStr::new);
    let results = [
        (
            relative::directory(&scratch.0.join("missing")).map(drop),
            NotFound,
        ),
        (
            relative::directory(&scratch.0.join("file")).map(drop),
            NotADirectory,
        ),
        (relative::open_dir(&dir, missing).map(drop), NotFound),
        (relative::open_dir(&dir, file).map(drop), NotADirectory),
        (relative::open_entry(&dir, missing).map(drop), NotFound),
        (
            relative::parent(&dir, Path::new("missing/a")).map(drop),
            NotFound,
        ),
        (relative::new_dir(&dir, full, 0o755), AlreadyExists),
        (relative::new_dir(&dir, file, 0o755), AlreadyExists),
        (
            relative::new_file(&dir, file, 0o644).map(drop),
            AlreadyExists,
        ),
        (
            relative::new_file(&dir, full, 0o644).map(drop),
            AlreadyExists,
        ),
        (relative::rename_new(&dir, file, full), AlreadyExists),
        (relative::rename_new(&dir, missing, file), NotFound),
        (relative::rename_replace(&dir, missing, file), NotFound),
        (relative::remove(&dir, missing, false), NotFound),
        (relative::remove(&dir, file, true), NotADirectory),
        (relative::remove(&dir, full, true), DirectoryNotEmpty),
    ];
    for (index, (result, expected)) in results.into_iter().enumerate() {
        assert_eq!(result.unwrap_err().kind(), expected, "{index}");
    }
    assert!(relative::remove(&dir, full, false).is_err());
    assert!(relative::parent(&dir, Path::new("../a")).is_err());
    assert_eq!(listed(&dir), ["file", "full"]);
    assert_eq!(text_of(&dir, "file"), "file");
    assert_eq!(fs::read(scratch.0.join("full/a")).unwrap(), b"a");
}

// ADR 0336
#[test]
fn the_names_of_a_held_folder_are_all_read_each_time_until_the_visit_ends() {
    let scratch = Scratch::new();
    let dir = relative::directory(&scratch.0).unwrap();
    assert!(listed(&dir).is_empty());
    // more than one answer of Windows holds
    let expected: Vec<String> = (0..600)
        .map(|number| format!("{number:03}{}", "原".repeat(80)))
        .collect();
    for name in &expected {
        scratch.file(name, "");
    }
    assert_eq!(listed(&dir), expected);
    assert_eq!(listed(&dir), expected);
    let mut visited = 0;
    relative::names(&dir, |_| {
        visited += 1;
        visited < 3
    })
    .unwrap();
    assert_eq!(visited, 3);
}

// ADR 0336
#[test]
fn a_file_that_is_open_can_be_replaced_and_removed_in_a_held_folder() {
    use std::io::Read;
    let scratch = Scratch::new();
    let mut held = File::open(scratch.file("target", "old")).unwrap();
    scratch.file("source", "new");
    let dir = relative::directory(&scratch.0).unwrap();
    let target = OsStr::new("target");
    relative::rename_replace(&dir, OsStr::new("source"), target).unwrap();
    assert_eq!(listed(&dir), ["target"]);
    let _new = relative::open_entry(&dir, target).unwrap();
    relative::remove(&dir, target, false).unwrap();
    assert!(listed(&dir).is_empty());
    relative::new_file(&dir, target, 0o644).unwrap();
    let mut text = String::new();
    held.read_to_string(&mut text).unwrap();
    assert_eq!(text, "old");
}

// ADR 0336: Windows opens such a name only when it is asked to leave the path as it is
#[cfg(windows)]
#[test]
fn a_name_that_windows_would_change_is_read_and_removed_but_not_made() {
    let scratch = Scratch::new();
    let odd = OsStr::new("odd.");
    fs::write(fs::canonicalize(&scratch.0).unwrap().join(odd), "odd").unwrap();
    let plain = scratch.file("plain", "plain");
    let dir = relative::directory(&scratch.0).unwrap();
    assert_eq!(listed(&dir), ["odd.", "plain"]);
    assert_eq!(text_of(&dir, "odd."), "odd");
    relative::remove(&dir, odd, false).unwrap();
    for name in ["odd.", "CON", "plain:stream", r"a\b"].map(OsStr::new) {
        for result in [
            relative::new_file(&dir, name, 0o644).map(drop),
            relative::new_dir(&dir, name, 0o755),
            relative::rename_new(&dir, OsStr::new("plain"), name),
            relative::rename_replace(&dir, OsStr::new("plain"), name),
            rename_new(&plain, &scratch.0.join(name)),
        ] {
            assert!(result.is_err(), "{name:?}");
        }
    }
    assert!(relative::open_entry(&dir, OsStr::new("plain:stream")).is_err());
    assert_eq!(listed(&dir), ["plain"]);
}

#[test]
fn adr0336_i6_a_directory_gives_its_lock_to_one_holder_at_a_time() {
    use std::sync::mpsc;
    use std::time::Duration;
    let scratch = Scratch::new();
    let [project, moved, other] = ["project", "moved", "other"].map(|name| scratch.0.join(name));
    fs::create_dir(&project).unwrap();
    fs::create_dir(&other).unwrap();
    // a folder that nothing has made yet
    let cache = scratch.0.join("cache").join("aleph");
    let lock = |path: &Path| lock_dir(&relative::directory(path).unwrap(), &cache).unwrap();
    let first = lock(&project);
    // the lock belongs to the directory and not to its path
    fs::rename(&project, &moved).unwrap();
    drop(lock(&other));
    let (sender, receiver) = mpsc::channel();
    std::thread::scope(|scope| {
        let (lock, moved) = (&lock, &moved);
        scope.spawn(move || {
            let second = lock(moved);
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

/// The files below `dir`, by their path from there, with their text.
fn texts(dir: &Path) -> Vec<(PathBuf, String)> {
    fn walk(root: &Path, dir: &Path, found: &mut Vec<(PathBuf, String)>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(root, &path, found);
            } else {
                let name = path.strip_prefix(root).unwrap().to_owned();
                found.push((name, fs::read_to_string(&path).unwrap()));
            }
        }
    }
    let mut found = Vec::new();
    walk(dir, dir, &mut found);
    found.sort();
    found
}

/// Writes two files that name `text` below `folder`: one folder of them alone is not the whole.
fn write_output(folder: &Path, text: &str) -> Vec<(PathBuf, String)> {
    for part in ["html", "pdf"] {
        fs::create_dir_all(folder.join(part)).unwrap();
        fs::write(folder.join(part).join(format!("{text}.txt")), text).unwrap();
    }
    texts(folder)
}

#[test]
fn adr0336_i7_a_replacement_stopped_at_any_step_leaves_a_whole_folder_after_the_next_lock() {
    let (build, new) = (OsStr::new("build"), OsStr::new("new"));
    // after the first renaming, after the second, and not at all
    for stop in 0..3 {
        let scratch = Scratch::new();
        let project = scratch.0.join("project");
        let cache = scratch.0.join("cache");
        let old_output = write_output(&project.join(build), "old");
        let new_output = write_output(&project.join(new), "new");
        let dir = relative::directory(&project).unwrap();
        let lock = lock_dir(&dir, &cache).unwrap();
        let mut steps = 0;
        let result = relative::replace::replace(&dir, new, build, &mut || {
            steps += 1;
            if steps > stop {
                Err(io::Error::other("stopped"))
            } else {
                Ok(())
            }
        });
        assert_eq!(result.is_err(), stop < 2, "{stop}");
        drop(lock);

        let _lock = lock_dir(&dir, &cache).unwrap();
        relative::replace::restore(&dir, build).unwrap();
        let expected = if stop == 0 { &old_output } else { &new_output };
        assert_eq!(&texts(&project.join(build)), expected, "{stop}");

        // what the stopped one left is not in the way of the next one, which clears it
        let _ = fs::remove_dir_all(project.join(new));
        let next_output = write_output(&project.join(new), "next");
        relative::replace::replace(&dir, new, build, &mut || Ok(())).unwrap();
        assert_eq!(texts(&project.join(build)), next_output, "{stop}");
        assert_eq!(listed(&dir), ["build"], "{stop}");
    }
}

#[test]
fn adr0336_i7_a_failed_replacement_puts_the_old_folder_back_at_once() {
    let scratch = Scratch::new();
    let build = OsStr::new("build");
    let old_output = write_output(&scratch.0.join(build), "old");
    let dir = relative::directory(&scratch.0).unwrap();
    let error = relative::replace::replace(&dir, OsStr::new("missing"), build, &mut || Ok(()));
    assert_eq!(error.unwrap_err().kind(), io::ErrorKind::NotFound);
    assert_eq!(texts(&scratch.0.join(build)), old_output);
    assert_eq!(listed(&dir), ["build"]);
}

#[test]
fn adr0336_i7_a_folder_that_was_being_removed_is_not_put_back() {
    let (build, new) = (OsStr::new("build"), OsStr::new("new"));
    let scratch = Scratch::new();
    let dir = relative::directory(&scratch.0).unwrap();
    // the removal of the old folder stopped halfway, and someone removed the new one
    write_output(&scratch.0.join(".aleph-discarded-build"), "old");
    fs::remove_dir_all(scratch.0.join(".aleph-discarded-build").join("pdf")).unwrap();
    relative::replace::restore(&dir, build).unwrap();
    assert_eq!(listed(&dir), [".aleph-discarded-build"]);

    write_output(&scratch.0.join(build), "older");
    let new_output = write_output(&scratch.0.join(new), "new");
    relative::replace::replace(&dir, new, build, &mut || Ok(())).unwrap();
    assert_eq!(texts(&scratch.0.join(build)), new_output);
    assert_eq!(listed(&dir), ["build"]);
}

/// Runs `program` with `args` and `input`, and gives what it wrote and its status.
fn run_fake(program: &Path, args: &[&str], input: &str) -> (String, i32) {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    // a program that does not read may have ended already
    let _ = stdin.write_all(input.as_bytes());
    drop(stdin);
    let out = child.wait_with_output().unwrap();
    (
        String::from_utf8(out.stdout).unwrap(),
        out.status.code().unwrap(),
    )
}

/// Arguments that a batch file, its command processor or a shell could change.
const DIFFICULT_ARGUMENTS: [&str; 22] = [
    "plain",
    "a b",
    "  two  spaces  ",
    "",
    "\"q\"",
    "a\"b c",
    "日本語 の 引数",
    "%PATH%",
    "%",
    "$HOME `id` $(id)",
    "it's",
    "*",
    "@file",
    "~",
    "&|<>^!()",
    "a=b,c;d",
    r"C:\Program Files\x\",
    r"\\?\C:\x",
    "back\\\"slash",
    r"two\\ ",
    "--",
    r"end\\",
];

#[test]
fn adr0336_i8_a_fake_tool_gets_the_arguments_as_they_are() {
    let scratch = Scratch::new();
    let tool = testkit::fake_tool(
        &scratch.0.join("道具 の 場所"),
        "tool",
        "for a; do printf '%s\\n' \"$a\"; done\n",
    );
    let (out, status) = run_fake(&tool, &DIFFICULT_ARGUMENTS, "");
    assert_eq!(out.lines().collect::<Vec<_>>(), DIFFICULT_ARGUMENTS);
    assert_eq!(status, 0);
    assert_eq!(run_fake(&tool, &[], ""), (String::new(), 0));
}

// ADR 0336
#[test]
fn a_fake_tool_gets_the_input_and_gives_its_status() {
    let scratch = Scratch::new();
    let tool = testkit::fake_tool(&scratch.0, "tool", "cat\nprintf ' %s' \"$#\"\nexit 7\n");
    assert_eq!(
        run_fake(&tool, &["a b"], "一行\n二行"),
        ("一行\n二行 1".into(), 7)
    );
    let other = testkit::fake_tool(&scratch.0, "other", "exit 0\n");
    assert_ne!(fs::read(&tool).unwrap(), fs::read(&other).unwrap());
}

// ADR 0336
#[cfg(unix)]
#[test]
fn the_arguments_are_read_out_of_the_text_a_batch_file_has() {
    // the rules of Rust for a batch file, in library/std/src/sys/args/windows.rs
    let text = DIFFICULT_ARGUMENTS
        .iter()
        .map(|argument| {
            let plain = |c: char| c.is_ascii_alphanumeric() || r"#$*+-./:?@\_".contains(c);
            if !argument.is_empty() && !argument.ends_with('\\') && argument.chars().all(plain) {
                return argument.to_string();
            }
            let mut quoted = String::from("\"");
            let mut backslashes = 0;
            for c in argument.chars().chain(['"']) {
                if c == '"' {
                    quoted.push_str(&"\\".repeat(backslashes));
                    quoted.push('"');
                }
                backslashes = if c == '\\' { backslashes + 1 } else { 0 };
                quoted.push(c);
            }
            // the last quote ends the argument and is not doubled
            quoted.pop();
            quoted
        })
        .collect::<Vec<_>>()
        .join(" ");
    let script = format!(
        "{}for a; do printf '%s\\n' \"$a\"; done\n",
        testkit::READ_ARGUMENTS
    );
    let out = std::process::Command::new(testkit::shell())
        .args(["-c", &script])
        .env("ALEPH_FAKE_TOOL_ARGS", text)
        .output()
        .unwrap();
    let out = String::from_utf8(out.stdout).unwrap();
    assert_eq!(out.lines().collect::<Vec<_>>(), DIFFICULT_ARGUMENTS);
}

// ADR 0336
#[test]
fn a_link_of_the_tests_leads_to_its_target_and_goes_without_it() {
    let scratch = Scratch::new();
    let folder = scratch.0.join("folder");
    fs::create_dir(&folder).unwrap();
    scratch.file("folder/a.txt", "a");
    for (target, name, content) in [
        (folder.clone(), "folder-link", "a.txt"),
        (folder.join("a.txt"), "file-link", ""),
        (PathBuf::from("folder/a.txt"), "relative-link", ""),
        (PathBuf::from("missing"), "dangling-link", ""),
    ] {
        let link = scratch.0.join(name);
        testkit::symlink(&target, &link);
        let there = scratch.0.join(&target).exists();
        assert_eq!(link.exists(), there, "{name}");
        if there {
            let file = if content.is_empty() {
                link.clone()
            } else {
                link.join(content)
            };
            assert_eq!(fs::read_to_string(file).unwrap(), "a");
        }
        testkit::remove_link(&link);
        assert!(!link.is_symlink(), "{name}");
        assert_eq!(scratch.0.join(&target).exists(), there, "{name}");
    }
}

/// A name that a command line or the expansion of variables would read as something else.
const AWKWARD: &str = "a & b %TEMP% ^,日本";

#[cfg(unix)]
#[test]
fn adr0341_i3_open_gets_the_path_as_one_argument() {
    let path = Path::new("/w").join(format!("{AWKWARD}.pdf"));
    let arguments = |command: std::process::Command| {
        assert_eq!(command.get_program(), "/usr/bin/open");
        command.get_args().map(OsStr::to_owned).collect::<Vec<_>>()
    };
    assert_eq!(
        arguments(unix::open_command(path.as_os_str())),
        [path.as_os_str()]
    );
    assert_eq!(
        arguments(unix::reveal_command(&path)),
        [OsStr::new("-R"), path.as_os_str()]
    );
}

#[cfg(windows)]
#[test]
fn adr0341_i3_the_shell_reads_an_awkward_name_as_one_item() {
    let scratch = Scratch::new();
    let system = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
    // It ends at once. No other file has a name that a wrong reading would give.
    let program = scratch.0.join(format!("{AWKWARD}.exe"));
    fs::copy(system.join("hostname.exe"), &program).unwrap();
    windows::on_shell_thread(|| windows::execute(program.as_os_str())).unwrap();
    windows::on_shell_thread(|| windows::ShellItem::named(&program).map(drop)).unwrap();
}

#[cfg(windows)]
#[test]
fn adr0341_i3_the_shell_gets_a_path_with_backslashes_and_no_prefix() {
    for (given, shell) in [
        ("C:/a/b.gm", r"C:\a\b.gm"),
        (r"\\?\C:\a\b.gm", r"C:\a\b.gm"),
        (r"\\?\UNC\server\share\b.gm", r"\\server\share\b.gm"),
        ("//server/share/b.gm", r"\\server\share\b.gm"),
        // without its prefix this would name something else
        (r"\\?\Volume{0}\b.gm", r"\\?\Volume{0}\b.gm"),
        ("https://example.com/a/b", "https://example.com/a/b"),
    ] {
        assert_eq!(
            String::from_utf16(&windows::shell_name(OsStr::new(given))).unwrap(),
            shell
        );
    }
}

#[test]
fn adr0341_i4_an_item_that_is_gone_is_an_error() {
    let scratch = Scratch::new();
    let path = scratch.file("gone.pdf", "%PDF-1.7");
    fs::remove_file(&path).unwrap();
    assert!(open_item(path.as_os_str()).is_err());
    assert!(reveal_item(&path).is_err());
}

#[cfg(unix)]
#[test]
fn adr0341_i4_what_open_printed_is_the_reason() {
    let run =
        |script: &str| unix::run_open(std::process::Command::new("/bin/sh").args(["-c", script]));
    assert!(run("exit 0").is_ok());
    match run("echo no app >&2; exit 1") {
        Err(NotOpened::Refused(reason)) => assert_eq!(reason, "no app"),
        other => panic!("{other:?}"),
    }
    let missing = Scratch::new().0.join("open");
    assert!(matches!(
        unix::run_open(&mut std::process::Command::new(missing)),
        Err(NotOpened::NotStarted(_))
    ));
}

#[test]
fn adr0341_i5_only_windows_refuses_to_open_with_another_app() {
    let answer = open_with_app_supported();
    if cfg!(windows) {
        let error = answer.unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::Unsupported);
        assert_eq!(
            error.to_string(),
            "error[A03166]: Windows の Aleph では、まだプラグインから別のアプリで開く操作を使えません。macOS の Aleph で行ってください"
        );
    } else {
        assert!(answer.is_ok());
    }
}
