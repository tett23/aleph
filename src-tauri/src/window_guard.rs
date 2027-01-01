//! Which window may call a command, judged by its labels, and the random IDs
//! of plugin channels and grants (docs/adr/0222).
use crate::messages::{internal, internal_with_cause};
use crate::R;
use tauri::Webview;

const MAIN: &str = "main";
const LIBRARY: &str = "library";

/// A command asked for by a window it is not for: the windows' command sets keep the screen from it.
fn refused(window: &str) -> String {
    internal(&format!(
        "error[A16001]: このウィンドウからは使えないコマンドを頼まれました。ウィンドウ：{window}"
    ))
}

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
        Err(refused(window))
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

/// Direct PDF text is available only to main and tab/sheet windows (root ADR 0358).
pub(crate) fn pdf_text(webview: &Webview) -> R<()> {
    let label = webview.label();
    if label == webview.window().label()
        && (label == MAIN || label.starts_with("tab-") || label.starts_with("sheet-"))
    {
        Ok(())
    } else {
        Err(refused(label))
    }
}

/// The caller is the main window or the library window.
pub(crate) fn approval_manager(webview: &Webview) -> R<()> {
    admit(
        Callers::MainOrLibrary,
        webview.label(),
        webview.window().label(),
    )
}

/// Whether the window named `label` shows the library: the main window's tab or its own window.
pub(crate) fn library(label: &str) -> R<()> {
    match label {
        MAIN | LIBRARY => Ok(()),
        _ => Err(refused(label)),
    }
}

/// The window check of `assistant_ask`.
pub(crate) fn ask(referenced: bool, webview: &Webview) -> R<()> {
    admit_ask(referenced, webview.label(), webview.window().label())
}

/// 128 random bits as lowercase hexadecimal.
pub(crate) fn id() -> R<String> {
    let mut random = [0u8; 16];
    crate::platform::random_bytes(&mut random).map_err(|e| {
        internal_with_cause(
            "error[A16002]: プラグインの通信路の識別子を作れませんでした",
            e,
        )
    })?;
    Ok(random.iter().map(|byte| format!("{byte:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0189_i3_a_command_from_a_window_it_is_not_for_carries_the_url_to_report() {
        let error = admit(Callers::Main, "tab-1", "tab-1").unwrap_err();
        assert!(
            error
                .starts_with("error[A16001]: このウィンドウからは使えないコマンドを頼まれました。"),
            "{error}"
        );
        assert!(error.contains(crate::messages::INTERNAL_REPORT), "{error}");
        assert!(library("tab-1")
            .unwrap_err()
            .contains(crate::messages::INTERNAL_REPORT));
        assert!(library("main").is_ok() && library("library").is_ok());
    }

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
