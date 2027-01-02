//! Emet REPL session management and IPC bridge (docs/adr/0068).
//! Maintains accepted declarations per `(window_label, session)` in Rust and
//! evaluates each request deterministically via `golem repl emet` without a shell.

use crate::web_path::{file_uri, web_path};
use crate::{lsp, messages, process};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const HISTORY_MAX_ENTRIES: usize = 20_000;
pub const HISTORY_FILE_NAME: &str = "emet-repl-history.jsonl";
pub const LSP_DIR_NAME: &str = "emet-repl-lsp";
pub const LSP_SERVER_ID_PREFIX: &str = "emet-repl-";
const MAX_SESSION_ID_LEN: usize = 64;

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct EvalRequest {
    pub session: String,
    pub sequence: u64,
    pub input: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", content = "text")]
pub enum ReplResponse {
    Continue,
    Value(String),
    Diagnostic(String),
    Unavailable(String),
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct StartStatus {
    pub ok: bool,
    pub golem_version: String,
    pub prelude_version: String,
    pub error: Option<String>,
    #[serde(default)]
    pub history: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct EvalOutcome {
    #[serde(flatten)]
    pub response: ReplResponse,
    pub declarations_changed: bool,
    pub declarations: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LspStartInfo {
    pub ok: bool,
    pub server_id: String,
    pub root_uri: String,
    pub doc_uri: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct ReplSession {
    pub declarations: Vec<String>,
    pub last_sequence: Option<u64>,
}

#[derive(Default)]
pub struct Sessions(pub Mutex<HashMap<String, ReplSession>>);

#[derive(Default)]
pub struct LspSessions(pub Mutex<HashMap<String, Vec<String>>>);

pub trait ReplRunner {
    fn check_versions(&self) -> Result<(String, String), String>;
    fn run_repl(&self, stdin_text: &str) -> Result<process::Out, String>;
}

pub struct GolemRunner<'a> {
    golem_path: &'a Path,
    cwd: PathBuf,
}

impl<'a> GolemRunner<'a> {
    /// Runs golem in the temporary folder of the system: the REPL belongs to no project
    /// (docs/adr/0341).
    pub fn new(golem_path: &'a Path) -> Self {
        Self {
            golem_path,
            cwd: std::env::temp_dir(),
        }
    }
}

impl<'a> ReplRunner for GolemRunner<'a> {
    fn check_versions(&self) -> Result<(String, String), String> {
        let ver_out = process::run(self.golem_path, &self.cwd, &["--version".to_string()])?;
        if ver_out.code != 0 {
            let detail = ver_out.stderr.trim();
            return Err(if detail.is_empty() {
                format!(
                    "error[A19037]: Golem の版を確かめられないため、Emet REPL を始められませんでした（golem --version、終了コード {}）。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてから、「再試行」を押してください",
                    ver_out.code
                )
            } else {
                messages::with_cause("error[A19038]: golem --version が失敗したため、Emet REPL を始められませんでした。設定の「Golem・shem・ktav・Sofel」で Golem を確かめてから、「再試行」を押してください", detail)
            });
        }
        let golem_version = ver_out.stdout.trim().to_string();
        let repl_out = process::run_input(
            self.golem_path,
            &self.cwd,
            &["repl".to_string(), "emet".to_string()],
            "",
        )?;
        if repl_out.code != 0 || !repl_out.stderr.trim().is_empty() {
            let detail = repl_out.stderr.trim();
            return Err(if detail.is_empty() {
                format!(
                    "error[A19039]: GolemPrelude を読み込めないため、Emet REPL を始められませんでした（終了コード {}）。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてから、「再試行」を押してください",
                    repl_out.code
                )
            } else {
                messages::with_cause("error[A19040]: GolemPrelude を読み込めないため、Emet REPL を始められませんでした。設定の「Golem・shem・ktav・Sofel」で Golem の版を確かめてから、「再試行」を押してください", detail)
            });
        }
        let prelude_version = if golem_version.is_empty() {
            "GolemPrelude".to_string()
        } else {
            format!("GolemPrelude ({golem_version})")
        };
        Ok((golem_version, prelude_version))
    }

    fn run_repl(&self, stdin_text: &str) -> Result<process::Out, String> {
        process::run_input(
            self.golem_path,
            &self.cwd,
            &["repl".to_string(), "emet".to_string()],
            stdin_text,
        )
    }
}

pub fn session_key(window_label: &str, session: &str) -> String {
    format!("{window_label}::{session}")
}

fn parse_diag_line(line: &str) -> Option<(&str, usize, usize)> {
    let (code, rest) = line.split_once(' ')?;
    let bracket_start = rest.strip_prefix('[')?;
    let (span, _) = bracket_start.split_once("):")?;
    let (start_s, end_s) = span.split_once(',')?;
    let start = start_s.trim().parse::<usize>().ok()?;
    let end = end_s.trim().parse::<usize>().ok()?;
    Some((code, start, end))
}

fn has_equation_line(input: &str) -> bool {
    input.lines().any(|line| {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("--") || trimmed.contains("::") {
            return false;
        }
        trimmed.contains('=')
    })
}

fn is_signature_line(line: &str) -> bool {
    if line.starts_with(|c: char| c.is_whitespace()) {
        return false;
    }
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with("--") {
        return false;
    }
    let Some((lhs, rhs)) = trimmed.split_once("::") else {
        return false;
    };
    let ident = lhs.trim_end();
    if ident.is_empty() {
        return false;
    }
    let mut chars = ident.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_alphabetic() || first == '_') {
        return false;
    }
    if !chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '\'') {
        return false;
    }
    // Require whitespace after `::` (or EOL) so qualified names like `inline::text "hi"`
    // are never mistaken for type signatures.
    rhs.is_empty() || rhs.starts_with(char::is_whitespace)
}

fn is_signature_only(input: &str) -> bool {
    !has_equation_line(input) && input.lines().any(is_signature_line)
}

/// Whether every diagnostic says that the input ended too early. Golem wrote E01100 and
/// E01101 for that before it took the parser of Emet, which writes `emet/E01009`.
fn is_continue(input: &str, stderr: &str) -> bool {
    let lines: Vec<&str> = stderr
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return false;
    }
    let parsed: Vec<(&str, usize, usize)> = match lines.iter().map(|l| parse_diag_line(l)).collect()
    {
        Some(v) => v,
        None => return false,
    };
    let len_full = input.len();
    let len_trimmed = input.trim_end_matches('\n').len();
    let at_end = parsed.iter().all(|(code, start, end)| {
        matches!(*code, "E01100" | "E01101" | "emet/E01009")
            && start == end
            && (*start == len_full || *start == len_trimmed)
    });
    if at_end {
        return true;
    }
    parsed.iter().all(|(code, _, _)| *code == "E02111") && !has_equation_line(input)
}

pub fn load_history_from(path: &Path, max_entries: usize) -> Vec<String> {
    if max_entries == 0 {
        return Vec::new();
    }
    let file = match fs::File::open(path) {
        Ok(f) => f,
        Err(_) => return Vec::new(),
    };
    let reader = BufReader::new(file);
    let mut entries = VecDeque::with_capacity(max_entries.min(1024));
    for line in reader.lines().map_while(Result::ok) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(entry) = serde_json::from_str::<String>(trimmed) {
            if entry.trim().is_empty() {
                continue;
            }
            if entries.len() == max_entries {
                entries.pop_front();
            }
            entries.push_back(entry);
        }
    }
    Vec::from(entries)
}

// ADR 0189: no error texts of the screen in this item
fn count_lines(path: &Path) -> Result<usize, String> {
    let mut file =
        fs::File::open(path).map_err(|e| format!("履歴ファイルを開けませんでした: {e}"))?;
    let mut buf = [0u8; 65_536];
    let mut count = 0usize;
    let mut last_byte = b'\n';
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("履歴ファイルの読み込みに失敗しました: {e}"))?;
        if n == 0 {
            break;
        }
        count += buf[..n].iter().filter(|&&b| b == b'\n').count();
        last_byte = buf[n - 1];
    }
    if last_byte != b'\n' {
        count += 1;
    }
    Ok(count)
}

// ADR 0189: no error texts of the screen in this item
pub fn append_history_to(path: &Path, input: &str, max_entries: usize) -> Result<(), String> {
    if input.trim().is_empty() || max_entries == 0 {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("履歴フォルダを作成できませんでした: {e}"))?;
        }
    }
    let encoded =
        serde_json::to_string(input).map_err(|e| format!("履歴の変換に失敗しました: {e}"))?;
    {
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map_err(|e| format!("履歴ファイルを開けませんでした: {e}"))?;
        writeln!(file, "{encoded}").map_err(|e| format!("履歴の書き込みに失敗しました: {e}"))?;
        file.flush()
            .map_err(|e| format!("履歴の保存に失敗しました: {e}"))?;
    }

    if count_lines(path)? > max_entries {
        let kept = load_history_from(path, max_entries);
        let tmp_path = path.with_extension("jsonl.tmp");
        {
            let tmp_file = fs::File::create(&tmp_path)
                .map_err(|e| format!("一時履歴ファイルを作成できませんでした: {e}"))?;
            let mut writer = BufWriter::new(tmp_file);
            for entry in kept {
                let line = serde_json::to_string(&entry)
                    .map_err(|e| format!("履歴の変換に失敗しました: {e}"))?;
                writeln!(writer, "{line}")
                    .map_err(|e| format!("履歴の書き込みに失敗しました: {e}"))?;
            }
            writer
                .flush()
                .map_err(|e| format!("履歴の保存に失敗しました: {e}"))?;
        }
        if let Err(e) = fs::rename(&tmp_path, path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("履歴ファイルの更新に失敗しました: {e}"));
        }
    }

    Ok(())
}

pub fn start_or_reset(
    sessions: &Sessions,
    window_label: &str,
    session: &str,
    runner: Result<&dyn ReplRunner, String>,
    history_path: Option<&Path>,
) -> StartStatus {
    let key = session_key(window_label, session);
    if let Ok(mut map) = sessions.0.lock() {
        map.insert(key, ReplSession::default());
    }
    let history = history_path
        .map(|p| load_history_from(p, HISTORY_MAX_ENTRIES))
        .unwrap_or_default();
    let runner = match runner {
        Ok(r) => r,
        Err(err) => {
            return StartStatus {
                ok: false,
                golem_version: String::new(),
                prelude_version: String::new(),
                error: Some(err),
                history,
            };
        }
    };
    match runner.check_versions() {
        Ok((golem_version, prelude_version)) => StartStatus {
            ok: true,
            golem_version,
            prelude_version,
            error: None,
            history,
        },
        Err(err) => StartStatus {
            ok: false,
            golem_version: String::new(),
            prelude_version: String::new(),
            error: Some(err),
            history,
        },
    }
}

#[cfg(test)]
pub fn eval_request(
    sessions: &Sessions,
    window_label: &str,
    request: &EvalRequest,
    runner: Result<&dyn ReplRunner, String>,
) -> ReplResponse {
    eval_request_with_declarations(sessions, window_label, request, runner).response
}

pub fn eval_request_with_declarations(
    sessions: &Sessions,
    window_label: &str,
    request: &EvalRequest,
    runner: Result<&dyn ReplRunner, String>,
) -> EvalOutcome {
    let key = session_key(window_label, &request.session);
    let current_decls = || -> Vec<String> {
        sessions
            .0
            .lock()
            .ok()
            .and_then(|m| m.get(&key).map(|e| e.declarations.clone()))
            .unwrap_or_default()
    };
    // I1: blank or whitespace-only input does not change history or evaluator state
    if request.input.trim().is_empty() {
        return EvalOutcome {
            response: ReplResponse::Value(String::new()),
            declarations_changed: false,
            declarations: current_decls(),
        };
    }
    let runner = match runner {
        Ok(r) => r,
        Err(err) => {
            return EvalOutcome {
                response: ReplResponse::Unavailable(err),
                declarations_changed: false,
                declarations: current_decls(),
            };
        }
    };
    let mut map = match sessions.0.lock() {
        Ok(m) => m,
        Err(e) => {
            return EvalOutcome {
                response: ReplResponse::Unavailable(messages::locked(e)),
                declarations_changed: false,
                declarations: Vec::new(),
            };
        }
    };
    let entry = map.entry(key).or_default();
    let before_len = entry.declarations.len();
    let stdin_text = if entry.declarations.is_empty() {
        request.input.clone()
    } else {
        format!("{}\n\n{}", entry.declarations.join("\n\n"), request.input)
    };
    let out = match runner.run_repl(&stdin_text) {
        Ok(o) => o,
        Err(err) => {
            return EvalOutcome {
                response: ReplResponse::Unavailable(err),
                declarations_changed: false,
                declarations: entry.declarations.clone(),
            };
        }
    };
    let response = if out.code == 0 && out.stderr.trim().is_empty() {
        entry.last_sequence = Some(request.sequence);
        let trimmed_out = out.stdout.trim_end_matches(&['\r', '\n'][..]);
        if trimmed_out.is_empty() {
            if is_signature_only(&request.input) {
                ReplResponse::Continue
            } else {
                entry.declarations.push(request.input.clone());
                ReplResponse::Value("定義しました".to_string()) // ADR 0189: not an error text
            }
        } else {
            ReplResponse::Value(trimmed_out.to_string())
        }
    } else if is_continue(&request.input, &out.stderr) {
        ReplResponse::Continue
    } else {
        let diag = out.stderr.trim_end();
        let msg = if diag.is_empty() {
            format!("error[A19041]: Golem が理由を出さずに終わったため、評価できませんでした（終了コード {}）。入力を確かめて、もう一度入力してください", out.code)
        } else {
            diag.to_string()
        };
        ReplResponse::Diagnostic(msg)
    };
    EvalOutcome {
        response,
        declarations_changed: entry.declarations.len() != before_len,
        declarations: entry.declarations.clone(),
    }
}

pub fn lsp_session_dir(cache_root: &Path) -> PathBuf {
    cache_root.join(LSP_DIR_NAME)
}

// ADR 0189: no error texts of the screen in this item
pub fn validate_session_id(session_id: &str) -> Result<&str, String> {
    if session_id.is_empty() || session_id.len() > MAX_SESSION_ID_LEN {
        return Err(messages::internal(
            "Emet REPL LSP のセッション ID が不正です",
        ));
    }
    if !session_id
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(messages::internal(
            "Emet REPL LSP のセッション ID に使えない文字が含まれています",
        ));
    }
    Ok(session_id)
}

pub fn lsp_server_id(session_id: &str) -> Result<String, String> {
    Ok(format!(
        "{LSP_SERVER_ID_PREFIX}{}",
        validate_session_id(session_id)?
    ))
}

fn percent_encode_segment(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for byte in segment.bytes() {
        let unreserved = byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            );
        if unreserved {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

pub fn file_uri_of(path: &Path) -> String {
    // the screen's form is the URI's too; a path without one stays as the OS wrote it (docs/adr/0334)
    let path = web_path(path).unwrap_or_else(|| path.to_string_lossy().into_owned());
    file_uri(&path, percent_encode_segment)
}

pub fn lsp_document_uri(dir: &Path, session_id: &str) -> Result<String, String> {
    let id = validate_session_id(session_id)?;
    let doc_path = dir.join(format!("session-{id}.emet"));
    Ok(file_uri_of(&doc_path))
}

// ADR 0189: no error texts of the screen in this item
pub fn prepare_lsp_dir(cache_root: &Path) -> Result<PathBuf, String> {
    let dir = lsp_session_dir(cache_root);
    fs::create_dir_all(&dir).map_err(|e| {
        messages::with_cause("Emet REPL LSP 用の作業フォルダを作成できませんでした", e)
    })?;
    dir.canonicalize().map_err(|e| {
        messages::with_cause("Emet REPL LSP 用の作業フォルダを解決できませんでした", e)
    })
}

pub fn register_lsp_server(lsp_sessions: &LspSessions, window_label: &str, server_id: &str) {
    if let Ok(mut map) = lsp_sessions.0.lock() {
        let ids = map.entry(window_label.to_owned()).or_default();
        if !ids.iter().any(|existing| existing == server_id) {
            ids.push(server_id.to_owned());
        }
    }
}

pub fn forget_lsp_server(lsp_sessions: &LspSessions, window_label: &str, server_id: &str) {
    if let Ok(mut map) = lsp_sessions.0.lock() {
        if let Some(ids) = map.get_mut(window_label) {
            ids.retain(|id| id != server_id);
            if ids.is_empty() {
                map.remove(window_label);
            }
        }
    }
}

pub fn take_window_lsp_servers(lsp_sessions: &LspSessions, window_label: &str) -> Vec<String> {
    lsp_sessions
        .0
        .lock()
        .ok()
        .and_then(|mut map| map.remove(window_label))
        .unwrap_or_default()
}

pub struct LspLaunch<'a> {
    pub program: Result<PathBuf, String>,
    pub args: &'a [&'a str],
}

pub fn start_lsp_server(
    servers: &lsp::Servers,
    lsp_sessions: &LspSessions,
    window_label: &str,
    cache_root: &Path,
    session_id: &str,
    launch: LspLaunch<'_>,
    events: (
        impl Fn(String) + Send + 'static,
        impl FnOnce() + Send + 'static,
    ),
) -> LspStartInfo {
    let server_id = match lsp_server_id(session_id) {
        Ok(id) => id,
        Err(err) => {
            return LspStartInfo {
                ok: false,
                server_id: String::new(),
                root_uri: String::new(),
                doc_uri: String::new(),
                error: Some(err),
            };
        }
    };
    let dir = match prepare_lsp_dir(cache_root) {
        Ok(d) => d,
        Err(err) => {
            return LspStartInfo {
                ok: false,
                server_id,
                root_uri: String::new(),
                doc_uri: String::new(),
                error: Some(err),
            };
        }
    };
    let root_uri = file_uri_of(&dir);
    let doc_uri = match lsp_document_uri(&dir, session_id) {
        Ok(u) => u,
        Err(err) => {
            return LspStartInfo {
                ok: false,
                server_id,
                root_uri,
                doc_uri: String::new(),
                error: Some(err),
            };
        }
    };
    let program = match launch.program {
        Ok(p) => p,
        Err(err) => {
            return LspStartInfo {
                ok: false,
                server_id,
                root_uri,
                doc_uri,
                error: Some(err),
            };
        }
    };
    match servers.start(&server_id, &program, launch.args, &dir, true, events) {
        Ok(()) => {
            register_lsp_server(lsp_sessions, window_label, &server_id);
            LspStartInfo {
                ok: true,
                server_id,
                root_uri,
                doc_uri,
                error: None,
            }
        }
        Err(err) => LspStartInfo {
            ok: false,
            server_id,
            root_uri,
            doc_uri,
            error: Some(err),
        },
    }
}

pub fn close_window_sessions(sessions: &Sessions, window_label: &str) {
    let prefix = format!("{window_label}::");
    if let Ok(mut map) = sessions.0.lock() {
        map.retain(|k, _| !k.starts_with(&prefix));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    type ReplHandler = Box<dyn Fn(&str) -> Result<process::Out, String>>;

    struct FakeRunner {
        versions: Result<(String, String), String>,
        calls: RefCell<Vec<String>>,
        handler: ReplHandler,
    }

    impl FakeRunner {
        fn new<F>(versions: Result<(String, String), String>, handler: F) -> Self
        where
            F: Fn(&str) -> Result<process::Out, String> + 'static,
        {
            Self {
                versions,
                calls: RefCell::new(Vec::new()),
                handler: Box::new(handler),
            }
        }
    }

    impl ReplRunner for FakeRunner {
        fn check_versions(&self) -> Result<(String, String), String> {
            self.versions.clone()
        }

        fn run_repl(&self, stdin_text: &str) -> Result<process::Out, String> {
            self.calls.borrow_mut().push(stdin_text.to_string());
            (self.handler)(stdin_text)
        }
    }

    #[test]
    fn startup_and_reset_require_golem_prelude_and_report_versions() {
        let sessions = Sessions::default();
        let ok_runner = FakeRunner::new(
            Ok(("golem 0.1.0-rc4".into(), "GolemPrelude 0.1.0-rc4".into())),
            |_| {
                Ok(process::Out {
                    code: 0,
                    stdout: String::new(),
                    stderr: String::new(),
                })
            },
        );
        let status = start_or_reset(&sessions, "main", "default", Ok(&ok_runner), None);
        assert!(status.ok);
        assert_eq!(status.golem_version, "golem 0.1.0-rc4");
        assert_eq!(status.prelude_version, "GolemPrelude 0.1.0-rc4");
        assert!(status.error.is_none());

        let missing_prelude = FakeRunner::new(
            Err("GolemPrelude が読み込めません: E02100".into()),
            |_| unreachable!(),
        );
        let failed = start_or_reset(&sessions, "main", "default", Ok(&missing_prelude), None);
        assert!(!failed.ok);
        assert!(failed
            .error
            .as_deref()
            .unwrap_or("")
            .contains("GolemPrelude"));
    }

    #[test]
    fn adr0068_i1_i2_i3_i4_i5_i6_a1_cases() {
        let sessions = Sessions::default();
        let runner = FakeRunner::new(
            Ok(("golem 0.1.0".into(), "GolemPrelude 0.1.0".into())),
            |stdin_text| {
                let has_double_def = stdin_text.contains("double :: Int -> Int\ndouble x = x * 2");
                let tail = stdin_text.rsplit("\n\n").next().unwrap_or(stdin_text);
                if tail == "1 + 2" {
                    Ok(process::Out {
                        code: 0,
                        stdout: "3\n".into(),
                        stderr: String::new(),
                    })
                } else if tail == "double :: Int -> Int" {
                    Ok(process::Out {
                        code: 1,
                        stdout: String::new(),
                        stderr: "E02111 [0,6): 関数 double の等式がありません\n".into(),
                    })
                } else if tail == "double :: Int -> Int\ndouble x = x * 2" {
                    Ok(process::Out {
                        code: 0,
                        stdout: String::new(),
                        stderr: String::new(),
                    })
                } else if tail == "1 +" {
                    Ok(process::Out {
                        code: 1,
                        stdout: String::new(),
                        stderr: "E01100 [3,3): 構文の誤りです\n".into(),
                    })
                } else if tail == "bad +" {
                    Ok(process::Out {
                        code: 1,
                        stdout: String::new(),
                        stderr: "E01100 [4,5): 構文の誤りです\n".into(),
                    })
                } else if tail == "double 21" && has_double_def {
                    Ok(process::Out {
                        code: 0,
                        stdout: "42\n".into(),
                        stderr: String::new(),
                    })
                } else {
                    Ok(process::Out {
                        code: 1,
                        stdout: String::new(),
                        stderr: format!("E02100 [0,1): 未定義の名前: {tail}\n"),
                    })
                }
            },
        );

        let started = start_or_reset(&sessions, "main", "default", Ok(&runner), None);
        assert!(started.ok);

        // I1: blank / whitespace-only input does not call evaluator or change state
        let blank = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 1,
                input: "   \n\t ".into(),
            },
            Ok(&runner),
        );
        assert_eq!(blank, ReplResponse::Value(String::new()));
        assert_eq!(runner.calls.borrow().len(), 0);

        // I2: single-line complete expression
        let single = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 2,
                input: "1 + 2".into(),
            },
            Ok(&runner),
        );
        assert_eq!(single, ReplResponse::Value("3".into()));

        // I4: incomplete declaration returns Continue, then complete multi-line evaluates once
        let incomplete_decl = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 3,
                input: "double :: Int -> Int".into(),
            },
            Ok(&runner),
        );
        assert_eq!(incomplete_decl, ReplResponse::Continue);

        let incomplete_expr = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 4,
                input: "1 +".into(),
            },
            Ok(&runner),
        );
        assert_eq!(incomplete_expr, ReplResponse::Continue);

        let complete_decl = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 5,
                input: "double :: Int -> Int\ndouble x = x * 2".into(),
            },
            Ok(&runner),
        );
        assert_eq!(complete_decl, ReplResponse::Value("定義しました".into()));

        // I3: diagnostic error does not lose prior definitions
        let err = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 6,
                input: "bad +".into(),
            },
            Ok(&runner),
        );
        assert!(matches!(err, ReplResponse::Diagnostic(ref msg) if msg.contains("E01100")));

        // A1 & I3: prior multi-line definition remains usable after error
        let after_err = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 7,
                input: "double 21".into(),
            },
            Ok(&runner),
        );
        assert_eq!(after_err, ReplResponse::Value("42".into()));

        // Unavailable evaluator returns Unavailable(reason)
        let unavailable = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 8,
                input: "1 + 2".into(),
            },
            Err("golem が見つかりません".into()),
        );
        assert_eq!(
            unavailable,
            ReplResponse::Unavailable("golem が見つかりません".into())
        );

        // Window close terminates sessions for that window only
        let other = start_or_reset(&sessions, "other", "default", Ok(&runner), None);
        assert!(other.ok);
        close_window_sessions(&sessions, "main");
        let map = sessions.0.lock().unwrap();
        assert!(!map.contains_key(&session_key("main", "default")));
        assert!(map.contains_key(&session_key("other", "default")));
    }

    #[test]
    fn adr0341_i6_golem_runs_in_the_temporary_folder_of_the_system() {
        let runner = GolemRunner::new(Path::new("golem"));
        assert_eq!(runner.cwd, std::env::temp_dir());
    }

    #[test]
    fn adr0068_i4_reads_the_end_of_input_codes_of_the_emet_parser() {
        // stderr of `golem repl emet` at golem f3db21c3
        let diag = |at: usize| {
            format!(
                "emet/E01009 [{at},{at}): syntax error\nemet/E01009 [{at},{at}): unexpected trailing tokens on declaration line\n"
            )
        };
        for input in ["1 +", "1 +\n", "1 +\n  2 *", "f ::", "[1, 2", "f (1 + 2"] {
            let at = input.trim_end_matches('\n').len();
            assert!(is_continue(input, &diag(at)), "{input:?}");
        }
        assert!(is_continue("(1 +", &diag(4).repeat(2)));

        // An error before the end of the input is not unfinished input.
        assert!(!is_continue("1 + )", &diag(4)));
        assert!(!is_continue("$", &diag(0)));
        // Nor is an error at the end that follows another one.
        assert!(!is_continue(
            "1 + あ",
            &format!("emet/E01009 [4,4): unexpected character `あ`\n{}", diag(7))
        ));
        assert!(!is_continue(
            "\"abc",
            &format!(
                "emet/E01002 [0,0): unterminated string literal before end of line\n{}",
                diag(4)
            )
        ));
    }

    #[test]
    fn real_golem_repl_emet_integration_when_installed() {
        let golem = Path::new("/Users/tett23/.local/bin/golem");
        if !golem.exists() {
            return;
        }
        let runner = GolemRunner::new(golem);
        let sessions = Sessions::default();
        let started = start_or_reset(&sessions, "main", "default", Ok(&runner), None);
        assert!(started.ok, "start failed: {:?}", started.error);
        assert!(!started.golem_version.is_empty());

        let expr = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 1,
                input: "1 + 2".into(),
            },
            Ok(&runner),
        );
        assert_eq!(expr, ReplResponse::Value("3".into()));

        let cont = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 2,
                input: "1 +".into(),
            },
            Ok(&runner),
        );
        assert_eq!(cont, ReplResponse::Continue);

        let decl = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 3,
                input: "f :: Int -> Int\nf x = x + 1".into(),
            },
            Ok(&runner),
        );
        assert_eq!(decl, ReplResponse::Value("定義しました".into()));

        let call = eval_request(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 4,
                input: "f 41".into(),
            },
            Ok(&runner),
        );
        assert_eq!(call, ReplResponse::Value("42".into()));
    }

    fn temp_history_path(name: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir()
            .join(format!("aleph-emet-repl-test-{name}-{nanos}"))
            .join("emet-repl-history.jsonl")
    }

    #[test]
    fn adr0308_i1_history_caps_at_20000_dropping_oldest() {
        let path = temp_history_path("i1");
        let dir = path.parent().unwrap().to_path_buf();
        fs::create_dir_all(&dir).unwrap();
        {
            let file = fs::File::create(&path).unwrap();
            let mut writer = BufWriter::new(file);
            for i in 0..19_995 {
                writeln!(writer, "\"expr_{i}\"").unwrap();
            }
            writer.flush().unwrap();
        }
        for i in 19_995..20_005 {
            append_history_to(&path, &format!("expr_{i}"), HISTORY_MAX_ENTRIES).unwrap();
        }
        let loaded = load_history_from(&path, HISTORY_MAX_ENTRIES);
        assert_eq!(loaded.len(), 20_000);
        assert_eq!(loaded.first().map(String::as_str), Some("expr_5"));
        assert_eq!(loaded.last().map(String::as_str), Some("expr_20004"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn adr0308_i2_history_preserves_multiline_and_skips_blank() {
        let path = temp_history_path("i2");
        let dir = path.parent().unwrap().to_path_buf();
        let multiline = "double :: Int -> Int\ndouble x = x * 2";
        append_history_to(&path, "   \n\t ", HISTORY_MAX_ENTRIES).unwrap();
        append_history_to(&path, multiline, HISTORY_MAX_ENTRIES).unwrap();
        append_history_to(&path, "double 21", HISTORY_MAX_ENTRIES).unwrap();

        let loaded = load_history_from(&path, HISTORY_MAX_ENTRIES);
        assert_eq!(loaded, vec![multiline.to_string(), "double 21".to_string()]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn adr0308_i3_history_ignores_corrupt_lines_and_missing_file() {
        let path = temp_history_path("i3");
        let dir = path.parent().unwrap().to_path_buf();
        assert!(load_history_from(&path, HISTORY_MAX_ENTRIES).is_empty());

        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&path, "\"1 + 2\"\n{corrupt json\n\n12345\n\"double 21\"\n").unwrap();
        let loaded = load_history_from(&path, HISTORY_MAX_ENTRIES);
        assert_eq!(loaded, vec!["1 + 2".to_string(), "double 21".to_string()]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn adr0316_i1_lsp_dir_and_uri_write_no_files_and_start_temporary_server() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let cache_root = std::env::temp_dir().join(format!("aleph-adr0316-cache 日本語-{nanos}"));
        let servers = lsp::Servers::default();
        let lsp_sessions = LspSessions::default();

        assert!(validate_session_id("").is_err());
        assert!(validate_session_id("../escape").is_err());
        assert!(validate_session_id("a/b").is_err());
        assert_eq!(validate_session_id("abc-123_XYZ").unwrap(), "abc-123_XYZ");

        let (etx, erx) = std::sync::mpsc::channel();
        let info = start_lsp_server(
            &servers,
            &lsp_sessions,
            "main",
            &cache_root,
            "sess-1",
            LspLaunch {
                program: Ok(crate::platform::testkit::cat()),
                args: &[],
            },
            (
                |_| {},
                move || {
                    let _ = etx.send(());
                },
            ),
        );
        assert!(info.ok, "unexpected error: {:?}", info.error);
        assert_eq!(info.server_id, "emet-repl-sess-1");
        assert!(info.doc_uri.starts_with("file://"));
        assert!(info.doc_uri.ends_with("/session-sess-1.emet"));
        assert!(info.doc_uri.contains("%20"));

        let dir = lsp_session_dir(&cache_root);
        let entries: Vec<_> = fs::read_dir(&dir).unwrap().collect();
        assert!(
            entries.is_empty(),
            "LSP dir must stay empty (no .emet or manifest.toml)"
        );

        let ids = take_window_lsp_servers(&lsp_sessions, "main");
        assert_eq!(ids, vec!["emet-repl-sess-1".to_string()]);
        for id in ids {
            servers.stop(&id).unwrap();
        }
        erx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
        let _ = fs::remove_dir_all(&cache_root);
    }

    #[test]
    fn adr0316_i1_eval_outcome_reports_declarations_changed_explicitly() {
        let sessions = Sessions::default();
        let runner = FakeRunner::new(
            Ok(("golem 0.1.0-rc4".into(), "GolemPrelude".into())),
            |stdin_text| {
                let tail = stdin_text.rsplit("\n\n").next().unwrap_or(stdin_text);
                if tail == "double x = x * 2" {
                    Ok(process::Out {
                        code: 0,
                        stdout: String::new(),
                        stderr: String::new(),
                    })
                } else if tail == "1 +" {
                    Ok(process::Out {
                        code: 1,
                        stdout: String::new(),
                        stderr: "E01100 [3,3): 構文の誤りです\n".into(),
                    })
                } else if tail == "bad" {
                    Ok(process::Out {
                        code: 1,
                        stdout: String::new(),
                        stderr: "E02100 [0,3): 未定義\n".into(),
                    })
                } else {
                    Ok(process::Out {
                        code: 0,
                        stdout: "定義しました\n".into(),
                        stderr: String::new(),
                    })
                }
            },
        );
        start_or_reset(&sessions, "main", "default", Ok(&runner), None);

        // Even if stdout literally prints "定義しました", declarations_changed is false
        let expr = eval_request_with_declarations(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 1,
                input: "\"定義しました\"".into(),
            },
            Ok(&runner),
        );
        assert!(!expr.declarations_changed);
        assert!(expr.declarations.is_empty());

        let decl = eval_request_with_declarations(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 2,
                input: "double x = x * 2".into(),
            },
            Ok(&runner),
        );
        assert!(decl.declarations_changed);
        assert_eq!(decl.declarations, vec!["double x = x * 2".to_string()]);
        let json = serde_json::to_value(&decl).unwrap();
        assert_eq!(json["kind"], "Value");
        assert_eq!(json["text"], "定義しました");
        assert_eq!(json["declarations_changed"], true);

        let cont = eval_request_with_declarations(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 3,
                input: "1 +".into(),
            },
            Ok(&runner),
        );
        assert!(!cont.declarations_changed);
        assert_eq!(cont.declarations.len(), 1);

        let err = eval_request_with_declarations(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 4,
                input: "bad".into(),
            },
            Ok(&runner),
        );
        assert!(!err.declarations_changed);
        assert_eq!(err.declarations.len(), 1);
    }

    #[test]
    fn adr0316_i9_start_lsp_server_reports_failure_without_creating_files() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let cache_root = std::env::temp_dir().join(format!("aleph-adr0316-miss-{nanos}"));
        let servers = lsp::Servers::default();
        let lsp_sessions = LspSessions::default();

        let info = start_lsp_server(
            &servers,
            &lsp_sessions,
            "main",
            &cache_root,
            "sess-miss",
            LspLaunch {
                program: Err("golem が見つかりません".into()),
                args: &["lsp"],
            },
            (|_| {}, || {}),
        );
        assert!(!info.ok);
        assert!(info.error.as_deref().unwrap_or("").contains("golem"));
        assert!(take_window_lsp_servers(&lsp_sessions, "main").is_empty());

        let dir = lsp_session_dir(&cache_root);
        let entries: Vec<_> = fs::read_dir(&dir).unwrap().collect();
        assert!(entries.is_empty());
        let _ = fs::remove_dir_all(&cache_root);
    }

    #[test]
    fn adr0068_i4_signature_only_keeps_continue_state_without_committing() {
        let runner = FakeRunner::new(Ok(("golem 0.1.0".into(), "GolemPrelude".into())), |stdin| {
            if stdin.contains("f a b = a + b") && !stdin.ends_with("\n\nf 1 2") {
                Ok(process::Out {
                    code: 0,
                    stdout: String::new(),
                    stderr: String::new(),
                })
            } else if stdin.trim() == "f 1 2" || stdin.ends_with("\n\nf 1 2") {
                Ok(process::Out {
                    code: 0,
                    stdout: "3\n".into(),
                    stderr: String::new(),
                })
            } else {
                // Matches real golem repl emet returning exit 0 with empty stdout/stderr on bare signature
                Ok(process::Out {
                    code: 0,
                    stdout: String::new(),
                    stderr: String::new(),
                })
            }
        });
        let sessions = Sessions::default();
        start_or_reset(&sessions, "main", "default", Ok(&runner), None);

        let sig = eval_request_with_declarations(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 1,
                input: "f :: Nat -> Nat -> Nat".into(),
            },
            Ok(&runner),
        );
        assert_eq!(sig.response, ReplResponse::Continue);
        assert!(!sig.declarations_changed);
        assert!(sig.declarations.is_empty());

        let complete = eval_request_with_declarations(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 2,
                input: "f :: Nat -> Nat -> Nat\nf a b = a + b".into(),
            },
            Ok(&runner),
        );
        assert_eq!(
            complete.response,
            ReplResponse::Value("定義しました".into())
        );
        assert!(complete.declarations_changed);
        assert_eq!(
            complete.declarations,
            vec!["f :: Nat -> Nat -> Nat\nf a b = a + b"]
        );

        let val = eval_request_with_declarations(
            &sessions,
            "main",
            &EvalRequest {
                session: "default".into(),
                sequence: 3,
                input: "f 1 2".into(),
            },
            Ok(&runner),
        );
        assert_eq!(val.response, ReplResponse::Value("3".into()));

        assert!(!is_signature_only("inline::text \"hi\""));
        assert!(!is_signature_only("file::read \"x\""));
        assert!(is_signature_only("f :: Nat -> Nat -> Nat"));
        assert!(!is_signature_only("f :: Nat -> Nat -> Nat\nf a b = a + b"));
    }
}
