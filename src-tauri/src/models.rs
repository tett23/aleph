//! The local models of the assistant (docs/adr/0081, モデルの管理; the
//! default is Qwen3.5-4B, docs/adr/0086; downloaded on demand per docs/adr/0298):
//! the list of the models Aleph may install, which one the local connector uses,
//! and downloading and deleting any of them in `models_dir`.

pub use crate::platform::{free_disk_bytes, system_ram_bytes};
use std::collections::HashSet;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A single shard file of a model.
#[derive(serde::Deserialize, serde::Serialize, Clone, Debug, PartialEq)]
pub struct ModelFile {
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

/// A model of the list: pinned to a revision of its repository on Hugging Face.
#[derive(serde::Deserialize, serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub name: String,
    pub repo: String,
    pub revision: String,
    pub file: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<ModelFile>>,
    pub license: String,
    pub default: bool,
    #[serde(default)]
    pub recommended: bool,
    #[serde(default)]
    pub min_ram_bytes: Option<u64>,
    #[serde(default)]
    pub min_free_disk_bytes: Option<u64>,
}

impl Model {
    /// Returns the ordered shard entries of this model, falling back to the
    /// top-level single file when `files` is omitted (ADR 0312 I1).
    pub fn shards(&self) -> Vec<ModelFile> {
        match &self.files {
            Some(files) if !files.is_empty() => files.clone(),
            _ => vec![ModelFile {
                file: self.file.clone(),
                size: self.size,
                sha256: self.sha256.clone(),
            }],
        }
    }
}

#[derive(serde::Deserialize)]
struct ListFile {
    models: Vec<Model>,
}

/// The list Aleph has, the same one the benchmark measures.
pub fn list() -> Vec<Model> {
    serde_json::from_str::<ListFile>(include_str!("../../bench/assistant/models.json"))
        .map(|l| l.models)
        .unwrap_or_default()
}

/// The model marked as the fallback default.
pub fn default_of(list: &[Model]) -> Option<&Model> {
    list.iter().find(|m| m.default)
}

/// Where a specific shard file is downloaded from at the pinned revision.
pub fn shard_url(base: &str, m: &Model, file: &str) -> String {
    format!("{base}/{}/resolve/{}/{}", m.repo, m.revision, file)
}

/// Where a model is downloaded from: its first shard file at the pinned revision.
#[cfg(test)]
pub fn url(base: &str, m: &Model) -> String {
    shard_url(base, m, &m.file)
}

/// Validates that a model filename is a single normal path component (I3).
pub fn validate_filename(file: &str) -> Result<(), String> {
    if file.is_empty() || file.contains('/') || file.contains('\\') || file == "." || file == ".." {
        return Err(format!(
            "error[A06031]: モデルのファイル名が不正です：{file}"
        ));
    }
    let mut comps = Path::new(file).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(()),
        _ => Err(format!(
            "error[A06031]: モデルのファイル名が不正です：{file}"
        )),
    }
}

/// Validates repository, revision, filenames, and multi-shard consistency (ADR 0312 I1).
pub fn validate_model(m: &Model) -> Result<(), String> {
    if m.repo.is_empty() || m.repo.contains("..") || m.repo.chars().any(char::is_whitespace) {
        return Err(format!(
            "error[A06033]: モデルのリポジトリが不正です：{}",
            m.repo
        ));
    }
    if m.revision.len() != 40 || !m.revision.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!(
            "error[A06034]: モデルのリビジョンが不正です：{}",
            m.revision
        ));
    }
    validate_filename(&m.file)?;
    if let Some(files) = &m.files {
        if files.is_empty() {
            return Err(format!(
                "error[A06108]: モデルのシャード一覧が空です：{}",
                m.id
            ));
        }
        let mut seen = HashSet::new();
        let mut total: u64 = 0;
        for shard in files {
            validate_filename(&shard.file)?;
            if !seen.insert(shard.file.as_str()) {
                return Err(format!(
                    "error[A06109]: モデルのファイル名が重複しています：{}",
                    shard.file
                ));
            }
            total = total.checked_add(shard.size).ok_or_else(|| {
                format!(
                    "error[A06110]: モデルの合計サイズがオーバーフローしました：{}",
                    m.id
                )
            })?;
        }
        if files[0].file != m.file || files[0].sha256 != m.sha256 {
            return Err(format!(
                "error[A06111]: モデルの先頭シャードがトップレベル定義と一致しません：{}",
                m.id
            ));
        }
        if total != m.size {
            return Err(format!(
                "error[A06112]: モデルのシャード合計サイズ（{total}）がトップレベルサイズ（{}）と一致しません：{}",
                m.size, m.id
            ));
        }
    }
    Ok(())
}

/// Builds pinned HTTPS download URLs for every shard of `m` under `base` (ADR 0312 I1).
pub fn https_urls(base: &str, m: &Model) -> Result<Vec<String>, String> {
    if !base.starts_with("https://") {
        return Err(format!(
            "error[A06032]: モデルのダウンロード元は HTTPS のみです：{base}"
        ));
    }
    validate_model(m)?;
    Ok(m.shards()
        .iter()
        .map(|s| shard_url(base, m, &s.file))
        .collect())
}

/// Builds a pinned HTTPS download URL for the first shard of `m` under `base`.
#[cfg(test)]
pub fn https_url(base: &str, m: &Model) -> Result<String, String> {
    https_urls(base, m)?.into_iter().next().ok_or_else(|| {
        format!(
            "error[A06113]: モデルのファイルが定義されていません：{}",
            m.id
        )
    })
}

fn format_gb(bytes: u64) -> String {
    if bytes >= 1_000_000_000 {
        format!("{:.1} GB", bytes as f64 / 1e9)
    } else {
        format!("{} MB", (bytes as f64 / 1e6).round() as u64)
    }
}

fn format_gib(bytes: u64) -> String {
    let gib = bytes as f64 / (1024_f64 * 1024_f64 * 1024_f64);
    if (gib - gib.round()).abs() < 0.05 {
        format!("{} GiB", gib.round() as u64)
    } else {
        format!("{gib:.1} GiB")
    }
}

/// Rejects download when known free disk space is below the total model size (ADR 0312 I8, ADR 0189).
pub fn check_disk_space(free_bytes: u64, required_bytes: u64) -> Result<(), String> {
    if free_bytes < required_bytes {
        return Err(format!(
            "error[A06114]: 空きディスク容量が不足しているためダウンロードできません（必要：{}、空き：{}）。不要なファイルを削除して空き容量を確保してから、もう一度試してください",
            format_gb(required_bytes),
            format_gb(free_bytes)
        ));
    }
    Ok(())
}

/// Selects the recommended model for the detected hardware (ADR 0312 I7, I10).
/// Falls back to the default model when hardware info is unavailable or below all thresholds.
pub fn recommended_for_environment(
    list: &[Model],
    ram_bytes: Option<u64>,
    free_disk_bytes: Option<u64>,
) -> Option<&Model> {
    if let (Some(ram), Some(free)) = (ram_bytes, free_disk_bytes) {
        if let Some(m) = list
            .iter()
            .filter(|m| {
                m.recommended
                    && ram >= m.min_ram_bytes.unwrap_or(0)
                    && free >= m.min_free_disk_bytes.unwrap_or(0)
            })
            .max_by_key(|m| (m.min_ram_bytes.unwrap_or(0), m.size))
        {
            return Some(m);
        }
    }
    default_of(list)
}

/// Evaluates whether a model meets the environment's recommended RAM and disk thresholds.
pub fn evaluate_requirements(
    m: &Model,
    ram_bytes: Option<u64>,
    free_disk_bytes: Option<u64>,
) -> (bool, Option<String>) {
    let mut reasons = Vec::new();
    if let Some(req_ram) = m.min_ram_bytes.filter(|&v| v > 0) {
        match ram_bytes {
            Some(ram) if ram < req_ram => {
                reasons.push(format!(
                    "メモリ {} 以上推奨（現在 {}）", // ADR 0376: no code
                    format_gib(req_ram),
                    format_gib(ram)
                ));
            }
            None => {
                reasons.push("メモリ容量を取得できませんでした".to_string()); // ADR 0376: no code
            }
            _ => {}
        }
    }
    if let Some(req_disk) = m.min_free_disk_bytes.filter(|&v| v > 0) {
        match free_disk_bytes {
            Some(free) if free < req_disk => {
                reasons.push(format!(
                    "空き容量 {} 以上推奨（現在 {}）", // ADR 0376: no code
                    format_gb(req_disk),
                    format_gb(free)
                ));
            }
            None => {
                reasons.push("空き容量を取得できませんでした".to_string()); // ADR 0376: no code
            }
            _ => {}
        }
    }
    if reasons.is_empty() {
        (true, None)
    } else {
        (false, Some(reasons.join("・")))
    }
}

/// The model the local connector uses for the current environment (ADR 0312 I7).
/// 1. Explicitly chosen model when in `list` and all shards are downloaded.
/// 2. Already downloaded `recommended: true` model with the largest `min_ram_bytes`.
/// 3. `recommended_for_environment(list, ram_bytes, free_disk_bytes)`.
pub fn choose_for_environment<'a>(
    list: &'a [Model],
    chosen: Option<&str>,
    downloaded: &[String],
    ram_bytes: Option<u64>,
    free_disk_bytes: Option<u64>,
) -> Option<&'a Model> {
    if let Some(m) = chosen
        .and_then(|id| list.iter().find(|m| m.id == id))
        .filter(|m| downloaded.contains(&m.id))
    {
        return Some(m);
    }
    if let Some(m) = list
        .iter()
        .filter(|m| m.recommended && downloaded.contains(&m.id))
        .max_by_key(|m| (m.min_ram_bytes.unwrap_or(0), m.size))
    {
        return Some(m);
    }
    recommended_for_environment(list, ram_bytes, free_disk_bytes)
}

/// The model the local connector uses (I10): the chosen one when it is in the
/// list and downloaded (or is the bundled default), else the default.
#[cfg(test)]
pub fn choose<'a>(
    list: &'a [Model],
    chosen: Option<&str>,
    downloaded: &[String],
) -> Option<&'a Model> {
    chosen
        .and_then(|id| list.iter().find(|m| m.id == id))
        .filter(|m| m.default || downloaded.contains(&m.id))
        .or_else(|| default_of(list))
}

/// The reason given for a model that is not in the list.
pub fn unknown(id: &str) -> String {
    format!("error[A06030]: 一覧に無いモデルです：{id}")
}

/// The reason given while another model is being downloaded.
pub fn busy(other: &str) -> String {
    format!("error[A06106]: {other} をダウンロードしている途中です")
}

/// The reason given when the list names no default model.
pub const NO_DEFAULT: &str = "error[A06107]: モデルの一覧に既定のモデルがありません";

/// The reason given when the folder of the models cannot be found.
pub fn folder_failed(cause: impl std::fmt::Display) -> String {
    format!("error[A06117]: モデルのフォルダの場所を得られません：{cause}")
}

/// The reason given when the assistant is disabled.
pub const DISABLED: &str =
    "error[A06035]: アシスタントが無効です。設定またはアシスタントタブで「アシスタントを有効にする」を押してください";

/// Finds a model in `list` by `id` (including the default model, docs/adr/0298).
pub fn find<'a>(list: &'a [Model], id: &str) -> Result<&'a Model, String> {
    list.iter().find(|m| m.id == id).ok_or_else(|| unknown(id))
}

/// The ids of the models whose shards are all present as regular files in `dir` (ADR 0312 I2).
pub fn downloaded(dir: &Path, list: &[Model]) -> Vec<String> {
    list.iter()
        .filter(|m| {
            m.shards()
                .iter()
                .all(|s| validate_filename(&s.file).is_ok() && dir.join(&s.file).is_file())
        })
        .map(|m| m.id.clone())
        .collect()
}

/// Checks a file against a SHA-256; a file that does not match is removed (I7).
pub fn verify(path: &Path, sha256: &str) -> Result<(), String> {
    let got = crate::sha256::file_hex(path).map_err(|e| format!("{}: {e}", path.display()));
    match got {
        Ok(h) if h == sha256 => Ok(()),
        other => {
            let _ = std::fs::remove_file(path);
            Err(match other {
                Ok(h) => format!(
                    "error[A06036]: {} の SHA-256 が一覧の値と合わないので消しました（{h}、一覧は {sha256}）",
                    path.display()
                ),
                Err(e) => e,
            })
        }
    }
}

/// The destination path of a model inside `dir`: always its first shard (ADR 0312 I5).
pub fn dest_of(dir: &Path, m: &Model) -> Result<PathBuf, String> {
    let first = m.shards().into_iter().next().ok_or_else(|| {
        format!(
            "error[A06113]: モデルのファイルが定義されていません：{}",
            m.id
        )
    })?;
    validate_filename(&first.file)?;
    Ok(dir.join(first.file))
}

/// The temporary `.part` path for a specific shard file.
fn part_of_file(dir: &Path, file: &str) -> Result<PathBuf, String> {
    validate_filename(file)?;
    Ok(dir.join(format!("{file}.part")))
}

/// The verified `.staged` path for a specific shard file.
fn staged_of_file(dir: &Path, file: &str) -> Result<PathBuf, String> {
    validate_filename(file)?;
    Ok(dir.join(format!("{file}.staged")))
}

/// The file a download goes to before it is checked, next to the model's (I3).
#[cfg(test)]
fn part_of(dir: &Path, m: &Model) -> Result<PathBuf, String> {
    part_of_file(dir, &m.file)
}

fn cleanup_temp(parts: &[PathBuf], stageds: &[PathBuf]) {
    for p in parts.iter().chain(stageds.iter()) {
        let _ = std::fs::remove_file(p);
    }
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum DownloadState {
    Downloading,
    Verifying,
    Completed,
    Cancelled,
    Failed,
}

#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub id: String,
    pub state: DownloadState,
    pub received_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub shard_index: Option<usize>,
    pub shard_count: Option<usize>,
    pub error: Option<String>,
}

/// Computes clamped, monotonically non-decreasing progress with shard metadata (ADR 0312 I3).
#[allow(clippy::too_many_arguments)]
pub fn compute_progress_with_shard(
    id: &str,
    state: DownloadState,
    raw_received_bytes: u64,
    total_bytes: u64,
    prev_percent: f64,
    shard_index: Option<usize>,
    shard_count: Option<usize>,
    error: Option<String>,
) -> ModelDownloadProgress {
    let received_bytes = raw_received_bytes.min(total_bytes);
    let raw_percent = if total_bytes == 0 {
        0.0
    } else {
        (received_bytes as f64 / total_bytes as f64) * 100.0
    };
    let clamped = raw_percent.clamp(0.0, 100.0);
    let is_final_shard = match (shard_index, shard_count) {
        (Some(idx), Some(cnt)) => idx >= cnt,
        _ => true,
    };
    let percent = match state {
        DownloadState::Downloading => clamped.max(prev_percent).clamp(0.0, 100.0),
        DownloadState::Verifying => {
            if is_final_shard {
                100.0
            } else {
                clamped.max(prev_percent).clamp(0.0, 100.0)
            }
        }
        DownloadState::Completed => 100.0,
        DownloadState::Cancelled | DownloadState::Failed => {
            clamped.max(prev_percent).clamp(0.0, 100.0)
        }
    };
    ModelDownloadProgress {
        id: id.to_string(),
        state,
        received_bytes,
        total_bytes,
        percent,
        shard_index,
        shard_count,
        error,
    }
}

/// Computes clamped, monotonically non-decreasing progress (I6).
#[cfg(test)]
pub fn compute_progress(
    id: &str,
    state: DownloadState,
    raw_received_bytes: u64,
    total_bytes: u64,
    prev_percent: f64,
    error: Option<String>,
) -> ModelDownloadProgress {
    compute_progress_with_shard(
        id,
        state,
        raw_received_bytes,
        total_bytes,
        prev_percent,
        None,
        None,
        error,
    )
}

#[derive(Clone, Debug)]
pub enum StartDownload {
    Started(Arc<AtomicBool>),
    AlreadyInProgress,
}

/// Single-flight download tracker with cancellation support (I5).
#[derive(Default)]
pub struct DownloadTracker(Mutex<Option<(String, Arc<AtomicBool>)>>);

impl DownloadTracker {
    pub fn try_start(&self, id: &str) -> Result<StartDownload, String> {
        let mut guard = self.0.lock().map_err(crate::messages::locked)?;
        if let Some((current, _)) = guard.as_ref() {
            if current == id {
                return Ok(StartDownload::AlreadyInProgress);
            }
            return Err(busy(current));
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *guard = Some((id.to_string(), cancel.clone()));
        Ok(StartDownload::Started(cancel))
    }

    pub fn cancel(&self) -> bool {
        let Ok(guard) = self.0.lock() else {
            return false;
        };
        if let Some((_, cancel)) = guard.as_ref() {
            cancel.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    pub fn finish(&self, id: &str) {
        if let Ok(mut guard) = self.0.lock() {
            if matches!(guard.as_ref(), Some((current, _)) if current == id) {
                *guard = None;
            }
        }
    }

    pub fn active_id(&self) -> Option<String> {
        self.0
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|(id, _)| id.clone()))
    }
}

/// Downloads all shards of a model sequentially with `curl` into `dir`,
/// checking disk space upfront, aggregating progress every ~100ms, supporting
/// cancellation, verifying every shard's SHA-256 into `<shard>.staged`, and
/// atomically renaming in reverse order so shard 1 lands last (ADR 0312 I3, I4, I5, I8).
/// Returns `Ok(None)` when cancelled, `Ok(Some(first_shard_dest))` when completed.
pub fn download_with_progress(
    curl: &Path,
    urls: &[String],
    dir: &Path,
    m: &Model,
    free_disk_bytes: Option<u64>,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(ModelDownloadProgress),
) -> Result<Option<PathBuf>, String> {
    validate_model(m)?;
    let shards = m.shards();
    if urls.len() != shards.len() {
        return Err(format!(
            "error[A06115]: モデルのダウンロード URL 数（{}）がシャード数（{}）と一致しません：{}",
            urls.len(),
            shards.len(),
            m.id
        ));
    }
    for u in urls {
        let allowed_scheme = u.starts_with("https://") || (cfg!(test) && u.starts_with("file://"));
        if !allowed_scheme {
            return Err(format!(
                "error[A06032]: モデルのダウンロード元は HTTPS のみです：{u}"
            ));
        }
    }
    if let Some(free) = free_disk_bytes {
        check_disk_space(free, m.size)?;
    }

    let mut dests = Vec::with_capacity(shards.len());
    let mut parts = Vec::with_capacity(shards.len());
    let mut stageds = Vec::with_capacity(shards.len());
    for shard in &shards {
        validate_filename(&shard.file)?;
        dests.push(dir.join(&shard.file));
        parts.push(part_of_file(dir, &shard.file)?);
        stageds.push(staged_of_file(dir, &shard.file)?);
    }

    // a model serves the assistant alone
    crate::platform::assistant_supported().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    cleanup_temp(&parts, &stageds);

    let shard_count = shards.len();
    let mut completed_bytes = 0_u64;
    let mut last_percent = 0.0_f64;
    let mut last_bytes = 0_u64;

    for (idx, (shard, u)) in shards.iter().zip(urls.iter()).enumerate() {
        let shard_index = idx + 1;
        let part = &parts[idx];
        let staged = &stageds[idx];

        let mut child = match std::process::Command::new(curl)
            .args(["-fsSL", "--retry", "3", "-o"])
            .arg(part)
            .arg(u)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped())
            .spawn()
        {
            Ok(c) => c,
            Err(e) => {
                cleanup_temp(&parts, &stageds);
                let err = format!("{}: {e}", curl.display());
                on_progress(compute_progress_with_shard(
                    &m.id,
                    DownloadState::Failed,
                    last_bytes,
                    m.size,
                    last_percent,
                    Some(shard_index),
                    Some(shard_count),
                    Some(err.clone()),
                ));
                return Err(err);
            }
        };

        let mut last_emit = Instant::now();
        let initial = compute_progress_with_shard(
            &m.id,
            DownloadState::Downloading,
            completed_bytes,
            m.size,
            last_percent,
            Some(shard_index),
            Some(shard_count),
            None,
        );
        last_bytes = initial.received_bytes;
        last_percent = initial.percent;
        on_progress(initial);

        loop {
            if cancel.load(Ordering::SeqCst) {
                let _ = child.kill();
                let _ = child.wait();
                cleanup_temp(&parts, &stageds);
                on_progress(compute_progress_with_shard(
                    &m.id,
                    DownloadState::Cancelled,
                    last_bytes,
                    m.size,
                    last_percent,
                    Some(shard_index),
                    Some(shard_count),
                    None,
                ));
                return Ok(None);
            }
            match child.try_wait() {
                Ok(Some(status)) => {
                    if !status.success() {
                        let mut stderr_buf = String::new();
                        if let Some(mut stderr) = child.stderr.take() {
                            let _ = stderr.read_to_string(&mut stderr_buf);
                        }
                        cleanup_temp(&parts, &stageds);
                        let err = format!(
                            "error[A06037]: {} をダウンロードできませんでした（{}）",
                            m.name,
                            stderr_buf.trim()
                        );
                        on_progress(compute_progress_with_shard(
                            &m.id,
                            DownloadState::Failed,
                            last_bytes,
                            m.size,
                            last_percent,
                            Some(shard_index),
                            Some(shard_count),
                            Some(err.clone()),
                        ));
                        return Err(err);
                    }
                    break;
                }
                Ok(None) => {
                    if last_emit.elapsed() >= Duration::from_millis(100) {
                        let cur_bytes = std::fs::metadata(part)
                            .map(|meta| meta.len())
                            .unwrap_or(0)
                            .min(shard.size);
                        let agg_bytes = completed_bytes.saturating_add(cur_bytes);
                        let prog = compute_progress_with_shard(
                            &m.id,
                            DownloadState::Downloading,
                            agg_bytes,
                            m.size,
                            last_percent,
                            Some(shard_index),
                            Some(shard_count),
                            None,
                        );
                        last_percent = prog.percent;
                        last_bytes = prog.received_bytes;
                        on_progress(prog);
                        last_emit = Instant::now();
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    cleanup_temp(&parts, &stageds);
                    let err = format!(
                        "error[A06037]: {} をダウンロードできませんでした（{e}）",
                        m.name
                    );
                    on_progress(compute_progress_with_shard(
                        &m.id,
                        DownloadState::Failed,
                        last_bytes,
                        m.size,
                        last_percent,
                        Some(shard_index),
                        Some(shard_count),
                        Some(err.clone()),
                    ));
                    return Err(err);
                }
            }
        }

        if cancel.load(Ordering::SeqCst) {
            cleanup_temp(&parts, &stageds);
            on_progress(compute_progress_with_shard(
                &m.id,
                DownloadState::Cancelled,
                last_bytes,
                m.size,
                last_percent,
                Some(shard_index),
                Some(shard_count),
                None,
            ));
            return Ok(None);
        }

        let after_shard_bytes = completed_bytes.saturating_add(shard.size);
        on_progress(compute_progress_with_shard(
            &m.id,
            DownloadState::Verifying,
            after_shard_bytes,
            m.size,
            last_percent,
            Some(shard_index),
            Some(shard_count),
            None,
        ));

        if let Err(e) = verify(part, &shard.sha256) {
            cleanup_temp(&parts, &stageds);
            on_progress(compute_progress_with_shard(
                &m.id,
                DownloadState::Failed,
                last_bytes,
                m.size,
                last_percent,
                Some(shard_index),
                Some(shard_count),
                Some(e.clone()),
            ));
            return Err(e);
        }

        if let Err(e) = std::fs::rename(part, staged) {
            cleanup_temp(&parts, &stageds);
            let err = e.to_string();
            on_progress(compute_progress_with_shard(
                &m.id,
                DownloadState::Failed,
                last_bytes,
                m.size,
                last_percent,
                Some(shard_index),
                Some(shard_count),
                Some(err.clone()),
            ));
            return Err(err);
        }

        completed_bytes = after_shard_bytes;
        let done_shard = compute_progress_with_shard(
            &m.id,
            DownloadState::Downloading,
            completed_bytes,
            m.size,
            last_percent,
            Some(shard_index),
            Some(shard_count),
            None,
        );
        last_bytes = done_shard.received_bytes;
        last_percent = done_shard.percent;
    }

    if cancel.load(Ordering::SeqCst) {
        cleanup_temp(&parts, &stageds);
        on_progress(compute_progress_with_shard(
            &m.id,
            DownloadState::Cancelled,
            last_bytes,
            m.size,
            last_percent,
            Some(shard_count),
            Some(shard_count),
            None,
        ));
        return Ok(None);
    }

    // Rename from last shard to first shard so shard 1 lands last (ADR 0312 I4, I5).
    for i in (0..shards.len()).rev() {
        if let Err(e) = std::fs::rename(&stageds[i], &dests[i]) {
            cleanup_temp(&parts, &stageds);
            let err = e.to_string();
            on_progress(compute_progress_with_shard(
                &m.id,
                DownloadState::Failed,
                last_bytes,
                m.size,
                last_percent,
                Some(i + 1),
                Some(shard_count),
                Some(err.clone()),
            ));
            return Err(err);
        }
    }

    on_progress(compute_progress_with_shard(
        &m.id,
        DownloadState::Completed,
        m.size,
        m.size,
        100.0,
        Some(shard_count),
        Some(shard_count),
        None,
    ));
    Ok(Some(dests[0].clone()))
}

/// Downloads a model with `curl` from `url` into `dir`, checked against its
/// SHA-256; nothing is left in `dir` when the download or the check fails (I7).
#[cfg(test)]
pub fn download(curl: &Path, url: &str, dir: &Path, m: &Model) -> Result<PathBuf, String> {
    let cancel = AtomicBool::new(false);
    download_with_progress(curl, &[url.to_string()], dir, m, None, &cancel, |_| {})?.ok_or_else(
        || {
            format!(
                "error[A06037]: {} をダウンロードできませんでした（{}）",
                m.name, "cancelled"
            )
        },
    )
}

/// Deletes all shard files of a downloaded model (ADR 0312 I6).
/// Missing shards are skipped; returns `Err` when none existed or another IO error occurs.
pub fn delete(dir: &Path, list: &[Model], id: &str) -> Result<(), String> {
    let m = find(list, id)?;
    let shards = m.shards();
    let mut removed = 0usize;
    for shard in &shards {
        validate_filename(&shard.file)?;
        match std::fs::remove_file(dir.join(&shard.file)) {
            Ok(()) => removed += 1,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("{}: {e}", m.name)),
        }
    }
    if removed == 0 {
        return Err(format!(
            "error[A06116]: {}: ファイルが見つかりませんでした",
            m.name
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    fn model(id: &str, default: bool) -> Model {
        Model {
            id: id.into(),
            name: id.to_uppercase(),
            repo: format!("test/{id}-GGUF"),
            revision: "0123456789abcdef0123456789abcdef01234567".into(),
            file: format!("{id}.gguf"),
            size: 4,
            sha256: crate::sha256::hex(id.as_bytes()),
            files: None,
            license: "Apache-2.0".into(),
            default,
            recommended: false,
            min_ram_bytes: None,
            min_free_disk_bytes: None,
        }
    }

    fn sharded_model(id: &str, bodies: &[&str]) -> Model {
        let count = bodies.len();
        let files: Vec<ModelFile> = bodies
            .iter()
            .enumerate()
            .map(|(i, b)| ModelFile {
                file: format!("{id}-{:05}-of-{:05}.gguf", i + 1, count),
                size: b.len() as u64,
                sha256: crate::sha256::hex(b.as_bytes()),
            })
            .collect();
        let total: u64 = files.iter().map(|s| s.size).sum();
        Model {
            id: id.into(),
            name: id.to_uppercase(),
            repo: format!("test/{id}-GGUF"),
            revision: "0123456789abcdef0123456789abcdef01234567".into(),
            file: files[0].file.clone(),
            size: total,
            sha256: files[0].sha256.clone(),
            files: Some(files),
            license: "Apache-2.0".into(),
            default: false,
            recommended: true,
            min_ram_bytes: None,
            min_free_disk_bytes: None,
        }
    }

    fn fake_list() -> Vec<Model> {
        vec![
            model("small", false),
            model("mid", false),
            model("big", true),
        ]
    }

    // ADR 0081, ADR 0312
    #[test]
    fn the_list_has_the_four_candidates_with_qwen3_5_4b_as_the_default() {
        let l = list();
        assert_eq!(
            l.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            [
                "qwen3-0.6b",
                "qwen3.5-0.8b",
                "qwen3.5-2b",
                "qwen3.5-4b",
                "qwen4-35b-a3b-q4_k_m",
                "qwen4-35b-a3b-q2_k",
            ]
        );
        assert_eq!(l.iter().filter(|m| m.default).count(), 1);
        let d = default_of(&l).unwrap();
        assert_eq!(d.id, "qwen3.5-4b");
        assert_eq!(d.file, "Qwen3.5-4B-Q4_K_M.gguf");
        assert!(d.files.is_none());
        for m in &l {
            validate_model(m).expect("valid model definition");
            assert!(
                (m.repo.starts_with("unsloth/") || m.repo.starts_with("ggml-org/"))
                    && m.repo.ends_with("-GGUF")
            );
            assert_eq!(m.revision.len(), 40);
            assert!(m.revision.chars().all(|c| c.is_ascii_hexdigit()));
            assert_eq!(m.sha256.len(), 64);
            assert!(m.size > 0);
            assert_eq!(m.license, "Apache-2.0");
            for s in m.shards() {
                assert_eq!(s.sha256.len(), 64);
                assert!(s.size > 0);
            }
        }
    }

    // ADR 0081, ADR 0312
    #[test]
    fn the_bundled_default_is_the_model_row_of_tools_versions() {
        // tools.versions: model <file> <repo> <revision> <sha256>
        let rows: Vec<Vec<String>> = include_str!("../../tools.versions")
            .lines()
            .filter(|l| l.starts_with("model "))
            .map(|l| l.split_whitespace().map(String::from).collect())
            .collect();
        let l = list();
        let d = default_of(&l).unwrap();
        assert!(rows.contains(
            &["model", &d.file, &d.repo, &d.revision, &d.sha256]
                .map(String::from)
                .to_vec()
        ));
    }

    #[test]
    fn adr0312_i9_tools_versions_matches_default_and_recommended_shards() {
        let rows: std::collections::BTreeSet<(String, String, String, String)> =
            include_str!("../../tools.versions")
                .lines()
                .filter(|l| l.starts_with("model "))
                .map(|l| {
                    let cols: Vec<&str> = l.split_whitespace().collect();
                    assert_eq!(cols.len(), 5, "model row must have 5 columns: {l}");
                    (
                        cols[1].to_string(),
                        cols[2].to_string(),
                        cols[3].to_string(),
                        cols[4].to_string(),
                    )
                })
                .collect();
        let l = list();
        let mut expected = std::collections::BTreeSet::new();
        for m in l.iter().filter(|m| m.default || m.recommended) {
            for s in m.shards() {
                expected.insert((s.file, m.repo.clone(), m.revision.clone(), s.sha256));
            }
        }
        assert_eq!(rows.len(), 7);
        assert_eq!(rows, expected);
    }

    // ADR 0081
    #[test]
    fn a_model_comes_from_its_file_at_the_pinned_revision() {
        let m = model("small", false);
        assert_eq!(
            url("https://huggingface.co", &m),
            "https://huggingface.co/test/small-GGUF/resolve/0123456789abcdef0123456789abcdef01234567/small.gguf"
        );
    }

    #[test]
    fn adr0081_i10_with_no_downloaded_model_the_default_is_used() {
        let l = fake_list();
        assert_eq!(choose(&l, None, &[]).unwrap().id, "big");
        assert_eq!(choose(&l, Some("small"), &[]).unwrap().id, "big");
    }

    #[test]
    fn adr0081_i10_a_chosen_model_that_is_downloaded_is_used() {
        let l = fake_list();
        let down = vec!["small".to_string(), "mid".to_string()];
        assert_eq!(choose(&l, Some("mid"), &down).unwrap().id, "mid");
        assert_eq!(choose(&l, Some("big"), &down).unwrap().id, "big");
        assert_eq!(choose(&l, None, &down).unwrap().id, "big");
    }

    #[test]
    fn adr0081_i10_a_chosen_model_that_was_deleted_gives_the_default() {
        let l = fake_list();
        let d = testdir::fresh("models-deleted");
        std::fs::write(d.join("small.gguf"), "small").unwrap();
        assert_eq!(downloaded(&d, &l), ["small"]);
        assert_eq!(
            choose(&l, Some("small"), &downloaded(&d, &l)).unwrap().id,
            "small"
        );
        delete(&d, &l, "small").unwrap();
        assert!(downloaded(&d, &l).is_empty());
        assert_eq!(
            choose(&l, Some("small"), &downloaded(&d, &l)).unwrap().id,
            "big"
        );
    }

    #[test]
    fn adr0081_i10_a_chosen_id_outside_the_list_gives_the_default() {
        let l = fake_list();
        let down = vec!["other".to_string()];
        assert_eq!(choose(&l, Some("other"), &down).unwrap().id, "big");
        assert_eq!(choose(&l, Some(""), &down).unwrap().id, "big");
    }

    #[test]
    fn adr0298_i1_default_model_can_be_found_and_deleted() {
        let l = fake_list();
        let d = testdir::fresh("models-default");
        std::fs::write(d.join("big.gguf"), "big").unwrap();
        assert_eq!(find(&l, "big").unwrap().id, "big");
        assert!(find(&l, "nothing").is_err());
        delete(&d, &l, "big").unwrap();
        assert!(!d.join("big.gguf").exists());
    }

    #[test]
    fn adr0081_i10_only_files_of_the_list_count_as_downloaded() {
        let l = fake_list();
        let d = testdir::fresh("models-files");
        std::fs::write(d.join("mid.gguf"), "mid").unwrap();
        std::fs::write(d.join("small.gguf.part"), "sm").unwrap();
        std::fs::write(d.join("own.gguf"), "own").unwrap();
        assert_eq!(downloaded(&d, &l), ["mid"]);
        assert!(downloaded(&d.join("none"), &l).is_empty());
    }

    #[test]
    fn adr0081_i7_a_file_that_matches_its_sha256_stays() {
        let d = testdir::fresh("models-verify");
        let p = d.join("m.gguf");
        std::fs::write(&p, "small").unwrap();
        assert_eq!(verify(&p, &crate::sha256::hex(b"small")), Ok(()));
        assert!(p.exists());
    }

    #[test]
    fn adr0081_i7_a_file_that_does_not_match_its_sha256_is_removed_with_the_reason() {
        let d = testdir::fresh("models-verify-bad");
        let p = d.join("m.gguf");
        std::fs::write(&p, "changed").unwrap();
        let e = verify(&p, &crate::sha256::hex(b"small")).unwrap_err();
        assert!(e.contains("SHA-256"), "{e}");
        assert!(!p.exists());
    }

    /// A served copy of `body` as `file` under `base`, as Hugging Face lays it out.
    #[cfg(unix)]
    fn serve(base: &Path, m: &Model, body: &str) -> String {
        let at = base
            .join(&m.repo)
            .join("resolve")
            .join(&m.revision)
            .join(&m.file);
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        std::fs::write(&at, body).unwrap();
        url(&format!("file://{}", base.display()), m)
    }

    #[cfg(unix)]
    const CURL: &str = "/usr/bin/curl";

    // windows-pending: ADR 0336 the models of the assistant are refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i7_a_downloaded_model_that_matches_is_kept_in_models() {
        let d = testdir::fresh("models-download");
        let m = model("small", false);
        let u = serve(&d.join("hf"), &m, "small");
        let models = d.join("models");
        let p = download(Path::new(CURL), &u, &models, &m).unwrap();
        assert_eq!(p, models.join("small.gguf"));
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "small");
        assert_eq!(
            std::fs::read_dir(&models).unwrap().count(),
            1,
            "nothing but the model is left"
        );
    }

    // windows-pending: ADR 0336 the models of the assistant are refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i7_a_downloaded_model_that_does_not_match_leaves_nothing_in_models() {
        let d = testdir::fresh("models-download-bad");
        let m = model("small", false);
        let u = serve(&d.join("hf"), &m, "tampered");
        let models = d.join("models");
        let e = download(Path::new(CURL), &u, &models, &m).unwrap_err();
        assert!(e.contains("SHA-256"), "{e}");
        assert_eq!(std::fs::read_dir(&models).unwrap().count(), 0);
    }

    // windows-pending: ADR 0336 the models of the assistant are refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i7_a_download_that_fails_leaves_nothing_in_models() {
        let d = testdir::fresh("models-download-missing");
        let m = model("small", false);
        let u = url(&format!("file://{}", d.join("hf").display()), &m);
        let models = d.join("models");
        let e = download(Path::new(CURL), &u, &models, &m).unwrap_err();
        assert!(e.contains("ダウンロード"), "{e}");
        assert_eq!(std::fs::read_dir(&models).unwrap().count(), 0);
    }

    // windows-pending: ADR 0336 the models of the assistant are refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i7_a_download_that_fails_keeps_the_model_already_there() {
        let d = testdir::fresh("models-download-keep");
        let m = model("small", false);
        let models = d.join("models");
        std::fs::create_dir_all(&models).unwrap();
        std::fs::write(models.join("small.gguf"), "small").unwrap();
        let u = serve(&d.join("hf"), &m, "tampered");
        assert!(download(Path::new(CURL), &u, &models, &m).is_err());
        assert_eq!(
            std::fs::read_to_string(models.join("small.gguf")).unwrap(),
            "small"
        );
    }

    #[cfg(windows)]
    #[test]
    fn adr0336_i2_a_model_is_refused_before_a_file_is_written() {
        let d = testdir::fresh("models-refused");
        let m = model("small", false);
        let u = url("https://huggingface.co", &m);
        let e = download(Path::new("curl.exe"), &u, &d.join("models"), &m).unwrap_err();
        assert!(e.contains("まだアシスタントを使えません"), "{e}");
        assert!(!d.join("models").exists());
    }

    #[test]
    fn adr0298_i3_download_url_and_filename_reject_traversal() {
        let mut m = model("small", false);
        assert!(https_url("https://huggingface.co", &m).is_ok());
        assert!(https_url("http://huggingface.co", &m).is_err());
        assert!(https_url("file:///tmp", &m).is_err());

        let d = testdir::fresh("models-traversal");
        for bad in [
            "",
            ".",
            "..",
            "../evil.gguf",
            "sub/evil.gguf",
            "sub\\evil.gguf",
        ] {
            m.file = bad.into();
            assert!(validate_filename(&m.file).is_err(), "should reject {bad:?}");
            assert!(dest_of(&d, &m).is_err(), "dest_of should reject {bad:?}");
            assert!(part_of(&d, &m).is_err(), "part_of should reject {bad:?}");
            assert!(
                https_url("https://huggingface.co", &m).is_err(),
                "https_url should reject {bad:?}"
            );
        }
    }

    // windows-pending: ADR 0336 the models of the assistant are refused
    #[cfg(unix)]
    #[test]
    fn adr0298_i4_cancel_and_hash_mismatch_remove_part_file_and_keep_existing() {
        let d = testdir::fresh("models-cancel");
        let models = d.join("models");
        std::fs::create_dir_all(&models).unwrap();
        std::fs::write(models.join("small.gguf"), "existing-small").unwrap();

        let fake_curl = crate::platform::testkit::fake_tool(
            &d,
            "fake-curl.sh",
            "out=\"\"\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = \"-o\" ]; then out=\"$2\"; shift 2; continue; fi\n  shift\ndone\nprintf 'partial' > \"$out\"\nsleep 2\n",
        );

        let m = model("small", false);
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_bg = cancel.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(120));
            cancel_bg.store(true, Ordering::SeqCst);
        });

        let mut states = Vec::new();
        let res = download_with_progress(
            &fake_curl,
            &[url(&format!("file://{}", d.join("hf").display()), &m)],
            &models,
            &m,
            None,
            &cancel,
            |p| states.push(p.state),
        );
        assert_eq!(res, Ok(None));
        assert_eq!(states.last(), Some(&DownloadState::Cancelled));
        assert!(!models.join("small.gguf.part").exists());
        assert_eq!(
            std::fs::read_to_string(models.join("small.gguf")).unwrap(),
            "existing-small"
        );

        // Hash mismatch removes .part and keeps existing model
        let bad_url = serve(&d.join("hf"), &m, "tampered");
        let mut mismatch_states = Vec::new();
        let err = download_with_progress(
            Path::new(CURL),
            &[bad_url],
            &models,
            &m,
            None,
            &AtomicBool::new(false),
            |p| mismatch_states.push(p.state),
        )
        .unwrap_err();
        assert!(err.contains("SHA-256"), "{err}");
        assert_eq!(mismatch_states.last(), Some(&DownloadState::Failed));
        assert!(!models.join("small.gguf.part").exists());
        assert_eq!(
            std::fs::read_to_string(models.join("small.gguf")).unwrap(),
            "existing-small"
        );
    }

    #[test]
    fn adr0298_i5_single_flight_rejects_concurrent_other_model_and_deduplicates_same() {
        let tracker = DownloadTracker::default();
        assert!(matches!(
            tracker.try_start("qwen3.5-4b"),
            Ok(StartDownload::Started(_))
        ));
        assert!(matches!(
            tracker.try_start("qwen3.5-4b"),
            Ok(StartDownload::AlreadyInProgress)
        ));
        let err = tracker.try_start("qwen3.5-2b").unwrap_err();
        assert!(err.contains("qwen3.5-4b"), "{err}");
        assert!(tracker.cancel());
        tracker.finish("qwen3.5-4b");
        assert!(!tracker.cancel());
        assert!(matches!(
            tracker.try_start("qwen3.5-2b"),
            Ok(StartDownload::Started(_))
        ));
    }

    #[test]
    fn adr0298_i6_progress_clamps_bytes_and_is_monotonic() {
        let p0 = compute_progress("m", DownloadState::Downloading, 0, 100, 0.0, None);
        assert_eq!(p0.received_bytes, 0);
        assert_eq!(p0.percent, 0.0);

        let p1 = compute_progress("m", DownloadState::Downloading, 60, 100, p0.percent, None);
        assert_eq!(p1.received_bytes, 60);
        assert!((p1.percent - 60.0).abs() < 1e-6);

        // Smaller byte count must not decrease percent during Downloading
        let p2 = compute_progress("m", DownloadState::Downloading, 40, 100, p1.percent, None);
        assert_eq!(p2.received_bytes, 40);
        assert!((p2.percent - 60.0).abs() < 1e-6);

        // Exact totalBytes
        let p3 = compute_progress("m", DownloadState::Downloading, 100, 100, p2.percent, None);
        assert_eq!(p3.received_bytes, 100);
        assert_eq!(p3.percent, 100.0);

        // Exceeding totalBytes clamps to totalBytes and 100%
        let p4 = compute_progress("m", DownloadState::Downloading, 101, 100, p3.percent, None);
        assert_eq!(p4.received_bytes, 100);
        assert_eq!(p4.percent, 100.0);
    }

    fn serve_shards(base: &Path, m: &Model, bodies: &[&str]) -> Vec<String> {
        m.shards()
            .iter()
            .zip(bodies.iter())
            .map(|(s, body)| {
                let at = base
                    .join(&m.repo)
                    .join("resolve")
                    .join(&m.revision)
                    .join(&s.file);
                std::fs::create_dir_all(at.parent().unwrap()).unwrap();
                std::fs::write(&at, body).unwrap();
                shard_url(&format!("file://{}", base.display()), m, &s.file)
            })
            .collect()
    }

    #[test]
    fn adr0312_i1_validate_model_accepts_single_and_multishard_and_rejects_bad_entries() {
        let single = model("single", false);
        assert!(validate_model(&single).is_ok());
        let resolved = single.shards();
        assert_eq!(resolved.len(), 1);
        assert_eq!(resolved[0].file, single.file);
        assert_eq!(resolved[0].size, single.size);
        assert_eq!(resolved[0].sha256, single.sha256);

        let multi = sharded_model("qwen4", &["aaa", "bbbb", "cc"]);
        assert!(validate_model(&multi).is_ok());
        assert_eq!(multi.shards().len(), 3);

        // Empty files array (direct and via JSON)
        let mut empty = multi.clone();
        empty.files = Some(vec![]);
        assert!(validate_model(&empty).is_err());
        let empty_json = r#"{"id":"x","name":"X","repo":"test/x-GGUF","revision":"0123456789abcdef0123456789abcdef01234567","file":"x.gguf","size":1,"sha256":"0000000000000000000000000000000000000000000000000000000000000000","files":[],"license":"Apache-2.0","default":false}"#;
        let parsed: Model = serde_json::from_str(empty_json).unwrap();
        assert!(validate_model(&parsed).is_err());

        // Traversal / slash filenames
        for bad in ["sub/a.gguf", "../a.gguf", "", ".", "..", "sub\\a.gguf"] {
            let mut bad_m = multi.clone();
            bad_m.files.as_mut().unwrap()[1].file = bad.into();
            assert!(validate_model(&bad_m).is_err(), "should reject {bad:?}");
            assert!(https_urls("https://huggingface.co", &bad_m).is_err());
        }

        // Duplicate filename
        let mut dup = multi.clone();
        let first_name = dup.files.as_ref().unwrap()[0].file.clone();
        dup.files.as_mut().unwrap()[1].file = first_name;
        assert!(validate_model(&dup).is_err());

        // Total size mismatch by 1 byte
        let mut bad_size = multi.clone();
        bad_size.size += 1;
        assert!(validate_model(&bad_size).is_err());

        // First shard mismatch (file or sha256)
        let mut bad_head = multi.clone();
        bad_head.file = "other.gguf".into();
        assert!(validate_model(&bad_head).is_err());
        let mut bad_sha = multi.clone();
        bad_sha.sha256 = "0".repeat(64);
        assert!(validate_model(&bad_sha).is_err());
    }

    #[test]
    fn adr0312_i2_downloaded_requires_all_shards() {
        let d = testdir::fresh("models-i2-shards");
        let m = sharded_model("qwen4", &["one", "two", "three"]);
        let l = vec![m.clone()];
        let shards = m.shards();

        // 0/3
        assert!(downloaded(&d, &l).is_empty());

        // 2/3
        std::fs::write(d.join(&shards[0].file), "one").unwrap();
        std::fs::write(d.join(&shards[1].file), "two").unwrap();
        assert!(downloaded(&d, &l).is_empty());

        // 3/3
        std::fs::write(d.join(&shards[2].file), "three").unwrap();
        assert_eq!(downloaded(&d, &l), ["qwen4"]);
    }

    // windows-pending: ADR 0336 the models of the assistant are refused
    #[cfg(unix)]
    #[test]
    fn adr0312_i3_multishard_progress_aggregates_and_is_monotonic() {
        let p = compute_progress_with_shard(
            "qwen4",
            DownloadState::Downloading,
            150,
            300,
            0.0,
            Some(2),
            Some(3),
            None,
        );
        assert_eq!(p.received_bytes, 150);
        assert_eq!(p.total_bytes, 300);
        assert!((p.percent - 50.0).abs() < 1e-6);
        assert_eq!(p.shard_index, Some(2));
        assert_eq!(p.shard_count, Some(3));

        // Monotonicity when bytes appear to drop during shard 2
        let p_drop = compute_progress_with_shard(
            "qwen4",
            DownloadState::Downloading,
            120,
            300,
            p.percent,
            Some(2),
            Some(3),
            None,
        );
        assert!((p_drop.percent - 50.0).abs() < 1e-6);

        // Non-final shard verifying must not jump to 100%
        let p_verify1 = compute_progress_with_shard(
            "qwen4",
            DownloadState::Verifying,
            100,
            300,
            33.3,
            Some(1),
            Some(3),
            None,
        );
        assert!(p_verify1.percent < 100.0);

        // Fake curl multi-shard run verifying progress invariants
        let d = testdir::fresh("models-i3-progress");
        let b1 = "a".repeat(100);
        let b2 = "b".repeat(150);
        let b3 = "c".repeat(50);
        let m = sharded_model("qwen4", &[&b1, &b2, &b3]);
        let urls = serve_shards(&d.join("hf"), &m, &[&b1, &b2, &b3]);
        let models = d.join("models");

        let fake_curl = crate::platform::testkit::fake_tool(
            &d,
            "fake-curl-i3.sh",
            "out=\"\"\nurl=\"\"\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = \"-o\" ]; then out=\"$2\"; shift 2; continue; fi\n  url=\"$1\"\n  shift\ndone\nsrc=\"${url#file://}\"\ncp \"$src\" \"$out\"\nsleep 0.12\n",
        );

        let mut events = Vec::new();
        let dest = download_with_progress(
            &fake_curl,
            &urls,
            &models,
            &m,
            Some(1_000_000),
            &AtomicBool::new(false),
            |ev| events.push(ev),
        )
        .unwrap()
        .unwrap();
        assert_eq!(dest, models.join(&m.file));

        let mut prev_pct = 0.0_f64;
        for ev in events
            .iter()
            .filter(|e| e.state == DownloadState::Downloading)
        {
            assert!(ev.received_bytes <= ev.total_bytes);
            assert!(ev.percent >= 0.0 && ev.percent <= 100.0);
            assert!(ev.percent + 1e-9 >= prev_pct);
            prev_pct = ev.percent;
            let idx = ev.shard_index.unwrap();
            let cnt = ev.shard_count.unwrap();
            assert_eq!(cnt, 3);
            assert!((1..=cnt).contains(&idx));
        }
        assert_eq!(
            events.last().map(|e| &e.state),
            Some(&DownloadState::Completed)
        );
        assert_eq!(downloaded(&models, std::slice::from_ref(&m)), ["qwen4"]);
    }

    // windows-pending: ADR 0336 the models of the assistant are refused
    #[cfg(unix)]
    #[test]
    fn adr0312_i4_failure_mismatch_and_cancel_clean_all_temp_files() {
        let d = testdir::fresh("models-i4-cleanup");
        let models = d.join("models");
        std::fs::create_dir_all(&models).unwrap();
        let m = sharded_model("qwen4", &["shard1", "shard2", "shard3"]);
        let shards = m.shards();

        // 1. Shard 2 SHA-256 mismatch cleans shard 1 .staged and shard 2 .part
        let bad_urls = serve_shards(&d.join("hf-bad"), &m, &["shard1", "BAD!", "shard3"]);
        let err = download_with_progress(
            Path::new(CURL),
            &bad_urls,
            &models,
            &m,
            None,
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("SHA-256"), "{err}");
        assert_eq!(std::fs::read_dir(&models).unwrap().count(), 0);

        // 2. Cancel during shard 2 cleans .staged and .part
        let good_urls = serve_shards(&d.join("hf-good"), &m, &["shard1", "shard2", "shard3"]);
        let fake_curl = crate::platform::testkit::fake_tool(
            &d,
            "fake-curl-i4.sh",
            "out=\"\"\nurl=\"\"\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = \"-o\" ]; then out=\"$2\"; shift 2; continue; fi\n  url=\"$1\"\n  shift\ndone\nsrc=\"${url#file://}\"\ncase \"$url\" in\n  *00002*) printf 'part' > \"$out\"; sleep 2 ;;\n  *) cp \"$src\" \"$out\" ;;\nesac\n",
        );

        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_bg = cancel.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(120));
            cancel_bg.store(true, Ordering::SeqCst);
        });
        let mut states = Vec::new();
        let res = download_with_progress(&fake_curl, &good_urls, &models, &m, None, &cancel, |e| {
            states.push(e.state)
        });
        assert_eq!(res, Ok(None));
        assert_eq!(states.last(), Some(&DownloadState::Cancelled));
        assert_eq!(std::fs::read_dir(&models).unwrap().count(), 0);

        // 3. Existing complete model is untouched when re-download fails on shard 3
        for (s, body) in shards.iter().zip(["shard1", "shard2", "shard3"]) {
            std::fs::write(models.join(&s.file), body).unwrap();
        }
        let fail3_urls = serve_shards(&d.join("hf-fail3"), &m, &["shard1", "shard2", "TAMPER"]);
        assert!(download_with_progress(
            Path::new(CURL),
            &fail3_urls,
            &models,
            &m,
            None,
            &AtomicBool::new(false),
            |_| {},
        )
        .is_err());
        for (s, body) in shards.iter().zip(["shard1", "shard2", "shard3"]) {
            assert_eq!(std::fs::read_to_string(models.join(&s.file)).unwrap(), body);
            assert!(!models.join(format!("{}.part", s.file)).exists());
            assert!(!models.join(format!("{}.staged", s.file)).exists());
        }
    }

    #[test]
    fn adr0312_i5_dest_of_returns_first_shard() {
        let d = Path::new("/tmp/aleph-models");
        let m = sharded_model("qwen4", &["a", "b", "c"]);
        let dest = dest_of(d, &m).unwrap();
        assert_eq!(dest, d.join("qwen4-00001-of-00003.gguf"));
    }

    #[test]
    fn adr0312_i6_delete_removes_all_present_shards() {
        let d = testdir::fresh("models-i6-delete");
        let m = sharded_model("qwen4", &["a", "b", "c"]);
        let l = vec![m.clone()];
        let shards = m.shards();

        // 0 present -> Err
        assert!(delete(&d, &l, "qwen4").is_err());

        // 3/3 present -> removes all 3
        for s in &shards {
            std::fs::write(d.join(&s.file), "x").unwrap();
        }
        assert!(delete(&d, &l, "qwen4").is_ok());
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);

        // 2/3 present (1 missing) -> removes remaining 2, returns Ok
        std::fs::write(d.join(&shards[0].file), "x").unwrap();
        std::fs::write(d.join(&shards[2].file), "x").unwrap();
        assert!(delete(&d, &l, "qwen4").is_ok());
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);
    }

    #[test]
    fn adr0312_i7_i10_choose_for_environment_three_tiers_and_fallback() {
        let l = list();
        const GIB: u64 = 1024 * 1024 * 1024;
        const GB: u64 = 1_000_000_000;

        let pick = |ram, free| {
            recommended_for_environment(&l, ram, free)
                .unwrap()
                .id
                .clone()
        };

        // 64 GiB / 40 GB -> q4_k_m
        assert_eq!(pick(Some(64 * GIB), Some(40 * GB)), "qwen4-35b-a3b-q4_k_m");
        // 64 GiB / 39.99 GB -> q2_k
        assert_eq!(
            pick(Some(64 * GIB), Some(40 * GB - 1)),
            "qwen4-35b-a3b-q2_k"
        );
        // 48 GiB / 35 GB -> q2_k
        assert_eq!(pick(Some(48 * GIB), Some(35 * GB)), "qwen4-35b-a3b-q2_k");
        // 48 GiB - 1 / 100 GB -> qwen3.5-4b
        assert_eq!(pick(Some(48 * GIB - 1), Some(100 * GB)), "qwen3.5-4b");
        // 64 GiB / 35 GB - 1 -> qwen3.5-4b
        assert_eq!(pick(Some(64 * GIB), Some(35 * GB - 1)), "qwen3.5-4b");
        // None hardware -> qwen3.5-4b
        assert_eq!(pick(None, Some(100 * GB)), "qwen3.5-4b");
        assert_eq!(pick(Some(64 * GIB), None), "qwen3.5-4b");
        assert_eq!(pick(None, None), "qwen3.5-4b");

        // Installed recommended model takes precedence regardless of free disk
        let down_q4 = vec!["qwen4-35b-a3b-q4_k_m".to_string()];
        assert_eq!(
            choose_for_environment(&l, None, &down_q4, Some(64 * GIB), Some(GB))
                .unwrap()
                .id,
            "qwen4-35b-a3b-q4_k_m"
        );

        // Explicit choice wins when downloaded
        let down_both = vec!["qwen4-35b-a3b-q4_k_m".to_string(), "qwen3.5-2b".to_string()];
        assert_eq!(
            choose_for_environment(
                &l,
                Some("qwen3.5-2b"),
                &down_both,
                Some(64 * GIB),
                Some(50 * GB)
            )
            .unwrap()
            .id,
            "qwen3.5-2b"
        );

        // Exactly one model matches recommended_id
        let rec_id = pick(Some(48 * GIB), Some(50 * GB));
        assert_eq!(l.iter().filter(|m| m.id == rec_id).count(), 1);
        let q4 = find(&l, "qwen4-35b-a3b-q4_k_m").unwrap();
        assert!(!evaluate_requirements(q4, Some(48 * GIB), Some(50 * GB)).0);
        let q2 = find(&l, "qwen4-35b-a3b-q2_k").unwrap();
        assert!(evaluate_requirements(q2, Some(48 * GIB), Some(50 * GB)).0);
    }

    #[test]
    fn adr0312_i8_insufficient_disk_rejects_before_spawning() {
        let d = testdir::fresh("models-i8-disk");
        let models = d.join("models");
        let m = sharded_model("qwen4", &["12345", "67890"]);
        let urls = serve_shards(&d.join("hf"), &m, &["12345", "67890"]);

        assert!(check_disk_space(m.size - 1, m.size).is_err());
        assert!(check_disk_space(m.size, m.size).is_ok());

        let err = download_with_progress(
            Path::new("/nonexistent-curl"),
            &urls,
            &models,
            &m,
            Some(m.size - 1),
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("空きディスク容量"), "{err}");
        assert!(
            err.contains("削除") && err.contains("試してください"),
            "{err}"
        );
        assert!(!models.exists());
    }
}
