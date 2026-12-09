//! A webview stuck on a lost GPU process (docs/adr/0226). Its page beats every
//! five seconds; a watchdog thread finds a visible webview that has been silent
//! for thirty seconds and ends, one step at a time, the GPU process and then
//! the content process, whose end reloads the webview (docs/adr/0187).
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// How long a webview is visible and silent before it counts as stopped.
pub const STALL: Duration = Duration::from_secs(30);
/// A longer gap between two watches, or an older record of the main thread, starts the judgment over.
pub const GAP: Duration = Duration::from_secs(5);
/// Ten minutes without an action put a webview's stage back to 0.
pub const STAGE_RESET: Duration = Duration::from_secs(600);
/// How often the watchdog looks.
pub const TICK: Duration = Duration::from_secs(1);
/// The end of the path of WebKit's GPU process.
pub const GPU_SUFFIX: &str = "com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU";
/// The end of the path of WebKit's content process.
pub const WEB_CONTENT_SUFFIX: &str =
    "com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent";

/// What the judgment remembers of one webview.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Watch {
    /// When the window became visible; `None` while it is not.
    pub visible_since: Option<Instant>,
    /// The last heartbeat of the page.
    pub last_beat: Option<Instant>,
    /// The last action taken on the webview.
    pub last_action: Option<Instant>,
    /// When the watchdog first found the webview.
    pub found: Instant,
}

/// Whether the webview stopped, and the next state. `previous` is the time of
/// the previous watch, `read_at` the time the main thread read the window.
pub fn judge(
    previous: Option<Instant>,
    read_at: Instant,
    watch: Watch,
    now: Instant,
    visible: bool,
) -> (bool, Watch) {
    let gap = |since: Instant| now.saturating_duration_since(since);
    let start_over = previous.is_some_and(|p| gap(p) > GAP) || gap(read_at) > GAP;
    let visible_since = match (visible, start_over) {
        (false, _) => None,
        (true, true) => Some(now),
        (true, false) => watch.visible_since.or(Some(now)),
    };
    let last_sign = [watch.last_beat, watch.last_action, Some(watch.found)]
        .into_iter()
        .flatten()
        .max()
        .unwrap_or(watch.found);
    let stopped = !start_over
        && visible_since.is_some_and(|since| gap(since) >= STALL)
        && gap(last_sign) >= STALL;
    (
        stopped,
        Watch {
            visible_since,
            ..watch
        },
    )
}

/// What to do to a stopped webview.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Gpu,
    WebContent,
    GiveUp,
    Nothing,
}

/// The action for the stage `stage`, and the next stage (the table of docs/adr/0226).
pub fn next_action(stage: u8, gpu_usable: bool) -> (Action, u8) {
    match (stage, gpu_usable) {
        (0, true) => (Action::Gpu, 1),
        (0, false) | (1, _) => (Action::WebContent, 2),
        (2, _) => (Action::WebContent, 3),
        (3, _) => (Action::GiveUp, 4),
        _ => (Action::Nothing, 4),
    }
}

/// The stage of a webview at `now`: back to 0 ten minutes after its last action.
pub fn stage_at(stage: u8, last_action: Option<Instant>, now: Instant) -> u8 {
    match last_action {
        Some(at) if now.saturating_duration_since(at) >= STAGE_RESET => 0,
        _ => stage,
    }
}

/// The kind of WebKit process an action ends.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Process {
    Gpu,
    WebContent,
}

/// Whether `path` is the executable of the WebKit process `process`.
pub fn path_is(path: &str, process: Process) -> bool {
    path.ends_with(match process {
        Process::Gpu => GPU_SUFFIX,
        Process::WebContent => WEB_CONTENT_SUFFIX,
    })
}

/// The path of the executable of the process `pid` (`proc_pidpath`).
#[cfg(target_os = "macos")]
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

#[cfg(not(target_os = "macos"))]
pub fn executable_path(_pid: i32) -> Option<String> {
    None
}

/// Whether `SIGKILL` may go to `pid`: its executable is the WebKit process `process`.
pub fn may_kill(pid: i32, process: Process) -> bool {
    pid > 0 && executable_path(pid).is_some_and(|path| path_is(&path, process))
}

/// Whether a `SIGKILL` went out.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sent {
    Yes,
    /// `kill` failed with this error number.
    Failed(i32),
    /// Nothing was sent: no PID, or the process is not the WebKit process.
    No,
}

/// One action taken, as the log tells it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Report {
    Gpu { pid: i32, sent: Sent },
    WebContent { pid: Option<i32>, sent: Sent },
    GiveUp,
}

/// The log line of an action: the webview's name, the time in seconds since
/// the UNIX epoch, the action, and for `gpu` and `webcontent` the PID and
/// whether `SIGKILL` went out.
pub fn log_line(label: &str, at: SystemTime, report: &Report) -> String {
    let seconds = at
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0);
    let head =
        format!("aleph: the webview {label:?} stopped answering at {seconds:.3} (UNIX time)");
    let sent = |sent: &Sent| match sent {
        Sent::Yes => "sent".to_owned(),
        Sent::Failed(errno) => format!("not sent (errno {errno})"),
        Sent::No => "not sent (not the WebKit process)".to_owned(),
    };
    match report {
        Report::Gpu { pid, sent: s } => {
            format!("{head}; action gpu: SIGKILL to PID {pid} {}", sent(s))
        }
        Report::WebContent {
            pid: Some(pid),
            sent: s,
        } => {
            format!(
                "{head}; action webcontent: SIGKILL to PID {pid} {}",
                sent(s)
            )
        }
        Report::WebContent { pid: None, .. } => {
            format!("{head}; action webcontent: no PID of the content process, nothing sent")
        }
        Report::GiveUp => format!("{head}; action give up: nothing ended"),
    }
}

/// What the main thread read of one window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sight {
    pub visible: bool,
    pub gpu_pid: Option<i32>,
    pub web_pid: Option<i32>,
    pub read_at: Instant,
}

/// The records shared by the heartbeat command, the main thread and the watchdog.
#[derive(Default)]
pub struct Stall(Mutex<Records>);

#[derive(Default, Clone)]
pub struct Records {
    pub beats: HashMap<String, Instant>,
    pub sights: HashMap<String, Sight>,
}

impl Stall {
    /// Remembers a heartbeat of the webview `label`.
    pub fn beat(&self, label: &str, at: Instant) {
        if let Ok(mut records) = self.0.lock() {
            records.beats.insert(label.to_owned(), at);
        }
    }

    /// Remembers what the main thread read; a GPU PID that is missing keeps the one before.
    pub fn see(&self, label: &str, sight: Sight) {
        if let Ok(mut records) = self.0.lock() {
            let gpu_pid = sight
                .gpu_pid
                .or_else(|| records.sights.get(label).and_then(|s| s.gpu_pid));
            records
                .sights
                .insert(label.to_owned(), Sight { gpu_pid, ..sight });
        }
    }

    /// The records of the webviews `open`; those of the others are forgotten.
    pub fn records(&self, open: &[String]) -> Records {
        self.0
            .lock()
            .map(|mut records| {
                records.beats.retain(|label, _| open.contains(label));
                records.sights.retain(|label, _| open.contains(label));
                records.clone()
            })
            .unwrap_or_default()
    }
}

/// The page's heartbeat (docs/adr/0226).
#[tauri::command]
pub fn webview_heartbeat(webview: tauri::Webview, stall: tauri::State<'_, Stall>) {
    stall.beat(webview.label(), Instant::now());
}

/// What the watchdog keeps of one webview.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Entry {
    pub watch: Watch,
    pub stage: u8,
}

/// What the watchdog keeps between two watches.
#[derive(Clone, Debug, Default)]
pub struct Ward {
    pub previous: Option<Instant>,
    pub entries: HashMap<String, Entry>,
    /// The GPU PIDs already sent `SIGKILL`; never sent again.
    pub killed: HashSet<i32>,
}

/// An action to carry out.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    Gpu(i32),
    WebContent(Option<i32>),
    GiveUp,
}

/// One watch at `now` of the webviews `open`: the next ward and the actions to
/// take. `gpu_usable` says whether a GPU PID is WebKit's GPU process.
pub fn tick(
    ward: Ward,
    now: Instant,
    open: &[String],
    records: &Records,
    gpu_usable: impl Fn(i32) -> bool,
) -> (Ward, Vec<(String, Step)>) {
    let Ward {
        previous,
        entries,
        killed,
    } = ward;
    let (entries, killed, steps) = open.iter().fold(
        (HashMap::new(), killed, Vec::new()),
        |(mut kept, mut killed, mut steps), label| {
            let entry = entries.get(label).copied().unwrap_or(Entry {
                watch: Watch {
                    visible_since: None,
                    last_beat: None,
                    last_action: None,
                    found: now,
                },
                stage: 0,
            });
            let sight = records.sights.get(label).copied();
            let watch = Watch {
                last_beat: records.beats.get(label).copied().or(entry.watch.last_beat),
                ..entry.watch
            };
            let (visible, read_at) = sight.map_or((false, now), |s| (s.visible, s.read_at));
            let (stopped, watch) = judge(previous, read_at, watch, now, visible);
            let stage = stage_at(entry.stage, watch.last_action, now);
            let gpu = sight
                .and_then(|s| s.gpu_pid)
                .filter(|pid| !killed.contains(pid) && gpu_usable(*pid));
            let (action, next) = if stopped {
                next_action(stage, gpu.is_some())
            } else {
                (Action::Nothing, stage)
            };
            let step = match (action, gpu) {
                (Action::Gpu, Some(pid)) => Some(Step::Gpu(pid)),
                (Action::WebContent, _) => Some(Step::WebContent(sight.and_then(|s| s.web_pid))),
                (Action::GiveUp, _) => Some(Step::GiveUp),
                _ => None,
            };
            let entry = match step {
                Some(step) => {
                    if let Step::Gpu(pid) = step {
                        killed.insert(pid);
                    }
                    steps.push((label.clone(), step));
                    Entry {
                        watch: Watch {
                            last_action: Some(now),
                            ..watch
                        },
                        stage: next,
                    }
                }
                None => Entry { watch, stage },
            };
            kept.insert(label.clone(), entry);
            (kept, killed, steps)
        },
    );
    (
        Ward {
            previous: Some(now),
            entries,
            killed,
        },
        steps,
    )
}

/// Sends `SIGKILL` to `pid` if it is the WebKit process `process`.
pub fn kill_checked(pid: i32, process: Process) -> Sent {
    if !may_kill(pid, process) {
        return Sent::No;
    }
    // SAFETY: kill(2) with a positive PID of a WebKit process checked just above
    match unsafe { libc::kill(pid, libc::SIGKILL) } {
        0 => Sent::Yes,
        _ => Sent::Failed(std::io::Error::last_os_error().raw_os_error().unwrap_or(0)),
    }
}

/// Carries out a step and tells it as the log does.
pub fn carry_out(step: Step) -> Report {
    match step {
        Step::Gpu(pid) => Report::Gpu {
            pid,
            sent: kill_checked(pid, Process::Gpu),
        },
        Step::WebContent(pid) => Report::WebContent {
            pid,
            sent: pid.map_or(Sent::No, |pid| kill_checked(pid, Process::WebContent)),
        },
        Step::GiveUp => Report::GiveUp,
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{Sight, Stall};
    use objc2::runtime::{AnyObject, MessageReceiver, Sel};
    use objc2::{msg_send, sel};
    use objc2_app_kit::{NSWindow, NSWindowOcclusionState};
    use std::ffi::c_void;
    use std::time::Instant;
    use tauri::Manager;

    /// A PID that a private method of the WKWebView returns; none when the
    /// method is missing (`respondsToSelector:`) or returns 0.
    fn pid_of(view: &AnyObject, method: Sel) -> Option<i32> {
        // SAFETY: respondsToSelector: is NSObject's
        let present: bool = unsafe { msg_send![view, respondsToSelector: method] };
        present
            // SAFETY: the method is present, takes no argument and returns a pid_t
            .then(|| unsafe { view.send_message::<(), libc::pid_t>(method, ()) })
            .filter(|pid| *pid > 0)
    }

    /// What the main thread reads of a window and its WKWebView.
    ///
    /// # Safety
    /// On the main thread, with the window's NSWindow and WKWebView (or null).
    unsafe fn read(ns_window: *mut c_void, wk_webview: *mut c_void) -> Sight {
        let window = unsafe { (ns_window as *const NSWindow).as_ref() };
        let view = unsafe { (wk_webview as *const AnyObject).as_ref() };
        let visible = window.is_some_and(|w| {
            w.occlusionState().contains(NSWindowOcclusionState::Visible) && !w.isMiniaturized()
        });
        Sight {
            visible,
            gpu_pid: view.and_then(|v| pid_of(v, sel!(_gpuProcessIdentifier))),
            web_pid: view.and_then(|v| pid_of(v, sel!(_webProcessIdentifier))),
            read_at: Instant::now(),
        }
    }

    /// Asks the main thread to read the webview, without waiting for it.
    fn ask(app: &tauri::AppHandle, label: String, webview: &tauri::WebviewWindow) {
        let app = app.clone();
        let _ = webview.with_webview(move |platform| {
            // SAFETY: with_webview runs this on the main thread with the webview's own objects
            let sight = unsafe { read(platform.ns_window(), platform.inner()) };
            app.state::<Stall>().see(&label, sight);
        });
    }

    /// Starts the watchdog thread (docs/adr/0226).
    pub fn watch(app: tauri::AppHandle) {
        std::thread::spawn(move || {
            std::iter::successors(Some(super::Ward::default()), |ward| {
                std::thread::sleep(super::TICK);
                let now = Instant::now();
                let webviews = app.webview_windows();
                let open: Vec<String> = webviews.keys().cloned().collect();
                let records = app.state::<Stall>().records(&open);
                let (next, steps) = super::tick(ward.clone(), now, &open, &records, |pid| {
                    super::may_kill(pid, super::Process::Gpu)
                });
                steps.into_iter().for_each(|(label, step)| {
                    let report = super::carry_out(step);
                    eprintln!(
                        "{}",
                        super::log_line(&label, std::time::SystemTime::now(), &report)
                    );
                });
                webviews
                    .into_iter()
                    .for_each(|(label, webview)| ask(&app, label, &webview));
                Some(next)
            })
            .for_each(drop);
        });
    }
}

/// Starts the watchdog thread (macOS only; docs/adr/0226).
#[cfg(target_os = "macos")]
pub fn watch(app: tauri::AppHandle) {
    mac::watch(app)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Instant {
        Instant::now()
    }

    /// `now` an hour after `base`, so that going back never leaves the clock.
    fn clock(base: Instant) -> impl Fn(f64) -> Instant {
        move |ago: f64| base + Duration::from_secs(3600) - Duration::from_secs_f64(ago)
    }

    /// A webview visible for `visible` seconds whose last sign was `quiet` seconds ago.
    fn stalled(visible: f64, quiet: f64) -> bool {
        let t = clock(base());
        let watch = Watch {
            visible_since: Some(t(visible)),
            last_beat: Some(t(quiet)),
            last_action: None,
            found: t(3000.0),
        };
        judge(Some(t(1.0)), t(1.0), watch, t(0.0), true).0
    }

    #[test]
    fn adr0226_i1_not_visible_long_enough() {
        assert!(!stalled(0.0, 600.0));
        assert!(!stalled(29.9, 60.0));
    }

    #[test]
    fn adr0226_i1_not_silent_long_enough() {
        assert!(!stalled(60.0, 29.9));
    }

    #[test]
    fn adr0226_i1_an_action_29_9_seconds_ago_counts_as_a_sign() {
        let t = clock(base());
        let watch = Watch {
            visible_since: Some(t(60.0)),
            last_beat: Some(t(120.0)),
            last_action: Some(t(29.9)),
            found: t(600.0),
        };
        assert!(!judge(Some(t(1.0)), t(1.0), watch, t(0.0), true).0);
    }

    #[test]
    fn adr0226_i1_a_hidden_window_is_not_stopped() {
        let t = clock(base());
        let watch = Watch {
            visible_since: Some(t(600.0)),
            last_beat: Some(t(600.0)),
            last_action: None,
            found: t(600.0),
        };
        let (stopped, next) = judge(Some(t(1.0)), t(1.0), watch, t(0.0), false);
        assert!(!stopped);
        assert_eq!(next.visible_since, None);
    }

    #[test]
    fn adr0226_i2_visible_and_silent_for_30_seconds() {
        assert!(stalled(30.0, 30.0));
    }

    #[test]
    fn adr0226_i2_no_heartbeat_yet_counts_from_when_it_was_found() {
        let t = clock(base());
        let watch = Watch {
            visible_since: Some(t(30.0)),
            last_beat: None,
            last_action: None,
            found: t(30.0),
        };
        assert!(judge(Some(t(1.0)), t(1.0), watch, t(0.0), true).0);
    }

    #[test]
    fn adr0226_i2_30_seconds_after_an_action() {
        let t = clock(base());
        let watch = Watch {
            visible_since: Some(t(60.0)),
            last_beat: Some(t(120.0)),
            last_action: Some(t(30.0)),
            found: t(600.0),
        };
        assert!(judge(Some(t(1.0)), t(1.0), watch, t(0.0), true).0);
    }

    #[test]
    fn adr0226_i2_i3_a_gap_of_5_seconds_keeps_the_judgment() {
        let t = clock(base());
        let watch = Watch {
            visible_since: Some(t(60.0)),
            last_beat: Some(t(60.0)),
            last_action: None,
            found: t(600.0),
        };
        assert!(judge(Some(t(5.0)), t(5.0), watch, t(0.0), true).0);
    }

    #[test]
    fn adr0226_i3_a_gap_of_5_1_seconds_starts_over() {
        let t = clock(base());
        let watch = Watch {
            visible_since: Some(t(60.0)),
            last_beat: Some(t(60.0)),
            last_action: None,
            found: t(600.0),
        };
        let (stopped, next) = judge(Some(t(5.1)), t(1.0), watch, t(0.0), true);
        assert!(!stopped);
        assert_eq!(next.visible_since, Some(t(0.0)));
    }

    #[test]
    fn adr0226_i3_a_record_of_the_main_thread_5_1_seconds_old_starts_over() {
        let t = clock(base());
        let watch = Watch {
            visible_since: Some(t(60.0)),
            last_beat: Some(t(60.0)),
            last_action: None,
            found: t(600.0),
        };
        let (stopped, next) = judge(Some(t(1.0)), t(5.1), watch, t(0.0), true);
        assert!(!stopped);
        assert_eq!(next.visible_since, Some(t(0.0)));
    }

    #[test]
    fn adr0226_i3_becoming_visible_starts_counting() {
        let t = clock(base());
        let watch = Watch {
            visible_since: None,
            last_beat: None,
            last_action: None,
            found: t(600.0),
        };
        let (stopped, next) = judge(Some(t(1.0)), t(1.0), watch, t(0.0), true);
        assert!(!stopped);
        assert_eq!(next.visible_since, Some(t(0.0)));
    }

    #[test]
    fn adr0226_i4_the_table_of_actions() {
        assert_eq!(next_action(0, true), (Action::Gpu, 1));
        assert_eq!(next_action(0, false), (Action::WebContent, 2));
        assert_eq!(next_action(1, true), (Action::WebContent, 2));
        assert_eq!(next_action(1, false), (Action::WebContent, 2));
        assert_eq!(next_action(2, true), (Action::WebContent, 3));
        assert_eq!(next_action(2, false), (Action::WebContent, 3));
        assert_eq!(next_action(3, true), (Action::GiveUp, 4));
        assert_eq!(next_action(3, false), (Action::GiveUp, 4));
        assert_eq!(next_action(4, true), (Action::Nothing, 4));
        assert_eq!(next_action(4, false), (Action::Nothing, 4));
    }

    #[test]
    fn adr0226_i5_the_stage_is_kept_for_9_minutes_59_seconds() {
        let t = clock(base());
        assert_eq!(stage_at(2, Some(t(599.0)), t(0.0)), 2);
    }

    #[test]
    fn adr0226_i5_the_stage_is_0_after_10_minutes() {
        let t = clock(base());
        assert_eq!(stage_at(2, Some(t(600.0)), t(0.0)), 0);
        assert_eq!(stage_at(4, Some(t(1200.0)), t(0.0)), 0);
    }

    #[test]
    fn adr0226_i6_the_paths_of_the_webkit_processes() {
        let root = "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/";
        let gpu = format!("{root}{GPU_SUFFIX}");
        let web = format!("{root}{WEB_CONTENT_SUFFIX}");
        assert!(path_is(&gpu, Process::Gpu));
        assert!(!path_is(&web, Process::Gpu));
        assert!(path_is(&web, Process::WebContent));
        assert!(!path_is(&gpu, Process::WebContent));
        assert!(!path_is("/usr/bin/true", Process::WebContent));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn adr0226_i6_the_test_process_itself_is_not_killed() {
        let me = std::process::id() as i32;
        assert!(executable_path(me).is_some());
        assert!(!may_kill(me, Process::WebContent));
        assert!(!may_kill(me, Process::Gpu));
    }

    #[test]
    fn adr0226_i6_a_process_without_a_path_is_not_killed() {
        assert_eq!(executable_path(i32::MAX), None);
        assert!(!may_kill(i32::MAX, Process::Gpu));
        assert!(!may_kill(i32::MAX, Process::WebContent));
        assert!(!may_kill(0, Process::Gpu));
        assert!(!may_kill(-1, Process::WebContent));
    }

    fn at() -> SystemTime {
        UNIX_EPOCH + Duration::from_millis(1_700_000_000_250)
    }

    #[test]
    fn adr0226_i7_the_line_of_gpu() {
        let line = log_line(
            "main",
            at(),
            &Report::Gpu {
                pid: 123,
                sent: Sent::Yes,
            },
        );
        assert!(line.contains("\"main\""), "{line}");
        assert!(line.contains("1700000000.250"), "{line}");
        assert!(line.contains("action gpu"), "{line}");
        assert!(line.contains("PID 123"), "{line}");
        assert!(line.ends_with(" sent"), "{line}");
    }

    #[test]
    fn adr0226_i7_the_line_of_webcontent_that_failed() {
        let line = log_line(
            "pages-1",
            at(),
            &Report::WebContent {
                pid: Some(456),
                sent: Sent::Failed(1),
            },
        );
        assert!(line.contains("\"pages-1\""), "{line}");
        assert!(line.contains("1700000000.250"), "{line}");
        assert!(line.contains("action webcontent"), "{line}");
        assert!(line.contains("PID 456"), "{line}");
        assert!(line.contains("errno 1"), "{line}");
    }

    #[test]
    fn adr0226_i7_the_line_of_give_up_has_no_pid() {
        let line = log_line("main", at(), &Report::GiveUp);
        assert!(line.contains("\"main\""), "{line}");
        assert!(line.contains("1700000000.250"), "{line}");
        assert!(line.contains("action give up"), "{line}");
        assert!(!line.contains("PID"), "{line}");
    }

    /// Two visible webviews silent for a minute, sharing the GPU process 77.
    fn two_stopped(t: &impl Fn(f64) -> Instant) -> (Ward, Records, Vec<String>) {
        let open = vec!["main".to_owned(), "pages-1".to_owned()];
        let sight = |web| Sight {
            visible: true,
            gpu_pid: Some(77),
            web_pid: Some(web),
            read_at: t(1.0),
        };
        let entry = Entry {
            watch: Watch {
                visible_since: Some(t(60.0)),
                last_beat: Some(t(60.0)),
                last_action: None,
                found: t(600.0),
            },
            stage: 0,
        };
        let ward = Ward {
            previous: Some(t(1.0)),
            entries: open.iter().map(|l| (l.clone(), entry)).collect(),
            killed: HashSet::new(),
        };
        let records = Records {
            beats: HashMap::new(),
            sights: [("main", sight(10)), ("pages-1", sight(11))]
                .into_iter()
                .map(|(l, s)| (l.to_owned(), s))
                .collect(),
        };
        (ward, records, open)
    }

    #[test]
    fn adr0226_i4_a_shared_gpu_pid_is_sent_sigkill_once() {
        let t = clock(base());
        let (ward, records, open) = two_stopped(&t);
        let (ward, steps) = tick(ward, t(0.0), &open, &records, |_| true);
        assert_eq!(
            steps,
            vec![
                ("main".to_owned(), Step::Gpu(77)),
                ("pages-1".to_owned(), Step::WebContent(Some(11))),
            ]
        );
        assert_eq!(ward.entries["main"].stage, 1);
        assert_eq!(ward.entries["pages-1"].stage, 2);
        assert_eq!(ward.entries["main"].watch.last_action, Some(t(0.0)));
    }

    #[test]
    fn adr0226_i4_a_gpu_pid_that_is_not_the_gpu_process_is_not_usable() {
        let t = clock(base());
        let (ward, records, open) = two_stopped(&t);
        let (_, steps) = tick(ward, t(0.0), &open, &records, |_| false);
        assert_eq!(
            steps,
            vec![
                ("main".to_owned(), Step::WebContent(Some(10))),
                ("pages-1".to_owned(), Step::WebContent(Some(11))),
            ]
        );
    }

    #[test]
    fn tick_forgets_a_closed_webview() {
        let t = clock(base());
        let (ward, records, _) = two_stopped(&t);
        let (ward, _) = tick(ward, t(0.0), &["main".to_owned()], &records, |_| true);
        assert_eq!(ward.entries.keys().collect::<Vec<_>>(), vec!["main"]);
        assert_eq!(ward.previous, Some(t(0.0)));
    }
}
