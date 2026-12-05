//! Fixed ktav operations for the shared library (Aleph ADR 0154).
use crate::project_init::relative;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    LazyLock, Mutex,
};

type Result<T> = std::result::Result<T, String>;
static STATE_ACCESS: Mutex<()> = Mutex::new(());
static CATALOG_ROWS: Mutex<Option<(PathBuf, BTreeMap<String, Value>)>> = Mutex::new(None);
static STAGE: AtomicU64 = AtomicU64::new(0);
static CACHE_EPOCHS: LazyLock<Mutex<HashMap<PathBuf, u64>>> = LazyLock::new(Default::default);
const CATALOG_VERSION: &str = "1";
const SPECIMEN_METADATA: &str = ".aleph-specimen.json";

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Source {
    Catalog,
    Local,
    All,
    System,
}

fn failure(path: &Path, error: impl std::fmt::Display) -> String {
    format!("{}: {error}", path.display())
}

fn child_dir(root: &Path, name: &str, mode: u32) -> Result<PathBuf> {
    let parent = relative::directory(root).map_err(|err| failure(root, err))?;
    let path = root.join(name);
    let name = OsStr::new(name);
    match relative::new_dir(&parent, name, mode) {
        Ok(()) => (),
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => (),
        Err(err) => return Err(failure(&path, err)),
    }
    relative::open_dir(&parent, name).map_err(|err| failure(&path, err))?;
    Ok(path)
}

pub(crate) fn fonts_root(shared: &Path) -> Result<PathBuf> {
    child_dir(shared, "fonts", 0o777)
}

pub(crate) fn state_root(shared: &Path) -> Result<PathBuf> {
    let root = child_dir(shared, ".ktav", 0o700)?;
    let mut pending = vec![root.clone()];
    while let Some(path) = pending.pop() {
        for entry in fs::read_dir(&path).map_err(|err| failure(&path, err))? {
            let entry = entry.map_err(|err| failure(&path, err))?;
            let kind = entry
                .file_type()
                .map_err(|err| failure(&entry.path(), err))?;
            if kind.is_dir() {
                pending.push(entry.path());
            } else if !kind.is_file() {
                return Err(failure(
                    &entry.path(),
                    "ktav の管理先に通常でない項目があります",
                ));
            }
        }
    }
    Ok(root)
}

fn path_text(path: &Path) -> Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| failure(path, "パスを文字列として読めません"))
}

pub(crate) fn run(shared: &Path, ktav: &Path, args: &[String]) -> Result<Value> {
    let _access = STATE_ACCESS.lock().map_err(|err| err.to_string())?;
    run_locked(shared, ktav, args)
}

fn run_locked(shared: &Path, ktav: &Path, args: &[String]) -> Result<Value> {
    let state = state_root(shared)?;
    let mut command = vec!["--state-dir".into(), path_text(&state)?, "--json".into()];
    command.extend_from_slice(args);
    let out = crate::process::run(ktav, shared, &command)?;
    if out.code != 0 {
        let raw = out.stderr.trim();
        let details = serde_json::from_str::<Value>(raw).ok();
        let message = details
            .as_ref()
            .and_then(|value| value.get("message"))
            .and_then(Value::as_str)
            .unwrap_or(raw);
        let path = details
            .as_ref()
            .and_then(|value| value.get("path"))
            .and_then(Value::as_str);
        return Err(match path {
            Some(path) => format!("ktav: {message}（{path}）"),
            None if !message.is_empty() => format!("ktav: {message}"),
            None => format!("ktav の処理に失敗しました（終了コード {}）", out.code),
        });
    }
    serde_json::from_str(&out.stdout)
        .map_err(|err| format!("ktav の結果を読み込めませんでした：{err}"))
}

fn search_origin(shared: &Path, ktav: &Path, query: &str, origin: &str) -> Result<Vec<Value>> {
    let mut args = vec!["search".into(), "--source".into(), origin.into()];
    if !query.trim().is_empty() {
        args.extend(["--".into(), query.into()]);
    }
    let fonts = run(shared, ktav, &args)?;
    fonts
        .as_array()
        .cloned()
        .ok_or_else(|| "ktav の検索結果が一覧ではありません".to_owned())
}

pub(crate) fn search(shared: &Path, ktav: &Path, query: String, source: Source) -> Result<Value> {
    let mut fonts = match source {
        Source::Catalog | Source::All => search_origin(shared, ktav, &query, "catalog")?,
        Source::Local => search_origin(shared, ktav, &query, "local")?,
        Source::System => Vec::new(),
    };
    let mut system_error = None;
    if matches!(source, Source::All | Source::System) {
        match search_origin(shared, ktav, &query, "system") {
            Ok(system) => fonts.extend(system),
            Err(error) => {
                system_error = Some(if error.contains("invalid value 'system'") {
                    "選択中の ktav は OS フォント検索に対応していません。".into()
                } else {
                    format!("OS のフォントを検索できませんでした。{error}")
                })
            }
        }
    }
    if matches!(source, Source::Local) {
        fonts.retain(|entry| entry.get("origin").and_then(Value::as_str) == Some("import"));
    } else {
        let mut stored = CATALOG_ROWS.lock().map_err(|err| err.to_string())?;
        let replace = stored.as_ref().is_none_or(|(root, _)| root != shared);
        if replace {
            *stored = Some((shared.to_owned(), BTreeMap::new()));
        }
        let entries = &mut stored.as_mut().expect("catalog scope initialized").1;
        for entry in &fonts {
            let Some(id) = entry["id"].as_str() else {
                continue;
            };
            entries.insert(id.to_owned(), entry.clone());
        }
    }
    let catalog_available = fs::symlink_metadata(shared.join(".ktav/catalog/current.zip"))
        .is_ok_and(|metadata| metadata.is_file());
    Ok(
        json!({ "fonts": fonts, "catalog_available": catalog_available, "system_error": system_error }),
    )
}

fn catalog_entry(shared: &Path, id: &str) -> Result<Value> {
    let entries = CATALOG_ROWS.lock().map_err(|err| err.to_string())?;
    entries
        .as_ref()
        .filter(|(root, _)| root == shared)
        .and_then(|(_, rows)| rows.get(id))
        .cloned()
        .ok_or_else(|| "カタログの結果にフォントがありません。検索し直してください。".to_owned())
}

fn selectable(entry: &Value) -> bool {
    let selection = &entry["selection"];
    let status = selection["status"].as_str().or_else(|| selection.as_str());
    entry["available"].as_bool() != Some(false) && status != Some("disabled")
}

fn system_file(entry: &Value) -> Result<(PathBuf, u32)> {
    if entry["origin"].as_str() != Some("system") || !selectable(entry) {
        return Err("この OS フォントは選択できません。".to_owned());
    }
    let path = entry["path"]
        .as_str()
        .map(Path::new)
        .filter(|p| p.is_absolute())
        .ok_or_else(|| "OS フォントのパスが不正です。".to_owned())?;
    let path = path.canonicalize().map_err(|err| failure(path, err))?;
    let expected = entry["sha256"]
        .as_str()
        .filter(|digest| valid_digest(digest))
        .ok_or_else(|| "OS フォントの照合値を取得できませんでした。".to_owned())?;
    if !path.is_file()
        || crate::sha256::file_hex(&path).map_err(|err| failure(&path, err))? != expected
    {
        return Err("OS フォントのファイルが変更されました。検索し直してください。".to_owned());
    }
    let face = entry["face"]
        .as_u64()
        .and_then(|face| u32::try_from(face).ok())
        .ok_or_else(|| "OS フォントのフェイス番号が不正です。".to_owned())?;
    Ok((path, face))
}

pub(crate) fn system_specimen_file(shared: &Path, id: &str) -> Result<(PathBuf, u32)> {
    system_file(&catalog_entry(shared, id)?)
}

pub(crate) fn render_system_specimen(
    shared: &Path,
    id: &str,
    sofel: &Path,
    text: &str,
    ppem: u32,
    controls: &crate::sofel_specimen::Controls,
) -> Result<Vec<Option<String>>> {
    let (path, face) = system_specimen_file(shared, id)?;
    crate::sofel_specimen::render_with(sofel, &path, text, ppem, face, controls)
}

pub(crate) fn render_catalog_row(
    shared: &Path,
    id: &str,
    sofel: &Path,
    ppem: u32,
) -> Result<Value> {
    let entry = catalog_entry(shared, id)?;
    let system = entry["origin"].as_str() == Some("system");
    if !selectable(&entry) {
        return Ok(json!({"state": system.then_some("system")}));
    }
    let (path, face, state) = if system {
        let (path, face) = system_file(&entry)?;
        (path, face, "system")
    } else {
        let Some(local) = cached_catalog_specimen(shared, &entry)? else {
            return Ok(json!({}));
        };
        (
            PathBuf::from(local.path),
            local.face,
            if local.shared { "shared" } else { "cached" },
        )
    };
    let image = entry["family"].as_str().and_then(|family| {
        crate::sofel_specimen::render_family_name(sofel, &path, family, ppem, face)
            .ok()
            .flatten()
    });
    Ok(json!({"state": state, "image": image}))
}

pub(crate) fn catalog_update(shared: &Path, ktav: &Path) -> Result<Value> {
    run(
        shared,
        ktav,
        &["catalog".into(), "update".into(), CATALOG_VERSION.into()],
    )
}

fn valid_digest(digest: &str) -> bool {
    digest.len() == 64
        && digest
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn catalog_digest(id: &str) -> Result<&str> {
    id.strip_prefix("catalog:")
        .filter(|digest| valid_digest(digest))
        .ok_or_else(|| "カタログのフォントを選んでください".to_owned())
}

pub(crate) fn is_catalog_package(path: &Path) -> bool {
    path.file_name()
        .and_then(OsStr::to_str)
        .and_then(|name| name.strip_prefix("ktav-"))
        .is_some_and(valid_digest)
}

struct Stage(PathBuf);

impl Drop for Stage {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn start_stage(root: &Path) -> Result<Stage> {
    for _ in 0..32 {
        let path = root.join(format!(
            ".aleph-ktav-stage-{}-{}",
            std::process::id(),
            STAGE.fetch_add(1, Ordering::Relaxed)
        ));
        match fs::create_dir(&path) {
            Ok(()) => return Ok(Stage(path)),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(failure(&path, err)),
        }
    }
    Err(failure(root, "一時フォルダを作れませんでした"))
}

fn install_result(result: &mut Value, stage: &Path, package: &Path) -> Result<()> {
    fn publish_path(value: &mut Value, stage: &Path, package: &Path) -> Result<()> {
        let path = Path::new(value.as_str().ok_or("ktav の出力パスが不正です")?);
        let relative = path.strip_prefix(stage).map_err(|err| failure(path, err))?;
        let mut parts = relative.components();
        let Some(Component::Normal(leaf)) = parts.next() else {
            return Err(failure(path, "ktav の出力パスが不正です"));
        };
        if parts.next().is_some()
            || !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file())
        {
            return Err(failure(path, "ktav の出力ファイルが不正です"));
        }
        *value = Value::String(path_text(&package.join(leaf))?);
        Ok(())
    }

    publish_path(&mut result["font"], stage, package)?;
    let documents = result["documents"]
        .as_array()
        .ok_or("ktav のライセンス文書の情報が不正です")?;
    if documents.is_empty() {
        return Err("ktav の結果にライセンス文書がありません".to_owned());
    }
    for key in ["documents", "saved", "reused"] {
        for path in result[key]
            .as_array_mut()
            .ok_or("ktav の出力一覧が不正です")?
        {
            publish_path(path, stage, package)?;
        }
    }
    Ok(())
}

fn copy_edition(shared: &Path, ktav: &Path, id: &str, destination: &Path) -> Result<Value> {
    let result = run_locked(
        shared,
        ktav,
        &[
            "copy".into(),
            "--to".into(),
            path_text(destination)?,
            "--".into(),
            id.into(),
        ],
    )?;
    if result.get("font_id").and_then(Value::as_str) != Some(id) {
        return Err("ktav の結果に選んだ版が含まれていません".to_owned());
    }
    Ok(result)
}

pub(crate) fn copy(shared: &Path, ktav: &Path, id: &str) -> Result<Value> {
    let _access = STATE_ACCESS.lock().map_err(|err| err.to_string())?;
    let digest = catalog_digest(id)?;
    let fonts = fonts_root(shared)?;
    let package = fonts.join(format!("ktav-{digest}"));
    if fs::symlink_metadata(&package).is_ok() {
        return Err(failure(&package, "この版はすでに共有ライブラリにあります"));
    }
    let temporary = start_stage(&fonts)?;
    let mut result = copy_edition(shared, ktav, id, &temporary.0)?;
    install_result(&mut result, &temporary.0, &package)?;
    crate::fsops::rename_without_replacing(&temporary.0, &package)
        .map_err(|err| failure(&package, err))?;
    Ok(result)
}

#[derive(Serialize)]
pub(crate) struct Specimen {
    pub(crate) path: String,
    pub(crate) face: u32,
    pub(crate) shared: bool,
}

fn specimen_root(shared: &Path, id: &str) -> Result<PathBuf> {
    let digest = catalog_digest(id)?;
    let state = child_dir(shared, ".ktav", 0o700)?;
    let root = child_dir(&state, "specimens", 0o700)?;
    let path = root.join(digest);
    if fs::symlink_metadata(&path).is_ok_and(|metadata| !metadata.is_dir()) {
        return Err(failure(
            &path,
            "見本キャッシュの保存先がディレクトリではありません",
        ));
    }
    Ok(path)
}

fn specimen_face(entry: &Value, id: &str) -> Result<u32> {
    if entry.get("id").and_then(Value::as_str) != Some(id) {
        return Err("ktav の結果に選んだ版が含まれていません".to_owned());
    }
    entry["face"]
        .as_u64()
        .and_then(|face| u32::try_from(face).ok())
        .ok_or_else(|| "ktav のフォントのフェイス番号が不正です".to_owned())
}

#[derive(Serialize, Deserialize)]
struct SpecimenFile {
    leaf: String,
    sha256: String,
    face: u32,
}

impl SpecimenFile {
    fn from_edition(edition: &Value, id: &str) -> Result<Self> {
        let face = specimen_face(edition, id)?;
        let leaf = edition["path"]
            .as_str()
            .and_then(|path| Path::new(path).file_name())
            .and_then(OsStr::to_str)
            .ok_or("ktav のフォントの出力パスが不正です")?;
        let sha256 = edition["sha256"]
            .as_str()
            .filter(|digest| valid_digest(digest))
            .ok_or("ktav のフォントの SHA-256 が不正です")?;
        Ok(Self {
            leaf: leaf.to_owned(),
            sha256: sha256.to_owned(),
            face,
        })
    }

    fn verify(&self, directory: &Path, dir: &fs::File, shared: bool) -> Option<Specimen> {
        let leaf = Path::new(&self.leaf);
        if !valid_digest(&self.sha256) || leaf.file_name()? != leaf.as_os_str() {
            return None;
        }
        let file = relative::open_entry(dir, leaf.as_os_str()).ok()?;
        if !file.metadata().ok()?.is_file() || crate::sha256::reader_hex(file).ok()? != self.sha256
        {
            return None;
        }
        Some(Specimen {
            path: path_text(&directory.join(leaf)).ok()?,
            face: self.face,
            shared,
        })
    }
}

fn existing_directory(shared: &Path, names: &[&str]) -> io::Result<fs::File> {
    names
        .iter()
        .try_fold(relative::directory(shared)?, |dir, name| {
            relative::open_dir(&dir, OsStr::new(name))
        })
}

fn existing_specimen(shared: &Path, digest: &str, edition: &SpecimenFile) -> Option<Specimen> {
    let installed = format!("ktav-{digest}");
    existing_directory(shared, &["fonts", &installed])
        .ok()
        .and_then(|dir| edition.verify(&shared.join("fonts").join(installed), &dir, true))
        .or_else(|| {
            let dir = existing_directory(shared, &[".ktav", "specimens", digest]).ok()?;
            edition.verify(&shared.join(".ktav/specimens").join(digest), &dir, false)
        })
}

pub(crate) fn cached_catalog_specimen(shared: &Path, entry: &Value) -> Result<Option<Specimen>> {
    let id = entry["id"]
        .as_str()
        .ok_or("ktav のフォント ID が不正です")?;
    let digest = catalog_digest(id)?;
    let edition = SpecimenFile::from_edition(entry, id)?;
    let _access = STATE_ACCESS.lock().map_err(|err| err.to_string())?;
    Ok(existing_specimen(shared, digest, &edition))
}

fn verified_cached_specimen(shared: &Path, digest: &str) -> Option<Specimen> {
    let dir = existing_directory(shared, &[".ktav", "specimens", digest]).ok()?;
    let metadata = relative::open_entry(&dir, OsStr::new(SPECIMEN_METADATA)).ok()?;
    if !metadata.metadata().ok()?.is_file() {
        return None;
    }
    use io::Read;
    let edition: SpecimenFile = serde_json::from_reader(metadata.take(4096)).ok()?;
    existing_specimen(shared, digest, &edition)
}

pub(crate) fn cache_epoch(shared: &Path) -> Result<u64> {
    let epochs = CACHE_EPOCHS.lock().map_err(|err| err.to_string())?;
    Ok(epochs.get(shared).copied().unwrap_or_default())
}

pub(crate) fn specimen(shared: &Path, ktav: &Path, id: &str, epoch: u64) -> Result<Specimen> {
    let digest = catalog_digest(id)?;
    let _access = STATE_ACCESS.lock().map_err(|err| err.to_string())?;
    if epoch != cache_epoch(shared)? {
        return Err(
            "フォントキャッシュが削除されました。見本をもう一度開いてください。".to_owned(),
        );
    }
    if let Some(specimen) = verified_cached_specimen(shared, digest) {
        return Ok(specimen);
    }
    let entry = run_locked(shared, ktav, &["show".into(), "--".into(), id.into()])?;
    let edition = SpecimenFile::from_edition(&entry, id)?;
    if let Some(specimen) = existing_specimen(shared, digest, &edition) {
        return Ok(specimen);
    }

    let root = specimen_root(shared, id)?;
    let parent = shared.join(".ktav/specimens");
    let temporary = start_stage(&parent)?;
    let mut result = copy_edition(shared, ktav, id, &temporary.0)?;
    install_result(&mut result, &temporary.0, &root)?;
    let dir = relative::directory(&temporary.0).map_err(|err| failure(&temporary.0, err))?;
    edition
        .verify(&temporary.0, &dir, false)
        .ok_or("取得した見本がカタログと一致しません")?;
    let metadata = serde_json::to_vec(&edition).map_err(|err| err.to_string())?;
    fs::write(temporary.0.join(SPECIMEN_METADATA), metadata)
        .map_err(|err| failure(&temporary.0, err))?;
    if root.exists() {
        fs::remove_dir_all(&root).map_err(|err| failure(&root, err))?;
    }
    crate::fsops::rename_without_replacing(&temporary.0, &root)
        .map_err(|err| failure(&root, err))?;
    Ok(Specimen {
        path: path_text(&root.join(edition.leaf))?,
        face: edition.face,
        shared: false,
    })
}

fn cache_directories(
    shared: &Path,
    names: &[&str],
    matches: impl Fn(&str) -> bool,
) -> Result<Vec<PathBuf>> {
    let root = names
        .iter()
        .fold(shared.to_path_buf(), |path, leaf| path.join(leaf));
    match existing_directory(shared, names) {
        Ok(_) => (),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(failure(&root, error)),
    }
    let mut managed = Vec::new();
    for entry in fs::read_dir(&root).map_err(|err| failure(&root, err))? {
        let entry = entry.map_err(|err| failure(&root, err))?;
        if entry.file_name().to_str().is_some_and(&matches)
            && entry
                .file_type()
                .map_err(|err| failure(&entry.path(), err))?
                .is_dir()
        {
            managed.push(entry.path());
        }
    }
    Ok(managed)
}

fn specimen_directories(shared: &Path) -> Result<Vec<PathBuf>> {
    cache_directories(shared, &[".ktav", "specimens"], |name| {
        valid_digest(name)
            || name
                .strip_prefix(".aleph-ktav-stage-")
                .is_some_and(|suffix| {
                    suffix.split_once('-').is_some_and(|(pid, sequence)| {
                        pid.parse::<u32>().is_ok() && sequence.parse::<u64>().is_ok()
                    })
                })
    })
}

fn ktav_cache_directories(shared: &Path) -> Result<Vec<PathBuf>> {
    cache_directories(shared, &[".ktav", "cache", "fonts"], |name| {
        name.strip_prefix("bundle-").is_some_and(valid_digest)
            || name.strip_prefix(".extract-").is_some_and(|suffix| {
                suffix.len() == 6 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
            })
    })
}

fn cache_size_locked(shared: &Path) -> Result<u64> {
    let mut directories = specimen_directories(shared)?;
    directories.extend(ktav_cache_directories(shared)?);
    let mut bytes = 0u64;
    while let Some(path) = directories.pop() {
        for entry in fs::read_dir(&path).map_err(|err| failure(&path, err))? {
            let entry = entry.map_err(|err| failure(&path, err))?;
            let metadata = entry
                .metadata()
                .map_err(|err| failure(&entry.path(), err))?;
            if metadata.is_dir() {
                directories.push(entry.path());
            } else if metadata.is_file() {
                bytes = bytes
                    .checked_add(metadata.len())
                    .ok_or("フォントキャッシュの容量が上限を超えました")?;
            }
        }
    }
    Ok(bytes)
}

pub(crate) fn cache_size(shared: &Path) -> Result<u64> {
    let _access = STATE_ACCESS.lock().map_err(|err| err.to_string())?;
    cache_size_locked(shared)
}

pub(crate) fn clear_cache(shared: &Path, ktav: &Path) -> Result<u64> {
    let _access = STATE_ACCESS.lock().map_err(|err| err.to_string())?;
    {
        let mut epochs = CACHE_EPOCHS.lock().map_err(|err| err.to_string())?;
        let epoch = epochs.entry(shared.to_owned()).or_default();
        *epoch = epoch.wrapping_add(1);
    }
    if !ktav_cache_directories(shared)?.is_empty() {
        run_locked(shared, ktav, &["cache".into(), "clear".into()])?;
    }
    for path in specimen_directories(shared)? {
        fs::remove_dir_all(&path).map_err(|err| failure(&path, err))?;
    }
    cache_size_locked(shared)
}

pub(crate) fn approved_font_drop(path: &Path, dropped: &[PathBuf]) -> Result<PathBuf> {
    let extension = path
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !path.is_absolute()
        || !matches!(extension.as_str(), "ttf" | "otf" | "ttc" | "otc")
        || !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file())
    {
        return Err(failure(
            path,
            "通常のフォントファイルをドロップしてください",
        ));
    }
    let resolved = path.canonicalize().map_err(|err| failure(path, err))?;
    if !dropped
        .iter()
        .any(|allowed| allowed.canonicalize().is_ok_and(|path| path == resolved))
    {
        return Err(failure(
            path,
            "Finder からドロップしたファイルだけを取り込めます",
        ));
    }
    Ok(resolved)
}

pub(crate) fn import(shared: &Path, ktav: &Path, path: &Path) -> Result<Value> {
    run(
        shared,
        ktav,
        &["import".into(), "--".into(), path_text(path)?],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    #[test]
    fn adr0167_i1_i2_system_face_requires_matching_bytes_and_enabled_selection() {
        let fixture = testdir::fresh("ktav-system-face");
        let path = fixture.join("Font.ttc");
        let content = b"fixture font";
        fs::write(&path, content).unwrap();
        let mut entry = json!({
            "origin":"system", "path":path, "face":2,
            "available":true, "selection":"enabled", "sha256":crate::sha256::hex(content),
        });
        let (result, face) = system_file(&entry).unwrap();
        assert_eq!(result, path.canonicalize().unwrap());
        assert_eq!(face, 2);
        entry["selection"] = json!("disabled");
        assert!(system_file(&entry).is_err());
        entry["selection"] = json!({"status":"disabled", "reason":"embedded_license_missing"});
        assert!(system_file(&entry).is_err());
        entry["selection"] = json!({"status":"enabled"});
        assert!(system_file(&entry).is_ok());
        entry["selection"] = json!("enabled");
        fs::write(&path, b"other edition").unwrap();
        assert!(system_file(&entry).is_err());
    }

    #[test]
    fn adr0171_i1_reopens_verified_specimens_without_copying_again() {
        use std::os::unix::fs::PermissionsExt;

        let fixture = testdir::fresh("ktav-repeat-specimen");
        let shared = fixture.join("library");
        fs::create_dir(&shared).unwrap();
        let font_bytes = b"test font file contents";
        let id = format!("catalog:{}", "b".repeat(64));
        fs::write(fixture.join("font"), font_bytes).unwrap();
        fs::write(
            fixture.join("edition.json"),
            json!({
                "id": id, "face": 2, "path": "fonts/hash/Font.ttc",
                "sha256": crate::sha256::hex(font_bytes),
            })
            .to_string(),
        )
        .unwrap();
        let ktav = fixture.join("ktav");
        fs::write(
            &ktav,
            r#"#!/bin/sh
fixture=$(dirname "$0")
shift 3
case "$1" in
  show) cat "$fixture/edition.json" ;;
  copy)
    printf '%s\n' copy >> "$fixture/log"
    cp "$fixture/font" "$3/Font.ttc"
    printf 'license' > "$3/OFL.txt"
    printf '{"font_id":"%s","font":"%s/Font.ttc","documents":["%s/OFL.txt"],"saved":[],"reused":[]}\n' "$5" "$3" "$3" ;;
  *) exit 1 ;;
esac
"#,
        )
        .unwrap();
        fs::set_permissions(&ktav, fs::Permissions::from_mode(0o700)).unwrap();

        let (left, right) = std::thread::scope(|scope| {
            let left = scope
                .spawn(|| specimen(&shared, &ktav, &id, cache_epoch(&shared).unwrap()).unwrap());
            let right = specimen(&shared, &ktav, &id, cache_epoch(&shared).unwrap()).unwrap();
            (left.join().unwrap(), right)
        });
        assert_eq!(left.path, right.path);
        assert_eq!(left.face, 2);
        assert_eq!(fs::read_to_string(fixture.join("log")).unwrap(), "copy\n");

        fs::write(&left.path, b"bad bytes").unwrap();
        let repaired = specimen(&shared, &ktav, &id, cache_epoch(&shared).unwrap()).unwrap();
        assert_eq!(fs::read(repaired.path).unwrap(), font_bytes);
        assert_eq!(
            fs::read_to_string(fixture.join("log")).unwrap(),
            "copy\ncopy\n"
        );
    }

    #[test]
    fn adr0171_i1_i2_i3_clear_counts_only_managed_files_and_invalidates_pending_reads() {
        use std::os::unix::fs::PermissionsExt;

        let fixture = testdir::fresh("ktav-managed-cache");
        let shared = fixture.join("library");
        let managed = format!(".ktav/cache/fonts/bundle-{}", "c".repeat(64));
        let cached = format!(".ktav/specimens/{}", "d".repeat(64));
        let files = [
            (managed.as_str(), "font", 19),
            (cached.as_str(), "font", 31),
            (".ktav/catalog", "current.zip", 47),
            (".ktav/local/fonts", "font", 53),
            (".ktav/cache/fonts/other", "file", 59),
            ("fonts/installed", "font", 61),
        ];
        for (directory, file, bytes) in files {
            let directory = shared.join(directory);
            fs::create_dir_all(&directory).unwrap();
            fs::write(directory.join(file), vec![0; bytes]).unwrap();
        }
        let ktav = fixture.join("ktav");
        fs::write(
            &ktav,
            r#"#!/bin/sh
if [ "$4" = cache ] && [ "$5" = clear ]; then
  rm -r "$2"/cache/fonts/bundle-*
  printf '{}\n'
else
  exit 1
fi
"#,
        )
        .unwrap();
        fs::set_permissions(&ktav, fs::Permissions::from_mode(0o700)).unwrap();

        let queued = cache_epoch(&shared).unwrap();
        assert_eq!(cache_size(&shared).unwrap(), 50);
        assert_eq!(clear_cache(&shared, &ktav).unwrap(), 0);
        let previous = format!("catalog:{}", "d".repeat(64));
        let error = specimen(&shared, &ktav, &previous, queued).err().unwrap();
        assert!(error.contains("キャッシュが削除"));
        assert!(!shared.join(&managed).exists());
        assert!(!shared.join(&cached).exists());
        for (directory, file, bytes) in files.into_iter().skip(2) {
            assert_eq!(
                fs::metadata(shared.join(directory).join(file))
                    .unwrap()
                    .len(),
                bytes as u64
            );
        }
    }

    #[test]
    fn adr0162_i1_i2_specimen_uses_only_its_catalog_edition_and_private_destination() {
        let shared = testdir::fresh("ktav-specimen");
        let id = format!("catalog:{}", "a".repeat(64));
        let base = specimen_root(&shared, &id).unwrap();
        assert_eq!(base, shared.join(".ktav/specimens").join("a".repeat(64)));
        assert!(!shared.join("fonts").exists());
        assert!(specimen_root(&shared, "catalog:../outside").is_err());

        let valid = json!({"id": id, "face": 2});
        assert_eq!(specimen_face(&valid, &id).unwrap(), 2);
        assert!(specimen_face(&json!({"id": "other", "face": 0}), &id).is_err());
        assert!(specimen_face(&json!({"id": id, "face": -1}), &id).is_err());

        let escaped = shared.join("outside");
        fs::create_dir(&escaped).unwrap();
        std::os::unix::fs::symlink(&escaped, &base).unwrap();
        assert!(specimen_root(&shared, &id).is_err());
        assert!(fs::read_dir(escaped).unwrap().next().is_none());
    }

    #[test]
    fn adr0154_i1_i3_paths_are_derived_and_import_requires_an_exact_drop() {
        let sandbox = testdir::fresh("ktav-library");
        let shared = sandbox.join("shared");
        std::fs::create_dir(&shared).unwrap();
        let state = state_root(&shared).unwrap();
        assert_eq!(state, shared.join(".ktav"));
        assert_eq!(fonts_root(&shared).unwrap(), shared.join("fonts"));
        let input = sandbox.join("Sample.TTF");
        std::fs::write(&input, b"font bytes").unwrap();
        assert!(approved_font_drop(&input, &[]).is_err());
        assert!(approved_font_drop(&input, std::slice::from_ref(&sandbox)).is_err());
        assert!(approved_font_drop(&input, std::slice::from_ref(&input)).is_ok());
        let wrong = sandbox.join("Sample.txt");
        std::fs::write(&wrong, b"not a font").unwrap();
        assert!(approved_font_drop(&wrong, std::slice::from_ref(&wrong)).is_err());
    }

    #[test]
    fn adr0154_i1_i2_management_and_output_do_not_follow_links() {
        use std::os::unix::fs::symlink;
        let sandbox = testdir::fresh("ktav-library-links");
        let shared = sandbox.join("shared");
        let other = sandbox.join("other");
        std::fs::create_dir(&shared).unwrap();
        std::fs::create_dir(&other).unwrap();
        symlink(&other, shared.join(".ktav")).unwrap();
        symlink(&other, shared.join("fonts")).unwrap();
        assert!(state_root(&shared).is_err());
        assert!(fonts_root(&shared).is_err());
        std::fs::remove_file(shared.join(".ktav")).unwrap();
        let state = state_root(&shared).unwrap();
        symlink(&other, state.join("catalog")).unwrap();
        assert!(state_root(&shared).is_err());
        assert!(std::fs::read_dir(&other).unwrap().next().is_none());
    }

    #[test]
    fn adr0154_i2_publish_remaps_only_files_in_the_private_staging_folder() {
        let sandbox = testdir::fresh("ktav-install-result");
        let stage = sandbox.join("stage");
        let live = sandbox.join("package");
        fs::create_dir(&stage).unwrap();
        let font = stage.join("font.ttf");
        let license = stage.join("LICENSE-OFL.txt");
        fs::write(&font, b"font").unwrap();
        fs::write(&license, b"license").unwrap();
        let result =
            json!({ "font": font, "documents": [license], "saved": [font, license], "reused": [] });
        let mut valid = result.clone();
        install_result(&mut valid, &stage, &live).unwrap();
        assert_eq!(valid["font"], json!(live.join("font.ttf")));
        assert_eq!(valid["documents"], json!([live.join("LICENSE-OFL.txt")]));
        let mut outside = result;
        outside["documents"] = json!([sandbox.join("outside")]);
        assert!(install_result(&mut outside, &stage, &live).is_err());
    }

    #[test]
    fn adr0154_i2_only_catalog_editions_can_be_published() {
        assert!(catalog_digest(&format!("catalog:{}", "a".repeat(64))).is_ok());
        for id in [
            "../outside",
            "--help",
            "catalog:short",
            "import-example:0",
            "catalog:../outside",
        ] {
            assert!(catalog_digest(id).is_err(), "{id}");
        }
    }
}
