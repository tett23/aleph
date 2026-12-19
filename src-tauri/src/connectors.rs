//! The assistant's connectors to the writer's Claude Code, Codex, and Gemini
//! (docs/adr/0081, docs/adr/0310, コネクタ): finding `claude`, `codex`, and
//! `gemini`, running them without a terminal on the request, calling the
//! official Gemini API through `/usr/bin/curl`, and asking the local connector
//! again once when they fail. A connector the writer has not approved is never
//! started.

use crate::llama::{Message, Role};
use crate::process::{Place, Roots};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// How long external connectors may take to answer (docs/adr/0081, docs/adr/0310).
pub const TIMEOUT: Duration = Duration::from_secs(120);
/// How long the login shell may take to tell where a CLI is.
pub const SHELL_TIMEOUT: Duration = Duration::from_secs(10);
/// The system curl binary used for the Gemini API mode (docs/adr/0310).
pub const CURL_PATH: &str = "/usr/bin/curl";
/// The default Gemini model ID when `geminiModel` is unset or empty (docs/adr/0310).
pub const DEFAULT_GEMINI_MODEL: &str = "gemini-2.5-flash";
// ADR 0189: not an error text
const GEMINI_CLI_PROMPT: &str = "標準入力の指示と対象に従い、JSON だけで答えてください。";

/// The fixed places searched after the setting and before the login shell's
/// PATH: ~/.local/bin, then Homebrew (docs/adr/0081).
pub const ORDER: [Place; 2] = [Place::LocalBin, Place::Homebrew];

/// A connector the request goes to (docs/adr/0081, docs/adr/0310).
#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Connector {
    Local,
    Claude,
    Codex,
    Gemini,
}

impl Connector {
    pub fn id(self) -> &'static str {
        match self {
            Connector::Local => "local",
            Connector::Claude => "claude",
            Connector::Codex => "codex",
            Connector::Gemini => "gemini",
        }
    }

    /// The program the connector runs; none for the local connector.
    pub fn program(self) -> Option<&'static str> {
        match self {
            Connector::Local => None,
            Connector::Claude => Some("claude"),
            Connector::Codex => Some("codex"),
            Connector::Gemini => Some("gemini"),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            // ADR 0189: not an error text
            Connector::Local => "ローカル",
            Connector::Claude => "Claude Code",
            Connector::Codex => "Codex",
            Connector::Gemini => "Gemini",
        }
    }
}

/// How `Connector::Gemini` runs (docs/adr/0310): API mode (default) or CLI mode.
#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum GeminiMode {
    #[default]
    Api,
    Cli,
}

/// Non-secret configuration for `Connector::Gemini` (docs/adr/0310).
/// The API key is never stored here; it is read from `GEMINI_API_KEY`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GeminiConfig {
    pub mode: GeminiMode,
    pub model: String,
    pub endpoint: Option<String>,
}

impl Default for GeminiConfig {
    fn default() -> Self {
        Self {
            mode: GeminiMode::Api,
            model: DEFAULT_GEMINI_MODEL.into(),
            endpoint: None,
        }
    }
}

/// Reads `geminiMode`, `geminiModel`, and `geminiEndpoint` from `config.json`.
pub fn gemini_config_from_value(config: &serde_json::Value) -> GeminiConfig {
    let mode = match config.get("geminiMode").and_then(|v| v.as_str()) {
        Some("cli") => GeminiMode::Cli,
        _ => GeminiMode::Api,
    };
    let model = config
        .get("geminiModel")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_GEMINI_MODEL)
        .to_string();
    let endpoint = config
        .get("geminiEndpoint")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(String::from);
    GeminiConfig {
        mode,
        model,
        endpoint,
    }
}

/// Runtime options for invoking `Connector::Gemini` (docs/adr/0310).
pub struct GeminiOptions<'a> {
    pub config: &'a GeminiConfig,
    pub api_key: Option<&'a str>,
    pub curl: &'a Path,
    pub cancel: Option<&'a AtomicBool>,
}

/// Validates a Gemini model ID against `^[a-zA-Z0-9._-]+$` (docs/adr/0310, I3).
pub fn valid_gemini_model(model: &str) -> bool {
    !model.is_empty()
        && model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Validates `GEMINI_API_KEY` before passing it to `curl -K -` (docs/adr/0310, I2):
/// non-empty, not whitespace-only, and free of quotes, backslashes, newlines, and control chars.
pub fn valid_gemini_api_key(key: &str) -> bool {
    !key.trim().is_empty()
        && !key
            .bytes()
            // Reject control chars, DEL, double quote, single quote, and backslash.
            .any(|b| b < 0x20 || b == 0x7f || matches!(b, 0x22 | 0x27 | 0x5c))
}

fn valid_vertex_host(host: &str) -> bool {
    if host == "aiplatform.googleapis.com" {
        return true;
    }
    let Some(region) = host.strip_suffix("-aiplatform.googleapis.com") else {
        return false;
    };
    !region.is_empty()
        && !region.starts_with('-')
        && !region.ends_with('-')
        && region
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Builds and validates the Gemini API HTTPS endpoint URL (docs/adr/0310, I3).
pub fn gemini_api_url(cfg: &GeminiConfig) -> Result<String, Failure> {
    if !valid_gemini_model(&cfg.model) {
        return Err(fail(
            FailKind::Start,
            format!("Gemini のモデル名が正しくありません：{}", cfg.model),
        ));
    }
    let Some(raw) = cfg.endpoint.as_deref() else {
        return Ok(format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
            cfg.model
        ));
    };
    if raw
        .bytes()
        // Reject whitespace, control chars, DEL, '?', '#', double quote, single quote, and backslash.
        .any(|b| b <= 0x20 || b == 0x7f || matches!(b, b'?' | b'#' | 0x22 | 0x27 | 0x5c))
    {
        return Err(fail(
            FailKind::Start,
            "Gemini のエンドポイント URL に使えない文字が含まれています",
        ));
    }
    let Some(rest) = raw.strip_prefix("https://") else {
        return Err(fail(
            FailKind::Start,
            "Gemini のエンドポイントは HTTPS URL のみです",
        ));
    };
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if authority.contains('@') || authority.contains(':') {
        return Err(fail(
            FailKind::Start,
            "Gemini のエンドポイントにユーザー情報やポート番号は指定できません",
        ));
    }
    if authority != "generativelanguage.googleapis.com" && !valid_vertex_host(authority) {
        return Err(fail(
            FailKind::Start,
            format!("許可されていない Gemini のエンドポイントです：{authority}"),
        ));
    }
    if path.split('/').any(|seg| seg == "..") {
        return Err(fail(
            FailKind::Start,
            "Gemini のエンドポイントのパスが正しくありません",
        ));
    }
    if path.is_empty() || path == "/" {
        Ok(format!(
            "https://{authority}/v1beta/models/{}:generateContent",
            cfg.model
        ))
    } else if path.ends_with(":generateContent") {
        Ok(raw.to_string())
    } else if path.trim_end_matches('/').ends_with("/models") {
        Ok(format!(
            "{}/{}:generateContent",
            raw.trim_end_matches('/'),
            cfg.model
        ))
    } else {
        Err(fail(
            FailKind::Start,
            "Gemini のエンドポイントのパスが正しくありません",
        ))
    }
}

fn redact(text: &str, secret: Option<&str>) -> String {
    match secret {
        Some(key) if !key.is_empty() => text.replace(key, "[REDACTED]"),
        _ => text.to_string(),
    }
}

fn redact_failure(mut f: Failure, secret: Option<&str>) -> Failure {
    f.message = redact(&f.message, secret);
    f
}

fn strings(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

/// The answer's schema on one line, for `claude --json-schema`.
#[cfg(test)]
fn schema_line() -> String {
    crate::llama::answer_schema(false).to_string()
}

/// The reason given when the program of a connector is not found.
pub fn not_found(c: Connector) -> String {
    format!("{} が見つかりません", c.name())
}

/// The arguments of `claude` (docs/adr/0081): no tools, the answer bound to
/// the schema, no session kept. The request comes on the standard input.
pub fn claude_args(schema: &str) -> Vec<String> {
    strings(&[
        "-p",
        "--output-format",
        "json",
        "--json-schema",
        schema,
        // no tools: it neither reads nor writes files, nor runs commands
        "--tools",
        "",
        "--no-session-persistence",
    ])
}

/// The arguments of `codex exec` (docs/adr/0081): the read-only sandbox, no
/// session kept, the empty working folder `work`, the schema and the answer
/// in files outside it. The request comes on the standard input.
pub fn codex_args(schema: &Path, answer: &Path, work: &Path) -> Vec<String> {
    strings(&[
        "exec",
        "--sandbox",
        "read-only",
        "--ephemeral",
        "--skip-git-repo-check",
        "--output-schema",
        &schema.to_string_lossy(),
        "-o",
        &answer.to_string_lossy(),
        "-C",
        &work.to_string_lossy(),
    ])
}

/// The arguments of `gemini` in CLI mode (docs/adr/0310): headless JSON output,
/// sandboxed read-only plan mode. The full request comes on the standard input.
pub fn gemini_args(prompt: &str) -> Vec<String> {
    strings(&[
        "-p",
        prompt,
        "--output-format",
        "json",
        "--sandbox",
        "--approval-mode",
        "plan",
    ])
}

/// The arguments of `curl` for Gemini API mode (docs/adr/0310): no `-L`
/// redirect following; API key arrives on stdin via `-K -`.
pub fn gemini_curl_args(url: &str, body_path: &Path) -> Vec<String> {
    strings(&[
        "-sS",
        "-K",
        "-",
        "-w",
        "\n%{http_code}",
        "-H",
        "Content-Type: application/json",
        "--data-binary",
        &format!("@{}", body_path.display()),
        "--",
        url,
    ])
}

fn gemini_api_body(messages: &[Message], manuscript: bool) -> serde_json::Value {
    let system = messages
        .iter()
        .filter(|m| m.role == Role::System)
        .map(|m| m.content.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");
    let contents: Vec<serde_json::Value> = messages
        .iter()
        .filter(|m| m.role != Role::System)
        .map(|m| {
            let role = match m.role {
                Role::User => "user",
                Role::Assistant => "model",
                Role::System => unreachable!(),
            };
            serde_json::json!({
                "role": role,
                "parts": [{ "text": m.content }],
            })
        })
        .collect();
    let mut body = serde_json::json!({
        "contents": contents,
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseJsonSchema": crate::llama::answer_schema(manuscript),
        },
    });
    if !system.is_empty() {
        body["systemInstruction"] = serde_json::json!({
            "parts": [{ "text": system }],
        });
    }
    body
}

fn json_error_message(text: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(text.trim()).ok()?;
    let err = v.get("error")?;
    if err.is_null() {
        return None;
    }
    err.get("message")
        .and_then(|m| m.as_str())
        .or_else(|| err.as_str())
        .map(String::from)
        .or_else(|| Some(err.to_string()))
}

/// Parses the HTTP body + status code returned by `curl -w '\n%{http_code}'`
/// for Gemini API mode (docs/adr/0310).
fn gemini_api_answer_for(ran: &Ran, manuscript: bool, secret: &str) -> Result<String, Failure> {
    let redacted = Ran {
        code: ran.code,
        stdout: redact(&ran.stdout, Some(secret)),
        stderr: redact(&ran.stderr, Some(secret)),
    };
    exited(Connector::Gemini, &redacted)?;
    let trimmed = redacted.stdout.trim_end_matches(['\r', '\n']);
    let (body, status_str) = trimmed
        .rsplit_once('\n')
        .ok_or_else(|| fail(FailKind::Schema, "Gemini の応答形式が正しくありません"))?;
    let status: u16 = status_str
        .trim()
        .parse()
        .map_err(|_| fail(FailKind::Schema, "Gemini の HTTP ステータスを読めません"))?;
    if !(200..300).contains(&status) {
        let detail = json_error_message(body)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| tail(body));
        return Err(fail(
            FailKind::Exit,
            format!("Gemini が HTTP {status} を返しました：{detail}"),
        ));
    }
    let v: serde_json::Value = serde_json::from_str(body.trim()).map_err(|e| {
        fail(
            FailKind::Schema,
            format!("Gemini の出力が JSON ではありません：{e}"),
        )
    })?;
    if v.get("error").is_some_and(|e| !e.is_null()) {
        let msg = json_error_message(body).unwrap_or_else(|| "API エラー".into());
        return Err(fail(FailKind::Exit, format!("Gemini：{msg}")));
    }
    let text = v
        .get("candidates")
        .and_then(|c| c.as_array())
        .and_then(|a| a.first())
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.as_array())
        .map(|parts| {
            parts
                .iter()
                .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                .collect::<String>()
        })
        .unwrap_or_default();
    if text.is_empty() {
        return Err(fail(FailKind::Schema, "Gemini の応答に本文がありません"));
    }
    parse_answer_for(&text, manuscript).map_err(|e| fail(FailKind::Schema, e))
}

/// Parses the JSON envelope from `gemini --output-format json` (docs/adr/0310).
fn gemini_cli_answer_for(stdout: &str, manuscript: bool) -> Result<String, Failure> {
    let v: serde_json::Value = serde_json::from_str(stdout.trim()).map_err(|e| {
        fail(
            FailKind::Schema,
            format!("gemini の出力が JSON ではありません：{e}"),
        )
    })?;
    if v.get("error").is_some_and(|e| !e.is_null()) {
        let msg = json_error_message(stdout).unwrap_or_else(|| "API エラー".into());
        return Err(fail(FailKind::Exit, format!("Gemini：{msg}")));
    }
    let response = v
        .get("response")
        .and_then(|r| r.as_str())
        .ok_or_else(|| fail(FailKind::Schema, "gemini の出力に response がありません"))?;
    parse_answer_for(response, manuscript).map_err(|e| fail(FailKind::Schema, e))
}

/// The messages of app/assistant/prompt.ts as one text for a CLI: each in a
/// tag of its role, in order.
pub fn prompt_text(messages: &[Message]) -> String {
    messages
        .iter()
        .map(|m| {
            let tag = match m.role {
                Role::System => "system",
                Role::User => "user",
                Role::Assistant => "assistant",
            };
            format!("<{tag}>\n{}\n</{tag}>\n", m.content)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Edit {
    find: String,
    replace: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    file: Option<String>,
}

/// The answer's shape (app/assistant/answer.schema.json).
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Answer {
    explanation: String,
    edits: Vec<Edit>,
}

fn checked(v: serde_json::Value, manuscript: bool) -> Result<String, String> {
    let a: Answer =
        serde_json::from_value(v).map_err(|e| format!("答えが JSON の形に合いません：{e}"))?;
    if a.edits.iter().any(|e| {
        e.file.as_ref().is_some_and(|file| !file.is_empty()) != manuscript
            || (!manuscript && e.file.is_some())
    }) {
        return Err("編集案の file が対象に合いません".into());
    }
    serde_json::to_string(&a).map_err(|e| e.to_string())
}

/// The answer checked against the answer's schema, as compact JSON.
#[cfg(test)]
fn parse_answer(text: &str) -> Result<String, String> {
    parse_answer_for(text, false)
}

fn parse_answer_for(text: &str, manuscript: bool) -> Result<String, String> {
    let v: serde_json::Value = serde_json::from_str(text.trim())
        .map_err(|e| format!("答えが JSON ではありません：{e}"))?;
    checked(v, manuscript)
}

/// The answer in the JSON `claude --output-format json` prints: the
/// structured output bound by `--json-schema`, or else the result's text.
#[cfg(test)]
fn claude_answer(stdout: &str) -> Result<String, String> {
    claude_answer_for(stdout, false)
}

fn claude_answer_for(stdout: &str, manuscript: bool) -> Result<String, String> {
    let v: serde_json::Value = serde_json::from_str(stdout.trim())
        .map_err(|e| format!("claude の出力が JSON ではありません：{e}"))?;
    let result = v.get("result").and_then(|r| r.as_str()).unwrap_or("");
    if v.get("is_error").and_then(|e| e.as_bool()) == Some(true) {
        return Err(format!("claude：{result}"));
    }
    match v.get("structured_output") {
        Some(s) if !s.is_null() => checked(s.clone(), manuscript),
        _ => parse_answer_for(result, manuscript),
    }
}

fn is_executable(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(p)
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

/// What `$SHELL -l -c 'command -v <name>'` found: the last line that is an
/// absolute path to an executable.
pub fn login_shell_find(shell: &Path, name: &str, timeout: Duration) -> Option<PathBuf> {
    let args = strings(&["-l", "-c", &format!("command -v {name}")]);
    let out = run_timed(shell, &args, Path::new("/"), "", None, timeout).ok()?;
    if out.code != 0 {
        return None;
    }
    out.stdout
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with('/'))
        .map(PathBuf::from)
        .rfind(|p| is_executable(p))
}

/// The CLI to run: the configured path alone when set; else ~/.local/bin,
/// Homebrew, then the login shell's PATH (docs/adr/0081).
pub fn find(
    c: Connector,
    configured: Option<&str>,
    roots: &Roots,
    shell: Option<&Path>,
) -> Option<PathBuf> {
    let name = c.program()?;
    if configured.is_some_and(|p| !p.is_empty()) {
        return crate::process::find(name, configured, &ORDER, roots);
    }
    crate::process::find(name, None, &ORDER, roots)
        .or_else(|| shell.and_then(|sh| login_shell_find(sh, name, SHELL_TIMEOUT)))
}

/// Why a CLI failed (docs/adr/0081): it did not start, it ended with a
/// non-zero status, its answer did not match the schema, or it ran out of time.
#[derive(serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FailKind {
    Start,
    Exit,
    Schema,
    Timeout,
}

#[derive(Debug, PartialEq)]
pub struct Failure {
    pub kind: FailKind,
    pub message: String,
}

fn fail(kind: FailKind, message: impl Into<String>) -> Failure {
    Failure {
        kind,
        message: message.into(),
    }
}

pub(crate) struct Ran {
    pub(crate) code: i32,
    pub(crate) stdout: String,
    pub(crate) stderr: String,
}

extern "C" {
    fn kill(pid: i32, sig: i32) -> i32;
}

const SIGKILL: i32 = 9;

fn reader(mut r: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = r.read_to_end(&mut b);
        String::from_utf8_lossy(&b).into_owned()
    })
}

fn kill_group(child: &mut std::process::Child) {
    // SAFETY: kill(2) on the process group the child leads
    unsafe {
        kill(-(child.id() as i32), SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
}

enum RunErr {
    Failed(Failure),
    Cancelled,
}

/// Runs a program in a process group of its own, `input` on its standard
/// input, killing the whole group when `timeout` passes.
pub(crate) fn run_timed(
    program: &Path,
    args: &[String],
    cwd: &Path,
    input: &str,
    path_env: Option<std::ffi::OsString>,
    timeout: Duration,
) -> Result<Ran, Failure> {
    run_timed_with(program, args, cwd, input, path_env, &[], timeout, None).map_err(|e| match e {
        RunErr::Failed(f) => f,
        RunErr::Cancelled => fail(FailKind::Exit, "中止しました"),
    })
}

#[allow(clippy::too_many_arguments)]
fn run_timed_with(
    program: &Path,
    args: &[String],
    cwd: &Path,
    input: &str,
    path_env: Option<std::ffi::OsString>,
    envs: &[(&str, &str)],
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<Ran, RunErr> {
    use std::os::unix::process::CommandExt;
    if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
        return Err(RunErr::Cancelled);
    }
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);
    if let Some(p) = path_env {
        cmd.env("PATH", p);
    }
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let mut child = cmd.spawn().map_err(|e| {
        RunErr::Failed(fail(FailKind::Start, format!("{}: {e}", program.display())))
    })?;
    let stdin = child.stdin.take();
    let input = input.to_string();
    // a program that does not read its input does not block the wait
    let writer = std::thread::spawn(move || {
        if let Some(mut s) = stdin {
            let _ = s.write_all(input.as_bytes());
        }
    });
    let out = child.stdout.take().map(reader);
    let err = child.stderr.take().map(reader);
    let deadline = Instant::now() + timeout;
    let status = loop {
        if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
            kill_group(&mut child);
            return Err(RunErr::Cancelled);
        }
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if Instant::now() >= deadline => {
                kill_group(&mut child);
                return Err(RunErr::Failed(fail(
                    FailKind::Timeout,
                    format!(
                        "{} が {} 秒で答えませんでした",
                        program.display(),
                        timeout.as_secs_f32()
                    ),
                )));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(RunErr::Failed(fail(FailKind::Start, e.to_string()))),
        }
    };
    let _ = writer.join();
    let text = |h: Option<std::thread::JoinHandle<String>>| {
        h.and_then(|h| h.join().ok()).unwrap_or_default()
    };
    Ok(Ran {
        code: status.code().unwrap_or(-1),
        stdout: text(out),
        stderr: text(err),
    })
}

/// The last lines of a text, for the reason of a failure.
fn tail(t: &str) -> String {
    let lines: Vec<&str> = t.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(5)..].join("\n")
}

/// PATH with the CLI's own folder first, so that a script finds what it
/// needs beside it (a GUI app on macOS gets no login PATH).
fn path_with(bin: &Path) -> Option<std::ffi::OsString> {
    let dir = bin.parent()?.to_path_buf();
    let rest = std::env::var_os("PATH").unwrap_or_default();
    std::env::join_paths(std::iter::once(dir).chain(std::env::split_paths(&rest))).ok()
}

/// A folder of its own under `tmp`, readable by the writer alone.
fn scratch(tmp: &Path, c: Connector) -> Result<PathBuf, Failure> {
    use std::os::unix::fs::PermissionsExt;
    use std::sync::atomic::{AtomicUsize, Ordering};
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = tmp.join(format!(
        "aleph-{}-{}-{}",
        c.id(),
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    let made = std::fs::create_dir_all(dir.join("work"))
        .and_then(|_| std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)));
    made.map(|_| dir)
        .map_err(|e| fail(FailKind::Start, format!("一時のフォルダを作れません：{e}")))
}

fn exited(c: Connector, r: &Ran) -> Result<(), Failure> {
    if r.code == 0 {
        return Ok(());
    }
    let why = [tail(&r.stderr), tail(&r.stdout)]
        .into_iter()
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    Err(fail(
        FailKind::Exit,
        format!("{} が終了コード {} で終わりました：{why}", c.name(), r.code),
    ))
}

fn write_private_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)
}

fn run_gemini_api(
    opts: &GeminiOptions<'_>,
    messages: &[Message],
    dir: &Path,
    timeout: Duration,
    manuscript: bool,
) -> Result<String, RunErr> {
    let key = opts
        .api_key
        .filter(|k| valid_gemini_api_key(k))
        .ok_or_else(|| {
            RunErr::Failed(fail(
                FailKind::Start,
                "GEMINI_API_KEY が設定されていないか、形式が正しくありません",
            ))
        })?;
    let url = gemini_api_url(opts.config).map_err(RunErr::Failed)?;
    let work = dir.join("work");
    let body_path = dir.join("request.json");
    let body_bytes = serde_json::to_vec(&gemini_api_body(messages, manuscript))
        .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
    write_private_file(&body_path, &body_bytes)
        .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
    let curl_config = format!("header = \"x-goog-api-key: {key}\"\n");
    let r = run_timed_with(
        opts.curl,
        &gemini_curl_args(&url, &body_path),
        &work,
        &curl_config,
        None,
        &[],
        timeout,
        opts.cancel,
    )
    .map_err(|e| match e {
        RunErr::Failed(f) => RunErr::Failed(redact_failure(f, Some(key))),
        RunErr::Cancelled => RunErr::Cancelled,
    })?;
    gemini_api_answer_for(&r, manuscript, key)
        .map_err(|f| RunErr::Failed(redact_failure(f, Some(key))))
}

#[cfg(test)]
fn run_in(
    c: Connector,
    bin: &Path,
    messages: &[Message],
    dir: &Path,
    timeout: Duration,
    manuscript: bool,
) -> Result<String, Failure> {
    run_in_with(c, Some(bin), messages, dir, timeout, manuscript, None).map_err(|e| match e {
        RunErr::Failed(f) => f,
        RunErr::Cancelled => fail(FailKind::Exit, "中止しました"),
    })
}

fn run_in_with(
    c: Connector,
    bin: Option<&Path>,
    messages: &[Message],
    dir: &Path,
    timeout: Duration,
    manuscript: bool,
    gemini: Option<&GeminiOptions<'_>>,
) -> Result<String, RunErr> {
    let work = dir.join("work");
    let input = prompt_text(messages);
    match c {
        Connector::Claude => {
            let bin = bin.ok_or_else(|| RunErr::Failed(fail(FailKind::Start, not_found(c))))?;
            let r = run_timed(
                bin,
                &claude_args(&crate::llama::answer_schema(manuscript).to_string()),
                &work,
                &input,
                path_with(bin),
                timeout,
            )
            .map_err(RunErr::Failed)?;
            exited(c, &r).map_err(RunErr::Failed)?;
            claude_answer_for(&r.stdout, manuscript)
                .map_err(|e| RunErr::Failed(fail(FailKind::Schema, e)))
        }
        Connector::Codex => {
            let bin = bin.ok_or_else(|| RunErr::Failed(fail(FailKind::Start, not_found(c))))?;
            let schema = dir.join("schema.json");
            let answer = dir.join("answer.json");
            std::fs::write(&schema, crate::llama::answer_schema(manuscript).to_string())
                .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
            let r = run_timed(
                bin,
                &codex_args(&schema, &answer, &work),
                &work,
                &input,
                path_with(bin),
                timeout,
            )
            .map_err(RunErr::Failed)?;
            exited(c, &r).map_err(RunErr::Failed)?;
            let text = std::fs::read_to_string(&answer).map_err(|e| {
                RunErr::Failed(fail(
                    FailKind::Schema,
                    format!("Codex の答えのファイルを読めません：{e}"),
                ))
            })?;
            parse_answer_for(&text, manuscript)
                .map_err(|e| RunErr::Failed(fail(FailKind::Schema, e)))
        }
        Connector::Gemini => {
            let opts = gemini.ok_or_else(|| {
                RunErr::Failed(fail(
                    FailKind::Start,
                    crate::messages::internal("Gemini の実行設定がありません"),
                ))
            })?;
            match opts.config.mode {
                GeminiMode::Api => run_gemini_api(opts, messages, dir, timeout, manuscript),
                GeminiMode::Cli => {
                    let bin =
                        bin.ok_or_else(|| RunErr::Failed(fail(FailKind::Start, not_found(c))))?;
                    let r = run_timed_with(
                        bin,
                        &gemini_args(GEMINI_CLI_PROMPT),
                        &work,
                        &input,
                        path_with(bin),
                        &[("NO_COLOR", "1")],
                        timeout,
                        opts.cancel,
                    )
                    .map_err(|e| match e {
                        RunErr::Failed(f) => RunErr::Failed(redact_failure(f, opts.api_key)),
                        RunErr::Cancelled => RunErr::Cancelled,
                    })?;
                    let redacted = Ran {
                        code: r.code,
                        stdout: redact(&r.stdout, opts.api_key),
                        stderr: redact(&r.stderr, opts.api_key),
                    };
                    exited(c, &redacted).map_err(RunErr::Failed)?;
                    gemini_cli_answer_for(&redacted.stdout, manuscript)
                        .map_err(|f| RunErr::Failed(redact_failure(f, opts.api_key)))
                }
            }
        }
        Connector::Local => Err(RunErr::Failed(fail(
            FailKind::Start,
            crate::messages::internal("ローカルのコネクタを CLI として動かそうとしました"),
        ))),
    }
}

/// Runs Claude Code or Codex on the messages in an empty temporary working
/// folder under `tmp`, removed afterwards; the answer's JSON or why it failed.
#[cfg(test)]
fn run(
    c: Connector,
    bin: &Path,
    messages: &[Message],
    tmp: &Path,
    timeout: Duration,
) -> Result<String, Failure> {
    run_for_with(c, Some(bin), messages, tmp, timeout, false, None).map_err(|e| match e {
        RunErr::Failed(f) => f,
        RunErr::Cancelled => fail(FailKind::Exit, "中止しました"),
    })
}

fn run_for_with(
    c: Connector,
    bin: Option<&Path>,
    messages: &[Message],
    tmp: &Path,
    timeout: Duration,
    manuscript: bool,
    gemini: Option<&GeminiOptions<'_>>,
) -> Result<String, RunErr> {
    let dir = scratch(tmp, c).map_err(RunErr::Failed)?;
    let out = run_in_with(c, bin, messages, &dir, timeout, manuscript, gemini);
    let _ = std::fs::remove_dir_all(&dir);
    out
}

/// Why the answer came from the local connector instead (I8).
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Fallback {
    pub from: Connector,
    pub kind: FailKind,
    pub message: String,
}

/// An answer, the connector that gave it, and why it fell back when it did.
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Answered {
    /// The answer's JSON.
    pub answer: String,
    pub connector: Connector,
    /// The local model's name, when the local connector answered.
    pub model: Option<String>,
    pub ms: u64,
    pub fallback_reason: Option<Fallback>,
}

/// Asks `c`: the local connector directly; Claude Code or Codex only when
/// approved (I6) and found, and the local connector once more when they fail
/// (I8). `local` asks the local connector and gives the answer and the model.
#[cfg(test)]
fn ask(
    c: Connector,
    approved: bool,
    bin: Option<&Path>,
    messages: &[Message],
    tmp: &Path,
    timeout: Duration,
    local: impl FnOnce(&[Message]) -> Result<(String, String), String>,
) -> Result<Answered, String> {
    ask_with_material(
        c,
        approved,
        bin,
        tmp,
        timeout,
        crate::llama::SizedRequest {
            messages,
            sections: &[],
            manuscript: false,
        },
        local,
    )
}

pub fn ask_with_material(
    c: Connector,
    approved: bool,
    bin: Option<&Path>,
    tmp: &Path,
    timeout: Duration,
    request: crate::llama::SizedRequest<'_>,
    local: impl FnOnce(&[Message]) -> Result<(String, String), String>,
) -> Result<Answered, String> {
    ask_with_options(c, approved, bin, tmp, timeout, request, None, local)
}

/// Asks `Connector::Gemini` in API or CLI mode (docs/adr/0310).
#[allow(clippy::too_many_arguments)]
pub fn ask_gemini_with_material(
    approved: bool,
    bin: Option<&Path>,
    tmp: &Path,
    timeout: Duration,
    request: crate::llama::SizedRequest<'_>,
    gemini: GeminiOptions<'_>,
    local: impl FnOnce(&[Message]) -> Result<(String, String), String>,
) -> Result<Answered, String> {
    ask_with_options(
        Connector::Gemini,
        approved,
        bin,
        tmp,
        timeout,
        request,
        Some(gemini),
        local,
    )
}

#[allow(clippy::too_many_arguments)]
fn ask_with_options(
    c: Connector,
    approved: bool,
    bin: Option<&Path>,
    tmp: &Path,
    timeout: Duration,
    request: crate::llama::SizedRequest<'_>,
    gemini: Option<GeminiOptions<'_>>,
    local: impl FnOnce(&[Message]) -> Result<(String, String), String>,
) -> Result<Answered, String> {
    let crate::llama::SizedRequest {
        messages,
        sections,
        manuscript,
    } = request;
    let t0 = Instant::now();
    let ms = || t0.elapsed().as_millis() as u64;
    let local_answer = |fallback_reason: Option<Fallback>| {
        let lead = fallback_reason
            .as_ref()
            .map(|f| {
                format!(
                    "{}\nローカルで頼み直しても答えが出ませんでした：",
                    f.message
                )
            })
            .unwrap_or_default();
        local(messages)
            .map(|(answer, model)| Answered {
                answer,
                connector: Connector::Local,
                model: Some(model),
                ms: ms(),
                fallback_reason,
            })
            .map_err(|e| format!("{lead}{e}"))
    };
    if c == Connector::Local {
        return local_answer(None);
    }
    if !approved {
        return Err(format!("{} の利用は承認されていません", c.name()));
    }
    let needs_bin = !matches!(
        (c, gemini.as_ref().map(|g| g.config.mode)),
        (Connector::Gemini, Some(GeminiMode::Api))
    );
    if needs_bin && bin.is_none() {
        return Err(not_found(c));
    }
    let cancel = gemini.as_ref().and_then(|g| g.cancel);
    let cancelled = || cancel.is_some_and(|flag| flag.load(Ordering::SeqCst));
    let external = crate::llama::external_messages(messages, sections);
    let overflows = |failure: &Failure| {
        let text = failure.message.to_ascii_lowercase();
        [
            "context window",
            "context length",
            "context limit",
            "context_length_exceeded",
            "prompt is too long",
            "input is too long",
            "exceeds the maximum number of tokens",
        ]
        .iter()
        .any(|pattern| text.contains(pattern))
    };
    let mut answer = run_for_with(c, bin, &external, tmp, timeout, manuscript, gemini.as_ref());
    if cancelled() {
        return Err("中止しました".into());
    }
    if manuscript
        && matches!(&answer, Err(RunErr::Failed(f)) if overflows(f))
        && external != messages
    {
        answer = run_for_with(c, bin, messages, tmp, timeout, manuscript, gemini.as_ref());
        if cancelled() {
            return Err("中止しました".into());
        }
    }
    match answer {
        Ok(answer) => Ok(Answered {
            answer,
            connector: c,
            model: None,
            ms: ms(),
            fallback_reason: None,
        }),
        Err(RunErr::Cancelled) => Err("中止しました".into()),
        Err(RunErr::Failed(f)) if manuscript && overflows(&f) => {
            Err(format!("コンテキスト上限を超えました：{}", f.message))
        }
        Err(RunErr::Failed(f)) => local_answer(Some(Fallback {
            from: c,
            kind: f.kind,
            message: f.message,
        })),
    }
}

/// The text of the native dialog asking to approve `c`: what is sent to which
/// company (docs/adr/0081, docs/adr/0310).
pub fn notice(c: Connector) -> String {
    match c {
        // ADR 0189: not an error text
        Connector::Claude => "Claude Code を使うと、頼み、対象のテキスト、資料を、書き手のアカウントで Anthropic に送ります。Claude Code にはツールを渡さないので、ファイルの読み書きもコマンドの実行もしません。使いますか。".into(),
        // ADR 0189: not an error text
        Connector::Codex => "Codex を使うと、頼み、対象のテキスト、資料と、Codex が読んだファイルを、書き手のアカウントで OpenAI に送ります。Codex は読むだけのサンドボックスで動き、書き込みは止めますが、コマンドの実行とファイルの読み取りは止めません。作業のフォルダは空の一時フォルダですが、ディスクのほかの場所を読むことは止められません。使いますか。".into(),
        // ADR 0189: not an error text
        Connector::Gemini => "Gemini を使うと、頼み、対象のテキスト、資料を、API キー（API モード）または書き手のアカウント（CLI モード）で Google に送ります。無料枠の API や CLI では、送信したプロンプトと原稿が製品改善、機械学習の学習、および人手レビューに使われる場合があります。有料 API、Vertex AI、企業向け契約では学習に使われません。CLI モードでは、--sandbox と --approval-mode plan を使っても、コマンドの実行や作業フォルダ外のファイルの読み取りを完全には防げず、セッション履歴が残る可能性があります。使いますか。".into(),
        // ADR 0189: not an error text
        Connector::Local => "ローカルのコネクタは、何も外に送りません。".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    use crate::llama::Role;
    use std::cell::Cell;

    const OK: &str = r#"{"explanation":"x","edits":[]}"#;

    fn script(path: &Path, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("#!/bin/sh\n{body}")).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn messages() -> Vec<Message> {
        vec![
            Message {
                role: Role::System,
                content: "指示".into(),
            },
            Message {
                role: Role::User,
                content: "行送りを広げて".into(),
            },
        ]
    }

    #[test]
    fn adr0189_i3_running_the_local_connector_as_a_cli_asks_for_a_report() {
        let dir = testdir::fresh("assistant-local-as-cli");
        let e = run_in(
            Connector::Local,
            Path::new("/bin/false"),
            &messages(),
            &dir,
            Duration::from_secs(1),
            false,
        )
        .unwrap_err();
        assert!(
            e.message.ends_with(crate::messages::INTERNAL_REPORT),
            "{}",
            e.message
        );
    }

    #[test]
    fn adr0117_i4_external_checks_chapter_schema_without_local_model() {
        let dir = testdir::fresh("assistant-large-external");
        let binary = dir.join("claude");
        script(
            &binary,
            r#"
input=$(cat)
case "$input" in
  *MANUAL*) echo '{"is_error":true,"result":"context window exceeded"}';;
  *BODY*) echo '{"structured_output":{"explanation":"末尾","edits":[{"file":"two.gm","find":"乙","replace":"丙"}]}}';;
  *) exit 2;;
esac
"#,
        );
        let mut messages = messages();
        messages.last_mut().unwrap().content = "BODY".into();
        let answer = ask_with_material(
            Connector::Claude,
            true,
            Some(&binary),
            &dir,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages,
                sections: &["MANUAL".into()],
                manuscript: true,
            },
            |_| panic!("external requests do not start the local model"),
        )
        .unwrap();
        assert_eq!(answer.connector, Connector::Claude);
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&answer.answer).unwrap()["edits"][0]["file"],
            "two.gm"
        );
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn adr0117_i2_i5_a_failed_external_request_is_rebuilt_to_the_local_limit() {
        let dir = testdir::fresh("assistant-external-to-local");
        let binary = dir.join("claude");
        let seen = dir.join("seen");
        script(
            &binary,
            &format!("cat > '{}'\necho 'boom' >&2\nexit 1\n", seen.display()),
        );
        let f = crate::llama::fake_server::fake(262_144, None);
        let local = crate::llama::Local::default();
        let mut messages = messages();
        messages[1].content = "本".repeat(5_000);
        // the external connector takes both; the local limit (8,192 here) only the small one
        let sections = ["大".repeat(4_000), "小さい節".to_string()];
        let answer = ask_with_material(
            Connector::Claude,
            true,
            Some(&binary),
            &dir,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages,
                sections: &sections,
                manuscript: false,
            },
            |sent| {
                // the same request and target, without the external material
                assert_eq!(sent, messages.as_slice());
                local
                    .ask_local(
                        &f.bin,
                        &f.model,
                        &f.tmp,
                        8_192,
                        crate::llama::SizedRequest {
                            messages: sent,
                            sections: &sections,
                            manuscript: false,
                        },
                        crate::llama::LocalMaterial {
                            fixed: "",
                            supplemental: &[],
                        },
                        None,
                    )
                    .map(|a| (a.answer, "model".into()))
            },
        )
        .unwrap();
        assert_eq!(answer.connector, Connector::Local);
        assert!(answer.fallback_reason.is_some());
        let external = std::fs::read_to_string(&seen).unwrap();
        assert!(external.contains(&sections[0]) && external.contains(&sections[1]));
        let chats = f.chats();
        assert_eq!(chats.len(), 1);
        let (context, max_tokens, tokens, sent) = &chats[0];
        assert_eq!(*context, 8_192);
        assert!(tokens + *max_tokens as usize <= *context as usize);
        assert_eq!(sent[1], messages[1]);
        assert!(sent[0].content.contains("小さい節"));
        assert!(!sent[0].content.contains(&sections[0]));
        local.stop();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn adr0176_i1_a_request_to_an_external_connector_does_not_start_the_local_model() {
        let dir = testdir::fresh("assistant-external-no-local");
        let binary = dir.join("claude");
        script(
            &binary,
            &format!("cat > /dev/null\necho '{{\"structured_output\":{OK}}}'\n"),
        );
        let answer = ask_with_material(
            Connector::Claude,
            true,
            Some(&binary),
            &dir,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            |_| panic!("an external request does not start the local model"),
        )
        .unwrap();
        assert_eq!(answer.connector, Connector::Claude);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn adr0121_i4_a_request_an_external_connector_completes_starts_no_local_prefill() {
        // the local closure is where the app opens the manual and warms the local model
        for c in [Connector::Claude, Connector::Codex] {
            for manuscript in [false, true] {
                let d = testdir::fresh("i4-no-prefill");
                let record = d.join("started");
                let bin = d.join("bin").join(c.program().unwrap());
                match c {
                    Connector::Codex => recording_codex(&bin, &record),
                    _ => recording_claude(&bin, &record),
                }
                let prefills = Cell::new(0);
                let answer = ask_with_material(
                    c,
                    true,
                    Some(&bin),
                    &d,
                    TIMEOUT,
                    crate::llama::SizedRequest {
                        messages: &messages(),
                        sections: &["## Golem の節\n本文".to_owned()],
                        manuscript,
                    },
                    |_| {
                        prefills.set(prefills.get() + 1);
                        Err("the local prefill was started".to_owned())
                    },
                )
                .unwrap();
                assert_eq!(answer.connector, c);
                assert_eq!(prefills.get(), 0, "{c:?}, manuscript {manuscript}");
                std::fs::remove_dir_all(d).unwrap();
            }
        }
    }

    /// A claude that records it was started, its arguments, its working
    /// folder and what it read, then answers.
    fn recording_claude(path: &Path, record: &Path) {
        script(
            path,
            &format!(
                r#"r='{r}'
pwd > "$r"
ls -A >> "$r"
echo '--' >> "$r"
for a in "$@"; do echo "[$a]" >> "$r"; done
echo '--' >> "$r"
cat >> "$r"
echo '{{"type":"result","subtype":"success","is_error":false,"result":"","structured_output":{OK}}}'
"#,
                r = record.display()
            ),
        );
    }

    /// A codex that records the same and writes the answer to the `-o` file.
    fn recording_codex(path: &Path, record: &Path) {
        script(
            path,
            &format!(
                r#"r='{r}'
pwd > "$r"
ls -A >> "$r"
echo '--' >> "$r"
for a in "$@"; do echo "[$a]" >> "$r"; done
echo '--' >> "$r"
cat >> "$r"
out=''
while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done
printf '%s' '{OK}' > "$out"
"#,
                r = record.display()
            ),
        );
    }

    fn exits_non_zero(path: &Path) {
        script(path, "cat > /dev/null\necho 'Not logged in' >&2\nexit 1\n");
    }

    fn malformed(c: Connector, path: &Path) {
        match c {
            Connector::Codex => script(
                path,
                "cat > /dev/null\nout=''\nwhile [ $# -gt 0 ]; do [ \"$1\" = \"-o\" ] && out=\"$2\"; shift; done\nprintf '%s' '{\"explanation\":1}' > \"$out\"\n",
            ),
            _ => script(
                path,
                "cat > /dev/null\necho '{\"type\":\"result\",\"is_error\":false,\"result\":\"not json\"}'\n",
            ),
        }
    }

    fn times_out(path: &Path) {
        script(path, "sleep 30\n");
    }

    fn local_ok(
        calls: &Cell<usize>,
    ) -> impl FnOnce(&[Message]) -> Result<(String, String), String> + '_ {
        move |m| {
            calls.set(calls.get() + 1);
            assert_eq!(m, &messages()[..], "the same request");
            Ok((
                r#"{"explanation":"local","edits":[]}"#.into(),
                "Qwen3.5-4B".into(),
            ))
        }
    }

    // ---- I6 ----

    #[test]
    fn adr0081_i6_an_unapproved_claude_is_not_started() {
        let d = testdir::fresh("i6-claude");
        let record = d.join("started");
        recording_claude(&d.join("bin/claude"), &record);
        let calls = Cell::new(0);
        let r = ask(
            Connector::Claude,
            false,
            Some(&d.join("bin/claude")),
            &messages(),
            &d,
            TIMEOUT,
            local_ok(&calls),
        );
        assert!(r.is_err());
        assert!(!record.exists(), "claude was started");
        assert_eq!(calls.get(), 0, "nothing is asked instead");
    }

    #[test]
    fn adr0081_i6_an_unapproved_codex_is_not_started() {
        let d = testdir::fresh("i6-codex");
        let record = d.join("started");
        recording_codex(&d.join("bin/codex"), &record);
        let calls = Cell::new(0);
        let r = ask(
            Connector::Codex,
            false,
            Some(&d.join("bin/codex")),
            &messages(),
            &d,
            TIMEOUT,
            local_ok(&calls),
        );
        assert!(r.is_err());
        assert!(!record.exists(), "codex was started");
        assert_eq!(calls.get(), 0);
    }

    #[test]
    fn adr0081_i6_an_approved_connector_is_started_and_answers() {
        for c in [Connector::Claude, Connector::Codex] {
            let d = testdir::fresh("i6-approved");
            let record = d.join("started");
            let bin = d.join("bin").join(c.program().unwrap());
            match c {
                Connector::Codex => recording_codex(&bin, &record),
                _ => recording_claude(&bin, &record),
            }
            let calls = Cell::new(0);
            let a = ask(
                c,
                true,
                Some(&bin),
                &messages(),
                &d,
                TIMEOUT,
                local_ok(&calls),
            )
            .unwrap();
            assert!(record.exists(), "{c:?} was not started");
            assert_eq!(a.answer, OK);
            assert_eq!(a.connector, c);
            assert_eq!(a.model, None);
            assert_eq!(a.fallback_reason, None);
            assert_eq!(calls.get(), 0);
        }
    }

    #[test]
    fn adr0081_i6_the_approval_dialog_says_what_goes_to_which_company() {
        let claude = notice(Connector::Claude);
        assert!(claude.contains("Anthropic"), "{claude}");
        assert!(claude.contains("頼み") && claude.contains("対象") && claude.contains("資料"));
        let codex = notice(Connector::Codex);
        assert!(codex.contains("OpenAI"), "{codex}");
        assert!(codex.contains("Codex が読んだファイル"), "{codex}");
        // the read-only sandbox does not stop commands or reading files
        assert!(
            codex.contains("コマンドの実行") && codex.contains("読み取り"),
            "{codex}"
        );
    }

    // ---- I8 ----

    fn falls_back(c: Connector, make: impl Fn(&Path), timeout: Duration, kind: FailKind) {
        let d = testdir::fresh("i8");
        let bin = d.join("bin").join(c.program().unwrap());
        make(&bin);
        let calls = Cell::new(0);
        let a = ask(
            c,
            true,
            Some(&bin),
            &messages(),
            &d,
            timeout,
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(calls.get(), 1, "asked the local connector once");
        assert_eq!(a.connector, Connector::Local);
        assert_eq!(a.model.as_deref(), Some("Qwen3.5-4B"));
        assert_eq!(a.answer, r#"{"explanation":"local","edits":[]}"#);
        let why = a.fallback_reason.expect("the answer says it fell back");
        assert_eq!(why.from, c);
        assert_eq!(why.kind, kind);
        assert!(!why.message.is_empty());
        // the temporary working folder is gone
        let left: Vec<_> = std::fs::read_dir(&d)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n != "bin")
            .collect();
        assert!(left.is_empty(), "{left:?}");
    }

    #[test]
    fn adr0081_i8_claude_ending_with_a_non_zero_status_falls_back_to_local() {
        falls_back(Connector::Claude, exits_non_zero, TIMEOUT, FailKind::Exit);
    }

    #[test]
    fn adr0081_i8_codex_ending_with_a_non_zero_status_falls_back_to_local() {
        falls_back(Connector::Codex, exits_non_zero, TIMEOUT, FailKind::Exit);
    }

    #[test]
    fn adr0081_i8_claude_answering_json_off_the_schema_falls_back_to_local() {
        falls_back(
            Connector::Claude,
            |p| malformed(Connector::Claude, p),
            TIMEOUT,
            FailKind::Schema,
        );
    }

    #[test]
    fn adr0081_i8_codex_answering_json_off_the_schema_falls_back_to_local() {
        falls_back(
            Connector::Codex,
            |p| malformed(Connector::Codex, p),
            TIMEOUT,
            FailKind::Schema,
        );
    }

    #[test]
    fn adr0081_i8_codex_running_out_of_time_falls_back_to_local() {
        let t0 = std::time::Instant::now();
        falls_back(
            Connector::Codex,
            times_out,
            Duration::from_secs(1),
            FailKind::Timeout,
        );
        assert!(t0.elapsed() < Duration::from_secs(10), "{:?}", t0.elapsed());
    }

    #[test]
    fn adr0081_i8_claude_running_out_of_time_falls_back_to_local() {
        let t0 = std::time::Instant::now();
        falls_back(
            Connector::Claude,
            times_out,
            Duration::from_secs(1),
            FailKind::Timeout,
        );
        assert!(t0.elapsed() < Duration::from_secs(10), "{:?}", t0.elapsed());
    }

    #[test]
    fn adr0081_i8_a_cli_that_cannot_start_falls_back_to_local() {
        let d = testdir::fresh("i8-start");
        std::fs::create_dir_all(d.join("bin")).unwrap();
        std::fs::write(d.join("bin/claude"), "#!/no/such/interpreter\n").unwrap();
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(d.join("bin/claude"), std::fs::Permissions::from_mode(0o755))
                .unwrap();
        }
        let calls = Cell::new(0);
        let a = ask(
            Connector::Claude,
            true,
            Some(&d.join("bin/claude")),
            &messages(),
            &d,
            TIMEOUT,
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(a.fallback_reason.unwrap().kind, FailKind::Start);
    }

    #[test]
    fn adr0081_i8_when_the_local_connector_fails_too_both_reasons_are_given_and_it_is_asked_once() {
        let d = testdir::fresh("i8-both");
        let bin = d.join("bin/claude");
        exits_non_zero(&bin);
        let calls = Cell::new(0);
        let e = ask(
            Connector::Claude,
            true,
            Some(&bin),
            &messages(),
            &d,
            TIMEOUT,
            |_| {
                calls.set(calls.get() + 1);
                Err("llama-server が同梱されていません".into())
            },
        )
        .unwrap_err();
        assert_eq!(calls.get(), 1);
        assert!(e.contains("Not logged in"), "{e}");
        assert!(e.contains("llama-server が同梱されていません"), "{e}");
    }

    #[test]
    fn the_local_connector_is_asked_directly_without_approval() {
        let d = testdir::fresh("local");
        let calls = Cell::new(0);
        let a = ask(
            Connector::Local,
            false,
            None,
            &messages(),
            &d,
            TIMEOUT,
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(a.connector, Connector::Local);
        assert_eq!(a.fallback_reason, None);
    }

    #[test]
    fn a_cli_that_is_not_found_is_an_error_and_starts_nothing() {
        let d = testdir::fresh("notfound");
        let calls = Cell::new(0);
        let r = ask(
            Connector::Codex,
            true,
            None,
            &messages(),
            &d,
            TIMEOUT,
            local_ok(&calls),
        );
        assert!(r.is_err());
        assert_eq!(calls.get(), 0);
    }

    // ---- the arguments, the working folder and the request (docs/adr/0081) ----

    fn record_of(path: &Path) -> (String, Vec<String>, Vec<String>, String) {
        let t = std::fs::read_to_string(path).unwrap();
        let mut parts = t.splitn(3, "--\n");
        let head: Vec<String> = parts.next().unwrap().lines().map(String::from).collect();
        let args = parts
            .next()
            .unwrap()
            .lines()
            .map(|l| l.trim_start_matches('[').trim_end_matches(']').to_string())
            .collect();
        let stdin = parts.next().unwrap_or("").to_string();
        (head[0].clone(), head[1..].to_vec(), args, stdin)
    }

    #[test]
    fn claude_runs_print_json_with_the_schema_no_tools_and_no_session() {
        let a = claude_args(r#"{"type":"object"}"#);
        assert_eq!(
            a,
            [
                "-p",
                "--output-format",
                "json",
                "--json-schema",
                r#"{"type":"object"}"#,
                "--tools",
                "",
                "--no-session-persistence",
            ]
        );
    }

    #[test]
    fn codex_runs_exec_read_only_ephemeral_in_the_working_folder() {
        let a = codex_args(
            Path::new("/t/x/schema.json"),
            Path::new("/t/x/answer.json"),
            Path::new("/t/x/work"),
        );
        assert_eq!(
            a,
            [
                "exec",
                "--sandbox",
                "read-only",
                "--ephemeral",
                "--skip-git-repo-check",
                "--output-schema",
                "/t/x/schema.json",
                "-o",
                "/t/x/answer.json",
                "-C",
                "/t/x/work",
            ]
        );
    }

    #[test]
    fn the_cli_runs_in_an_empty_folder_and_reads_the_request_on_its_standard_input() {
        for c in [Connector::Claude, Connector::Codex] {
            let d = testdir::fresh("cwd");
            let record = d.join("record");
            let bin = d.join("bin").join(c.program().unwrap());
            match c {
                Connector::Codex => recording_codex(&bin, &record),
                _ => recording_claude(&bin, &record),
            }
            let tmp = d.join("tmp");
            std::fs::create_dir_all(&tmp).unwrap();
            assert_eq!(run(c, &bin, &messages(), &tmp, TIMEOUT), Ok(OK.to_string()));
            let (cwd, listing, args, stdin) = record_of(&record);
            assert!(
                cwd.starts_with(&tmp.canonicalize().unwrap().display().to_string()),
                "{cwd}"
            );
            assert!(
                listing.is_empty(),
                "{c:?}: the working folder has {listing:?}"
            );
            assert_eq!(stdin, prompt_text(&messages()));
            if c == Connector::Codex {
                let at = |k: &str| {
                    args.iter()
                        .position(|x| x == k)
                        .map(|i| args[i + 1].clone())
                };
                let work = at("-C").unwrap();
                assert!(
                    cwd.ends_with(work.rsplit('/').next().unwrap()),
                    "{cwd} {work}"
                );
                assert!(!Path::new(&at("--output-schema").unwrap()).starts_with(&work));
                assert!(!Path::new(&at("-o").unwrap()).starts_with(&work));
            } else {
                assert_eq!(args, claude_args(&schema_line()));
                let schema: serde_json::Value = serde_json::from_str(&args[4]).unwrap();
                let want: serde_json::Value =
                    serde_json::from_str(crate::llama::ANSWER_SCHEMA).unwrap();
                assert_eq!(schema, want);
            }
            assert_eq!(
                std::fs::read_dir(&tmp).unwrap().count(),
                0,
                "the temporary folder is removed"
            );
        }
    }

    #[test]
    fn codex_is_given_the_answer_schema_in_its_file() {
        let d = testdir::fresh("schema");
        let bin = d.join("bin/codex");
        let copy = d.join("schema-copy.json");
        script(
            &bin,
            &format!(
                "cat > /dev/null\nout=''\nwhile [ $# -gt 0 ]; do case \"$1\" in -o) out=\"$2\";; --output-schema) cp \"$2\" '{}';; esac; shift; done\nprintf '%s' '{OK}' > \"$out\"\n",
                copy.display()
            ),
        );
        assert_eq!(
            run(Connector::Codex, &bin, &messages(), &d, TIMEOUT),
            Ok(OK.to_string())
        );
        let schema: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(copy).unwrap()).unwrap();
        let want: serde_json::Value = serde_json::from_str(crate::llama::ANSWER_SCHEMA).unwrap();
        assert_eq!(schema, want);
    }

    #[test]
    fn the_prompt_keeps_every_message_in_order_with_its_role() {
        let t = prompt_text(&[
            Message {
                role: Role::System,
                content: "S".into(),
            },
            Message {
                role: Role::User,
                content: "U1".into(),
            },
            Message {
                role: Role::Assistant,
                content: "A1".into(),
            },
            Message {
                role: Role::User,
                content: "U2".into(),
            },
        ]);
        let at = |s: &str| t.find(s).unwrap_or_else(|| panic!("{s} in {t}"));
        assert!(at("<system>") < at("S") && at("S") < at("</system>"));
        assert!(at("</system>") < at("U1") && at("U1") < at("A1") && at("A1") < at("U2"));
        assert!(t.contains("<assistant>\nA1\n</assistant>"), "{t}");
    }

    // ---- the answer (docs/adr/0081, アシスタントの役割) ----

    #[test]
    fn an_answer_must_match_the_schema() {
        assert_eq!(
            parse_answer(r#"{ "explanation": "x", "edits": [{"find":"a","replace":"b"}] }"#),
            Ok(r#"{"explanation":"x","edits":[{"find":"a","replace":"b"}]}"#.to_string())
        );
        for bad in [
            "not json",
            "[]",
            r#"{"explanation":"x"}"#,
            r#"{"edits":[]}"#,
            r#"{"explanation":1,"edits":[]}"#,
            r#"{"explanation":"x","edits":[{"find":"a"}]}"#,
            r#"{"explanation":"x","edits":[{"find":"a","replace":"b","more":1}]}"#,
            r#"{"explanation":"x","edits":[],"more":1}"#,
        ] {
            assert!(parse_answer(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn claude_gives_the_answer_in_structured_output_or_in_result() {
        let s = r#"{"type":"result","subtype":"success","is_error":false,"result":"","structured_output":{"explanation":"x","edits":[]}}"#;
        assert_eq!(claude_answer(s), Ok(OK.to_string()));
        let r = r#"{"type":"result","subtype":"success","is_error":false,"result":"{\"explanation\":\"x\",\"edits\":[]}"}"#;
        assert_eq!(claude_answer(r), Ok(OK.to_string()));
        let e =
            r#"{"type":"result","subtype":"success","is_error":true,"result":"Invalid API key"}"#;
        assert!(claude_answer(e).unwrap_err().contains("Invalid API key"));
        assert!(claude_answer("not json").is_err());
        let off = r#"{"type":"result","is_error":false,"structured_output":{"explanation":"x"}}"#;
        assert!(claude_answer(off).is_err());
    }

    // ---- finding the CLIs (docs/adr/0081) ----

    fn roots(d: &Path) -> Roots {
        Roots {
            home: Some(d.join("home")),
            resources: Some(d.join("res")),
            homebrew: d.join("brew"),
            path: Some(d.join("path").display().to_string()),
        }
    }

    /// A login shell that records it ran and prints where `name` is.
    fn shell(d: &Path, found: &Path) -> PathBuf {
        let sh = d.join("sh");
        script(
            &sh,
            &format!(
                "echo \"$@\" > '{}'\necho 'motd from the profile'\necho '{}'\n",
                d.join("shell-ran").display(),
                found.display()
            ),
        );
        sh
    }

    #[test]
    fn the_order_is_setting_localbin_homebrew_login_shell() {
        let d = testdir::fresh("find-cli");
        let r = roots(&d);
        let via_shell = d.join("mise/shims/claude");
        script(&via_shell, "exit 0\n");
        let sh = shell(&d, &via_shell);
        // nothing in the fixed places: the login shell's PATH
        assert_eq!(
            find(Connector::Claude, None, &r, Some(&sh)),
            Some(via_shell.clone())
        );
        assert_eq!(
            std::fs::read_to_string(d.join("shell-ran")).unwrap(),
            "-l -c command -v claude\n"
        );
        // never PATH of the process itself, nor the bundled resources
        script(&d.join("path/claude"), "exit 0\n");
        script(&d.join("res/claude"), "exit 0\n");
        std::fs::remove_file(d.join("shell-ran")).unwrap();
        assert_eq!(
            find(Connector::Claude, None, &r, Some(&sh)),
            Some(via_shell.clone())
        );
        script(&d.join("brew/bin/claude"), "exit 0\n");
        std::fs::remove_file(d.join("shell-ran")).unwrap();
        assert_eq!(
            find(Connector::Claude, None, &r, Some(&sh)),
            Some(d.join("brew/bin/claude"))
        );
        assert!(!d.join("shell-ran").exists(), "the shell is not asked");
        script(&d.join("home/.local/bin/claude"), "exit 0\n");
        assert_eq!(
            find(Connector::Claude, None, &r, Some(&sh)),
            Some(d.join("home/.local/bin/claude"))
        );
        script(&d.join("custom/claude"), "exit 0\n");
        let c = d.join("custom/claude").display().to_string();
        assert_eq!(
            find(Connector::Claude, Some(&c), &r, Some(&sh)),
            Some(d.join("custom/claude"))
        );
        // a configured path that is not there finds nothing
        assert_eq!(
            find(Connector::Claude, Some("/no/such/claude"), &r, Some(&sh)),
            None
        );
        assert_eq!(find(Connector::Local, None, &r, Some(&sh)), None);
    }

    #[test]
    fn codex_is_found_by_its_own_name() {
        let d = testdir::fresh("find-codex");
        let r = roots(&d);
        script(&d.join("home/.local/bin/claude"), "exit 0\n");
        assert_eq!(find(Connector::Codex, None, &r, None), None);
        script(&d.join("brew/bin/codex"), "exit 0\n");
        assert_eq!(
            find(Connector::Codex, None, &r, None),
            Some(d.join("brew/bin/codex"))
        );
    }

    #[test]
    fn the_login_shell_gives_nothing_but_an_executable_absolute_path() {
        let d = testdir::fresh("login");
        let sh = d.join("sh");
        script(&sh, "echo 'claude: aliased to claude --x'\n");
        assert_eq!(login_shell_find(&sh, "claude", SHELL_TIMEOUT), None);
        script(&sh, "echo /no/such/claude\n");
        assert_eq!(login_shell_find(&sh, "claude", SHELL_TIMEOUT), None);
        script(&sh, "exit 1\n");
        assert_eq!(login_shell_find(&sh, "claude", SHELL_TIMEOUT), None);
        script(&sh, "sleep 30\n");
        let t0 = std::time::Instant::now();
        assert_eq!(
            login_shell_find(&sh, "claude", Duration::from_millis(500)),
            None
        );
        assert!(t0.elapsed() < Duration::from_secs(5));
        assert_eq!(
            login_shell_find(&d.join("none"), "claude", SHELL_TIMEOUT),
            None
        );
    }

    #[test]
    fn the_ids_and_names_of_the_connectors() {
        assert_eq!(Connector::Local.id(), "local");
        assert_eq!(Connector::Claude.id(), "claude");
        assert_eq!(Connector::Codex.id(), "codex");
        assert_eq!(Connector::Gemini.id(), "gemini");
        assert_eq!(Connector::Local.program(), None);
        assert_eq!(Connector::Claude.program(), Some("claude"));
        assert_eq!(Connector::Codex.program(), Some("codex"));
        assert_eq!(Connector::Gemini.program(), Some("gemini"));
        assert_eq!(Connector::Claude.name(), "Claude Code");
        assert_eq!(Connector::Codex.name(), "Codex");
        assert_eq!(Connector::Gemini.name(), "Gemini");
        let c: Connector = serde_json::from_str(r#""codex""#).unwrap();
        assert_eq!(c, Connector::Codex);
        let g: Connector = serde_json::from_str(r#""gemini""#).unwrap();
        assert_eq!(g, Connector::Gemini);
        assert!(serde_json::from_str::<Connector>(r#""sh""#).is_err());
    }

    // ---- ADR 0310: Gemini connector ----

    fn recording_curl(path: &Path, record: &Path, body_copy: &Path, response: &str) {
        script(
            path,
            &format!(
                r#"r='{r}'
b='{b}'
for a in "$@"; do
  echo "[$a]" >> "$r"
  case "$a" in
    @*) cp "${{a#@}}" "$b" ;;
  esac
done
echo '--' >> "$r"
cat >> "$r"
{resp}
"#,
                r = record.display(),
                b = body_copy.display(),
                resp = response,
            ),
        );
    }

    fn recording_gemini_cli(path: &Path, record: &Path, response: &str) {
        script(
            path,
            &format!(
                r#"r='{r}'
pwd > "$r"
ls -A >> "$r"
echo "NO_COLOR=${{NO_COLOR:-}}" >> "$r"
echo '--' >> "$r"
for a in "$@"; do echo "[$a]" >> "$r"; done
echo '--' >> "$r"
cat >> "$r"
{resp}
"#,
                r = record.display(),
                resp = response,
            ),
        );
    }

    #[test]
    fn adr0310_i1_unapproved_gemini_starts_neither_curl_nor_cli() {
        let d = testdir::fresh("adr0310-i1");
        let record = d.join("started");
        let curl = d.join("bin/curl");
        let cli = d.join("bin/gemini");
        let body_copy = d.join("body.json");
        recording_curl(&curl, &record, &body_copy, "printf 'ok\\n200'");
        recording_gemini_cli(&cli, &record, "echo '{}'");

        let calls = Cell::new(0);
        let api_err = ask_gemini_with_material(
            false,
            None,
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GeminiOptions {
                config: &GeminiConfig::default(),
                api_key: Some("AIza-test-key"),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        );
        assert!(api_err.is_err());
        assert!(!record.exists(), "curl must not start when unapproved");
        assert_eq!(calls.get(), 0);

        let cli_cfg = GeminiConfig {
            mode: GeminiMode::Cli,
            ..GeminiConfig::default()
        };
        let cli_err = ask_gemini_with_material(
            false,
            Some(&cli),
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GeminiOptions {
                config: &cli_cfg,
                api_key: None,
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        );
        assert!(cli_err.is_err());
        assert!(
            !record.exists(),
            "gemini cli must not start when unapproved"
        );
        assert_eq!(calls.get(), 0);
    }

    #[test]
    fn adr0310_i2_i6_api_key_never_appears_in_argv_or_failure_messages() {
        let secret = "AIzaSySecretKey12345";
        let d = testdir::fresh("adr0310-i2");
        let record = d.join("curl.log");
        let body_copy = d.join("body.json");
        let curl = d.join("bin/curl");
        recording_curl(
            &curl,
            &record,
            &body_copy,
            &format!("echo 'bad key {secret}' >&2\nexit 22\n"),
        );
        let calls = Cell::new(0);
        let a = ask_gemini_with_material(
            true,
            None,
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GeminiOptions {
                config: &GeminiConfig::default(),
                api_key: Some(secret),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        let why = a.fallback_reason.unwrap();
        assert_eq!(why.from, Connector::Gemini);
        assert_eq!(why.kind, FailKind::Exit);
        assert!(!why.message.contains(secret), "{}", why.message);
        let log = std::fs::read_to_string(&record).unwrap();
        let (argv_part, stdin_part) = log.split_once("--\n").unwrap();
        assert!(
            !argv_part.contains(secret),
            "key leaked to argv: {argv_part}"
        );
        assert!(
            !argv_part.contains("[-L]"),
            "redirect flag -L must not be passed"
        );
        assert!(
            stdin_part.contains(&format!("header = \"x-goog-api-key: {secret}\"")),
            "key must be sent via curl -K - stdin"
        );
        assert!(
            !std::fs::read_to_string(&body_copy)
                .unwrap()
                .contains(secret),
            "key must not appear in request body"
        );
    }

    #[test]
    fn adr0310_i2_invalid_api_key_is_rejected_without_starting_curl() {
        for bad in [
            "", "   ", "a\"b", "a'b", "a\\b", "a\nb", "a\rb", "a\x00b", "a\x7fb",
        ] {
            assert!(!valid_gemini_api_key(bad), "should reject {bad:?}");
            let d = testdir::fresh("adr0310-i2-bad");
            let record = d.join("started");
            let curl = d.join("bin/curl");
            recording_curl(&curl, &record, &d.join("b.json"), "printf 'ok\\n200'");
            let calls = Cell::new(0);
            let a = ask_gemini_with_material(
                true,
                None,
                &d,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                GeminiOptions {
                    config: &GeminiConfig::default(),
                    api_key: Some(bad),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert!(!record.exists(), "curl must not start for bad key {bad:?}");
            let why = a.fallback_reason.unwrap();
            assert_eq!(why.kind, FailKind::Start);
            if !bad.is_empty() && !bad.trim().is_empty() {
                assert!(!why.message.contains(bad), "{}", why.message);
            }
        }
    }

    #[test]
    fn adr0310_i3_endpoint_and_model_are_strictly_validated() {
        let default_url = gemini_api_url(&GeminiConfig::default()).unwrap();
        assert_eq!(
            default_url,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
        );
        let vertex = GeminiConfig {
            mode: GeminiMode::Api,
            model: "gemini-2.5-flash".into(),
            endpoint: Some("https://us-central1-aiplatform.googleapis.com".into()),
        };
        assert_eq!(
            gemini_api_url(&vertex).unwrap(),
            "https://us-central1-aiplatform.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
        );
        let vertex_models = GeminiConfig {
            mode: GeminiMode::Api,
            model: "gemini-2.5-flash".into(),
            endpoint: Some(
                "https://asia-northeast1-aiplatform.googleapis.com/v1/projects/p/locations/asia-northeast1/publishers/google/models".into(),
            ),
        };
        assert!(gemini_api_url(&vertex_models)
            .unwrap()
            .ends_with("/models/gemini-2.5-flash:generateContent"));

        for bad_endpoint in [
            "http://generativelanguage.googleapis.com",
            "https://evil.example/v1beta/models",
            "https://generativelanguage.googleapis.com?key=abc",
            "https://generativelanguage.googleapis.com#frag",
            "https://user:pass@generativelanguage.googleapis.com",
            "https://generativelanguage.googleapis.com:8443",
            "https://evil-aiplatform.googleapis.com/../../etc",
            "https://-aiplatform.googleapis.com",
            "https://generativelanguage.googleapis.com.evil.example",
        ] {
            let cfg = GeminiConfig {
                mode: GeminiMode::Api,
                model: "gemini-2.5-flash".into(),
                endpoint: Some(bad_endpoint.into()),
            };
            assert!(
                gemini_api_url(&cfg).is_err(),
                "should reject {bad_endpoint}"
            );
        }
        for bad_model in ["", "a/b", "../x", "m?key=1", "m b", "m:generateContent"] {
            let cfg = GeminiConfig {
                mode: GeminiMode::Api,
                model: bad_model.into(),
                endpoint: None,
            };
            assert!(
                gemini_api_url(&cfg).is_err(),
                "should reject model {bad_model}"
            );
        }
    }

    #[test]
    fn adr0310_i4_cli_mode_uses_empty_dir_no_color_sandbox_and_plan_mode() {
        let d = testdir::fresh("adr0310-i4");
        let tmp = d.join("tmp");
        std::fs::create_dir_all(&tmp).unwrap();
        let record = d.join("cli.log");
        let cli = d.join("bin/gemini");
        let envelope = format!(r#"{{"response":{}}}"#, serde_json::to_string(OK).unwrap());
        recording_gemini_cli(&cli, &record, &format!("printf '%s\\n' '{}'\n", envelope));

        let calls = Cell::new(0);
        let a = ask_gemini_with_material(
            true,
            Some(&cli),
            &tmp,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GeminiOptions {
                config: &GeminiConfig {
                    mode: GeminiMode::Cli,
                    ..GeminiConfig::default()
                },
                api_key: None,
                curl: Path::new("/bin/false"),
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(a.connector, Connector::Gemini);
        assert_eq!(a.answer, OK);
        assert_eq!(calls.get(), 0);

        let log = std::fs::read_to_string(&record).unwrap();
        let mut parts = log.splitn(3, "--\n");
        let head: Vec<&str> = parts.next().unwrap().lines().collect();
        assert!(head[0].starts_with(&tmp.canonicalize().unwrap().display().to_string()));
        assert_eq!(head.last().copied(), Some("NO_COLOR=1"));
        assert_eq!(head.len(), 2, "working folder must be empty: {head:?}");
        let args: Vec<&str> = parts
            .next()
            .unwrap()
            .lines()
            .map(|l| l.trim_start_matches('[').trim_end_matches(']'))
            .collect();
        assert!(
            args.windows(2).any(|w| w == ["--output-format", "json"]),
            "{args:?}"
        );
        assert!(args.contains(&"--sandbox"), "{args:?}");
        assert!(
            args.windows(2).any(|w| w == ["--approval-mode", "plan"]),
            "{args:?}"
        );
        assert!(args.contains(&"-p"), "{args:?}");
        let stdin = parts.next().unwrap_or("");
        assert_eq!(stdin, prompt_text(&messages()));
        assert_eq!(
            std::fs::read_dir(&tmp).unwrap().count(),
            0,
            "tmp dir removed"
        );
    }

    #[test]
    fn adr0310_i5_i6_schema_mismatch_and_http_errors_fall_back_once() {
        let d = testdir::fresh("adr0310-i5-i6");
        let curl = d.join("bin/curl");
        let bad_api_bodies = [
            // malformed JSON text
            r#"{"candidates":[{"content":{"parts":[{"text":"not json"}]}}]}"#,
            // unknown field
            r#"{"candidates":[{"content":{"parts":[{"text":"{\"explanation\":\"x\",\"edits\":[],\"extra\":1}"}]}}]}"#,
            // markdown fence around JSON
            r#"{"candidates":[{"content":{"parts":[{"text":"```json\n{\"explanation\":\"x\",\"edits\":[]}\n```"}]}}]}"#,
            // manuscript=false with file field
            r#"{"candidates":[{"content":{"parts":[{"text":"{\"explanation\":\"x\",\"edits\":[{\"find\":\"a\",\"replace\":\"b\",\"file\":\"c.gm\"}]}"}]}}]}"#,
        ];
        for body in bad_api_bodies {
            let record = d.join("r.log");
            let body_copy = d.join("b.json");
            recording_curl(
                &curl,
                &record,
                &body_copy,
                &format!("printf '%s\\n200' '{}'\n", body.replace('\'', "'\\''")),
            );
            let calls = Cell::new(0);
            let a = ask_gemini_with_material(
                true,
                None,
                &d,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                GeminiOptions {
                    config: &GeminiConfig::default(),
                    api_key: Some("AIza-ok-key"),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert_eq!(calls.get(), 1);
            let why = a.fallback_reason.unwrap();
            assert_eq!(why.from, Connector::Gemini);
            assert_eq!(why.kind, FailKind::Schema, "{body}");
        }

        // HTTP 500 falls back with FailKind::Exit
        recording_curl(
            &curl,
            &d.join("r500.log"),
            &d.join("b500.json"),
            r#"printf '{"error":{"message":"server error"}}\n500'"#,
        );
        let calls = Cell::new(0);
        let a = ask_gemini_with_material(
            true,
            None,
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GeminiOptions {
                config: &GeminiConfig::default(),
                api_key: Some("AIza-ok-key"),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        let why = a.fallback_reason.unwrap();
        assert_eq!(why.from, Connector::Gemini);
        assert_eq!(why.kind, FailKind::Exit);
        assert!(why.message.contains("500"), "{}", why.message);

        // CLI markdown fence yields FailKind::Schema
        let cli = d.join("bin/gemini");
        let fenced = r#"{"response":"```json\n{\"explanation\":\"x\",\"edits\":[]}\n```"}"#;
        recording_gemini_cli(
            &cli,
            &d.join("cli-fence.log"),
            &format!("printf '%s\\n' '{}'\n", fenced),
        );
        let calls = Cell::new(0);
        let a = ask_gemini_with_material(
            true,
            Some(&cli),
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GeminiOptions {
                config: &GeminiConfig {
                    mode: GeminiMode::Cli,
                    ..GeminiConfig::default()
                },
                api_key: None,
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(a.fallback_reason.unwrap().kind, FailKind::Schema);
    }

    #[test]
    fn adr0310_i6_manuscript_context_overflow_retries_without_material_then_errors_without_local() {
        let d = testdir::fresh("adr0310-i6-overflow");
        let curl = d.join("bin/curl");
        let count_file = d.join("count");
        script(
            &curl,
            &format!(
                r#"cat > /dev/null
n=0
[ -f '{c}' ] && n=$(cat '{c}')
n=$((n + 1))
echo "$n" > '{c}'
printf '{{"error":{{"message":"The input token count exceeds the maximum number of tokens allowed"}}}}\n400'
"#,
                c = count_file.display()
            ),
        );
        let calls = Cell::new(0);
        let err = ask_gemini_with_material(
            true,
            None,
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &["MATERIAL".into()],
                manuscript: true,
            },
            GeminiOptions {
                config: &GeminiConfig::default(),
                api_key: Some("AIza-ok-key"),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap_err();
        assert_eq!(
            calls.get(),
            0,
            "must not fall back to local on manuscript overflow"
        );
        assert!(err.contains("コンテキスト上限"), "{err}");
        assert_eq!(std::fs::read_to_string(&count_file).unwrap().trim(), "2");
    }

    #[test]
    fn adr0310_i7_cancel_flag_kills_process_cleans_tmp_and_skips_local_fallback() {
        let d = testdir::fresh("adr0310-i7");
        let tmp = d.join("tmp");
        std::fs::create_dir_all(&tmp).unwrap();
        let curl = d.join("bin/curl");
        script(&curl, "cat > /dev/null\nsleep 30\n");
        let cancel = std::sync::Arc::new(AtomicBool::new(false));
        let cancel_bg = std::sync::Arc::clone(&cancel);
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(120));
            cancel_bg.store(true, Ordering::SeqCst);
        });
        let t0 = Instant::now();
        let calls = Cell::new(0);
        let err = ask_gemini_with_material(
            true,
            None,
            &tmp,
            Duration::from_secs(30),
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GeminiOptions {
                config: &GeminiConfig::default(),
                api_key: Some("AIza-ok-key"),
                curl: &curl,
                cancel: Some(&cancel),
            },
            local_ok(&calls),
        )
        .unwrap_err();
        t.join().unwrap();
        assert!(t0.elapsed() < Duration::from_secs(5), "{:?}", t0.elapsed());
        assert_eq!(calls.get(), 0, "must not fall back to local when cancelled");
        assert!(err.contains("中止"), "{err}");
        assert_eq!(
            std::fs::read_dir(&tmp).unwrap().count(),
            0,
            "tmp dir removed"
        );
    }

    #[test]
    fn adr0310_i10_gemini_notice_covers_google_training_and_cli_limits() {
        let text = notice(Connector::Gemini);
        for needle in [
            "Google",
            "頼み",
            "対象",
            "資料",
            "無料枠",
            "学習",
            "人手レビュー",
            "有料",
            "学習に使われません",
            "--sandbox",
            "--approval-mode plan",
            "コマンドの実行",
            "読み取り",
            "セッション履歴",
        ] {
            assert!(text.contains(needle), "missing {needle:?} in: {text}");
        }
    }
}
