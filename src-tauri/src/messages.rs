//! The shape of the error and warning texts (docs/adr/0189): what happened, then
//! what to do next. app/messages.ts keeps the same two helpers for the webview.

/// The next step of a text about Aleph's own inconsistency (ADR 0189 I3).
pub const INTERNAL_REPORT: &str =
    "Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。";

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0189_i2_the_lower_text_follows_alephs_in_parentheses() {
        assert_eq!(
            with_cause("読めません。確かめてください", "permission denied"),
            "読めません。確かめてください（permission denied）"
        );
        assert_eq!(with_cause("読めません", " "), "読めません");
    }

    #[test]
    fn adr0189_i3_an_inconsistency_carries_the_url_to_report() {
        assert_eq!(
            internal("Git をロックできません"),
            "Git をロックできません。Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。"
        );
    }
}
