//! The assistant's connectors to the writer's Claude Code, Codex, Gemini, and
//! Grok (docs/adr/0081, docs/adr/0310, docs/adr/0311, docs/adr/0313, コネクタ):
//! calling the official Anthropic Messages, OpenAI Responses, Gemini, and xAI
//! Grok APIs through `/usr/bin/curl`, or running opt-in unmodified `claude`,
//! `codex`, and `gemini` CLIs without a terminal on the request, and asking the
//! local connector again once when they fail. A connector the writer has not
//! approved is never started.

use crate::llama::{Message, Role};
use crate::platform;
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
/// The system curl binary used for API modes (docs/adr/0310, docs/adr/0311, docs/adr/0313).
pub const CURL_PATH: &str = "/usr/bin/curl";
/// The default Claude model ID when `claudeModel` is omitted (docs/adr/0313).
/// Subject to live verification against Anthropic's model catalog.
pub const DEFAULT_CLAUDE_MODEL: &str = "claude-sonnet-4-6";
/// The default `max_tokens` sent to Anthropic Messages API (docs/adr/0313).
/// Subject to live verification.
pub const DEFAULT_CLAUDE_MAX_TOKENS: u32 = 8192;
/// The official Anthropic Messages API endpoint (docs/adr/0313).
pub const CLAUDE_MESSAGES_URL: &str = "https://api.anthropic.com/v1/messages";
/// The default Codex (OpenAI) model ID when `codexModel` is omitted (docs/adr/0313).
/// Subject to live verification against OpenAI's model catalog.
pub const DEFAULT_CODEX_MODEL: &str = "gpt-5";
/// The official OpenAI Responses API endpoint (docs/adr/0313).
pub const CODEX_RESPONSES_URL: &str = "https://api.openai.com/v1/responses";
/// The default Gemini model ID when `geminiModel` is unset or empty (docs/adr/0310).
pub const DEFAULT_GEMINI_MODEL: &str = "gemini-2.5-flash";
/// The default Grok model ID when `grokModel` is omitted (docs/adr/0311).
/// Subject to live verification of `/v1/models` and pricing.
pub const DEFAULT_GROK_MODEL: &str = "grok-4.7";
/// The default xAI Grok Responses API endpoint (docs/adr/0311).
pub const GROK_RESPONSES_URL: &str = "https://api.x.ai/v1/responses";
/// The optional legacy xAI Grok Chat Completions API endpoint (docs/adr/0311).
pub const GROK_CHAT_COMPLETIONS_URL: &str = "https://api.x.ai/v1/chat/completions";
// ADR 0189: not an error text
const GEMINI_CLI_PROMPT: &str = "標準入力の指示と対象に従い、JSON だけで答えてください。";

/// The fixed places searched after the setting and before the login shell's
/// PATH: ~/.local/bin, then Homebrew (docs/adr/0081).
pub const ORDER: [Place; 2] = [Place::LocalBin, Place::Homebrew];

/// A connector the request goes to (docs/adr/0081, docs/adr/0310, docs/adr/0311).
#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Connector {
    Local,
    Claude,
    Codex,
    Gemini,
    Grok,
}

impl Connector {
    pub fn id(self) -> &'static str {
        match self {
            Connector::Local => "local",
            Connector::Claude => "claude",
            Connector::Codex => "codex",
            Connector::Gemini => "gemini",
            Connector::Grok => "grok",
        }
    }

    /// The program the connector runs; none for API-only or local connectors.
    pub fn program(self) -> Option<&'static str> {
        match self {
            Connector::Local | Connector::Grok => None,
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
            Connector::Grok => "Grok",
        }
    }
}

/// How `Connector::Claude` or `Connector::Codex` runs (docs/adr/0313):
/// API mode (default) or opt-in CLI mode.
#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ConnectorMode {
    #[default]
    Api,
    Cli,
}

/// Non-secret configuration for `Connector::Claude` or `Connector::Codex` (docs/adr/0313).
/// API keys are never stored here; they are read from `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApiConnectorConfig {
    pub mode: ConnectorMode,
    pub model: String,
    pub endpoint: Option<String>,
}

/// Runtime options for invoking `Connector::Claude` or `Connector::Codex` (docs/adr/0313).
pub struct ApiConnectorOptions<'a> {
    pub config: &'a ApiConnectorConfig,
    pub api_key: Option<&'a str>,
    pub curl: &'a Path,
    pub cancel: Option<&'a AtomicBool>,
}

fn api_connector_config_from_value(
    config: &serde_json::Value,
    mode_key: &str,
    model_key: &str,
    endpoint_key: &str,
    default_model: &str,
) -> ApiConnectorConfig {
    let mode = match config.get(mode_key).and_then(|v| v.as_str()) {
        Some("cli") => ConnectorMode::Cli,
        _ => ConnectorMode::Api,
    };
    let model = match config.get(model_key) {
        None | Some(serde_json::Value::Null) => default_model.to_string(),
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(_) => String::new(),
    };
    let endpoint = match config.get(endpoint_key) {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        Some(_) => Some(String::new()),
    };
    ApiConnectorConfig {
        mode,
        model,
        endpoint,
    }
}

/// Reads `claudeMode`, `claudeModel`, and `claudeEndpoint` from `config.json` (docs/adr/0313, I7).
pub fn claude_config_from_value(config: &serde_json::Value) -> ApiConnectorConfig {
    api_connector_config_from_value(
        config,
        "claudeMode",
        "claudeModel",
        "claudeEndpoint",
        DEFAULT_CLAUDE_MODEL,
    )
}

/// Reads `codexMode`, `codexModel`, and `codexEndpoint` from `config.json` (docs/adr/0313, I7).
pub fn codex_config_from_value(config: &serde_json::Value) -> ApiConnectorConfig {
    api_connector_config_from_value(
        config,
        "codexMode",
        "codexModel",
        "codexEndpoint",
        DEFAULT_CODEX_MODEL,
    )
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

fn valid_model_id(model: &str) -> bool {
    !model.is_empty()
        && model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn valid_api_key(key: &str) -> bool {
    !key.trim().is_empty()
        && !key
            .bytes()
            // Reject control chars, DEL, double quote, single quote, and backslash.
            .any(|b| b < 0x20 || b == 0x7f || matches!(b, 0x22 | 0x27 | 0x5c))
}

/// Validates a Gemini model ID against `^[a-zA-Z0-9._-]+$` (docs/adr/0310, I3).
pub fn valid_gemini_model(model: &str) -> bool {
    valid_model_id(model)
}

/// Validates `GEMINI_API_KEY` before passing it to `curl -K -` (docs/adr/0310, I2):
/// non-empty, not whitespace-only, and free of quotes, backslashes, newlines, and control chars.
pub fn valid_gemini_api_key(key: &str) -> bool {
    valid_api_key(key)
}

/// Validates a Claude model ID against `^[a-zA-Z0-9._-]+$` (docs/adr/0313, I5).
pub fn valid_claude_model(model: &str) -> bool {
    valid_model_id(model)
}

/// Validates a Codex model ID against `^[a-zA-Z0-9._-]+$` (docs/adr/0313, I5).
pub fn valid_codex_model(model: &str) -> bool {
    valid_model_id(model)
}

/// Validates `ANTHROPIC_API_KEY` before passing it to `curl -K -` (docs/adr/0313, I4).
pub fn valid_anthropic_api_key(key: &str) -> bool {
    valid_api_key(key)
}

/// Validates `OPENAI_API_KEY` before passing it to `curl -K -` (docs/adr/0313, I4).
pub fn valid_openai_api_key(key: &str) -> bool {
    valid_api_key(key)
}

fn validate_exact_https_endpoint(
    raw: &str,
    label: &str,
    expected_host: &str,
    expected_url: &str,
) -> Result<(), Failure> {
    if raw
        .bytes()
        // Reject whitespace, control chars, DEL, '?', '#', double quote, single quote, and backslash.
        .any(|b| b <= 0x20 || b == 0x7f || matches!(b, b'?' | b'#' | 0x22 | 0x27 | 0x5c))
    {
        return Err(fail(
            FailKind::Start,
            format!("error[A06079]: {label} のエンドポイント URL に使えない文字が含まれています"),
        ));
    }
    let Some(rest) = raw.strip_prefix("https://") else {
        return Err(fail(
            FailKind::Start,
            format!("error[A06082]: {label} のエンドポイントは HTTPS URL のみです"),
        ));
    };
    let authority = match rest.find('/') {
        Some(idx) => &rest[..idx],
        None => rest,
    };
    if authority.contains('@') || authority.contains(':') {
        return Err(fail(
            FailKind::Start,
            format!(
                "error[A06085]: {label} のエンドポイントにユーザー情報やポート番号は指定できません"
            ),
        ));
    }
    if authority != expected_host {
        return Err(fail(
            FailKind::Start,
            format!("error[A06088]: 許可されていない {label} のエンドポイントです：{authority}"),
        ));
    }
    if raw != expected_url {
        return Err(fail(
            FailKind::Start,
            format!("error[A06091]: {label} のエンドポイントのパスが正しくありません"),
        ));
    }
    Ok(())
}

/// Validates the Claude model ID and optional endpoint URL (docs/adr/0313, I5).
pub fn claude_api_url(cfg: &ApiConnectorConfig) -> Result<String, Failure> {
    if !valid_claude_model(&cfg.model) {
        return Err(fail(
            FailKind::Start,
            format!(
                "error[A06076]: {} のモデル名が正しくありません：{}",
                Connector::Claude.name(),
                cfg.model
            ),
        ));
    }
    if let Some(raw) = cfg.endpoint.as_deref() {
        validate_exact_https_endpoint(
            raw,
            Connector::Claude.name(),
            "api.anthropic.com",
            CLAUDE_MESSAGES_URL,
        )?;
    }
    Ok(CLAUDE_MESSAGES_URL.to_string())
}

/// Validates the Codex model ID and optional endpoint URL (docs/adr/0313, I5).
pub fn codex_api_url(cfg: &ApiConnectorConfig) -> Result<String, Failure> {
    if !valid_codex_model(&cfg.model) {
        return Err(fail(
            FailKind::Start,
            format!(
                "error[A06076]: {} のモデル名が正しくありません：{}",
                Connector::Codex.name(),
                cfg.model
            ),
        ));
    }
    if let Some(raw) = cfg.endpoint.as_deref() {
        validate_exact_https_endpoint(
            raw,
            Connector::Codex.name(),
            "api.openai.com",
            CODEX_RESPONSES_URL,
        )?;
    }
    Ok(CODEX_RESPONSES_URL.to_string())
}

/// The allowed xAI Grok API endpoints (docs/adr/0311).
#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum GrokEndpoint {
    #[default]
    Responses,
    ChatCompletions,
}

impl GrokEndpoint {
    pub fn url(self) -> &'static str {
        match self {
            GrokEndpoint::Responses => GROK_RESPONSES_URL,
            GrokEndpoint::ChatCompletions => GROK_CHAT_COMPLETIONS_URL,
        }
    }
}

/// Non-secret configuration for `Connector::Grok` (docs/adr/0311).
/// The API key is never stored here; it is read from `XAI_API_KEY`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GrokConfig {
    pub model: String,
    pub endpoint: GrokEndpoint,
}

impl Default for GrokConfig {
    fn default() -> Self {
        Self {
            model: DEFAULT_GROK_MODEL.into(),
            endpoint: GrokEndpoint::Responses,
        }
    }
}

/// Runtime options for invoking `Connector::Grok` (docs/adr/0311).
pub struct GrokOptions<'a> {
    pub config: &'a GrokConfig,
    pub api_key: Option<&'a str>,
    pub curl: &'a Path,
    pub cancel: Option<&'a AtomicBool>,
}

/// Validates a Grok model ID against `^[a-zA-Z0-9._-]+$` (docs/adr/0311, I4).
pub fn valid_grok_model(model: &str) -> bool {
    valid_model_id(model)
}

/// Validates `XAI_API_KEY` before passing it to `curl -K -` (docs/adr/0311, I3):
/// non-empty, not whitespace-only, and free of quotes, backslashes, newlines, and control chars.
pub fn valid_grok_api_key(key: &str) -> bool {
    valid_api_key(key)
}

/// The error returned when `XAI_API_KEY` is missing or malformed (docs/adr/0311, I3).
pub fn grok_api_key_error() -> &'static str {
    "error[A06093]: XAI_API_KEY が設定されていないか、形式が正しくありません"
}

/// Validates a `grokEndpoint` URL and converts it to `GrokEndpoint` (docs/adr/0311, I4).
pub fn validate_grok_endpoint_url(raw: &str) -> Result<GrokEndpoint, Failure> {
    if raw
        .bytes()
        // Reject whitespace, control chars, DEL, '?', '#', double quote, single quote, and backslash.
        .any(|b| b <= 0x20 || b == 0x7f || matches!(b, b'?' | b'#' | 0x22 | 0x27 | 0x5c))
    {
        return Err(fail(
            FailKind::Start,
            "error[A06078]: Grok のエンドポイント URL に使えない文字が含まれています",
        ));
    }
    let Some(rest) = raw.strip_prefix("https://") else {
        return Err(fail(
            FailKind::Start,
            "error[A06081]: Grok のエンドポイントは HTTPS URL のみです",
        ));
    };
    let authority = match rest.find('/') {
        Some(idx) => &rest[..idx],
        None => rest,
    };
    if authority.contains('@') || authority.contains(':') {
        return Err(fail(
            FailKind::Start,
            "error[A06084]: Grok のエンドポイントにユーザー情報やポート番号は指定できません",
        ));
    }
    if authority != "api.x.ai" {
        return Err(fail(
            FailKind::Start,
            format!("error[A06087]: 許可されていない Grok のエンドポイントです：{authority}"),
        ));
    }
    match raw {
        GROK_RESPONSES_URL => Ok(GrokEndpoint::Responses),
        GROK_CHAT_COMPLETIONS_URL => Ok(GrokEndpoint::ChatCompletions),
        _ => Err(fail(
            FailKind::Start,
            "error[A06090]: Grok のエンドポイントのパスが正しくありません",
        )),
    }
}

/// Reads and validates `grokModel` and `grokEndpoint` from `config.json` (docs/adr/0311, I4).
pub fn grok_config_from_value(config: &serde_json::Value) -> Result<GrokConfig, Failure> {
    let model = match config.get("grokModel") {
        None | Some(serde_json::Value::Null) => DEFAULT_GROK_MODEL.to_string(),
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(_) => String::new(),
    };
    if !valid_grok_model(&model) {
        return Err(fail(
            FailKind::Start,
            format!("error[A06075]: Grok のモデル名が正しくありません：{model}"),
        ));
    }
    let endpoint = match config.get("grokEndpoint") {
        None | Some(serde_json::Value::Null) => GrokEndpoint::Responses,
        Some(serde_json::Value::String(s)) => validate_grok_endpoint_url(s)?,
        Some(_) => {
            return Err(fail(
                FailKind::Start,
                "error[A06081]: Grok のエンドポイントは HTTPS URL のみです",
            ));
        }
    };
    Ok(GrokConfig { model, endpoint })
}

/// Validates the Grok model ID and returns its canonical HTTPS endpoint URL (docs/adr/0311, I4).
pub fn grok_api_url(cfg: &GrokConfig) -> Result<String, Failure> {
    if !valid_grok_model(&cfg.model) {
        return Err(fail(
            FailKind::Start,
            format!(
                "error[A06075]: Grok のモデル名が正しくありません：{}",
                cfg.model
            ),
        ));
    }
    Ok(cfg.endpoint.url().to_string())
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
            format!(
                "error[A06074]: Gemini のモデル名が正しくありません：{}",
                cfg.model
            ),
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
            "error[A06077]: Gemini のエンドポイント URL に使えない文字が含まれています",
        ));
    }
    let Some(rest) = raw.strip_prefix("https://") else {
        return Err(fail(
            FailKind::Start,
            "error[A06080]: Gemini のエンドポイントは HTTPS URL のみです",
        ));
    };
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if authority.contains('@') || authority.contains(':') {
        return Err(fail(
            FailKind::Start,
            "error[A06083]: Gemini のエンドポイントにユーザー情報やポート番号は指定できません",
        ));
    }
    if authority != "generativelanguage.googleapis.com" && !valid_vertex_host(authority) {
        return Err(fail(
            FailKind::Start,
            format!("error[A06086]: 許可されていない Gemini のエンドポイントです：{authority}"),
        ));
    }
    if path.split('/').any(|seg| seg == "..") {
        return Err(fail(
            FailKind::Start,
            "error[A06089]: Gemini のエンドポイントのパスが正しくありません",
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
            "error[A06089]: Gemini のエンドポイントのパスが正しくありません",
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
#[cfg(all(test, unix))]
fn schema_line() -> String {
    crate::llama::answer_schema(false).to_string()
}

/// The reason given when the program of a connector is not found.
pub fn not_found(c: Connector) -> String {
    format!("error[A06105]: {} が見つかりません", c.name())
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

/// The arguments of `curl` for API connectors (docs/adr/0310, docs/adr/0311):
/// no `-L` redirect following; API key arrives on stdin via `-K -`.
pub fn api_curl_args(url: &str, body_path: &Path) -> Vec<String> {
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

/// The arguments of `curl` for Gemini API mode (docs/adr/0310).
pub fn gemini_curl_args(url: &str, body_path: &Path) -> Vec<String> {
    api_curl_args(url, body_path)
}

/// The arguments of `curl` for Claude API mode (docs/adr/0313): reuses
/// `api_curl_args` and adds the required `anthropic-version` header.
pub fn claude_curl_args(url: &str, body_path: &Path) -> Vec<String> {
    let mut args = api_curl_args(url, body_path);
    let pos = args.iter().position(|a| a == "--").unwrap_or(args.len());
    args.insert(pos, "anthropic-version: 2023-06-01".into());
    args.insert(pos, "-H".into());
    args
}

fn claude_api_body(
    cfg: &ApiConnectorConfig,
    messages: &[Message],
    manuscript: bool,
) -> serde_json::Value {
    let system = messages
        .iter()
        .filter(|m| m.role == Role::System)
        .map(|m| m.content.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");
    let msgs: Vec<serde_json::Value> = messages
        .iter()
        .filter(|m| m.role != Role::System)
        .map(|m| {
            let role = match m.role {
                Role::User => "user",
                Role::Assistant => "assistant",
                Role::System => unreachable!(),
            };
            serde_json::json!({
                "role": role,
                "content": m.content,
            })
        })
        .collect();
    let mut body = serde_json::json!({
        "model": cfg.model,
        "max_tokens": DEFAULT_CLAUDE_MAX_TOKENS,
        "messages": msgs,
        "output_config": {
            "format": {
                "type": "json_schema",
                "schema": crate::llama::answer_schema(manuscript),
            },
        },
    });
    if !system.is_empty() {
        body["system"] = serde_json::json!(system);
    }
    body
}

/// Parses the HTTP body + status code returned by `curl -w '\n%{http_code}'`
/// for Anthropic Messages API mode (docs/adr/0313).
fn claude_api_answer_for(ran: &Ran, manuscript: bool, secret: &str) -> Result<String, Failure> {
    let v = parse_http_json(Connector::Claude, ran, secret)?;
    match v.get("stop_reason").and_then(|r| r.as_str()) {
        Some("refusal") => {
            return Err(fail(
                FailKind::Exit,
                "error[A06072]: Claude Code が応答を拒否しました",
            ));
        }
        Some("max_tokens") => {
            return Err(fail(
                FailKind::Exit,
                "error[A06073]: Claude Code の応答が上限トークンで切れました",
            ));
        }
        _ => {}
    }
    let text = v
        .get("content")
        .and_then(|c| c.as_array())
        .map(|blocks| {
            blocks
                .iter()
                .filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("text"))
                .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                .collect::<String>()
        })
        .unwrap_or_default();
    if text.is_empty() {
        return Err(fail(
            FailKind::Schema,
            format!(
                "error[A06071]: {} の応答に本文がありません",
                Connector::Claude.name()
            ),
        ));
    }
    parse_answer_for(&text, manuscript).map_err(|e| fail(FailKind::Schema, e))
}

fn responses_api_body(model: &str, messages: &[Message], manuscript: bool) -> serde_json::Value {
    let schema = crate::llama::answer_schema(manuscript);
    let instructions = messages
        .iter()
        .filter(|m| m.role == Role::System)
        .map(|m| m.content.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");
    let input: Vec<serde_json::Value> = messages
        .iter()
        .filter(|m| m.role != Role::System)
        .map(|m| {
            let role = match m.role {
                Role::User => "user",
                Role::Assistant => "assistant",
                Role::System => unreachable!(),
            };
            serde_json::json!({
                "role": role,
                "content": m.content,
            })
        })
        .collect();
    let mut body = serde_json::json!({
        "model": model,
        "input": input,
        "store": false,
        "text": {
            "format": {
                "type": "json_schema",
                "name": "aleph_answer",
                "strict": true,
                "schema": schema,
            },
        },
    });
    if !instructions.is_empty() {
        body["instructions"] = serde_json::json!(instructions);
    }
    body
}

fn responses_output_text(v: &serde_json::Value) -> String {
    v.get("output")
        .and_then(|o| o.as_array())
        .map(|items| {
            items
                .iter()
                .filter(|item| {
                    item.get("type").and_then(|t| t.as_str()) == Some("message")
                        && item.get("role").and_then(|r| r.as_str()) == Some("assistant")
                })
                .filter_map(|item| item.get("content").and_then(|c| c.as_array()))
                .flatten()
                .filter(|part| part.get("type").and_then(|t| t.as_str()) == Some("output_text"))
                .filter_map(|part| part.get("text").and_then(|t| t.as_str()))
                .collect::<String>()
        })
        .unwrap_or_default()
}

/// Parses the HTTP body + status code returned by `curl -w '\n%{http_code}'`
/// for OpenAI Responses API mode (docs/adr/0313).
fn codex_api_answer_for(ran: &Ran, manuscript: bool, secret: &str) -> Result<String, Failure> {
    let v = parse_http_json(Connector::Codex, ran, secret)?;
    let text = responses_output_text(&v);
    if text.is_empty() {
        return Err(fail(
            FailKind::Schema,
            format!(
                "error[A06071]: {} の応答に本文がありません",
                Connector::Codex.name()
            ),
        ));
    }
    parse_answer_for(&text, manuscript).map_err(|e| fail(FailKind::Schema, e))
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

fn parse_http_json(c: Connector, ran: &Ran, secret: &str) -> Result<serde_json::Value, Failure> {
    let redacted = Ran {
        code: ran.code,
        stdout: redact(&ran.stdout, Some(secret)),
        stderr: redact(&ran.stderr, Some(secret)),
    };
    exited(c, &redacted)?;
    let name = c.name();
    let trimmed = redacted.stdout.trim_end_matches(['\r', '\n']);
    let (body, status_str) = trimmed.rsplit_once('\n').ok_or_else(|| {
        fail(
            FailKind::Schema,
            format!("error[A06065]: {name} の応答形式が正しくありません"),
        )
    })?;
    let status: u16 = status_str.trim().parse().map_err(|_| {
        fail(
            FailKind::Schema,
            format!("error[A06066]: {name} の HTTP ステータスを読めません"),
        )
    })?;
    if !(200..300).contains(&status) {
        let detail = json_error_message(body)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| tail(body));
        return Err(fail(
            FailKind::Exit,
            format!("error[A06067]: {name} が HTTP {status} を返しました：{detail}"),
        ));
    }
    let v: serde_json::Value = serde_json::from_str(body.trim()).map_err(|e| {
        fail(
            FailKind::Schema,
            format!("error[A06064]: {name} の出力が JSON ではありません：{e}"),
        )
    })?;
    if v.get("error").is_some_and(|e| !e.is_null()) {
        let msg = json_error_message(body).unwrap_or_else(|| "error[A06068]: API エラー".into());
        return Err(fail(FailKind::Exit, format!("{name}：{msg}")));
    }
    Ok(v)
}

/// Parses the HTTP body + status code returned by `curl -w '\n%{http_code}'`
/// for Gemini API mode (docs/adr/0310).
fn gemini_api_answer_for(ran: &Ran, manuscript: bool, secret: &str) -> Result<String, Failure> {
    let v = parse_http_json(Connector::Gemini, ran, secret)?;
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
        return Err(fail(
            FailKind::Schema,
            "error[A06069]: Gemini の応答に本文がありません",
        ));
    }
    parse_answer_for(&text, manuscript).map_err(|e| fail(FailKind::Schema, e))
}

fn grok_api_body(cfg: &GrokConfig, messages: &[Message], manuscript: bool) -> serde_json::Value {
    match cfg.endpoint {
        GrokEndpoint::Responses => responses_api_body(&cfg.model, messages, manuscript),
        GrokEndpoint::ChatCompletions => {
            let schema = crate::llama::answer_schema(manuscript);
            let msgs: Vec<serde_json::Value> = messages
                .iter()
                .map(|m| {
                    let role = match m.role {
                        Role::System => "system",
                        Role::User => "user",
                        Role::Assistant => "assistant",
                    };
                    serde_json::json!({
                        "role": role,
                        "content": m.content,
                    })
                })
                .collect();
            serde_json::json!({
                "model": cfg.model,
                "messages": msgs,
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {
                        "name": "aleph_answer",
                        "strict": true,
                        "schema": schema,
                    },
                },
            })
        }
    }
}

/// Parses the HTTP body + status code returned by `curl -w '\n%{http_code}'`
/// for xAI Grok API mode (docs/adr/0311).
fn grok_api_answer_for(
    endpoint: GrokEndpoint,
    ran: &Ran,
    manuscript: bool,
    secret: &str,
) -> Result<String, Failure> {
    let v = parse_http_json(Connector::Grok, ran, secret)?;
    let text = match endpoint {
        GrokEndpoint::Responses => responses_output_text(&v),
        GrokEndpoint::ChatCompletions => v
            .get("choices")
            .and_then(|c| c.as_array())
            .and_then(|a| a.first())
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
            .unwrap_or_default()
            .to_string(),
    };
    if text.is_empty() {
        return Err(fail(
            FailKind::Schema,
            "error[A06070]: Grok の応答に本文がありません",
        ));
    }
    parse_answer_for(&text, manuscript).map_err(|e| fail(FailKind::Schema, e))
}

/// Parses the JSON envelope from `gemini --output-format json` (docs/adr/0310).
fn gemini_cli_answer_for(stdout: &str, manuscript: bool) -> Result<String, Failure> {
    let v: serde_json::Value = serde_json::from_str(stdout.trim()).map_err(|e| {
        fail(
            FailKind::Schema,
            format!("error[A06062]: gemini の出力が JSON ではありません：{e}"),
        )
    })?;
    if v.get("error").is_some_and(|e| !e.is_null()) {
        let msg = json_error_message(stdout).unwrap_or_else(|| "error[A06068]: API エラー".into());
        return Err(fail(FailKind::Exit, format!("Gemini：{msg}")));
    }
    let response = v.get("response").and_then(|r| r.as_str()).ok_or_else(|| {
        fail(
            FailKind::Schema,
            "error[A06063]: gemini の出力に response がありません",
        )
    })?;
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
    let a: Answer = serde_json::from_value(v)
        .map_err(|e| format!("error[A06058]: 答えが JSON の形に合いません：{e}"))?;
    if a.edits.iter().any(|e| {
        e.file.as_ref().is_some_and(|file| !file.is_empty()) != manuscript
            || (!manuscript && e.file.is_some())
    }) {
        return Err("error[A06059]: 編集案の file が対象に合いません".into());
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
        .map_err(|e| format!("error[A06060]: 答えが JSON ではありません：{e}"))?;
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
        .map_err(|e| format!("error[A06061]: claude の出力が JSON ではありません：{e}"))?;
    let result = v.get("result").and_then(|r| r.as_str()).unwrap_or("");
    if v.get("is_error").and_then(|e| e.as_bool()) == Some(true) {
        return Err(format!("claude：{result}"));
    }
    match v.get("structured_output") {
        Some(s) if !s.is_null() => checked(s.clone(), manuscript),
        _ => parse_answer_for(result, manuscript),
    }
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
        .rfind(|p| platform::is_executable(p))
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

fn reader(mut r: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        let mut b = Vec::new();
        let _ = r.read_to_end(&mut b);
        String::from_utf8_lossy(&b).into_owned()
    })
}

fn kill_group(group: &mut platform::Group) {
    let _ = group.kill();
    let _ = group.child.kill();
    let _ = group.child.wait();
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
        RunErr::Cancelled => fail(FailKind::Exit, "error[A06094]: 中止しました"),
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
    if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
        return Err(RunErr::Cancelled);
    }
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(p) = path_env {
        cmd.env("PATH", p);
    }
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let mut group = platform::spawn_group(&mut cmd).map_err(|e| {
        RunErr::Failed(fail(FailKind::Start, format!("{}: {e}", program.display())))
    })?;
    let stdin = group.child.stdin.take();
    let input = input.to_string();
    // a program that does not read its input does not block the wait
    let writer = std::thread::spawn(move || {
        if let Some(mut s) = stdin {
            let _ = s.write_all(input.as_bytes());
        }
    });
    let out = group.child.stdout.take().map(reader);
    let err = group.child.stderr.take().map(reader);
    let deadline = Instant::now() + timeout;
    let status = loop {
        if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
            kill_group(&mut group);
            return Err(RunErr::Cancelled);
        }
        match group.child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if Instant::now() >= deadline => {
                kill_group(&mut group);
                return Err(RunErr::Failed(fail(
                    FailKind::Timeout,
                    format!(
                        "error[A06098]: {} が {} 秒で答えませんでした",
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
    use std::sync::atomic::{AtomicUsize, Ordering};
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = tmp.join(format!(
        "aleph-{}-{}-{}",
        c.id(),
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    let made =
        std::fs::create_dir_all(dir.join("work")).and_then(|_| platform::keep_to_owner(&dir));
    made.map(|_| dir).map_err(|e| {
        fail(
            FailKind::Start,
            format!("error[A06099]: 一時のフォルダを作れません：{e}"),
        )
    })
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
        format!(
            "error[A06100]: {} が終了コード {} で終わりました：{why}",
            c.name(),
            r.code
        ),
    ))
}

fn write_private_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    platform::create_private_file(path)?.write_all(bytes)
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
                "error[A06092]: GEMINI_API_KEY が設定されていないか、形式が正しくありません",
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

fn run_claude_api(
    opts: &ApiConnectorOptions<'_>,
    messages: &[Message],
    dir: &Path,
    timeout: Duration,
    manuscript: bool,
) -> Result<String, RunErr> {
    let key = opts
        .api_key
        .filter(|k| valid_anthropic_api_key(k))
        .ok_or_else(|| RunErr::Failed(fail(FailKind::Start, not_found(Connector::Claude))))?;
    let url = claude_api_url(opts.config).map_err(RunErr::Failed)?;
    let work = dir.join("work");
    let body_path = dir.join("request.json");
    let body_bytes = serde_json::to_vec(&claude_api_body(opts.config, messages, manuscript))
        .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
    write_private_file(&body_path, &body_bytes)
        .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
    let curl_config = format!("header = \"x-api-key: {key}\"\n");
    let r = run_timed_with(
        opts.curl,
        &claude_curl_args(&url, &body_path),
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
    claude_api_answer_for(&r, manuscript, key)
        .map_err(|f| RunErr::Failed(redact_failure(f, Some(key))))
}

fn run_codex_api(
    opts: &ApiConnectorOptions<'_>,
    messages: &[Message],
    dir: &Path,
    timeout: Duration,
    manuscript: bool,
) -> Result<String, RunErr> {
    let key = opts
        .api_key
        .filter(|k| valid_openai_api_key(k))
        .ok_or_else(|| RunErr::Failed(fail(FailKind::Start, not_found(Connector::Codex))))?;
    let url = codex_api_url(opts.config).map_err(RunErr::Failed)?;
    let work = dir.join("work");
    let body_path = dir.join("request.json");
    let body_bytes = serde_json::to_vec(&responses_api_body(
        &opts.config.model,
        messages,
        manuscript,
    ))
    .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
    write_private_file(&body_path, &body_bytes)
        .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
    let curl_config = format!("header = \"Authorization: Bearer {key}\"\n");
    let r = run_timed_with(
        opts.curl,
        &api_curl_args(&url, &body_path),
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
    codex_api_answer_for(&r, manuscript, key)
        .map_err(|f| RunErr::Failed(redact_failure(f, Some(key))))
}

#[derive(Clone, Copy)]
enum ExtraOptions<'a> {
    None,
    Claude(&'a ApiConnectorOptions<'a>),
    Codex(&'a ApiConnectorOptions<'a>),
    Gemini(&'a GeminiOptions<'a>),
    Grok(&'a GrokOptions<'a>),
}

impl<'a> ExtraOptions<'a> {
    fn cancel(self) -> Option<&'a AtomicBool> {
        match self {
            ExtraOptions::None => None,
            ExtraOptions::Claude(opts) | ExtraOptions::Codex(opts) => opts.cancel,
            ExtraOptions::Gemini(opts) => opts.cancel,
            ExtraOptions::Grok(opts) => opts.cancel,
        }
    }
}

fn run_grok_api(
    opts: &GrokOptions<'_>,
    messages: &[Message],
    dir: &Path,
    timeout: Duration,
    manuscript: bool,
) -> Result<String, RunErr> {
    let key = opts
        .api_key
        .filter(|k| valid_grok_api_key(k))
        .ok_or_else(|| RunErr::Failed(fail(FailKind::Start, grok_api_key_error())))?;
    let url = grok_api_url(opts.config).map_err(RunErr::Failed)?;
    let work = dir.join("work");
    let body_path = dir.join("request.json");
    let body_bytes = serde_json::to_vec(&grok_api_body(opts.config, messages, manuscript))
        .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
    write_private_file(&body_path, &body_bytes)
        .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
    let curl_config = format!("header = \"Authorization: Bearer {key}\"\n");
    let r = run_timed_with(
        opts.curl,
        &api_curl_args(&url, &body_path),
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
    grok_api_answer_for(opts.config.endpoint, &r, manuscript, key)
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
    let cfg = ApiConnectorConfig {
        mode: ConnectorMode::Cli,
        model: String::new(),
        endpoint: None,
    };
    let opts = ApiConnectorOptions {
        config: &cfg,
        api_key: None,
        curl: Path::new(CURL_PATH),
        cancel: None,
    };
    let extra = match c {
        Connector::Claude => ExtraOptions::Claude(&opts),
        Connector::Codex => ExtraOptions::Codex(&opts),
        _ => ExtraOptions::None,
    };
    run_in_with(c, Some(bin), messages, dir, timeout, manuscript, extra).map_err(|e| match e {
        RunErr::Failed(f) => f,
        RunErr::Cancelled => fail(FailKind::Exit, "error[A06094]: 中止しました"),
    })
}

fn run_in_with(
    c: Connector,
    bin: Option<&Path>,
    messages: &[Message],
    dir: &Path,
    timeout: Duration,
    manuscript: bool,
    extra: ExtraOptions<'_>,
) -> Result<String, RunErr> {
    let work = dir.join("work");
    let input = prompt_text(messages);
    match c {
        Connector::Claude => {
            let opts = match extra {
                ExtraOptions::Claude(opts) => opts,
                _ => {
                    return Err(RunErr::Failed(fail(
                        FailKind::Start,
                        crate::messages::internal(&format!(
                            "error[A06097]: {} の実行設定がありません",
                            c.name()
                        )),
                    )))
                }
            };
            match opts.config.mode {
                ConnectorMode::Api => run_claude_api(opts, messages, dir, timeout, manuscript),
                ConnectorMode::Cli => {
                    let bin =
                        bin.ok_or_else(|| RunErr::Failed(fail(FailKind::Start, not_found(c))))?;
                    let r = run_timed_with(
                        bin,
                        &claude_args(&crate::llama::answer_schema(manuscript).to_string()),
                        &work,
                        &input,
                        path_with(bin),
                        &[],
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
                    claude_answer_for(&redacted.stdout, manuscript).map_err(|e| {
                        RunErr::Failed(redact_failure(fail(FailKind::Schema, e), opts.api_key))
                    })
                }
            }
        }
        Connector::Codex => {
            let opts = match extra {
                ExtraOptions::Codex(opts) => opts,
                _ => {
                    return Err(RunErr::Failed(fail(
                        FailKind::Start,
                        crate::messages::internal(&format!(
                            "error[A06097]: {} の実行設定がありません",
                            c.name()
                        )),
                    )))
                }
            };
            match opts.config.mode {
                ConnectorMode::Api => run_codex_api(opts, messages, dir, timeout, manuscript),
                ConnectorMode::Cli => {
                    let bin =
                        bin.ok_or_else(|| RunErr::Failed(fail(FailKind::Start, not_found(c))))?;
                    let schema = dir.join("schema.json");
                    let answer = dir.join("answer.json");
                    std::fs::write(&schema, crate::llama::answer_schema(manuscript).to_string())
                        .map_err(|e| RunErr::Failed(fail(FailKind::Start, e.to_string())))?;
                    let r = run_timed_with(
                        bin,
                        &codex_args(&schema, &answer, &work),
                        &work,
                        &input,
                        path_with(bin),
                        &[],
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
                    let text = std::fs::read_to_string(&answer).map_err(|e| {
                        RunErr::Failed(fail(
                            FailKind::Schema,
                            format!("error[A06101]: Codex の答えのファイルを読めません：{e}"),
                        ))
                    })?;
                    let text = redact(&text, opts.api_key);
                    parse_answer_for(&text, manuscript).map_err(|e| {
                        RunErr::Failed(redact_failure(fail(FailKind::Schema, e), opts.api_key))
                    })
                }
            }
        }
        Connector::Gemini => {
            let opts = match extra {
                ExtraOptions::Gemini(opts) => opts,
                _ => {
                    return Err(RunErr::Failed(fail(
                        FailKind::Start,
                        crate::messages::internal("error[A06095]: Gemini の実行設定がありません"),
                    )))
                }
            };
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
        Connector::Grok => {
            let opts = match extra {
                ExtraOptions::Grok(opts) => opts,
                _ => {
                    return Err(RunErr::Failed(fail(
                        FailKind::Start,
                        crate::messages::internal("error[A06096]: Grok の実行設定がありません"),
                    )))
                }
            };
            run_grok_api(opts, messages, dir, timeout, manuscript)
        }
        Connector::Local => Err(RunErr::Failed(fail(
            FailKind::Start,
            crate::messages::internal(
                "error[A06011]: ローカルのコネクタを CLI として動かそうとしました",
            ),
        ))),
    }
}

/// Runs Claude Code or Codex on the messages in an empty temporary working
/// folder under `tmp`, removed afterwards; the answer's JSON or why it failed.
#[cfg(all(test, unix))]
fn run(
    c: Connector,
    bin: &Path,
    messages: &[Message],
    tmp: &Path,
    timeout: Duration,
) -> Result<String, Failure> {
    let cfg = ApiConnectorConfig {
        mode: ConnectorMode::Cli,
        model: String::new(),
        endpoint: None,
    };
    let opts = ApiConnectorOptions {
        config: &cfg,
        api_key: None,
        curl: Path::new(CURL_PATH),
        cancel: None,
    };
    let extra = match c {
        Connector::Claude => ExtraOptions::Claude(&opts),
        Connector::Codex => ExtraOptions::Codex(&opts),
        _ => ExtraOptions::None,
    };
    run_for_with(c, Some(bin), messages, tmp, timeout, false, extra).map_err(|e| match e {
        RunErr::Failed(f) => f,
        RunErr::Cancelled => fail(FailKind::Exit, "error[A06094]: 中止しました"),
    })
}

fn run_for_with(
    c: Connector,
    bin: Option<&Path>,
    messages: &[Message],
    tmp: &Path,
    timeout: Duration,
    manuscript: bool,
    extra: ExtraOptions<'_>,
) -> Result<String, RunErr> {
    let dir = scratch(tmp, c).map_err(RunErr::Failed)?;
    let out = run_in_with(c, bin, messages, &dir, timeout, manuscript, extra);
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
    let request = crate::llama::SizedRequest {
        messages,
        sections: &[],
        manuscript: false,
    };
    let cfg = ApiConnectorConfig {
        mode: ConnectorMode::Cli,
        model: String::new(),
        endpoint: None,
    };
    let opts = ApiConnectorOptions {
        config: &cfg,
        api_key: None,
        curl: Path::new(CURL_PATH),
        cancel: None,
    };
    match c {
        Connector::Claude => {
            ask_claude_with_material(approved, bin, tmp, timeout, request, opts, local)
        }
        Connector::Codex => {
            ask_codex_with_material(approved, bin, tmp, timeout, request, opts, local)
        }
        _ => ask_with_material(c, approved, bin, tmp, timeout, request, local),
    }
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
    ask_with_options(
        c,
        approved,
        bin,
        tmp,
        timeout,
        request,
        ExtraOptions::None,
        local,
    )
}

/// Asks `Connector::Claude` in API (default) or CLI mode (docs/adr/0313).
#[allow(clippy::too_many_arguments)]
pub fn ask_claude_with_material(
    approved: bool,
    bin: Option<&Path>,
    tmp: &Path,
    timeout: Duration,
    request: crate::llama::SizedRequest<'_>,
    claude: ApiConnectorOptions<'_>,
    local: impl FnOnce(&[Message]) -> Result<(String, String), String>,
) -> Result<Answered, String> {
    ask_with_options(
        Connector::Claude,
        approved,
        bin,
        tmp,
        timeout,
        request,
        ExtraOptions::Claude(&claude),
        local,
    )
}

/// Asks `Connector::Codex` in API (default) or CLI mode (docs/adr/0313).
#[allow(clippy::too_many_arguments)]
pub fn ask_codex_with_material(
    approved: bool,
    bin: Option<&Path>,
    tmp: &Path,
    timeout: Duration,
    request: crate::llama::SizedRequest<'_>,
    codex: ApiConnectorOptions<'_>,
    local: impl FnOnce(&[Message]) -> Result<(String, String), String>,
) -> Result<Answered, String> {
    ask_with_options(
        Connector::Codex,
        approved,
        bin,
        tmp,
        timeout,
        request,
        ExtraOptions::Codex(&codex),
        local,
    )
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
        ExtraOptions::Gemini(&gemini),
        local,
    )
}

/// Asks `Connector::Grok` in API-only mode (docs/adr/0311).
#[allow(clippy::too_many_arguments)]
pub fn ask_grok_with_material(
    approved: bool,
    tmp: &Path,
    timeout: Duration,
    request: crate::llama::SizedRequest<'_>,
    grok: GrokOptions<'_>,
    local: impl FnOnce(&[Message]) -> Result<(String, String), String>,
) -> Result<Answered, String> {
    ask_with_options(
        Connector::Grok,
        approved,
        None,
        tmp,
        timeout,
        request,
        ExtraOptions::Grok(&grok),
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
    extra: ExtraOptions<'_>,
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
                // the first line is the connector's own text, with its own code
                format!("{}\n", f.message)
                    + "error[A06102]: ローカルで頼み直しても答えが出ませんでした："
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
        let is_cli = matches!(
            extra,
            ExtraOptions::Claude(opts) | ExtraOptions::Codex(opts) if opts.config.mode == ConnectorMode::Cli
        );
        if is_cli {
            return Err(format!(
                "error[A06104]: {} の CLI モードの利用は承認されていません",
                c.name()
            ));
        }
        return Err(format!(
            "error[A06103]: {} の利用は承認されていません",
            c.name()
        ));
    }
    // before a key or the writer's text reaches a file, and without asking the local connector instead
    platform::assistant_supported().map_err(|e| e.to_string())?;
    // Missing or malformed API keys fail without calling curl or local fallback (ADR 0311 I3, ADR 0313 I4).
    match extra {
        ExtraOptions::Claude(opts)
            if opts.config.mode == ConnectorMode::Api
                && !opts.api_key.is_some_and(valid_anthropic_api_key) =>
        {
            return Err(not_found(Connector::Claude));
        }
        ExtraOptions::Codex(opts)
            if opts.config.mode == ConnectorMode::Api
                && !opts.api_key.is_some_and(valid_openai_api_key) =>
        {
            return Err(not_found(Connector::Codex));
        }
        ExtraOptions::Grok(opts) if !opts.api_key.is_some_and(valid_grok_api_key) => {
            return Err(grok_api_key_error().into());
        }
        _ => {}
    }
    let needs_bin = match (c, extra) {
        (Connector::Grok, _) => false,
        (Connector::Claude, ExtraOptions::Claude(o)) => o.config.mode != ConnectorMode::Api,
        (Connector::Codex, ExtraOptions::Codex(o)) => o.config.mode != ConnectorMode::Api,
        (Connector::Gemini, ExtraOptions::Gemini(g)) => g.config.mode != GeminiMode::Api,
        _ => true,
    };
    if needs_bin && bin.is_none() {
        return Err(not_found(c));
    }
    let cancel = extra.cancel();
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
    let mut answer = run_for_with(c, bin, &external, tmp, timeout, manuscript, extra);
    if cancelled() {
        return Err("error[A06094]: 中止しました".into());
    }
    if manuscript
        && matches!(&answer, Err(RunErr::Failed(f)) if overflows(f))
        && external != messages
    {
        answer = run_for_with(c, bin, messages, tmp, timeout, manuscript, extra);
        if cancelled() {
            return Err("error[A06094]: 中止しました".into());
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
        Err(RunErr::Cancelled) => Err("error[A06094]: 中止しました".into()),
        Err(RunErr::Failed(f)) if manuscript && overflows(&f) => Err(format!(
            "error[A06055]: コンテキスト上限を超えました：{}",
            f.message
        )),
        Err(RunErr::Failed(f)) => local_answer(Some(Fallback {
            from: c,
            kind: f.kind,
            message: f.message,
        })),
    }
}

/// The text of the native dialog asking to approve `c` for `mode`: what is sent
/// to which company and under which terms (docs/adr/0081, docs/adr/0310,
/// docs/adr/0311, docs/adr/0313).
pub fn notice_for(c: Connector, mode: ConnectorMode) -> String {
    match (c, mode) {
        // ADR 0189: not an error text
        (Connector::Claude, ConnectorMode::Api) => "Claude Code（API モード）を使うと、頼み、対象テキスト、資料を、環境変数 ANTHROPIC_API_KEY で Anthropic に送ります。ローカルのファイル読み書きやコマンド実行は行いません。使いますか。".into(),
        // ADR 0189: not an error text
        (Connector::Claude, ConnectorMode::Cli) => "Claude Code（CLI モード）を使うと、頼み、対象テキスト、資料を、書き手のアカウントで Anthropic に送ります。--tools \"\" を渡すので、ファイルの読み書きもコマンドの実行もしません。Anthropic の消費者向け利用規約は、個人向け Free、Pro、Max の OAuth ログインをサードパーティ製アプリや外部ハーネス経由で使う行為を禁止しています。商用契約、API キー認証、または Enterprise 資格情報での利用を推奨し、それ以外は書き手の責任となります。使いますか。".into(),
        // ADR 0189: not an error text
        (Connector::Codex, ConnectorMode::Api) => "Codex（API モード）を使うと、頼み、対象テキスト、資料を、環境変数 OPENAI_API_KEY で OpenAI に送ります。store: false を指定し、ローカルのファイル読み書きやコマンド実行は行いません。使いますか。".into(),
        // ADR 0189: not an error text
        (Connector::Codex, ConnectorMode::Cli) => "Codex（CLI モード）を使うと、頼み、対象テキスト、資料と、Codex が読んだファイルを、書き手のアカウントで OpenAI に送ります。Codex は読むだけのサンドボックスで動き、書き込みは止めますが、コマンドの実行とディスクの読み取りは完全には止めません。OpenAI はローカルかつオープンソースのアプリ向けに Sign in with ChatGPT（SIWC）を認めていますが、API モードの方が商用条件が明確で構造化出力のスキーマ契約も安定しており、ファイルシステム読み取り面がありません。使いますか。".into(),
        // ADR 0189: not an error text
        (Connector::Gemini, _) => "Gemini を使うと、頼み、対象のテキスト、資料を、API キー（API モード）または書き手のアカウント（CLI モード）で Google に送ります。無料枠の API や CLI では、送信したプロンプトと原稿が製品改善、機械学習の学習、および人手レビューに使われる場合があります。有料 API、Vertex AI、企業向け契約では学習に使われません。CLI モードでは、--sandbox と --approval-mode plan を使っても、コマンドの実行や作業フォルダ外のファイルの読み取りを完全には防げず、セッション履歴が残る可能性があります。使いますか。".into(),
        // ADR 0189: not an error text
        (Connector::Grok, _) => "Grok を使うと、頼み、対象のテキスト、資料を、書き手の API キー経由で xAI に送ります。xAI の API は既定で入力と出力をモデル学習に使いませんが、不正利用の監査目的などで最大 30 日程度の一時保持が行われる場合があります。この扱いは消費者向け Grok（Web や X）の規約とは区別されます。使いますか。".into(),
        // ADR 0189: not an error text
        (Connector::Local, _) => "ローカルのコネクタは、何も外に送りません。".into(),
    }
}

/// The text of the native dialog asking to approve `c` in its default mode
/// (docs/adr/0081, docs/adr/0310, docs/adr/0311, docs/adr/0313).
#[cfg(test)]
pub fn notice(c: Connector) -> String {
    notice_for(c, ConnectorMode::Api)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    use crate::llama::Role;
    use std::cell::Cell;

    const OK: &str = r#"{"explanation":"x","edits":[]}"#;

    #[cfg(unix)]
    fn script(path: &Path, body: &str) {
        let name = path.file_name().unwrap().to_str().unwrap();
        platform::testkit::fake_tool(path.parent().unwrap(), name, body);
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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
        let cli_cfg = ApiConnectorConfig {
            mode: ConnectorMode::Cli,
            model: String::new(),
            endpoint: None,
        };
        let answer = ask_claude_with_material(
            true,
            Some(&binary),
            &dir,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages,
                sections: &["MANUAL".into()],
                manuscript: true,
            },
            ApiConnectorOptions {
                config: &cli_cfg,
                api_key: None,
                curl: Path::new(CURL_PATH),
                cancel: None,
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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
        let cli_cfg = ApiConnectorConfig {
            mode: ConnectorMode::Cli,
            model: String::new(),
            endpoint: None,
        };
        let answer = ask_claude_with_material(
            true,
            Some(&binary),
            &dir,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages,
                sections: &sections,
                manuscript: false,
            },
            ApiConnectorOptions {
                config: &cli_cfg,
                api_key: None,
                curl: Path::new(CURL_PATH),
                cancel: None,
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0176_i1_a_request_to_an_external_connector_does_not_start_the_local_model() {
        let dir = testdir::fresh("assistant-external-no-local");
        let binary = dir.join("claude");
        script(
            &binary,
            &format!("cat > /dev/null\necho '{{\"structured_output\":{OK}}}'\n"),
        );
        let cli_cfg = ApiConnectorConfig {
            mode: ConnectorMode::Cli,
            model: String::new(),
            endpoint: None,
        };
        let answer = ask_claude_with_material(
            true,
            Some(&binary),
            &dir,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            ApiConnectorOptions {
                config: &cli_cfg,
                api_key: None,
                curl: Path::new(CURL_PATH),
                cancel: None,
            },
            |_| panic!("an external request does not start the local model"),
        )
        .unwrap();
        assert_eq!(answer.connector, Connector::Claude);
        std::fs::remove_dir_all(dir).unwrap();
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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
                let cli_cfg = ApiConnectorConfig {
                    mode: ConnectorMode::Cli,
                    model: String::new(),
                    endpoint: None,
                };
                let req = crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &["## Golem の節\n本文".to_owned()],
                    manuscript,
                };
                let opts = ApiConnectorOptions {
                    config: &cli_cfg,
                    api_key: None,
                    curl: Path::new(CURL_PATH),
                    cancel: None,
                };
                let local_cb = |_: &[Message]| {
                    prefills.set(prefills.get() + 1);
                    Err("the local prefill was started".to_owned())
                };
                let answer = match c {
                    Connector::Codex => {
                        ask_codex_with_material(true, Some(&bin), &d, TIMEOUT, req, opts, local_cb)
                    }
                    _ => {
                        ask_claude_with_material(true, Some(&bin), &d, TIMEOUT, req, opts, local_cb)
                    }
                }
                .unwrap();
                assert_eq!(answer.connector, c);
                assert_eq!(prefills.get(), 0, "{c:?}, manuscript {manuscript}");
                std::fs::remove_dir_all(d).unwrap();
            }
        }
    }

    /// A claude that records it was started, its arguments, its working
    /// folder and what it read, then answers.
    #[cfg(unix)]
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
    #[cfg(unix)]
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

    #[cfg(unix)]
    fn exits_non_zero(path: &Path) {
        script(path, "cat > /dev/null\necho 'Not logged in' >&2\nexit 1\n");
    }

    #[cfg(unix)]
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

    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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
        assert!(codex.contains("頼み") && codex.contains("対象") && codex.contains("資料"));
        // CLI mode notice retains the Codex read-only sandbox warning (ADR 0313).
        let codex_cli = notice_for(Connector::Codex, ConnectorMode::Cli);
        assert!(codex_cli.contains("Codex が読んだファイル"), "{codex_cli}");
        assert!(
            codex_cli.contains("コマンドの実行") && codex_cli.contains("読み取り"),
            "{codex_cli}"
        );
    }

    // ---- I8 ----

    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i8_claude_ending_with_a_non_zero_status_falls_back_to_local() {
        falls_back(Connector::Claude, exits_non_zero, TIMEOUT, FailKind::Exit);
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i8_codex_ending_with_a_non_zero_status_falls_back_to_local() {
        falls_back(Connector::Codex, exits_non_zero, TIMEOUT, FailKind::Exit);
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i8_claude_answering_json_off_the_schema_falls_back_to_local() {
        falls_back(
            Connector::Claude,
            |p| malformed(Connector::Claude, p),
            TIMEOUT,
            FailKind::Schema,
        );
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i8_codex_answering_json_off_the_schema_falls_back_to_local() {
        falls_back(
            Connector::Codex,
            |p| malformed(Connector::Codex, p),
            TIMEOUT,
            FailKind::Schema,
        );
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0081_i8_a_cli_that_cannot_start_falls_back_to_local() {
        let d = testdir::fresh("i8-start");
        script(&d.join("bin/claude"), "");
        // the file stays executable
        std::fs::write(d.join("bin/claude"), "#!/no/such/interpreter\n").unwrap();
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    #[cfg(windows)]
    #[test]
    fn adr0336_i2_adr0340_i5_an_approved_connector_is_refused_before_a_file_is_written() {
        let d = testdir::fresh("connector-refused");
        let calls = Cell::new(0);
        let e = ask(
            Connector::Claude,
            true,
            Some(&d.join("claude.exe")),
            &messages(),
            &d,
            TIMEOUT,
            local_ok(&calls),
        )
        .unwrap_err();
        assert!(e.contains("まだアシスタントを使えません"), "{e}");
        assert_eq!(calls.get(), 0, "nothing is asked instead");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);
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

    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    #[cfg(unix)]
    fn roots(d: &Path) -> Roots {
        Roots {
            home: Some(d.join("home")),
            resources: Some(d.join("res")),
            homebrew: d.join("brew"),
            path: Some(d.join("path").display().to_string()),
        }
    }

    /// A login shell that records it ran and prints where `name` is.
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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
        assert_eq!(Connector::Grok.id(), "grok");
        assert_eq!(Connector::Local.program(), None);
        assert_eq!(Connector::Claude.program(), Some("claude"));
        assert_eq!(Connector::Codex.program(), Some("codex"));
        assert_eq!(Connector::Gemini.program(), Some("gemini"));
        assert_eq!(Connector::Grok.program(), None);
        assert_eq!(Connector::Claude.name(), "Claude Code");
        assert_eq!(Connector::Codex.name(), "Codex");
        assert_eq!(Connector::Gemini.name(), "Gemini");
        assert_eq!(Connector::Grok.name(), "Grok");
        let c: Connector = serde_json::from_str(r#""codex""#).unwrap();
        assert_eq!(c, Connector::Codex);
        let g: Connector = serde_json::from_str(r#""gemini""#).unwrap();
        assert_eq!(g, Connector::Gemini);
        let x: Connector = serde_json::from_str(r#""grok""#).unwrap();
        assert_eq!(x, Connector::Grok);
        assert!(serde_json::from_str::<Connector>(r#""sh""#).is_err());
    }

    // ---- ADR 0310: Gemini connector ----

    #[cfg(unix)]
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

    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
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

    // ---- ADR 0311: Grok connector (API-only) ----

    #[cfg(unix)]
    fn grok_responses_envelope(output_text: &str) -> String {
        serde_json::json!({
            "output": [{
                "type": "message",
                "role": "assistant",
                "content": [{
                    "type": "output_text",
                    "text": output_text,
                }],
            }],
        })
        .to_string()
    }

    #[cfg(unix)]
    fn grok_chat_envelope(content: &str) -> String {
        serde_json::json!({
            "choices": [{
                "message": {
                    "role": "assistant",
                    "content": content,
                },
            }],
        })
        .to_string()
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i1_unapproved_grok_does_not_start_curl() {
        let d = testdir::fresh("adr0311-i1");
        let record = d.join("started");
        let curl = d.join("bin/curl");
        let body_copy = d.join("body.json");
        recording_curl(&curl, &record, &body_copy, "printf 'ok\\n200'");
        let calls = Cell::new(0);
        let err = ask_grok_with_material(
            false,
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GrokOptions {
                config: &GrokConfig::default(),
                api_key: Some("xai-test-key"),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap_err();
        assert!(err.contains("承認されていません"), "{err}");
        assert!(!record.exists(), "curl must not start when unapproved");
        assert_eq!(calls.get(), 0, "local must not be called when unapproved");
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i2_i7_api_key_never_appears_in_argv_body_or_failure_messages() {
        let secret = "xai-SecretKey98765";
        let d = testdir::fresh("adr0311-i2-stderr");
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
        let a = ask_grok_with_material(
            true,
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GrokOptions {
                config: &GrokConfig::default(),
                api_key: Some(secret),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        let why = a.fallback_reason.unwrap();
        assert_eq!(why.from, Connector::Grok);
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
            stdin_part.contains(&format!("header = \"Authorization: Bearer {secret}\"")),
            "key must be sent via curl -K - stdin"
        );
        assert!(
            !std::fs::read_to_string(&body_copy)
                .unwrap()
                .contains(secret),
            "key must not appear in request body"
        );

        // Secret echoed in HTTP 401 response body is also redacted.
        let d2 = testdir::fresh("adr0311-i2-body");
        let curl2 = d2.join("bin/curl");
        recording_curl(
            &curl2,
            &d2.join("curl.log"),
            &d2.join("body.json"),
            &format!("printf '{{\"error\":{{\"message\":\"invalid {secret}\"}}}}\\n401'\n"),
        );
        let calls2 = Cell::new(0);
        let a2 = ask_grok_with_material(
            true,
            &d2,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GrokOptions {
                config: &GrokConfig::default(),
                api_key: Some(secret),
                curl: &curl2,
                cancel: None,
            },
            local_ok(&calls2),
        )
        .unwrap();
        assert_eq!(calls2.get(), 1);
        let why2 = a2.fallback_reason.unwrap();
        assert_eq!(why2.from, Connector::Grok);
        assert_eq!(why2.kind, FailKind::Exit);
        assert!(!why2.message.contains(secret), "{}", why2.message);
        assert!(why2.message.contains("[REDACTED]"), "{}", why2.message);
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i2_i3_missing_or_invalid_api_key_returns_error_without_curl_or_local() {
        for bad in [
            None,
            Some(""),
            Some("   "),
            Some("a\"b"),
            Some("a'b"),
            Some("a\\b"),
            Some("a\nb"),
            Some("a\rb"),
            Some("a\x00b"),
            Some("a\x7fb"),
        ] {
            if let Some(k) = bad {
                assert!(!valid_grok_api_key(k), "should reject {k:?}");
            }
            let d = testdir::fresh("adr0311-i3-bad");
            let record = d.join("started");
            let curl = d.join("bin/curl");
            recording_curl(&curl, &record, &d.join("b.json"), "printf 'ok\\n200'");
            let calls = Cell::new(0);
            let err = ask_grok_with_material(
                true,
                &d,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                GrokOptions {
                    config: &GrokConfig::default(),
                    api_key: bad,
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap_err();
            assert!(!record.exists(), "curl must not start for bad key {bad:?}");
            assert_eq!(calls.get(), 0, "local must not run for bad key {bad:?}");
            if let Some(k) = bad.filter(|s| !s.trim().is_empty()) {
                assert!(!err.contains(k), "key leaked in error: {err}");
            }
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i4_endpoint_and_model_are_strictly_validated() {
        let default_cfg = grok_config_from_value(&serde_json::json!({})).unwrap();
        assert_eq!(default_cfg.endpoint, GrokEndpoint::Responses);
        assert_eq!(grok_api_url(&default_cfg).unwrap(), GROK_RESPONSES_URL);

        let chat_cfg = grok_config_from_value(&serde_json::json!({
            "grokModel": "grok-4.6",
            "grokEndpoint": GROK_CHAT_COMPLETIONS_URL,
        }))
        .unwrap();
        assert_eq!(chat_cfg.endpoint, GrokEndpoint::ChatCompletions);
        assert_eq!(grok_api_url(&chat_cfg).unwrap(), GROK_CHAT_COMPLETIONS_URL);

        for bad_endpoint in [
            "",
            "http://api.x.ai/v1/responses",
            "https://evil.example/v1/responses",
            "https://api.x.ai/v1/models",
            "https://api.x.ai/v1/responses/",
            "https://api.x.ai/v1/responses?foo=1",
            "https://api.x.ai/v1/responses#frag",
            "https://user:pass@api.x.ai/v1/responses",
            "https://api.x.ai:8443/v1/responses",
            "https://api.x.ai.evil.example/v1/responses",
            "https://api.x.ai/v1/responses\n",
        ] {
            let err = grok_config_from_value(&serde_json::json!({
                "grokEndpoint": bad_endpoint,
            }))
            .unwrap_err();
            assert_eq!(err.kind, FailKind::Start, "bad endpoint {bad_endpoint:?}");
        }
        let non_string_endpoint = grok_config_from_value(&serde_json::json!({
            "grokEndpoint": 123,
        }))
        .unwrap_err();
        assert_eq!(non_string_endpoint.kind, FailKind::Start);

        for bad_model in ["", "a/b", "../x", "m b", "m?x=1", "m:v1"] {
            let err = grok_config_from_value(&serde_json::json!({
                "grokModel": bad_model,
            }))
            .unwrap_err();
            assert_eq!(err.kind, FailKind::Start, "bad model {bad_model:?}");

            // Direct GrokConfig with bad model also refuses without starting curl.
            let d = testdir::fresh("adr0311-i4-model");
            let record = d.join("started");
            let curl = d.join("bin/curl");
            recording_curl(&curl, &record, &d.join("b.json"), "printf 'ok\\n200'");
            let calls = Cell::new(0);
            let a = ask_grok_with_material(
                true,
                &d,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                GrokOptions {
                    config: &GrokConfig {
                        model: bad_model.into(),
                        endpoint: GrokEndpoint::Responses,
                    },
                    api_key: Some("xai-valid-key"),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert!(
                !record.exists(),
                "curl must not start for model {bad_model:?}"
            );
            let why = a.fallback_reason.unwrap();
            assert_eq!(why.from, Connector::Grok);
            assert_eq!(why.kind, FailKind::Start);
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i5_responses_request_uses_private_files_store_false_no_redirect_and_cleans_up() {
        let d = testdir::fresh("adr0311-i5-responses");
        let tmp = d.join("tmp");
        std::fs::create_dir_all(&tmp).unwrap();
        let record = d.join("curl.log");
        let perms_file = d.join("perms.txt");
        let body_copy = d.join("body.json");
        let curl = d.join("bin/curl");
        let envelope = grok_responses_envelope(OK);
        script(
            &curl,
            &format!(
                r#"r='{r}'
b='{b}'
p='{p}'
for a in "$@"; do
  echo "[$a]" >> "$r"
  case "$a" in
    @*)
      f="${{a#@}}"
      cp "$f" "$b"
      stat -f '%Lp' "$(dirname "$f")" > "$p"
      stat -f '%Lp' "$f" >> "$p"
      ;;
  esac
done
echo '--' >> "$r"
cat >> "$r"
printf '%s\n200' '{env}'
"#,
                r = record.display(),
                b = body_copy.display(),
                p = perms_file.display(),
                env = envelope.replace('\'', "'\\''"),
            ),
        );
        let calls = Cell::new(0);
        let a = ask_grok_with_material(
            true,
            &tmp,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GrokOptions {
                config: &GrokConfig::default(),
                api_key: Some("xai-valid-key"),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(a.connector, Connector::Grok);
        assert_eq!(a.answer, OK);
        assert_eq!(calls.get(), 0);
        assert_eq!(
            std::fs::read_dir(&tmp).unwrap().count(),
            0,
            "tmp dir must be removed"
        );
        let perms: Vec<String> = std::fs::read_to_string(&perms_file)
            .unwrap()
            .lines()
            .map(String::from)
            .collect();
        assert_eq!(perms, vec!["700", "600"], "dir 0o700 and body 0o600");

        let log = std::fs::read_to_string(&record).unwrap();
        let (argv_part, _) = log.split_once("--\n").unwrap();
        assert!(argv_part.contains("[-sS]"), "{argv_part}");
        assert!(argv_part.contains("[-K]\n[-]"), "{argv_part}");
        assert!(!argv_part.contains("[-L]"), "{argv_part}");
        assert!(
            argv_part.contains(&format!("[{GROK_RESPONSES_URL}]")),
            "{argv_part}"
        );

        let body: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&body_copy).unwrap()).unwrap();
        assert_eq!(body["store"], serde_json::json!(false));
        assert_eq!(body["model"], serde_json::json!(DEFAULT_GROK_MODEL));
        assert_eq!(body["instructions"], serde_json::json!("指示"));
        assert_eq!(
            body["input"],
            serde_json::json!([{ "role": "user", "content": "行送りを広げて" }])
        );
        assert_eq!(
            body["text"]["format"]["type"],
            serde_json::json!("json_schema")
        );
        assert_eq!(
            body["text"]["format"]["name"],
            serde_json::json!("aleph_answer")
        );
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i5_chat_completions_request_and_response_extraction() {
        let d = testdir::fresh("adr0311-i5-chat");
        let tmp = d.join("tmp");
        std::fs::create_dir_all(&tmp).unwrap();
        let record = d.join("curl.log");
        let body_copy = d.join("body.json");
        let curl = d.join("bin/curl");
        let envelope = grok_chat_envelope(OK);
        recording_curl(
            &curl,
            &record,
            &body_copy,
            &format!("printf '%s\\n200' '{}'\n", envelope.replace('\'', "'\\''")),
        );
        let calls = Cell::new(0);
        let a = ask_grok_with_material(
            true,
            &tmp,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GrokOptions {
                config: &GrokConfig {
                    model: "grok-4.6".into(),
                    endpoint: GrokEndpoint::ChatCompletions,
                },
                api_key: Some("xai-valid-key"),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(a.connector, Connector::Grok);
        assert_eq!(a.answer, OK);
        assert_eq!(calls.get(), 0);
        assert_eq!(std::fs::read_dir(&tmp).unwrap().count(), 0);

        let log = std::fs::read_to_string(&record).unwrap();
        assert!(!log.contains("[-L]"), "{log}");
        assert!(
            log.contains(&format!("[{GROK_CHAT_COMPLETIONS_URL}]")),
            "{log}"
        );
        let body: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&body_copy).unwrap()).unwrap();
        assert_eq!(body["model"], serde_json::json!("grok-4.6"));
        assert_eq!(
            body["messages"],
            serde_json::json!([
                { "role": "system", "content": "指示" },
                { "role": "user", "content": "行送りを広げて" }
            ])
        );
        assert_eq!(
            body["response_format"]["type"],
            serde_json::json!("json_schema")
        );
        assert_eq!(
            body["response_format"]["json_schema"]["name"],
            serde_json::json!("aleph_answer")
        );
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i6_i7_schema_mismatch_and_missing_text_fall_back_once() {
        let d = testdir::fresh("adr0311-i6");
        let curl = d.join("bin/curl");
        let bad_responses = [
            (GrokEndpoint::Responses, grok_responses_envelope("not json")),
            (
                GrokEndpoint::Responses,
                grok_responses_envelope(r#"{"explanation":"x","edits":[],"extra":1}"#),
            ),
            (
                GrokEndpoint::Responses,
                grok_responses_envelope("```json\n{\"explanation\":\"x\",\"edits\":[]}\n```"),
            ),
            (
                GrokEndpoint::Responses,
                grok_responses_envelope(
                    r#"{"explanation":"x","edits":[{"find":"a","replace":"b","file":"c.gm"}]}"#,
                ),
            ),
            (
                GrokEndpoint::Responses,
                r#"{"output":[]}"#.to_string(),
            ),
            (
                GrokEndpoint::Responses,
                r#"{"output":[{"type":"message","role":"user","content":[{"type":"output_text","text":"{\"explanation\":\"x\",\"edits\":[]}"}]}]}"#.to_string(),
            ),
            (
                GrokEndpoint::ChatCompletions,
                r#"{"choices":[{"message":{"role":"assistant"}}]}"#.to_string(),
            ),
        ];
        for (endpoint, body) in bad_responses {
            recording_curl(
                &curl,
                &d.join("r.log"),
                &d.join("b.json"),
                &format!("printf '%s\\n200' '{}'\n", body.replace('\'', "'\\''")),
            );
            let calls = Cell::new(0);
            let a = ask_grok_with_material(
                true,
                &d,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                GrokOptions {
                    config: &GrokConfig {
                        model: DEFAULT_GROK_MODEL.into(),
                        endpoint,
                    },
                    api_key: Some("xai-ok-key"),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert_eq!(calls.get(), 1, "{body}");
            let why = a.fallback_reason.unwrap();
            assert_eq!(why.from, Connector::Grok);
            assert_eq!(why.kind, FailKind::Schema, "{body}");
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i7_http_errors_response_error_and_timeout_fall_back_once() {
        let d = testdir::fresh("adr0311-i7");
        let curl = d.join("bin/curl");
        for (resp, expected_kind) in [
            (
                r#"printf '{"error":{"message":"unauthorized"}}\n401'"#,
                FailKind::Exit,
            ),
            (
                r#"printf '{"error":{"message":"rate limit"}}\n429'"#,
                FailKind::Exit,
            ),
            (
                r#"printf '{"error":{"message":"server error"}}\n500'"#,
                FailKind::Exit,
            ),
            (
                r#"printf '{"error":{"message":"bad request"}}\n200'"#,
                FailKind::Exit,
            ),
        ] {
            recording_curl(&curl, &d.join("r.log"), &d.join("b.json"), resp);
            let calls = Cell::new(0);
            let a = ask_grok_with_material(
                true,
                &d,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                GrokOptions {
                    config: &GrokConfig::default(),
                    api_key: Some("xai-ok-key"),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert_eq!(calls.get(), 1);
            let why = a.fallback_reason.unwrap();
            assert_eq!(why.from, Connector::Grok);
            assert_eq!(why.kind, expected_kind);
        }

        // Timeout falls back once with FailKind::Timeout.
        script(&curl, "cat > /dev/null\nsleep 30\n");
        let calls = Cell::new(0);
        let a = ask_grok_with_material(
            true,
            &d,
            Duration::from_millis(120),
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GrokOptions {
                config: &GrokConfig::default(),
                api_key: Some("xai-ok-key"),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        let why = a.fallback_reason.unwrap();
        assert_eq!(why.from, Connector::Grok);
        assert_eq!(why.kind, FailKind::Timeout);
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i7_manuscript_context_overflow_retries_without_material_then_errors_without_local() {
        let d = testdir::fresh("adr0311-i7-overflow");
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
printf '{{"error":{{"message":"context_length_exceeded"}}}}\n400'
"#,
                c = count_file.display()
            ),
        );
        let calls = Cell::new(0);
        let err = ask_grok_with_material(
            true,
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &["MATERIAL".into()],
                manuscript: true,
            },
            GrokOptions {
                config: &GrokConfig::default(),
                api_key: Some("xai-ok-key"),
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

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0311_i8_cancel_flag_kills_process_cleans_tmp_and_skips_local_fallback() {
        let d = testdir::fresh("adr0311-i8");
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
        let err = ask_grok_with_material(
            true,
            &tmp,
            Duration::from_secs(30),
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            },
            GrokOptions {
                config: &GrokConfig::default(),
                api_key: Some("xai-ok-key"),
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
    fn adr0311_i11_grok_notice_covers_xai_api_key_training_retention_and_consumer_distinction() {
        let text = notice(Connector::Grok);
        for needle in [
            "xAI",
            "頼み",
            "対象",
            "資料",
            "API キー",
            "学習",
            "一時保持",
            "消費者向け Grok",
            "規約",
            "区別",
        ] {
            assert!(text.contains(needle), "missing {needle:?} in: {text}");
        }
    }

    // ---- ADR 0313: Claude Code & Codex API mode default, opt-in CLI mode ----

    #[cfg(unix)]
    fn claude_messages_envelope(text: &str, stop_reason: &str) -> String {
        serde_json::json!({
            "content": [{ "type": "text", "text": text }],
            "stop_reason": stop_reason,
        })
        .to_string()
    }

    #[cfg(unix)]
    fn default_claude_cfg() -> ApiConnectorConfig {
        claude_config_from_value(&serde_json::json!({}))
    }

    #[cfg(unix)]
    fn default_codex_cfg() -> ApiConnectorConfig {
        codex_config_from_value(&serde_json::json!({}))
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i1_unapproved_api_mode_does_not_start_curl_or_local() {
        for c in [Connector::Claude, Connector::Codex] {
            let d = testdir::fresh("adr0313-i1");
            let record = d.join("started");
            let curl = d.join("bin/curl");
            recording_curl(&curl, &record, &d.join("b.json"), "printf 'ok\\n200'");
            let calls = Cell::new(0);
            let req = crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            };
            let res = match c {
                Connector::Claude => ask_claude_with_material(
                    false,
                    None,
                    &d,
                    TIMEOUT,
                    req,
                    ApiConnectorOptions {
                        config: &default_claude_cfg(),
                        api_key: Some("sk-ant-valid"),
                        curl: &curl,
                        cancel: None,
                    },
                    local_ok(&calls),
                ),
                Connector::Codex => ask_codex_with_material(
                    false,
                    None,
                    &d,
                    TIMEOUT,
                    req,
                    ApiConnectorOptions {
                        config: &default_codex_cfg(),
                        api_key: Some("sk-openai-valid"),
                        curl: &curl,
                        cancel: None,
                    },
                    local_ok(&calls),
                ),
                _ => unreachable!(),
            };
            assert!(res.is_err());
            assert!(!record.exists(), "{c:?} started curl while unapproved");
            assert_eq!(calls.get(), 0, "{c:?} fell back while unapproved");
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i2_i7_unapproved_cli_mode_requires_cli_consent_and_does_not_start_cli() {
        for c in [Connector::Claude, Connector::Codex] {
            let d = testdir::fresh("adr0313-i2");
            let record = d.join("started");
            let bin = d.join("bin").join(c.program().unwrap());
            match c {
                Connector::Codex => recording_codex(&bin, &record),
                _ => recording_claude(&bin, &record),
            }
            let cli_cfg = ApiConnectorConfig {
                mode: ConnectorMode::Cli,
                model: String::new(),
                endpoint: None,
            };
            let calls = Cell::new(0);
            let req = crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            };
            let opts = ApiConnectorOptions {
                config: &cli_cfg,
                api_key: None,
                curl: Path::new(CURL_PATH),
                cancel: None,
            };
            let err = match c {
                Connector::Claude => ask_claude_with_material(
                    false,
                    Some(&bin),
                    &d,
                    TIMEOUT,
                    req,
                    opts,
                    local_ok(&calls),
                ),
                Connector::Codex => ask_codex_with_material(
                    false,
                    Some(&bin),
                    &d,
                    TIMEOUT,
                    req,
                    opts,
                    local_ok(&calls),
                ),
                _ => unreachable!(),
            }
            .unwrap_err();
            assert!(err.contains("CLI モード"), "{err}");
            assert!(!record.exists(), "{c:?} CLI started without CLI consent");
            assert_eq!(calls.get(), 0);
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i3_i9_api_key_is_never_in_argv_and_is_redacted_from_errors_and_fallback() {
        let secret = "sk-secret-value-0313-test";
        for c in [Connector::Claude, Connector::Codex] {
            // Case 1: stderr contains secret and curl exits non-zero.
            let d = testdir::fresh("adr0313-i3-stderr");
            let record = d.join("curl.log");
            let curl = d.join("bin/curl");
            recording_curl(
                &curl,
                &record,
                &d.join("body.json"),
                &format!("echo 'boom {secret}' >&2\nexit 22\n"),
            );
            let calls = Cell::new(0);
            let req = crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            };
            let a = match c {
                Connector::Claude => ask_claude_with_material(
                    true,
                    None,
                    &d,
                    TIMEOUT,
                    req,
                    ApiConnectorOptions {
                        config: &default_claude_cfg(),
                        api_key: Some(secret),
                        curl: &curl,
                        cancel: None,
                    },
                    local_ok(&calls),
                ),
                Connector::Codex => ask_codex_with_material(
                    true,
                    None,
                    &d,
                    TIMEOUT,
                    req,
                    ApiConnectorOptions {
                        config: &default_codex_cfg(),
                        api_key: Some(secret),
                        curl: &curl,
                        cancel: None,
                    },
                    local_ok(&calls),
                ),
                _ => unreachable!(),
            }
            .unwrap();
            let log = std::fs::read_to_string(&record).unwrap();
            let (argv_part, stdin_part) = log.split_once("--\n").unwrap();
            assert!(
                !argv_part.contains(secret),
                "{c:?} leaked secret in argv: {argv_part}"
            );
            assert!(
                stdin_part.contains(secret),
                "{c:?} must pass secret via stdin -K -"
            );
            assert_eq!(calls.get(), 1);
            let why = a.fallback_reason.unwrap();
            assert_eq!(why.from, c);
            assert_eq!(why.kind, FailKind::Exit);
            assert!(!why.message.contains(secret), "{}", why.message);
            assert!(why.message.contains("[REDACTED]"), "{}", why.message);

            // Case 2: HTTP 401 JSON body echoes secret.
            let d2 = testdir::fresh("adr0313-i3-body");
            let curl2 = d2.join("bin/curl");
            recording_curl(
                &curl2,
                &d2.join("curl.log"),
                &d2.join("body.json"),
                &format!("printf '{{\"error\":{{\"message\":\"invalid {secret}\"}}}}\\n401'\n"),
            );
            let calls2 = Cell::new(0);
            let req2 = crate::llama::SizedRequest {
                messages: &messages(),
                sections: &[],
                manuscript: false,
            };
            let a2 = match c {
                Connector::Claude => ask_claude_with_material(
                    true,
                    None,
                    &d2,
                    TIMEOUT,
                    req2,
                    ApiConnectorOptions {
                        config: &default_claude_cfg(),
                        api_key: Some(secret),
                        curl: &curl2,
                        cancel: None,
                    },
                    local_ok(&calls2),
                ),
                Connector::Codex => ask_codex_with_material(
                    true,
                    None,
                    &d2,
                    TIMEOUT,
                    req2,
                    ApiConnectorOptions {
                        config: &default_codex_cfg(),
                        api_key: Some(secret),
                        curl: &curl2,
                        cancel: None,
                    },
                    local_ok(&calls2),
                ),
                _ => unreachable!(),
            }
            .unwrap();
            assert_eq!(calls2.get(), 1);
            let why2 = a2.fallback_reason.unwrap();
            assert_eq!(why2.from, c);
            assert_eq!(why2.kind, FailKind::Exit);
            assert!(!why2.message.contains(secret), "{}", why2.message);
            assert!(why2.message.contains("[REDACTED]"), "{}", why2.message);
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i4_missing_or_invalid_api_keys_refuse_without_curl_or_local() {
        for bad in [
            None,
            Some(""),
            Some("   "),
            Some("a\"b"),
            Some("a'b"),
            Some("a\\b"),
            Some("a\nb"),
            Some("a\rb"),
            Some("a\x00b"),
            Some("a\x7fb"),
        ] {
            if let Some(k) = bad {
                assert!(!valid_anthropic_api_key(k), "anthropic should reject {k:?}");
                assert!(!valid_openai_api_key(k), "openai should reject {k:?}");
            }
            for c in [Connector::Claude, Connector::Codex] {
                let d = testdir::fresh("adr0313-i4");
                let record = d.join("started");
                let curl = d.join("bin/curl");
                recording_curl(&curl, &record, &d.join("b.json"), "printf 'ok\\n200'");
                let calls = Cell::new(0);
                let req = crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                };
                let err = match c {
                    Connector::Claude => ask_claude_with_material(
                        true,
                        None,
                        &d,
                        TIMEOUT,
                        req,
                        ApiConnectorOptions {
                            config: &default_claude_cfg(),
                            api_key: bad,
                            curl: &curl,
                            cancel: None,
                        },
                        local_ok(&calls),
                    ),
                    Connector::Codex => ask_codex_with_material(
                        true,
                        None,
                        &d,
                        TIMEOUT,
                        req,
                        ApiConnectorOptions {
                            config: &default_codex_cfg(),
                            api_key: bad,
                            curl: &curl,
                            cancel: None,
                        },
                        local_ok(&calls),
                    ),
                    _ => unreachable!(),
                }
                .unwrap_err();
                assert!(!record.exists(), "{c:?} started curl for bad key {bad:?}");
                assert_eq!(calls.get(), 0, "{c:?} fell back for bad key {bad:?}");
                if let Some(k) = bad.filter(|s| !s.trim().is_empty()) {
                    assert!(!err.contains(k), "key leaked in error: {err}");
                }
            }
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i5_endpoint_and_model_allowlists_reject_invalid_values_without_curl() {
        for bad_endpoint in [
            "",
            "http://api.anthropic.com/v1/messages",
            "https://evil.example/v1/messages",
            "https://api.anthropic.com/v1/other",
            "https://api.anthropic.com/v1/messages?foo=1",
            "https://api.anthropic.com/v1/messages#frag",
            "https://api.anthropic.com:8443/v1/messages",
            "https://user:pass@api.anthropic.com/v1/messages",
            "https://api.anthropic.com/v1/messages\n",
        ] {
            let cfg = ApiConnectorConfig {
                mode: ConnectorMode::Api,
                model: DEFAULT_CLAUDE_MODEL.into(),
                endpoint: Some(bad_endpoint.into()),
            };
            assert_eq!(
                claude_api_url(&cfg).unwrap_err().kind,
                FailKind::Start,
                "claude bad endpoint {bad_endpoint:?}"
            );
        }
        for bad_endpoint in [
            "",
            "http://api.openai.com/v1/responses",
            "https://api.openai.com/v1/chat/completions",
            "https://evil.example/v1/responses",
            "https://api.openai.com/v1/responses?foo=1",
            "https://api.openai.com/v1/responses#frag",
            "https://api.openai.com:443/v1/responses",
            "https://user:pass@api.openai.com/v1/responses",
        ] {
            let cfg = ApiConnectorConfig {
                mode: ConnectorMode::Api,
                model: DEFAULT_CODEX_MODEL.into(),
                endpoint: Some(bad_endpoint.into()),
            };
            assert_eq!(
                codex_api_url(&cfg).unwrap_err().kind,
                FailKind::Start,
                "codex bad endpoint {bad_endpoint:?}"
            );
        }
        for bad_model in ["", "a/b", "../x", "m b", "m?x=1", "m:v1"] {
            let d = testdir::fresh("adr0313-i5-model");
            let record = d.join("started");
            let curl = d.join("bin/curl");
            recording_curl(&curl, &record, &d.join("b.json"), "printf 'ok\\n200'");
            let calls = Cell::new(0);
            let a = ask_codex_with_material(
                true,
                None,
                &d,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                ApiConnectorOptions {
                    config: &ApiConnectorConfig {
                        mode: ConnectorMode::Api,
                        model: bad_model.into(),
                        endpoint: None,
                    },
                    api_key: Some("sk-openai-ok"),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert!(
                !record.exists(),
                "curl must not start for bad model {bad_model:?}"
            );
            let why = a.fallback_reason.unwrap();
            assert_eq!(why.from, Connector::Codex);
            assert_eq!(why.kind, FailKind::Start);
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i6_claude_and_codex_api_requests_use_private_files_no_redirect_and_store_false() {
        // Claude API mode
        {
            let d = testdir::fresh("adr0313-i6-claude");
            let tmp = d.join("tmp");
            std::fs::create_dir_all(&tmp).unwrap();
            let record = d.join("curl.log");
            let perms_file = d.join("perms.txt");
            let body_copy = d.join("body.json");
            let curl = d.join("bin/curl");
            let env = claude_messages_envelope(OK, "end_turn");
            script(
                &curl,
                &format!(
                    r#"r='{r}'
b='{b}'
p='{p}'
for a in "$@"; do
  echo "[$a]" >> "$r"
  case "$a" in
    @*)
      f="${{a#@}}"
      cp "$f" "$b"
      stat -f '%Lp' "$(dirname "$f")" > "$p"
      stat -f '%Lp' "$f" >> "$p"
      ;;
  esac
done
echo '--' >> "$r"
cat >> "$r"
printf '%s\n200' '{env}'
"#,
                    r = record.display(),
                    b = body_copy.display(),
                    p = perms_file.display(),
                    env = env.replace('\'', "'\\''"),
                ),
            );
            let calls = Cell::new(0);
            let a = ask_claude_with_material(
                true,
                None,
                &tmp,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                ApiConnectorOptions {
                    config: &default_claude_cfg(),
                    api_key: Some("sk-ant-valid"),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert_eq!(a.connector, Connector::Claude);
            assert_eq!(a.answer, OK);
            assert_eq!(calls.get(), 0);
            assert_eq!(std::fs::read_dir(&tmp).unwrap().count(), 0);
            let perms: Vec<String> = std::fs::read_to_string(&perms_file)
                .unwrap()
                .lines()
                .map(String::from)
                .collect();
            assert_eq!(perms, vec!["700", "600"]);
            let log = std::fs::read_to_string(&record).unwrap();
            let (argv_part, stdin_part) = log.split_once("--\n").unwrap();
            assert!(argv_part.contains("[-sS]"), "{argv_part}");
            assert!(argv_part.contains("[-K]\n[-]"), "{argv_part}");
            assert!(!argv_part.contains("[-L]"), "{argv_part}");
            assert!(
                argv_part.contains("[anthropic-version: 2023-06-01]"),
                "{argv_part}"
            );
            assert!(
                argv_part.contains(&format!("[{CLAUDE_MESSAGES_URL}]")),
                "{argv_part}"
            );
            assert!(
                stdin_part.contains("header = \"x-api-key: sk-ant-valid\""),
                "{stdin_part}"
            );
            let body: serde_json::Value =
                serde_json::from_str(&std::fs::read_to_string(&body_copy).unwrap()).unwrap();
            assert_eq!(body["model"], serde_json::json!(DEFAULT_CLAUDE_MODEL));
            assert_eq!(
                body["max_tokens"],
                serde_json::json!(DEFAULT_CLAUDE_MAX_TOKENS)
            );
            assert_eq!(body["system"], serde_json::json!("指示"));
            assert_eq!(
                body["output_config"]["format"]["type"],
                serde_json::json!("json_schema")
            );
        }

        // Codex API mode
        {
            let d = testdir::fresh("adr0313-i6-codex");
            let tmp = d.join("tmp");
            std::fs::create_dir_all(&tmp).unwrap();
            let record = d.join("curl.log");
            let perms_file = d.join("perms.txt");
            let body_copy = d.join("body.json");
            let curl = d.join("bin/curl");
            let env = grok_responses_envelope(OK);
            script(
                &curl,
                &format!(
                    r#"r='{r}'
b='{b}'
p='{p}'
for a in "$@"; do
  echo "[$a]" >> "$r"
  case "$a" in
    @*)
      f="${{a#@}}"
      cp "$f" "$b"
      stat -f '%Lp' "$(dirname "$f")" > "$p"
      stat -f '%Lp' "$f" >> "$p"
      ;;
  esac
done
echo '--' >> "$r"
cat >> "$r"
printf '%s\n200' '{env}'
"#,
                    r = record.display(),
                    b = body_copy.display(),
                    p = perms_file.display(),
                    env = env.replace('\'', "'\\''"),
                ),
            );
            let calls = Cell::new(0);
            let a = ask_codex_with_material(
                true,
                None,
                &tmp,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                ApiConnectorOptions {
                    config: &default_codex_cfg(),
                    api_key: Some("sk-openai-valid"),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert_eq!(a.connector, Connector::Codex);
            assert_eq!(a.answer, OK);
            assert_eq!(calls.get(), 0);
            assert_eq!(std::fs::read_dir(&tmp).unwrap().count(), 0);
            let perms: Vec<String> = std::fs::read_to_string(&perms_file)
                .unwrap()
                .lines()
                .map(String::from)
                .collect();
            assert_eq!(perms, vec!["700", "600"]);
            let log = std::fs::read_to_string(&record).unwrap();
            let (argv_part, stdin_part) = log.split_once("--\n").unwrap();
            assert!(argv_part.contains("[-sS]"), "{argv_part}");
            assert!(argv_part.contains("[-K]\n[-]"), "{argv_part}");
            assert!(!argv_part.contains("[-L]"), "{argv_part}");
            assert!(
                argv_part.contains(&format!("[{CODEX_RESPONSES_URL}]")),
                "{argv_part}"
            );
            assert!(
                stdin_part.contains("header = \"Authorization: Bearer sk-openai-valid\""),
                "{stdin_part}"
            );
            let body: serde_json::Value =
                serde_json::from_str(&std::fs::read_to_string(&body_copy).unwrap()).unwrap();
            assert_eq!(body["store"], serde_json::json!(false));
            assert_eq!(body["model"], serde_json::json!(DEFAULT_CODEX_MODEL));
            assert_eq!(body["instructions"], serde_json::json!("指示"));
            assert_eq!(
                body["text"]["format"]["type"],
                serde_json::json!("json_schema")
            );
            assert_eq!(body["text"]["format"]["strict"], serde_json::json!(true));
        }
    }

    #[test]
    fn adr0313_i7_unset_or_unknown_modes_default_to_api() {
        for v in [
            serde_json::json!({}),
            serde_json::json!({ "claudeMode": "unknown", "codexMode": "unknown" }),
            serde_json::json!({ "claudeMode": 123, "codexMode": true }),
        ] {
            assert_eq!(claude_config_from_value(&v).mode, ConnectorMode::Api);
            assert_eq!(codex_config_from_value(&v).mode, ConnectorMode::Api);
        }
        let cli = serde_json::json!({ "claudeMode": "cli", "codexMode": "cli" });
        assert_eq!(claude_config_from_value(&cli).mode, ConnectorMode::Cli);
        assert_eq!(codex_config_from_value(&cli).mode, ConnectorMode::Cli);
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i8_i9_claude_stop_reason_and_schema_errors_fall_back_once() {
        let d = testdir::fresh("adr0313-i8-claude");
        let curl = d.join("bin/curl");
        for (body, expected) in [
            (claude_messages_envelope(OK, "refusal"), FailKind::Exit),
            (claude_messages_envelope(OK, "max_tokens"), FailKind::Exit),
            (r#"{"content":[]}"#.to_string(), FailKind::Schema),
            (
                claude_messages_envelope("not json", "end_turn"),
                FailKind::Schema,
            ),
            (
                claude_messages_envelope(r#"{"explanation":"x","edits":[],"extra":1}"#, "end_turn"),
                FailKind::Schema,
            ),
            (
                claude_messages_envelope(
                    "```json\n{\"explanation\":\"x\",\"edits\":[]}\n```",
                    "end_turn",
                ),
                FailKind::Schema,
            ),
            (
                claude_messages_envelope(
                    r#"{"explanation":"x","edits":[{"find":"a","replace":"b","file":"c.gm"}]}"#,
                    "end_turn",
                ),
                FailKind::Schema,
            ),
        ] {
            recording_curl(
                &curl,
                &d.join("r.log"),
                &d.join("b.json"),
                &format!("printf '%s\\n200' '{}'\n", body.replace('\'', "'\\''")),
            );
            let calls = Cell::new(0);
            let a = ask_claude_with_material(
                true,
                None,
                &d,
                TIMEOUT,
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                ApiConnectorOptions {
                    config: &default_claude_cfg(),
                    api_key: Some("sk-ant-ok"),
                    curl: &curl,
                    cancel: None,
                },
                local_ok(&calls),
            )
            .unwrap();
            assert_eq!(calls.get(), 1, "{body}");
            let why = a.fallback_reason.unwrap();
            assert_eq!(why.from, Connector::Claude);
            assert_eq!(why.kind, expected, "{body}");
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i9_manuscript_context_overflow_retries_once_without_local() {
        let d = testdir::fresh("adr0313-i9-overflow");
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
printf '{{"error":{{"message":"prompt is too long"}}}}\n400'
"#,
                c = count_file.display()
            ),
        );
        let calls = Cell::new(0);
        let err = ask_claude_with_material(
            true,
            None,
            &d,
            TIMEOUT,
            crate::llama::SizedRequest {
                messages: &messages(),
                sections: &["MATERIAL".into()],
                manuscript: true,
            },
            ApiConnectorOptions {
                config: &default_claude_cfg(),
                api_key: Some("sk-ant-ok"),
                curl: &curl,
                cancel: None,
            },
            local_ok(&calls),
        )
        .unwrap_err();
        assert_eq!(calls.get(), 0);
        assert!(err.contains("コンテキスト上限"), "{err}");
        assert_eq!(std::fs::read_to_string(&count_file).unwrap().trim(), "2");
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0313_i10_cancel_flag_stops_api_and_cli_without_local_fallback() {
        // API mode cancel (Codex)
        {
            let d = testdir::fresh("adr0313-i10-api");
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
            let calls = Cell::new(0);
            let t0 = Instant::now();
            let err = ask_codex_with_material(
                true,
                None,
                &tmp,
                Duration::from_secs(30),
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                ApiConnectorOptions {
                    config: &default_codex_cfg(),
                    api_key: Some("sk-openai-ok"),
                    curl: &curl,
                    cancel: Some(&cancel),
                },
                local_ok(&calls),
            )
            .unwrap_err();
            t.join().unwrap();
            assert!(t0.elapsed() < Duration::from_secs(5), "{:?}", t0.elapsed());
            assert_eq!(calls.get(), 0);
            assert!(err.contains("中止"), "{err}");
            assert_eq!(std::fs::read_dir(&tmp).unwrap().count(), 0);
        }

        // CLI mode cancel (Claude)
        {
            let d = testdir::fresh("adr0313-i10-cli");
            let tmp = d.join("tmp");
            std::fs::create_dir_all(&tmp).unwrap();
            let bin = d.join("bin/claude");
            script(&bin, "cat > /dev/null\nsleep 30\n");
            let cancel = std::sync::Arc::new(AtomicBool::new(false));
            let cancel_bg = std::sync::Arc::clone(&cancel);
            let t = std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(120));
                cancel_bg.store(true, Ordering::SeqCst);
            });
            let cli_cfg = ApiConnectorConfig {
                mode: ConnectorMode::Cli,
                model: String::new(),
                endpoint: None,
            };
            let calls = Cell::new(0);
            let t0 = Instant::now();
            let err = ask_claude_with_material(
                true,
                Some(&bin),
                &tmp,
                Duration::from_secs(30),
                crate::llama::SizedRequest {
                    messages: &messages(),
                    sections: &[],
                    manuscript: false,
                },
                ApiConnectorOptions {
                    config: &cli_cfg,
                    api_key: None,
                    curl: Path::new(CURL_PATH),
                    cancel: Some(&cancel),
                },
                local_ok(&calls),
            )
            .unwrap_err();
            t.join().unwrap();
            assert!(t0.elapsed() < Duration::from_secs(5), "{:?}", t0.elapsed());
            assert_eq!(calls.get(), 0);
            assert!(err.contains("中止"), "{err}");
            assert_eq!(std::fs::read_dir(&tmp).unwrap().count(), 0);
        }
    }

    #[test]
    fn adr0313_i13_notices_cover_api_and_cli_terms_and_sandbox_limits() {
        let claude_api = notice_for(Connector::Claude, ConnectorMode::Api);
        for needle in ["ANTHROPIC_API_KEY", "Anthropic", "頼み", "対象", "資料"] {
            assert!(
                claude_api.contains(needle),
                "missing {needle:?} in: {claude_api}"
            );
        }
        let claude_cli = notice_for(Connector::Claude, ConnectorMode::Cli);
        for needle in [
            "Anthropic",
            "--tools \"\"",
            "Free",
            "Pro",
            "Max",
            "OAuth",
            "禁止",
            "商用契約",
            "API キー",
            "Enterprise",
            "責任",
        ] {
            assert!(
                claude_cli.contains(needle),
                "missing {needle:?} in: {claude_cli}"
            );
        }
        let codex_api = notice_for(Connector::Codex, ConnectorMode::Api);
        for needle in [
            "OPENAI_API_KEY",
            "OpenAI",
            "store: false",
            "頼み",
            "対象",
            "資料",
        ] {
            assert!(
                codex_api.contains(needle),
                "missing {needle:?} in: {codex_api}"
            );
        }
        let codex_cli = notice_for(Connector::Codex, ConnectorMode::Cli);
        for needle in [
            "OpenAI",
            "Codex が読んだファイル",
            "サンドボックス",
            "コマンドの実行",
            "読み取り",
            "SIWC",
            "API モード",
            "スキーマ契約",
        ] {
            assert!(
                codex_cli.contains(needle),
                "missing {needle:?} in: {codex_cli}"
            );
        }
    }
}
