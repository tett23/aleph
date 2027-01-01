//! The texts of Aleph's own folders and settings (docs/adr/0189).

use crate::messages::{internal_with_cause, with_cause};
use std::fmt::Display;

/// The folder of the settings (and the plugins) could not be found or made.
pub fn config_dir_failed(cause: impl Display) -> String {
    with_cause(
        "error[A17001]: Aleph の設定のフォルダを用意できませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度操作してください",
        cause,
    )
}

/// The folder of the cache could not be found or made.
pub fn cache_dir_failed(cause: impl Display) -> String {
    with_cause(
        "error[A17002]: Aleph のキャッシュのフォルダを用意できませんでした。~/Library/Caches に書けるかと空き容量を確かめてから、もう一度操作してください",
        cause,
    )
}

/// The settings could not be written.
pub fn not_saved(cause: impl Display) -> String {
    with_cause(
        "error[A17003]: 設定を保存できませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度設定を変えてください",
        cause,
    )
}

/// The settings Aleph keeps could not be written as JSON.
pub fn not_json(cause: impl Display) -> String {
    internal_with_cause("error[A17004]: 設定を JSON にできませんでした", cause)
}

/// The screen sent settings that are not JSON.
pub fn from_screen(cause: impl Display) -> String {
    internal_with_cause(
        "error[A17005]: 画面から届いた設定を JSON として読めませんでした",
        cause,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messages::INTERNAL_REPORT;

    #[test]
    fn adr0189_i1_i2_settings_not_saved_say_where_to_make_room_and_put_the_os_text_after_it() {
        assert_eq!(
            not_saved("No space left on device"),
            "error[A17003]: 設定を保存できませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度設定を変えてください（No space left on device）"
        );
        assert!(config_dir_failed("denied").ends_with("（denied）"));
        assert!(cache_dir_failed("denied").ends_with("（denied）"));
    }

    #[test]
    fn adr0189_i3_settings_aleph_could_not_handle_carry_the_url_to_report() {
        assert!(from_screen("expected value").contains(INTERNAL_REPORT));
        assert!(not_json("key must be a string").contains(INTERNAL_REPORT));
    }
}
