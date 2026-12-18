//! The local models of the assistant (docs/adr/0081, モデルの管理; the
//! default is Qwen3.5-4B, docs/adr/0086; downloaded on demand per docs/adr/0298):
//! the list of the models Aleph may install, which one the local connector uses,
//! and downloading and deleting any of them in `models_dir`.

use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A model of the list: pinned to a revision of its repository on Hugging Face.
#[derive(serde::Deserialize, serde::Serialize, Clone, Debug, PartialEq)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub repo: String,
    pub revision: String,
    pub file: String,
    pub size: u64,
    pub sha256: String,
    pub license: String,
    pub default: bool,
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

/// The model marked as the default.
pub fn default_of(list: &[Model]) -> Option<&Model> {
    list.iter().find(|m| m.default)
}

/// Where a model is downloaded from: its file at the pinned revision.
pub fn url(base: &str, m: &Model) -> String {
    format!("{base}/{}/resolve/{}/{}", m.repo, m.revision, m.file)
}

/// Validates that a model filename is a single normal path component (I3).
pub fn validate_filename(file: &str) -> Result<(), String> {
    if file.is_empty() || file.contains('/') || file.contains('\\') || file == "." || file == ".." {
        return Err(format!("モデルのファイル名が不正です：{file}"));
    }
    let mut comps = Path::new(file).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None) => Ok(()),
        _ => Err(format!("モデルのファイル名が不正です：{file}")),
    }
}

/// Builds a pinned HTTPS download URL for `m` under `base` (I3).
pub fn https_url(base: &str, m: &Model) -> Result<String, String> {
    if !base.starts_with("https://") {
        return Err(format!("モデルのダウンロード元は HTTPS のみです：{base}"));
    }
    if m.repo.is_empty() || m.repo.contains("..") || m.repo.chars().any(char::is_whitespace) {
        return Err(format!("モデルのリポジトリが不正です：{}", m.repo));
    }
    if m.revision.len() != 40 || !m.revision.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!("モデルのリビジョンが不正です：{}", m.revision));
    }
    validate_filename(&m.file)?;
    Ok(url(base, m))
}

/// The model the local connector uses (I10): the chosen one when it is in the
/// list and downloaded (or is the bundled default), else the default.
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
    format!("一覧に無いモデルです：{id}")
}

/// The reason given for a model that is not one to download.
#[cfg(test)]
pub fn not_downloadable(id: &str) -> String {
    format!("ダウンロードできるモデルではありません：{id}")
}

/// The reason given while another model is being downloaded.
pub fn busy(other: &str) -> String {
    format!("{other} をダウンロードしている途中です")
}

/// The reason given when the list names no default model.
pub const NO_DEFAULT: &str = "モデルの一覧に既定のモデルがありません";

/// The reason given when the folder of the models cannot be found.
pub fn folder_failed(cause: impl std::fmt::Display) -> String {
    format!("モデルのフォルダの場所を得られません：{cause}")
}

/// The reason given when the assistant is disabled.
pub const DISABLED: &str =
    "アシスタントが無効です。設定またはアシスタントタブで「アシスタントを有効にする」を押してください";

/// Finds a model in `list` by `id` (including the default model, docs/adr/0298).
pub fn find<'a>(list: &'a [Model], id: &str) -> Result<&'a Model, String> {
    list.iter().find(|m| m.id == id).ok_or_else(|| unknown(id))
}

/// The ids of the models whose files are in `dir`.
pub fn downloaded(dir: &Path, list: &[Model]) -> Vec<String> {
    list.iter()
        .filter(|m| validate_filename(&m.file).is_ok() && dir.join(&m.file).is_file())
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
                    "{} の SHA-256 が一覧の値と合わないので消しました（{h}、一覧は {sha256}）",
                    path.display()
                ),
                Err(e) => e,
            })
        }
    }
}

/// The destination path of a model inside `dir` (I3).
pub fn dest_of(dir: &Path, m: &Model) -> Result<PathBuf, String> {
    validate_filename(&m.file)?;
    Ok(dir.join(&m.file))
}

/// The file a download goes to before it is checked, next to the model's (I3).
fn part_of(dir: &Path, m: &Model) -> Result<PathBuf, String> {
    validate_filename(&m.file)?;
    Ok(dir.join(format!("{}.part", m.file)))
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
    pub error: Option<String>,
}

/// Computes clamped, monotonically non-decreasing progress (I6).
pub fn compute_progress(
    id: &str,
    state: DownloadState,
    raw_received_bytes: u64,
    total_bytes: u64,
    prev_percent: f64,
    error: Option<String>,
) -> ModelDownloadProgress {
    let received_bytes = raw_received_bytes.min(total_bytes);
    let raw_percent = if total_bytes == 0 {
        0.0
    } else {
        (received_bytes as f64 / total_bytes as f64) * 100.0
    };
    let clamped = raw_percent.clamp(0.0, 100.0);
    let percent = match state {
        DownloadState::Downloading => clamped.max(prev_percent).clamp(0.0, 100.0),
        DownloadState::Verifying | DownloadState::Completed => 100.0,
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
        error,
    }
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

/// Downloads a model with `curl` from `url` into `dir`, reporting progress
/// every ~100ms, supporting cancellation, and verifying SHA-256 before
/// atomically renaming `<file>.part` to `<file>` (I3, I4, I6).
/// Returns `Ok(None)` when cancelled, `Ok(Some(dest))` when completed.
pub fn download_with_progress(
    curl: &Path,
    url: &str,
    dir: &Path,
    m: &Model,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(ModelDownloadProgress),
) -> Result<Option<PathBuf>, String> {
    let allowed_scheme = url.starts_with("https://") || (cfg!(test) && url.starts_with("file://"));
    if !allowed_scheme {
        return Err(format!("モデルのダウンロード元は HTTPS のみです：{url}"));
    }
    let dest = dest_of(dir, m)?;
    let part = part_of(dir, m)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&part);

    let mut child = match std::process::Command::new(curl)
        .args(["-fsSL", "--retry", "3", "-o"])
        .arg(&part)
        .arg(url)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
    {
        Ok(c) => c,
        Err(e) => {
            let err = format!("{}: {e}", curl.display());
            on_progress(compute_progress(
                &m.id,
                DownloadState::Failed,
                0,
                m.size,
                0.0,
                Some(err.clone()),
            ));
            return Err(err);
        }
    };

    let mut last_percent = 0.0_f64;
    let mut last_bytes = 0_u64;
    let mut last_emit = Instant::now();
    let initial = compute_progress(&m.id, DownloadState::Downloading, 0, m.size, 0.0, None);
    on_progress(initial);

    loop {
        if cancel.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = std::fs::remove_file(&part);
            on_progress(compute_progress(
                &m.id,
                DownloadState::Cancelled,
                last_bytes,
                m.size,
                last_percent,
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
                    let _ = std::fs::remove_file(&part);
                    let err = format!(
                        "{} をダウンロードできませんでした（{}）",
                        m.name,
                        stderr_buf.trim()
                    );
                    on_progress(compute_progress(
                        &m.id,
                        DownloadState::Failed,
                        last_bytes,
                        m.size,
                        last_percent,
                        Some(err.clone()),
                    ));
                    return Err(err);
                }
                break;
            }
            Ok(None) => {
                if last_emit.elapsed() >= Duration::from_millis(100) {
                    let bytes = std::fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
                    let prog = compute_progress(
                        &m.id,
                        DownloadState::Downloading,
                        bytes,
                        m.size,
                        last_percent,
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
                let _ = std::fs::remove_file(&part);
                let err = format!("{} をダウンロードできませんでした（{e}）", m.name);
                on_progress(compute_progress(
                    &m.id,
                    DownloadState::Failed,
                    last_bytes,
                    m.size,
                    last_percent,
                    Some(err.clone()),
                ));
                return Err(err);
            }
        }
    }

    if cancel.load(Ordering::SeqCst) {
        let _ = std::fs::remove_file(&part);
        on_progress(compute_progress(
            &m.id,
            DownloadState::Cancelled,
            last_bytes,
            m.size,
            last_percent,
            None,
        ));
        return Ok(None);
    }

    on_progress(compute_progress(
        &m.id,
        DownloadState::Verifying,
        m.size,
        m.size,
        last_percent,
        None,
    ));

    if let Err(e) = verify(&part, &m.sha256) {
        on_progress(compute_progress(
            &m.id,
            DownloadState::Failed,
            last_bytes,
            m.size,
            last_percent,
            Some(e.clone()),
        ));
        return Err(e);
    }

    if let Err(e) = std::fs::rename(&part, &dest) {
        let _ = std::fs::remove_file(&part);
        let err = e.to_string();
        on_progress(compute_progress(
            &m.id,
            DownloadState::Failed,
            last_bytes,
            m.size,
            last_percent,
            Some(err.clone()),
        ));
        return Err(err);
    }

    on_progress(compute_progress(
        &m.id,
        DownloadState::Completed,
        m.size,
        m.size,
        100.0,
        None,
    ));
    Ok(Some(dest))
}

/// Downloads a model with `curl` from `url` into `dir`, checked against its
/// SHA-256; nothing is left in `dir` when the download or the check fails (I7).
#[cfg(test)]
pub fn download(curl: &Path, url: &str, dir: &Path, m: &Model) -> Result<PathBuf, String> {
    let cancel = AtomicBool::new(false);
    download_with_progress(curl, url, dir, m, &cancel, |_| {})?.ok_or_else(|| {
        format!(
            "{} をダウンロードできませんでした（{}）",
            m.name, "cancelled"
        )
    })
}

/// Deletes a downloaded model (including the default model, docs/adr/0298).
pub fn delete(dir: &Path, list: &[Model], id: &str) -> Result<(), String> {
    let m = find(list, id)?;
    let dest = dest_of(dir, m)?;
    std::fs::remove_file(dest).map_err(|e| format!("{}: {e}", m.name))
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
            license: "Apache-2.0".into(),
            default,
        }
    }

    fn fake_list() -> Vec<Model> {
        vec![
            model("small", false),
            model("mid", false),
            model("big", true),
        ]
    }

    // ADR 0081
    #[test]
    fn the_list_has_the_four_candidates_with_qwen3_5_4b_as_the_default() {
        let l = list();
        assert_eq!(
            l.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(),
            ["Qwen3-0.6B", "Qwen3.5-0.8B", "Qwen3.5-2B", "Qwen3.5-4B"]
        );
        assert_eq!(l.iter().filter(|m| m.default).count(), 1);
        let d = default_of(&l).unwrap();
        assert_eq!(d.id, "qwen3.5-4b");
        assert_eq!(d.file, "Qwen3.5-4B-Q4_K_M.gguf");
        for m in &l {
            assert!(m.repo.starts_with("unsloth/") && m.repo.ends_with("-GGUF"));
            assert_eq!(m.revision.len(), 40);
            assert!(m.revision.chars().all(|c| c.is_ascii_hexdigit()));
            assert_eq!(m.sha256.len(), 64);
            assert!(m.size > 0);
            assert_eq!(m.license, "Apache-2.0");
        }
    }

    // ADR 0081
    #[test]
    fn the_bundled_default_is_the_model_row_of_tools_versions() {
        // tools.versions: model <file> <repo> <revision> <sha256>
        let row: Vec<String> = include_str!("../../tools.versions")
            .lines()
            .find(|l| l.starts_with("model "))
            .expect("a model row")
            .split_whitespace()
            .map(String::from)
            .collect();
        let l = list();
        let d = default_of(&l).unwrap();
        assert_eq!(
            row,
            ["model", &d.file, &d.repo, &d.revision, &d.sha256].map(String::from)
        );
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

    const CURL: &str = "/usr/bin/curl";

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

    #[test]
    fn adr0298_i4_cancel_and_hash_mismatch_remove_part_file_and_keep_existing() {
        use std::os::unix::fs::PermissionsExt;

        let d = testdir::fresh("models-cancel");
        let models = d.join("models");
        std::fs::create_dir_all(&models).unwrap();
        std::fs::write(models.join("small.gguf"), "existing-small").unwrap();

        let fake_curl = d.join("fake-curl.sh");
        std::fs::write(
            &fake_curl,
            "#!/bin/sh\nout=\"\"\nwhile [ $# -gt 0 ]; do\n  if [ \"$1\" = \"-o\" ]; then out=\"$2\"; shift 2; continue; fi\n  shift\ndone\nprintf 'partial' > \"$out\"\nsleep 2\n",
        )
        .unwrap();
        std::fs::set_permissions(&fake_curl, std::fs::Permissions::from_mode(0o755)).unwrap();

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
            &url(&format!("file://{}", d.join("hf").display()), &m),
            &models,
            &m,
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
            &bad_url,
            &models,
            &m,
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
}
