//! The paths Rust gives to the screen (docs/adr/0334): as they are on macOS; on Windows `C:/a/b` or
//! `//server/share/a`, the only separator the screen knows. The conversion looks at the text only, so
//! that it is tested on every OS. A path the screen gives back is used as it is.

use serde::ser::Error;
use serde::{Serialize, Serializer};
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// The screen's path of `path`; none when it would no longer name the file.
pub fn web_path(path: &Path) -> Option<String> {
    if !cfg!(windows) {
        return Some(path.to_string_lossy().into_owned());
    }
    let text = path.to_str()?;
    windows_web_path(text).or_else(|| windows_relative(text))
}

/// [`web_path`], or the text shown for a command that has one path to give.
pub fn shown(path: &Path) -> Result<String, String> {
    web_path(path).ok_or_else(|| refused(path))
}

/// The screen's path of a folder chosen as a workspace or the shared library. The root of a drive is
/// refused: the screen looks for what is under a folder with the folder's path and a `/`.
pub fn chosen_root(folder: &Path) -> Result<String, String> {
    let path = shown(folder)?;
    if cfg!(windows) && is_drive_root(&path) {
        return Err(drive_root(folder));
    }
    Ok(path)
}

fn refused(path: &Path) -> String {
    format!(
        "error[A05025]: {} は、Aleph で扱えない形のパスです。末尾が「.」か空白の名前と、CON などの Windows が予約した名前を変えるか、別の場所を選んでから、もう一度操作してください",
        path.display()
    )
}

fn drive_root(folder: &Path) -> String {
    format!(
        "error[A05026]: {} はドライブの直下のため、ワークスペースと共有ライブラリにできません。ドライブの中のフォルダを選んでください",
        folder.display()
    )
}

fn is_drive_root(path: &str) -> bool {
    matches!(path.as_bytes(), [drive, b':', b'/'] if drive.is_ascii_alphabetic())
}

/// An absolute Windows path as the screen's: `C:/…` with the drive in upper case, or `//server/share…`.
/// None for a path that would name another file, or none, once converted.
pub fn windows_web_path(path: &str) -> Option<String> {
    let verbatim = path.strip_prefix(r"\\?\");
    let text = verbatim.unwrap_or(path);
    // the verbatim form takes a / as a part of a name
    if verbatim.is_some() && text.contains('/') {
        return None;
    }
    let text = text.replace('\\', "/");
    let share = match verbatim {
        Some(_) => text
            .get(..4)
            .filter(|prefix| prefix.eq_ignore_ascii_case("UNC/"))
            .map(|_| &text[4..]),
        None => text.strip_prefix("//"),
    };
    let (root, rest) = match share {
        Some(share) => {
            let (server, rest) = share.split_once('/')?;
            let (name, rest) = rest.split_once('/').unwrap_or((rest, ""));
            if [server, name]
                .iter()
                .any(|part| part.is_empty() || *part == "?" || part.ends_with(['.', ' ']))
            {
                return None;
            }
            (format!("//{server}/{name}"), rest)
        }
        None => {
            let (drive, rest) = text.split_once(":/")?;
            let mut letters = drive.chars();
            let letter = letters.next().filter(char::is_ascii_alphabetic)?;
            if letters.next().is_some() {
                return None;
            }
            (format!("{}:", letter.to_ascii_uppercase()), rest)
        }
    };
    let names = windows_names(rest, verbatim.is_some())?;
    Some(match (names.is_empty(), share) {
        (true, Some(_)) => root,
        _ => format!("{root}/{names}"),
    })
}

/// A relative Windows path, as one inside a project, with `/`; none for `\a`, `C:a` and the like.
fn windows_relative(path: &str) -> Option<String> {
    let text = path.replace('\\', "/");
    let drive = text.as_bytes().get(1) == Some(&b':');
    if text.starts_with('/') || drive {
        return None;
    }
    windows_names(&text, false)
}

/// The names of a path joined with `/`, unless one of them is not a file's own name on Windows.
/// `.` and `..` keep their meaning, except in the verbatim form, where they are names.
fn windows_names(rest: &str, verbatim: bool) -> Option<String> {
    let names: Vec<&str> = rest.split('/').filter(|name| !name.is_empty()).collect();
    names
        .iter()
        .all(|name| (!verbatim && matches!(*name, "." | "..")) || keeps_its_name(name))
        .then(|| names.join("/"))
}

/// Whether Windows reads a name as it is written: it drops a final `.` or space, and gives a
/// device's name, with or without an extension, to the device.
fn keeps_its_name(name: &str) -> bool {
    if name.ends_with(['.', ' ']) {
        return false;
    }
    let stem = name.split(['.', ':']).next().unwrap_or(name);
    let stem = stem.trim_end_matches(' ').to_ascii_uppercase();
    let numbered = ["COM", "LPT"].iter().any(|device| {
        stem.strip_prefix(device).is_some_and(|n| {
            let mut n = n.chars();
            matches!(
                (n.next(), n.next()),
                (Some('0'..='9' | '\u{b9}' | '\u{b2}' | '\u{b3}'), None)
            )
        })
    });
    !numbered
        && !matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
}

/// The file URI of a screen's path, each part encoded by `encode`, as `uriOf` of app/lsp/protocol.ts
/// writes it: a drive keeps its colon and a server is the host, but for one named localhost.
pub fn file_uri(path: &str, encode: impl Fn(&str) -> String) -> String {
    let parts = |path: &str| path.split('/').map(&encode).collect::<Vec<_>>().join("/");
    let bytes = path.as_bytes();
    if bytes.first().is_some_and(u8::is_ascii_alphabetic) && bytes.get(1..3) == Some(b":/") {
        return format!("file:///{}{}", &path[..2], parts(&path[2..]));
    }
    match path.strip_prefix("//") {
        Some(share) if !share.to_ascii_lowercase().starts_with("localhost/") => {
            format!("file:{}", parts(path))
        }
        _ => format!("file://{}", parts(path)),
    }
}

/// The settings as the screen's: the workspaces and the paths under `keys` that settings written
/// before, or by hand, hold in the form of the OS. What cannot be converted is left out.
pub fn settings(config: Value, keys: &[&str]) -> Value {
    if cfg!(windows) {
        convert_settings(config, keys, &|path| web_path(Path::new(path)))
    } else {
        config
    }
}

fn convert_settings(
    config: Value,
    keys: &[&str],
    convert: &dyn Fn(&str) -> Option<String>,
) -> Value {
    let Value::Object(settings) = config else {
        return config;
    };
    settings
        .into_iter()
        .filter_map(|(key, value)| {
            let value = match value {
                Value::Array(paths) if key == "workspaces" => paths
                    .iter()
                    .filter_map(|path| path.as_str().and_then(convert))
                    .collect(),
                Value::String(path) if keys.contains(&key.as_str()) && !path.is_empty() => {
                    Value::String(convert(&path)?)
                }
                other => other,
            };
            Some((key, value))
        })
        .collect::<serde_json::Map<_, _>>()
        .into()
}

/// The settings' text, converted as [`settings`]; a text that is not JSON stays as it is.
pub fn settings_text(text: String, keys: &[&str]) -> String {
    if !cfg!(windows) {
        return text;
    }
    serde_json::from_str(&text)
        .map(|config| settings(config, keys).to_string())
        .unwrap_or(text)
}

/// A tool's JSON answer with the paths under `keys` as the screen's, or an error for one that has none.
pub fn answer(mut value: Value, keys: &[&str]) -> Result<Value, String> {
    for key in keys {
        if let Some(Value::String(path)) = value.get_mut(*key) {
            *path = shown(Path::new(path.as_str()))?;
        }
    }
    Ok(value)
}

/// The paths of a list as the screen's, without those it cannot handle.
pub fn list<P: AsRef<Path>>(paths: impl IntoIterator<Item = P>) -> Vec<String> {
    paths
        .into_iter()
        .filter_map(|path| web_path(path.as_ref()))
        .collect()
}

/// `serialize_with` for a path field: the value fails as a whole when the path has no form for the screen.
pub fn one<S: Serializer>(path: &impl AsRef<Path>, to: S) -> Result<S::Ok, S::Error> {
    to.serialize_str(&shown(path.as_ref()).map_err(S::Error::custom)?)
}

/// `serialize_with` for an optional path field.
pub fn opt<S: Serializer>(path: &Option<impl AsRef<Path>>, to: S) -> Result<S::Ok, S::Error> {
    path.as_ref()
        .map(|path| shown(path.as_ref()).map_err(S::Error::custom))
        .transpose()?
        .serialize(to)
}

/// `serialize_with` for a list of paths, without those the screen cannot handle.
pub fn many<S: Serializer>(paths: &[PathBuf], to: S) -> Result<S::Ok, S::Error> {
    list(paths).serialize(to)
}

/// [`many`] for a set.
pub fn set<S: Serializer>(paths: &BTreeSet<PathBuf>, to: S) -> Result<S::Ok, S::Error> {
    list(paths).serialize(to)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    use serde_json::json;

    #[test]
    fn adr0334_i2_a_windows_path_becomes_a_drive_or_a_share_with_slashes() {
        for (path, web) in [
            (r"\\?\c:\本\a.gm", "C:/本/a.gm"),
            (r"C:\", "C:/"),
            (r"\\?\C:\", "C:/"),
            (r"\\?\UNC\srv\share\a", "//srv/share/a"),
            (r"\\?\unc\srv\share", "//srv/share"),
            (r"\\srv\share\", "//srv/share"),
            (r"\\Srv\Share\B\a.gm", "//Srv/Share/B/a.gm"),
            (r"C:\Users\Me\a b.gm", "C:/Users/Me/a b.gm"),
            (r"C:\a\", "C:/a"),
            (r"C:\a\\b", "C:/a/b"),
            (r"c:/w\chapters/01.gm", "C:/w/chapters/01.gm"),
            (r"C:\w\p\..\fonts\a.otf", "C:/w/p/../fonts/a.otf"),
            (r"C:\w\.git\config", "C:/w/.git/config"),
            (r"C:\console\com10\nul-1", "C:/console/com10/nul-1"),
            ("C:/w/a.gm", "C:/w/a.gm"),
            ("//srv/share/a", "//srv/share/a"),
        ] {
            let found = windows_web_path(path).unwrap_or_else(|| panic!("{path}"));
            assert_eq!(found, web, "{path}");
            assert!(!found.contains('\\'), "{path}");
            assert!(
                found.starts_with("//")
                    || (found.as_bytes()[0].is_ascii_uppercase() && &found[1..3] == ":/"),
                "{path}"
            );
            // a path the screen gives back and gets again is the same
            assert_eq!(windows_web_path(&found).as_deref(), Some(web), "{path}");
        }
    }

    #[test]
    fn adr0334_i3_a_path_that_would_name_another_file_has_no_form() {
        for path in [
            r"\\?\C:\a.",
            r"\\?\C:\a \b",
            r"C:\a.\b",
            r"\\?\C:\CON",
            r"C:\w\con.txt",
            r"C:\w\Nul",
            r"C:\w\nul .gm",
            r"C:\w\aux:x",
            r"C:\w\com1",
            r"C:\w\LPT².gm",
            r"C:\w\CONOUT$",
            r"\\?\C:\w\..\x",
            r"\\?\C:\w\.",
            r"\\?\C:\a/b",
            r"\\?\Volume{26a21bda-a627-11d7-9931-806e6f6e6963}\a",
            r"\\?\GLOBALROOT\Device\a",
            r"\\?\C:",
            r"\\?\UNC\srv",
            r"\\?\UNC\\share\a",
            r"\\.\C:\a",
            r"\\.\pipe\a",
            "//./C:/a",
            "//?/C:/a",
            r"\\srv",
            r"\\srv\\a",
            r"C:a",
            r"\a",
            r"a\b",
            "/w/a",
            r"CC:\a",
            r"\??\C:\a",
            "",
        ] {
            assert_eq!(windows_web_path(path), None, "{path}");
        }
    }

    #[test]
    fn a_relative_windows_path_keeps_its_names() {
        assert_eq!(
            windows_relative(r"fonts\a.otf").as_deref(),
            Some("fonts/a.otf")
        );
        assert_eq!(windows_relative("golem").as_deref(), Some("golem"));
        for path in [r"\a", "C:a", r"fonts\nul", r"a.\b"] {
            assert_eq!(windows_relative(path), None, "{path}");
        }
    }

    #[test]
    fn the_root_of_a_drive_is_known() {
        assert!(is_drive_root("C:/"));
        for path in ["C:/a", "//srv/share", "/", "1:/"] {
            assert!(!is_drive_root(path), "{path}");
        }
    }

    #[test]
    fn settings_written_in_the_form_of_the_os_are_converted() {
        let config = json!({
            "workspaces": [r"C:\w", "D:/v", r"\\?\Volume{0}\w"],
            "libraryDir": r"\\srv\share\lib", "golemPath": "", "shemPath": r"\\.\pipe\x",
            "theme": r"C:\kept",
        });
        assert_eq!(
            convert_settings(
                config,
                &["libraryDir", "golemPath", "shemPath"],
                &windows_web_path
            ),
            json!({
                "workspaces": ["C:/w", "D:/v"], "libraryDir": "//srv/share/lib",
                "golemPath": "", "theme": r"C:\kept",
            })
        );
    }

    #[test]
    fn a_file_uri_keeps_the_drive_and_the_server() {
        let encode = |part: &str| part.replace(' ', "%20").replace(':', "%3A");
        for (path, uri) in [
            ("/w/a b:c", "file:///w/a%20b%3Ac"),
            ("C:/w/a b", "file:///C:/w/a%20b"),
            ("//srv/share/a", "file://srv/share/a"),
            ("//localhost/share/a", "file:////localhost/share/a"),
        ] {
            assert_eq!(file_uri(path, encode), uri);
        }
    }

    // the next two differ on Windows only, and run on every OS

    #[test]
    fn adr0334_i2_the_tree_and_a_folders_list_give_the_screens_paths() {
        let d = testdir::fresh("web-path-tree");
        std::fs::create_dir_all(d.join("p/章")).unwrap();
        std::fs::write(d.join("p/章/a b.gm"), "").unwrap();
        let root = windows_web_path(d.to_str().unwrap()).unwrap_or(d.display().to_string());
        let tree = crate::fsops::tree(&d);
        assert_eq!(tree[0].path, format!("{root}/p"));
        assert_eq!(
            tree[0].children[0].children[0].path,
            format!("{root}/p/章/a b.gm")
        );
        assert_eq!(crate::fsops::list_dir(&d), [format!("{root}/p")]);
        assert_eq!(
            crate::fsops::list_dir(Path::new(&root)),
            [format!("{root}/p")]
        );
        let entries = crate::tree_move::inventory(&d).unwrap().entries;
        assert_eq!(entries[0].path, format!("{root}/p"));
    }

    #[test]
    fn adr0334_i2_settings_written_and_read_hold_the_screens_paths() {
        let d = testdir::fresh("web-path-settings");
        let root = windows_web_path(d.to_str().unwrap()).unwrap_or(d.display().to_string());
        let file = d.join("config.json");
        let chosen = crate::guard::add_workspace(&json!({}), &chosen_root(&d).unwrap());
        // a setting written before in the form of the OS
        let chosen = crate::guard::set_path(&chosen, "libraryDir", d.to_str().unwrap());
        std::fs::write(&file, chosen.to_string()).unwrap();
        let text = settings_text(
            std::fs::read_to_string(&file).unwrap(),
            &crate::guard::PATHS,
        );
        let read: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(read, json!({ "workspaces": [&root], "libraryDir": &root }));
        assert_eq!(settings(chosen, &crate::guard::PATHS), read);
    }

    #[test]
    fn adr0334_i2_a_serialized_path_is_the_screens() {
        #[derive(Serialize)]
        struct Answer {
            #[serde(serialize_with = "one")]
            path: PathBuf,
            #[serde(serialize_with = "opt")]
            project: Option<PathBuf>,
            #[serde(serialize_with = "many")]
            files: Vec<PathBuf>,
        }
        let d = testdir::fresh("web-path-fields");
        let root = windows_web_path(d.to_str().unwrap()).unwrap_or(d.display().to_string());
        let answer = Answer {
            path: d.join("a"),
            project: None,
            files: vec![d.join("b")],
        };
        assert_eq!(
            serde_json::to_value(answer).unwrap(),
            json!({ "path": format!("{root}/a"), "project": null, "files": [format!("{root}/b")] })
        );
    }

    #[cfg(not(windows))]
    #[test]
    fn a_path_stays_as_it_is_off_windows() {
        assert_eq!(web_path(Path::new(r"/w/a\b.")).as_deref(), Some(r"/w/a\b."));
        assert_eq!(chosen_root(Path::new("/")).as_deref(), Ok("/"));
        let config = json!({ "workspaces": [r"/w\a"] });
        assert_eq!(settings(config.clone(), &[]), config);
        assert_eq!(settings_text("{ }".into(), &[]), "{ }");
    }

    #[cfg(windows)]
    #[test]
    fn chosen_folders_and_answers_are_the_screens_on_windows() {
        assert_eq!(chosen_root(Path::new(r"\\?\C:\w")).as_deref(), Ok("C:/w"));
        assert!(chosen_root(Path::new(r"C:\"))
            .unwrap_err()
            .contains("ドライブの直下"));
        assert!(shown(Path::new(r"\\?\C:\a."))
            .unwrap_err()
            .contains("扱えない"));
        assert_eq!(
            settings_text(r#"{"workspaces":["C:\\w"]}"#.into(), &[]),
            r#"{"workspaces":["C:/w"]}"#
        );
        assert_eq!(
            answer(json!({ "font": r"C:\a.otf", "id": r"a\b" }), &["font"]),
            Ok(json!({ "font": "C:/a.otf", "id": r"a\b" }))
        );
    }
}
