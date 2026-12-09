//! Runtime authorization for tab messages bridged by the main WebView (ADR 0115).
//! Channel, scope and grant are independent references issued and checked here.
use crate::git;
use crate::guard::{Access, Reach};
use serde::{Deserialize, Serialize};
use std::collections::{hash_map::Entry, HashMap};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Webview};

type Result<T> = std::result::Result<T, String>;
const DENIED: &str = "この通信路には操作の許可がありません";

/// A runtime permission, named by its stable ID (ADR 0118). This list is the
/// only source of IDs and of the decision whether a grant is issued.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Permission {
    SheetRead,
    SheetWrite,
    DocumentProcess,
    LspUse,
    PreviewRender,
    GitRead,
    PlotRead,
    PlotWrite,
    ClipboardWriteText,
}

pub const PERMISSIONS: &[Permission] = &[
    Permission::SheetRead,
    Permission::SheetWrite,
    Permission::DocumentProcess,
    Permission::LspUse,
    Permission::PreviewRender,
    Permission::GitRead,
    Permission::PlotRead,
    Permission::PlotWrite,
    Permission::ClipboardWriteText,
];

/// IDs no longer in use. They are refused like any unknown ID and are never
/// given to another permission.
pub const RETIRED: &[&str] = &["readSheetText", "writeSheetText"];

impl Permission {
    pub const fn id(self) -> &'static str {
        match self {
            Permission::SheetRead => "sheet.read",
            Permission::SheetWrite => "sheet.write",
            Permission::DocumentProcess => "document.process",
            Permission::LspUse => "lsp.use",
            Permission::PreviewRender => "preview.render",
            Permission::GitRead => "git.read",
            Permission::PlotRead => "plot.read",
            Permission::PlotWrite => "plot.write",
            Permission::ClipboardWriteText => "clipboard.write-text",
        }
    }
}

/// `<target>.<operation>`: each part starts with a lowercase ASCII letter and
/// uses lowercase ASCII letters, digits and hyphens.
pub fn well_formed(id: &str) -> bool {
    let part = |s: &str| {
        s.starts_with(|c: char| c.is_ascii_lowercase())
            && s.chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    };
    matches!(id.split_once('.'), Some((target, operation)) if part(target) && part(operation))
}

/// The permission an ID names. Anything else, malformed or retired IDs
/// included, is refused before any operation.
pub fn requested(id: &str) -> Result<Permission> {
    PERMISSIONS
        .iter()
        .copied()
        .find(|p| well_formed(id) && !RETIRED.contains(&id) && p.id() == id)
        .ok_or_else(|| format!("知らない権限 ID です：「{id}」"))
}

fn denied(permission: Permission, target: &Path) -> String {
    format!(
        "{DENIED}（権限 ID：{}、対象：{}）",
        permission.id(),
        target.display()
    )
}

#[derive(Debug, Serialize)]
pub struct Opened {
    pub channel: String,
    pub scope: Option<String>,
}

/// The target the main WebView bound to a channel on the writer's action: a
/// sheet, a project's `plot.csv`, or a workspace folder.
struct Scope {
    id: String,
    target: PathBuf,
}

/// A channel holds at most one grant per permission; each is checked alone.
struct Channel {
    scope: Option<Scope>,
    grants: HashMap<Permission, String>,
}

/// What the app has confirmed: the paths the webview may reach, and the
/// workspaces the writer chose in the settings.
pub(crate) struct Allowed<'a> {
    pub reach: &'a Reach,
    pub workspaces: &'a [PathBuf],
}

#[derive(Default)]
pub struct Registry(Mutex<HashMap<String, Channel>>);

pub(crate) fn id() -> Result<String> {
    let mut random = [0u8; 16];
    File::open("/dev/urandom")
        .and_then(|mut source| source.read_exact(&mut random))
        .map_err(|e| format!("通信路の識別子を作れません：{e}"))?;
    Ok(random.iter().map(|byte| format!("{byte:02x}")).collect())
}

impl Registry {
    fn open(&self, sheet: Option<PathBuf>) -> Result<Opened> {
        let scope = sheet
            .map(|sheet| -> Result<_> {
                Ok(Scope {
                    id: id()?,
                    target: sheet,
                })
            })
            .transpose()?;
        let scope_id = scope.as_ref().map(|scope| scope.id.clone());
        let mut channels = self.0.lock().map_err(|_| DENIED)?;
        loop {
            let channel = id()?;
            if let Entry::Vacant(slot) = channels.entry(channel.clone()) {
                slot.insert(Channel {
                    scope,
                    grants: HashMap::new(),
                });
                return Ok(Opened {
                    channel,
                    scope: scope_id,
                });
            }
        }
    }

    fn grant(&self, channel: &str, scope: &str, permission: Permission) -> Result<String> {
        let mut channels = self.0.lock().map_err(|_| DENIED)?;
        let binding = channels.get_mut(channel).ok_or(DENIED)?;
        binding
            .scope
            .as_ref()
            .filter(|s| s.id == scope)
            .ok_or(DENIED)?;
        if let Some(grant) = binding.grants.get(&permission) {
            return Ok(grant.clone());
        }
        let grant_id = id()?;
        binding.grants.insert(permission, grant_id.clone());
        Ok(grant_id)
    }

    /// Issues `permission` on the channel's bound target only when the target
    /// meets the permission's condition (ADR 0115).
    fn issue(
        &self,
        channel: &str,
        scope: &str,
        permission: Permission,
        allowed: &Allowed,
    ) -> Result<String> {
        let target = self.target(channel, scope)?;
        condition(permission, &target, allowed)?;
        self.grant(channel, scope, permission)
    }

    fn target(&self, channel: &str, scope: &str) -> Result<PathBuf> {
        let bindings = self.0.lock().map_err(|_| DENIED)?;
        let binding = bindings.get(channel).ok_or(DENIED)?;
        let scope = binding
            .scope
            .as_ref()
            .filter(|s| s.id == scope)
            .ok_or(DENIED)?;
        Ok(scope.target.clone())
    }

    fn authorize(
        &self,
        channel: &str,
        scope: &str,
        grant: &str,
        permission: Permission,
    ) -> Result<PathBuf> {
        let bindings = self.0.lock().map_err(|_| DENIED)?;
        let binding = bindings.get(channel).ok_or(DENIED)?;
        let scope = binding
            .scope
            .as_ref()
            .filter(|s| s.id == scope)
            .ok_or(DENIED)?;
        binding
            .grants
            .get(&permission)
            .filter(|issued| *issued == grant)
            .ok_or_else(|| denied(permission, &scope.target))?;
        Ok(scope.target.clone())
    }

    fn close(&self, channel: &str) -> Result<()> {
        self.0.lock().map_err(|_| DENIED)?.remove(channel);
        Ok(())
    }
}

pub(crate) fn host(webview: &Webview) -> Result<()> {
    if webview.label() == "main" && webview.window().label() == "main" {
        Ok(())
    } else {
        Err("このコマンドはメイン画面が中継するメッセージ専用です".into())
    }
}

fn approved_text(reach: &Reach, path: &Path) -> Result<PathBuf> {
    reach.check(path, Access::Read)?;
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    let text = path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        matches!(
            e.to_ascii_lowercase().as_str(),
            "gm" | "emet"
                | "md"
                | "txt"
                | "toml"
                | "csv"
                | "tsv"
                | "svg"
                | "mmd"
                | "mermaid"
                | "json"
                | "jsonc"
                | "json5"
                | "jsonl"
        )
    });
    if !text || !path.is_file() {
        return Err("対象は読めるテキストのシートではありません".into());
    }
    Ok(path)
}

fn read_bound_sheet(reach: &Reach, expected: &Path) -> Result<String> {
    if approved_text(reach, expected)? != expected {
        return Err(DENIED.into());
    }
    let mut file = File::open(expected).map_err(|e| e.to_string())?;
    // Bind the read to the object at the approved path. A change to a link
    // between the permission check and opening a descriptor must not redirect it.
    let named = fs::symlink_metadata(expected).map_err(|e| e.to_string())?;
    let opened = file.metadata().map_err(|e| e.to_string())?;
    if !named.is_file()
        || !same_file(&named, &opened)
        || approved_text(reach, expected)? != expected
    {
        return Err(DENIED.into());
    }
    let mut text = String::new();
    file.read_to_string(&mut text).map_err(|e| e.to_string())?;
    Ok(text)
}

#[cfg(unix)]
fn same_file(a: &fs::Metadata, b: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev() && a.ino() == b.ino()
}

#[cfg(not(unix))]
fn same_file(a: &fs::Metadata, b: &fs::Metadata) -> bool {
    a.len() == b.len() && a.modified().ok() == b.modified().ok()
}

/// Whether `target` meets the condition under which `permission` is issued.
fn condition(permission: Permission, target: &Path, allowed: &Allowed) -> Result<()> {
    let reach = allowed.reach;
    let sheet = || approved_text(reach, target).as_deref() == Ok(target);
    let writable = |path: &Path| reach.check(path, Access::Write).is_ok();
    let met = match permission {
        Permission::SheetRead => sheet(),
        Permission::SheetWrite => sheet() && writable(target),
        Permission::PlotRead => plot_csv(reach, target),
        Permission::PlotWrite => {
            plot_csv(reach, target)
                && [PlotFile::Plot, PlotFile::Calendar]
                    .iter()
                    .all(|file| writable(&plot_path(target, *file)))
        }
        Permission::GitRead => chosen_workspace(allowed, target),
        // ADR 0115 does not say how Rust confirms the targets of these
        // permissions, so they are not issued (docs/specifications.md).
        Permission::DocumentProcess
        | Permission::LspUse
        | Permission::PreviewRender
        | Permission::ClipboardWriteText => false,
    };
    met.then_some(()).ok_or_else(|| denied(permission, target))
}

/// A project's `plot.csv` the webview may read, named by its canonical path.
fn plot_csv(reach: &Reach, target: &Path) -> bool {
    target.file_name() == Some("plot.csv".as_ref())
        && reach.check(target, Access::Read).is_ok()
        && target.canonicalize().is_ok_and(|path| path == target)
        && fs::symlink_metadata(target).is_ok_and(|meta| meta.is_file())
}

/// A workspace folder the writer chose in the settings, named by its canonical path.
fn chosen_workspace(allowed: &Allowed, target: &Path) -> bool {
    allowed.workspaces.iter().any(|w| w == target)
        && allowed.reach.check(target, Access::Read).is_ok()
        && target.canonicalize().is_ok_and(|path| path == target)
        && target.is_dir()
}

/// The two files of a project a plot permission covers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlotFile {
    Plot,
    Calendar,
}

/// The file of the project whose `plot.csv` is `target`.
fn plot_path(target: &Path, file: PlotFile) -> PathBuf {
    target.with_file_name(match file {
        PlotFile::Plot => "plot.csv",
        PlotFile::Calendar => "plot-calendar.txt",
    })
}

/// The path a channel may be bound to: a text sheet, or a workspace folder
/// the writer chose.
fn bindable(allowed: &Allowed, path: &Path) -> Result<PathBuf> {
    approved_text(allowed.reach, path).or_else(|error| {
        path.canonicalize()
            .ok()
            .filter(|path| chosen_workspace(allowed, path))
            .ok_or(error)
    })
}

/// Saves the bound sheet, still a writable text sheet at the same path.
fn write_bound_sheet(reach: &Reach, expected: &Path, text: &str) -> Result<()> {
    if approved_text(reach, expected)? != expected {
        return Err(DENIED.into());
    }
    reach.check(expected, Access::Write)?;
    // fsops::write_text refuses a link put at the path after the check.
    crate::fsops::write_text(expected, text).map_err(|e| e.to_string())
}

/// One of the project's two files; none when it does not exist yet.
fn read_plot(reach: &Reach, target: &Path, file: PlotFile) -> Result<Option<String>> {
    if !plot_csv(reach, target) {
        return Err(DENIED.into());
    }
    let path = plot_path(target, file);
    reach.check(&path, Access::Read)?;
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
        Ok(meta) if !meta.is_file() => Err(DENIED.into()),
        Ok(_) => fs::read_to_string(&path)
            .map(Some)
            .map_err(|e| e.to_string()),
    }
}

fn write_plot(reach: &Reach, target: &Path, file: PlotFile, text: &str) -> Result<()> {
    if !plot_csv(reach, target) {
        return Err(DENIED.into());
    }
    let path = plot_path(target, file);
    reach.check(&path, Access::Write)?;
    crate::fsops::write_text(&path, text).map_err(|e| e.to_string())
}

/// Runs a Git operation that only reads the workspace's state and diffs.
fn git_read(
    reach: &Reach,
    workspace: &Path,
    operation: git::Operation,
) -> std::result::Result<git::Response, git::Error> {
    use git::Operation::{Diff, Head, Repository, Status};
    match operation {
        Repository | Status | Head { .. } | Diff { .. } => {
            git::operate_with_reach(|| Ok(reach.clone()), workspace, operation)
        }
        _ => Err(git::Error::new(
            git::ErrorKind::Invalid,
            denied(Permission::GitRead, workspace),
        )),
    }
}

#[tauri::command]
pub async fn tab_ipc_open(
    app: AppHandle,
    webview: Webview,
    sheet: Option<PathBuf>,
) -> Result<Opened> {
    host(&webview)?;
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let workspaces = crate::workspaces(&app);
        let allowed = Allowed {
            reach: &reach,
            workspaces: &workspaces,
        };
        let sheet = sheet
            .as_deref()
            .map(|p| bindable(&allowed, p))
            .transpose()?;
        app.state::<Registry>().open(sheet)
    })
    .await
}

#[tauri::command]
pub async fn tab_ipc_grant(
    app: AppHandle,
    webview: Webview,
    channel: String,
    scope: String,
    permission: String,
) -> Result<String> {
    host(&webview)?;
    let permission = requested(&permission)?;
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let workspaces = crate::workspaces(&app);
        let allowed = Allowed {
            reach: &reach,
            workspaces: &workspaces,
        };
        app.state::<Registry>()
            .issue(&channel, &scope, permission, &allowed)
    })
    .await
}

#[tauri::command]
pub async fn tab_ipc_read_text(
    app: AppHandle,
    webview: Webview,
    channel: String,
    scope: String,
    grant: String,
) -> Result<String> {
    host(&webview)?;
    crate::blocking(move || {
        let registry = app.state::<Registry>();
        let permission = Permission::SheetRead;
        let sheet = registry.authorize(&channel, &scope, &grant, permission)?;
        let text = read_bound_sheet(&crate::reach(&app)?, &sheet)?;
        // Closing the channel while the worker was reading discards its answer.
        registry.authorize(&channel, &scope, &grant, permission)?;
        Ok(text)
    })
    .await
}

/// Saves text to the bound sheet with a `sheet.write` grant.
#[tauri::command]
pub async fn tab_ipc_write_text(
    app: AppHandle,
    webview: Webview,
    channel: String,
    scope: String,
    grant: String,
    text: String,
) -> Result<()> {
    host(&webview)?;
    crate::blocking(move || {
        let registry = app.state::<Registry>();
        let sheet = registry.authorize(&channel, &scope, &grant, Permission::SheetWrite)?;
        write_bound_sheet(&crate::reach(&app)?, &sheet, &text)
    })
    .await
}

/// Reads `plot.csv` or `plot-calendar.txt` of the bound project with a
/// `plot.read` grant; none when the file does not exist.
#[tauri::command]
pub async fn tab_ipc_read_plot(
    app: AppHandle,
    webview: Webview,
    channel: String,
    scope: String,
    grant: String,
    file: PlotFile,
) -> Result<Option<String>> {
    host(&webview)?;
    crate::blocking(move || {
        let registry = app.state::<Registry>();
        let permission = Permission::PlotRead;
        let target = registry.authorize(&channel, &scope, &grant, permission)?;
        let text = read_plot(&crate::reach(&app)?, &target, file)?;
        registry.authorize(&channel, &scope, &grant, permission)?;
        Ok(text)
    })
    .await
}

/// Saves `plot.csv` or `plot-calendar.txt` of the bound project with a
/// `plot.write` grant.
#[tauri::command]
pub async fn tab_ipc_write_plot(
    app: AppHandle,
    webview: Webview,
    channel: String,
    scope: String,
    grant: String,
    file: PlotFile,
    text: String,
) -> Result<()> {
    host(&webview)?;
    crate::blocking(move || {
        let registry = app.state::<Registry>();
        let target = registry.authorize(&channel, &scope, &grant, Permission::PlotWrite)?;
        write_plot(&crate::reach(&app)?, &target, file, &text)
    })
    .await
}

/// Runs a reading Git operation on the bound workspace with a `git.read` grant.
#[tauri::command]
pub async fn tab_ipc_git(
    app: AppHandle,
    webview: Webview,
    channel: String,
    scope: String,
    grant: String,
    operation: git::Operation,
) -> std::result::Result<git::Response, git::Error> {
    let refused = |error: String| git::Error::new(git::ErrorKind::Invalid, error);
    host(&webview).map_err(refused)?;
    crate::git_blocking(move || {
        let registry = app.state::<Registry>();
        let permission = Permission::GitRead;
        let workspace = registry
            .authorize(&channel, &scope, &grant, permission)
            .map_err(refused)?;
        let response = git_read(&crate::reach(&app).map_err(refused)?, &workspace, operation)?;
        registry
            .authorize(&channel, &scope, &grant, permission)
            .map_err(refused)?;
        Ok(response)
    })
    .await
}

#[tauri::command]
pub fn tab_ipc_close(app: AppHandle, webview: Webview, channel: String) -> Result<()> {
    host(&webview)?;
    app.state::<Registry>().close(&channel)
}

#[cfg(test)]
mod tests;
