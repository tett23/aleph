//! Process-local approval of plugin permissions (ADR 0120). Only this module
//! judges permission IDs (docs/adr/0222), `file.open-external` included
//! (docs/adr/0119).
use crate::platform::{self, FileId};
use crate::{guard, messages, sha256, window_guard, R};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use tauri::async_runtime::{channel, Receiver, Sender};
use tauri::{AppHandle, Emitter, Manager, Webview};

// ADR 0189: not an error text
const SHEET_READ: &str = "シートの本文やパスを読む";
const CHANGED: &str = "plugin-approval-changed";
const INACTIVE: &str =
    "error[A08011]: プラグインの通信路が閉じています。設定の「Aleph プラグイン」で「読みなおす」を押してください";
/// The references a channel keeps at most; the oldest is dropped first.
const TARGETS: usize = 32;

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
    FileOpenExternal,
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
    Permission::FileOpenExternal,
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
            Permission::FileOpenExternal => "file.open-external",
        }
    }

    /// Whether an approval may issue a grant for this permission. The others
    /// wait for the ADR that adds an operation using them (docs/adr/0222).
    /// `file.open-external` is judged by a reference to the chosen file and
    /// the app the writer set, not by an approval (docs/adr/0119).
    const fn issued(self) -> bool {
        matches!(self, Permission::SheetRead)
    }

    const fn action(self) -> &'static str {
        match self {
            Permission::SheetRead => SHEET_READ,
            other => other.id(),
        }
    }
}

/// A plugin the library asked to turn on or off that is not in the plugins folder.
pub fn not_installed(name: &str) -> String {
    format!("error[A08029]: {name} は入っていないプラグインです。ライブラリを開きなおして、プラグインの一覧を確かめてください")
}

/// The plugins folder in the settings folder could not be made.
pub fn folder_failed(cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A08030]: プラグインのフォルダを作れませんでした。~/Library/Application Support に書けるかと空き容量を確かめてから、もう一度操作してください",
        cause,
    )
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
pub fn requested(id: &str) -> R<Permission> {
    PERMISSIONS
        .iter()
        .copied()
        .find(|p| well_formed(id) && !RETIRED.contains(&id) && p.id() == id)
        .ok_or_else(|| {
            format!("error[A08012]: 知らない権限 ID です：「{id}」。プラグインの作者に、仕様書の権限 ID の一覧にある ID を使うよう知らせてください")
        })
}

fn denied(permission: Permission, target: &Path) -> String {
    format!(
        "error[A08013]: この通信路には操作の許可がありません。拒否した権限は、ライブラリの「Aleph プラグイン」で取り消してから、もう一度操作してください（権限 ID：{}、対象：{}）",
        permission.id(),
        target.display()
    )
}

/// The chosen file moved or was renamed since the writer chose it.
fn stale(path: &Path) -> String {
    format!(
        "error[A08014]: 選んだファイルが動いたか名前が変わったため、別のアプリで開けません。ファイルツリーでファイルを選びなおしてから、右クリックのメニューでもう一度開いてください（対象：{}）",
        path.display()
    )
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct Identity {
    name: String,
    digest: String,
}

// A decision and a grant belong to one plugin, permission and target
// (ADR 0120). One permission's decision is never used for another.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Key {
    plugin: Identity,
    permission: Permission,
    path: PathBuf,
}

#[derive(Serialize)]
pub struct Opened {
    pub channel: String,
    pub source: String,
}

/// The file a reference names, and which file it was when the writer chose it.
struct Target {
    path: PathBuf,
    file: FileId,
}

struct Binding {
    plugin: Identity,
    grants: HashMap<(Permission, PathBuf), String>,
    targets: VecDeque<(String, Target)>,
}

/// The ID of a regular file: a file renamed, moved or replaced under the same
/// name is not the same.
fn file_id(path: &Path) -> R<FileId> {
    let gone = |e: std::io::Error| messages::with_cause(&stale(path), e);
    if !std::fs::symlink_metadata(path).map_err(gone)?.is_file() {
        return Err(stale(path));
    }
    platform::file_id_at(path).map_err(gone)
}

/// An app the writer set to open one plugin's files of one extension.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpenApp {
    pub plugin: String,
    pub extension: String,
    #[serde(serialize_with = "crate::web_path::one")]
    pub app: PathBuf,
}

/// An extension as a plugin registers it: a period, then ASCII letters,
/// digits, hyphens and underscores; lowercased.
pub fn open_extension(extension: &str) -> Option<String> {
    let rest = extension.strip_prefix('.')?;
    (!rest.is_empty()
        && rest
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
    .then(|| extension.to_ascii_lowercase())
}

/// The app the writer set for this plugin and the file's extension, matched
/// without regard to case.
pub fn app_for<'a>(apps: &'a [OpenApp], plugin: &str, path: &Path) -> R<&'a Path> {
    let extension = path
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.rfind('.').filter(|at| *at > 0).map(|at| &name[at..]))
        .and_then(open_extension)
        .ok_or_else(|| {
            format!(
                "error[A08015]: 拡張子の無いファイルは別のアプリで開けません。拡張子の付いたファイルを選んでください（対象：{}）",
                path.display()
            )
        })?;
    apps.iter()
        .find(|a| a.plugin == plugin && a.extension == extension)
        .map(|a| a.app.as_path())
        .ok_or_else(|| {
            format!("error[A08016]: プラグイン {plugin} の {extension} を開くアプリが決まっていません。設定の「Aleph プラグイン」の「アプリを選ぶ…」で選んでください")
        })
}

#[derive(Clone, Serialize)]
pub struct Prompt {
    pub id: String,
    name: String,
    #[serde(serialize_with = "crate::web_path::one")]
    path: PathBuf,
    action: &'static str,
}

impl Prompt {
    fn new(id: String, key: &Key) -> Self {
        Self {
            id,
            name: key.plugin.name.clone(),
            path: key.path.clone(),
            action: key.permission.action(),
        }
    }
}

#[derive(Clone, Serialize)]
pub struct Decision {
    #[serde(flatten)]
    prompt: Prompt,
    allowed: bool,
}

struct Pending {
    id: String,
    key: Key,
    waiters: Vec<(String, Sender<()>)>,
}

pub(super) enum Access {
    Decided(Option<String>),
    Waiting(Receiver<()>),
}

#[derive(Default)]
pub(super) struct Session {
    bindings: HashMap<String, Binding>,
    pending: VecDeque<Pending>,
    decisions: HashMap<Key, Decision>,
}

impl Session {
    pub(super) fn open(&mut self, name: &str, source: &str) -> R<Opened> {
        let channel = window_guard::id()?;
        self.bindings.insert(
            channel.clone(),
            Binding {
                plugin: Identity {
                    name: name.to_owned(),
                    digest: sha256::hex(source.as_bytes()),
                },
                grants: HashMap::new(),
                targets: VecDeque::new(),
            },
        );
        Ok(Opened {
            channel,
            source: source.to_owned(),
        })
    }

    pub(super) fn close(&mut self, channel: &str) {
        self.bindings.remove(channel);
        self.pending.retain_mut(|pending| {
            pending.waiters.retain(|(waiting, _)| waiting != channel);
            !pending.waiters.is_empty()
        });
    }

    fn key(&self, channel: &str, permission: Permission, path: &Path) -> R<Key> {
        let binding = self.bindings.get(channel).ok_or(INACTIVE)?;
        Ok(Key {
            plugin: binding.plugin.clone(),
            permission,
            path: path.to_path_buf(),
        })
    }

    /// A permission no operation uses is refused before any prompt, whatever
    /// was decided for another permission.
    pub(super) fn request(
        &mut self,
        binding: &str,
        permission: Permission,
        path: PathBuf,
    ) -> R<Access> {
        let key = self.key(binding, permission, &path)?;
        if !permission.issued() {
            return Err(denied(permission, &path));
        }
        if self.decisions.contains_key(&key) {
            return self.issue(binding, permission, &path).map(Access::Decided);
        }
        let (send, receive) = channel(1);
        let waiter = (binding.to_owned(), send);
        if let Some(pending) = self.pending.iter_mut().find(|pending| pending.key == key) {
            pending.waiters.push(waiter);
        } else {
            self.pending.push_back(Pending {
                id: window_guard::id()?,
                key,
                waiters: vec![waiter],
            });
        }
        Ok(Access::Waiting(receive))
    }

    pub(super) fn prompt(&self) -> Option<Prompt> {
        self.pending
            .front()
            .map(|p| Prompt::new(p.id.clone(), &p.key))
    }

    pub(super) fn reply(&mut self, id: &str, allowed: bool, scope_valid: bool) -> R<()> {
        if self.pending.front().is_none_or(|p| p.id != id) {
            return Err(
                "error[A08017]: この承認の要求はもう終わっています。承認が要るときは、プラグインの操作をもう一度してください".into(),
            );
        }
        let pending = self.pending.pop_front().expect("checked queue head");
        if scope_valid {
            let prompt = Prompt::new(pending.id, &pending.key);
            self.decisions
                .insert(pending.key, Decision { prompt, allowed });
        }
        for (_, waiter) in pending.waiters {
            let _ = waiter.try_send(());
        }
        Ok(())
    }

    pub(super) fn issue(
        &mut self,
        channel: &str,
        permission: Permission,
        path: &Path,
    ) -> R<Option<String>> {
        let key = self.key(channel, permission, path)?;
        if !permission.issued() || !self.decisions.get(&key).is_some_and(|d| d.allowed) {
            return Ok(None);
        }
        let binding = self.bindings.get_mut(channel).ok_or(INACTIVE)?;
        let slot = (permission, key.path);
        if let Some(grant) = binding.grants.get(&slot) {
            return Ok(Some(grant.clone()));
        }
        let grant = window_guard::id()?;
        binding.grants.insert(slot, grant.clone());
        Ok(Some(grant))
    }

    pub(super) fn allows(
        &self,
        channel: &str,
        permission: Permission,
        path: &Path,
        grant: &str,
    ) -> bool {
        permission.issued()
            && self
                .bindings
                .get(channel)
                .and_then(|b| b.grants.get(&(permission, path.to_path_buf())))
                .is_some_and(|issued| issued == grant)
    }

    /// A reference to the one file the writer chose for an item that
    /// declares `file.open-external` (docs/adr/0119). It names the file as it
    /// is now.
    pub(super) fn target(&mut self, channel: &str, path: &Path) -> R<String> {
        let binding = self.bindings.get_mut(channel).ok_or(INACTIVE)?;
        let file = file_id(path)?;
        let reference = window_guard::id()?;
        if binding.targets.len() >= TARGETS {
            binding.targets.pop_front();
        }
        binding.targets.push_back((
            reference.clone(),
            Target {
                path: path.to_path_buf(),
                file,
            },
        ));
        Ok(reference)
    }

    /// The plugin and the file a reference names, used once. A reference of
    /// another channel, or to a file renamed, moved or replaced since, is
    /// refused (docs/adr/0119 I4).
    pub(super) fn take(&mut self, channel: &str, reference: &str) -> R<(String, PathBuf)> {
        let binding = self.bindings.get_mut(channel).ok_or(INACTIVE)?;
        let at = binding
            .targets
            .iter()
            .position(|(issued, _)| issued == reference)
            .ok_or_else(|| denied(Permission::FileOpenExternal, Path::new(reference)))?;
        let (_, target) = binding.targets.remove(at).expect("found above");
        if file_id(&target.path).ok() != Some(target.file) {
            return Err(stale(&target.path));
        }
        Ok((binding.plugin.name.clone(), target.path))
    }

    pub(super) fn decisions(&self) -> Vec<Decision> {
        let mut decisions: Vec<_> = self.decisions.values().cloned().collect();
        decisions.sort_by(|a, b| {
            (
                &a.prompt.name,
                &a.prompt.path,
                a.prompt.action,
                &a.prompt.id,
            )
                .cmp(&(
                    &b.prompt.name,
                    &b.prompt.path,
                    b.prompt.action,
                    &b.prompt.id,
                ))
        });
        decisions
    }

    pub(super) fn forget(&mut self, id: &str) -> Option<String> {
        let key = self
            .decisions
            .iter()
            .find(|(_, d)| d.prompt.id == id)
            .map(|(key, _)| key.clone())?;
        self.decisions.remove(&key);
        let slot = (key.permission, key.path);
        for binding in self
            .bindings
            .values_mut()
            .filter(|b| b.plugin == key.plugin)
        {
            binding.grants.remove(&slot);
        }
        Some(key.plugin.name)
    }
}

#[derive(Default)]
pub struct Registry(Mutex<Session>);

impl Registry {
    fn lock(&self) -> R<MutexGuard<'_, Session>> {
        self.0
            .lock()
            .map_err(|_| messages::internal("error[A08018]: プラグインの承認の状態を読めません"))
    }
}

fn refresh(app: &AppHandle) {
    let _ = app.emit_to("main", CHANGED, ());
    let _ = app.emit_to("library", CHANGED, ());
}

fn sheet(app: &AppHandle, path: &Path) -> R<PathBuf> {
    let missing = || {
        format!(
            "error[A08019]: 対象のシート {} が見つかりません。ファイルツリーでシートを開きなおしてから、もう一度操作してください",
            path.display()
        )
    };
    let path = path
        .canonicalize()
        .map_err(|e| messages::with_cause(&missing(), e))?;
    crate::reach(app)?.check(&path, guard::Access::Read)?;
    if !path.is_file() {
        return Err(missing());
    }
    Ok(path)
}

/// The source of the plugin file `name` in the plugins folder `dir`.
pub fn plugin_source(dir: &Path, name: &str) -> R<String> {
    let unreadable = |e: std::io::Error| {
        messages::with_cause(
            &format!("error[A08020]: プラグイン {name} のファイルを読めませんでした。設定の「Aleph プラグイン」で「読みなおす」を押してください"),
            e,
        )
    };
    let dir = dir.canonicalize().map_err(unreadable)?;
    let path = guard::plugin_file(&dir, name)?
        .canonicalize()
        .map_err(unreadable)?;
    if !path.starts_with(&dir) || !path.is_file() {
        return Err(format!(
            "error[A08021]: プラグイン {name} のファイルが、プラグインのフォルダに見つかりません。設定の「Aleph プラグイン」で「読みなおす」を押してください"
        ));
    }
    std::fs::read_to_string(path).map_err(unreadable)
}

#[tauri::command]
pub async fn plugin_session_open(app: AppHandle, webview: Webview, name: String) -> R<Opened> {
    window_guard::host(&webview)?;
    crate::blocking(move || {
        let source = plugin_source(&crate::plugins_path(&app)?, &name)?;
        app.state::<Registry>().lock()?.open(&name, &source)
    })
    .await
}

#[tauri::command]
pub fn plugin_session_close(app: AppHandle, webview: Webview, channel: String) -> R<()> {
    window_guard::host(&webview)?;
    app.state::<Registry>().lock()?.close(&channel);
    refresh(&app);
    Ok(())
}

#[tauri::command]
pub async fn plugin_sheet_access(
    app: AppHandle,
    webview: Webview,
    channel: String,
    path: PathBuf,
    permission: String,
) -> R<Option<String>> {
    window_guard::host(&webview)?;
    let permission = requested(&permission)?;
    let prepared = {
        let app = app.clone();
        let channel = channel.clone();
        let path = path.clone();
        crate::blocking(move || {
            let scope = sheet(&app, &path)?;
            let access =
                app.state::<Registry>()
                    .lock()?
                    .request(&channel, permission, scope.clone())?;
            Ok((scope, access))
        })
        .await?
    };
    let (scope, access) = prepared;
    match access {
        Access::Decided(grant) => Ok(grant),
        Access::Waiting(mut answered) => {
            refresh(&app);
            if answered.recv().await.is_none() {
                return Ok(None);
            }
            crate::blocking(move || {
                if sheet(&app, &path).as_ref() != Ok(&scope) {
                    return Ok(None);
                }
                app.state::<Registry>()
                    .lock()?
                    .issue(&channel, permission, &scope)
            })
            .await
        }
    }
}

#[tauri::command]
pub async fn plugin_sheet_use(
    app: AppHandle,
    webview: Webview,
    channel: String,
    path: PathBuf,
    grant: String,
    permission: String,
) -> R<bool> {
    window_guard::host(&webview)?;
    let permission = requested(&permission)?;
    crate::blocking(move || {
        let scope = sheet(&app, &path)?;
        Ok(app
            .state::<Registry>()
            .lock()?
            .allows(&channel, permission, &scope, &grant))
    })
    .await
}

#[tauri::command]
pub fn plugin_approval_prompt(app: AppHandle, webview: Webview) -> R<Option<Prompt>> {
    window_guard::host(&webview)?;
    Ok(app.state::<Registry>().lock()?.prompt())
}

#[tauri::command]
pub async fn plugin_approval_reply(
    app: AppHandle,
    webview: Webview,
    id: String,
    allow: bool,
) -> R<()> {
    window_guard::host(&webview)?;
    crate::blocking(move || {
        let registry = app.state::<Registry>();
        let valid = registry
            .lock()?
            .prompt()
            .filter(|p| p.id == id)
            .is_some_and(|p| sheet(&app, &p.path).as_ref() == Ok(&p.path));
        let result = registry.lock()?.reply(&id, allow, valid);
        refresh(&app);
        result
    })
    .await
}

#[tauri::command]
pub fn plugin_approval_list(app: AppHandle, webview: Webview) -> R<Vec<Decision>> {
    window_guard::approval_manager(&webview)?;
    Ok(app.state::<Registry>().lock()?.decisions())
}

#[tauri::command]
pub fn plugin_approval_forget(app: AppHandle, webview: Webview, id: String) -> R<()> {
    window_guard::approval_manager(&webview)?;
    let revoked = app.state::<Registry>().lock()?.forget(&id);
    if let Some(name) = revoked {
        let _ = app.emit_to("main", "plugin-approval-revoked", name);
    }
    refresh(&app);
    Ok(())
}

// ---- opening the chosen file with the app the writer set (docs/adr/0119) ----

fn apps_path(app: &AppHandle) -> R<PathBuf> {
    Ok(crate::config_dir(app)?.join("plugin-apps.json"))
}

fn read_apps(app: &AppHandle) -> R<Vec<OpenApp>> {
    let path = apps_path(app)?;
    let broken = |e: &dyn std::fmt::Display| {
        messages::with_cause(
            &format!(
                "error[A08022]: プラグインのアプリの設定 {} を読めませんでした。このファイルを消してから、設定の「Aleph プラグイン」の「アプリを選ぶ…」で選びなおしてください",
                path.display()
            ),
            e,
        )
    };
    match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| broken(&e)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(broken(&e)),
    }
}

fn write_apps(app: &AppHandle, apps: &[OpenApp]) -> R<()> {
    let path = apps_path(app)?;
    let text = serde_json::to_string_pretty(apps).map_err(|e| {
        messages::internal_with_cause(
            "error[A08023]: プラグインのアプリの設定を JSON にできません",
            e,
        )
    })?;
    std::fs::write(&path, text).map_err(|e| {
        messages::with_cause(
            &format!(
                "error[A08024]: プラグインのアプリの設定 {} に書けませんでした。書く権限と空き容量を確かめてから、もう一度選んでください",
                path.display()
            ),
            e,
        )
    })
}

/// An extension of a setting. The webview passes only extensions that
/// plugins registered, so a malformed one is Aleph's own inconsistency.
pub fn extension_setting(extension: &str) -> R<String> {
    open_extension(extension).ok_or_else(|| {
        messages::internal(&format!(
            "error[A08025]: 拡張子の形が正しくありません：「{extension}」"
        ))
    })
}

/// The plugin name and extension of a setting, checked before they are kept.
fn setting(app: &AppHandle, plugin: &str, extension: &str) -> R<String> {
    guard::plugin_file(&crate::plugins_path(app)?, plugin)?;
    extension_setting(extension)
}

#[tauri::command]
pub async fn plugin_open_target(
    app: AppHandle,
    webview: Webview,
    channel: String,
    path: PathBuf,
) -> R<String> {
    window_guard::host(&webview)?;
    crate::blocking(move || {
        let scope = sheet(&app, &path)?;
        app.state::<Registry>().lock()?.target(&channel, &scope)
    })
    .await
}

#[tauri::command]
pub async fn plugin_open_external(
    app: AppHandle,
    webview: Webview,
    channel: String,
    reference: String,
) -> R<()> {
    window_guard::host(&webview)?;
    // before the file is given to anything (docs/adr/0341)
    platform::open_with_app_supported().map_err(|e| e.to_string())?;
    crate::blocking(move || {
        let (plugin, path) = app.state::<Registry>().lock()?.take(&channel, &reference)?;
        crate::reach(&app)?.check(&path, guard::Access::Read)?;
        let apps = read_apps(&app)?;
        let opener = app_for(&apps, &plugin, &path)?;
        if !opener.is_dir() {
            return Err(format!(
                "error[A08026]: 設定したアプリ {} が見つかりません。設定の「Aleph プラグイン」の「アプリを選ぶ…」で選びなおしてください",
                opener.display()
            ));
        }
        let failed = || {
            format!(
                "error[A08027]: {} を {} で開けませんでした。そのアプリが動くかを確かめてから、もう一度開いてください",
                path.display(),
                opener.display()
            )
        };
        let status = std::process::Command::new("/usr/bin/open")
            .arg("-a")
            .arg(opener)
            .arg(&path)
            .status()
            .map_err(|e| messages::with_cause(&failed(), e))?;
        if !status.success() {
            return Err(failed());
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn plugin_open_apps(app: AppHandle, webview: Webview) -> R<Vec<OpenApp>> {
    window_guard::host(&webview)?;
    crate::blocking(move || read_apps(&app)).await
}

/// Asks for an app in a native dialog and keeps it for the plugin and
/// extension; none when the writer stopped.
#[tauri::command]
pub async fn plugin_open_app_choose(
    app: AppHandle,
    webview: Webview,
    plugin: String,
    extension: String,
) -> R<Option<OpenApp>> {
    use tauri_plugin_dialog::DialogExt;
    window_guard::host(&webview)?;
    // before the dialog shows (docs/adr/0341)
    platform::open_with_app_supported().map_err(|e| e.to_string())?;
    let extension = setting(&app, &plugin, &extension)?;
    let picked = app
        .dialog()
        .file()
        // ADR 0189: not an error text
        .set_title(format!("{extension} を開くアプリ（{plugin}）"))
        .set_directory("/Applications")
        // ADR 0189: not an error text
        .add_filter("アプリケーション", &["app"])
        .blocking_pick_file()
        .and_then(|f| f.into_path().ok());
    let Some(chosen) = picked else {
        return Ok(None);
    };
    let not_an_app = |chosen: &Path| {
        format!(
            "error[A08028]: {} はアプリケーションではありません。「アプリを選ぶ…」で、名前が .app で終わるアプリケーションを選んでください",
            chosen.display()
        )
    };
    let chosen = chosen
        .canonicalize()
        .map_err(|e| messages::with_cause(&not_an_app(&chosen), e))?;
    if chosen.extension().and_then(|e| e.to_str()) != Some("app") || !chosen.is_dir() {
        return Err(not_an_app(&chosen));
    }
    let set = OpenApp {
        plugin,
        extension,
        app: chosen,
    };
    let apps: Vec<OpenApp> = read_apps(&app)?
        .into_iter()
        .filter(|a| (&a.plugin, &a.extension) != (&set.plugin, &set.extension))
        .chain(std::iter::once(set.clone()))
        .collect();
    write_apps(&app, &apps)?;
    Ok(Some(set))
}

#[tauri::command]
pub fn plugin_open_app_forget(
    app: AppHandle,
    webview: Webview,
    plugin: String,
    extension: String,
) -> R<()> {
    window_guard::host(&webview)?;
    let extension = open_extension(&extension).unwrap_or(extension);
    let apps: Vec<OpenApp> = read_apps(&app)?
        .into_iter()
        .filter(|a| (&a.plugin, &a.extension) != (&plugin, &extension))
        .collect();
    write_apps(&app, &apps)
}
