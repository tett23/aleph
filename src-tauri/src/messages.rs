//! The shape of the error and warning texts (docs/adr/0189): what happened, then
//! what to do next. app/messages.ts keeps the same two helpers for the webview.

/// The next step of a text about Aleph's own inconsistency (ADR 0189 I3).
pub const INTERNAL_REPORT: &str =
    "Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。"; // ADR 0376: no code

/// A text about Aleph's own inconsistency: what happened, then where to report it.
pub fn internal(what: &str) -> String {
    format!("{what}。{INTERNAL_REPORT}")
}

/// Aleph's text with the lower layer's text after it in parentheses, never the
/// lower text alone (ADR 0189 I2).
pub fn with_cause(message: &str, cause: impl std::fmt::Display) -> String {
    let cause = cause.to_string();
    match cause.trim() {
        "" => message.to_owned(),
        text => format!("{message}（{text}）"),
    }
}

/// `internal` with the lower layer's text after it.
pub fn internal_with_cause(what: &str, cause: impl std::fmt::Display) -> String {
    with_cause(&internal(what), cause)
}

/// A lock another thread left poisoned when it panicked.
pub fn locked(cause: impl std::fmt::Display) -> String {
    internal_with_cause("error[A18001]: Aleph の内部の状態を読めませんでした", cause)
}

/// Work on another thread that stopped before it answered.
pub fn stopped(cause: impl std::fmt::Display) -> String {
    internal_with_cause(
        "error[A18002]: Aleph の裏の処理が、答えを返す前に止まりました",
        cause,
    )
}

/// Work that could not be handed to the main thread, which AppKit needs.
pub fn main_thread(cause: impl std::fmt::Display) -> String {
    internal_with_cause(
        "error[A18003]: メインスレッドに処理を渡せませんでした",
        cause,
    )
}

/// A file dialog that answered with an item that is not a path.
pub fn not_a_path(cause: impl std::fmt::Display) -> String {
    internal_with_cause(
        "error[A18004]: ファイルを選ぶダイアログが、パスでない項目を返しました",
        cause,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0189_i2_i3_a_lock_or_a_thread_that_stopped_carries_the_url_and_the_lower_text() {
        for (text, cause) in [
            (locked("poisoned"), "poisoned"),
            (stopped("cancelled"), "cancelled"),
            (main_thread("closed"), "closed"),
            (not_a_path("file:"), "file:"),
        ] {
            assert!(text.contains(INTERNAL_REPORT), "{text}");
            assert!(text.ends_with(&format!("（{cause}）")), "{text}");
        }
    }

    #[test]
    fn adr0189_i2_the_lower_text_follows_alephs_in_parentheses() {
        assert_eq!(
            with_cause("読めません。確かめてください", "permission denied"),
            "読めません。確かめてください（permission denied）"
        );
        assert_eq!(with_cause("読めません", " "), "読めません");
    }

    #[test]
    fn adr0376_i5_alephs_code_comes_first_and_the_reason_keeps_its_codes() {
        let outer = "error[A03005]: 起動できませんでした。確かめてください";
        assert_eq!(with_cause(outer, ""), outer);
        assert_eq!(
            with_cause(outer, "No such file or directory"),
            format!("{outer}（No such file or directory）")
        );
        let golem = "a.gm:3:1: error[G02022]: 壊れた式\nb.gm:1:1: error[G01017]: 閉じていない";
        assert_eq!(with_cause(outer, golem), format!("{outer}（{golem}）"));
        assert!(internal("error[A03006]: 開けません").starts_with("error[A03006]: 開けません。"));
    }

    #[test]
    fn adr0189_i3_an_inconsistency_carries_the_url_to_report() {
        assert_eq!(
            internal("Git をロックできません"),
            "Git をロックできません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。"
        );
    }
}
