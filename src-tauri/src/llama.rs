//! The local inference of the assistant (docs/adr/0081, ローカルの推論): the
//! bundled llama-server, started when a request is sent to the local
//! connector, on a UNIX socket in Aleph's temporary folder, stopped sixty
//! seconds after the last request (docs/adr/0176) and when Aleph quits. A small HTTP/1.1 client over the socket talks to it.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

// Serves a UNIX socket, so its users are windows-pending
#[cfg(all(test, unix))]
pub mod fake_server;
mod local_request;

/// The context length of the local connector (docs/adr/0086).
pub const CONTEXT: u32 = 4096;
/// The tokens left for the answer (docs/adr/0081, アシスタントに渡す資料).
pub const ANSWER_TOKENS: u32 = 1024;
pub const CONTEXT_CHOICES: [u32; 6] = [8_192, 16_384, 32_768, 65_536, 131_072, 262_144];

fn reply_limit(context: u32) -> u32 {
    (context / 4).min(4096)
}

fn select_context(input: usize, cap: u32) -> Option<u32> {
    CONTEXT_CHOICES
        .into_iter()
        .find(|&context| context <= cap && input <= (context - reply_limit(context)) as usize)
}
/// How long llama-server waits for the next request (docs/adr/0176).
pub const IDLE: Duration = Duration::from_secs(60);

/// The JSON Schema the answer is bound to (docs/adr/0081, アシスタントの役割).
pub const ANSWER_SCHEMA: &str = include_str!("../../app/assistant/answer.schema.json");

#[derive(serde::Deserialize, serde::Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    System,
    User,
    Assistant,
}

/// A message of the chat, built by app/assistant/prompt.ts.
#[derive(serde::Deserialize, serde::Serialize, Clone, Debug, PartialEq)]
pub struct Message {
    pub role: Role,
    pub content: String,
}

pub fn external_messages(messages: &[Message], sections: &[String]) -> Vec<Message> {
    let budget = 65_536;
    let mut left = budget;
    let sections = sections.iter().filter(|section| {
        if section.is_empty() || section.len() + 2 > left {
            return false;
        }
        left -= section.len() + 2;
        true
    });
    with_material(messages, sections)
}

fn with_material<'a>(
    messages: &[Message],
    sections: impl IntoIterator<Item = &'a String>,
) -> Vec<Message> {
    let mut out = messages.to_vec();
    let Some(system) = out.first_mut().filter(|m| m.role == Role::System) else {
        return out;
    };
    let mut sections = sections.into_iter().peekable();
    if sections.peek().is_some() {
        // ADR 0189: not an error text
        system.content.push_str("\n\n# 資料\n\n");
    }
    for section in sections {
        system.content.push_str(section);
        system.content.push_str("\n\n");
    }
    out
}

/// The arguments llama-server starts with (I5): it listens on the UNIX socket
/// `socket` only, with no TCP port and no host name.
fn server_args_for(
    model: &Path,
    socket: &Path,
    log: &Path,
    context: u32,
) -> Result<Vec<String>, String> {
    let sock = socket.to_string_lossy();
    if !sock.ends_with(".sock") || socket.file_name().is_none() {
        return Err(crate::messages::internal(&format!(
            "error[A06010]: llama-server のソケットのパスが .sock で終わりません：{sock}"
        )));
    }
    let model = model.to_string_lossy();
    let log = log.to_string_lossy();
    let context = context.to_string();
    Ok([
        "--model",
        &model,
        // a path ending in .sock: a UNIX socket instead of TCP
        "--host",
        &sock,
        "--ctx-size",
        &context,
        // one slot, so that the whole context serves the one request
        "--parallel",
        "1",
        "--gpu-layers",
        "all",
        "--reasoning",
        "off",
        "--no-webui",
        "--log-file",
        &log,
    ]
    .map(String::from)
    .to_vec())
}

#[cfg(test)]
fn server_args(model: &Path, socket: &Path, log: &Path) -> Result<Vec<String>, String> {
    server_args_for(model, socket, log, CONTEXT)
}

/// The body of a request for an answer: the messages, bound to the answer's
/// schema, at temperature 0, without the thinking (docs/adr/0081).
pub fn answer_schema(manuscript: bool) -> serde_json::Value {
    let mut schema: serde_json::Value = serde_json::from_str(ANSWER_SCHEMA).expect("answer schema");
    if manuscript {
        let edit = &mut schema["properties"]["edits"]["items"];
        edit["properties"]["file"] = serde_json::json!({ "type": "string" });
        edit["required"] = serde_json::json!(["file", "find", "replace"]);
    }
    schema
}

fn chat_body_with_limit(messages: &[Message], limit: u32, manuscript: bool) -> serde_json::Value {
    let schema = answer_schema(manuscript);
    serde_json::json!({
        "messages": messages,
        "temperature": 0,
        "seed": 0,
        "max_tokens": limit,
        "json_schema": schema,
        "chat_template_kwargs": { "enable_thinking": false },
    })
}

#[cfg(test)]
fn chat_body(messages: &[Message]) -> serde_json::Value {
    chat_body_with_limit(messages, ANSWER_TOKENS, false)
}

fn error_of(v: &serde_json::Value) -> Option<String> {
    v.get("error").map(|e| {
        e.get("message")
            .and_then(|m| m.as_str())
            .map(String::from)
            .unwrap_or_else(|| e.to_string())
    })
}

/// The content of the first choice of a chat completion.
fn answer_with_limit(body: &str, limit: u32) -> Result<String, String> {
    let v: serde_json::Value = serde_json::from_str(body)
        .map_err(|e| format!("error[A06038]: llama-server の答えが JSON ではありません：{e}"))?;
    if let Some(e) = error_of(&v) {
        return Err(format!("llama-server：{e}"));
    }
    let choice = &v["choices"][0];
    match (
        choice["message"]["content"].as_str(),
        choice["finish_reason"].as_str(),
    ) {
        (Some(_), Some("length")) => Err(format!(
            "error[A06039]: 答えが {limit} トークンで切れました (finish_reason: length)"
        )),
        (Some(c), _) => Ok(c.to_string()),
        (None, _) => Err("error[A06040]: llama-server の答えに content がありません".into()),
    }
}

#[cfg(test)]
fn answer_of(body: &str) -> Result<String, String> {
    answer_with_limit(body, ANSWER_TOKENS)
}

/// The bytes of an HTTP/1.1 request; the connection closes after the answer.
pub fn request_bytes(method: &str, path: &str, body: Option<&str>) -> Vec<u8> {
    let head = match body {
        Some(b) => format!(
            "{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            b.len()
        ),
        None => format!("{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"),
    };
    [head.as_bytes(), body.unwrap_or("").as_bytes()].concat()
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// The data of a chunked body.
fn dechunk(mut rest: &[u8]) -> Result<Vec<u8>, String> {
    let bad = || "error[A06041]: HTTP の chunked の本文が壊れています".to_string();
    let mut out = Vec::new();
    loop {
        let eol = find(rest, b"\r\n").ok_or_else(bad)?;
        let line = std::str::from_utf8(&rest[..eol]).map_err(|_| bad())?;
        let size_hex = line.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size_hex, 16).map_err(|_| bad())?;
        rest = &rest[eol + 2..];
        if size == 0 {
            return Ok(out);
        }
        if rest.len() < size + 2 {
            return Err(bad());
        }
        out.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
}

/// The status and the body of an HTTP/1.1 response read to its end.
pub fn parse_response(raw: &[u8]) -> Result<(u16, String), String> {
    let bad = || "error[A06042]: HTTP の答えとして読めません".to_string();
    let end = find(raw, b"\r\n\r\n").ok_or_else(bad)?;
    let head = std::str::from_utf8(&raw[..end]).map_err(|_| bad())?;
    let rest = &raw[end + 4..];
    let mut lines = head.split("\r\n");
    let status: u16 = lines
        .next()
        .filter(|l| l.starts_with("HTTP/1."))
        .and_then(|l| l.split(' ').nth(1))
        .and_then(|c| c.parse().ok())
        .ok_or_else(bad)?;
    let headers: Vec<(String, String)> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    let header = |k: &str| {
        headers
            .iter()
            .find(|(n, _)| n == k)
            .map(|(_, v)| v.as_str())
    };
    let body = if header("transfer-encoding").is_some_and(|v| v.eq_ignore_ascii_case("chunked")) {
        dechunk(rest)?
    } else if let Some(n) = header("content-length") {
        let n: usize = n.parse().map_err(|_| bad())?;
        if rest.len() < n {
            return Err(
                "error[A06043]: HTTP の答えが Content-Length より短いところで切れました".into(),
            );
        }
        rest[..n].to_vec()
    } else {
        rest.to_vec()
    };
    Ok((status, String::from_utf8_lossy(&body).into_owned()))
}

/// One request over the UNIX socket.
pub fn call(
    socket: &Path,
    method: &str,
    path: &str,
    body: Option<&str>,
    timeout: Duration,
) -> Result<(u16, String), String> {
    crate::platform::ask_socket(socket, &request_bytes(method, path, body), timeout)
        .map_err(|e| format!("llama-server ({}): {e}", socket.display()))
        .and_then(|raw| parse_response(&raw))
}

/// Whether llama-server has waited long enough to be stopped: no request
/// running or waiting (`active`), and `IDLE` since the last one ended.
pub fn idle(last: Instant, now: Instant, active: usize) -> bool {
    active == 0 && now.saturating_duration_since(last) >= IDLE
}

/// The socket in a folder of its own under the temporary directory.
pub fn socket_dir(tmp: &Path, pid: u32) -> PathBuf {
    tmp.join(format!("aleph-llama-{pid}"))
}

/// How long one answer may take.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// How long llama-server may take to load the model.
const START_TIMEOUT: Duration = Duration::from_secs(5 * 60);

fn ok_body((status, body): (u16, String)) -> Result<String, String> {
    if status == 200 {
        Ok(body)
    } else {
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        Err(format!(
            "error[A06044]: llama-server が {status} を返しました：{}",
            error_of(&v).unwrap_or(body)
        ))
    }
}

/// Asks for an answer to the messages.
pub fn ask(socket: &Path, messages: &[Message]) -> Result<String, String> {
    ask_with_limit(socket, messages, ANSWER_TOKENS, false)
}

fn ask_with_limit(
    socket: &Path,
    messages: &[Message],
    limit: u32,
    manuscript: bool,
) -> Result<String, String> {
    let body = chat_body_with_limit(messages, limit, manuscript).to_string();
    call(
        socket,
        "POST",
        "/v1/chat/completions",
        Some(&body),
        ANSWER_TIMEOUT,
    )
    .and_then(ok_body)
    .and_then(|b| answer_with_limit(&b, limit))
}

fn token_ids(socket: &Path, content: &str, special: bool) -> Result<Vec<u32>, String> {
    let body =
        serde_json::json!({ "content": content, "add_special": special, "parse_special": special });
    let b = ok_body(call(
        socket,
        "POST",
        "/tokenize",
        Some(&body.to_string()),
        ANSWER_TIMEOUT,
    )?)?;
    #[derive(serde::Deserialize)]
    struct Tokens {
        tokens: Vec<u32>,
    }
    serde_json::from_str::<Tokens>(&b)
        .map(|result| result.tokens)
        .map_err(|e| format!("error[A06045]: llama-server の /tokenize の答えが不正です：{e}"))
}

/// The tokens of each text, as the material counts them (docs/adr/0081).
pub fn count(socket: &Path, texts: &[String]) -> Result<Vec<usize>, String> {
    texts
        .iter()
        .map(|t| token_ids(socket, t, false).map(|ids| ids.len()))
        .collect()
}

/// The tokens of the messages rendered with the chat template: the fixed part
/// when the material is empty (docs/adr/0086).
pub fn template_count(socket: &Path, messages: &[Message]) -> Result<usize, String> {
    template_tokens(socket, messages).map(|ids| ids.len())
}

fn template_tokens(socket: &Path, messages: &[Message]) -> Result<Vec<u32>, String> {
    let body = serde_json::json!({ "messages": messages, "chat_template_kwargs": { "enable_thinking": false } });
    let b = ok_body(call(
        socket,
        "POST",
        "/apply-template",
        Some(&body.to_string()),
        ANSWER_TIMEOUT,
    )?)?;
    let v: serde_json::Value = serde_json::from_str(&b).map_err(|e| e.to_string())?;
    let prompt = v["prompt"]
        .as_str()
        .ok_or("error[A06046]: llama-server の /apply-template の答えに prompt がありません")?;
    token_ids(socket, prompt, true)
}

/// A running llama-server.
struct Running {
    child: std::process::Child,
    dir: PathBuf,
    socket: PathBuf,
    model: PathBuf,
    context: u32,
    manual_digest: Option<String>,
}

#[derive(Default)]
struct State {
    running: Option<Running>,
    /// calls to the server running now
    busy: usize,
    /// local requests from their arrival to their end, waiting or running
    /// (docs/adr/0176)
    requests: usize,
    /// when the last request ended
    last: Option<Instant>,
    /// the model's length and why, when the last request's limit was shorter
    /// than the setting (docs/adr/0117)
    limited: Option<(u32, String)>,
}

/// The local llama-server: none until a request is sent to the local
/// connector (docs/adr/0176).
#[derive(Default)]
pub struct Local(std::sync::Mutex<State>, std::sync::Mutex<()>);

/// One local request, from its arrival until it ends: the start of the model,
/// the material and the answer are one use, and the server is not stopped
/// while it lasts (docs/adr/0176).
pub struct Use<'a>(&'a Local);

impl Drop for Use<'_> {
    fn drop(&mut self) {
        let mut s = self.0.state();
        s.requests -= 1;
        s.last = Some(Instant::now());
    }
}

fn tail(path: &Path) -> String {
    let t = std::fs::read_to_string(path).unwrap_or_default();
    let lines: Vec<&str> = t.lines().collect();
    lines[lines.len().saturating_sub(5)..].join("\n")
}

fn halt(mut r: Running) {
    let _ = r.child.kill();
    let _ = r.child.wait();
    let _ = std::fs::remove_dir_all(&r.dir);
}

/// Starts llama-server with `model` and waits until it answers /health.
fn start(bin: &Path, model: &Path, tmp: &Path, context: u32) -> Result<Running, String> {
    crate::platform::assistant_supported().map_err(|e| e.to_string())?;
    if !bin.is_file() {
        return Err(format!(
            "error[A06047]: llama-server が同梱されていません（{}）",
            bin.display()
        ));
    }
    if !model.is_file() {
        return Err(format!(
            "error[A06048]: モデルのファイルがありません（{}）",
            model.display()
        ));
    }
    let dir = socket_dir(tmp, std::process::id());
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = crate::platform::keep_to_owner(&dir);
    let socket = dir.join("llama.sock");
    let log = dir.join("llama-server.log");
    let child = std::process::Command::new(bin)
        .args(server_args_for(model, &socket, &log, context)?)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("{}: {e}", bin.display()))?;
    let mut r = Running {
        child,
        dir,
        socket,
        model: model.to_path_buf(),
        context,
        manual_digest: None,
    };
    let deadline = Instant::now() + START_TIMEOUT;
    loop {
        if let Ok(Some(status)) = r.child.try_wait() {
            let why = format!(
                "error[A06049]: llama-server が終わりました（{status}）：{}",
                tail(&log)
            );
            halt(r);
            return Err(why);
        }
        if let Ok((200, _)) = call(&r.socket, "GET", "/health", None, Duration::from_secs(2)) {
            return Ok(r);
        }
        if Instant::now() > deadline {
            let why = format!(
                "error[A06050]: llama-server が {} 秒で用意できませんでした：{}",
                START_TIMEOUT.as_secs(),
                tail(&log)
            );
            halt(r);
            return Err(why);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

impl Local {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Marks a local request as arrived; it ends when the `Use` is dropped.
    /// Take it before waiting for the request lock.
    pub fn begin(&self) -> Use<'_> {
        self.state().requests += 1;
        Use(self)
    }

    /// Runs `f` with the socket of a llama-server serving `model`, started
    /// (or restarted with another model) when needed. `f` runs without the
    /// lock, so the server is not stopped while it waits for the answer.
    pub fn with_server<T>(
        &self,
        bin: &Path,
        model: &Path,
        tmp: &Path,
        f: impl FnOnce(&Path) -> Result<T, String>,
    ) -> Result<T, String> {
        let _use = self.begin();
        let _request = self.1.lock().unwrap_or_else(|e| e.into_inner());
        self.with_context(bin, model, tmp, CONTEXT, f)
    }

    fn with_context<T>(
        &self,
        bin: &Path,
        model: &Path,
        tmp: &Path,
        context: u32,
        f: impl FnOnce(&Path) -> Result<T, String>,
    ) -> Result<T, String> {
        let socket = {
            let mut s = self.state();
            let usable = s.running.as_mut().is_some_and(|r| {
                r.model == model && r.context == context && matches!(r.child.try_wait(), Ok(None))
            });
            if !usable {
                if s.busy > 0 && s.running.is_some() {
                    return Err("error[A06051]: ほかのモデルで答えている途中です".into());
                }
                if let Some(r) = s.running.take() {
                    halt(r);
                }
                s.running = Some(start(bin, model, tmp, context).map_err(|error| {
                    if context > CONTEXT_CHOICES[0] {
                        format!("error[A06052]: 長いコンテキストで起動できません（{context} トークン）：{error}")
                    } else {
                        error
                    }
                })?);
            }
            s.busy += 1;
            s.running
                .as_ref()
                .map(|r| r.socket.clone())
                .unwrap_or_default()
        };
        let out = f(&socket);
        let mut s = self.state();
        s.busy -= 1;
        s.last = Some(Instant::now());
        out
    }

    // Baseline inference kept for comparisons with the preloaded manual.
    #[cfg(test)]
    pub fn ask_sized(
        &self,
        bin: &Path,
        model: &Path,
        tmp: &Path,
        cap: u32,
        request: SizedRequest<'_>,
    ) -> Result<String, String> {
        let SizedRequest {
            messages,
            sections,
            manuscript,
        } = request;
        let _use = self.begin();
        let _request = self.1.lock().unwrap_or_else(|e| e.into_inner());
        let (input, trained) =
            self.with_context(bin, model, tmp, CONTEXT_CHOICES[0], |socket| {
                let model = ok_body(call(socket, "GET", "/v1/models", None, ANSWER_TIMEOUT)?)?;
                let value: serde_json::Value =
                    serde_json::from_str(&model).map_err(|e| e.to_string())?;
                let trained = value["data"][0]["meta"]["n_ctx_train"]
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok())
                    .unwrap_or(CONTEXT_CHOICES[0]);
                Ok((template_count(socket, messages)?, trained))
            })?;
        let cap = cap.min(trained);
        let context = select_context(input, cap).ok_or_else(|| {
            format!(
                "error[A06054]: コンテキスト上限を超えました（入力 {input}、上限 {cap} トークン）"
            )
        })?;
        self.with_context(bin, model, tmp, context, |socket| {
            let limit = reply_limit(context);
            let budget = (context - limit) as usize;
            let fixed = template_count(socket, messages)?;
            if fixed > budget {
                return Err(format!(
                    "error[A06054]: コンテキスト上限を超えました（入力 {fixed}、上限 {context} トークン）"
                ));
            }
            let mut left = budget - fixed;
            let candidates: Vec<_> = sections
                .iter()
                .map(|section| format!("{section}\n\n"))
                .collect();
            let costs = count(socket, &candidates)?;
            let mut chosen: Vec<_> = sections
                .iter()
                .zip(costs)
                .filter_map(|(section, cost)| {
                    if section.is_empty() || cost > left {
                        return None;
                    }
                    left -= cost;
                    Some(section)
                })
                .collect();
            loop {
                let fitted = with_material(messages, chosen.iter().copied());
                if template_count(socket, &fitted)? <= budget {
                    return ask_with_limit(socket, &fitted, limit, manuscript);
                }
                if chosen.pop().is_none() {
                    return Err("error[A06053]: コンテキスト上限を超えました".into());
                }
            }
        })
    }

    /// Stops llama-server when it has waited `IDLE` since the last request,
    /// waits for the child to end and removes its socket (docs/adr/0176). The
    /// state's lock keeps a request from taking the server being stopped.
    pub fn reap(&self, now: Instant) {
        let mut s = self.state();
        let last = s.last.unwrap_or(now);
        if s.running.is_some() && idle(last, now, s.busy + s.requests) {
            if let Some(r) = s.running.take() {
                halt(r);
            }
        }
    }

    /// What the settings show (docs/adr/0117): the length the server runs at,
    /// and the limit shorter than the setting with its reason, from the last
    /// local request.
    pub fn context_status(&self) -> ContextStatus {
        let Ok(state) = self.0.try_lock() else {
            return ContextStatus::default();
        };
        let (limit, reason) = state
            .limited
            .clone()
            .map_or((None, None), |(n, why)| (Some(n), Some(why)));
        ContextStatus {
            active: state.running.as_ref().map(|running| running.context),
            limit,
            reason,
        }
    }

    /// Records the limit of a request: the model's length when it is shorter
    /// than the setting's (docs/adr/0117).
    fn record_limit(&self, setting: u32, trained: u32) {
        self.state().limited = (trained < setting).then(|| {
            (
                trained,
                // ADR 0189: not an error text
                format!("モデルが扱える長さが {} トークンのため", grouped(trained)),
            )
        });
    }

    /// Stops llama-server when it serves `model` and no request runs.
    pub fn stop_model(&self, model: &Path) {
        let mut s = self.state();
        if s.busy == 0 && s.running.as_ref().is_some_and(|r| r.model == model) {
            if let Some(r) = s.running.take() {
                halt(r);
            }
        }
    }

    /// Stops llama-server (Aleph quits).
    pub fn stop(&self) {
        if let Some(r) = self.state().running.take() {
            halt(r);
        }
    }
}

#[derive(serde::Serialize, Clone, Debug, Default, PartialEq)]
pub struct ContextStatus {
    pub active: Option<u32>,
    pub limit: Option<u32>,
    pub reason: Option<String>,
}

/// A count with a comma every three digits, as the settings show it.
fn grouped(n: u32) -> String {
    let digits = n.to_string();
    digits
        .chars()
        .enumerate()
        .flat_map(|(i, c)| {
            let comma = i > 0 && (digits.len() - i).is_multiple_of(3);
            comma.then_some(',').into_iter().chain(std::iter::once(c))
        })
        .collect()
}

pub struct SizedRequest<'a> {
    pub messages: &'a [Message],
    pub sections: &'a [String],
    pub manuscript: bool,
}

pub struct LocalMaterial<'a> {
    pub fixed: &'a str,
    pub supplemental: &'a [String],
}

pub struct LocalAnswer {
    pub answer: String,
    pub references: Vec<String>,
    pub reference_notes: Vec<String>,
    pub manual_full: bool,
    pub manual_note: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    #[test]
    fn adr0081_i5_llama_server_listens_on_the_unix_socket_only() {
        let a = server_args(
            Path::new("/m/Qwen3.5-4B-Q4_K_M.gguf"),
            Path::new("/t/aleph-llama-1/llama.sock"),
            Path::new("/t/aleph-llama-1/llama.log"),
        )
        .unwrap();
        let at = |k: &str| a.iter().position(|x| x == k);
        let host = at("--host").expect("--host");
        assert_eq!(a[host + 1], "/t/aleph-llama-1/llama.sock");
        assert!(a[host + 1].ends_with(".sock"));
        assert_eq!(a.iter().filter(|x| *x == "--host").count(), 1);
        for k in ["--port", "-p", "--api-key"] {
            assert_eq!(at(k), None, "{k} in {a:?}");
        }
        assert!(!a
            .iter()
            .any(|x| x.contains("127.0.0.1") || x.contains("0.0.0.0") || x == "localhost"));
    }

    #[test]
    fn adr0081_i5_a_socket_path_that_does_not_end_in_sock_is_refused() {
        for s in ["/t/llama", "127.0.0.1", "/t/llama.sock/", ""] {
            assert!(
                server_args(Path::new("/m/a.gguf"), Path::new(s), Path::new("/t/l.log")).is_err(),
                "{s}"
            );
        }
    }

    #[test]
    fn adr0189_i3_a_socket_path_aleph_made_wrong_asks_for_a_report() {
        let e = server_args(
            Path::new("/m/a.gguf"),
            Path::new("/t/llama"),
            Path::new("/t/l.log"),
        )
        .unwrap_err();
        assert!(e.ends_with(crate::messages::INTERNAL_REPORT), "{e}");
    }

    // ADR 0081
    #[test]
    fn llama_server_runs_the_model_at_4096_without_thinking() {
        let a = server_args(
            Path::new("/m/a.gguf"),
            Path::new("/t/l.sock"),
            Path::new("/t/l.log"),
        )
        .unwrap();
        let after = |k: &str| a.iter().position(|x| x == k).map(|i| a[i + 1].as_str());
        assert_eq!(after("--model"), Some("/m/a.gguf"));
        assert_eq!(after("--ctx-size"), Some("4096"));
        assert_eq!(after("--reasoning"), Some("off"));
        assert_eq!(after("--parallel"), Some("1"));
        assert!(a.contains(&"--no-webui".to_string()));
    }

    // ADR 0081
    #[test]
    fn the_request_binds_the_answer_at_temperature_0_without_thinking() {
        let ms = vec![
            Message {
                role: Role::System,
                content: "指示".into(),
            },
            Message {
                role: Role::User,
                content: "頼み".into(),
            },
        ];
        let b = chat_body(&ms);
        assert_eq!(
            b["messages"],
            serde_json::json!([
                { "role": "system", "content": "指示" },
                { "role": "user", "content": "頼み" },
            ])
        );
        assert_eq!(b["temperature"], 0);
        assert_eq!(b["max_tokens"], 1024);
        assert_eq!(b["chat_template_kwargs"]["enable_thinking"], false);
        let schema: serde_json::Value = serde_json::from_str(ANSWER_SCHEMA).unwrap();
        assert_eq!(b["json_schema"], schema);
        assert_eq!(
            schema["required"],
            serde_json::json!(["explanation", "edits"])
        );
    }

    #[test]
    fn the_messages_from_the_webview_have_only_the_three_roles() {
        let ok: Result<Vec<Message>, _> =
            serde_json::from_str(r#"[{"role":"assistant","content":"a"}]"#);
        assert!(ok.is_ok());
        let bad: Result<Vec<Message>, _> =
            serde_json::from_str(r#"[{"role":"tool","content":"a"}]"#);
        assert!(bad.is_err());
    }

    #[test]
    fn the_answer_is_the_content_of_the_first_choice() {
        let body = r#"{"choices":[{"message":{"role":"assistant","content":"{\"explanation\":\"x\",\"edits\":[]}"},"finish_reason":"stop"}]}"#;
        assert_eq!(
            answer_of(body).unwrap(),
            r#"{"explanation":"x","edits":[]}"#
        );
        assert!(answer_of(r#"{"error":{"message":"bad"}}"#)
            .unwrap_err()
            .contains("bad"));
        assert!(answer_of("not json").is_err());
        let cut = r#"{"choices":[{"message":{"content":"{\"expl"},"finish_reason":"length"}]}"#;
        assert!(answer_of(cut).unwrap_err().contains("length"));
    }

    #[test]
    fn a_request_is_http_1_1_that_closes_the_connection() {
        let r = String::from_utf8(request_bytes(
            "POST",
            "/v1/chat/completions",
            Some("{\"a\":\"あ\"}"),
        ))
        .unwrap();
        assert!(r.starts_with("POST /v1/chat/completions HTTP/1.1\r\n"));
        assert!(r.contains("\r\nHost: localhost\r\n"));
        assert!(r.contains("\r\nConnection: close\r\n"));
        assert!(r.contains("\r\nContent-Type: application/json\r\n"));
        // the length in bytes, not in characters
        assert!(r.contains("\r\nContent-Length: 11\r\n"));
        assert!(r.ends_with("\r\n\r\n{\"a\":\"あ\"}"));
        let g = String::from_utf8(request_bytes("GET", "/health", None)).unwrap();
        assert!(g.starts_with("GET /health HTTP/1.1\r\n"));
        assert!(!g.contains("Content-Length"));
        assert!(g.ends_with("\r\n\r\n"));
    }

    #[test]
    fn a_response_is_read_by_its_length_its_chunks_or_to_its_end() {
        let plain = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\ncontent-length: 7\r\n\r\n{\"a\":1}";
        assert_eq!(parse_response(plain).unwrap(), (200, "{\"a\":1}".into()));
        let chunked = b"HTTP/1.1 503 Service Unavailable\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n";
        assert_eq!(parse_response(chunked).unwrap(), (503, "{\"a\":1}".into()));
        let to_end = b"HTTP/1.1 404 Not Found\r\n\r\nnone";
        assert_eq!(parse_response(to_end).unwrap(), (404, "none".into()));
        assert!(parse_response(b"garbage").is_err());
        assert!(parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nshort").is_err());
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn a_call_over_the_unix_socket_sends_the_request_and_reads_the_answer() {
        use std::io::{Read, Write};
        let d = testdir::fresh("llama-call");
        let sock = d.join("s.sock");
        let listener = crate::platform::testkit::UnixListener::bind(&sock).unwrap();
        let server = std::thread::spawn(move || {
            let (mut c, _) = listener.accept().unwrap();
            let mut got = Vec::new();
            let mut buf = [0u8; 4096];
            // read the head and the 2-byte body
            while !String::from_utf8_lossy(&got).contains("\r\n\r\n{}") {
                let n = c.read(&mut buf).unwrap();
                got.extend_from_slice(&buf[..n]);
            }
            c.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
                .unwrap();
            String::from_utf8(got).unwrap()
        });
        let r = call(
            &sock,
            "POST",
            "/tokenize",
            Some("{}"),
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(r, (200, "ok".into()));
        assert!(server
            .join()
            .unwrap()
            .starts_with("POST /tokenize HTTP/1.1\r\n"));
        assert!(call(
            &d.join("none.sock"),
            "GET",
            "/health",
            None,
            Duration::from_secs(1)
        )
        .is_err());
    }

    #[cfg(windows)]
    #[test]
    fn adr0336_i2_llama_server_is_refused_before_a_file_is_written() {
        let d = testdir::fresh("llama-refused");
        let e = Local::default()
            .with_server(&d.join("llama-server"), &d.join("a.gguf"), &d, |_| Ok(()))
            .unwrap_err();
        assert!(e.contains("まだアシスタントを使えません"), "{e}");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 0);
    }

    #[test]
    fn adr0176_i2_llama_server_never_stops_while_a_request_runs() {
        let t = Instant::now();
        assert!(!idle(t, t + IDLE * 10, 1));
    }

    /// A stand-in for llama-server: a child that runs until it is killed,
    /// put in the state as the server of `model` (docs/adr/0176).
    #[cfg(unix)]
    fn stand_in(local: &Local, name: &str, model: &Path) -> (u32, PathBuf) {
        let dir = testdir::fresh(name);
        let child = std::process::Command::new("sleep")
            .arg("600")
            .spawn()
            .unwrap();
        let pid = child.id();
        local.state().running = Some(Running {
            child,
            dir: dir.clone(),
            socket: dir.join("llama.sock"),
            model: model.to_path_buf(),
            context: CONTEXT,
            manual_digest: None,
        });
        (pid, dir)
    }

    #[cfg(unix)]
    fn alive(pid: u32) -> bool {
        std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap()
            .success()
    }

    #[test]
    fn adr0176_i3_the_idle_time_is_sixty_seconds() {
        let t = Instant::now();
        assert_eq!(IDLE, Duration::from_secs(60));
        assert!(!idle(t, t + Duration::from_secs(59), 0));
        assert!(idle(t, t + Duration::from_secs(60), 0));
        assert!(idle(t, t + Duration::from_secs(70), 0));
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0176_i3_the_server_stops_at_the_first_check_after_sixty_seconds() {
        let local = Local::default();
        let model = Path::new("/m/a.gguf");
        let (pid, dir) = stand_in(&local, "llama-idle-stop", model);
        let last = Instant::now();
        local.state().last = Some(last);
        local.reap(last + Duration::from_secs(59));
        assert!(local.state().running.is_some());
        assert!(alive(pid));
        local.reap(last + Duration::from_secs(60));
        assert!(local.state().running.is_none());
        // the child has ended and its socket folder is gone
        assert!(!alive(pid));
        assert!(!dir.exists());
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0176_i2_a_request_in_progress_keeps_the_server() {
        let local = Local::default();
        let model = Path::new("/m/a.gguf");
        let (pid, _) = stand_in(&local, "llama-idle-busy", model);
        local.state().last = Some(Instant::now());
        let socket = local
            .with_server(Path::new("/none"), model, Path::new("/none"), |socket| {
                // the start, the material and the answer take longer than the idle time
                local.reap(Instant::now() + IDLE * 10);
                assert!(alive(pid));
                Ok(socket.to_path_buf())
            })
            .unwrap();
        assert!(socket.ends_with("llama.sock"));
        // the idle time counts from the end of the request
        local.reap(Instant::now() + Duration::from_secs(59));
        assert!(alive(pid));
        local.stop();
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0176_i2_a_waiting_request_keeps_the_server() {
        let local = Local::default();
        let model = Path::new("/m/a.gguf");
        let (pid, _) = stand_in(&local, "llama-idle-waiting", model);
        local.state().last = Some(Instant::now());
        {
            let _waiting = local.begin();
            local.reap(Instant::now() + IDLE * 10);
            assert!(alive(pid));
        }
        // the wait ended now: the idle time starts again
        local.reap(Instant::now() + Duration::from_secs(59));
        assert!(alive(pid));
        local.reap(Instant::now() + IDLE);
        assert!(!alive(pid));
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0176_i4_a_request_after_the_stop_never_reaches_the_stopped_server() {
        let local = Local::default();
        let model = Path::new("/m/a.gguf");
        let (pid, _) = stand_in(&local, "llama-idle-after", model);
        local.state().last = Some(Instant::now());
        local.reap(Instant::now() + IDLE);
        assert!(!alive(pid));
        // the next request starts a server; here none is bundled, so it fails
        let e = local
            .with_server(
                Path::new("/none/llama-server"),
                model,
                Path::new("/none"),
                |_| -> Result<(), String> { panic!("the stopped server is not used") },
            )
            .unwrap_err();
        assert!(e.contains("llama-server"), "{e}");
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0176_i4_a_send_at_the_stop_uses_a_live_server_once() {
        let local = std::sync::Arc::new(Local::default());
        let model = Path::new("/m/a.gguf");
        let (pid, _) = stand_in(&local, "llama-idle-race", model);
        local.state().last = Some(Instant::now() - IDLE);
        let reaper = {
            let local = local.clone();
            std::thread::spawn(move || {
                for _ in 0..200 {
                    local.reap(Instant::now());
                    std::thread::sleep(Duration::from_millis(1));
                }
            })
        };
        let calls = std::cell::Cell::new(0);
        let used = local.with_server(
            Path::new("/none/llama-server"),
            model,
            Path::new("/none"),
            |_| {
                calls.set(calls.get() + 1);
                // the server handed to the request stays alive while it runs
                assert!(alive(pid));
                std::thread::sleep(Duration::from_millis(50));
                assert!(alive(pid));
                Ok(())
            },
        );
        reaper.join().unwrap();
        // either the live server answered once, or it was stopped first and
        // the request failed to start another: never a stopped server
        match used {
            Ok(()) => assert_eq!(calls.get(), 1),
            Err(e) => {
                assert_eq!(calls.get(), 0);
                assert!(e.contains("llama-server"), "{e}");
            }
        }
        local.stop();
    }

    #[test]
    fn the_socket_path_fits_the_limit_of_a_unix_socket() {
        let s = socket_dir(&std::env::temp_dir(), u32::MAX).join("llama.sock");
        // sun_path is 104 bytes on macOS, with its terminating NUL
        assert!(s.as_os_str().len() < 104, "{}", s.display());
    }
}

/// A run against the real llama-server and model, by hand:
/// ALEPH_SMOKE_RESOURCES=src-tauri/resources ALEPH_SMOKE_MESSAGES=<messages.json>
/// cargo test --lib llama::smoke -- --ignored --nocapture
#[cfg(test)]
mod smoke {
    use super::*;

    #[test]
    #[ignore]
    fn a_real_answer_from_the_bundled_server_and_model() {
        let res = PathBuf::from(std::env::var("ALEPH_SMOKE_RESOURCES").unwrap());
        let messages: Vec<Message> = serde_json::from_str(
            &std::fs::read_to_string(std::env::var("ALEPH_SMOKE_MESSAGES").unwrap()).unwrap(),
        )
        .unwrap();
        let bin = res.join("llama.cpp/llama-server");
        let model = res.join("models/Qwen3.5-4B-Q4_K_M.gguf");
        let local = Local::default();
        let t0 = Instant::now();
        let (fixed, answer) = local
            .with_server(&bin, &model, &std::env::temp_dir(), |s| {
                let fixed = template_count(s, &messages)?;
                eprintln!("started and counted in {} ms", t0.elapsed().as_millis());
                let t1 = Instant::now();
                let a = ask(s, &messages)?;
                eprintln!("answered in {} ms", t1.elapsed().as_millis());
                Ok((fixed, a))
            })
            .unwrap();
        eprintln!("template tokens: {fixed}\nanswer: {answer}");
        let dir = socket_dir(&std::env::temp_dir(), std::process::id());
        assert!(dir.join("llama.sock").exists());
        local.stop();
        assert!(!dir.exists());
    }
}

#[cfg(test)]
mod manuscript_context_tests {
    #[cfg(unix)]
    use super::fake_server::{fake, gate, tokens_of};
    use super::*;

    /// The messages of a request whose template counts `n` tokens in the stand-in.
    #[cfg(unix)]
    fn sized(n: usize) -> Vec<Message> {
        vec![
            Message {
                role: Role::System,
                content: "指示".into(),
            },
            Message {
                role: Role::User,
                content: "あ".repeat(n - 2),
            },
        ]
    }

    #[cfg(unix)]
    fn ask(
        local: &Local,
        f: &fake_server::Fake,
        cap: u32,
        messages: &[Message],
        sections: &[String],
    ) -> Result<String, String> {
        local
            .ask_local(
                &f.bin,
                &f.model,
                &f.tmp,
                cap,
                SizedRequest {
                    messages,
                    sections,
                    manuscript: false,
                },
                LocalMaterial {
                    fixed: "",
                    supplemental: &[],
                },
                None,
            )
            .map(|answer| answer.answer)
    }

    /// I1 and I2 for every answer the stand-in gave: the server that answered
    /// ran at the length the messages were fitted to, and the messages and the
    /// answer's limit fit in it.
    #[cfg(unix)]
    fn assert_fitted(f: &fake_server::Fake) {
        let starts = f.starts();
        for (context, max_tokens, tokens, _) in f.chats() {
            assert!(starts.contains(&context), "{context} {starts:?}");
            assert_eq!(max_tokens, (context / 4).min(4096));
            assert!(tokens + max_tokens as usize <= context as usize);
        }
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0117_i1_i2_the_answering_server_runs_at_the_length_the_messages_fit() {
        let f = fake(262_144, None);
        let local = Local::default();
        let material = ["x".to_string()];
        // just before the limit: the material fits beside the request
        ask(&local, &f, 262_144, &sized(6_144 - 11), &material).unwrap();
        // exactly at the limit: sent without the material
        ask(&local, &f, 262_144, &sized(6_144), &material).unwrap();
        // one over: the next length
        ask(&local, &f, 262_144, &sized(6_145), &material).unwrap();
        let chats = f.chats();
        assert_eq!(
            chats.iter().map(|c| (c.0, c.1, c.2)).collect::<Vec<_>>(),
            [
                (8_192, 2_048, 6_144),
                (8_192, 2_048, 6_144),
                (16_384, 4_096, 6_156)
            ]
        );
        assert!(chats[0].3[0].content.ends_with("# 資料\n\nx\n\n"));
        assert_eq!(chats[1].3, sized(6_144));
        assert_eq!(f.starts(), [8_192, 16_384]);
        assert_fitted(&f);
        local.stop();
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0117_i2_i3_an_input_over_the_set_limit_is_not_sent_and_says_why() {
        let f = fake(262_144, None);
        let local = Local::default();
        let e = ask(&local, &f, 8_192, &sized(6_145), &[]).unwrap_err();
        // the reason the manuscript splits on (app/assistant/manuscript.ts)
        assert!(e.contains("コンテキスト上限を超えました"), "{e}");
        assert!(e.contains("6145") && e.contains("8192"), "{e}");
        assert!(f.chats().is_empty());
        local.stop();
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0117_i1_the_model_limit_caps_the_setting_and_the_settings_show_why() {
        let f = fake(16_384, None);
        let local = Local::default();
        let e = ask(&local, &f, 262_144, &sized(12_289), &[]).unwrap_err();
        assert!(e.contains("16384"), "{e}");
        let shown = local.context_status();
        assert_eq!(shown.limit, Some(16_384));
        assert!(
            shown.reason.as_deref().unwrap().contains("モデル"),
            "{shown:?}"
        );
        ask(&local, &f, 262_144, &sized(12_288), &[]).unwrap();
        assert_eq!(local.context_status().active, Some(16_384));
        assert_fitted(&f);
        local.stop();
    }

    // windows-pending: ADR 0336 the assistant is refused
    #[cfg(unix)]
    #[test]
    fn adr0117_i1_a_new_length_restarts_the_server_after_the_request_in_progress() {
        let (open, wait) = gate();
        let f = std::sync::Arc::new(fake(262_144, Some(wait)));
        let local = std::sync::Arc::new(Local::default());
        let first = {
            let (f, local) = (f.clone(), local.clone());
            std::thread::spawn(move || ask(&local, &f, 262_144, &sized(6_000), &[]))
        };
        let deadline = Instant::now() + Duration::from_secs(30);
        while f.starts().is_empty() {
            assert!(Instant::now() < deadline, "the stand-in never started");
            std::thread::sleep(Duration::from_millis(5));
        }
        // the next request needs 32,768 while the first one waits for its answer
        let second = {
            let (f, local) = (f.clone(), local.clone());
            std::thread::spawn(move || ask(&local, &f, 262_144, &sized(20_000), &[]))
        };
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(f.starts(), [8_192]);
        open.send(()).unwrap();
        first.join().unwrap().unwrap();
        open.send(()).unwrap();
        second.join().unwrap().unwrap();
        // the setting changes to 8,192 while the server runs at 32,768
        open.send(()).unwrap();
        ask(&local, &f, 8_192, &sized(100), &[]).unwrap();
        let order: Vec<String> = f
            .events()
            .into_iter()
            .map(|e| match e {
                fake_server::Event::Start(n) => format!("start {n}"),
                fake_server::Event::Chat { context, .. } => format!("answer {context}"),
            })
            .collect();
        assert_eq!(
            order,
            [
                "start 8192",
                "answer 8192",
                "start 32768",
                "answer 32768",
                "start 8192",
                "answer 8192"
            ]
        );
        assert_fitted(&f);
        assert_eq!(tokens_of(&sized(100)), 100);
        local.stop();
    }

    #[test]
    fn adr0117_i2_context_includes_the_answer_and_respects_the_cap() {
        assert_eq!(select_context(127_258, 262_144), Some(262_144));
        assert_eq!(select_context(127_258, 131_072), None);
        assert_eq!(select_context(6_144, 8_192), Some(8_192));
        assert_eq!(select_context(6_145, 8_192), None);
    }

    #[test]
    fn adr0117_i4_external_material_fits_utf8_without_splitting_sections() {
        let main = vec![Message {
            role: Role::System,
            content: "指示".into(),
        }];
        let fitted = external_messages(
            &main,
            &[
                "コマンド".into(),
                "あ".repeat(22_000),
                "# 小見出し\n本文".into(),
            ],
        );
        assert_eq!(
            fitted[0].content,
            "指示\n\n# 資料\n\nコマンド\n\n# 小見出し\n本文\n\n"
        );
        let fitted = external_messages(&main, &["あ".repeat(21_844) + "ab"]);
        assert_eq!(
            fitted[0]
                .content
                .strip_prefix("指示\n\n# 資料\n\n")
                .unwrap()
                .len(),
            65_536
        );
    }
}
