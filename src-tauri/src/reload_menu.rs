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
        label: "画面を再読み込み",
        enabled: main_exists,
        accelerator: debug.then_some("CmdOrCtrl+R"),
    }
}

/// The item held so that it can be greyed out when the main window goes.
pub struct Item(pub tauri::menu::MenuItem<tauri::Wry>);

#[cfg(test)]
mod tests {
    use super::*;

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
