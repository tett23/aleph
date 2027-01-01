//! External processes: finding the executables and running them.
//! A GUI app on macOS does not get the login shell's PATH, so the places are
//! searched in order instead of relying on it (docs/adr/0003, docs/adr/0008).

use crate::messages;
use crate::platform::{self, is_executable, Group};
use crate::stops::Stop;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus};
use std::sync::mpsc::RecvTimeoutError;
use std::time::{Duration, Instant};

#[derive(Serialize, Debug, PartialEq)]
pub struct Out {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Runs a program with its arguments as an array, without a shell.
pub fn run(program: &Path, cwd: &Path, args: &[String]) -> Result<Out, String> {
    output(Command::new(program).args(args).current_dir(cwd), program)
}

/// Runs a program with a text on its standard input (docs/adr/0254: golem's `--snapshot-stdin`).
/// The text is written from another thread, so a long input and a long output never wait on each other.
pub fn run_input(program: &Path, cwd: &Path, args: &[String], input: &str) -> Result<Out, String> {
    run_input_bytes(program, cwd, args, input).map(text_of)
}

/// `run_input` with the bytes of the outputs as they are (docs/adr/0375).
pub fn run_input_bytes(
    program: &Path,
    cwd: &Path,
    args: &[String],
    input: &str,
) -> Result<std::process::Output, String> {
    use std::io::Write;
    use std::process::Stdio;
    let mut child = Command::new(program)
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| not_started(program, e))?;
    let writer = child.stdin.take().map(|mut stdin| {
        let bytes = input.as_bytes().to_vec();
        // a program that exits without reading all of it closes the pipe; its answer still counts
        std::thread::spawn(move || {
            let _ = stdin.write_all(&bytes);
        })
    });
    let o = child
        .wait_with_output()
        .map_err(|e| not_started(program, e))?;
    if let Some(w) = writer {
        let _ = w.join();
    }
    Ok(o)
}

/// Runs a program like `run`, until `deadline` (docs/adr/0327). None when it had not ended by then: the
/// program and the processes it started are killed. `started` gets the process id once it runs.
/// On Windows, what a program that ended in time left behind is killed too (docs/adr/0340).
pub fn run_until(
    program: &Path,
    cwd: &Path,
    args: &[String],
    deadline: Instant,
    started: impl FnOnce(u32),
) -> Result<Option<Out>, String> {
    use std::process::Stdio;
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // a group of its own, so that what the program started ends with it
    let mut group = platform::spawn_group(&mut command).map_err(|e| not_started(program, e))?;
    started(group.child.id());
    let stdout = group.child.stdout.take().map(read_all);
    let stderr = group.child.stderr.take().map(read_all);
    let code = loop {
        match group.child.try_wait().map_err(|e| {
            kill_group(&mut group);
            not_started(program, e)
        })? {
            Some(status) => break status.code().unwrap_or(-1),
            None if Instant::now() >= deadline => {
                kill_group(&mut group);
                #[cfg(test)]
                STOPPED.set(stdout.into_iter().chain(stderr).collect());
                return Ok(None);
            }
            None => std::thread::sleep(Duration::from_millis(5)),
        }
    };
    // a process the program left behind can keep a pipe open after the program itself ended
    let text = |pipe: &Option<Output>| match pipe {
        Some(pipe) => pipe
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .ok()
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned()),
        None => Some(String::new()),
    };
    match (text(&stdout), text(&stderr)) {
        (Some(stdout), Some(stderr)) => Ok(Some(Out {
            code,
            stdout,
            stderr,
        })),
        _ => {
            kill_group(&mut group);
            #[cfg(test)]
            STOPPED.set(stdout.into_iter().chain(stderr).collect());
            Ok(None)
        }
    }
}

/// How often a run looks whether it is asked to stop.
const LOOK: Duration = Duration::from_millis(10);

/// A program that runs: alone, or in a group of its own that a stop ends with what the program
/// started (docs/adr/0353).
pub enum Running {
    Alone(Child),
    Stoppable(Group, Stop),
}

impl Running {
    pub fn start(command: &mut Command, stop: &Stop) -> std::io::Result<Running> {
        if stop.is_never() {
            command.spawn().map(Running::Alone)
        } else {
            platform::spawn_group(command).map(|group| Running::Stoppable(group, stop.clone()))
        }
    }

    pub fn child(&mut self) -> &mut Child {
        match self {
            Running::Alone(child) => child,
            Running::Stoppable(group, _) => &mut group.child,
        }
    }

    /// Does the work, and meanwhile ends the group once the stop is asked. The work cannot collect
    /// the child, whose number names the group on Unix.
    pub fn during<T>(&self, work: impl FnOnce() -> T) -> T {
        let Running::Stoppable(group, stop) = self else {
            return work();
        };
        let (working, done) = std::sync::mpsc::channel::<()>();
        std::thread::scope(|scope| {
            scope.spawn(move || {
                while done.recv_timeout(LOOK) == Err(RecvTimeoutError::Timeout) {
                    if stop.asked() {
                        let _ = group.kill();
                    }
                }
            });
            let result = work();
            drop(working);
            result
        })
    }

    /// Waits for the program's end, which a stop hastens, and collects it.
    pub fn wait(&mut self) -> std::io::Result<ExitStatus> {
        let (group, stop) = match self {
            Running::Alone(child) => return child.wait(),
            Running::Stoppable(group, stop) => (group, stop),
        };
        loop {
            if let Some(status) = group.child.try_wait()? {
                return Ok(status);
            }
            if stop.asked() {
                let _ = group.kill();
            }
            std::thread::sleep(LOOK);
        }
    }

    /// Ends the program, with its group when it has one, and collects it.
    pub fn end(&mut self) {
        match self {
            Running::Alone(child) => {
                let _ = child.kill();
                let _ = child.wait();
            }
            Running::Stoppable(group, _) => kill_group(group),
        }
    }
}

/// Runs a program like `run`, until the stop is asked (docs/adr/0353). None when it was: the program
/// and the processes it started have ended then.
pub fn run_stoppable(
    program: &Path,
    cwd: &Path,
    args: &[String],
    stop: &Stop,
) -> Result<Option<Out>, String> {
    use std::process::Stdio;
    if stop.asked() {
        return Ok(None);
    }
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut running = Running::start(&mut command, stop).map_err(|e| not_started(program, e))?;
    let child = running.child();
    let pipes = [
        child.stdout.take().map(read_all),
        child.stderr.take().map(read_all),
    ];
    // the pipes end before the program is collected: a stop still reaches what it left behind
    let [stdout, stderr] = running.during(|| {
        pipes.map(|pipe| {
            let bytes = pipe.and_then(|pipe| pipe.recv().ok()).unwrap_or_default();
            String::from_utf8_lossy(&bytes).into_owned()
        })
    });
    let status = running.wait().map_err(|e| not_started(program, e))?;
    Ok((!stop.asked()).then(|| Out {
        code: status.code().unwrap_or(-1),
        stdout,
        stderr,
    }))
}

/// All that a program wrote to a pipe, once the pipe has ended.
type Output = std::sync::mpsc::Receiver<Vec<u8>>;

/// Reads a pipe to its end on another thread.
fn read_all(mut pipe: impl std::io::Read + Send + 'static) -> Output {
    let (done, bytes) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut all = Vec::new();
        let _ = pipe.read_to_end(&mut all);
        let _ = done.send(all);
    });
    bytes
}

/// Kills the group, and collects the child that leads it.
fn kill_group(group: &mut Group) {
    let _ = group.kill();
    let _ = group.child.kill();
    let _ = group.child.wait();
}

/// A program that could not be started, with the OS's reason after Aleph's text (docs/adr/0189).
pub fn not_started(program: &Path, cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        &format!(
            "error[A04001]: {} を動かせませんでした。設定の「Golem・shem・ktav・Sofel」で、この道具の場所を確かめてください",
            program.display()
        ),
        cause,
    )
}

fn output(command: &mut Command, program: &Path) -> Result<Out, String> {
    let o = command.output().map_err(|e| not_started(program, e))?;
    Ok(text_of(o))
}

pub(crate) fn text_of(o: std::process::Output) -> Out {
    Out {
        code: o.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&o.stdout).into(),
        stderr: String::from_utf8_lossy(&o.stderr).into(),
    }
}

/// A tool found neither where the settings say nor in the places searched (docs/adr/0189).
pub fn not_found(name: &str, configured: Option<&str>, searched: &[String]) -> String {
    match configured {
        Some(path) => format!(
            "error[A04002]: {name} が設定の場所 {path} に見つかりません。設定の「Golem・shem・ktav・Sofel」で、「選択」から選びなおすか「デフォルトに戻す」を押してください"
        ),
        None => format!(
            "error[A04003]: {name} が見つかりません。設定の「Golem・shem・ktav・Sofel」の「選択」で、{name} の場所を選んでください（探した場所：{}）",
            searched.join("、")
        ),
    }
}

/// A tool or program name the screen gives that Aleph does not have.
pub fn unknown(name: &str) -> String {
    messages::internal(&format!("error[A04004]: Aleph の知らない道具です：{name}"))
}

/// A tool found whose own check failed: Sofel without its renderer, ktav without its version.
pub fn unchecked(name: &str, path: &Path, code: i32) -> String {
    messages::with_cause(
        &format!("error[A04005]: {name} が使える版かを確かめられませんでした。設定の「Golem・shem・ktav・Sofel」で、{name} を新しい版にしてください"),
        format!("error[A04006]: {}、終了コード {code}", path.display()),
    )
}

/// The roots the search uses; tests point them at temporary directories.
#[derive(Clone, Debug)]
pub struct Roots {
    pub home: Option<PathBuf>,
    pub resources: Option<PathBuf>,
    pub homebrew: PathBuf,
    pub path: Option<String>,
}

impl Roots {
    pub fn from_env(resources: Option<PathBuf>) -> Roots {
        Roots {
            home: std::env::home_dir(),
            resources,
            homebrew: PathBuf::from("/opt/homebrew"),
            path: std::env::var("PATH").ok(),
        }
    }
}

/// Where to look for a program, in order.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Place {
    /// The bundled copy in the app's resources.
    Bundled,
    /// ~/.local/bin
    LocalBin,
    /// /opt/homebrew/bin
    Homebrew,
    /// Each directory of PATH.
    Path,
}

/// golem and shem: the setting, the bundled copy, ~/.local/bin, Homebrew, PATH (docs/adr/0008).
pub const TOOL_ORDER: [Place; 4] = [
    Place::Bundled,
    Place::LocalBin,
    Place::Homebrew,
    Place::Path,
];

/// The files to look for in a place, under the name that the system gives a program. A relative
/// path is left out: it would lead to a file of the working directory (docs/adr/0338).
fn candidates(name: &str, place: Place, roots: &Roots) -> Vec<PathBuf> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let paths: Vec<PathBuf> = match place {
        Place::Bundled => roots.resources.iter().map(|r| r.join(&file)).collect(),
        Place::LocalBin => roots
            .home
            .iter()
            .map(|h| h.join(".local/bin").join(&file))
            .collect(),
        Place::Homebrew => vec![roots.homebrew.join("bin").join(&file)],
        Place::Path => roots
            .path
            .as_deref()
            .map(|p| std::env::split_paths(p).map(|d| d.join(&file)).collect())
            .unwrap_or_default(),
    };
    paths.into_iter().filter(|p| p.is_absolute()).collect()
}

/// The program to run: the configured path if it exists, then the places in order.
/// A configured path that is not absolute finds nothing (docs/adr/0338).
/// Returns the path and whether it came from the setting.
pub fn find(
    name: &str,
    configured: Option<&str>,
    order: &[Place],
    roots: &Roots,
) -> Option<PathBuf> {
    if let Some(c) = configured.filter(|c| !c.is_empty()) {
        let p = PathBuf::from(c);
        return (p.is_absolute() && is_executable(&p)).then_some(p);
    }
    order
        .iter()
        .flat_map(|pl| candidates(name, *pl, roots))
        .find(|p| is_executable(p))
}

/// Every place searched, for the message when nothing is found.
pub fn searched(name: &str, order: &[Place], roots: &Roots) -> Vec<String> {
    order
        .iter()
        .flat_map(|pl| candidates(name, *pl, roots))
        .map(|p| p.display().to_string())
        .collect()
}

#[cfg(test)]
thread_local! {
    /// The outputs of the programs that `run_until` stopped on this thread.
    static STOPPED: std::cell::RefCell<Vec<Output>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Checks that the last program `run_until` stopped on this thread left no process behind: its
/// outputs end only when every process that inherited them has ended.
#[cfg(test)]
pub(crate) fn assert_stopped_outputs_end() {
    let outputs = STOPPED.take();
    assert_eq!(outputs.len(), 2, "a program was stopped");
    for output in outputs {
        let end = output.recv_timeout(Duration::from_secs(60));
        // a pipe that ended before the stop has given its text already
        let still_runs = std::sync::mpsc::RecvTimeoutError::Timeout;
        assert_ne!(end, Err(still_runs), "a process of the program still runs");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    use crate::platform::testkit;

    /// A file that the search takes for a program. The search never reads its content.
    fn fake(path: &Path, version: &str) {
        let (dir, name) = (path.parent().unwrap(), path.file_name().unwrap());
        if cfg!(windows) {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(path, version).unwrap();
        } else {
            testkit::fake_tool(dir, name.to_str().unwrap(), &format!("echo {version}\n"));
        }
    }

    /// golem in a folder, under the name that the system gives a program.
    fn golem_in(dir: impl AsRef<Path>) -> PathBuf {
        dir.as_ref()
            .join(format!("golem{}", std::env::consts::EXE_SUFFIX))
    }

    /// A value of PATH.
    fn path_of<P: AsRef<std::ffi::OsStr>>(dirs: impl IntoIterator<Item = P>) -> Option<String> {
        Some(std::env::join_paths(dirs).unwrap().into_string().unwrap())
    }

    /// Set in the process that [`in_child`] starts.
    const CHILD: &str = "ALEPH_TEST_ADR0338_CHILD";

    /// Runs one test of this module again in a process of its own, with another working directory
    /// and environment: those of this process are shared with the tests that run beside it.
    fn in_child(test: &str, cwd: &Path, vars: &[(&str, &Path)]) {
        let out = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &format!("process::tests::{test}")])
            .current_dir(cwd)
            .env(CHILD, "1")
            .envs(vars.iter().copied())
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(
            // a wrong name would run no test and succeed
            out.status.success() && stdout.contains("1 passed"),
            "{stdout}\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    // ADR 0254: the style panel gives golem its unsaved files on standard input
    #[test]
    fn run_input_gives_the_text_on_standard_input() {
        let d = testdir::fresh("process-input");
        let program = testkit::fake_tool(&d, "cat-it", "cat\necho done >&2\nexit 3\n");
        // larger than a pipe's buffer, so writing and reading must not wait on each other
        let input = format!(
            "{{\"revision\":7,\"files\":{{\"a.gm\":\"{}\"}}}}",
            "あ".repeat(100_000)
        );
        let out = run_input(&program, &d, &[], &input).unwrap();
        assert_eq!(out.stdout, input);
        assert_eq!(out.stderr, "done\n");
        assert_eq!(out.code, 3);
        assert!(run_input(&d.join("missing"), &d, &[], "").is_err());
    }

    // ADR 0327: the font search stops ktav at its limit
    #[test]
    fn run_until_answers_like_run_and_stops_at_the_deadline() {
        use std::time::Duration;
        let d = testdir::fresh("process-until");
        // more output than a pipe's buffer, on both streams
        let program = testkit::fake_tool(&d, "tool", "[ \"$1\" = slow ] && exec sleep 600\nhead -c 300000 /dev/zero | tr '\\0' a\nhead -c 300000 /dev/zero | tr '\\0' b >&2\nexit 3\n");
        let far = Instant::now() + Duration::from_secs(60);
        let mut pid = 0;
        let out = run_until(&program, &d, &[], far, |id| pid = id)
            .unwrap()
            .unwrap();
        assert_ne!(pid, 0);
        assert_eq!(out, run(&program, &d, &[]).unwrap());
        assert_eq!(
            (out.code, out.stdout.len(), out.stderr.len()),
            (3, 300_000, 300_000)
        );
        let near = Instant::now() + Duration::from_millis(200);
        assert_eq!(
            run_until(&program, &d, &["slow".into()], near, |_| ()),
            Ok(None)
        );
        assert!(run_until(&d.join("missing"), &d, &[], far, |_| ()).is_err());
    }

    #[test]
    fn adr0340_i4_a_program_that_ends_in_time_answers_like_run() {
        let d = testdir::fresh("process-in-time");
        let deadline = Instant::now() + Duration::from_secs(60);
        let scripts = [
            "exit 0\n",
            "echo out\necho err >&2\nexit 7\n",
            // more than the buffer of a pipe
            "head -c 300000 /dev/zero | tr '\\0' a\nexit 1\n",
        ];
        for (index, script) in scripts.into_iter().enumerate() {
            let program = testkit::fake_tool(&d, &format!("tool{index}"), script);
            let out = run_until(&program, &d, &[], deadline, |_| ()).unwrap();
            assert_eq!(out, Some(run(&program, &d, &[]).unwrap()), "{script}");
        }
    }

    #[test]
    fn adr0340_i1_i4_a_program_past_its_deadline_ends_with_what_it_started() {
        let d = testdir::fresh("process-late");
        // the second ends itself, and what it left keeps its output open
        for (name, script) in [
            ("waits", "sleep 600 &\nwait\n"),
            ("leaves", "sleep 600 &\n"),
        ] {
            let program = testkit::fake_tool(&d, name, script);
            let deadline = Instant::now() + Duration::from_secs(2);
            let out = run_until(&program, &d, &[], deadline, |_| ());
            assert_eq!(out, Ok(None), "{name}");
            assert_stopped_outputs_end();
        }
    }

    fn roots(d: &Path) -> Roots {
        Roots {
            home: Some(d.join("home")),
            resources: Some(d.join("res")),
            homebrew: d.join("brew"),
            path: path_of([d.join("p1"), d.join("p2")]),
        }
    }

    #[test]
    fn the_order_is_setting_bundled_localbin_homebrew_path() {
        let d = testdir::fresh("find");
        let r = roots(&d);
        let place = |p: &str| golem_in(d.join(p));
        assert_eq!(find("golem", None, &TOOL_ORDER, &r), None);
        fake(&place("p2"), "path2");
        assert_eq!(find("golem", None, &TOOL_ORDER, &r), Some(place("p2")));
        fake(&place("p1"), "path1");
        assert_eq!(find("golem", None, &TOOL_ORDER, &r), Some(place("p1")));
        fake(&golem_in(d.join("brew/bin")), "brew");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(golem_in(d.join("brew/bin")))
        );
        fake(&golem_in(d.join("home/.local/bin")), "local");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(golem_in(d.join("home/.local/bin")))
        );
        fake(&golem_in(d.join("res")), "bundled");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(golem_in(d.join("res")))
        );
        fake(&golem_in(d.join("custom")), "custom");
        let c = golem_in(d.join("custom")).display().to_string();
        assert_eq!(
            find("golem", Some(&c), &TOOL_ORDER, &r),
            Some(golem_in(d.join("custom")))
        );
    }

    #[test]
    fn a_missing_configured_path_finds_nothing_instead_of_falling_back() {
        let d = testdir::fresh("missing");
        let r = roots(&d);
        fake(&golem_in(d.join("res")), "bundled");
        let missing = golem_in(d.join("none")).display().to_string();
        assert_eq!(find("golem", Some(&missing), &TOOL_ORDER, &r), None);
        assert_eq!(
            find("golem", Some(""), &TOOL_ORDER, &r),
            Some(golem_in(d.join("res")))
        );
    }

    #[test]
    fn a_file_that_is_not_executable_is_skipped() {
        let d = testdir::fresh("noexec");
        let r = roots(&d);
        std::fs::create_dir_all(d.join("p1")).unwrap();
        std::fs::write(d.join("p1/golem"), "x").unwrap();
        fake(&golem_in(d.join("p2")), "ok");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(golem_in(d.join("p2")))
        );
    }

    #[test]
    fn with_an_empty_path_the_fixed_places_are_still_searched() {
        let d = testdir::fresh("emptypath");
        let r = Roots {
            path: None,
            ..roots(&d)
        };
        fake(&golem_in(d.join("home/.local/bin")), "local");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(golem_in(d.join("home/.local/bin")))
        );
        assert!(searched("golem", &TOOL_ORDER, &r)
            .iter()
            .any(|s| Path::new(s) == golem_in(d.join("brew/bin"))));
    }

    #[test]
    fn adr0338_i1_i2_every_candidate_is_an_absolute_path_with_the_programs_name() {
        let d = testdir::fresh("adr0338-names");
        let places = ["res", "home/.local/bin", "brew/bin", "p1", "p2"];
        let paths = |list: Vec<String>| list.into_iter().map(PathBuf::from).collect::<Vec<_>>();
        assert_eq!(
            paths(searched("golem", &TOOL_ORDER, &roots(&d))),
            places.map(|place| golem_in(d.join(place)))
        );
        // the relative places are neither searched nor shown
        let relative = Roots {
            home: Some("home".into()),
            resources: Some("res".into()),
            homebrew: "brew".into(),
            path: path_of([
                PathBuf::new(),
                ".".into(),
                "p1".into(),
                d.join("p2"),
                "../p3".into(),
            ]),
        };
        assert_eq!(
            paths(searched("golem", &TOOL_ORDER, &relative)),
            [golem_in(d.join("p2"))]
        );
    }

    #[test]
    fn adr0338_i2_i4_the_working_directory_is_never_searched() {
        if std::env::var_os(CHILD).is_none() {
            let d = testdir::fresh("adr0338-cwd");
            fake(&golem_in(&d), "cwd");
            return in_child(
                "adr0338_i2_i4_the_working_directory_is_never_searched",
                &d,
                &[],
            );
        }
        let (bare, dotted) = (golem_in(""), golem_in("."));
        assert!(is_executable(&bare) && is_executable(&dotted));
        let r = Roots {
            home: None,
            resources: None,
            homebrew: "brew".into(),
            path: path_of(["", "."]),
        };
        assert_eq!(find("golem", None, &TOOL_ORDER, &r), None);
        for configured in [bare, dotted] {
            assert_eq!(find("golem", configured.to_str(), &TOOL_ORDER, &r), None);
        }
    }

    #[test]
    fn adr0338_i1_i4_the_first_directory_of_path_wins() {
        let d = testdir::fresh("adr0338-path");
        let r = roots(&d);
        assert_eq!(find("golem", None, &TOOL_ORDER, &r), None);
        for place in ["p1", "p2"] {
            fake(&golem_in(d.join(place)), place);
        }
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(golem_in(d.join("p1")))
        );
    }

    #[test]
    fn adr0338_i3_what_is_not_a_program_is_skipped() {
        let d = testdir::fresh("adr0338-skip");
        // a folder with the program's name, and files with the names of the other system
        std::fs::create_dir_all(golem_in(d.join("p1"))).unwrap();
        let other = if cfg!(windows) { "golem" } else { "golem.exe" };
        for name in [other, "golem.cmd"] {
            fake(&d.join("p1").join(name), "other");
        }
        fake(&golem_in(d.join("p2")), "program");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &roots(&d)),
            Some(golem_in(d.join("p2")))
        );
    }

    #[cfg(windows)]
    #[test]
    fn adr0338_i2_a_path_without_a_drive_or_a_root_is_no_candidate() {
        let r = Roots {
            home: None,
            resources: None,
            path: path_of([r"\tools", "C:tools"]),
            ..Roots::from_env(None)
        };
        // the place of Homebrew is among them
        assert_eq!(r.homebrew, Path::new("/opt/homebrew"));
        assert_eq!(searched("golem", &TOOL_ORDER, &r), Vec::<String>::new());
    }

    #[cfg(windows)]
    #[test]
    fn adr0338_i3_i4_a_configured_batch_file_finds_nothing() {
        let d = testdir::fresh("adr0338-batch");
        let batch = d.join("golem.cmd");
        fake(&batch, "@exit 0");
        fake(&golem_in(d.join("res")), "bundled");
        assert_eq!(find("golem", batch.to_str(), &TOOL_ORDER, &roots(&d)), None);
    }

    #[test]
    fn adr0338_i5_the_home_is_the_one_of_the_system() {
        if std::env::var_os(CHILD).is_none() {
            let d = testdir::fresh("adr0338-home");
            return in_child(
                "adr0338_i5_the_home_is_the_one_of_the_system",
                &d,
                &[
                    ("HOME", &d.join("unix")),
                    ("USERPROFILE", &d.join("windows")),
                ],
            );
        }
        let (own, other) = if cfg!(windows) {
            ("USERPROFILE", "HOME")
        } else {
            ("HOME", "USERPROFILE")
        };
        let home = Roots::from_env(None).home;
        assert_eq!(home, std::env::var_os(own).map(PathBuf::from));
        assert_ne!(home, std::env::var_os(other).map(PathBuf::from));
    }

    #[test]
    fn adr0338_a2_a_program_in_the_home_is_found_by_name_and_runs() {
        let d = testdir::fresh("adr0338-run");
        let program = golem_in(d.join("home/.local/bin"));
        std::fs::create_dir_all(program.parent().unwrap()).unwrap();
        std::fs::copy(std::env::current_exe().unwrap(), &program).unwrap();
        let found = find("golem", None, &TOOL_ORDER, &roots(&d)).unwrap();
        assert_eq!(found, program);
        let out = run(&found, &d, &["--list".into()]).unwrap();
        assert_eq!(out.code, 0, "{}", out.stderr);
        assert!(out.stdout.contains("process::tests::adr0338_a2_"));
        // the copy is as large as the test program
        std::fs::remove_file(&program).unwrap();
    }

    #[test]
    fn run_passes_arguments_as_they_are_and_returns_the_streams_and_code() {
        let d = testdir::fresh("run");
        let prog = testkit::fake_tool(
            &d,
            "echoargs",
            "for a in \"$@\"; do echo \"[$a]\"; done\necho err >&2\nexit 3\n",
        );
        let out = run(&prog, &d, &["a b".into(), "日本語".into(), "$HOME".into()]).unwrap();
        assert_eq!(out.stdout, "[a b]\n[日本語]\n[$HOME]\n");
        assert_eq!(out.stderr, "err\n");
        assert_eq!(out.code, 3);
    }

    #[test]
    fn adr0189_i2_a_program_that_cannot_start_follows_alephs_text() {
        let e = run(Path::new("/nonexistent/golem"), Path::new("/"), &[]).unwrap_err();
        assert!(
            e.starts_with("error[A04001]: /nonexistent/golem を動かせませんでした。"),
            "{e}"
        );
        assert!(e.ends_with('）'), "{e}");
    }

    #[test]
    fn adr0189_i1_a_missing_tool_says_where_to_choose_it() {
        let searched = not_found("golem", None, &["/a/golem".into(), "/b/golem".into()]);
        assert!(
            searched.starts_with("error[A04003]: golem が見つかりません。"),
            "{searched}"
        );
        assert!(searched.contains("「選択」"));
        assert!(searched.ends_with("（探した場所：/a/golem、/b/golem）"));
        let set = not_found("golem", Some("/x/golem"), &[]);
        assert!(
            set.starts_with("error[A04002]: golem が設定の場所 /x/golem に見つかりません。"),
            "{set}"
        );
    }

    #[test]
    fn adr0189_i3_an_unknown_tool_carries_the_url() {
        assert!(unknown("nope").contains(crate::messages::INTERNAL_REPORT));
    }

    #[test]
    fn run_reports_a_program_that_cannot_start() {
        let d = testdir::fresh("nostart");
        assert!(run(&d.join("none"), &d, &[]).is_err());
    }
}
