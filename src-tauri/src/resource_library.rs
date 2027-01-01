//! The app-wide library inventory and inspected copies (ADR 0136).
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use crate::messages::{internal, with_cause};

pub mod templates;
#[cfg(test)]
mod tests;
pub mod trash;

type Result<T> = std::result::Result<T, String>;

/// A library operation asked for before the shared library's folder was set.
pub fn not_set() -> String {
    "error[A07166]: 共有ライブラリのフォルダが設定されていません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で設定してから、もう一度操作してください".to_owned()
}

/// 「フォルダを作る…」 could not make the shared library in the folder chosen.
pub fn make_failed(dir: &Path, cause: impl std::fmt::Display) -> String {
    with_cause(
        &format!(
            "error[A07167]: {} に共有ライブラリを作れませんでした。選んだ場所に書く権限があるかを確かめてから、もう一度「フォルダを作る…」を押してください",
            dir.display()
        ),
        cause,
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Emet,
    Font,
    Image,
    Golem,
    Aleph,
}

fn is_virtual_composite(workspace: &Path, path: &Path) -> bool {
    let Ok(rel) = path.strip_prefix(workspace) else {
        return false;
    };
    let comps: Vec<_> = rel.components().collect();
    matches!(
        comps.as_slice(),
        [
            Component::Normal(fonts),
            Component::Normal(composites),
            Component::Normal(_family),
            Component::Normal(file),
        ] if *fonts == std::ffi::OsStr::new("fonts")
            && *composites == std::ffi::OsStr::new("composites")
            && *file == std::ffi::OsStr::new("virtual-composite.toml")
    )
}

impl Kind {
    fn of(path: &Path) -> Option<Self> {
        Some(
            match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
                "emet" => Self::Emet,
                "otf" | "ttf" | "ttc" | "otc" | "woff" | "woff2" => Self::Font,
                "png" | "jpg" | "jpeg" | "svg" | "pdf" => Self::Image,
                "wasm" => Self::Golem,
                _ => return None,
            },
        )
    }

    fn folder(self) -> &'static str {
        match self {
            Self::Emet => "functions",
            Self::Font => "fonts",
            Self::Image => "images",
            Self::Golem | Self::Aleph => "plugins",
        }
    }
}

pub struct Roots {
    pub workspaces: Vec<PathBuf>,
    pub shared: Option<PathBuf>,
    pub plugins: PathBuf,
    pub disabled: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Project {
    #[serde(serialize_with = "crate::web_path::one")]
    pub(crate) path: PathBuf,
    #[serde(serialize_with = "crate::web_path::one")]
    workspace: PathBuf,
    language: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Declaration {
    #[serde(serialize_with = "crate::web_path::one")]
    manifest: PathBuf,
    name: String,
    reference: String,
    local: bool,
    placed: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Asset {
    kind: Kind,
    name: String,
    #[serde(serialize_with = "crate::web_path::one")]
    path: PathBuf,
    #[serde(serialize_with = "crate::web_path::one")]
    relative: PathBuf,
    #[serde(serialize_with = "crate::web_path::opt")]
    workspace: Option<PathBuf>,
    #[serde(serialize_with = "crate::web_path::opt")]
    project: Option<PathBuf>,
    shared: bool,
    declaration: Option<Declaration>,
    copyable: bool,
    disabled: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct Inventory {
    pub items: Vec<Asset>,
    pub templates: Vec<templates::Template>,
    pub errors: Vec<String>,
    pub(crate) projects: Vec<Project>,
    #[serde(serialize_with = "crate::web_path::many")]
    workspaces: Vec<PathBuf>,
    #[serde(serialize_with = "crate::web_path::opt")]
    shared: Option<PathBuf>,
}

/// The text of a file or folder that cannot be read while the library is listed.
pub(super) fn unlisted(path: &Path, error: impl std::fmt::Display) -> String {
    with_cause(
        &format!(
            "error[A07071]: {} を読めませんでした。読む権限を確かめてから、ライブラリの「更新」を押してください",
            path.display()
        ),
        error,
    )
}

/// A lock of the library's operations; a poisoned one is Aleph's inconsistency (ADR 0189 I3).
pub(crate) fn locked<T>(lock: &std::sync::Mutex<T>) -> Result<std::sync::MutexGuard<'_, T>> {
    lock.lock().map_err(|_| {
        internal(
            "error[A07072]: 前の操作が途中で止まったため、共有ライブラリの操作を続けられません",
        )
    })
}

fn regular(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file())
}

fn local_reference(s: &str) -> Option<&Path> {
    let path = Path::new(s);
    (!path.as_os_str().is_empty() && path.components().all(|c| matches!(c, Component::Normal(_))))
        .then_some(path)
}

fn manifest_plugins(manifest: &toml::Table) -> impl Iterator<Item = (&String, &toml::Value)> {
    manifest
        .get("plugins")
        .and_then(toml::Value::as_table)
        .into_iter()
        .flatten()
}

fn scan(
    root: &Path,
    workspace: &Path,
    parent_project: Option<&Path>,
    shared: bool,
    catalog: &mut Inventory,
) {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(e) => return catalog.errors.push(unlisted(root, e)),
    };
    let mut declarations = BTreeMap::new();
    let mut project = parent_project;
    let manifest = root.join("manifest.toml");
    if !shared && is_project(workspace, root) {
        project = Some(root);
        let parsed = fs::read_to_string(&manifest)
            .map_err(|e| unlisted(&manifest, e))
            .and_then(|s| {
                s.parse::<toml::Table>().map_err(|e| {
                    with_cause(&format!("error[A07073]: {} の書式が正しくありません。manifest.toml を直してから、ライブラリの「更新」を押してください", manifest.display()), e)
                })
            });
        let mut language = None;
        match parsed {
            Ok(value) => {
                language = value
                    .get("metadata")
                    .and_then(|v| v.get("language"))
                    .and_then(toml::Value::as_str)
                    .map(str::to_owned);
                for (name, plugin) in manifest_plugins(&value) {
                    let local = plugin.get("path").and_then(toml::Value::as_str);
                    let declaration = Declaration {
                        manifest: manifest.clone(),
                        name: name.clone(),
                        reference: local
                            .map(str::to_owned)
                            .unwrap_or_else(|| plugin.to_string()),
                        local: local.is_some(),
                        placed: false,
                    };
                    if let Some(path) = local.and_then(local_reference) {
                        declarations
                            .entry(root.join(path))
                            .or_insert_with(Vec::new)
                            .push(declaration);
                    } else {
                        add_declaration(catalog, workspace, root, declaration);
                    }
                }
            }
            Err(e) => catalog.errors.push(e),
        }
        catalog.projects.push(Project {
            path: root.to_owned(),
            workspace: workspace.to_owned(),
            language,
        });
    }
    let entry_start = catalog.items.len();
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(e) => {
                catalog.errors.push(unlisted(root, e));
                continue;
            }
        };
        let path = entry.path();
        let ty = match entry.file_type() {
            Ok(ty) => ty,
            Err(e) => {
                catalog.errors.push(unlisted(&path, e));
                continue;
            }
        };
        if ty.is_dir() {
            let name = entry.file_name();
            let template_root = name == "templates"
                && catalog.shared.as_ref().is_some_and(|library| {
                    crate::guard::matches_template_workspace(library, &path)
                });
            if name != ".git"
                && name != ".ktav"
                && !name.to_string_lossy().starts_with(".aleph-ktav-stage-")
                && !name.to_string_lossy().starts_with(".aleph-template-")
                && !template_root
                && !(name == "build" && project == Some(root))
            {
                scan(&path, workspace, project, shared, catalog);
            }
        } else if ty.is_file() {
            let virtual_composite = shared && is_virtual_composite(workspace, &path);
            if let Some(kind) = Kind::of(&path).or(virtual_composite.then_some(Kind::Font)) {
                if shared
                    && path
                        .strip_prefix(workspace)
                        .ok()
                        .and_then(|p| p.iter().next())
                        != Some(std::ffi::OsStr::new(kind.folder()))
                {
                    continue;
                }
                if let Some(name) = entry.file_name().to_str() {
                    catalog.items.push(Asset {
                        kind,
                        name: name.to_owned(),
                        relative: path
                            .strip_prefix(project.unwrap_or(workspace))
                            .unwrap_or(&path)
                            .to_owned(),
                        path,
                        workspace: (!shared).then(|| workspace.to_owned()),
                        project: project.map(Path::to_owned),
                        shared,
                        declaration: None,
                        copyable: !virtual_composite,
                        disabled: false,
                    });
                }
            }
        }
    }
    for (path, mut values) in declarations {
        if let Some(asset) = catalog.items[entry_start..]
            .iter_mut()
            .find(|a| a.kind == Kind::Golem && a.path == path)
        {
            for declaration in &mut values {
                declaration.placed = true;
            }
            asset.declaration = values.pop();
        }
        for declaration in values {
            add_declaration(catalog, workspace, root, declaration);
        }
    }
}

fn add_declaration(
    catalog: &mut Inventory,
    workspace: &Path,
    root: &Path,
    declaration: Declaration,
) {
    catalog.items.push(Asset {
        kind: Kind::Golem,
        name: declaration.name.clone(),
        relative: PathBuf::from("manifest.toml"),
        path: declaration.manifest.clone(),
        workspace: Some(workspace.to_owned()),
        project: Some(root.to_owned()),
        shared: false,
        declaration: Some(declaration),
        copyable: false,
        disabled: false,
    });
}

/// The shared library's folder, if it is one that can be used (docs/adr/0152, docs/adr/0329).
pub(super) fn usable_shared_folder(shared: Option<&Path>) -> Option<&Path> {
    shared.filter(|path| path.is_dir())
}

pub(super) fn offer_shared_folder(opened: &AtomicBool, shared: Option<&Path>) -> bool {
    !opened.swap(true, Ordering::Relaxed) && usable_shared_folder(shared).is_none()
}

pub fn inventory(roots: &Roots) -> Inventory {
    let mut catalog = Inventory {
        workspaces: roots.workspaces.clone(),
        shared: roots.shared.clone(),
        ..Default::default()
    };
    if let Some(shared) = roots.shared.as_deref() {
        scan(shared, shared, None, true, &mut catalog);
        catalog.templates = templates::list(shared, &mut catalog.errors);
    }
    for workspace in &roots.workspaces {
        scan(workspace, workspace, None, false, &mut catalog);
    }
    match fs::read_dir(&roots.plugins) {
        Ok(entries) => {
            for entry in entries {
                match entry {
                    Ok(entry) if regular(&entry.path()) => {
                        let path = entry.path();
                        if path.extension().is_some_and(|ext| ext == "js") {
                            let name = entry.file_name().to_string_lossy().into_owned();
                            catalog.items.push(Asset {
                                kind: Kind::Aleph,
                                disabled: roots.disabled.contains(&name),
                                relative: PathBuf::from("plugins").join(&name),
                                name,
                                path,
                                workspace: None,
                                project: None,
                                shared: false,
                                declaration: None,
                                copyable: false,
                            });
                        }
                    }
                    Ok(_) => (),
                    Err(e) => catalog.errors.push(unlisted(&roots.plugins, e)),
                }
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(e) => catalog.errors.push(unlisted(&roots.plugins, e)),
    }
    // what the screen has no path for is not listed (docs/adr/0334)
    let listed = |path: &Path| crate::web_path::web_path(path).is_some();
    catalog.items.retain(|asset| listed(&asset.path));
    catalog.projects.retain(|project| listed(&project.path));
    catalog.templates.retain(|template| listed(&template.path));
    catalog.items.sort_by(|a, b| {
        (&a.name, &a.path, a.declaration.as_ref().map(|d| &d.name)).cmp(&(
            &b.name,
            &b.path,
            b.declaration.as_ref().map(|d| &d.name),
        ))
    });
    catalog
        .items
        .dedup_by(|a, b| a.path == b.path && a.name == b.name && a.shared == b.shared);
    catalog.projects.sort_by(|a, b| a.path.cmp(&b.path));
    catalog.projects.dedup_by(|a, b| a.path == b.path);
    catalog
}

fn registered(roots: &Roots, path: &Path) -> bool {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return false;
    }
    let Some(resolved) = crate::guard::resolve(path) else {
        return false;
    };
    if roots.shared.as_ref().is_some_and(|shared| {
        path.starts_with(shared.join(".ktav"))
            || shared
                .canonicalize()
                .is_ok_and(|root| resolved.starts_with(root.join(".ktav")))
    }) {
        return false;
    }
    roots
        .workspaces
        .iter()
        .chain(roots.shared.iter())
        .any(|root| {
            path.starts_with(root)
                && root
                    .canonicalize()
                    .is_ok_and(|root| resolved.starts_with(root))
        })
}

/// Whether a folder is a project of a registered workspace, inside another one or not (docs/adr/0355).
pub(crate) fn project_target(roots: &Roots, path: &Path) -> bool {
    registered(roots, path) && roots.workspaces.iter().any(|w| is_project(w, path))
}

fn is_project(workspace: &Path, folder: &Path) -> bool {
    let manifest = folder.join("manifest.toml");
    regular(&manifest)
        && crate::fsops::project_of(workspace, &manifest).is_some_and(|found| found == folder)
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Change {
    #[serde(serialize_with = "crate::web_path::one")]
    path: PathBuf,
    state: &'static str,
    #[serde(rename = "manifest")]
    declaration: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Plan {
    #[serde(serialize_with = "crate::web_path::one")]
    pub target: PathBuf,
    pub revision: String,
    changes: Vec<Change>,
    license_missing: bool,
    pub overwrite: bool,
}

struct Edit {
    path: PathBuf,
    before: Option<Vec<u8>>,
    after: Vec<u8>,
    declaration: Option<String>,
}

impl Edit {
    fn state(&self) -> &'static str {
        match self.before.as_deref() {
            Some(before) if before == self.after => "same",
            Some(_) => "changed",
            None => "absent",
        }
    }
}

fn unread(path: &Path, error: io::Error) -> String {
    with_cause(
        &format!(
            "error[A07074]: {} を読めませんでした。読む権限を確かめてから、もう一度コピーしてください",
            path.display()
        ),
        error,
    )
}

fn read_existing(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => fs::read(path).map(Some).map_err(|e| unread(path, e)),
        Ok(_) => Err(format!(
            "error[A07075]: {} が通常のファイルではないため、コピーできません。その項目を移すか消してから、もう一度コピーしてください",
            path.display()
        )),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(unread(path, e)),
    }
}

fn license_files(source: &Path, edition_package: bool) -> Vec<PathBuf> {
    let Some(stem) = source.file_stem().and_then(|s| s.to_str()) else {
        return vec![];
    };
    let family = stem.split('-').next().unwrap_or(stem).to_ascii_lowercase();
    let Some(parent) = source.parent() else {
        return vec![];
    };
    let mut candidates: Vec<PathBuf> = fs::read_dir(parent)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            regular(path)
                && if edition_package {
                    path != source && Kind::of(path) != Some(Kind::Font)
                } else {
                    path.file_name().is_some_and(|n| {
                        n.to_string_lossy()
                            .to_ascii_lowercase()
                            .starts_with("license")
                    })
                }
        })
        .collect();
    candidates.sort();
    if !edition_package && candidates.len() > 1 {
        candidates.retain(|p| {
            p.file_name()
                .is_some_and(|n| n.to_string_lossy().to_ascii_lowercase().contains(&family))
        });
    }
    candidates
}

pub(super) fn add_golem_wasm(
    selected_root: &Path,
    current_root: Option<&Path>,
    source: &Path,
) -> Result<String> {
    if current_root != Some(selected_root) {
        return Err("error[A07076]: 選んでいるあいだに共有ライブラリの登録先が変わったため、追加をやめました。もう一度「Golem 用 Wasm を追加…」で選んでください".to_owned());
    }
    if Kind::of(source) != Some(Kind::Golem) || !regular(source) {
        return Err(format!(
            "error[A07077]: {} は .wasm のファイルではないため、追加できません。「Golem 用 Wasm を追加…」で、通常の .wasm ファイルを選んでください",
            source.display()
        ));
    }
    let unnamed = || {
        format!(
            "error[A07078]: {} の名前を読み取れないため、追加できません。ファイルの名前を UTF-8 の文字に変えてから、もう一度選んでください",
            source.display()
        )
    };
    let stem = source
        .file_stem()
        .and_then(|name| name.to_str())
        .ok_or_else(unnamed)?;
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .ok_or_else(unnamed)?;
    let plugins = selected_root.join(Kind::Golem.folder());
    for index in 1..=u32::MAX {
        let name = if index == 1 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem}-{index}.{extension}")
        };
        let path = plugins.join(&name);
        match fs::symlink_metadata(&path) {
            Ok(_) => continue,
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => {
                return Err(with_cause(&format!("error[A07079]: {} を確かめられませんでした。共有ライブラリの plugins フォルダを読む権限を確かめてから、もう一度選んでください", path.display()), error))
            }
        }
        crate::project_init::copy_new_file(selected_root, source, &path)?;
        return Ok(name);
    }
    Err(internal(
        "error[A07080]: 追加するファイルの名前を決められません",
    ))
}

pub(super) fn font_licenses(roots: &Roots, source: &Path) -> Result<Vec<PathBuf>> {
    if Kind::of(source) != Some(Kind::Font) || !regular(source) || !registered(roots, source) {
        return Err(format!(
            "error[A07081]: {} は登録したフォルダのフォントではありません。ライブラリの「更新」を押してから、フォントを選びなおしてください",
            source.display()
        ));
    }
    // A ktav edition package holds precisely one font and its redistribution documents.
    let edition_package = source.parent().is_some_and(|parent| {
        crate::ktav_library::is_catalog_package(parent)
            && roots
                .shared
                .as_ref()
                .is_some_and(|shared| parent.parent() == Some(&shared.join("fonts")))
    });
    Ok(license_files(source, edition_package)
        .into_iter()
        .filter(|path| registered(roots, path))
        .collect())
}

fn copy_edit(roots: &Roots, source: &Path, target: PathBuf) -> Result<Edit> {
    if !registered(roots, source) || !registered(roots, &target) {
        return Err("error[A07082]: 登録したワークスペースか共有ライブラリの外にはコピーできません。ライブラリの「更新」を押してから、配置先を選びなおしてください".to_owned());
    }
    let after = read_existing(source)?.ok_or_else(|| {
        format!(
            "error[A07083]: コピー元の {} がありません。ライブラリの「更新」を押してから、選びなおしてください",
            source.display()
        )
    })?;
    let before = read_existing(&target)?;
    Ok(Edit {
        path: target,
        before,
        after,
        declaration: None,
    })
}

fn plugin_edit(roots: &Roots, target: &Path, source: &Path, dest: &Path) -> Result<Option<Edit>> {
    let path = target.join("manifest.toml");
    if !registered(roots, &path) {
        return Err(format!(
            "error[A07084]: {} が登録したワークスペースの外にあるため、宣言を足せません。ライブラリの「更新」を押してから、配置先を選びなおしてください",
            path.display()
        ));
    }
    let before = read_existing(&path)?.ok_or_else(|| {
        format!(
            "error[A07085]: {} がありません。プロジェクトの manifest.toml があるかを確かめてから、もう一度コピーしてください",
            path.display()
        )
    })?;
    let malformed = |e: &dyn std::fmt::Display| {
        with_cause(&format!("error[A07086]: {} の書式が正しくありません。manifest.toml を直してから、もう一度コピーしてください", path.display()), e)
    };
    let text = std::str::from_utf8(&before).map_err(|e| malformed(&e))?;
    let parsed = text.parse::<toml::Table>().map_err(|e| malformed(&e))?;
    let relative = dest.strip_prefix(target).map_err(|_| {
        internal(&format!(
            "error[A07087]: 配置先 {} がプロジェクトの外にあります",
            dest.display()
        ))
    })?;
    // manifest.toml has `/` on every OS (docs/adr/0334)
    let relative = crate::web_path::web_path(relative)
        .unwrap_or_else(|| relative.to_string_lossy().into_owned());
    if manifest_plugins(&parsed).any(|(_, d)| {
        d.get("path")
            .and_then(toml::Value::as_str)
            .is_some_and(|p| p == relative)
    }) {
        return Ok(None);
    }
    let name = source
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| {
            format!(
                "error[A07088]: {} の名前を読み取れないため、宣言を足せません。ファイルの名前を UTF-8 の文字に変えてから、もう一度コピーしてください",
                source.display()
            )
        })?;
    if parsed
        .get("plugins")
        .is_some_and(|p| !p.is_table() || p.get(name).is_some())
    {
        return Err(format!(
            "error[A07089]: {} に、別の参照先を持つ同名の宣言 {name} があります。その宣言の名前を変えるか消してから、もう一度コピーしてください",
            path.display()
        ));
    }
    let section = format!("[plugins.{}]", toml::Value::String(name.to_owned()));
    let after = format!(
        "{}\n\n{section}\npath = {}\n",
        text.trim_end_matches(['\r', '\n']),
        toml::Value::String(relative),
    );
    Ok(Some(Edit {
        path,
        before: Some(before),
        after: after.into_bytes(),
        declaration: Some(section),
    }))
}

fn prepare(roots: &Roots, source: &Path, target: &Path) -> Result<(Plan, Vec<Edit>)> {
    let kind = Kind::of(source).ok_or("error[A07090]: 共有できるファイル形式ではないため、コピーできません。Emet、フォント、画像、.wasm のファイルを選んでください")?;
    let shared = roots.shared.as_deref() == Some(target) && target.is_dir();
    if !shared && !project_target(roots, target) {
        return Err(format!(
            "error[A07091]: {} は登録したプロジェクトでも共有ライブラリでもないため、コピーできません。配置先を選びなおしてください",
            target.display()
        ));
    }
    let file = source
        .file_name()
        .ok_or_else(|| internal("error[A07092]: コピー元のパスにファイル名がありません"))?;
    let folder = target.join(kind.folder());
    let dest = folder.join(file);
    if source == dest {
        return Err(
            "error[A07093]: コピー元と配置先が同じです。別の配置先を選んでください".to_owned(),
        );
    }

    let mut edits = vec![copy_edit(roots, source, dest.clone())?];
    let mut license_missing = false;
    if kind == Kind::Font {
        let licenses = font_licenses(roots, source)?;
        license_missing = licenses.is_empty();
        for license in licenses {
            if let Some(name) = license.file_name() {
                edits.push(copy_edit(roots, &license, folder.join(name))?);
            }
        }
    }
    if kind == Kind::Golem && !shared {
        if let Some(edit) = plugin_edit(roots, target, source, &dest)? {
            edits.push(edit);
        }
    }

    let mut hash = DefaultHasher::new();
    source.hash(&mut hash);
    target.hash(&mut hash);
    for edit in &edits {
        edit.path.hash(&mut hash);
        edit.before.hash(&mut hash);
        edit.after.hash(&mut hash);
    }
    let changes = edits
        .iter()
        .map(|edit| Change {
            path: edit.path.clone(),
            state: if edit.declaration.is_some() {
                "manifest"
            } else {
                edit.state()
            },
            declaration: edit.declaration.clone(),
        })
        .collect();
    let overwrite = edits
        .iter()
        .any(|e| e.declaration.is_none() && e.state() == "changed");
    Ok((
        Plan {
            target: target.to_owned(),
            revision: format!("{:016x}", hash.finish()),
            changes,
            license_missing,
            overwrite,
        },
        edits,
    ))
}

pub fn plan(roots: &Roots, source: &Path, target: &Path) -> Result<Plan> {
    prepare(roots, source, target).map(|(plan, _)| plan)
}

static COPYING: std::sync::Mutex<()> = std::sync::Mutex::new(());
static TEMP: AtomicU64 = AtomicU64::new(0);

fn replace(path: &Path, bytes: Option<&[u8]>) -> Result<()> {
    let unwritten = |e: io::Error| {
        with_cause(&format!("error[A07094]: {} に書けませんでした。書く権限と空き容量を確かめてから、もう一度コピーしてください", path.display()), e)
    };
    let Some(bytes) = bytes else {
        return fs::remove_file(path).map_err(|e| {
            with_cause(
                &format!(
                    "error[A07095]: {} を消せませんでした。書く権限を確かめてから、もう一度コピーしてください",
                    path.display()
                ),
                e,
            )
        });
    };
    let parent = path.parent().ok_or_else(|| {
        internal(&format!(
            "error[A07096]: 配置先 {} にフォルダがありません",
            path.display()
        ))
    })?;
    fs::create_dir_all(parent).map_err(|e| {
        with_cause(
            &format!(
                "error[A07097]: {} を作れませんでした。書く権限を確かめてから、もう一度コピーしてください",
                parent.display()
            ),
            e,
        )
    })?;
    let mut staged = None;
    for _ in 0..16 {
        let tmp = parent.join(format!(
            ".aleph-library-{}-{}",
            std::process::id(),
            TEMP.fetch_add(1, Ordering::Relaxed)
        ));
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(file) => {
                staged = Some((tmp, file));
                break;
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(unwritten(error)),
        }
    }
    let (tmp, mut file) = staged.ok_or_else(|| {
        format!(
            "error[A07098]: {} に作業用ファイルを作れませんでした。フォルダの中の .aleph-library- で始まる項目を消してから、もう一度コピーしてください",
            parent.display()
        )
    })?;
    let result = file.write_all(bytes).and_then(|_| {
        drop(file);
        fs::rename(&tmp, path)
    });
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result.map_err(unwritten)
}

fn commit(edits: Vec<Edit>, mutate: impl Fn(&Path, Option<&[u8]>) -> Result<()>) -> Result<()> {
    let mut applied: Vec<Edit> = Vec::new();
    for edit in edits {
        if edit.state() == "same" {
            continue;
        }
        let result = read_existing(&edit.path).and_then(|before| {
            if before != edit.before {
                return Err(format!(
                    "error[A07099]: {} が確認の後に変わったため、コピーをやめました。もう一度「コピー内容を確認…」を押してください",
                    edit.path.display()
                ));
            }
            mutate(&edit.path, Some(&edit.after))
        });
        if let Err(mut error) = result {
            for saved in applied.into_iter().rev() {
                let restored = read_existing(&saved.path).and_then(|current| {
                    if current.as_deref() != Some(&saved.after) {
                        return Err(format!(
                            "error[A07100]: {} に別の変更があるため、コピーの前に戻せませんでした。そのファイルを確かめて、手で直してください",
                            saved.path.display()
                        ));
                    }
                    mutate(&saved.path, saved.before.as_deref())
                });
                if let Err(rollback) = restored {
                    error.push_str(&format!("\n{rollback}"));
                }
            }
            return Err(error);
        }
        applied.push(edit);
    }
    Ok(())
}

pub fn apply(
    roots: &Roots,
    source: &Path,
    target: &Path,
    revision: &str,
    overwrite: bool,
    authorize: impl Fn(&Path) -> Result<()>,
) -> Result<()> {
    let _guard = locked(&COPYING)?;
    let (plan, edits) = prepare(roots, source, target)?;
    if plan.revision != revision || (plan.overwrite && !overwrite) {
        return Err("error[A07101]: 確認の後に変わったか、上書きを確かめていないため、コピーをやめました。もう一度「コピー内容を確認…」を押してください".to_owned());
    }
    for edit in &edits {
        authorize(&edit.path)?;
    }
    commit(edits, |path, bytes| {
        authorize(path)?;
        replace(path, bytes)
    })
}
