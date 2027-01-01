//! The application commands each window may call (docs/adr/0205).
//!
//! I1 to I4 read `src/lib.rs`, `build.rs`, `permissions/windows.toml` and
//! `capabilities/*.json`, and compare sets. I5 builds an app on Tauri's mock
//! runtime with the generated context (the app manifest and the capabilities)
//! and calls a command from windows of different names.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The text between `start` and the first `end` after it.
fn between<'a>(text: &'a str, start: &str, end: &str) -> &'a str {
    let from = text.find(start).unwrap_or_else(|| panic!("no {start:?}")) + start.len();
    let len = text[from..]
        .find(end)
        .unwrap_or_else(|| panic!("no {end:?} after {start:?}"));
    &text[from..from + len]
}

/// The names registered with `invoke_handler` in `src/lib.rs`.
fn registered() -> BTreeSet<String> {
    let lib = read(&root().join("src/lib.rs"));
    between(&lib, "tauri::generate_handler![", "]")
        .split(',')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.rsplit("::").next().unwrap().to_string())
        .collect()
}

/// The names in the `COMMANDS` constant of `build.rs`.
fn manifest_commands() -> BTreeSet<String> {
    let build = read(&root().join("build.rs"));
    between(&build, "const COMMANDS: &[&str] = &[", "];")
        .split(',')
        .map(|s| s.trim().trim_matches('"'))
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// The permission sets of `permissions/windows.toml`: name to permissions.
fn sets() -> BTreeMap<String, Vec<String>> {
    let text = read(&root().join("permissions/windows.toml"));
    let doc: toml::Table = toml::from_str(&text).expect("windows.toml");
    doc.get("set")
        .and_then(|v| v.as_array())
        .expect("windows.toml has no [[set]]")
        .iter()
        .map(|s| {
            let id = s["identifier"].as_str().unwrap().to_string();
            let perms = s["permissions"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| p.as_str().unwrap().to_string())
                .collect();
            (id, perms)
        })
        .collect()
}

struct Capability {
    file: String,
    windows: Vec<String>,
    permissions: Vec<String>,
}

fn capabilities() -> Vec<Capability> {
    let dir = root().join("capabilities");
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    files
        .iter()
        .map(|p| {
            let v: serde_json::Value = serde_json::from_str(&read(p)).unwrap();
            let strings = |key: &str| -> Vec<String> {
                v[key]
                    .as_array()
                    .unwrap_or(&Vec::new())
                    .iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            };
            Capability {
                file: p.file_name().unwrap().to_string_lossy().into_owned(),
                windows: strings("windows"),
                permissions: strings("permissions"),
            }
        })
        .collect()
}

/// Glob matching with `*` only, as Tauri matches window labels.
fn glob(pattern: &str, name: &str) -> bool {
    match pattern.split_once('*') {
        None => pattern == name,
        Some((head, rest)) => {
            name.starts_with(head)
                && (0..=name.len() - head.len()).any(|i| glob(rest, &name[head.len() + i..]))
        }
    }
}

/// The application commands a permission allows, through the sets.
fn allowed_by(permission: &str, sets: &BTreeMap<String, Vec<String>>) -> BTreeSet<String> {
    if permission.contains(':') {
        BTreeSet::new()
    } else if let Some(cmd) = permission.strip_prefix("allow-") {
        BTreeSet::from([cmd.replace('-', "_")])
    } else if let Some(members) = sets.get(permission) {
        members.iter().flat_map(|p| allowed_by(p, sets)).collect()
    } else {
        panic!("unknown permission {permission}")
    }
}

/// The application commands the capabilities allow to a window name.
fn allowed_for(label: &str) -> BTreeSet<String> {
    let sets = sets();
    capabilities()
        .iter()
        .filter(|c| c.windows.iter().any(|w| glob(w, label)))
        .flat_map(|c| {
            c.permissions
                .iter()
                .flat_map(|p| allowed_by(p, &sets))
                .collect::<Vec<_>>()
        })
        .collect()
}

const COMMON: [&str; 5] = [
    "open_url",
    "webview_crashed",
    "webview_heartbeat",
    "paste_text",
    "copy_text",
];

const NEVER: [&str; 3] = [
    "assistant_local_ask",
    "assistant_local_count",
    "assistant_local_template_count",
];

fn with_common(extra: &[&str]) -> BTreeSet<String> {
    COMMON.iter().chain(extra).map(|s| s.to_string()).collect()
}

fn library_expected() -> BTreeSet<String> {
    let library: BTreeSet<String> = registered()
        .into_iter()
        .filter(|c| c.starts_with("library_"))
        .filter(|c| c != "library_needs_shared_folder" && c != "library_prepare_template_workspace")
        .collect();
    with_common(&[
        "config_load",
        "render_font_specimen",
        "reveal_path",
        "plugin_approval_list",
        "plugin_approval_forget",
        "read_bytes",
        "choose_library",
        "install_plugin",
        "exists",
        "copy_file",
    ])
    .into_iter()
    .chain(library)
    .collect()
}

/// The rows of the table of docs/adr/0205: a window name and its commands.
fn table() -> Vec<(&'static str, BTreeSet<String>)> {
    let main: BTreeSet<String> = registered()
        .into_iter()
        .filter(|c| !NEVER.contains(&c.as_str()))
        .collect();
    let preview = with_common(&["config_load", "read_bytes", "page_preview_dir"]);
    vec![
        ("main", main),
        (
            "plot-1",
            with_common(&["config_load", "read_text", "write_text", "plot_timeline"]),
        ),
        ("plain-1", preview.clone()),
        ("pages-1", preview),
        ("imelog-1", with_common(&["write_text"])),
        ("library", library_expected()),
    ]
}

/// The sheet-* and tab-* windows share one set (docs/adr/0214): the union of
/// the sheet-* and tab-* rows of the table of docs/adr/0205 and the common four.
/// The set also includes the direct PDF text commands from docs/adr/0358, and the folder of the
/// previews from docs/adr/0377.
fn sheet_and_tab_expected() -> BTreeSet<String> {
    with_common(&[
        "config_load",
        "read_bytes",
        "page_preview_dir",
        "png_sizes",
        "temp_dir",
        "tool",
        "list_dir",
        "open_pdf",
        "new_pdf_text_stop",
        "stop_pdf_text",
        "pdf_text",
        "project_font_specimens",
        "render_font_specimen",
        "read_text",
        "write_text",
    ])
}

fn assert_allowed(label: &str, expected: &BTreeSet<String>) {
    let allowed = allowed_for(label);
    assert_eq!(
        allowed.difference(expected).collect::<Vec<_>>(),
        Vec::<&String>::new(),
        "{label} is allowed more than its row"
    );
    assert_eq!(
        expected.difference(&allowed).collect::<Vec<_>>(),
        Vec::<&String>::new(),
        "{label} is allowed less than its row"
    );
}

#[test]
fn adr0205_i1_manifest_commands_equal_the_registered_commands() {
    let registered = registered();
    let manifest = manifest_commands();
    assert!(
        registered.len() > 100,
        "parsed {} commands",
        registered.len()
    );
    assert_eq!(
        registered.difference(&manifest).collect::<Vec<_>>(),
        Vec::<&String>::new(),
        "registered but not in build.rs COMMANDS"
    );
    assert_eq!(
        manifest.difference(&registered).collect::<Vec<_>>(),
        Vec::<&String>::new(),
        "in build.rs COMMANDS but not registered"
    );
}

#[test]
fn adr0205_i2_each_window_is_allowed_its_row_of_the_table() {
    for (label, expected) in table() {
        assert_allowed(label, &expected);
    }
}

#[test]
fn adr0214_i2_sheet_and_tab_windows_are_allowed_the_union_of_their_rows() {
    let expected = sheet_and_tab_expected();
    assert_eq!(expected.len(), 20);
    for label in ["sheet-1", "tab-diff-1", "tab-font-1"] {
        assert_allowed(label, &expected);
    }
}

#[test]
fn adr0266_i1_the_plot_tab_adds_only_the_timeline_command() {
    let mut expected = sheet_and_tab_expected();
    expected.insert("plot_timeline".into());
    assert_allowed("tab-plot-1", &expected);
    let tab_plot = capabilities()
        .into_iter()
        .find(|cap| cap.windows == ["tab-plot-*"])
        .expect("dedicated plot-tab capability");
    assert_eq!(tab_plot.permissions, ["allow-plot-timeline"]);
}

#[test]
fn adr0205_i3_no_capability_allows_the_uncalled_commands() {
    let sets = sets();
    for c in capabilities() {
        let allowed: BTreeSet<String> = c
            .permissions
            .iter()
            .flat_map(|p| allowed_by(p, &sets))
            .collect();
        for never in NEVER {
            assert!(!allowed.contains(never), "{} allows {never}", c.file);
        }
    }
    for (name, members) in &sets {
        for never in NEVER {
            let id = format!("allow-{}", never.replace('_', "-"));
            assert!(!members.contains(&id), "set {name} has {id}");
        }
    }
}

#[test]
fn adr0205_i4_each_window_name_falls_in_exactly_one_window_set() {
    let known = [
        "main",
        "plain-*",
        "pages-*",
        "plot-*",
        "tab-*",
        "tab-plot-*",
        "sheet-*",
        "imelog-*",
        "library",
    ];
    let caps = capabilities();
    for c in &caps {
        for w in &c.windows {
            assert!(known.contains(&w.as_str()), "{} names window {w}", c.file);
        }
    }
    let window_sets = |label: &str| -> Vec<String> {
        caps.iter()
            .filter(|c| c.windows.iter().any(|w| glob(w, label)))
            .flat_map(|c| {
                c.permissions
                    .iter()
                    .filter(|p| p.starts_with("window-"))
                    .cloned()
            })
            .collect()
    };
    let cases = [
        ("main", "window-main"),
        ("plot-1", "window-plot"),
        ("plain-1", "window-preview"),
        ("pages-1", "window-preview"),
        ("imelog-1", "window-imelog"),
        ("sheet-1", "window-tab"),
        ("tab-plot-1", "window-tab"),
        ("library", "window-library"),
    ];
    for (label, set) in cases {
        assert_eq!(window_sets(label), vec![set.to_string()], "{label}");
    }
    assert!(window_sets("other").is_empty());
    assert!(caps
        .iter()
        .all(|c| !c.windows.iter().any(|w| glob(w, "other"))));
}

#[test]
fn adr0222_i1_no_registered_or_manifest_command_starts_with_tab_ipc() {
    let found: Vec<String> = registered()
        .into_iter()
        .chain(manifest_commands())
        .filter(|c| c.starts_with("tab_ipc_"))
        .collect();
    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn glob_matches_like_tauri() {
    assert!(glob("tab-*", "tab-plot-1"));
    assert!(!glob("plot-*", "tab-plot-1"));
    assert!(glob("main", "main"));
    assert!(!glob("main", "main-1"));
    assert!(glob("a*b*c", "aXbYc"));
    assert!(!glob("a*b*c", "aXbY"));
}

#[test]
fn adr0358_i1_pdf_text_commands_are_main_and_tab_only() {
    let sets = sets();
    let names = [
        "allow-pdf-text",
        "allow-new-pdf-text-stop",
        "allow-stop-pdf-text",
    ];
    for (set, permissions) in sets {
        for name in names {
            assert_eq!(
                permissions.iter().any(|permission| permission == name),
                set == "window-main" || set == "window-tab",
                "{set} {name}"
            );
        }
    }
}

mod i5 {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{get_ipc_response, mock_builder, INVOKE_KEY};
    use tauri::webview::InvokeRequest;
    use tauri::{Manager, WebviewWindowBuilder};

    /// The origin of the app's own pages.
    const PAGE: &str = if cfg!(windows) {
        "http://tauri.localhost"
    } else {
        "tauri://localhost"
    };

    struct Runs(AtomicUsize);

    /// Stands in for the `tool` command: the ACL checks the name only.
    #[tauri::command]
    fn tool(runs: tauri::State<Runs>) -> String {
        runs.0.fetch_add(1, Ordering::SeqCst);
        "ran".into()
    }

    fn call(app: &tauri::App<tauri::test::MockRuntime>, label: &str) -> Result<String, String> {
        let window = WebviewWindowBuilder::new(app, label, Default::default())
            .build()
            .unwrap();
        get_ipc_response(
            &window,
            InvokeRequest {
                cmd: "tool".into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: PAGE.parse().unwrap(),
                body: InvokeBody::default(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|b| b.deserialize::<String>().unwrap())
        .map_err(|e| e.to_string())
    }

    #[test]
    fn adr0205_i5_a_window_not_allowed_a_command_gets_an_error() {
        let app = mock_builder()
            .manage(Runs(AtomicUsize::new(0)))
            .invoke_handler(tauri::generate_handler![tool])
            .build(tauri::generate_context!(test = true))
            .unwrap();

        let denied = call(&app, "plain-1");
        assert!(denied.is_err(), "plain-1 ran tool: {denied:?}");
        assert_eq!(app.state::<Runs>().0.load(Ordering::SeqCst), 0);

        assert_eq!(call(&app, "main"), Ok("ran".to_string()));
        assert_eq!(app.state::<Runs>().0.load(Ordering::SeqCst), 1);
    }
}

#[test]
fn adr0249_i2_only_main_may_call_epub_commands() {
    for label in [
        "main",
        "sheet-1",
        "tab-plot-1",
        "tab-diff-1",
        "plot-1",
        "plain-1",
        "pages-1",
        "imelog-1",
        "library",
    ] {
        let allowed = allowed_for(label);
        for command in ["epub_open", "epub_update", "epub_close"] {
            assert_eq!(
                allowed.contains(command),
                label == "main",
                "{label}: {command}"
            );
        }
    }
}
