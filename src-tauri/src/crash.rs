//! A webview's content process that crashed (docs/adr/0187): the webview is
//! reloaded, and its window asks once at start whether it came back from one.
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// The labels of the webviews reloaded after a crash and not yet asked about it.
#[derive(Default)]
pub struct Crashed(Mutex<HashSet<String>>);

impl Crashed {
    /// Remembers that the webview `label` crashed.
    #[cfg_attr(
        not(target_os = "macos"),
        allow(
            dead_code,
            reason = "only WebKit on macOS tells of a crash (docs/adr/0187)"
        )
    )]
    pub fn record(&self, label: &str) {
        if let Ok(mut labels) = self.0.lock() {
            labels.insert(label.to_owned());
        }
    }

    /// Whether the webview `label` crashed just before; forgets it.
    pub fn take(&self, label: &str) -> bool {
        self.0
            .lock()
            .map(|mut labels| labels.remove(label))
            .unwrap_or(false)
    }
}

/// The log line of a crash: the window's label and the time in seconds since the UNIX epoch.
#[cfg_attr(
    not(target_os = "macos"),
    allow(
        dead_code,
        reason = "only WebKit on macOS tells of a crash (docs/adr/0187)"
    )
)]
pub fn log_line(label: &str, at: SystemTime) -> String {
    let seconds = at
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0);
    format!("aleph: the webview of the window {label:?} stopped at {seconds:.3} (UNIX time); reloading it")
}

/// What the page asks at start: whether its webview was reloaded after a crash.
#[tauri::command]
pub fn webview_crashed(webview: tauri::Webview, crashed: tauri::State<'_, Crashed>) -> bool {
    crashed.take(webview.label())
}

/// Called by Tauri when a webview's content process ends (macOS and iOS only).
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub fn on_terminate<R: tauri::Runtime>(webview: &tauri::Webview<R>) {
    use tauri::Manager;
    let label = webview.window().label().to_owned();
    eprintln!("{}", log_line(&label, SystemTime::now()));
    webview.state::<Crashed>().record(webview.label());
    let _ = webview.reload();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn adr0187_i4_only_the_crashed_webview_is_told_once() {
        let crashed = Crashed::default();
        crashed.record("pages-1");
        assert!(!crashed.take("main"));
        assert!(!crashed.take("plot-1"));
        assert!(crashed.take("pages-1"));
        assert!(!crashed.take("pages-1"));
    }

    #[test]
    fn adr0187_i4_two_crashes_before_asking_tell_once() {
        let crashed = Crashed::default();
        crashed.record("main");
        crashed.record("main");
        assert!(crashed.take("main"));
        assert!(!crashed.take("main"));
    }

    #[test]
    fn adr0187_i4_the_log_names_the_window_and_the_time() {
        let line = log_line(
            "pages-1",
            UNIX_EPOCH + Duration::from_millis(1_700_000_000_250),
        );
        assert!(line.contains("\"pages-1\""), "{line}");
        assert!(line.contains("1700000000.250"), "{line}");
    }
}
