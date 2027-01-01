//! Aleph's Rust side: files, external processes and the bridges the frontend
//! needs (docs/adr/0003). Each concern is a module with its own tests.

mod app_config;
mod assistant;
mod assistant_manual;
mod assistant_project;
#[cfg(test)]
mod assistant_trial;
mod chapter_export;
mod cmap;
mod connectors;
mod crash;
mod dictionary;
mod dropcopy;
mod emet_repl;
mod emet_wasm;
mod epub;
mod font_import;
mod font_output;
mod font_specimens;
mod fsops;
mod git;
mod guard;
mod handout;
mod ktav_compose;
mod ktav_library;
mod layout_map;
mod llama;
mod lsp;
mod mdconvert;
mod mdgm;
mod merge3;
mod messages;
mod models;
mod nav;
#[cfg(test)]
mod nested_project_tests;
mod output_preview;
mod panini;
mod pdf_open;
mod pdf_text;
mod platform;
mod plot_data;
mod plot_timeline;
mod plugin_approval;
#[cfg(test)]
mod plugin_approval_tests;
mod png_header;
mod pptx;
mod process;
mod project_init;
mod project_settings;
mod proofread_numbers;
mod publication_library;
mod reimport;
mod reload_menu;
mod replace;
mod resource_library;
mod search;
mod sha256;
mod sofel_specimen;
mod soft_proof;
mod spell;
#[cfg_attr(
    not(target_os = "macos"),
    allow(
        dead_code,
        reason = "only the processes of WebKit are stopped, on macOS (docs/adr/0226)"
    )
)]
mod stall;
mod stops;
mod tree_move;
mod tree_title;
mod variants;
mod visual_regression;
mod watchfs;
mod web_path;
mod window;
mod window_guard;
mod zipout;

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

type R<T> = Result<T, String>;

fn config_dir(app: &AppHandle) -> R<PathBuf> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(app_config::config_dir_failed)?;
    std::fs::create_dir_all(&dir).map_err(app_config::config_dir_failed)?;
    Ok(dir)
}

fn cache_dir(app: &AppHandle) -> R<PathBuf> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(app_config::cache_dir_failed)?;
    std::fs::create_dir_all(&dir).map_err(app_config::cache_dir_failed)?;
    Ok(dir)
}

/// The folder of [`cache_dir`] for the locks of a project. Only Windows keeps them there, and makes
/// the folder then (docs/adr/0336).
fn lock_cache(app: &AppHandle) -> R<PathBuf> {
    app.path()
        .app_cache_dir()
        .map_err(app_config::cache_dir_failed)
}

/// What Rust keeps for the webview's reach (docs/adr/0042, docs/adr/0050):
/// the settings as last written, and the paths dropped from Finder.
#[derive(Default)]
struct Kept {
    config: std::sync::Mutex<serde_json::Value>,
    save_lock: std::sync::Mutex<()>,
    dropped: std::sync::Mutex<Vec<PathBuf>>,
    ktav_dropped: std::sync::Mutex<std::collections::HashMap<String, Vec<PathBuf>>>,
}

fn read_config(app: &AppHandle) -> serde_json::Value {
    config_dir(app)
        .ok()
        .and_then(|d| std::fs::read_to_string(d.join("config.json")).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .map(|config| web_path::settings(config, &guard::PATHS))
        .unwrap_or_else(|| serde_json::json!({}))
}

fn kept_config(app: &AppHandle) -> serde_json::Value {
    app.state::<Kept>()
        .config
        .lock()
        .map(|c| c.clone())
        .unwrap_or_default()
}

// ---- files changed outside (docs/adr/0063) ----

/// The running FSEvents stream over the workspaces and the shared library.
#[derive(Default)]
struct Watching(std::sync::Mutex<Option<platform::watch::Watcher>>);

/// The paths a setting names: a list, or one path.
fn config_paths(config: &serde_json::Value, k: &str) -> Vec<PathBuf> {
    match config.get(k) {
        Some(serde_json::Value::Array(a)) => a
            .iter()
            .filter_map(|v| v.as_str())
            .map(PathBuf::from)
            .collect(),
        Some(serde_json::Value::String(s)) if !s.is_empty() => vec![PathBuf::from(s)],
        _ => vec![],
    }
}

/// The registered workspaces that exist, as FSEvents names them (resolved).
fn watched_workspaces_of(config: &serde_json::Value) -> Vec<PathBuf> {
    config_paths(config, "workspaces")
        .into_iter()
        .filter_map(|p| p.canonicalize().ok())
        .collect()
}

/// The folders to watch: the registered workspaces and the shared library that exist.
fn watch_roots_of(config: &serde_json::Value) -> Vec<PathBuf> {
    let list = |k: &str| config_paths(config, k);
    let mut roots: Vec<PathBuf> = list("workspaces")
        .into_iter()
        .chain(list("libraryDir"))
        .filter_map(|p| p.canonicalize().ok())
        .collect();
    roots.sort();
    roots.dedup();
    roots
}

/// Watches the workspaces and the shared library again (at start, and when they change). The changed paths go
/// to the screen as `aleph:fs`, gathered 0.2 s at a time. False when there is nothing to watch or the
/// system has no watch, an error when FSEvents would not start; the saves still check the disk first.
#[tauri::command]
async fn watch_roots(app: AppHandle) -> R<bool> {
    blocking(move || {
        let config = kept_config(&app);
        let roots = watch_roots_of(&config);
        let workspaces = watched_workspaces_of(&config);
        let state = app.state::<Watching>();
        let mut w = state.0.lock().map_err(messages::locked)?;
        // the old stream stops before the new one starts
        *w = None;
        if roots.is_empty() {
            return Ok(false);
        }
        let (tx, rx) = std::sync::mpsc::channel::<Vec<platform::watch::Event>>();
        let tx = std::sync::Mutex::new(tx);
        let watcher = match platform::watch::watch(&roots, 0.1, move |es| {
            if let Ok(t) = tx.lock() {
                let _ = t.send(es);
            }
        }) {
            Ok(watcher) => watcher,
            // Windows has no watch yet (docs/adr/0336)
            Err(e) if e.kind() == std::io::ErrorKind::Unsupported => return Ok(false),
            Err(e) => return Err(e.to_string()),
        };
        let emitter = app.clone();
        std::thread::spawn(move || {
            let is_project = |p: &Path| p.join("manifest.toml").is_file();
            // the thread ends when the stream (and its sender) goes
            while let Ok(first) = rx.recv() {
                let mut all = first;
                let until = std::time::Instant::now() + std::time::Duration::from_millis(200);
                while let Some(left) = until.checked_duration_since(std::time::Instant::now()) {
                    match rx.recv_timeout(left) {
                        Ok(more) => all.extend(more),
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => break,
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                }
                let batch = watchfs::Batch {
                    // moves made outside Aleph (docs/adr/0108)
                    moves: watchfs::moves(&all, &watchfs::RealDisk, &workspaces, &is_project),
                    ..watchfs::gather(&all, &is_project)
                };
                if !batch.paths.is_empty()
                    || batch.git
                    || !batch.rescan.is_empty()
                    || !batch.moves.is_empty()
                {
                    let _ = emitter.emit("aleph:fs", batch.for_screen());
                }
            }
        });
        *w = Some(watcher);
        Ok(true)
    })
    .await
}

/// Writes the settings and keeps them; returns the JSON written.
fn write_config(app: &AppHandle, v: serde_json::Value) -> R<String> {
    let json = serde_json::to_string_pretty(&v).map_err(app_config::not_json)?;
    std::fs::write(config_dir(app)?.join("config.json"), &json).map_err(app_config::not_saved)?;
    if let Ok(mut c) = app.state::<Kept>().config.lock() {
        *c = v;
    }
    Ok(json)
}

fn reach(app: &AppHandle) -> R<guard::Reach> {
    let dropped = app
        .state::<Kept>()
        .dropped
        .lock()
        .map(|d| d.clone())
        .unwrap_or_default();
    Ok(guard::Reach::new(
        &kept_config(app),
        &config_dir(app)?,
        &cache_dir(app)?,
        &dropped,
    ))
}

fn may(app: &AppHandle, path: &str, access: guard::Access) -> R<()> {
    reach(app)?.check(Path::new(path), access)
}

use guard::Access::{Read as RD, Write as WR};

/// Whether this is a debug build, for the mark on the screen (docs/adr/0052).
#[tauri::command]
fn debug_build() -> bool {
    cfg!(debug_assertions)
}

#[tauri::command]
fn config_load(app: AppHandle) -> R<String> {
    Ok(
        std::fs::read_to_string(config_dir(&app)?.join("config.json"))
            .map(|text| web_path::settings_text(text, &guard::PATHS))
            .unwrap_or_else(|_| "{}".into()),
    )
}

/// The webview's settings, without adding workspaces or changing paths (docs/adr/0050).
#[tauri::command]
async fn config_save(app: AppHandle, json: String) -> R<()> {
    blocking(move || {
        let kept = app.state::<Kept>();
        let _guard = kept.save_lock.lock().unwrap_or_else(|e| e.into_inner());
        let incoming: serde_json::Value =
            serde_json::from_str(&json).map_err(app_config::from_screen)?;
        write_config(&app, guard::merge(&kept_config(&app), incoming)).map(|_| ())
    })
    .await
}

/// Work that waits (a program, a walk of a tree) run on a thread of its own: not the main thread, which the
/// windows need, nor the threads of Tauri's async runtime (docs/adr/0062).
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(messages::stopped)?
}

#[tauri::command]
async fn list_tree(
    app: AppHandle,
    root: String,
    show_hidden: Option<bool>,
    show_ignored: Option<bool>,
) -> Vec<fsops::Entry> {
    blocking(move || {
        Ok(tree_now(
            &app,
            &root,
            show_hidden.unwrap_or(false),
            show_ignored.unwrap_or(true),
        ))
    })
    .await
    .unwrap_or_default()
}

fn tree_now(
    app: &AppHandle,
    root: &str,
    show_hidden: bool,
    show_ignored: bool,
) -> Vec<fsops::Entry> {
    match may(app, root, RD) {
        Ok(()) if !show_hidden && show_ignored => fsops::tree(Path::new(root)),
        Ok(()) => fsops::tree_with_visibility(Path::new(root), show_hidden, show_ignored),
        Err(_) => vec![],
    }
}

#[tauri::command]
async fn project_font_specimens(app: AppHandle, project: String) -> R<font_specimens::Inventory> {
    blocking(move || {
        may(&app, &project, RD)?;
        font_specimens::inventory(Path::new(&project))
            .map_err(|e| font_specimens::unreadable(Path::new(&project), e))
    })
    .await
}

/// The same trusted library view may be docked or in its dedicated window.
fn library_window(window: &tauri::WebviewWindow) -> R<()> {
    library_label(window.label())
}

/// Whether the window named `label` shows the library: the main window's tab or its own window.
fn library_label(label: &str) -> R<()> {
    window_guard::library(label)
}

/// The plan of a copy asked for by the window `label`. The tab and the dedicated window go
/// through the same checks (docs/adr/0137 I3).
fn library_copy_plan(
    label: &str,
    reach: &guard::Reach,
    roots: &resource_library::Roots,
    source: &Path,
    target: &Path,
) -> R<resource_library::Plan> {
    library_label(label)?;
    reach.check(source, RD)?;
    reach.check(target, WR)?;
    resource_library::plan(roots, source, target)
}

/// The copy asked for by the window `label`, after its plan's confirmation (docs/adr/0137 I3).
fn library_copy_apply(
    label: &str,
    reach: &guard::Reach,
    roots: &resource_library::Roots,
    source: &Path,
    target: &Path,
    revision: &str,
    overwrite: bool,
) -> R<()> {
    library_label(label)?;
    reach.check(source, RD)?;
    reach.check(target, WR)?;
    resource_library::apply(roots, source, target, revision, overwrite, |path| {
        reach.check(path, WR)
    })
}

fn library_roots(app: &AppHandle) -> R<resource_library::Roots> {
    let config = kept_config(app);
    Ok(resource_library::Roots {
        workspaces: config_paths(&config, "workspaces")
            .into_iter()
            .filter(|path| {
                !guard::shared_library(&config)
                    .is_some_and(|shared| guard::matches_template_workspace(shared, path))
            })
            .collect(),
        shared: config_paths(&config, "libraryDir").into_iter().next(),
        plugins: plugins_path(app)?,
        disabled: config
            .get("disabledPlugins")
            .and_then(serde_json::Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(serde_json::Value::as_str)
            .map(str::to_owned)
            .collect(),
    })
}

/// Claims the first library opening of this process, even if the main WebView reloads.
#[tauri::command]
async fn library_needs_shared_folder(app: AppHandle, window: tauri::WebviewWindow) -> R<bool> {
    library_window(&window)?;
    static OPENED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    blocking(move || {
        Ok(resource_library::offer_shared_folder(
            &OPENED,
            guard::shared_library(&kept_config(&app)),
        ))
    })
    .await
}

#[tauri::command]
async fn library_inventory(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> R<resource_library::Inventory> {
    library_window(&window)?;
    blocking(move || Ok(resource_library::inventory(&library_roots(&app)?))).await
}

#[tauri::command]
fn library_publication_catalog(
    window: tauri::WebviewWindow,
) -> R<Vec<publication_library::Bundle>> {
    library_window(&window)?;
    Ok(publication_library::bundled_catalog())
}

#[tauri::command]
fn library_publication_recipes(
    window: tauri::WebviewWindow,
) -> R<Vec<publication_library::EmetRecipe>> {
    library_window(&window)?;
    Ok(publication_library::bundled_recipes())
}

#[tauri::command]
async fn library_publication_open_sample(
    app: AppHandle,
    window: tauri::WebviewWindow,
    bundle_id: String,
    dest_dir: String,
) -> R<Vec<String>> {
    library_window(&window)?;
    let dest = PathBuf::from(&dest_dir);
    reach(&app)?.check(&dest, WR)?;
    let samples = sample_books_dir(&app);
    blocking(move || {
        publication_library::open_sample_book(&bundle_id, &dest, &samples).map(web_path::list)
    })
    .await
}

#[tauri::command]
fn library_publication_ci_plan(
    app: AppHandle,
    window: tauri::WebviewWindow,
    project_dir: String,
    image: Option<publication_library::DistributionImage>,
    selected_files: Vec<String>,
) -> R<publication_library::CiExportPlan> {
    library_window(&window)?;
    let dir = PathBuf::from(&project_dir);
    reach(&app)?.check(&dir, RD)?;
    publication_library::plan_ci_export(&dir, image.as_ref(), &selected_files)
}

#[tauri::command]
fn library_publication_resolve_profile(
    window: tauri::WebviewWindow,
    profiles: std::collections::BTreeMap<String, publication_library::ProfileConfig>,
    selection: publication_library::Selection,
    previous: Option<publication_library::ResolvedProfile>,
    available_fonts: Vec<String>,
    runnable_extensions: Vec<String>,
) -> R<publication_library::ResolvedProfile> {
    library_window(&window)?;
    publication_library::resolve_profile(
        &profiles,
        &selection,
        previous.as_ref(),
        &available_fonts,
        &runnable_extensions,
    )
}

#[tauri::command]
async fn library_publication_pick_open_sample(
    app: AppHandle,
    window: tauri::WebviewWindow,
    bundle_id: String,
) -> R<Option<publication_library::SampleOpenResult>> {
    library_window(&window)?;
    publication_library::ensure_bundled_sample(&bundle_id)?;
    let Some(picked_dir) = picked(
        app.dialog()
            .file()
            .set_title("見本の本を複製するフォルダ") // ADR 0189: not an error text
            .blocking_pick_folder(),
    ) else {
        return Ok(None);
    };
    let dest = picked_dir.join(&bundle_id);
    let shown = web_path::shown(&dest)?;
    let dest_for_open = dest.clone();
    let id_for_open = bundle_id.clone();
    let samples = sample_books_dir(&app);
    let files = blocking(move || {
        publication_library::open_sample_book(&id_for_open, &dest_for_open, &samples)
    })
    .await?;
    let config = kept_config(&app);
    write_config(&app, guard::add_workspace(&config, &shown))?;
    Ok(Some(publication_library::SampleOpenResult {
        dest_dir: dest,
        files,
    }))
}

/// The bundled files of the sample books (docs/adr/0326).
fn sample_books_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .resource_dir()
        .map(|d| d.join("resources").join("sample-books"))
        .unwrap_or_default()
}

struct AppTrialRunner {
    app: AppHandle,
}

impl publication_library::TrialRunner for AppTrialRunner {
    fn run_build(&self, project_dir: &Path) -> Result<Vec<String>, String> {
        let golem = resolve_tool_path(&self.app, "golem")?;
        let out = process::run(&golem, project_dir, &["build".into()])?;
        if out.code != 0 {
            return Err(publication_library::format_golem_build_error(&out));
        }
        let mut pages = Vec::new();
        let build_dir = project_dir.join("build");
        if let Ok(entries) = std::fs::read_dir(&build_dir) {
            for entry in entries.flatten() {
                if entry.path().is_file() {
                    if let Some(name) = entry.file_name().to_str() {
                        pages.push(format!("build/{name}"));
                    }
                }
            }
        }
        pages.sort();
        if pages.is_empty() {
            pages = out
                .stdout
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(ToOwned::to_owned)
                .collect();
        }
        Ok(pages)
    }

    fn run_panini(
        &self,
        project_dir: &Path,
    ) -> Result<Vec<publication_library::TrialDiagnostic>, String> {
        let chapter_path = project_dir.join("chapters/01.gm");
        let text = std::fs::read_to_string(&chapter_path).map_err(|e| e.to_string())?;
        let cache = cache_dir(&self.app)?;
        let find = || {
            panini::find(
                configured(&self.app, panini::NAME).as_deref(),
                &roots(&self.app),
                login_shell().as_deref(),
            )
        };
        let diags = panini::lint(&text, "gm", &cache, find, panini::TIMEOUT)?;
        Ok(diags
            .into_iter()
            .map(|d| publication_library::TrialDiagnostic {
                file: "chapters/01.gm".into(),
                line: publication_library::utf16_offset_to_line(&text, d.from),
                code: d.rule,
                message: d.message,
                severity: d.severity.to_owned(),
                resolved: false,
            })
            .collect())
    }

    fn run_preflight(&self, project_dir: &Path) -> Result<publication_library::Preflight, String> {
        let golem = resolve_tool_path(&self.app, "golem")?;
        let pdf_x_checked = publication_library::pdf_x_checked(project_dir);
        let out = process::run(&golem, project_dir, &["preflight".into()])?;
        Ok(publication_library::preflight_outcome(&out, pdf_x_checked))
    }
}

#[tauri::command]
async fn library_publication_run_trial(
    app: AppHandle,
    window: tauri::WebviewWindow,
    bundle_id: String,
) -> R<publication_library::TrialResult> {
    library_window(&window)?;
    blocking(move || {
        let dest = publication_library::create_unique_trial_dir(&bundle_id)?;
        let samples = sample_books_dir(&app);
        let runner = AppTrialRunner { app };
        publication_library::run_one_click_trial(&bundle_id, &dest, &samples, &runner)
    })
    .await
}

#[tauri::command]
async fn library_publication_recheck_trial(
    app: AppHandle,
    window: tauri::WebviewWindow,
    previous: publication_library::TrialResult,
) -> R<publication_library::TrialResult> {
    library_window(&window)?;
    blocking(move || {
        let dir = publication_library::validate_trial_dir(&previous.target_dir)?;
        let runner = AppTrialRunner { app };
        publication_library::recheck_trial(&dir, &previous, &runner)
    })
    .await
}

#[tauri::command]
async fn library_publication_preview_ci_plan(
    app: AppHandle,
    window: tauri::WebviewWindow,
    bundle_id: String,
    project_dir: Option<String>,
    selected_files: Vec<String>,
) -> R<publication_library::CiExportPlan> {
    library_window(&window)?;
    if let Some(raw) = project_dir {
        let dir = PathBuf::from(&raw);
        let checked_dir = if let Ok(trial_dir) = publication_library::validate_trial_dir(&dir) {
            trial_dir
        } else {
            reach(&app)?.check(&dir, RD)?;
            dir
        };
        blocking(move || publication_library::plan_ci_export(&checked_dir, None, &selected_files))
            .await
    } else {
        blocking(move || {
            let temp_dir = publication_library::create_unique_trial_dir(&bundle_id)?;
            publication_library::open_sample_book(&bundle_id, &temp_dir, &sample_books_dir(&app))?;
            let res = publication_library::plan_ci_export(&temp_dir, None, &selected_files);
            let _ = std::fs::remove_dir_all(&temp_dir);
            res
        })
        .await
    }
}

#[tauri::command]
async fn library_prepare_template_workspace(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> R<String> {
    library_window(&window)?;
    blocking(move || {
        let reach = reach(&app)?;
        let kept = app.state::<Kept>();
        let config = kept.config.lock().map_err(messages::locked)?;
        let shared = guard::shared_library(&config).ok_or_else(resource_library::not_set)?;
        reach.check(shared, WR)?;
        resource_library::templates::ensure_workspace(shared)
            .and_then(|path| web_path::shown(&path))
    })
    .await
}

#[tauri::command]
async fn library_register_template(
    app: AppHandle,
    window: tauri::WebviewWindow,
    source: PathBuf,
    name: String,
) -> R<String> {
    library_window(&window)?;
    blocking(move || {
        let roots = library_roots(&app)?;
        let shared = roots
            .shared
            .as_deref()
            .ok_or_else(resource_library::not_set)?;
        let reach = reach(&app)?;
        reach.check(&source, RD)?;
        reach.check(shared, WR)?;
        resource_library::templates::register(&roots, &source, &name)
            .and_then(|path| web_path::shown(&path))
    })
    .await
}

#[tauri::command]
async fn library_create_from_template(
    app: AppHandle,
    window: tauri::WebviewWindow,
    source: PathBuf,
    workspace: PathBuf,
    name: String,
) -> R<String> {
    library_window(&window)?;
    blocking(move || {
        let roots = library_roots(&app)?;
        let reach = reach(&app)?;
        reach.check(&source, RD)?;
        reach.check(&workspace, WR)?;
        resource_library::templates::create(&roots, &source, &workspace, &name)
            .and_then(|path| web_path::shown(&path))
    })
    .await
}

#[tauri::command]
async fn library_add_golem_wasm(app: AppHandle, window: tauri::WebviewWindow) -> R<Option<String>> {
    library_window(&window)?;
    let shared = config_paths(&kept_config(&app), "libraryDir")
        .into_iter()
        .next()
        .ok_or_else(resource_library::not_set)?;
    reach(&app)?.check(&shared, WR)?;
    let Some(source) = picked(
        app.dialog()
            .file()
            .set_parent(&window)
            .set_title("Golem 用 Wasm を選ぶ") // ADR 0189: not an error text
            .add_filter("WebAssembly", &["wasm"])
            .blocking_pick_file(),
    ) else {
        return Ok(None);
    };
    blocking(move || {
        let kept = app.state::<Kept>();
        let config = kept.config.lock().map_err(messages::locked)?;
        let current = config_paths(&config, "libraryDir").into_iter().next();
        resource_library::add_golem_wasm(&shared, current.as_deref(), &source).map(Some)
    })
    .await
}

fn library_ktav_paths(app: &AppHandle) -> R<(PathBuf, PathBuf, ktav_library::KtavCatalog)> {
    let config = kept_config(app);
    let shared = guard::shared_library(&config).ok_or_else(resource_library::not_set)?;
    reach(app)?.check(shared, WR)?;
    let ktav = resolve_tool_path(app, "ktav")?;
    let catalog = ktav_library::resolve_catalog(&config)?;
    Ok((shared.to_owned(), ktav, catalog))
}

#[tauri::command]
async fn library_ktav_search(
    app: AppHandle,
    window: tauri::WebviewWindow,
    query: String,
    source: ktav_library::Source,
    waiting: Option<tauri::ipc::JavaScriptChannelId>,
) -> R<serde_json::Value> {
    library_window(&window)?;
    let page = waiting.map(|id| id.channel_on::<_, bool>(window.as_ref().clone()));
    // The time starts here, before the steps that lead to the lock (docs/adr/0327).
    let wait = ktav_library::SearchWait::within_limit(move |waiting| {
        if let Some(page) = &page {
            let _ = page.send(waiting);
        }
    });
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::search_within(&shared, &ktav, &catalog, query, source, &wait)
    })
    .await
}

/// A search row's family name drawn with its own drawable file (docs/adr/0167).
/// The file comes from the last search, never from the page.
#[tauri::command]
async fn library_ktav_family_name(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    ppem: u32,
) -> R<Option<String>> {
    library_window(&window)?;
    blocking(move || {
        let sofel = resolve_tool_path(&app, "sofel")?;
        ktav_library::family_name(&sofel, &id, ppem)
    })
    .await
}

#[tauri::command]
async fn library_ktav_catalog_update(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> R<serde_json::Value> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::catalog_update(&shared, &ktav, &catalog)
    })
    .await
}

#[tauri::command]
async fn library_ktav_copy(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> R<serde_json::Value> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::copy(&shared, &ktav, &catalog, &id)
            .and_then(|found| web_path::answer(found, &["font", "record", "path"]))
    })
    .await
}

#[tauri::command]
async fn library_ktav_copy_searched(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> R<serde_json::Value> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::copy_searched(&shared, &ktav, &catalog, &id)
            .and_then(|found| web_path::answer(found, &["font", "record", "path"]))
    })
    .await
}

#[tauri::command]
async fn library_ktav_specimen(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> R<ktav_library::Specimen> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::specimen(&shared, &ktav, &catalog, &id)
    })
    .await
}

/// The features and axes of a face that `library_ktav_specimen` returned (docs/adr/0198).
#[tauri::command]
async fn library_ktav_inspect(
    app: AppHandle,
    window: tauri::WebviewWindow,
    path: String,
    face: u32,
) -> R<serde_json::Value> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::inspect(&shared, &ktav, &catalog, &path, face)
    })
    .await
}

/// Read-only glyph data for a managed font ID (ADR 0269).
#[tauri::command]
async fn library_ktav_batch_inspect(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> R<serde_json::Value> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::inspect_batch(&shared, &ktav, &catalog, &id)
    })
    .await
}

/// A few glyphs of a managed font ID and its metrics at chosen axis values (ADR 0364).
#[tauri::command]
async fn library_ktav_batch_glyphs(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    glyphs: Vec<u32>,
    values: std::collections::BTreeMap<String, f64>,
) -> R<serde_json::Value> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::inspect_glyphs(&shared, &ktav, &catalog, &id, &glyphs, &values)
    })
    .await
}

/// Save the tried version-one batch of a managed font ID into a new folder `to` (ADR 0269).
#[tauri::command]
async fn library_ktav_batch_apply(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    batch: serde_json::Value,
    to: PathBuf,
) -> R<serde_json::Value> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::apply_batch(&shared, &ktav, &catalog, &id, &batch, &to)
            .and_then(|found| web_path::answer(found, &["font", "record", "path"]))
    })
    .await
}

/// The bytes of the current shared library's specimen cache (docs/adr/0171).
#[tauri::command]
async fn library_ktav_specimen_cache_size(app: AppHandle, window: tauri::WebviewWindow) -> R<u64> {
    library_window(&window)?;
    blocking(move || {
        let (shared, _, _) = library_ktav_paths(&app)?;
        ktav_library::specimen_cache_size(&shared)
    })
    .await
}

/// Clears the current shared library's specimen cache and returns the size left (docs/adr/0171).
#[tauri::command]
async fn library_ktav_clear_specimen_cache(app: AppHandle, window: tauri::WebviewWindow) -> R<u64> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::clear_specimen_cache(&shared, &ktav, &catalog)
    })
    .await
}

#[tauri::command]
async fn library_ktav_import(
    app: AppHandle,
    window: tauri::WebviewWindow,
    path: PathBuf,
) -> R<serde_json::Value> {
    library_window(&window)?;
    let label = window.label().to_owned();
    blocking(move || {
        let path = {
            let kept = app.state::<Kept>();
            let dropped = kept.ktav_dropped.lock().map_err(messages::locked)?;
            ktav_library::approved_font_drop(
                &path,
                dropped.get(&label).map(Vec::as_slice).unwrap_or_default(),
            )?
        };
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_library::import(&shared, &ktav, &catalog, &path)
    })
    .await
}

fn import_approved_fonts(
    app: &AppHandle,
    inputs: &[PathBuf],
    approved: &[PathBuf],
) -> R<font_import::Report> {
    if inputs.is_empty() {
        return Ok(font_import::Report::default());
    }
    let (shared, ktav, catalog) = library_ktav_paths(app)?;
    let mut rejected = font_import::Report::default();
    let paths = inputs
        .iter()
        .filter_map(|path| match font_import::authorize(path, approved) {
            Ok(path) => Some(path),
            Err(error) => {
                rejected.reject(path, error);
                None
            }
        });
    let mut report = font_import::run_batch(paths, |font, licenses, notices| {
        let mut args = vec!["import".to_owned()];
        for (flag, documents) in [("--license", licenses), ("--notice", notices)] {
            for document in documents {
                args.push(flag.to_owned());
                args.push(ktav_library::path_text(document)?);
            }
        }
        args.push("--".to_owned());
        args.push(ktav_library::path_text(font)?);
        ktav_library::run(&shared, &ktav, &catalog, &args).map(|_| ())
    });
    report.errors.append(&mut rejected.errors);
    Ok(report)
}

#[tauri::command]
async fn library_ktav_import_batch(
    app: AppHandle,
    window: tauri::WebviewWindow,
    paths: Vec<PathBuf>,
) -> R<font_import::Report> {
    library_window(&window)?;
    let label = window.label().to_owned();
    let dropped = app
        .state::<Kept>()
        .ktav_dropped
        .lock()
        .map_err(messages::locked)?
        .get(&label)
        .cloned()
        .unwrap_or_default();
    blocking(move || import_approved_fonts(&app, &paths, &dropped)).await
}

#[tauri::command]
async fn library_ktav_pick_imports(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> R<Option<font_import::Report>> {
    library_window(&window)?;
    let Some(files) = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("取り込むフォントまたは ZIP を選ぶ") // ADR 0189: not an error text
        .add_filter("フォントと ZIP", &["ttf", "otf", "ttc", "otc", "zip"]) // ADR 0189: not an error text
        .blocking_pick_files()
    else {
        return Ok(None);
    };
    let paths = files
        .into_iter()
        .map(|file| file.into_path().map_err(messages::not_a_path))
        .collect::<R<Vec<_>>>()?;
    blocking(move || import_approved_fonts(&app, &paths, &paths).map(Some)).await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
enum EmojiSearchSource {
    Catalog,
    Import,
    LocalPreview,
}

#[tauri::command]
async fn library_ktav_emoji_search(
    app: AppHandle,
    window: tauri::WebviewWindow,
    query: String,
    source: EmojiSearchSource,
) -> R<Vec<serde_json::Value>> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        let (origin, query, preview) = match source {
            EmojiSearchSource::Catalog => (ktav_library::Source::Catalog, query.as_str(), false),
            EmojiSearchSource::Import => (ktav_library::Source::Import, query.as_str(), false),
            EmojiSearchSource::LocalPreview => {
                (ktav_library::Source::System, "Apple Color Emoji", true)
            }
        };
        ktav_compose::emoji_search(&shared, &ktav, &catalog, query, origin, preview)
    })
    .await
}

#[tauri::command]
async fn library_ktav_emoji_render(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    text: String,
) -> R<tauri::ipc::Response> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_compose::render_emoji_preview(&shared, &ktav, &catalog, &id, &text)
            .map(tauri::ipc::Response::new)
    })
    .await
}

#[tauri::command]
async fn library_ktav_compose(
    app: AppHandle,
    window: tauri::WebviewWindow,
    recipe: ktav_compose::Recipe,
    kind: Option<ktav_compose::CompositeKind>,
) -> R<ktav_compose::ComposeOutcome> {
    library_window(&window)?;
    blocking(move || {
        let (shared, ktav, catalog) = library_ktav_paths(&app)?;
        ktav_compose::compose(&shared, &ktav, &catalog, recipe, kind.unwrap_or_default())
    })
    .await
}

#[tauri::command]
async fn library_ktav_recipe(
    app: AppHandle,
    window: tauri::WebviewWindow,
    source: PathBuf,
) -> R<ktav_compose::Recipe> {
    library_window(&window)?;
    blocking(move || {
        let config = kept_config(&app);
        let shared = guard::shared_library(&config).ok_or_else(resource_library::not_set)?;
        reach(&app)?.check(shared, RD)?;
        ktav_compose::inspect_recipe(shared, &source)
    })
    .await
}

#[tauri::command]
async fn library_ktav_font_memo(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> R<String> {
    library_window(&window)?;
    blocking(move || {
        let config = kept_config(&app);
        let shared = guard::shared_library(&config).ok_or_else(resource_library::not_set)?;
        reach(&app)?.check(shared, RD)?;
        ktav_library::font_memo(shared, &id)
    })
    .await
}

#[tauri::command]
async fn library_ktav_save_font_memo(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    memo: String,
) -> R<()> {
    library_window(&window)?;
    blocking(move || {
        let config = kept_config(&app);
        let shared = guard::shared_library(&config).ok_or_else(resource_library::not_set)?;
        reach(&app)?.check(shared, WR)?;
        ktav_library::save_font_memo(shared, &id, &memo)
    })
    .await
}

#[tauri::command]
async fn library_font_licenses(
    app: AppHandle,
    window: tauri::WebviewWindow,
    source: PathBuf,
) -> R<Vec<String>> {
    library_window(&window)?;
    blocking(move || {
        reach(&app)?.check(&source, RD)?;
        resource_library::font_licenses(&library_roots(&app)?, &source).map(web_path::list)
    })
    .await
}

#[tauri::command]
async fn library_plan(
    app: AppHandle,
    window: tauri::WebviewWindow,
    source: PathBuf,
    target: PathBuf,
) -> R<resource_library::Plan> {
    library_window(&window)?;
    let label = window.label().to_owned();
    blocking(move || {
        library_copy_plan(
            &label,
            &reach(&app)?,
            &library_roots(&app)?,
            &source,
            &target,
        )
    })
    .await
}

#[tauri::command]
async fn library_apply(
    app: AppHandle,
    window: tauri::WebviewWindow,
    source: PathBuf,
    target: PathBuf,
    revision: String,
    overwrite: bool,
) -> R<()> {
    library_window(&window)?;
    let label = window.label().to_owned();
    blocking(move || {
        library_copy_apply(
            &label,
            &reach(&app)?,
            &library_roots(&app)?,
            &source,
            &target,
            &revision,
            overwrite,
        )
    })
    .await
}

/// A shared asset's move to the trash, checked before the confirmation (ADR 0173).
#[tauri::command]
async fn library_trash_plan(
    app: AppHandle,
    window: tauri::WebviewWindow,
    library: PathBuf,
    asset: PathBuf,
    open: Vec<PathBuf>,
) -> R<resource_library::trash::Plan> {
    library_window(&window)?;
    blocking(move || {
        reach(&app)?.check(&asset, WR)?;
        resource_library::trash::plan(&library_roots(&app)?, &library, &asset, &open)
    })
    .await
}

#[tauri::command]
async fn library_trash(
    app: AppHandle,
    window: tauri::WebviewWindow,
    library: PathBuf,
    asset: PathBuf,
    revision: String,
    open: Vec<PathBuf>,
) -> R<resource_library::trash::Entry> {
    library_window(&window)?;
    blocking(move || {
        reach(&app)?.check(&asset, WR)?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or_default();
        resource_library::trash::trash(
            &library_roots(&app)?,
            &library,
            &asset,
            &revision,
            &open,
            &config_dir(&app)?.join("trash"),
            now,
        )
    })
    .await
}

#[tauri::command]
async fn library_trash_restore(
    app: AppHandle,
    window: tauri::WebviewWindow,
    id: String,
) -> R<resource_library::trash::Entry> {
    library_window(&window)?;
    blocking(move || {
        let roots = library_roots(&app)?;
        if let Some(shared) = roots.shared.as_deref() {
            reach(&app)?.check(shared, WR)?;
        }
        resource_library::trash::restore(&roots, &config_dir(&app)?.join("trash"), &id)
    })
    .await
}

#[tauri::command]
fn library_set_plugin_enabled(
    app: AppHandle,
    window: tauri::WebviewWindow,
    name: String,
    enabled: bool,
) -> R<()> {
    library_window(&window)?;
    let path = guard::plugin_file(&plugins_path(&app)?, &name)?;
    if !std::fs::symlink_metadata(&path).is_ok_and(|meta| meta.is_file()) {
        return Err(plugin_approval::not_installed(&name));
    }
    let mut config = kept_config(&app);
    let mut disabled = library_roots(&app)?.disabled;
    disabled.retain(|n| n != &name);
    if !enabled {
        disabled.push(name);
    }
    config["disabledPlugins"] = serde_json::json!(disabled);
    write_config(&app, config).map(|_| ())
}

#[tauri::command]
fn read_text(app: AppHandle, path: String) -> R<String> {
    may(&app, &path, RD)?;
    std::fs::read_to_string(&path).map_err(fsops::read_failed(&path))
}

/// The heading a row of the tree shows, from the head of the sheet only (docs/adr/0186).
#[tauri::command]
async fn tree_title(app: AppHandle, path: String) -> R<Option<String>> {
    may(&app, &path, RD)?;
    blocking(move || Ok(tree_title::sheet_title(Path::new(&path)))).await
}

#[tauri::command]
fn read_bytes(app: AppHandle, path: String) -> R<tauri::ipc::Response> {
    may(&app, &path, RD)?;
    std::fs::read(&path)
        .map(tauri::ipc::Response::new)
        .map_err(fsops::read_failed(&path))
}

/// The width and height in the header of each PNG; None for a file that is not one (docs/adr/0349).
#[tauri::command]
async fn png_sizes(app: AppHandle, paths: Vec<String>) -> R<Vec<Option<(u32, u32)>>> {
    blocking(move || png_header::sizes(&reach(&app)?, &paths)).await
}

/// Reads the layout map next to a PDF and keeps it for the window: None when there is none for this PDF
/// (docs/adr/0352).
#[tauri::command]
async fn layout_map_open(
    app: AppHandle,
    window: tauri::WebviewWindow,
    pdf: String,
) -> R<Option<layout_map::LayoutIndex>> {
    let generation = app.state::<layout_map::Tables>().generation(window.label());
    blocking(move || {
        app.state::<layout_map::Tables>().open(
            window.label(),
            generation,
            &reach(&app)?,
            Path::new(&pdf),
        )
    })
    .await
}

/// An answer from a table of the window; None when it is closed, or another window's.
async fn of_layout_map<T: Send + 'static>(
    window: tauri::WebviewWindow,
    id: u64,
    ask: impl FnOnce(&layout_map::Table) -> T + Send + 'static,
) -> R<Option<T>> {
    blocking(move || {
        let table = window.state::<layout_map::Tables>().get(window.label(), id);
        Ok(table.map(|table| ask(&table)))
    })
    .await
}

/// Every run of a page of the table.
#[tauri::command]
async fn layout_map_page(
    window: tauri::WebviewWindow,
    id: u64,
    page: u32,
) -> R<Option<Vec<layout_map::Run>>> {
    of_layout_map(window, id, move |table| table.page(page)).await
}

/// The runs with a source that has, or meets at an end, the bytes `start` to `end` of the file.
#[tauri::command]
async fn layout_map_touching(
    window: tauri::WebviewWindow,
    id: u64,
    file: String,
    start: u32,
    end: u32,
) -> R<Option<Vec<layout_map::Run>>> {
    of_layout_map(window, id, move |table| table.touching(&file, start, end)).await
}

/// What each column holds of the file's body and of other files'.
#[tauri::command]
async fn layout_map_columns(
    window: tauri::WebviewWindow,
    id: u64,
    file: String,
) -> R<Option<Vec<layout_map::ColumnFirst>>> {
    of_layout_map(window, id, move |table| table.columns(&file)).await
}

/// Closes a table; None closes every table of the window.
#[tauri::command]
async fn layout_map_close(window: tauri::WebviewWindow, id: Option<u64>) -> R<()> {
    window
        .state::<layout_map::Tables>()
        .close(window.label(), id);
    Ok(())
}

/// Only the application windows which can own a book tab may invoke its reader.
fn epub_window(window: &tauri::WebviewWindow) -> R<String> {
    let label = window.label();
    epub::check_window(label).map(|()| label.to_owned())
}

#[tauri::command]
async fn epub_open(
    app: AppHandle,
    window: tauri::WebviewWindow,
    path: String,
) -> R<epub::Snapshot> {
    let label = epub_window(&window)?;
    blocking(move || {
        let reach = reach(&app)?;
        let book = epub::load(Path::new(&path), |path| reach.check(path, RD))?;
        let readers = app.state::<epub::Readers>();
        let snapshot = readers.open(&label, book)?;
        if app.get_webview_window(&label).is_none() {
            readers.close_window(&label);
            return Err(epub::window_closed());
        }
        Ok(snapshot)
    })
    .await
}

#[tauri::command]
async fn epub_update(
    app: AppHandle,
    window: tauri::WebviewWindow,
    session: String,
    action: epub::Action,
) -> R<epub::Snapshot> {
    let label = epub_window(&window)?;
    blocking(move || {
        app.state::<epub::Readers>()
            .update(&label, &session, action)
    })
    .await
}

#[tauri::command]
fn epub_close(app: AppHandle, window: tauri::WebviewWindow, session: String) -> R<()> {
    let label = epub_window(&window)?;
    app.state::<epub::Readers>().close(&label, &session)
}

#[tauri::command]
async fn pptx_open(app: AppHandle, path: String) -> R<pptx::PptxDocument> {
    blocking(move || {
        let reach = reach(&app)?;
        let p = Path::new(&path);
        reach.check(p, RD)?;
        pptx::load_pptx_file(p)
    })
    .await
}

#[tauri::command]
async fn pdf_inspect(app: AppHandle, path: String) -> R<output_preview::PdfInspection> {
    blocking(move || {
        let reach = reach(&app)?;
        let p = Path::new(&path);
        reach.check(p, RD)?;
        output_preview::inspect_pdf_file(p)
    })
    .await
}

/// A separate stop number for the current direct-PDF text request (root ADR 0358).
#[tauri::command]
fn new_pdf_text_stop(window: tauri::Webview, runs: tauri::State<pdf_text::Runs>) -> R<u64> {
    window_guard::pdf_text(&window)?;
    Ok(runs.stops.new_stop("pdf-text".into()))
}

#[tauri::command]
fn stop_pdf_text(window: tauri::Webview, runs: tauri::State<pdf_text::Runs>, stop: u64) -> R<()> {
    window_guard::pdf_text(&window)?;
    runs.stops.stop(stop);
    Ok(())
}

/// One page of visible text; the caller supplies the page count already shown by rendering.
#[tauri::command]
async fn pdf_text(
    app: AppHandle,
    window: tauri::Webview,
    path: String,
    page: u32,
    max_page: u32,
    stop: u64,
) -> R<Option<pdf_text::Reply>> {
    window_guard::pdf_text(&window)?;
    pdf_text::valid_page(page, max_page)?;
    blocking(move || {
        may(&app, &path, RD)?;
        let pdf = Path::new(&path);
        pdf_open::check(pdf)?;
        let program = tool_path(&app, "shem")?;
        let runs = app.state::<pdf_text::Runs>();
        let _slot = runs.running.lock().unwrap_or_else(|e| e.into_inner());
        runs.stops.run(stop, |stopped| {
            pdf_text::extract(&program, pdf, page, stopped)
        })
    })
    .await
}

#[tauri::command]
async fn output_artifact_digest(
    app: AppHandle,
    main_path: String,
    resource_paths: Vec<String>,
) -> R<output_preview::ArtifactDigest> {
    blocking(move || {
        let reach = reach(&app)?;
        let p = Path::new(&main_path);
        reach.check(p, RD)?;
        for r in &resource_paths {
            reach.check(Path::new(r), RD)?;
        }
        output_preview::inspect_artifact_files(p, &resource_paths)
    })
    .await
}

#[tauri::command]
async fn render_font_specimen(
    app: AppHandle,
    window: tauri::WebviewWindow,
    path: String,
    text: String,
    ppem: u32,
    face: Option<u32>,
    shaping: Option<sofel_specimen::Shaping>,
) -> R<Vec<Option<String>>> {
    library_window(&window)?;
    blocking(move || {
        may(&app, &path, RD)?;
        let sofel = resolve_tool_path(&app, "sofel")?;
        let shaping = shaping.unwrap_or_default();
        sofel_specimen::render(
            &sofel,
            Path::new(&path),
            &text,
            ppem,
            face.unwrap_or(0),
            &shaping,
        )
    })
    .await
}

/// The variants of a base character (docs/adr/0192), and the specimen font they are marked by.
#[derive(serde::Serialize)]
struct VariantsFound {
    font: Option<String>,
    candidates: Vec<variants::Candidate>,
}

#[tauri::command]
async fn find_variants(app: AppHandle, project: Option<String>, base: String) -> R<VariantsFound> {
    blocking(move || {
        let mut chars = base.chars();
        let (Some(base), None) = (chars.next(), chars.next()) else {
            return Err(variants::one_char());
        };
        let font = match project {
            Some(project) => {
                let style = Path::new(&project).join("style.toml");
                let style = style.to_string_lossy().into_owned();
                may(&app, &style, RD)?;
                std::fs::read_to_string(&style)
                    .ok()
                    .and_then(|text| variants::body_ja_font(Path::new(&project), &text))
                    .filter(|font| font.is_file())
            }
            None => None,
        };
        let font = font.map(|f| f.to_string_lossy().into_owned());
        let map = match &font {
            Some(font) => {
                may(&app, font, RD)?;
                let unreadable = |e: String| variants::font_unreadable(Path::new(font), e);
                let data = std::fs::read(font).map_err(|e| unreadable(e.to_string()))?;
                Some(cmap::parse(data).map_err(unreadable)?)
            }
            None => None,
        };
        let candidates = variants::candidates(
            variants::table(),
            base as u32,
            map.as_ref().map(|m| m as &dyn variants::Coverage),
        );
        let font = font.as_deref().map(|f| web_path::shown(Path::new(f)));
        Ok(VariantsFound {
            font: font.transpose()?,
            candidates,
        })
    })
    .await
}

/// The bundled dictionaries' directory (docs/adr/0256).
fn dictionaries_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .resource_dir()
        .map(|d| d.join("resources").join("dictionaries"))
        .unwrap_or_default()
}

/// Looks the selected word up in a bundled dictionary, without any call out of the app (docs/adr/0256).
#[tauri::command]
async fn dictionary_lookup(
    app: AppHandle,
    word: String,
    manual: Option<String>,
    selection_language: Option<String>,
    document_language: Option<String>,
) -> R<dictionary::Lookup> {
    let root = dictionaries_dir(&app);
    blocking(move || {
        Ok(dictionary::lookup(
            &root,
            &word,
            manual.as_deref(),
            selection_language.as_deref(),
            document_language.as_deref(),
        ))
    })
    .await
}

#[cfg(target_os = "macos")]
fn outside(window: &tauri::WebviewWindow) -> dictionary::mac::Mac {
    dictionary::mac::Mac {
        ns_window: window.ns_window().unwrap_or(std::ptr::null_mut()),
        launched: None,
    }
}

/// Off macOS no external dictionary is called (docs/adr/0256).
#[cfg(not(target_os = "macos"))]
struct NoOutside;

#[cfg(not(target_os = "macos"))]
impl dictionary::Outside for NoOutside {
    fn monokakido(&self) -> Option<String> {
        None
    }
    fn open_with(&mut self, _app: &str, _url: &str) -> Result<(), String> {
        Err(dictionary::NO_MONOKAKIDO.to_owned())
    }
    fn system_unavailable(&self) -> Option<String> {
        Some(dictionary::NO_SYSTEM.to_owned())
    }
    fn show_definition(
        &mut self,
        _word: &str,
        _len: usize,
        _at: dictionary::Point,
    ) -> Result<(), String> {
        Err(dictionary::NO_SYSTEM.to_owned())
    }
}

#[cfg(not(target_os = "macos"))]
fn outside(_window: &tauri::WebviewWindow) -> NoOutside {
    NoOutside
}

/// Where the launch of 辞書 by 物書堂 is reported, if it was asked for.
#[cfg(target_os = "macos")]
fn launched(outside: dictionary::mac::Mac) -> Option<std::sync::mpsc::Receiver<R<()>>> {
    outside.launched
}

#[cfg(not(target_os = "macos"))]
fn launched(_outside: NoOutside) -> Option<std::sync::mpsc::Receiver<R<()>>> {
    None
}

/// Whether 辞書 by 物書堂 and the dictionary of the OS can be called (docs/adr/0256).
#[tauri::command]
async fn dictionary_external_status(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> R<std::collections::BTreeMap<String, dictionary::Availability>> {
    on_main(&app, move || {
        let outside = outside(&window);
        Ok([
            ("monokakido", dictionary::External::Monokakido),
            ("system", dictionary::External::System),
        ]
        .into_iter()
        .map(|(name, external)| {
            (
                name.to_owned(),
                dictionary::availability(&outside, external),
            )
        })
        .collect())
    })
    .await
}

/// Hands the selected word, and nothing else, to one external dictionary (docs/adr/0256).
#[tauri::command]
async fn dictionary_open_external(
    app: AppHandle,
    window: tauri::WebviewWindow,
    external: dictionary::External,
    word: String,
    at: dictionary::Point,
) -> R<()> {
    let launched = on_main(&app, move || {
        let mut outside = outside(&window);
        dictionary::open_external(&mut outside, external, &word, at)?;
        Ok(launched(outside))
    })
    .await?;
    match launched {
        Some(rx) => {
            blocking(move || {
                rx.recv_timeout(std::time::Duration::from_secs(10))
                    .map_err(|_| dictionary::launch_unknown())?
                    .map_err(dictionary::launch_failed)
            })
            .await
        }
        None => Ok(()),
    }
}

/// The specimens of variants, one line each, by Sofel in the specimen font (docs/adr/0192).
#[tauri::command]
async fn render_variant_specimens(
    app: AppHandle,
    font: String,
    text: String,
    ppem: u32,
) -> R<Vec<Option<String>>> {
    blocking(move || {
        may(&app, &font, RD)?;
        let sofel = resolve_tool_path(&app, "sofel")?;
        sofel_specimen::render(
            &sofel,
            Path::new(&font),
            &text,
            ppem,
            0,
            &sofel_specimen::Shaping::default(),
        )
    })
    .await
}

#[tauri::command]
fn write_text(app: AppHandle, path: String, content: String, create_new: Option<bool>) -> R<()> {
    may(&app, &path, WR)?;
    let at = Path::new(&path);
    if create_new.unwrap_or(false) {
        fsops::write_new_text(at, &content)
    } else {
        fsops::write_text(at, &content)
    }
    .map_err(fsops::write_failed(&path))
}

#[tauri::command]
fn exists(app: AppHandle, path: String) -> bool {
    may(&app, &path, RD).is_ok() && Path::new(&path).exists()
}

#[tauri::command]
fn make_dir(app: AppHandle, path: String) -> R<()> {
    may(&app, &path, WR)?;
    std::fs::create_dir_all(&path).map_err(fsops::make_dir_failed(&path))
}

#[tauri::command]
fn create_entry(app: AppHandle, path: String, dir: bool) -> R<()> {
    may(&app, &path, WR)?;
    fsops::create_entry(Path::new(&path), dir).map_err(fsops::create_failed(&path))
}

// A raw rename cannot prove the workspace references are covered (ADR 0265).
#[tauri::command]
fn rename_path() -> R<()> {
    Err(tree_move::rename_without_plan())
}

#[cfg(test)]
#[test]
fn adr0265_i1_direct_rename_rejects_without_a_complete_plan() {
    assert!(rename_path().unwrap_err().contains("すべての参照"));
}

fn registered_roots(app: &AppHandle) -> Vec<PathBuf> {
    config_paths(&kept_config(app), "workspaces")
}

fn editing_roots(app: &AppHandle) -> Vec<PathBuf> {
    guard::editing_workspaces(&kept_config(app))
}

fn tree_move_root(app: &AppHandle, workspace: &Path) -> R<()> {
    if !editing_roots(app).contains(&workspace.to_owned()) {
        return Err(guard::not_registered(workspace));
    }
    may(app, &workspace.to_string_lossy(), RD)
}

#[tauri::command]
async fn tree_move_inventory(app: AppHandle, workspace: PathBuf) -> R<tree_move::Inventory> {
    blocking(move || {
        tree_move_root(&app, &workspace)?;
        tree_move::inventory(&workspace)
    })
    .await
}

#[tauri::command]
async fn tree_move_read(app: AppHandle, workspace: PathBuf, path: PathBuf) -> R<Option<String>> {
    blocking(move || {
        tree_move_root(&app, &workspace)?;
        may(&app, &path.to_string_lossy(), RD)?;
        tree_move::inspect_text(&workspace, &path)
    })
    .await
}

#[tauri::command]
async fn tree_move_apply(app: AppHandle, plan: tree_move::Plan) -> R<tree_move::Outcome> {
    blocking(move || {
        tree_move_root(&app, &plan.workspace)?;
        may(&app, &plan.from.to_string_lossy(), WR)?;
        may(&app, &plan.to.to_string_lossy(), WR)?;
        for write in &plan.writes {
            may(&app, &write.path.to_string_lossy(), WR)?;
        }
        if platform::WORKING_DIRECTORY_STAYS {
            // the screen connects them again after the move (docs/adr/0339)
            app.state::<lsp::Servers>().stop_in(&plan.from)?;
        }
        tree_move::apply(&plan, &editing_roots(&app), Some(&tree_move_records(&app)?))
    })
    .await
}

/// Where the records of unfinished moves and renames stay until they are complete (docs/adr/0265).
fn tree_move_records(app: &AppHandle) -> R<PathBuf> {
    Ok(config_dir(app)?.join("rename-recovery"))
}

/// Puts back a move or rename of the workspace that a terminated process left unfinished; true when one
/// was put back (docs/adr/0265 I2).
#[tauri::command]
async fn tree_move_recover(app: AppHandle, workspace: PathBuf) -> R<bool> {
    blocking(move || {
        tree_move_root(&app, &workspace)?;
        may(&app, &workspace.to_string_lossy(), WR)?;
        tree_move::recover_held(&tree_move_records(&app)?, &workspace)
    })
    .await
}

/// The reference edits of a move made outside Aleph (docs/adr/0108): writes only, checked and put back on a
/// failure.
#[tauri::command]
async fn tree_move_write(app: AppHandle, plan: tree_move::WritePlan) -> R<tree_move::Outcome> {
    blocking(move || {
        tree_move_root(&app, &plan.workspace)?;
        for write in &plan.writes {
            may(&app, &write.path.to_string_lossy(), WR)?;
        }
        tree_move::apply_writes(&plan, &editing_roots(&app), Some(&tree_move_records(&app)?))
    })
    .await
}

/// The trash's folder in the app's config directory (docs/adr/0033).
#[tauri::command]
fn trash_dir(app: AppHandle) -> R<String> {
    let d = config_dir(&app).map_err(fsops::trash_failed)?.join("trash");
    std::fs::create_dir_all(&d).map_err(fsops::trash_failed)?;
    web_path::shown(&d)
}

#[tauri::command]
fn move_path(app: AppHandle, from: String, to: String) -> R<()> {
    may(&app, &from, WR)?;
    may(&app, &to, WR)?;
    fsops::move_path(Path::new(&from), Path::new(&to)).map_err(fsops::move_failed(&from, &to))
}

#[tauri::command]
fn remove_path(app: AppHandle, path: String) -> R<()> {
    may(&app, &path, WR)?;
    fsops::remove_path(Path::new(&path)).map_err(fsops::remove_failed(&path))
}

/// Copies a file; the source may also be one dropped from Finder (docs/adr/0050).
#[tauri::command]
fn copy_file(app: AppHandle, from: String, to: String, new_in: Option<String>) -> R<()> {
    may(&app, &from, RD)?;
    may(&app, &to, WR)?;
    if let Some(root) = new_in {
        may(&app, &root, WR)?;
        project_init::copy_new_file(Path::new(&root), Path::new(&from), Path::new(&to))
    } else {
        fsops::copy_file(Path::new(&from), Path::new(&to)).map_err(fsops::copy_failed(&from, &to))
    }
}

/// One report of a copy of dropped items, for the toast (docs/adr/0078).
#[derive(Clone, serde::Serialize)]
struct CopyProgress {
    id: u64,
    #[serde(flatten)]
    progress: dropcopy::Progress,
}

/// Copies files and folders dropped on the tree into `target` (docs/adr/0078), off the
/// main thread; reports `aleph:copy-progress` at most every 0.1 s.
#[tauri::command]
async fn copy_dropped(
    app: AppHandle,
    id: u64,
    target: String,
    paths: Vec<String>,
) -> R<Vec<dropcopy::Outcome>> {
    let reach = reach(&app)?;
    blocking(move || {
        let sources: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
        let mut gate = dropcopy::throttle(std::time::Duration::from_millis(100));
        Ok(dropcopy::copy_into(
            Path::new(&target),
            &sources,
            &|p, a| reach.check(p, a),
            &mut |p| {
                if let Some(progress) = gate(std::time::Instant::now(), p) {
                    let _ = app.emit("aleph:copy-progress", CopyProgress { id, progress });
                }
            },
        ))
    })
    .await
}

/// What a paste in the tree may use (docs/adr/0109): the general pasteboard's changeCount
/// and how many file URLs it holds.
#[derive(serde::Serialize)]
struct Board {
    count: isize,
    files: usize,
}

#[tauri::command]
async fn pasteboard_state(app: AppHandle) -> R<Board> {
    let (count, paths) = on_main(&app, handout::pasteboard).await?;
    Ok(Board {
        count,
        files: paths.len(),
    })
}

/// Copies the general pasteboard's files into `target` (docs/adr/0109). The paths come from
/// the pasteboard here, not from the WebView; like dropped paths, they may be read while the
/// app runs. Progress goes out as `aleph:copy-progress` with `id`, as for a drop.
#[tauri::command]
async fn paste_files(app: AppHandle, id: u64, target: String) -> R<Vec<dropcopy::Outcome>> {
    let (_, paths) = on_main(&app, handout::pasteboard).await?;
    if let Ok(mut d) = app.state::<Kept>().dropped.lock() {
        d.extend(paths.iter().cloned());
    }
    let reach = reach(&app)?;
    blocking(move || {
        let mut gate = dropcopy::throttle(std::time::Duration::from_millis(100));
        Ok(dropcopy::copy_into(
            Path::new(&target),
            &paths,
            &|p, a| reach.check(p, a),
            &mut |p| {
                if let Some(progress) = gate(std::time::Instant::now(), p) {
                    let _ = app.emit("aleph:copy-progress", CopyProgress { id, progress });
                }
            },
        ))
    })
    .await
}

/// The English words of a sheet that are spelled wrong (docs/adr/0030).
#[tauri::command]
fn spell_check(words: Vec<String>) -> Vec<String> {
    spell::misspelled(&words)
}

#[tauri::command]
async fn proofread_number_ranges(text: String) -> R<Vec<proofread_numbers::Range>> {
    blocking(move || Ok(proofread_numbers::ranges(&text))).await
}

/// panini's diagnostics of a gm, md or txt sheet, an experiment (docs/adr/0223).
/// Off the main thread: it runs panini and may run the login shell.
#[tauri::command]
async fn panini_lint(app: AppHandle, text: String, kind: String) -> R<Vec<panini::Diag>> {
    blocking(move || {
        let cache = cache_dir(&app)?;
        let find = || {
            panini::find(
                configured(&app, panini::NAME).as_deref(),
                &roots(&app),
                login_shell().as_deref(),
            )
        };
        panini::lint(&text, &kind, &cache, find, panini::TIMEOUT)
    })
    .await
}

/// The dependency structure of the sentence of a panini diagnostic at
/// `from`..`to` (UTF-16) of `text`, for the hover of P02005 (docs/adr/0235):
/// null when no node of the tree has the range. Not counted in the one panini
/// per sheet of the checks. Off the main thread: it runs panini and may run
/// the login shell.
#[tauri::command]
async fn panini_deps(
    app: AppHandle,
    text: String,
    kind: String,
    from: usize,
    to: usize,
) -> R<Option<panini::Deps>> {
    blocking(move || {
        let cache = cache_dir(&app)?;
        let find = || {
            panini::find(
                configured(&app, panini::NAME).as_deref(),
                &roots(&app),
                login_shell().as_deref(),
            )
        };
        panini::deps(&text, &kind, from, to, &cache, find, panini::TIMEOUT)
    })
    .await
}

/// The dependency trees that overlap a one-based source line (docs/adr/0240).
#[tauri::command]
async fn panini_deps_line(
    app: AppHandle,
    text: String,
    kind: String,
    line: usize,
) -> R<Vec<panini::LineDeps>> {
    blocking(move || {
        let cache = cache_dir(&app)?;
        let find = || {
            panini::find(
                configured(&app, panini::NAME).as_deref(),
                &roots(&app),
                login_shell().as_deref(),
            )
        };
        panini::deps_line(&text, &kind, line, &cache, find, panini::TIMEOUT)
    })
    .await
}

/// The path of panini found now with the settings and the search order, or
/// panini_lint's text when it is not found: the reload of panini (docs/adr/0227).
/// Off the main thread: it may run the login shell.
#[tauri::command]
async fn panini_find(app: AppHandle) -> R<String> {
    blocking(move || {
        panini::located(|| {
            panini::find(
                configured(&app, panini::NAME).as_deref(),
                &roots(&app),
                login_shell().as_deref(),
            )
        })
        .and_then(|p| web_path::shown(&p))
    })
    .await
}

/// Writes the raw body of the request to the path in its `path` header (percent-encoded):
/// a pasted image's bytes, without turning them into JSON (docs/adr/0031).
#[tauri::command]
fn write_bytes(app: AppHandle, request: tauri::ipc::Request<'_>) -> R<()> {
    let path = request
        .headers()
        .get("path")
        .and_then(|v| v.to_str().ok())
        .and_then(fsops::percent_decode)
        .ok_or_else(fsops::bytes_request_broken)?;
    may(&app, &path, WR)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(fsops::bytes_request_broken());
    };
    fsops::write_bytes(Path::new(&path), bytes).map_err(fsops::write_failed(&path))
}

fn list_dir_now(allowed: bool, path: &Path) -> Vec<String> {
    if allowed {
        fsops::list_dir(path)
    } else {
        vec![]
    }
}

#[tauri::command]
async fn list_dir(app: AppHandle, path: String) -> Vec<String> {
    blocking(move || Ok(list_dir_now(may(&app, &path, RD).is_ok(), Path::new(&path))))
        .await
        .unwrap_or_default()
}

/// A fresh directory in the app's cache, for rendered pages and the like.
#[tauri::command]
fn temp_dir(app: AppHandle, name: String) -> R<String> {
    if !guard::plain_name(&name) {
        return Err(fsops::temp_name_refused(&name));
    }
    let d = cache_dir(&app).map_err(fsops::temp_failed)?.join(name);
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).map_err(fsops::temp_failed)?;
    web_path::shown(&d)
}

fn plugins_path(app: &AppHandle) -> R<PathBuf> {
    let d = config_dir(app)?.join("plugins");
    std::fs::create_dir_all(&d).map_err(plugin_approval::folder_failed)?;
    Ok(d)
}

/// The folder of Aleph's own plugins (docs/adr/0017), made when missing.
#[tauri::command]
fn plugins_dir(app: AppHandle) -> R<String> {
    web_path::shown(&plugins_path(&app)?)
}

#[derive(serde::Deserialize)]
struct ExportPart {
    path: String,
    live: Option<String>,
}

/// The save panel grants exactly one write outside the registered workspaces.
#[tauri::command]
async fn export_chapters(app: AppHandle, parts: Vec<ExportPart>) -> R<bool> {
    chapter_export::check_parts(&parts)?;
    for part in &parts {
        may(&app, &part.path, RD)?;
    }
    let chosen = picked(
        app.dialog()
            .file()
            .set_title("選択した原稿を書き出す") // ADR 0189: not an error text
            .add_filter("Golem document", &["gm"])
            .blocking_save_file(),
    );
    let Some(destination) = chosen else {
        return Ok(false);
    };
    let inputs = parts
        .into_iter()
        .map(|part| chapter_export::Part {
            path: PathBuf::from(part.path),
            live: part.live,
        })
        .collect::<Vec<_>>();
    chapter_export::write_selection(Some(&destination), &inputs)?;
    Ok(true)
}

// ---- handing the tree's files to other applications (docs/adr/0077) ----

/// The names on disk of a folder's zip entries, for the screen to normalize to NFC.
#[tauri::command]
async fn zip_entries(app: AppHandle, dir: String) -> R<Vec<String>> {
    may(&app, &dir, RD)?;
    blocking(move || {
        zipout::items(Path::new(&dir)).map(|items| items.into_iter().map(|i| i.name).collect())
    })
    .await
}

/// Writes a folder as a zip where the writer picks in the save panel, with
/// the names given for the names on disk; the path written, or none when the writer stopped.
#[tauri::command]
async fn zip_folder(
    app: AppHandle,
    dir: String,
    names: Vec<(String, String)>,
) -> R<Option<String>> {
    may(&app, &dir, RD)?;
    let root = PathBuf::from(&dir);
    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "folder".into());
    let dialog = app
        .dialog()
        .file()
        .set_title("zip で書き出す") // ADR 0189: not an error text
        .set_file_name(format!("{name}.zip"))
        .add_filter("zip", &["zip"]);
    let dialog = match root.parent() {
        Some(parent) => dialog.set_directory(parent),
        None => dialog,
    };
    let Some(dest) = picked(dialog.blocking_save_file()) else {
        return Ok(None);
    };
    let names = names.into_iter().collect();
    let shown = web_path::shown(&dest)?;
    blocking(move || zipout::write(&root, &names, &dest).map(|()| Some(shown))).await
}

/// Runs `f` on the main thread, which AppKit needs, and waits for it off the async runtime.
async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce() -> R<T> + Send + 'static,
) -> R<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .map_err(messages::main_thread)?;
    blocking(move || rx.recv().map_err(messages::stopped)?).await
}

fn readable(app: &AppHandle, paths: Vec<String>) -> R<Vec<PathBuf>> {
    paths
        .into_iter()
        .map(|p| may(app, &p, RD).map(|()| PathBuf::from(p)))
        .collect()
}

/// Puts the files' URLs on the general pasteboard: Finder pastes copies of them.
#[tauri::command]
async fn copy_files(app: AppHandle, paths: Vec<String>) -> R<()> {
    let paths = readable(&app, paths)?;
    on_main(&app, move || handout::copy(&paths)).await
}

#[tauri::command]
async fn paste_text(app: AppHandle) -> R<Option<String>> {
    on_main(&app, handout::paste_text).await
}

#[tauri::command]
async fn open_pdf(app: AppHandle, path: String) -> R<()> {
    may(&app, &path, RD)?;
    pdf_open::check(Path::new(&path))?;
    blocking(move || pdf_open::open(Path::new(&path))).await
}

#[tauri::command]
async fn copy_text(app: AppHandle, text: String) -> R<()> {
    on_main(&app, move || handout::copy_text(&text)).await
}

/// Starts dragging the files out of the window, at the pointer.
#[tauri::command]
async fn drag_out(app: AppHandle, window: tauri::WebviewWindow, paths: Vec<String>) -> R<()> {
    let paths = readable(&app, paths)?;
    on_main(&app, move || {
        let ns_window = native_window(&window)?;
        handout::drag(ns_window, &paths)
    })
    .await
}

#[cfg(target_os = "macos")]
fn native_window(window: &tauri::WebviewWindow) -> R<*mut std::ffi::c_void> {
    window.ns_window().map_err(|e| {
        messages::internal_with_cause(
            "error[A16003]: ウィンドウの NSWindow を得られませんでした",
            e,
        )
    })
}

#[cfg(not(target_os = "macos"))]
fn native_window(_window: &tauri::WebviewWindow) -> R<*mut std::ffi::c_void> {
    Ok(std::ptr::null_mut())
}

// ---- choices the writer makes in native dialogs (docs/adr/0042, docs/adr/0050) ----

use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

fn confirm(app: &AppHandle, title: &str, message: &str, ok: &str) -> bool {
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            ok.into(),
            "やめる".into(), // ADR 0189: not an error text
        ))
        .blocking_show()
}

fn picked(p: Option<tauri_plugin_dialog::FilePath>) -> Option<PathBuf> {
    p.and_then(|f| f.into_path().ok())
}

// ADR 0189: not an error text
const PLUGIN_WARNING: &str = "プラグインは隔離した画面で動きます。コマンド、ステータス、保存の処理には、対象のシートの情報と本文を渡します。";

/// Asks for a `.js` and copies it into the plugins folder after the writer agrees;
/// the name copied, or none when the writer stopped.
#[tauri::command]
async fn install_plugin(app: AppHandle) -> R<Option<String>> {
    let Some(src) = picked(
        app.dialog()
            .file()
            .set_title("追加する Aleph プラグイン") // ADR 0189: not an error text
            .add_filter("JavaScript", &["js"])
            .blocking_pick_file(),
    ) else {
        return Ok(None);
    };
    let dir = plugins_path(&app)?;
    let name = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if !confirm(
        &app,
        "Aleph プラグインを追加する", // ADR 0189: not an error text
        &format!("{name} を入れますか。\n\n{PLUGIN_WARNING}"), // ADR 0189: not an error text
        "入れる",                     // ADR 0189: not an error text
    ) {
        return Ok(None);
    }
    match guard::install_plugin(&src, &dir, false)? {
        guard::Install::Copied(n) => Ok(Some(n)),
        guard::Install::Exists(n) => {
            if !confirm(
                &app,
                "Aleph プラグインを追加する", // ADR 0189: not an error text
                &format!("{n} はもう入っています。置き換えますか。"), // ADR 0189: not an error text
                "置き換える",                 // ADR 0189: not an error text
            ) {
                return Ok(None);
            }
            match guard::install_plugin(&src, &dir, true)? {
                guard::Install::Copied(n) | guard::Install::Exists(n) => Ok(Some(n)),
            }
        }
    }
}

/// Removes a plugin after the writer agrees; whether it was removed.
#[tauri::command]
async fn remove_plugin(app: AppHandle, name: String) -> R<bool> {
    let dir = plugins_path(&app)?;
    guard::plugin_file(&dir, &name)?;
    if !confirm(
        &app,
        "プラグインを外す", // ADR 0189: not an error text
        &format!("{name} を外しますか。プラグインのフォルダから消します。"), // ADR 0189: not an error text
        "外す", // ADR 0189: not an error text
    ) {
        return Ok(false);
    }
    guard::remove_plugin(&dir, &name).map(|_| true)
}

/// Opens an http(s) link from a preview in the default browser (docs/adr/0044).
#[tauri::command]
async fn open_url(url: String) -> R<()> {
    blocking(move || open_web(&url, platform::open_item)).await
}

/// Gives `open` the URL, encoded, when it is an http(s) one (docs/adr/0341).
fn open_web(url: &str, open: impl FnOnce(&OsStr) -> Result<(), platform::NotOpened>) -> R<()> {
    let u = nav::web_url(url).ok_or_else(|| {
        format!("error[A16005]: http と https のほかのリンクはブラウザで開けません：{url}。リンクの先を http か https で始まる URL にしてください")
    })?;
    open(OsStr::new(&u)).map_err(|e| {
        messages::with_cause(
            &format!("error[A16006]: ブラウザで {url} を開けませんでした。もう一度リンクを押してください"),
            e,
        )
    })
}

/// Opens the plugins folder in Finder.
#[tauri::command]
async fn open_plugins_folder(app: AppHandle) -> R<()> {
    blocking(move || open_folder(&plugins_path(&app)?, platform::open_item)).await
}

fn open_folder(
    folder: &Path,
    open: impl FnOnce(&OsStr) -> Result<(), platform::NotOpened>,
) -> R<()> {
    open(folder.as_os_str()).map_err(|e| {
        messages::with_cause(
            "error[A16007]: プラグインのフォルダを Finder で開けませんでした。もう一度「フォルダを開く」を押してください",
            e,
        )
    })
}

/// Shows a file or folder in Finder, selected (docs/adr/0053).
#[tauri::command]
async fn reveal_path(app: AppHandle, path: String) -> R<()> {
    blocking(move || {
        may(&app, &path, RD)?;
        reveal(Path::new(&path), platform::reveal_item)
    })
    .await
}

fn reveal(path: &Path, show: impl FnOnce(&Path) -> Result<(), platform::NotOpened>) -> R<()> {
    let shown = path.display();
    if !path.is_absolute() {
        return Err(messages::internal(&format!(
            "error[A16008]: 絶対パスでない項目を Finder で表示しようとしました：{shown}"
        )));
    }
    show(path).map_err(|e| {
        messages::with_cause(
            &format!("error[A16009]: {shown} を Finder で表示できませんでした。もう一度「Finder で表示」を選んでください"),
            e,
        )
    })
}

/// Adds a folder the writer picks as a workspace; the settings written, or none.
#[tauri::command]
async fn add_workspace(app: AppHandle) -> R<Option<String>> {
    let Some(dir) = picked(
        app.dialog()
            .file()
            .set_title("ワークスペースにするフォルダ") // ADR 0189: not an error text
            .blocking_pick_folder(),
    ) else {
        return Ok(None);
    };
    let path = web_path::chosen_root(&dir)?;
    let config = kept_config(&app);
    if guard::shared_library(&config)
        .is_some_and(|shared| guard::matches_template_workspace(shared, &dir))
    {
        return Err(resource_library::templates::not_a_workspace());
    }
    write_config(&app, guard::add_workspace(&config, &path)).map(Some)
}

/// Snapshots only the inputs granted by the native dialogs (docs/adr/0253).
#[tauri::command]
async fn visual_regression_open(
    app: AppHandle,
    window: tauri::WebviewWindow,
    source: visual_regression::Source,
) -> R<Option<visual_regression::Comparison>> {
    if window.label() != "main" {
        return Err(visual_regression::main_only());
    }
    let pick_pdf = |title: &str| {
        picked(
            app.dialog()
                .file()
                .set_title(title)
                .add_filter("PDF", &["pdf"])
                .blocking_pick_file(),
        )
    };
    let chosen = match source {
        visual_regression::Source::Report => picked(
            app.dialog()
                .file()
                .set_title("visual-diff フォルダ") // ADR 0189: not an error text
                .blocking_pick_folder(),
        )
        .map(visual_regression::Selection::Report),
        visual_regression::Source::Pdf => {
            // ADR 0189: not an error text
            pick_pdf("基準の PDF").and_then(|before| {
                // ADR 0189: not an error text
                pick_pdf("比較先の PDF")
                    .map(|after| visual_regression::Selection::Pdf(before, after))
            })
        }
    };
    let Some(chosen) = chosen else {
        return Ok(None);
    };
    let id = app.state::<visual_regression::Sessions>().begin();
    blocking(move || {
        let dir = tempfile::Builder::new()
            .prefix("visual-regression-")
            .tempdir_in(cache_dir(&app)?)
            .map_err(visual_regression::workspace_failed)?;
        let mut result = match chosen {
            visual_regression::Selection::Report(path) => {
                visual_regression::import(&path, dir.path())?
            }
            visual_regression::Selection::Pdf(before, after) => {
                visual_regression::compare(&tool_path(&app, "shem")?, dir.path(), &before, &after)?
            }
        };
        result.id = id;
        app.state::<visual_regression::Sessions>()
            .install(id, dir)?;
        Ok(Some(result))
    })
    .await
}

#[tauri::command]
fn visual_regression_close(app: AppHandle, window: tauri::WebviewWindow, id: u64) {
    if window.label() == "main" {
        app.state::<visual_regression::Sessions>().close(id);
    }
}

/// Picks (or, with `make`, makes) the shared library's folder.
#[tauri::command]
async fn choose_library(app: AppHandle, make: bool) -> R<Option<String>> {
    let title = if make {
        "共有ライブラリを作る場所" // ADR 0189: not an error text
    } else {
        "共有ライブラリのフォルダ" // ADR 0189: not an error text
    };
    let Some(dir) = picked(app.dialog().file().set_title(title).blocking_pick_folder()) else {
        return Ok(None);
    };
    let lib = if make {
        guard::make_library(&dir).map_err(|e| resource_library::make_failed(&dir, e))?
    } else {
        dir
    };
    let path = web_path::chosen_root(&lib)?;
    let config = kept_config(&app);
    if config_paths(&config, "workspaces")
        .iter()
        .any(|workspace| guard::matches_template_workspace(&lib, workspace))
    {
        return Err(resource_library::templates::registered_as_workspace());
    }
    write_config(&app, guard::set_path(&config, "libraryDir", &path)).map(Some)
}

/// Picks the ktav catalog folder in a native dialog (docs/adr/0317).
#[tauri::command]
async fn choose_ktav_catalog_dir(app: AppHandle) -> R<Option<String>> {
    let Some(dir) = picked(
        app.dialog()
            .file()
            .set_title("ktav のカタログフォルダ") // ADR 0189: not an error text
            .blocking_pick_folder(),
    ) else {
        return Ok(None);
    };
    ktav_library::validate_custom_catalog_dir(&dir)?;
    let path_str = web_path::shown(&dir)?;
    let config = kept_config(&app);
    write_config(&app, guard::set_path(&config, "ktavCatalogDir", &path_str)).map(Some)
}

/// Returns the resolved ktav catalog directory and its current.zip status (docs/adr/0317).
#[tauri::command]
async fn ktav_catalog_status(app: AppHandle) -> R<ktav_library::KtavCatalogStatus> {
    blocking(move || ktav_library::catalog_status(&kept_config(&app))).await
}

/// Picks an external program from the settings.
#[tauri::command]
async fn choose_binary(app: AppHandle, name: String) -> R<Option<String>> {
    let key = guard::binary_key(&name).ok_or_else(|| process::unknown(&name))?;
    let Some(p) = picked(
        app.dialog()
            .file()
            .set_title(format!("{name} のバイナリ")) // ADR 0189: not an error text
            .blocking_pick_file(),
    ) else {
        return Ok(None);
    };
    let path = web_path::shown(&p)?;
    write_config(&app, guard::set_path(&kept_config(&app), key, &path)).map(Some)
}

/// A program's path typed in the settings: written after the writer agrees,
/// or at once when emptied (back to searching).
#[tauri::command]
async fn set_binary(app: AppHandle, name: String, path: String) -> R<Option<String>> {
    let key = guard::binary_key(&name).ok_or_else(|| process::unknown(&name))?;
    let path = match path.trim() {
        "" => String::new(),
        typed => web_path::shown(Path::new(typed))?,
    };
    if !path.is_empty()
        && !confirm(
            &app,
            "バイナリを変える", // ADR 0189: not an error text
            &format!("{name} として {path} を使いますか。"), // ADR 0189: not an error text
            "使う",             // ADR 0189: not an error text
        )
    {
        return Ok(None);
    }
    write_config(&app, guard::set_path(&kept_config(&app), key, &path)).map(Some)
}

fn roots(app: &AppHandle) -> process::Roots {
    process::Roots::from_env(app.path().resource_dir().ok().map(|d| d.join("resources")))
}

/// The program's path from the settings Rust keeps (docs/adr/0042).
fn configured(app: &AppHandle, name: &str) -> Option<String> {
    guard::binary_key(name).and_then(|k| {
        kept_config(app)
            .get(k)
            .and_then(|v| v.as_str())
            .map(String::from)
    })
}

// Git work runs on the blocking pool, and checks the registered paths in Rust.
async fn git_blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, git::Error> + Send + 'static,
) -> Result<T, git::Error> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(git::Error::stopped)?
}

#[tauri::command]
async fn git_operation(
    app: AppHandle,
    cwd: PathBuf,
    operation: git::Operation,
) -> Result<git::Response, git::Error> {
    git_blocking(move || {
        git::operate_with_reach(
            || reach(&app).map_err(|error| git::Error::new(git::ErrorKind::Invalid, error)),
            &cwd,
            operation,
        )
    })
    .await
}

#[tauri::command]
async fn git_global_identity() -> Result<git::Identity, git::Error> {
    git_blocking(git::global_identity).await
}

/// Asks the writer natively before the identity of every repository changes;
/// none when the writer stopped (docs/adr/0204).
#[tauri::command]
async fn git_save_global_identity(
    app: AppHandle,
    target: PathBuf,
    name: String,
    email: String,
) -> Result<Option<git::Identity>, git::Error> {
    let agreed = confirm(
        &app,
        "Git のグローバルの設定を変える", // ADR 0189: not an error text
        &git::global_identity_question(&target, &name, &email),
        "保存する", // ADR 0189: not an error text
    );
    git_blocking(move || git::save_global_identity_answered(agreed, target, name, email)).await
}

// ---- the assistant's local inference and models (docs/adr/0081, docs/adr/0086) ----

/// The folder of the downloaded models, which only Rust reads and writes.
fn models_dir(app: &AppHandle) -> R<PathBuf> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(models::folder_failed)?
        .join("models"))
}

/// Whether the assistant is enabled in `config.json` (docs/adr/0298).
fn assistant_enabled(app: &AppHandle) -> bool {
    kept_config(app)
        .get("assistantEnabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
}

/// Where a model of the list lives: always in `models_dir` (docs/adr/0298).
fn model_path(app: &AppHandle, m: &models::Model) -> R<PathBuf> {
    models::dest_of(&models_dir(app)?, m)
}

/// The model the local connector uses now (ADR 0312 I7).
fn model_in_use(app: &AppHandle) -> R<models::Model> {
    let list = models::list();
    let config = kept_config(app);
    let chosen = config
        .get(guard::ASSISTANT_MODEL)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty());
    let dir = models_dir(app)?;
    let downloaded = models::downloaded(&dir, &list);
    let ram = models::system_ram_bytes();
    let free = models::free_disk_bytes(&dir);
    models::choose_for_environment(&list, chosen, &downloaded, ram, free)
        .cloned()
        .ok_or_else(|| models::NO_DEFAULT.into())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelInfo {
    id: String,
    name: String,
    size: u64,
    license: String,
    default: bool,
    recommended: bool,
    is_recommended_for_hardware: bool,
    installed: bool,
    in_use: bool,
    downloading: bool,
    shard_count: usize,
    meets_requirements: bool,
    requirement_note: Option<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AssistantModelsSnapshot {
    models: Vec<ModelInfo>,
    system_ram_bytes: Option<u64>,
    free_disk_bytes: Option<u64>,
    recommended_id: String,
    has_explicit_choice: bool,
}

/// The models of the list, detected hardware summary, and recommendation (ADR 0312 I10).
#[tauri::command]
fn assistant_models(app: AppHandle) -> R<AssistantModelsSnapshot> {
    let list = models::list();
    let dir = models_dir(&app)?;
    let downloaded = models::downloaded(&dir, &list);
    let config = kept_config(&app);
    let chosen = config
        .get(guard::ASSISTANT_MODEL)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty());
    let ram = models::system_ram_bytes();
    let free = models::free_disk_bytes(&dir);
    let recommended_id = models::recommended_for_environment(&list, ram, free)
        .map(|m| m.id.clone())
        .ok_or_else(|| models::NO_DEFAULT.to_string())?;
    let in_use = models::choose_for_environment(&list, chosen, &downloaded, ram, free)
        .map(|m| m.id.clone())
        .ok_or_else(|| models::NO_DEFAULT.to_string())?;
    let loading = app.state::<models::DownloadTracker>().active_id();
    let models = list
        .iter()
        .map(|m| {
            let (meets_requirements, requirement_note) =
                models::evaluate_requirements(m, ram, free);
            ModelInfo {
                id: m.id.clone(),
                name: m.name.clone(),
                size: m.size,
                license: m.license.clone(),
                default: m.default,
                recommended: m.recommended,
                is_recommended_for_hardware: m.id == recommended_id,
                installed: downloaded.contains(&m.id),
                in_use: m.id == in_use,
                downloading: loading.as_deref() == Some(m.id.as_str()),
                shard_count: m.shards().len(),
                meets_requirements,
                requirement_note,
            }
        })
        .collect();
    Ok(AssistantModelsSnapshot {
        models,
        system_ram_bytes: ram,
        free_disk_bytes: free,
        recommended_id,
        has_explicit_choice: chosen.is_some(),
    })
}

/// Downloads all shards of a model with /usr/bin/curl from its pinned revision,
/// checking disk space, confirming when above hardware thresholds, and verifying
/// each shard's SHA-256 (docs/adr/0081, docs/adr/0298, docs/adr/0312); off the main thread.
#[tauri::command]
async fn assistant_download_model(app: AppHandle, id: String) -> R<()> {
    blocking(move || {
        let list = models::list();
        let m = models::find(&list, &id)?.clone();
        let dir = models_dir(&app)?;
        let ram = models::system_ram_bytes();
        let free = models::free_disk_bytes(&dir);
        if let Some(free_bytes) = free {
            models::check_disk_space(free_bytes, m.size)?;
        }
        let (meets, note) = models::evaluate_requirements(&m, ram, free);
        if !meets && m.recommended {
            let detail = note.unwrap_or_else(|| {
                "この Mac の推奨環境を超えています".to_string() // ADR 0189: not an error text
            });
            let question = format!(
                "{} は推奨環境を超えています（{}）。動作が遅くなったり、メモリ不足で停止したりする可能性があります。ダウンロードを続けますか。", // ADR 0189: not an error text
                m.name, detail
            );
            if !confirm(
                &app,
                "モデルをダウンロードする", // ADR 0189: not an error text
                &question,
                "ダウンロードする", // ADR 0189: not an error text
            ) {
                return Ok(());
            }
        }
        let cancel = match app.state::<models::DownloadTracker>().try_start(&m.id)? {
            models::StartDownload::AlreadyInProgress => return Ok(()),
            models::StartDownload::Started(cancel) => cancel,
        };
        let out = (|| -> R<()> {
            let urls = models::https_urls("https://huggingface.co", &m)?;
            let emitter = app.clone();
            models::download_with_progress(
                Path::new("/usr/bin/curl"),
                &urls,
                &dir,
                &m,
                free,
                &cancel,
                move |progress| {
                    let _ = emitter.emit("aleph:model-download-progress", progress);
                },
            )?;
            Ok(())
        })();
        app.state::<models::DownloadTracker>().finish(&m.id);
        out
    })
    .await
}

/// Cancels an in-progress model download (docs/adr/0298).
#[tauri::command]
fn assistant_cancel_model_download(app: AppHandle) -> bool {
    app.state::<models::DownloadTracker>().cancel()
}

/// Deletes a downloaded model after the writer agrees (docs/adr/0298).
/// False when the writer stopped.
#[tauri::command]
async fn assistant_delete_model(app: AppHandle, id: String) -> R<bool> {
    blocking(move || {
        let list = models::list();
        let m = models::find(&list, &id)?.clone();
        if !confirm(
            &app,
            "モデルを消す", // ADR 0189: not an error text
            &format!("ダウンロードした {} を消しますか。", m.name), // ADR 0189: not an error text
            "消す",         // ADR 0189: not an error text
        ) {
            return Ok(false);
        }
        let dir = models_dir(&app)?;
        app.state::<llama::Local>()
            .stop_model(&models::dest_of(&dir, &m)?);
        models::delete(&dir, &list, &id)?;
        Ok(true)
    })
    .await
}

/// Chooses the model of the local connector, one of the list; returns the settings written.
#[tauri::command]
fn assistant_choose_model(app: AppHandle, id: String) -> R<String> {
    if !models::list().iter().any(|m| m.id == id) {
        return Err(models::unknown(&id));
    }
    write_config(
        &app,
        guard::set_path(&kept_config(&app), guard::ASSISTANT_MODEL, &id),
    )
}

/// Runs `f` against the llama-server of the model in use, started when needed.
fn local_paths(app: &AppHandle) -> R<(models::Model, PathBuf, PathBuf)> {
    if !assistant_enabled(app) {
        return Err(models::DISABLED.into());
    }
    let m = model_in_use(app)?;
    let model = model_path(app, &m)?;
    let bin = roots(app)
        .resources
        .map(|r| r.join("llama.cpp").join("llama-server"))
        .ok_or(assistant::NO_RESOURCES)?;
    Ok((m, model, bin))
}

fn with_local<T>(app: &AppHandle, f: impl FnOnce(&Path) -> R<T>) -> R<(T, models::Model)> {
    let (m, model, bin) = local_paths(app)?;
    let out = app
        .state::<llama::Local>()
        .with_server(&bin, &model, &std::env::temp_dir(), f)?;
    Ok((out, m))
}

#[derive(serde::Serialize)]
struct LocalAnswer {
    /// The answer's JSON as the model wrote it.
    content: String,
    model: String,
    ms: u64,
}

/// Asks the local model: the messages of app/assistant/prompt.ts, bound to the
/// answer's schema at temperature 0 without the thinking; off the main thread.
#[tauri::command]
async fn assistant_local_ask(app: AppHandle, messages: Vec<llama::Message>) -> R<LocalAnswer> {
    blocking(move || {
        let t0 = std::time::Instant::now();
        let (content, m) = with_local(&app, |sock| llama::ask(sock, &messages))?;
        Ok(LocalAnswer {
            content,
            model: m.name,
            ms: t0.elapsed().as_millis() as u64,
        })
    })
    .await
}

/// The tokens of each text, for the material's limit.
#[tauri::command]
async fn assistant_local_count(app: AppHandle, texts: Vec<String>) -> R<Vec<usize>> {
    blocking(move || with_local(&app, |sock| llama::count(sock, &texts)).map(|(n, _)| n)).await
}

/// The tokens of the messages with the chat template: the fixed part (docs/adr/0086).
#[tauri::command]
async fn assistant_local_template_count(app: AppHandle, messages: Vec<llama::Message>) -> R<usize> {
    blocking(move || {
        with_local(&app, |sock| llama::template_count(sock, &messages)).map(|(n, _)| n)
    })
    .await
}

#[tauri::command]
fn assistant_local_context(app: AppHandle) -> llama::ContextStatus {
    app.state::<llama::Local>().context_status()
}

// ---- the assistant's tab: the manual's chapters and golem check (docs/adr/0081) ----

/// A chapter of the Golem manual bundled for the material: 03-markup,
/// 04-manifest or 05-style; read by Rust from the resources (docs/adr/0042).
#[tauri::command]
fn assistant_manual(app: AppHandle, chapter: String) -> R<String> {
    let file =
        assistant::manual_file(&chapter).ok_or_else(|| assistant::not_a_chapter(&chapter))?;
    let dir = roots(&app).resources.ok_or(assistant::NO_RESOURCES)?;
    std::fs::read_to_string(dir.join("manual").join(file))
        .map_err(|e| assistant_manual::unreadable(&chapter, e))
}

fn local_manual(app: &AppHandle) -> R<assistant_manual::Manual> {
    let resources = roots(app).resources.ok_or(assistant::NO_RESOURCES)?;
    assistant_manual::Manual::load(&resources)
}

fn local_context_cap(app: &AppHandle) -> u32 {
    kept_config(app)
        .get("assistantContextLimit")
        .and_then(|v| v.as_u64())
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| llama::CONTEXT_CHOICES.contains(n))
        .unwrap_or(llama::CONTEXT_CHOICES[5])
}

fn assistant_project_for(
    app: &AppHandle,
    target: &Path,
    snapshots: Vec<assistant_project::Snapshot>,
) -> R<Option<assistant_project::Project>> {
    let config = kept_config(app);
    let workspace_roots: Vec<PathBuf> = config
        .get("workspaces")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(serde_json::Value::as_str)
        .map(PathBuf::from)
        .collect();
    assistant_project::Project::for_sheet(&workspace_roots, target, snapshots)
}

#[tauri::command]
async fn assistant_project_source(
    app: AppHandle,
    webview: tauri::Webview,
    target: PathBuf,
    name: String,
    snapshots: Vec<assistant_project::Snapshot>,
) -> R<String> {
    window_guard::host(&webview)?;
    blocking(move || {
        assistant_project_for(&app, &target, snapshots)?
            .ok_or(assistant_project::NO_PROJECT)?
            .read_source(&name)
    })
    .await
}

/// golem check --format json of each text in place of `file`, in a copy of
/// `project` in the cache; the project is not touched, and nothing goes to the
/// problems tab. Off the main thread (docs/adr/0062).
#[tauri::command]
async fn assistant_golem_check(
    app: AppHandle,
    project: String,
    file: String,
    texts: Vec<String>,
) -> R<Vec<process::Out>> {
    static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    blocking(move || {
        may(&app, &project, RD)?;
        let project = PathBuf::from(project);
        let rel = assistant::relative(&project, Path::new(&file))
            .ok_or_else(|| assistant::outside(&file))?;
        let golem = tool_path(&app, "golem")?;
        let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let work = cache_dir(&app)?.join(format!("assistant-check-{n}"));
        let args = ["check".to_string(), "--format".into(), "json".into()];
        let out = assistant::check_texts(&project, &rel, &texts, &work, |dir| {
            process::run(&golem, dir, &args)
        });
        let _ = std::fs::remove_dir_all(&work);
        out
    })
    .await
}

// ---- the assistant's connectors: local, Claude Code and Codex (docs/adr/0081) ----

/// The writer's login shell, which tells where claude, codex and panini are.
fn login_shell() -> Option<PathBuf> {
    login_shell_from(std::env::var_os("SHELL"))
}

/// The login shell when `SHELL` is `shell`. None on Windows (docs/adr/0340): Git Bash puts a path
/// of its own there, which Windows would look for on the current drive.
fn login_shell_from(shell: Option<std::ffi::OsString>) -> Option<PathBuf> {
    if cfg!(windows) {
        return None;
    }
    shell
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| Some(PathBuf::from("/bin/zsh")))
}

/// Where the CLI of `c` is: the setting Rust keeps, ~/.local/bin, Homebrew,
/// then the login shell's PATH, except on Windows.
fn connector_path(app: &AppHandle, c: connectors::Connector) -> Option<PathBuf> {
    let name = c.program()?;
    connectors::find(
        c,
        configured(app, name).as_deref(),
        &roots(app),
        login_shell().as_deref(),
    )
}

/// Whether the writer approved `c` for `mode`; asks in Rust's native dialog
/// the first time and keeps the approval in the settings only Rust changes
/// (docs/adr/0081, I6; docs/adr/0313, I1, I2).
fn connector_approved(
    app: &AppHandle,
    c: connectors::Connector,
    mode: connectors::ConnectorMode,
) -> R<bool> {
    use connectors::Connector::{Claude, Codex, Local};
    if c == Local {
        return Ok(true);
    }
    let cli_separated = matches!(c, Claude | Codex) && mode == connectors::ConnectorMode::Cli;
    let config = kept_config(app);
    let already = if cli_separated {
        guard::approved_cli(&config, c.id())
    } else {
        guard::approved(&config, c.id())
    };
    if already {
        return Ok(true);
    }
    if !confirm(
        app,
        &format!("{} を使う", c.name()), // ADR 0189: not an error text
        &connectors::notice_for(c, mode),
        "使う", // ADR 0189: not an error text
    ) {
        return Ok(false);
    }
    let next = if cli_separated {
        guard::approve_cli(&config, c.id())
    } else {
        guard::approve(&config, c.id())
    };
    write_config(app, next)?;
    Ok(true)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectorInfo {
    id: connectors::Connector,
    name: String,
    /// Found where Aleph looks (always for the local connector).
    found: bool,
    /// Approved by the writer (always for the local connector).
    approved: bool,
}

/// The connectors, whether each is found and approved; for choosing one.
/// Off the main thread: it may run the login shell.
#[tauri::command]
async fn assistant_connectors(app: AppHandle) -> R<Vec<ConnectorInfo>> {
    use connectors::Connector::{Claude, Codex, Gemini, Grok, Local};
    use connectors::ConnectorMode;
    blocking(move || {
        let config = kept_config(&app);
        let claude_cfg = connectors::claude_config_from_value(&config);
        let codex_cfg = connectors::codex_config_from_value(&config);
        let gemini_cfg = connectors::gemini_config_from_value(&config);
        let claude_found = match claude_cfg.mode {
            ConnectorMode::Api => std::env::var("ANTHROPIC_API_KEY")
                .ok()
                .is_some_and(|k| connectors::valid_anthropic_api_key(&k)),
            ConnectorMode::Cli => connector_path(&app, Claude).is_some(),
        };
        let codex_found = match codex_cfg.mode {
            ConnectorMode::Api => std::env::var("OPENAI_API_KEY")
                .ok()
                .is_some_and(|k| connectors::valid_openai_api_key(&k)),
            ConnectorMode::Cli => connector_path(&app, Codex).is_some(),
        };
        let gemini_found = match gemini_cfg.mode {
            connectors::GeminiMode::Api => std::env::var("GEMINI_API_KEY")
                .ok()
                .is_some_and(|k| connectors::valid_gemini_api_key(&k)),
            connectors::GeminiMode::Cli => connector_path(&app, Gemini).is_some(),
        };
        let grok_found = std::env::var("XAI_API_KEY")
            .ok()
            .is_some_and(|k| connectors::valid_grok_api_key(&k));
        Ok([Local, Claude, Codex, Gemini, Grok]
            .into_iter()
            .map(|c| ConnectorInfo {
                id: c,
                name: c.name().into(),
                found: match c {
                    Local => true,
                    Claude => claude_found,
                    Codex => codex_found,
                    Gemini => gemini_found,
                    Grok => grok_found,
                },
                approved: match c {
                    Local => true,
                    Claude if claude_cfg.mode == ConnectorMode::Cli => {
                        guard::approved_cli(&config, c.id())
                    }
                    Codex if codex_cfg.mode == ConnectorMode::Cli => {
                        guard::approved_cli(&config, c.id())
                    }
                    _ => guard::approved(&config, c.id()),
                },
            })
            .collect())
    })
    .await
}

/// Revokes the writer's approval of Claude Code, Codex, Gemini, or Grok
/// (docs/adr/0089, docs/adr/0310, docs/adr/0311); the next request asks again
/// in the native dialog. Nothing is written on an error.
#[tauri::command]
fn assistant_revoke(app: AppHandle, connector: String) -> R<()> {
    let next = guard::revoked(&kept_config(&app), &connector)?;
    write_config(&app, next).map(|_| ())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssistantReference {
    target: PathBuf,
    snapshots: Vec<assistant_project::Snapshot>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssistantAskRequest {
    connector: connectors::Connector,
    messages: Vec<llama::Message>,
    material: Option<Vec<String>>,
    manuscript: Option<bool>,
    source_file: Option<String>,
    reference: Option<AssistantReference>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AssistantResponse {
    #[serde(flatten)]
    answered: connectors::Answered,
    references: Vec<String>,
    reference_notes: Vec<String>,
    manual_full: Option<bool>,
    manual_note: Option<String>,
}

/// Asks the connector with the messages of app/assistant/prompt.ts.
/// External connectors still use the approval and fallback of ADR 0081.
#[tauri::command]
async fn assistant_ask(
    app: AppHandle,
    webview: tauri::Webview,
    request: AssistantAskRequest,
    preparation: tauri::ipc::Channel<bool>,
) -> R<AssistantResponse> {
    let AssistantAskRequest {
        connector,
        messages,
        material,
        manuscript,
        source_file,
        reference,
    } = request;
    window_guard::ask(reference.is_some(), &webview)?;
    blocking(move || {
        let config = kept_config(&app);
        let claude_cfg = (connector == connectors::Connector::Claude)
            .then(|| connectors::claude_config_from_value(&config));
        let claude_key = (claude_cfg.as_ref().map(|c| c.mode)
            == Some(connectors::ConnectorMode::Api))
        .then(|| std::env::var("ANTHROPIC_API_KEY").ok())
        .flatten();
        let codex_cfg = (connector == connectors::Connector::Codex)
            .then(|| connectors::codex_config_from_value(&config));
        let codex_key = (codex_cfg.as_ref().map(|c| c.mode)
            == Some(connectors::ConnectorMode::Api))
        .then(|| std::env::var("OPENAI_API_KEY").ok())
        .flatten();
        let gemini_cfg = (connector == connectors::Connector::Gemini)
            .then(|| connectors::gemini_config_from_value(&config));
        let gemini_key = (gemini_cfg.as_ref().map(|c| c.mode) == Some(connectors::GeminiMode::Api))
            .then(|| std::env::var("GEMINI_API_KEY").ok())
            .flatten();
        let grok_cfg = (connector == connectors::Connector::Grok)
            .then(|| connectors::grok_config_from_value(&config).map_err(|f| f.message))
            .transpose()?;
        let grok_key = (connector == connectors::Connector::Grok)
            .then(|| std::env::var("XAI_API_KEY").ok())
            .flatten();
        let mode = match connector {
            connectors::Connector::Claude => claude_cfg
                .as_ref()
                .map(|c| c.mode)
                .unwrap_or(connectors::ConnectorMode::Api),
            connectors::Connector::Codex => codex_cfg
                .as_ref()
                .map(|c| c.mode)
                .unwrap_or(connectors::ConnectorMode::Api),
            connectors::Connector::Gemini => match gemini_cfg.as_ref().map(|c| c.mode) {
                Some(connectors::GeminiMode::Cli) => connectors::ConnectorMode::Cli,
                _ => connectors::ConnectorMode::Api,
            },
            connectors::Connector::Grok | connectors::Connector::Local => {
                connectors::ConnectorMode::Api
            }
        };
        let bin = match (connector, mode) {
            (connectors::Connector::Local, _) => None,
            (connectors::Connector::Claude, connectors::ConnectorMode::Api) => {
                if !claude_key
                    .as_deref()
                    .is_some_and(connectors::valid_anthropic_api_key)
                {
                    return Err(connectors::not_found(connector));
                }
                None
            }
            (connectors::Connector::Codex, connectors::ConnectorMode::Api) => {
                if !codex_key
                    .as_deref()
                    .is_some_and(connectors::valid_openai_api_key)
                {
                    return Err(connectors::not_found(connector));
                }
                None
            }
            (connectors::Connector::Gemini, connectors::ConnectorMode::Api) => {
                if !gemini_key
                    .as_deref()
                    .is_some_and(connectors::valid_gemini_api_key)
                {
                    return Err(connectors::not_found(connector));
                }
                None
            }
            (connectors::Connector::Grok, _) => {
                if !grok_key
                    .as_deref()
                    .is_some_and(connectors::valid_grok_api_key)
                {
                    return Err(connectors::grok_api_key_error().into());
                }
                None
            }
            _ => {
                let path = connector_path(&app, connector);
                if path.is_none() {
                    return Err(connectors::not_found(connector));
                }
                path
            }
        };
        let approved = connector_approved(&app, connector, mode)?;
        let sections = material.unwrap_or_default();
        let manuscript = manuscript.unwrap_or(false);
        let timeout = if manuscript {
            std::time::Duration::from_secs(600)
        } else {
            connectors::TIMEOUT
        };
        let mut references = Vec::new();
        let mut reference_notes = Vec::new();
        let mut manual_full = None;
        let mut manual_note = None;
        let request = llama::SizedRequest {
            messages: &messages,
            sections: &sections,
            manuscript,
        };
        let local_fallback = |_: &[llama::Message]| {
                let (model, path, server) = local_paths(&app)?;
                let file = source_file.as_deref().unwrap_or_default();
                let manual = if golem_assistant_file(file) {
                    match local_manual(&app) {
                        Ok(manual) => Some(manual),
                        Err(error) => {
                            manual_note = Some(format!(
                                // ADR 0189: not an error text
                                "Golem の先読み資料を開けませんでした。利用できる資料で回答しました。 {error}"
                            ));
                            None
                        }
                    }
                } else {
                    None
                };
                let project = match reference
                    .filter(|_| allows_assistant_project_reference(connector, &model.id))
                    .map(|reference| {
                        assistant_project_for(&app, &reference.target, reference.snapshots)
                    })
                    .transpose()
                {
                    Ok(project) => project.flatten(),
                    Err(error) => {
                        reference_notes.push(format!(
                            // ADR 0189: not an error text
                            "対象プロジェクトの資料を開けませんでした。 {error}"
                        ));
                        None
                    }
                };
                let query = messages
                    .last()
                    .map_or("", |message| message.content.as_str());
                let mut supplemental: Vec<_> = sections.iter().take(1).cloned().collect();
                let mut fallback = supplemental.clone();
                if let Some(manual) = &manual {
                    supplemental.extend(manual.supplemental(file, query));
                    fallback.extend(manual.relevant(file, query));
                } else {
                    fallback = sections.clone();
                }
                let local = app.state::<llama::Local>();
                let answer = local.ask_local_with_progress(
                    &server,
                    &path,
                    &std::env::temp_dir(),
                    local_context_cap(&app),
                    llama::SizedRequest {
                        messages: &messages,
                        sections: &fallback,
                        manuscript,
                    },
                    llama::LocalMaterial {
                        fixed: manual.as_ref().map_or("", assistant_manual::Manual::fixed),
                        supplemental: &supplemental,
                    },
                    project.as_ref(),
                    |preparing| {
                        let _ = preparation.send(preparing);
                    },
                )?;
                references = answer.references;
                reference_notes.extend(answer.reference_notes);
                if answer.manual_note.is_some() {
                    manual_note = answer.manual_note;
                }
                manual_full = manual.map(|_| answer.manual_full);
                Ok((answer.answer, model.name))
        };
        let answered = if let Some(ref cfg) = claude_cfg {
            connectors::ask_claude_with_material(
                approved,
                bin.as_deref(),
                &std::env::temp_dir(),
                timeout,
                request,
                connectors::ApiConnectorOptions {
                    config: cfg,
                    api_key: claude_key.as_deref(),
                    curl: Path::new(connectors::CURL_PATH),
                    cancel: None,
                },
                local_fallback,
            )?
        } else if let Some(ref cfg) = codex_cfg {
            connectors::ask_codex_with_material(
                approved,
                bin.as_deref(),
                &std::env::temp_dir(),
                timeout,
                request,
                connectors::ApiConnectorOptions {
                    config: cfg,
                    api_key: codex_key.as_deref(),
                    curl: Path::new(connectors::CURL_PATH),
                    cancel: None,
                },
                local_fallback,
            )?
        } else if let Some(ref cfg) = gemini_cfg {
            connectors::ask_gemini_with_material(
                approved,
                bin.as_deref(),
                &std::env::temp_dir(),
                timeout,
                request,
                connectors::GeminiOptions {
                    config: cfg,
                    api_key: gemini_key.as_deref(),
                    curl: Path::new(connectors::CURL_PATH),
                    cancel: None,
                },
                local_fallback,
            )?
        } else if let Some(ref cfg) = grok_cfg {
            connectors::ask_grok_with_material(
                approved,
                &std::env::temp_dir(),
                timeout,
                request,
                connectors::GrokOptions {
                    config: cfg,
                    api_key: grok_key.as_deref(),
                    curl: Path::new(connectors::CURL_PATH),
                    cancel: None,
                },
                local_fallback,
            )?
        } else {
            connectors::ask_with_material(
                connector,
                approved,
                bin.as_deref(),
                &std::env::temp_dir(),
                timeout,
                request,
                local_fallback,
            )?
        };
        Ok(AssistantResponse {
            answered,
            references,
            reference_notes,
            manual_full,
            manual_note,
        })
    })
    .await
}

fn allows_assistant_project_reference(connector: connectors::Connector, model_id: &str) -> bool {
    connector == connectors::Connector::Local && model_id.starts_with("qwen")
}

fn golem_assistant_file(file: &str) -> bool {
    let name = file
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    name.ends_with(".gm")
        || name.ends_with(".emet")
        || matches!(
            name.as_str(),
            "manifest.toml" | "style.toml" | "preflight.toml"
        )
}

#[cfg(test)]
mod tests {
    use super::{messages, platform};
    use std::path::Path;

    #[test]
    fn adr0329_i1_only_a_usable_folder_is_the_shared_library_of_the_output() {
        let tmp = tempfile::tempdir().unwrap();
        let folder = tmp.path().join("library");
        let file = tmp.path().join("file");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(&file, "not a directory").unwrap();
        let chosen = |config: serde_json::Value| {
            let reach = crate::guard::Reach::new(
                &config,
                &tmp.path().join("config"),
                &tmp.path().join("cache"),
                &[],
            );
            super::shared_for_output(&config, &reach)
                .map(|shared| shared.map(std::path::Path::to_owned))
        };
        assert_eq!(chosen(serde_json::json!({})), Ok(None));
        let missing = tmp.path().join("missing");
        assert_eq!(
            chosen(serde_json::json!({ "libraryDir": missing })),
            Ok(None)
        );
        assert_eq!(chosen(serde_json::json!({ "libraryDir": file })), Ok(None));
        assert_eq!(
            chosen(serde_json::json!({ "libraryDir": folder })),
            Ok(Some(folder.clone()))
        );
    }

    #[test]
    fn adr0122_i3_project_reads_require_a_direct_local_qwen_request() {
        use crate::connectors::Connector;

        let allowed = super::allows_assistant_project_reference;
        assert!(allowed(Connector::Local, "qwen3.5-4b"));
        assert!(!allowed(Connector::Local, "another-model"));
        assert!(!allowed(Connector::Codex, "qwen3.5-4b"));
        assert!(!allowed(Connector::Claude, "qwen3.5-4b"));
    }

    #[test]
    fn adr0310_i9_gemini_never_allows_project_reference() {
        use crate::connectors::Connector;

        assert!(!super::allows_assistant_project_reference(
            Connector::Gemini,
            "qwen3.5-4b"
        ));
        assert!(!super::allows_assistant_project_reference(
            Connector::Gemini,
            "gemini-2.5-flash"
        ));
    }

    #[test]
    fn adr0311_i10_grok_never_allows_project_reference() {
        use crate::connectors::Connector;

        assert!(!super::allows_assistant_project_reference(
            Connector::Grok,
            "qwen3.5-4b"
        ));
        assert!(!super::allows_assistant_project_reference(
            Connector::Grok,
            "grok-4.7"
        ));
    }

    #[test]
    fn adr0313_i12_claude_and_codex_never_allow_project_reference() {
        use crate::connectors::Connector;

        for model in ["qwen3.5-4b", "claude-sonnet-4-6", "gpt-5"] {
            assert!(!super::allows_assistant_project_reference(
                Connector::Claude,
                model
            ));
            assert!(!super::allows_assistant_project_reference(
                Connector::Codex,
                model
            ));
        }
    }

    #[test]
    fn adr0137_i3_the_library_window_copies_as_the_library_tab_does() {
        use crate::fsops::testdir;
        use std::path::Path;
        let temp = testdir::fresh("library-window-copy");
        let put = |rel: &str, text: &str| {
            let path = temp.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        put("shared/images/logo.svg", "shared logo");
        put(
            "workspace/book/manifest.toml",
            "[metadata]\nlanguage = 'ja'\n",
        );
        put("workspace/book/images/logo.svg", "project logo");
        put(
            "outside/book/manifest.toml",
            "[metadata]\nlanguage = 'ja'\n",
        );
        let roots = || crate::resource_library::Roots {
            workspaces: vec![temp.join("workspace")],
            shared: Some(temp.join("shared")),
            plugins: temp.join("plugins"),
            disabled: vec![],
        };
        let config = serde_json::json!({
            "workspaces": [temp.join("workspace")],
            "libraryDir": temp.join("shared"),
        });
        let reach =
            crate::guard::Reach::new(&config, &temp.join("config"), &temp.join("cache"), &[]);
        let source = temp.join("shared/images/logo.svg");
        let project = temp.join("workspace/book");
        let outside = temp.join("outside/book");
        let plan = |label: &str, target: &Path| {
            super::library_copy_plan(label, &reach, &roots(), &source, target)
                .map(|p| (p.overwrite, p.revision))
        };

        // the same permission: the library and the main window may copy, a sheet window may not
        assert!(super::library_label("library").is_ok());
        assert!(super::library_label("main").is_ok());
        assert!(super::library_label("sheet-1").is_err());
        assert!(plan("sheet-1", &project).is_err());
        // the same target and the same range check
        let (overwrite, revision) = plan("library", &project).unwrap();
        assert_eq!(plan("main", &project), Ok((overwrite, revision.clone())));
        assert!(overwrite, "a different file asks to overwrite");
        assert_eq!(plan("library", &outside), plan("main", &outside));
        assert!(plan("library", &outside).is_err(), "outside the reach");
        // the same confirmation: no copy without the overwrite, then the copy with it
        for label in ["library", "main"] {
            assert!(super::library_copy_apply(
                label,
                &reach,
                &roots(),
                &source,
                &project,
                &revision,
                false
            )
            .is_err());
        }
        assert_eq!(
            std::fs::read_to_string(project.join("images/logo.svg")).unwrap(),
            "project logo"
        );
        assert!(super::library_copy_apply(
            "sheet-1",
            &reach,
            &roots(),
            &source,
            &project,
            &revision,
            true
        )
        .is_err());
        assert_eq!(
            std::fs::read_to_string(project.join("images/logo.svg")).unwrap(),
            "project logo"
        );
        super::library_copy_apply(
            "library",
            &reach,
            &roots(),
            &source,
            &project,
            &revision,
            true,
        )
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(project.join("images/logo.svg")).unwrap(),
            "shared logo"
        );
    }

    #[test]
    fn adr0340_i5_windows_looks_for_a_tool_without_the_login_shell() {
        use crate::panini;
        use crate::platform::testkit;
        let d = crate::fsops::testdir::fresh("login-shell");
        let asked = d.join("asked");
        let shell = testkit::fake_tool(
            &d,
            "shell",
            &format!("echo asked > {}\n", testkit::quoted(&asked)),
        );
        let roots = crate::process::Roots {
            home: Some(d.join("home")),
            resources: None,
            homebrew: d.join("brew"),
            path: None,
        };
        let login = super::login_shell_from(Some(shell.clone().into()));
        assert_eq!(login, (!cfg!(windows)).then_some(shell));
        let found = panini::located(|| panini::find(None, &roots, login.as_deref()));
        assert_eq!(found, Err(panini::NOT_FOUND.to_string()));
        assert_eq!(asked.exists(), !cfg!(windows));
        let default = (!cfg!(windows)).then(|| std::path::PathBuf::from("/bin/zsh"));
        assert_eq!(super::login_shell_from(None), default);
        assert_eq!(super::login_shell_from(Some("".into())), default);
    }

    #[test]
    fn work_off_the_main_thread_gives_what_it_gave_before() {
        // docs/adr/0062: a program run in spawn_blocking returns the same Out, and errors stay errors
        let out = tauri::async_runtime::block_on(super::blocking(|| {
            crate::process::run(
                &crate::platform::testkit::shell(),
                std::path::Path::new("/"),
                &["-c".into(), "printf out; printf err >&2; exit 3".into()],
            )
        }))
        .unwrap();
        assert_eq!(
            (out.code, out.stdout.as_str(), out.stderr.as_str()),
            (3, "out", "err")
        );
        let e: super::R<()> = tauri::async_runtime::block_on(super::blocking(|| {
            Err("git が見つかりません".to_string())
        }));
        assert_eq!(e, Err("git が見つかりません".to_string()));
    }

    #[test]
    fn reveal_shows_only_an_absolute_path() {
        // docs/adr/0053
        let file = Path::new(if cfg!(windows) {
            "C:/w/p/a.gm"
        } else {
            "/w/p/a.gm"
        });
        let shown = std::cell::RefCell::new(Vec::new());
        let show = |path: &Path| {
            shown.borrow_mut().push(path.to_owned());
            Ok(())
        };
        assert_eq!(super::reveal(file, show), Ok(()));
        for bad in ["-a.gm", "p/a.gm"] {
            let error = super::reveal(Path::new(bad), show).unwrap_err();
            assert!(error.contains(messages::INTERNAL_REPORT), "{error}");
        }
        assert_eq!(*shown.borrow(), [file]);
    }

    #[test]
    fn adr0341_i1_only_an_encoded_web_url_reaches_the_system() {
        for bad in [
            "file:///C:/a.exe",
            "javascript:alert(1)",
            "",
            "C:/a.exe",
            "https://",
        ] {
            let result = super::open_web(bad, |url| panic!("opened {url:?}"));
            assert!(result.is_err(), "{bad}");
        }
        for (given, opened) in [
            (
                "https://example.com/a b?\"&calc",
                "https://example.com/a%20b?%22&calc",
            ),
            (
                "http://example.com/\u{1}\u{3000}#\" \u{7f}",
                "http://example.com/%01%E3%80%80#%22%20%7F",
            ),
        ] {
            let result = super::open_web(given, |url| {
                assert_eq!(url, opened);
                Ok(())
            });
            assert_eq!(result, Ok(()));
        }
    }

    #[test]
    fn adr0341_i2_the_plugins_folder_is_opened_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let result = super::open_folder(dir.path(), |folder| {
            assert_eq!(folder, dir.path());
            Ok(())
        });
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn adr0341_i4_a_refusal_reaches_the_screen_with_its_reason() {
        let refused = || Err(platform::NotOpened::Refused("no app".into()));
        let not_started = || {
            Err(platform::NotOpened::NotStarted(std::io::Error::other(
                "no open",
            )))
        };
        let file = std::env::temp_dir().join("a.gm");
        assert_eq!(
            super::open_web("https://example.com/", |_| refused()).unwrap_err(),
            "error[A16006]: ブラウザで https://example.com/ を開けませんでした。もう一度リンクを押してください（no app）"
        );
        assert_eq!(
            super::open_folder(&file, |_| refused()).unwrap_err(),
            "error[A16007]: プラグインのフォルダを Finder で開けませんでした。もう一度「フォルダを開く」を押してください（no app）"
        );
        assert_eq!(
            super::reveal(&file, |_| not_started()).unwrap_err(),
            format!("error[A16009]: {} を Finder で表示できませんでした。もう一度「Finder で表示」を選んでください（no open）", file.display())
        );
    }

    #[test]
    fn debug_build_follows_debug_assertions() {
        // cargo test builds with debug assertions (docs/adr/0052)
        assert_eq!(super::debug_build(), cfg!(debug_assertions));
        assert!(super::debug_build());
    }

    #[test]
    fn the_bundled_versions_come_from_tools_versions() {
        assert!(super::bundled_version("golem").starts_with('v'));
        assert!(super::bundled_version("shem").starts_with('v'));
        assert_eq!(super::bundled_version("sofel"), "v1.0.0-rc6");
        assert_eq!(super::bundled_version("none"), "");
    }

    #[test]
    fn no_command_takes_the_program_to_run_from_the_webview() {
        // the programs come from the settings Rust keeps (docs/adr/0042)
        let src = include_str!("lib.rs");
        let needle = ["bin: Option", "<String>"].concat();
        assert!(!src.contains(&needle));
    }
}

// ---- the main window's position and size (docs/adr/0004) ----

fn window_file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("window.json"))
}

fn restore_window(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let saved: Option<window::Rect> = window_file(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|t| serde_json::from_str(&t).ok());
    let displays: Vec<window::Rect> = win
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| window::Rect {
            x: m.position().x,
            y: m.position().y,
            w: m.size().width,
            h: m.size().height,
        })
        .collect();
    match window::restore_to(saved, &displays) {
        Some(r) => {
            let _ = win.set_size(tauri::PhysicalSize::new(r.w, r.h));
            let _ = win.set_position(tauri::PhysicalPosition::new(r.x, r.y));
        }
        None => {
            let _ = win.set_size(tauri::LogicalSize::new(1500.0, 950.0));
            let _ = win.center();
        }
    }
}

fn save_window(win: &tauri::Window) {
    if win.label() != "main"
        || win.is_minimized().unwrap_or(false)
        || win.is_fullscreen().unwrap_or(false)
    {
        return;
    }
    let (Ok(p), Ok(z)) = (win.outer_position(), win.outer_size()) else {
        return;
    };
    let r = window::Rect {
        x: p.x,
        y: p.y,
        w: z.width,
        h: z.height,
    };
    if let (Some(path), Ok(json)) = (window_file(win.app_handle()), serde_json::to_string(&r)) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, json);
    }
}

// ---- golem and shem (docs/adr/0008) ----

fn tool_path(app: &AppHandle, name: &str) -> R<PathBuf> {
    if name != "golem" && name != "shem" {
        return Err(process::unknown(name));
    }
    resolve_tool_path(app, name)
}

fn resolve_tool_path(app: &AppHandle, name: &str) -> R<PathBuf> {
    let r = roots(app);
    let bin = configured(app, name);
    process::find(name, bin.as_deref(), &process::TOOL_ORDER, &r).ok_or_else(|| {
        process::not_found(
            name,
            bin.as_deref().filter(|b| !b.is_empty()),
            &process::searched(name, &process::TOOL_ORDER, &r),
        )
    })
}

/// Runs golem or shem with its arguments, in `cwd` (a project's root); off the main thread (docs/adr/0062).
/// `export` marks the writer's own build, whose outputs get the lists of their fonts (docs/adr/0375);
/// without it only a galley and the list of the targets are built (docs/adr/0377).
#[tauri::command]
async fn tool(
    app: AppHandle,
    name: String,
    cwd: String,
    args: Vec<String>,
    export: Option<bool>,
) -> R<process::Out> {
    blocking(move || {
        let export = export.unwrap_or(false);
        guard::allowed_tool(&name, &args, export)?;
        let out = tool_now(&app, name, cwd, args, export, &stops::Stop::NEVER)?;
        Ok(out.expect("nothing can stop this run"))
    })
    .await
}

/// A number for one run of `tool_stoppable`; `page` names this load of the webview (docs/adr/0353).
#[tauri::command]
fn new_stop(stops: tauri::State<stops::Stops>, page: String) -> u64 {
    stops.new_stop(page)
}

/// `tool` for the page preview, but for its builds (docs/adr/0377): None when `stop_tool` got the
/// number first, or during the run (docs/adr/0353).
#[tauri::command]
async fn tool_stoppable(
    app: AppHandle,
    stop: u64,
    name: String,
    cwd: String,
    args: Vec<String>,
) -> R<Option<process::Out>> {
    blocking(move || {
        app.state::<stops::Stops>().run(stop, |stop| {
            guard::allowed_stoppable(&name, &args)?;
            tool_now(&app, name, cwd, args, false, stop)
        })
    })
    .await
}

/// Stops a run of `tool_stoppable` with what it started, or keeps it from starting (docs/adr/0353).
#[tauri::command]
fn stop_tool(stops: tauri::State<stops::Stops>, stop: u64) {
    stops.stop(stop);
}

/// Runs golem with the style panel's unsaved files on its standard input (docs/adr/0254); its build is a trial that writes no output (docs/adr/0333).
#[tauri::command]
async fn tool_input(
    app: AppHandle,
    cwd: String,
    args: Vec<String>,
    input: String,
) -> R<process::Out> {
    blocking(move || {
        let reach = reach(&app)?;
        let project = Path::new(&cwd);
        guard::allowed_input(&args, project, &reach)?;
        let access = if args.first().is_some_and(|a| a == "build") {
            WR
        } else {
            RD
        };
        reach.check(project, access)?;
        process::run_input(&tool_path(&app, "golem")?, project, &args, &input)
    })
    .await
}

fn tool_now(
    app: &AppHandle,
    name: String,
    cwd: String,
    args: Vec<String>,
    export: bool,
    stop: &stops::Stop,
) -> R<Option<process::Out>> {
    // every argument, and the paths in them, against the reach (docs/adr/0203)
    let reach = reach(app)?;
    let project = Path::new(&cwd);
    guard::allowed(&name, &args, project, &reach)?;
    reach.check(project, RD)?;
    let program = tool_path(app, &name)?;
    if name == "golem" && args.first().is_some_and(|arg| arg == "build") {
        reach.check(project, WR)?;
        let mut bom = |ktav_args: &[String], input: &str| {
            output_font_bom(app, project, ktav_args, input, stop)
        };
        let boms = if export {
            font_output::FontBoms::Write(&mut bom)
        } else {
            font_output::FontBoms::Skip
        };
        return font_output::build(
            &program,
            project,
            &lock_cache(app)?,
            (&args, boms),
            stop,
            &mut |ktav_args| output_font_ktav(app, project, ktav_args),
            &mut |id| missing_output_font(app, project, id),
        )
        .map(|out| {
            out.map(|(out, recording)| {
                // the writer does not wait for it (docs/adr/0378)
                if let Some(recording) = recording {
                    std::thread::spawn(move || recording.write());
                }
                out
            })
        });
    }
    process::run_stoppable(&program, project, &args, stop)
}

/// Builds one target for the output preview, in a folder Rust chooses in the app's cache;
/// the webview names no path but the project's (docs/adr/0330).
#[tauri::command]
async fn build_output_preview(
    app: AppHandle,
    project: String,
    target: font_output::PreviewTarget,
    profile: font_output::PreviewProfile,
) -> R<font_output::PreviewBuild> {
    blocking(move || {
        may(&app, &project, WR)?;
        let project = Path::new(&project);
        font_output::preview(
            &tool_path(&app, "golem")?,
            project,
            &cache_dir(&app)?,
            (target, profile),
            &mut |ktav_args| output_font_ktav(&app, project, ktav_args),
            &mut |id| missing_output_font(&app, project, id),
        )
    })
    .await
}

/// Builds a preview of the pages or of the text, in a folder Rust chooses in the app's cache
/// (docs/adr/0377). `stop` is a number of `new_stop`; None when it was stopped (docs/adr/0353).
#[tauri::command]
async fn build_page_preview(
    app: AppHandle,
    project: String,
    output: font_output::PagePreview,
    stop: Option<u64>,
) -> R<Option<font_output::PreviewBuild>> {
    blocking(move || {
        let build = |stop: &stops::Stop| {
            may(&app, &project, WR)?;
            let project = Path::new(&project);
            font_output::page_preview(
                &tool_path(&app, "golem")?,
                project,
                &cache_dir(&app)?,
                &output,
                stop,
                &mut |ktav_args| output_font_ktav(&app, project, ktav_args),
                &mut |id| missing_output_font(&app, project, id),
            )
        };
        match stop {
            Some(number) => app.state::<stops::Stops>().run(number, build),
            None => build(&stops::Stop::NEVER),
        }
    })
    .await
}

/// The folder of the files of `build_page_preview`, whether or not they were built yet.
#[tauri::command]
async fn page_preview_dir(
    app: AppHandle,
    project: String,
    output: font_output::PagePreview,
) -> R<String> {
    blocking(move || {
        may(&app, &project, RD)?;
        let dir = font_output::page_preview_dir(&cache_dir(&app)?, Path::new(&project), &output)?;
        web_path::shown(&dir)
    })
    .await
}

/// What changed since each output in the project's `build/` was exported (docs/adr/0378). `unsaved`
/// has the files, from the project, with edits that are not on the disk.
#[tauri::command]
async fn export_states(
    app: AppHandle,
    project: String,
    unsaved: Vec<String>,
) -> R<Vec<font_output::Export>> {
    blocking(move || {
        may(&app, &project, RD)?;
        font_output::export_states(
            Path::new(&project),
            &lock_cache(&app)?,
            tool_path(&app, "golem").ok().as_deref(),
            &unsaved,
        )
    })
    .await
}

/// The fonts that a sheet of the project may embed, approved since the app started (docs/adr/0361).
#[tauri::command]
async fn approved_sheet_fonts(
    app: AppHandle,
    project: String,
) -> R<Vec<font_output::ApprovedFont>> {
    blocking(move || {
        may(&app, &project, RD)?;
        app.state::<font_output::SheetFonts>()
            .approved(Path::new(&project))
    })
    .await
}

/// Checks the fonts that Golem asks for before it writes the PDF of a sheet, as a whole build does
/// (docs/adr/0361), and gives every font approved for the project.
#[tauri::command]
async fn approve_sheet_fonts(
    app: AppHandle,
    project: String,
    fonts: Vec<font_output::Font>,
) -> R<Vec<font_output::ApprovedFont>> {
    blocking(move || {
        may(&app, &project, RD)?;
        let project = Path::new(&project);
        app.state::<font_output::SheetFonts>().approve(
            project,
            &fonts,
            &mut |ktav_args| output_font_ktav(&app, project, ktav_args),
            &mut |id| missing_output_font(&app, project, id),
        )
    })
    .await
}

/// Why the shared font approved for the output cannot be used (docs/adr/0329).
fn missing_output_font(app: &AppHandle, project: &Path, id: &str) -> Option<String> {
    let config = kept_config(app);
    font_output::missing_shared_font(guard::shared_library(&config), id, |ktav_args| {
        output_font_ktav(app, project, ktav_args)
    })
}

fn output_font_ktav(app: &AppHandle, project: &Path, args: &[String]) -> R<serde_json::Value> {
    let ktav = resolve_tool_path(app, "ktav")?;
    let config = kept_config(app);
    let catalog = ktav_library::resolve_catalog(&config)?;
    let shared = shared_for_output(&config, &reach(app)?)?;
    ktav_library::run_for_output(shared, &ktav, &catalog, project, args)
}

/// [`output_font_ktav`] for the list of an output's fonts (docs/adr/0375).
fn output_font_bom(
    app: &AppHandle,
    project: &Path,
    args: &[String],
    input: &str,
    stop: &stops::Stop,
) -> R<Vec<u8>> {
    let ktav = resolve_tool_path(app, "ktav")?;
    let config = kept_config(app);
    let catalog = ktav_library::resolve_catalog(&config)?;
    let shared = shared_for_output(&config, &reach(app)?)?;
    ktav_library::font_bom(shared, &ktav, &catalog, project, args, input, stop)
}

/// The shared library that takes part in checking the output's fonts (docs/adr/0329).
fn shared_for_output<'a>(
    config: &'a serde_json::Value,
    reach: &guard::Reach,
) -> R<Option<&'a Path>> {
    let shared = resource_library::usable_shared_folder(guard::shared_library(config));
    if let Some(shared) = shared {
        reach.check(shared, WR)?;
    }
    Ok(shared)
}

#[tauri::command]
async fn review_output_fonts(
    app: AppHandle,
    cwd: String,
    args: Vec<String>,
    include_editions: bool,
) -> R<Vec<font_output::Review>> {
    blocking(move || {
        may(&app, &cwd, RD)?;
        let project = Path::new(&cwd);
        font_output::review(
            &tool_path(&app, "golem")?,
            project,
            &args,
            include_editions,
            |request| output_font_ktav(&app, project, request),
            || {
                resolve_tool_path(&app, "ktav")
                    .is_ok_and(|ktav| ktav_library::reads_terms(&ktav, project))
            },
        )
    })
    .await
}

#[tauri::command]
async fn remember_output_fonts(
    app: AppHandle,
    cwd: String,
    args: Vec<String>,
    selections: Vec<font_output::Choice>,
) -> R<()> {
    blocking(move || {
        may(&app, &cwd, WR)?;
        font_output::remember(
            &tool_path(&app, "golem")?,
            Path::new(&cwd),
            &lock_cache(&app)?,
            &args,
            selections,
            |id| {
                output_font_ktav(
                    &app,
                    Path::new(&cwd),
                    &["show".into(), "--".into(), id.to_owned()],
                )
            },
        )
    })
    .await
}

#[tauri::command]
async fn add_output_font_permission(
    app: AppHandle,
    cwd: String,
    args: Vec<String>,
    inputs: Vec<font_output::PermissionInput>,
) -> R<font_output::AddOutcome> {
    blocking(move || {
        may(&app, &cwd, WR)?;
        let project = Path::new(&cwd);
        let ktav = resolve_tool_path(&app, "ktav")?;
        let config = kept_config(&app);
        let catalog = ktav_library::resolve_catalog(&config)?;
        let shared = shared_for_output(&config, &reach(&app)?)?;
        font_output::add_permissions(
            &tool_path(&app, "golem")?,
            project,
            &lock_cache(&app)?,
            &args,
            inputs,
            |request| ktav_library::run_for_permission(shared, &ktav, &catalog, project, request),
        )
    })
    .await
}

#[tauri::command]
async fn revoke_output_font_permission(app: AppHandle, cwd: String, id: String) -> R<()> {
    blocking(move || {
        may(&app, &cwd, WR)?;
        let project = Path::new(&cwd);
        font_output::revoke_permission(project, &id, |request| {
            output_font_ktav(&app, project, request)
        })
    })
    .await
}

/// Initializes exactly one registered workspace root (ADR 0101).
#[tauri::command]
async fn initialize_workspace_project(app: AppHandle, root: String) -> R<()> {
    blocking(move || {
        let config = kept_config(&app);
        if guard::shared_library(&config)
            .is_some_and(|shared| guard::matches_template_workspace(shared, Path::new(&root)))
        {
            return Err(resource_library::templates::project_at_root());
        }
        let registered = config
            .get("workspaces")
            .and_then(|paths| paths.as_array())
            .is_some_and(|paths| {
                paths
                    .iter()
                    .any(|path| path.as_str() == Some(root.as_str()))
            });
        if !registered {
            return Err(guard::not_registered(Path::new(&root)));
        }
        may(&app, &root, WR)?;
        let golem = tool_path(&app, "golem")?;
        project_init::initialize(Path::new(&root), &cache_dir(&app)?, |cwd, args| {
            process::run(&golem, cwd, args)
        })
    })
    .await
}

// ---- building .emet files to WebAssembly (docs/adr/0252) ----

fn registered_workspaces(app: &AppHandle) -> Vec<PathBuf> {
    kept_config(app)
        .get("workspaces")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(serde_json::Value::as_str)
        .map(PathBuf::from)
        .collect()
}

#[tauri::command]
async fn plan_emet_wasm(
    app: AppHandle,
    source: String,
    project: Option<String>,
    destination: Option<String>,
) -> R<emet_wasm::EmetWasmPlan> {
    blocking(move || {
        let reach = reach(&app)?;
        let workspaces = registered_workspaces(&app);
        emet_wasm::plan_emet_wasm_with_roots(
            &workspaces,
            &reach,
            Path::new(&source),
            project.as_deref().map(Path::new),
            destination.as_deref().map(Path::new),
        )
    })
    .await
}

#[tauri::command]
async fn pick_emet_wasm_destination(app: AppHandle, source: String) -> R<Option<String>> {
    may(&app, &source, RD)?;
    let source_path = PathBuf::from(&source);
    let stem = source_path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "module".to_string());
    let dialog = app
        .dialog()
        .file()
        .set_title("Wasm の保存先") // ADR 0189: not an error text
        .set_file_name(format!("{stem}.wasm"))
        .add_filter("WebAssembly", &["wasm"]);
    let dialog = match source_path.parent() {
        Some(parent) => dialog.set_directory(parent),
        None => dialog,
    };
    picked(dialog.blocking_save_file())
        .map(|p| web_path::shown(&p))
        .transpose()
}

#[tauri::command]
async fn run_emet_wasm(
    app: AppHandle,
    source: String,
    project: Option<String>,
    destination: Option<String>,
    revision: String,
    overwrite: bool,
) -> R<emet_wasm::EmetWasmOutcome> {
    blocking(move || {
        let r = roots(&app);
        let expected_sha256 = emet_wasm::expected_emet_sha256(r.resources.as_deref())?;
        let emet_bin =
            emet_wasm::verify_bundled_emet(r.resources.as_deref(), Some(&expected_sha256))?;
        let reach = reach(&app)?;
        let workspaces = registered_workspaces(&app);
        emet_wasm::run_emet_wasm_with(
            &emet_bin,
            &workspaces,
            &reach,
            Path::new(&source),
            project.as_deref().map(Path::new),
            destination.as_deref().map(Path::new),
            &revision,
            overwrite,
            emet_wasm::active_builds(),
        )
    })
    .await
}

// ---- the soft proof of the pages (docs/adr/0243) ----

/// shem.wasm with the soft-proof API: by `ALEPH_SHEM_WASM`, else beside the shem binary.
#[tauri::command]
async fn proof_wasm(app: AppHandle) -> R<tauri::ipc::Response> {
    let shem = resolve_tool_path(&app, "shem").ok();
    let env = std::env::var_os("ALEPH_SHEM_WASM").map(PathBuf::from);
    blocking(move || {
        soft_proof::read_wasm(&soft_proof::wasm_candidates(env, shem.as_deref()))
            .map(tauri::ipc::Response::new)
    })
    .await
}

/// The CMYK profile the writer picks, read and checked here; empty when the writer stopped.
#[tauri::command]
async fn proof_pick_profile(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> R<tauri::ipc::Response> {
    let Some(path) = picked(
        app.dialog()
            .file()
            .set_parent(&window)
            .set_title("印刷条件の ICC プロファイルを選ぶ") // ADR 0189: not an error text
            .add_filter("ICC profile", &["icc", "icm"])
            .blocking_pick_file(),
    ) else {
        return Ok(tauri::ipc::Response::new(Vec::new()));
    };
    blocking(move || soft_proof::read_profile(&path).map(tauri::ipc::Response::new)).await
}

/// Writes a confirmed proof PNG where the writer picks; the path, or none when the writer stopped.
#[tauri::command]
async fn proof_save_png(app: AppHandle, request: tauri::ipc::Request<'_>) -> R<Option<String>> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(fsops::bytes_request_broken());
    };
    soft_proof::check_png(bytes)?;
    let name = request
        .headers()
        .get("name")
        .and_then(|v| v.to_str().ok())
        .and_then(fsops::percent_decode)
        .unwrap_or_else(|| "proof.png".into());
    let bytes = bytes.clone();
    let Some(dest) = picked(
        app.dialog()
            .file()
            .set_title("分版の画像を保存する") // ADR 0189: not an error text
            .set_file_name(name)
            .add_filter("PNG", &["png"])
            .blocking_save_file(),
    ) else {
        return Ok(None);
    };
    let shown = web_path::shown(&dest)?;
    blocking(move || {
        fsops::write_bytes(&dest, &bytes).map_err(fsops::write_failed(&dest.to_string_lossy()))?;
        Ok(Some(shown))
    })
    .await
}

// ---- search (docs/adr/0015) ----

#[derive(serde::Deserialize)]
struct SearchArgs {
    roots: Vec<String>,
    pattern: String,
    regex: bool,
    case_sensitive: bool,
    kinds: Vec<String>,
    limit: usize,
}

#[derive(serde::Deserialize)]
struct ReplaceArgs {
    roots: Vec<String>,
    pattern: String,
    regex: bool,
    case_sensitive: bool,
    kinds: Vec<String>,
    with: String,
    /// The chosen matches by path; none for every match.
    only: Option<std::collections::HashMap<String, Vec<replace::Spot>>>,
    /// The open sheets, replaced in their editors instead.
    leave: Vec<String>,
}

/// Replaces across files (docs/adr/0032), off the main thread.
#[tauri::command]
async fn replace_files(app: AppHandle, args: ReplaceArgs) -> R<Vec<replace::FileResult>> {
    for r in &args.roots {
        may(&app, r, WR)?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let roots: Vec<&Path> = args.roots.iter().map(Path::new).collect();
        let kinds: Vec<&str> = args.kinds.iter().map(String::as_str).collect();
        replace::replace_files(
            &roots,
            &search::Query {
                pattern: &args.pattern,
                regex: args.regex,
                case_sensitive: args.case_sensitive,
                kinds: &kinds,
                limit: usize::MAX,
            },
            &args.with,
            args.only.as_ref(),
            &args.leave,
        )
    })
    .await
    .map_err(messages::stopped)?
}

/// An open sheet's text with its matches replaced by the same rules as the files.
#[tauri::command]
fn replace_text(
    text: String,
    pattern: String,
    regex: bool,
    case_sensitive: bool,
    with: String,
    only: Option<Vec<replace::Spot>>,
) -> R<replace::Replaced> {
    let re = replace::build(&pattern, regex, case_sensitive)?;
    Ok(replace::replace_text(
        &text,
        &re,
        regex,
        &with,
        only.as_deref(),
    ))
}

/// What each matched text becomes (the search panel's lines after the replacement).
#[tauri::command]
fn replace_preview(
    matched: Vec<String>,
    pattern: String,
    regex: bool,
    case_sensitive: bool,
    with: String,
) -> R<Vec<String>> {
    let re = replace::build(&pattern, regex, case_sensitive)?;
    Ok(replace::preview(&matched, &re, regex, &with))
}

/// Runs off the main thread: a search over many files takes a while.
#[tauri::command]
async fn search_files(app: AppHandle, args: SearchArgs) -> R<search::Found> {
    for r in &args.roots {
        may(&app, r, RD)?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let roots: Vec<&Path> = args.roots.iter().map(Path::new).collect();
        let kinds: Vec<&str> = args.kinds.iter().map(String::as_str).collect();
        search::search(
            &roots,
            &search::Query {
                pattern: &args.pattern,
                regex: args.regex,
                case_sensitive: args.case_sensitive,
                kinds: &kinds,
                limit: args.limit,
            },
        )
    })
    .await
    .map_err(messages::stopped)?
}

// ---- golem lsp (docs/adr/0009) ----

/// Starts `golem lsp` in a project; its messages arrive as `lsp-<id>` events,
/// and `lsp-<id>-exit` when it ends.
#[tauri::command]
async fn lsp_start(app: AppHandle, id: String, cwd: String, temporary: bool) -> R<()> {
    blocking(move || {
        let cwd = Path::new(&cwd).canonicalize().map_err(|e| e.to_string())?;
        may(&app, &cwd.to_string_lossy(), RD)?;
        let program = tool_path(&app, "golem")?;
        let (a, b) = (app.clone(), app.clone());
        let (ev, exit) = (format!("lsp-{id}"), format!("lsp-{id}-exit"));
        app.state::<lsp::Servers>().start(
            &id,
            &program,
            &["lsp"],
            &cwd,
            temporary,
            (
                move |m| {
                    let _ = a.emit(&ev, m);
                },
                move || {
                    let _ = b.emit(&exit, ());
                },
            ),
        )
    })
    .await
}

/// ⌘Q (docs/adr/0011): the frontend saves first and then calls `quit`;
/// if it does not answer, the app quits anyway after a few seconds.
fn request_quit(app: &AppHandle) {
    if app.get_webview_window("main").is_none() {
        return app.exit(0);
    }
    let _ = app.emit("aleph:quit", ());
    let h = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(5));
        h.exit(0);
    });
}

/// The frontend saved its sheets: quit now.
#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

/// Greys 画面を再読み込み out while there is no main window (docs/adr/0135).
fn sync_reload_item(app: &AppHandle, main_exists: bool) {
    if let Some(item) = app.try_state::<reload_menu::Item>() {
        let _ = item
            .0
            .set_enabled(reload_menu::spec(cfg!(debug_assertions), main_exists).enabled);
    }
}

/// The menu bar: the default items, with Quit going through `request_quit` and Close Window on ⇧⌘W.
fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as P, Submenu};
    let quit = MenuItem::with_id(app, "quit", "Aleph を終了", true, Some("CmdOrCtrl+Q"))?; // ADR 0189: not an error text
    let library = MenuItem::with_id(app, "open-library", "ライブラリを開く", true, None::<&str>)?; // ADR 0189: not an error text
                                                                                                   // ⌘W closes a tab in the page (docs/adr/0024); the window closes with ⇧⌘W
    let close = MenuItem::with_id(
        app,
        "close_window",
        "ウインドウを閉じる", // ADR 0189: not an error text
        true,
        Some("CmdOrCtrl+Shift+W"),
    )?;
    // 画面を再読み込み: in every build, on ⌘R only in the development build (docs/adr/0135)
    let r = reload_menu::spec(
        cfg!(debug_assertions),
        app.get_webview_window("main").is_some(),
    );
    let reload = MenuItem::with_id(app, r.id, r.label, r.enabled, r.accelerator)?;
    app.manage(reload_menu::Item(reload.clone()));
    let about = Submenu::with_items(
        app,
        "Aleph",
        true,
        &[
            &P::about(app, None, None)?,
            &library,
            &P::separator(app)?,
            &P::hide(app, None)?,
            &P::hide_others(app, None)?,
            &P::show_all(app, None)?,
            &P::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "編集", // ADR 0189: not an error text
        true,
        &[
            &P::undo(app, None)?,
            &P::redo(app, None)?,
            &P::separator(app)?,
            &P::cut(app, None)?,
            &P::copy(app, None)?,
            &P::paste(app, None)?,
            &P::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "ウインドウ", // ADR 0189: not an error text
        true,
        &[
            &P::minimize(app, None)?,
            &P::fullscreen(app, None)?,
            &P::separator(app)?,
            &reload,
            &close,
        ],
    )?;
    Menu::with_items(app, &[&about, &edit, &window])
}

#[tauri::command]
async fn lsp_send(app: AppHandle, id: String, message: String) -> R<()> {
    blocking(move || app.state::<lsp::Servers>().send(&id, &message)).await
}

#[tauri::command]
async fn lsp_stop(app: AppHandle, id: String) -> R<()> {
    blocking(move || app.state::<lsp::Servers>().stop(&id)).await
}

#[derive(serde::Serialize)]
struct ToolInfo {
    path: String,
    version: String,
    bundled: String,
}

fn emet_repl_history_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(emet_repl::HISTORY_FILE_NAME))
}

#[tauri::command]
async fn emet_repl_start(
    app: AppHandle,
    window: tauri::Window,
    session: String,
) -> emet_repl::StartStatus {
    blocking(move || {
        let state = app.state::<emet_repl::Sessions>();
        let history_path = emet_repl_history_path(&app);
        let golem = resolve_tool_path(&app, "golem");
        match golem {
            Ok(path) => {
                let runner = emet_repl::GolemRunner::new(&path);
                Ok(emet_repl::start_or_reset(
                    &state,
                    window.label(),
                    &session,
                    Ok(&runner),
                    history_path.as_deref(),
                ))
            }
            Err(err) => Ok(emet_repl::start_or_reset(
                &state,
                window.label(),
                &session,
                Err(err),
                history_path.as_deref(),
            )),
        }
    })
    .await
    .unwrap_or_else(|e| emet_repl::StartStatus {
        ok: false,
        golem_version: String::new(),
        prelude_version: String::new(),
        error: Some(e),
        history: Vec::new(),
    })
}

#[tauri::command]
async fn emet_repl_reset(
    app: AppHandle,
    window: tauri::Window,
    session: String,
) -> emet_repl::StartStatus {
    emet_repl_start(app, window, session).await
}

#[tauri::command]
async fn emet_repl_lsp_start(
    app: AppHandle,
    window: tauri::Window,
    session_id: String,
) -> emet_repl::LspStartInfo {
    blocking(move || {
        let cache_root = match cache_dir(&app) {
            Ok(dir) => dir,
            Err(err) => {
                return Ok(emet_repl::LspStartInfo {
                    ok: false,
                    server_id: String::new(),
                    root_uri: String::new(),
                    doc_uri: String::new(),
                    error: Some(err),
                });
            }
        };
        let server_id = match emet_repl::lsp_server_id(&session_id) {
            Ok(id) => id,
            Err(err) => {
                return Ok(emet_repl::LspStartInfo {
                    ok: false,
                    server_id: String::new(),
                    root_uri: String::new(),
                    doc_uri: String::new(),
                    error: Some(err),
                });
            }
        };
        let program = resolve_tool_path(&app, "golem");
        let (a, b) = (app.clone(), app.clone());
        let (ev, exit) = (format!("lsp-{server_id}"), format!("lsp-{server_id}-exit"));
        let exit_label = window.label().to_owned();
        let exit_server_id = server_id.clone();
        let info = emet_repl::start_lsp_server(
            &app.state::<lsp::Servers>(),
            &app.state::<emet_repl::LspSessions>(),
            window.label(),
            &cache_root,
            &session_id,
            emet_repl::LspLaunch {
                program,
                args: &["lsp"],
            },
            (
                move |m| {
                    let _ = a.emit(&ev, m);
                },
                move || {
                    emet_repl::forget_lsp_server(
                        &b.state::<emet_repl::LspSessions>(),
                        &exit_label,
                        &exit_server_id,
                    );
                    let _ = b.emit(&exit, ());
                },
            ),
        );
        Ok(info)
    })
    .await
    .unwrap_or_else(|e| emet_repl::LspStartInfo {
        ok: false,
        server_id: String::new(),
        root_uri: String::new(),
        doc_uri: String::new(),
        error: Some(e),
    })
}

#[tauri::command]
async fn emet_repl_eval(
    app: AppHandle,
    window: tauri::Window,
    request: emet_repl::EvalRequest,
) -> emet_repl::EvalOutcome {
    blocking(move || {
        let state = app.state::<emet_repl::Sessions>();
        let golem = resolve_tool_path(&app, "golem");
        let outcome = match golem {
            Ok(path) => {
                let runner = emet_repl::GolemRunner::new(&path);
                emet_repl::eval_request_with_declarations(
                    &state,
                    window.label(),
                    &request,
                    Ok(&runner),
                )
            }
            Err(err) => emet_repl::eval_request_with_declarations(
                &state,
                window.label(),
                &request,
                Err(err),
            ),
        };
        if !request.input.trim().is_empty()
            && matches!(
                outcome.response,
                emet_repl::ReplResponse::Value(_) | emet_repl::ReplResponse::Diagnostic(_)
            )
        {
            if let Some(history_path) = emet_repl_history_path(&app) {
                if let Err(err) = emet_repl::append_history_to(
                    &history_path,
                    &request.input,
                    emet_repl::HISTORY_MAX_ENTRIES,
                ) {
                    eprintln!("emet repl history append failed: {err}");
                }
            }
        }
        Ok(outcome)
    })
    .await
    .unwrap_or_else(|e| emet_repl::EvalOutcome {
        response: emet_repl::ReplResponse::Unavailable(e),
        declarations_changed: false,
        declarations: Vec::new(),
    })
}

#[tauri::command]
fn emet_repl_close(app: AppHandle, window: tauri::Window, session: String) {
    let state = app.state::<emet_repl::Sessions>();
    let key = emet_repl::session_key(window.label(), &session);
    if let Ok(mut map) = state.0.lock() {
        map.remove(&key);
    };
}

/// The binary in use, its version if available, and the version bundled with Aleph.
#[tauri::command]
async fn tool_info(app: AppHandle, name: String) -> R<ToolInfo> {
    blocking(move || tool_info_now(app, name)).await
}

fn tool_info_now(app: AppHandle, name: String) -> R<ToolInfo> {
    let path = if name == "ktav" || name == "sofel" {
        resolve_tool_path(&app, &name)?
    } else {
        tool_path(&app, &name)?
    };
    let args = if name == "sofel" {
        vec!["help".into(), "render".into()]
    } else {
        vec!["--version".into()]
    };
    let out = process::run(&path, Path::new("/"), &args)?;
    let version = out.stdout.trim();
    if name == "sofel" && out.code != 0 {
        return Err(process::unchecked("Sofel", &path, out.code));
    }
    if name == "ktav" && (out.code != 0 || version.is_empty()) {
        return Err(process::unchecked("ktav", &path, out.code));
    }
    Ok(ToolInfo {
        path: web_path::shown(&path)?,
        version: if name == "sofel" {
            let bundled = roots(&app).resources.map(|d| d.join("sofel"));
            if bundled.as_deref() == Some(path.as_path()) {
                bundled_version("sofel")
            } else {
                "版情報なし".into() // ADR 0189: not an error text
            }
        } else {
            version.into()
        },
        bundled: bundled_version(&name),
    })
}

/// The tag tools.versions gives for a tool.
fn bundled_version(name: &str) -> String {
    include_str!("../../tools.versions")
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .find_map(|l| {
            let mut w = l.split_whitespace();
            (w.next() == Some(name)).then(|| w.next().unwrap_or("").to_string())
        })
        .unwrap_or_default()
}

fn library_drag_event_payload(ev: &tauri::DragDropEvent) -> Option<serde_json::Value> {
    match ev {
        tauri::DragDropEvent::Enter { position, .. } => Some(serde_json::json!({
            "state": "enter",
            "position": position,
        })),
        tauri::DragDropEvent::Over { position } => Some(serde_json::json!({
            "state": "over",
            "position": position,
        })),
        tauri::DragDropEvent::Leave => Some(serde_json::json!({
            "state": "leave",
        })),
        tauri::DragDropEvent::Drop { position, .. } => Some(serde_json::json!({
            "state": "drop",
            "position": position,
        })),
        _ => None,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run_app() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("suppress-context-menu")
                .js_init_script_on_all_frames(include_str!("../../app/ui/suppress-context-menu.js"))
                .build(),
        )
        // windows stay on the app's pages (docs/adr/0044)
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("navigation")
                .on_navigation(|w, url| {
                    let dev = tauri::is_dev()
                        .then(|| {
                            w.app_handle()
                                .config()
                                .build
                                .dev_url
                                .as_ref()
                                .map(|u| u.to_string())
                        })
                        .flatten();
                    nav::navigation_allowed(url.as_str(), dev.as_deref())
                })
                .build(),
        )
        .manage(lsp::Servers::default())
        .manage(epub::Readers::default())
        .manage(Kept::default())
        .manage(Watching::default())
        .manage(visual_regression::Sessions::default())
        .manage(llama::Local::default())
        .manage(plugin_approval::Registry::default())
        .manage(models::DownloadTracker::default())
        .manage(crash::Crashed::default())
        .manage(stall::Stall::default())
        .manage(stops::Stops::default())
        .manage(font_output::SheetFonts::default())
        .manage(pdf_text::Runs::default())
        .manage(layout_map::Tables::default())
        .manage(emet_repl::Sessions::default())
        .manage(emet_repl::LspSessions::default());
    // The Problems panel waits for the macOS multiple-click interval (docs/adr/0239).
    #[cfg(target_os = "macos")]
    let builder = builder.append_invoke_initialization_script(format!(
        "\nObject.defineProperty(window, '__alephDoubleClickMs', {{ value: {} }});\n",
        (objc2_app_kit::NSEvent::doubleClickInterval() * 1000.0).ceil() as u32
    ));
    // a webview whose content process ended is logged and reloaded, and is told so (docs/adr/0187)
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let builder = builder.on_web_content_process_terminate(crash::on_terminate);
    builder
        .menu(menu)
        .on_menu_event(|app, e| {
            if e.id() == "quit" {
                request_quit(app)
            } else if e.id() == reload_menu::ID {
                // only the main window's page reloads; it saves first (docs/adr/0135)
                let open = app.webview_windows();
                for label in reload_menu::targets(open.keys().map(String::as_str)) {
                    let _ = app.emit_to(label, reload_menu::EVENT, ());
                }
            } else if e.id() == "open-library" {
                let _ = app.emit_to("main", "aleph:library-open", ());
            } else if e.id() == "close_window" {
                if let Some(w) = app
                    .webview_windows()
                    .into_values()
                    .find(|w| w.is_focused().unwrap_or(false))
                {
                    let _ = w.close();
                }
            }
        })
        .setup(|app| {
            let config = read_config(app.handle());
            // before the screen can read the workspaces (docs/adr/0339 I5)
            if let Ok(records) = tree_move_records(app.handle()) {
                for workspace in guard::editing_workspaces(&config) {
                    if let Err(error) = tree_move::restore_at_start(&records, &workspace) {
                        eprintln!("restoring a stopped write failed: {error}");
                    }
                }
            }
            if let Ok(mut c) = app.state::<Kept>().config.lock() {
                *c = config;
            }
            restore_window(app.handle());
            sync_reload_item(
                app.handle(),
                app.handle().get_webview_window("main").is_some(),
            );
            // llama-server stops at the first check sixty seconds after the last request (docs/adr/0176)
            let h = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(10));
                h.state::<llama::Local>().reap(std::time::Instant::now());
            });
            // a visible webview whose page stopped beating is brought back (docs/adr/0226)
            #[cfg(target_os = "macos")]
            stall::watch(app.handle().clone());
            Ok(())
        })
        .on_window_event(|win, ev| {
            // what the writer drops from Finder may be read while the app runs (docs/adr/0050)
            if let tauri::WindowEvent::DragDrop(drag_ev) = ev {
                let app = win.app_handle();
                if let tauri::DragDropEvent::Drop { paths, position } = drag_ev {
                    let kept = app.state::<Kept>();
                    if let Ok(mut d) = kept.dropped.lock() {
                        d.extend(paths.iter().cloned());
                    }
                    if matches!(win.label(), "main" | "library") {
                        let recorded = kept.ktav_dropped.lock().map(|mut dropped| {
                            dropped.insert(win.label().to_owned(), paths.clone());
                        });
                        if recorded.is_ok() {
                            // Deliver this only after the paths for the receiving library are authorized.
                            let _ = app.emit_to(
                                tauri::EventTarget::webview(win.label()),
                                "aleph:library-native-drop",
                                serde_json::json!({
                                    "paths": web_path::list(paths),
                                    "position": position,
                                }),
                            );
                        }
                    }
                }
                if matches!(win.label(), "main" | "library") {
                    if let Some(payload) = library_drag_event_payload(drag_ev) {
                        let _ = app.emit_to(
                            tauri::EventTarget::webview(win.label()),
                            "aleph:library-native-drag",
                            payload,
                        );
                    }
                }
            }
            if matches!(ev, tauri::WindowEvent::Destroyed) {
                win.app_handle()
                    .state::<epub::Readers>()
                    .close_window(win.label());
                emet_repl::close_window_sessions(
                    &win.app_handle().state::<emet_repl::Sessions>(),
                    win.label(),
                );
                let lsp_ids = emet_repl::take_window_lsp_servers(
                    &win.app_handle().state::<emet_repl::LspSessions>(),
                    win.label(),
                );
                let lsp_servers = win.app_handle().state::<lsp::Servers>();
                for id in lsp_ids {
                    let _ = lsp_servers.stop(&id);
                }
                let kept = win.app_handle().state::<Kept>();
                if let Ok(mut dropped) = kept.ktav_dropped.lock() {
                    dropped.remove(win.label());
                };
                if win.label() == "main" {
                    sync_reload_item(win.app_handle(), false);
                }
            }
            if matches!(
                ev,
                tauri::WindowEvent::Moved(_)
                    | tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::CloseRequested { .. }
            ) {
                save_window(win)
            }
        })
        .invoke_handler(tauri::generate_handler![
            watch_roots,
            reveal_path,
            export_chapters,
            zip_entries,
            zip_folder,
            copy_files,
            copy_text,
            paste_text,
            open_pdf,
            pasteboard_state,
            paste_files,
            drag_out,
            crash::webview_crashed,
            stall::webview_heartbeat,
            plugin_approval::plugin_session_open,
            plugin_approval::plugin_session_close,
            plugin_approval::plugin_sheet_access,
            plugin_approval::plugin_sheet_use,
            plugin_approval::plugin_approval_prompt,
            plugin_approval::plugin_approval_reply,
            plugin_approval::plugin_approval_list,
            plugin_approval::plugin_approval_forget,
            plugin_approval::plugin_open_target,
            plugin_approval::plugin_open_external,
            plugin_approval::plugin_open_apps,
            plugin_approval::plugin_open_app_choose,
            plugin_approval::plugin_open_app_forget,
            debug_build,
            config_load,
            config_save,
            list_tree,
            project_font_specimens,
            library_inventory,
            library_publication_catalog,
            library_publication_recipes,
            library_publication_open_sample,
            library_publication_ci_plan,
            library_publication_resolve_profile,
            library_publication_pick_open_sample,
            library_publication_run_trial,
            library_publication_recheck_trial,
            library_publication_preview_ci_plan,
            library_needs_shared_folder,
            library_prepare_template_workspace,
            library_register_template,
            library_create_from_template,
            library_add_golem_wasm,
            library_ktav_search,
            library_ktav_family_name,
            library_ktav_catalog_update,
            library_ktav_copy,
            library_ktav_copy_searched,
            library_ktav_specimen,
            library_ktav_inspect,
            library_ktav_batch_inspect,
            library_ktav_batch_glyphs,
            library_ktav_batch_apply,
            library_ktav_specimen_cache_size,
            library_ktav_clear_specimen_cache,
            library_ktav_import,
            library_ktav_import_batch,
            library_ktav_pick_imports,
            library_ktav_emoji_search,
            library_ktav_emoji_render,
            library_ktav_compose,
            library_ktav_recipe,
            library_ktav_font_memo,
            library_ktav_save_font_memo,
            library_font_licenses,
            library_plan,
            library_apply,
            library_trash_plan,
            library_trash,
            library_trash_restore,
            library_set_plugin_enabled,
            spell_check,
            proofread_number_ranges,
            panini_lint,
            panini_find,
            panini_deps,
            panini_deps_line,
            write_bytes,
            read_text,
            tree_title,
            mdgm::parse_markdown,
            mdgm::parse_markdown_table,
            plot_data::plot_targets,
            plot_timeline::plot_timeline,
            mdgm::count_markdown,
            merge3::merge_three_way,
            merge3::resolve_merge,
            project_settings::manifest_settings,
            project_settings::remove_manifest_chapters,
            project_settings::restore_manifest_chapters,
            mdconvert::preview_manuscript_conversion,
            mdconvert::save_manuscript_conversion,
            mdconvert::again::locate_import,
            mdconvert::again::preview_reimport,
            mdconvert::again::settle_reimport,
            mdconvert::again::save_reimport,
            mdconvert::again::record_import,
            mdconvert::again::plan_import_record_moves,
            mdconvert::update_manifest_chapter,
            plan_emet_wasm,
            pick_emet_wasm_destination,
            run_emet_wasm,
            read_bytes,
            png_sizes,
            layout_map_open,
            layout_map_page,
            layout_map_touching,
            layout_map_columns,
            layout_map_close,
            proof_wasm,
            proof_pick_profile,
            proof_save_png,
            epub_open,
            epub_update,
            epub_close,
            pptx_open,
            pdf_inspect,
            pdf_text,
            new_pdf_text_stop,
            stop_pdf_text,
            output_artifact_digest,
            render_font_specimen,
            find_variants,
            render_variant_specimens,
            dictionary_lookup,
            dictionary_external_status,
            dictionary_open_external,
            write_text,
            exists,
            make_dir,
            create_entry,
            rename_path,
            tree_move_inventory,
            tree_move_read,
            tree_move_apply,
            tree_move_write,
            tree_move_recover,
            copy_file,
            initialize_workspace_project,
            copy_dropped,
            list_dir,
            temp_dir,
            git_operation,
            git_global_identity,
            git_save_global_identity,
            tool,
            new_stop,
            tool_stoppable,
            stop_tool,
            tool_input,
            build_output_preview,
            build_page_preview,
            page_preview_dir,
            export_states,
            review_output_fonts,
            approved_sheet_fonts,
            approve_sheet_fonts,
            remember_output_fonts,
            add_output_font_permission,
            revoke_output_font_permission,
            tool_info,
            lsp_start,
            lsp_send,
            lsp_stop,
            quit,
            search_files,
            replace_files,
            replace_text,
            replace_preview,
            trash_dir,
            move_path,
            remove_path,
            plugins_dir,
            install_plugin,
            remove_plugin,
            open_plugins_folder,
            add_workspace,
            choose_library,
            choose_ktav_catalog_dir,
            ktav_catalog_status,
            visual_regression_open,
            visual_regression_close,
            choose_binary,
            set_binary,
            open_url,
            assistant_models,
            assistant_download_model,
            assistant_cancel_model_download,
            assistant_delete_model,
            assistant_choose_model,
            assistant_local_ask,
            assistant_local_count,
            assistant_local_template_count,
            assistant_local_context,
            assistant_connectors,
            assistant_revoke,
            assistant_ask,
            assistant_manual,
            assistant_project_source,
            assistant_golem_check,
            emet_repl_start,
            emet_repl_reset,
            emet_repl_eval,
            emet_repl_close,
            emet_repl_lsp_start
        ])
        .build(tauri::generate_context!())
        .expect("error while building Aleph")
        .run(|app, ev| {
            // ⌘Q does not send CloseRequested to the windows
            if let tauri::RunEvent::ExitRequested { .. } = &ev {
                if let Some(w) = app.get_webview_window("main") {
                    save_window(&w.as_ref().window());
                }
            }
            if let tauri::RunEvent::Exit = ev {
                app.state::<lsp::Servers>().stop_all();
                app.state::<llama::Local>().stop();
            }
        });
}

#[cfg(test)]
mod adr0299_tests {
    use super::*;

    #[test]
    fn adr0299_i1_list_dir_now_respects_permission_and_returns_empty_on_error() {
        let dir = std::env::temp_dir().join(format!(
            "aleph-adr0299-i1-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("b.txt"), "b").unwrap();
        std::fs::write(dir.join("a.txt"), "a").unwrap();

        let entries = list_dir_now(true, &dir);
        assert_eq!(entries.len(), 2);
        assert!(entries[0].ends_with("/a.txt"));
        assert!(entries[1].ends_with("/b.txt"));
        assert!(list_dir_now(false, &dir).is_empty());
        assert!(list_dir_now(true, &dir.join("missing")).is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn adr0299_i2_list_dir_runs_off_calling_thread() {
        let caller = std::thread::current().id();
        let worker =
            tauri::async_runtime::block_on(blocking(move || Ok(std::thread::current().id())))
                .unwrap();
        assert_ne!(caller, worker);
    }

    #[test]
    fn adr0318_i7_library_drag_event_payload_maps_enter_over_leave_drop() {
        let pos = tauri::PhysicalPosition::new(120.5, 240.0);
        let enter = library_drag_event_payload(&tauri::DragDropEvent::Enter {
            paths: vec![std::path::PathBuf::from("/tmp/Font.ttf")],
            position: pos,
        })
        .expect("enter payload");
        assert_eq!(enter["state"], "enter");
        assert_eq!(enter["position"]["x"], 120.5);
        assert_eq!(enter["position"]["y"], 240.0);

        let over = library_drag_event_payload(&tauri::DragDropEvent::Over { position: pos })
            .expect("over payload");
        assert_eq!(over["state"], "over");
        assert_eq!(over["position"]["x"], 120.5);

        let leave =
            library_drag_event_payload(&tauri::DragDropEvent::Leave).expect("leave payload");
        assert_eq!(leave["state"], "leave");

        let drop = library_drag_event_payload(&tauri::DragDropEvent::Drop {
            paths: vec![std::path::PathBuf::from("/tmp/Font.ttf")],
            position: pos,
        })
        .expect("drop payload");
        assert_eq!(drop["state"], "drop");
        assert_eq!(drop["position"]["x"], 120.5);
    }
}
