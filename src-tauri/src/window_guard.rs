//! Which window may call a command, judged by its labels, and the random IDs
//! of plugin channels and grants (docs/adr/0222).
use crate::R;
use std::fs::File;
use std::io::Read;
use tauri::Webview;

const MAIN: &str = "main";
const LIBRARY: &str = "library";
const REFUSED: &str = "このコマンドはメイン画面が中継するメッセージ専用です";

/// The windows a command accepts.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Callers {
    /// The main window only.
    Main,
    /// The main window or the library window.
    MainOrLibrary,
}

/// Whether a WebView labelled `webview` in a window labelled `window` may call
/// a command that accepts `callers`. Both labels must name the same window.
pub(crate) fn admit(callers: Callers, webview: &str, window: &str) -> R<()> {
    let is = |label: &str| webview == label && window == label;
    let admitted = match callers {
        Callers::Main => is(MAIN),
        Callers::MainOrLibrary => is(MAIN) || is(LIBRARY),
    };
    if admitted {
        Ok(())
    } else {
        Err(REFUSED.into())
    }
}

/// `assistant_ask` checks the window only when the question has a reference.
pub(crate) fn admit_ask(referenced: bool, webview: &str, window: &str) -> R<()> {
    if referenced {
        admit(Callers::Main, webview, window)
    } else {
        Ok(())
    }
}

/// The caller is the main window.
pub(crate) fn host(webview: &Webview) -> R<()> {
    admit(Callers::Main, webview.label(), webview.window().label())
}

/// The caller is the main window or the library window.
pub(crate) fn approval_manager(webview: &Webview) -> R<()> {
    admit(
        Callers::MainOrLibrary,
        webview.label(),
        webview.window().label(),
    )
}

/// The window check of `assistant_ask`.
pub(crate) fn ask(referenced: bool, webview: &Webview) -> R<()> {
    admit_ask(referenced, webview.label(), webview.window().label())
}

/// 128 random bits as lowercase hexadecimal.
pub(crate) fn id() -> R<String> {
    let mut random = [0u8; 16];
    File::open("/dev/urandom")
        .and_then(|mut source| source.read_exact(&mut random))
        .map_err(|e| format!("通信路の識別子を作れません：{e}"))?;
    Ok(random.iter().map(|byte| format!("{byte:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    const OTHERS: [(&str, &str); 6] = [
        ("library", "library"),
        ("plot-1", "plot-1"),
        ("tab-1", "tab-1"),
        ("main", "library"),
        ("library", "main"),
        ("main", "tab-1"),
    ];

    // plugin_session_open, plugin_session_close, plugin_sheet_access,
    // plugin_sheet_use, plugin_approval_prompt, plugin_approval_reply and
    // assistant_project_source check the caller with Callers::Main before
    // they change anything.
    #[test]
    fn adr0222_i5_main_only_commands_refuse_every_other_window() {
        assert!(admit(Callers::Main, "main", "main").is_ok());
        for (webview, window) in OTHERS {
            assert!(
                admit(Callers::Main, webview, window).is_err(),
                "{webview} in {window}"
            );
        }
    }

    // plugin_approval_list and plugin_approval_forget.
    #[test]
    fn adr0222_i5_the_approval_list_and_forget_accept_main_and_library() {
        assert!(admit(Callers::MainOrLibrary, "main", "main").is_ok());
        assert!(admit(Callers::MainOrLibrary, "library", "library").is_ok());
        for (webview, window) in OTHERS.iter().skip(1) {
            assert!(
                admit(Callers::MainOrLibrary, webview, window).is_err(),
                "{webview} in {window}"
            );
        }
    }

    #[test]
    fn adr0222_i5_assistant_ask_checks_the_window_only_with_a_reference() {
        assert!(admit_ask(true, "main", "main").is_ok());
        for (webview, window) in OTHERS {
            assert!(admit_ask(true, webview, window).is_err());
            assert!(admit_ask(false, webview, window).is_ok());
        }
    }

    #[test]
    fn ids_are_random_hex() {
        let (a, b) = (id().unwrap(), id().unwrap());
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }
}
