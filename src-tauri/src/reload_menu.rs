//! The Window menu's 画面を再読み込み (docs/adr/0135): the item is in every build,
//! ⌘R is bound only in the development build, and the item can be chosen only
//! while the main window exists. The page saves first and reloads itself.

/// The menu item's id.
pub const ID: &str = "reload-main";
/// The event the main window's page hears when the item is chosen.
pub const EVENT: &str = "aleph:reload";

/// What the menu item is made of.
#[derive(Debug, PartialEq, Eq)]
pub struct Spec {
    pub id: &'static str,
    pub label: &'static str,
    pub enabled: bool,
    pub accelerator: Option<&'static str>,
}

/// The item for a build (`debug`: the development build) and whether the main window exists.
pub fn spec(debug: bool, main_exists: bool) -> Spec {
    Spec {
        id: ID,
        label: "画面を再読み込み", // ADR 0189: not an error text
        enabled: main_exists,
        accelerator: debug.then_some("CmdOrCtrl+R"),
    }
}

/// The windows that hear [`EVENT`] among the open windows `labels`: the main window only, so
/// the library and sheet windows never reload with it (docs/adr/0135 I4).
pub fn targets<'a>(labels: impl IntoIterator<Item = &'a str>) -> Vec<&'a str> {
    labels
        .into_iter()
        .filter(|label| *label == "main")
        .collect()
}

/// The item held so that it can be greyed out when the main window goes.
pub struct Item(pub tauri::menu::MenuItem<tauri::Wry>);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0135_i4_the_reload_reaches_the_main_window_only() {
        assert_eq!(targets(["library", "main", "sheet-1"]), vec!["main"]);
        assert_eq!(targets(["main"]), vec!["main"]);
        assert!(targets(["library", "sheet-1"]).is_empty());
        assert!(targets([]).is_empty());
    }

    #[test]
    fn adr0135_i1_the_development_build_has_the_item_on_cmd_r() {
        assert_eq!(
            spec(true, true),
            Spec {
                id: "reload-main",
                label: "画面を再読み込み",
                enabled: true,
                accelerator: Some("CmdOrCtrl+R"),
            }
        );
    }

    #[test]
    fn adr0135_i1_the_release_build_has_the_item_without_a_key() {
        assert_eq!(
            spec(false, true),
            Spec {
                id: "reload-main",
                label: "画面を再読み込み",
                enabled: true,
                accelerator: None,
            }
        );
    }

    #[test]
    fn adr0135_i1_the_item_cannot_be_chosen_without_the_main_window() {
        assert!(!spec(true, false).enabled);
        assert!(!spec(false, false).enabled);
    }
}
