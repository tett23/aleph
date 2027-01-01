//! Building a single `.emet` file to WebAssembly with the pinned bundled `emet`
//! (docs/adr/0252).

use crate::guard::{self, Access, Reach};
use crate::sha256;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use tempfile::NamedTempFile;

type Result<T> = std::result::Result<T, String>;

const MANIFEST: &str = "manifest.toml";
const WASM_MAGIC: &[u8; 8] = b"\0asm\x01\0\0\0";

#[cfg(target_os = "windows")]
const EMET_BIN: &str = "emet.exe";
#[cfg(not(target_os = "windows"))]
const EMET_BIN: &str = "emet";

static ACTIVE_BUILDS: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

pub fn active_builds() -> &'static Mutex<HashSet<PathBuf>> {
    ACTIVE_BUILDS.get_or_init(|| Mutex::new(HashSet::new()))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmetDiagnostic {
    pub file: Option<String>,
    pub line: Option<u32>,
    pub col: Option<u32>,
    pub severity: String,
    pub message: String,
    pub code: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmetWasmPlan {
    #[serde(serialize_with = "crate::web_path::one")]
    pub input: PathBuf,
    #[serde(serialize_with = "crate::web_path::opt")]
    pub project: Option<PathBuf>,
    #[serde(serialize_with = "crate::web_path::opt")]
    pub destination: Option<PathBuf>,
    pub overwrite: bool,
    pub revision: String,
    pub needs_destination: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum EmetWasmOutcome {
    Succeeded {
        #[serde(serialize_with = "crate::web_path::one")]
        input: PathBuf,
        #[serde(serialize_with = "crate::web_path::one")]
        destination: PathBuf,
        sha256: String,
    },
    Failed {
        #[serde(serialize_with = "crate::web_path::one")]
        input: PathBuf,
        diagnostics: Vec<EmetDiagnostic>,
        raw_output: String,
    },
}

#[derive(Deserialize)]
struct RawDiagnostic {
    code: Option<String>,
    severity: Option<String>,
    message: Option<String>,
    span: Option<RawSpan>,
}

#[derive(Deserialize)]
struct RawSpan {
    file: Option<String>,
    line: Option<u32>,
    column: Option<u32>,
}

struct ActiveGuard<'a> {
    set: &'a Mutex<HashSet<PathBuf>>,
    key: PathBuf,
}

impl<'a> ActiveGuard<'a> {
    fn acquire(set: &'a Mutex<HashSet<PathBuf>>, key: PathBuf) -> Result<Self> {
        let mut guard = set.lock().map_err(crate::messages::locked)?;
        if !guard.insert(key.clone()) {
            return Err(format!(
                "error[A19001]: 同じ出力先への変換を実行中です：{}",
                key.display()
            ));
        }
        Ok(Self { set, key })
    }
}

impl Drop for ActiveGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.set.lock() {
            guard.remove(&self.key);
        }
    }
}

pub fn current_target_triple() -> &'static str {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "aarch64-apple-darwin"
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        "x86_64-apple-darwin"
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "x86_64-pc-windows-msvc"
    } else if cfg!(all(target_os = "windows", target_arch = "aarch64")) {
        "aarch64-pc-windows-msvc"
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        "x86_64-unknown-linux-gnu"
    } else {
        "aarch64-unknown-linux-gnu"
    }
}

fn is_hex64_lower(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn parse_suite_lock_emet_sha256(lock_toml: &str, target: &str) -> Result<String> {
    let parsed: toml::Value = toml::from_str(lock_toml)
        .map_err(|e| format!("error[A19002]: suite.lock.toml を読めません：{e}"))?;
    let sha = parsed
        .get("tools")
        .and_then(|v| v.get("emet"))
        .and_then(|v| v.get("artifacts"))
        .and_then(|v| v.get(target))
        .and_then(|v| v.get("sha256"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            format!(
                "error[A19003]: suite.lock.toml に {target} 向けの emet の SHA-256 がありません"
            )
        })?;
    if !is_hex64_lower(sha) {
        return Err(format!(
            "error[A19004]: suite.lock.toml の emet の SHA-256 が 64 桁の小文字 16 進数ではありません：{sha}"
        ));
    }
    Ok(sha.to_string())
}

pub fn expected_emet_sha256(resources: Option<&Path>) -> Result<String> {
    let res = resources.ok_or_else(|| {
        "error[A19005]: 同梱のリソースフォルダが見つからないため、Emet の Wasm 変換は無効です"
            .to_string()
    })?;
    let lock_path = res.join("suite.lock.toml");
    let content = fs::read_to_string(&lock_path).map_err(|_| {
        format!(
            "error[A19006]: suite.lock.toml が見つからないため、Emet の Wasm 変換は無効です（PATH 上の emet は使いません）：{}",
            lock_path.display()
        )
    })?;
    parse_suite_lock_emet_sha256(&content, current_target_triple())
}

/// Resolves and verifies ONLY the bundled `emet` binary; never falls back to PATH.
pub fn verify_bundled_emet(
    resources: Option<&Path>,
    expected_sha256: Option<&str>,
) -> Result<PathBuf> {
    let res = resources.ok_or_else(|| {
        "error[A19005]: 同梱のリソースフォルダが見つからないため、Emet の Wasm 変換は無効です"
            .to_string()
    })?;
    let bin = res.join(EMET_BIN);
    if !crate::platform::is_executable(&bin) {
        return Err(format!(
            "error[A19007]: 同梱の emet が見つからないため、変換は無効です（PATH 上の別の版は使いません）：{}",
            bin.display()
        ));
    }
    let expected = expected_sha256
        .filter(|s| is_hex64_lower(s))
        .ok_or_else(|| {
            "error[A19008]: 同梱の emet の期待 SHA-256 が固定されていないため、変換は無効です"
                .to_string()
        })?;
    let actual = sha256::file_hex(&bin).map_err(|e| {
        format!(
            "error[A19009]: 同梱の emet のハッシュを計算できません（{}）：{e}",
            bin.display()
        )
    })?;
    if actual != expected {
        return Err(format!(
            "error[A19010]: 同梱の emet の SHA-256 が一致しないため、変換は無効です（期待: {expected}, 実際: {actual}）"
        ));
    }
    Ok(bin)
}

fn has_extension(path: &Path, extension: &str) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
}

fn checked_source_path(reach: &Reach, path: &Path) -> Result<PathBuf> {
    if path.components().any(|c| c == Component::ParentDir) {
        return Err(format!(
            "error[A19011]: 不正なファイルのパスです：{}",
            path.display()
        ));
    }
    reach.check(path, Access::Read)?;
    let resolved = guard::resolve(path)
        .filter(|p| p.to_str().is_some())
        .ok_or_else(|| {
            format!(
                "error[A19012]: ファイルのパスを確かめられません：{}",
                path.display()
            )
        })?;
    if !has_extension(&resolved, "emet") {
        return Err(format!(
            "error[A19013]: .emet ファイルではありません：{}",
            resolved.display()
        ));
    }
    let meta = fs::symlink_metadata(&resolved).map_err(|_| {
        format!(
            "error[A19014]: 対象のファイルが見つかりません：{}",
            resolved.display()
        )
    })?;
    if !meta.is_file() {
        return Err(format!(
            "error[A19015]: 対象のファイルが通常のファイルではありません：{}",
            resolved.display()
        ));
    }
    Ok(resolved)
}

fn checked_dest_path(path: &Path) -> Result<PathBuf> {
    if path.components().any(|c| c == Component::ParentDir) {
        return Err(format!(
            "error[A19016]: 不正な保存先のパスです：{}",
            path.display()
        ));
    }
    if !has_extension(path, "wasm") {
        return Ok(path.with_extension("wasm"));
    }
    Ok(path.to_path_buf())
}

fn workspace_of(roots: &[PathBuf], path: &Path) -> Result<PathBuf> {
    let resolved_roots: Vec<PathBuf> = roots
        .iter()
        .filter_map(|r| guard::resolve(r).or_else(|| Some(r.clone())))
        .collect();
    resolved_roots
        .into_iter()
        .filter(|root| path.starts_with(root))
        .max_by_key(|root| root.components().count())
        .ok_or_else(|| {
            format!(
                "error[A19017]: 登録済みのワークスペースの外です：{}",
                path.display()
            )
        })
}

fn project_of(root: &Path, path: &Path, hint: Option<&Path>) -> Option<PathBuf> {
    if let Some(h) = hint.and_then(guard::resolve) {
        if h.starts_with(root)
            && path.starts_with(&h)
            && fs::symlink_metadata(h.join(MANIFEST)).is_ok_and(|m| m.is_file())
        {
            return Some(h);
        }
    }
    let mut ancestors: Vec<_> = path
        .parent()?
        .ancestors()
        .take_while(|ancestor| ancestor.starts_with(root))
        .collect();
    ancestors.reverse();
    ancestors
        .into_iter()
        .find(|ancestor| fs::symlink_metadata(ancestor.join(MANIFEST)).is_ok_and(|m| m.is_file()))
        .map(Path::to_owned)
}

fn compute_revision(source: &Path, source_sha256: &str, destination: Option<&Path>) -> String {
    let bytes = serde_json::to_vec(&(source, source_sha256, destination))
        .expect("revision components are UTF-8");
    sha256::hex(&bytes)
}

pub fn plan_emet_wasm_with_roots(
    roots: &[PathBuf],
    reach: &Reach,
    source: &Path,
    project_hint: Option<&Path>,
    explicit_dest: Option<&Path>,
) -> Result<EmetWasmPlan> {
    let resolved_source = checked_source_path(reach, source)?;
    let root = workspace_of(roots, &resolved_source)?;
    let project = project_of(&root, &resolved_source, project_hint);
    let source_sha256 = sha256::file_hex(&resolved_source).map_err(|e| {
        format!(
            "error[A19018]: 対象のファイルを読めません（{}）：{e}",
            resolved_source.display()
        )
    })?;

    let destination = match (&project, explicit_dest) {
        (Some(proj), _) => {
            let rel = resolved_source.strip_prefix(proj).map_err(|_| {
                "error[A19019]: プロジェクト内の相対パスを計算できません".to_string()
            })?;
            let dest = proj
                .join("build")
                .join("wasm")
                .join(rel.with_extension("wasm"));
            reach.check(&dest, Access::Write)?;
            Some(dest)
        }
        (None, Some(dest)) => Some(checked_dest_path(dest)?),
        (None, None) => None,
    };

    let overwrite = destination
        .as_ref()
        .is_some_and(|d| fs::symlink_metadata(d).is_ok());
    let needs_destination = destination.is_none();
    let revision = compute_revision(&resolved_source, &source_sha256, destination.as_deref());

    Ok(EmetWasmPlan {
        input: resolved_source,
        project,
        destination,
        overwrite,
        revision,
        needs_destination,
    })
}

fn parse_diagnostics(stderr: &str, stdout: &str) -> Vec<EmetDiagnostic> {
    let mut diagnostics = Vec::new();
    for line in stderr.lines().chain(stdout.lines()) {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        if let Ok(raw) = serde_json::from_str::<RawDiagnostic>(trimmed) {
            let message = raw.message.unwrap_or_default();
            if message.is_empty() {
                continue;
            }
            diagnostics.push(EmetDiagnostic {
                file: raw.span.as_ref().and_then(|s| s.file.clone()),
                line: raw.span.as_ref().and_then(|s| s.line),
                col: raw.span.as_ref().and_then(|s| s.column),
                severity: raw.severity.unwrap_or_else(|| "error".to_string()),
                message,
                code: raw.code.unwrap_or_default(),
            });
        }
    }
    diagnostics
}

fn validate_wasm_file(path: &Path) -> Result<String> {
    let mut file = fs::File::open(path)
        .map_err(|e| format!("error[A19020]: 生成された一時ファイルを開けません：{e}"))?;
    let mut magic = [0u8; 8];
    file.read_exact(&mut magic)
        .map_err(|_| "error[A19021]: 生成された Wasm ファイルが空または壊れています".to_string())?;
    if &magic != WASM_MAGIC {
        return Err(
            "error[A19022]: 生成されたファイルが有効な Wasm モジュールではありません".to_string(),
        );
    }
    sha256::file_hex(path)
        .map_err(|e| format!("error[A19023]: 生成された Wasm の SHA-256 を計算できません：{e}"))
}

fn place_atomically(temp_path: &Path, destination: &Path) -> Result<()> {
    let parent = destination
        .parent()
        .ok_or_else(|| "error[A19024]: 出力先の親ディレクトリがありません".to_string())?;
    fs::create_dir_all(parent).map_err(|e| {
        format!(
            "error[A19025]: 出力先のディレクトリを作れません（{}）：{e}",
            parent.display()
        )
    })?;
    let mut staged = NamedTempFile::new_in(parent)
        .map_err(|e| format!("error[A19026]: 出力先に一時ファイルを作れません：{e}"))?;
    let mut src = fs::File::open(temp_path)
        .map_err(|e| format!("error[A19027]: 一時ファイルを開けません：{e}"))?;
    std::io::copy(&mut src, &mut staged)
        .map_err(|e| format!("error[A19028]: 出力ファイルへ書き込めません：{e}"))?;
    staged
        .as_file()
        .sync_all()
        .map_err(|e| format!("error[A19029]: 出力ファイルの同期に失敗しました：{e}"))?;
    staged.persist(destination).map_err(|e| {
        format!(
            "error[A19030]: 出力ファイルを配置できません（{}）：{}",
            destination.display(),
            e.error
        )
    })?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn run_emet_wasm_with(
    emet_bin: &Path,
    roots: &[PathBuf],
    reach: &Reach,
    source: &Path,
    project_hint: Option<&Path>,
    explicit_dest: Option<&Path>,
    expected_revision: &str,
    overwrite: bool,
    active: &Mutex<HashSet<PathBuf>>,
) -> Result<EmetWasmOutcome> {
    let plan = plan_emet_wasm_with_roots(roots, reach, source, project_hint, explicit_dest)?;
    if plan.revision != expected_revision {
        return Err(
            "error[A19031]: 変換の実行前に対象のファイルが変更、移動、または削除されました。やり直してください"
                .to_string(),
        );
    }
    let destination = plan
        .destination
        .ok_or_else(|| "error[A19032]: 出力先が指定されていません".to_string())?;
    if plan.overwrite && !overwrite {
        return Err(format!(
            "error[A19033]: 出力先に同名のファイルがすでにあります：{}",
            destination.display()
        ));
    }

    let _active_guard = ActiveGuard::acquire(active, destination.clone())?;

    let cwd = plan
        .project
        .as_deref()
        .or_else(|| plan.input.parent())
        .ok_or_else(|| "error[A19034]: 作業ディレクトリを決められません".to_string())?;
    let input_arg = plan
        .input
        .strip_prefix(cwd)
        .unwrap_or(&plan.input)
        .to_string_lossy()
        .into_owned();

    let temp_out = NamedTempFile::new()
        .map_err(|e| format!("error[A19035]: 一時出力ファイルを作れません：{e}"))?;
    let temp_path_str = temp_out.path().to_string_lossy().into_owned();

    let args = vec![
        "build".to_string(),
        input_arg,
        "--emit".to_string(),
        "wasm".to_string(),
        "--target".to_string(),
        "wasm32-unknown-unknown".to_string(),
        "--format".to_string(),
        "json".to_string(),
        "-o".to_string(),
        temp_path_str,
    ];

    let output = Command::new(emet_bin)
        .env_clear()
        .current_dir(cwd)
        .args(&args)
        .output()
        .map_err(|e| {
            format!(
                "error[A19036]: 同梱の emet を起動できませんでした（{}）：{e}",
                emet_bin.display()
            )
        })?;

    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();

    if !output.status.success() {
        let diagnostics = parse_diagnostics(&stderr, &stdout);
        let raw_output = if stderr.trim().is_empty() {
            stdout
        } else {
            stderr
        };
        return Ok(EmetWasmOutcome::Failed {
            input: plan.input,
            diagnostics,
            raw_output,
        });
    }

    let sha256 = validate_wasm_file(temp_out.path())?;

    if fs::symlink_metadata(&destination).is_ok() && !overwrite {
        return Err(format!(
            "error[A19033]: 出力先に同名のファイルがすでにあります：{}",
            destination.display()
        ));
    }
    place_atomically(temp_out.path(), &destination)?;

    Ok(EmetWasmOutcome::Succeeded {
        input: plan.input,
        destination,
        sha256,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    use crate::platform::testkit;
    use std::fs;

    fn test_reach(dir: &Path, ws: &Path) -> Reach {
        let cfg = serde_json::json!({ "workspaces": [ws] });
        Reach::new(&cfg, &dir.join("cfg"), &dir.join("cache"), &[])
    }

    /// The fake emet to run, and the hash of the bundled one, which on Windows is a copy with the
    /// name that Aleph looks for.
    fn write_fake_emet(dir: &Path, script: &str) -> (PathBuf, String) {
        let bin = testkit::fake_tool(dir, "emet", script);
        let bundled = dir.join(EMET_BIN);
        if bin != bundled {
            fs::copy(&bin, &bundled).unwrap();
        }
        let hash = crate::sha256::file_hex(&bundled).unwrap();
        (bin, hash)
    }

    fn setup_project(root: &Path) -> PathBuf {
        let proj = root.join("book");
        fs::create_dir_all(proj.join("functions/sub")).unwrap();
        fs::create_dir_all(proj.join("other")).unwrap();
        fs::write(proj.join("manifest.toml"), "title = \"Book\"\n").unwrap();
        fs::write(
            proj.join("functions/helper.emet"),
            "add :: Int -> Int -> Int\nadd x y = x + y\n",
        )
        .unwrap();
        fs::write(
            proj.join("functions/sub/helper.emet"),
            "sub :: Int -> Int -> Int\nsub x y = x - y\n",
        )
        .unwrap();
        fs::write(
            proj.join("other/helper.emet"),
            "mul :: Int -> Int -> Int\nmul x y = x * y\n",
        )
        .unwrap();
        proj
    }

    #[test]
    fn adr0252_i1_target_plans_single_file_records_args_and_rejects_unpinned_or_missing_emet() {
        let dir = testdir::fresh("adr0252-i1");
        let ws = dir.join("ws");
        let proj = setup_project(&ws);
        let res = dir.join("resources");
        fs::create_dir_all(&res).unwrap();

        let log_file = dir.join("emet-invocation.txt");
        let script = format!(
            "printf '%s\\n' \"$*\" > {}\nprintf 'EXT_VAR=%s\\n' \"${{EMET_TEST_LEAK:-}}\" >> {}\nout=\"\"\nprev=\"\"\nfor a in \"$@\"; do\n  if [ \"$prev\" = \"-o\" ]; then out=\"$a\"; fi\n  prev=\"$a\"\ndone\nprintf '\\000asm\\001\\000\\000\\000' > \"$out\"\n",
            testkit::quoted(&log_file),
            testkit::quoted(&log_file)
        );
        let (bin, hash) = write_fake_emet(&res, &script);

        assert!(verify_bundled_emet(Some(&dir.join("empty")), Some(&hash)).is_err());
        assert!(verify_bundled_emet(Some(&res), Some(&"0".repeat(64))).is_err());
        assert!(verify_bundled_emet(Some(&res), None).is_err());
        assert_eq!(
            verify_bundled_emet(Some(&res), Some(&hash)).unwrap(),
            res.join(EMET_BIN)
        );

        let lock_toml = format!(
            "version = 1\n[tools.emet.artifacts.{}]\nname = \"emet.tar.gz\"\nsha256 = \"{}\"\n",
            current_target_triple(),
            hash
        );
        assert_eq!(
            parse_suite_lock_emet_sha256(&lock_toml, current_target_triple()).unwrap(),
            hash
        );

        let reach = test_reach(&dir, &ws);
        let a = proj.join("functions/helper.emet");
        let b = proj.join("functions/sub/helper.emet");
        let plan_a =
            plan_emet_wasm_with_roots(std::slice::from_ref(&ws), &reach, &a, Some(&proj), None)
                .unwrap();
        let plan_b =
            plan_emet_wasm_with_roots(std::slice::from_ref(&ws), &reach, &b, Some(&proj), None)
                .unwrap();
        let canon_proj = fs::canonicalize(&proj).unwrap();
        assert_eq!(
            plan_a.destination,
            Some(canon_proj.join("build/wasm/functions/helper.wasm"))
        );
        assert_eq!(
            plan_b.destination,
            Some(canon_proj.join("build/wasm/functions/sub/helper.wasm"))
        );
        assert_ne!(plan_a.destination, plan_b.destination);

        std::env::set_var("EMET_TEST_LEAK", "should-not-leak");
        let active = Mutex::new(HashSet::new());
        let outcome = run_emet_wasm_with(
            &bin,
            &[ws],
            &reach,
            &a,
            Some(&proj),
            None,
            &plan_a.revision,
            false,
            &active,
        )
        .unwrap();
        std::env::remove_var("EMET_TEST_LEAK");

        match outcome {
            EmetWasmOutcome::Succeeded {
                destination,
                sha256,
                ..
            } => {
                assert_eq!(
                    destination,
                    canon_proj.join("build/wasm/functions/helper.wasm")
                );
                assert_eq!(sha256.len(), 64);
                let logged = fs::read_to_string(&log_file).unwrap();
                assert!(logged.contains(&format!(
                    "build {} --emit wasm --target wasm32-unknown-unknown",
                    Path::new("functions").join("helper.emet").display()
                )));
                assert!(logged.contains("EXT_VAR=\n"));
            }
            other => panic!("expected Succeeded, got {other:?}"),
        }
    }

    #[test]
    fn adr0252_i2_cancel_failure_and_moved_source_preserve_existing_output() {
        let dir = testdir::fresh("adr0252-i2");
        let ws = dir.join("ws");
        let proj = setup_project(&ws);
        let res = dir.join("resources");
        fs::create_dir_all(&res).unwrap();

        let target_file = proj.join("functions/helper.emet");
        let dest = proj.join("build/wasm/functions/helper.wasm");
        fs::create_dir_all(dest.parent().unwrap()).unwrap();
        let existing_bytes = b"\0asm\x01\0\0\0old-output";
        fs::write(&dest, existing_bytes).unwrap();

        let fail_script = "echo '{\"code\":\"E02001\",\"severity\":\"error\",\"message\":\"type mismatch\",\"span\":{\"file\":\"functions/helper.emet\",\"line\":2,\"column\":11,\"start\":35,\"end\":40}}' >&2\nexit 1\n";
        let (bin, _) = write_fake_emet(&res, fail_script);

        let reach = test_reach(&dir, &ws);
        let plan = plan_emet_wasm_with_roots(
            std::slice::from_ref(&ws),
            &reach,
            &target_file,
            Some(&proj),
            None,
        )
        .unwrap();
        assert!(plan.overwrite);

        let active = Mutex::new(HashSet::new());
        assert!(run_emet_wasm_with(
            &bin,
            std::slice::from_ref(&ws),
            &reach,
            &target_file,
            Some(&proj),
            None,
            &plan.revision,
            false,
            &active
        )
        .is_err());
        assert_eq!(fs::read(&dest).unwrap(), existing_bytes);

        let failed = run_emet_wasm_with(
            &bin,
            std::slice::from_ref(&ws),
            &reach,
            &target_file,
            Some(&proj),
            None,
            &plan.revision,
            true,
            &active,
        )
        .unwrap();
        assert!(matches!(failed, EmetWasmOutcome::Failed { .. }));
        assert_eq!(fs::read(&dest).unwrap(), existing_bytes);

        fs::write(&target_file, "add :: Int -> Int\nadd x = x\n").unwrap();
        assert!(run_emet_wasm_with(
            &bin,
            &[ws],
            &reach,
            &target_file,
            Some(&proj),
            None,
            &plan.revision,
            true,
            &active
        )
        .is_err());
        assert_eq!(fs::read(&dest).unwrap(), existing_bytes);
    }

    #[test]
    fn adr0252_a1_wasm_compares_success_hash_and_failure_diagnostic_location() {
        let dir = testdir::fresh("adr0252-a1");
        let ws = dir.join("ws");
        let proj = setup_project(&ws);
        let res = dir.join("resources");
        fs::create_dir_all(&res).unwrap();

        let ok_file = proj.join("functions/helper.emet");
        let bad_file = proj.join("other/helper.emet");
        let emet_script = r#"case "$2" in
  *other[/\\]helper.emet)
    echo '{"code":"E03001","severity":"error","message":"type mismatch","span":{"file":"other/helper.emet","line":2,"column":9,"start":30,"end":35}}' >&2
    exit 1
    ;;
  *)
    out=""
    prev=""
    for a in "$@"; do
      if [ "$prev" = "-o" ]; then out="$a"; fi
      prev="$a"
    done
    printf '\000asm\001\000\000\000\001\004\001\140\000\000' > "$out"
    ;;
esac
"#;
        let (bin, hash) = write_fake_emet(&res, emet_script);
        assert!(verify_bundled_emet(Some(&res), Some(&hash)).is_ok());

        let cli_out = dir.join("cli.wasm");
        let status = Command::new(&bin)
            .env_clear()
            .current_dir(&proj)
            .args([
                "build",
                "functions/helper.emet",
                "--emit",
                "wasm",
                "--target",
                "wasm32-unknown-unknown",
                "-o",
                cli_out.to_str().unwrap(),
            ])
            .status()
            .unwrap();
        assert!(status.success());
        let cli_hash = sha256::file_hex(&cli_out).unwrap();

        let reach = test_reach(&dir, &ws);
        let active = Mutex::new(HashSet::new());
        let plan_ok = plan_emet_wasm_with_roots(
            std::slice::from_ref(&ws),
            &reach,
            &ok_file,
            Some(&proj),
            None,
        )
        .unwrap();
        let res_ok = run_emet_wasm_with(
            &bin,
            std::slice::from_ref(&ws),
            &reach,
            &ok_file,
            Some(&proj),
            None,
            &plan_ok.revision,
            false,
            &active,
        )
        .unwrap();
        match res_ok {
            EmetWasmOutcome::Succeeded {
                sha256,
                destination,
                ..
            } => {
                assert_eq!(sha256, cli_hash);
                assert_eq!(fs::read(destination).unwrap(), fs::read(&cli_out).unwrap());
            }
            other => panic!("expected Succeeded, got {other:?}"),
        }

        let plan_bad = plan_emet_wasm_with_roots(
            std::slice::from_ref(&ws),
            &reach,
            &bad_file,
            Some(&proj),
            None,
        )
        .unwrap();
        let res_bad = run_emet_wasm_with(
            &bin,
            &[ws],
            &reach,
            &bad_file,
            Some(&proj),
            None,
            &plan_bad.revision,
            false,
            &active,
        )
        .unwrap();
        match res_bad {
            EmetWasmOutcome::Failed { diagnostics, .. } => {
                assert_eq!(diagnostics.len(), 1);
                assert_eq!(diagnostics[0].code, "E03001");
                assert_eq!(diagnostics[0].line, Some(2));
                assert_eq!(diagnostics[0].col, Some(9));
            }
            other => panic!("expected Failed, got {other:?}"),
        }
    }
}
