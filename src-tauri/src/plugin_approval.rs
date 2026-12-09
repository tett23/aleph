//! Process-local approval of plugin permissions (ADR 0120). Only this module
//! judges permission IDs (docs/adr/0222).
use crate::{guard, sha256, window_guard, R};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use tauri::async_runtime::{channel, Receiver, Sender};
use tauri::{AppHandle, Emitter, Manager, Webview};

const SHEET_READ: &str = "シートの本文やパスを読む";
const CHANGED: &str = "plugin-approval-changed";
const INACTIVE: &str = "プラグインの通信路は無効です";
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

    /// Whether an approval may issue a grant for this permission. The others
    /// wait for the ADR that adds an operation using them (docs/adr/0222).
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
        .ok_or_else(|| format!("知らない権限 ID です：「{id}」"))
}

fn denied(permission: Permission, target: &Path) -> String {
    format!(
        "{DENIED}（権限 ID：{}、対象：{}）",
        permission.id(),
        target.display()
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

struct Binding {
    plugin: Identity,
    grants: HashMap<(Permission, PathBuf), String>,
}

#[derive(Clone, Serialize)]
pub struct Prompt {
    pub id: String,
    name: String,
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
            return Err("この承認要求は終了しています".into());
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
        self.0.lock().map_err(|_| INACTIVE.into())
    }
}

fn refresh(app: &AppHandle) {
    let _ = app.emit_to("main", CHANGED, ());
    let _ = app.emit_to("library", CHANGED, ());
}

fn sheet(app: &AppHandle, path: &Path) -> R<PathBuf> {
    let path = path.canonicalize().map_err(crate::err)?;
    crate::reach(app)?.check(&path, guard::Access::Read)?;
    if !path.is_file() {
        return Err("対象のシートを確認できません".into());
    }
    Ok(path)
}

#[tauri::command]
pub async fn plugin_session_open(app: AppHandle, webview: Webview, name: String) -> R<Opened> {
    window_guard::host(&webview)?;
    crate::blocking(move || {
        let dir = crate::plugins_path(&app)?
            .canonicalize()
            .map_err(crate::err)?;
        let path = guard::plugin_file(&dir, &name)?
            .canonicalize()
            .map_err(crate::err)?;
        if !path.starts_with(&dir) || !path.is_file() {
            return Err("プラグインのファイルを確認できません".into());
        }
        let source = std::fs::read_to_string(path).map_err(crate::err)?;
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
