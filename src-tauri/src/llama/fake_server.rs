//! A stand-in for llama-server in tests (docs/adr/0117, テスト設計): a script
//! that records its arguments and sleeps, and a thread that serves its UNIX
//! socket. The chat template is the contents of the messages joined, and one
//! character is one token, so a test controls the counts by the lengths.
use super::*;
use std::io::{Read, Write};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex};

/// What the stand-in saw, in order.
#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    /// A start with `--ctx-size`.
    Start(u32),
    /// A chat completion: the context of the server that answered, the
    /// `max_tokens` of the request, the tokens of its messages and the messages.
    Chat {
        context: u32,
        max_tokens: u32,
        tokens: usize,
        messages: Vec<Message>,
    },
}

pub struct Fake {
    pub bin: PathBuf,
    pub model: PathBuf,
    pub tmp: PathBuf,
    pub events: Arc<Mutex<Vec<Event>>>,
    stop: Arc<std::sync::atomic::AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Drop for Fake {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
        let _ = std::fs::remove_dir_all(&self.tmp);
    }
}

impl Fake {
    pub fn events(&self) -> Vec<Event> {
        self.events.lock().unwrap().clone()
    }

    pub fn starts(&self) -> Vec<u32> {
        self.events()
            .into_iter()
            .filter_map(|e| match e {
                Event::Start(n) => Some(n),
                Event::Chat { .. } => None,
            })
            .collect()
    }

    pub fn chats(&self) -> Vec<(u32, u32, usize, Vec<Message>)> {
        self.events()
            .into_iter()
            .filter_map(|e| match e {
                Event::Chat {
                    context,
                    max_tokens,
                    tokens,
                    messages,
                } => Some((context, max_tokens, tokens, messages)),
                Event::Start(_) => None,
            })
            .collect()
    }
}

/// The tokens of the messages as the stand-in counts them.
pub fn tokens_of(messages: &[Message]) -> usize {
    messages.iter().map(|m| m.content.chars().count()).sum()
}

fn arg_after(line: &str, name: &str) -> Option<String> {
    let mut words = line.split(' ');
    words.find(|w| *w == name)?;
    words.next().map(String::from)
}

fn read_request(c: &mut std::os::unix::net::UnixStream) -> Option<(String, String)> {
    let mut got = Vec::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = c.read(&mut buf).ok()?;
        if n == 0 {
            return None;
        }
        got.extend_from_slice(&buf[..n]);
        let text = String::from_utf8_lossy(&got);
        let Some(end) = text.find("\r\n\r\n") else {
            continue;
        };
        let head = &text[..end];
        let length: usize = head
            .lines()
            .filter_map(|l| l.split_once(':'))
            .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
            .and_then(|(_, v)| v.trim().parse().ok())
            .unwrap_or(0);
        if got.len() >= end + 4 + length {
            let line = head.lines().next().unwrap_or("").to_string();
            let body = String::from_utf8_lossy(&got[end + 4..end + 4 + length]).into_owned();
            return Some((line, body));
        }
    }
}

fn respond(c: &mut std::os::unix::net::UnixStream, body: &str) {
    let _ = c.write_all(
        format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .as_bytes(),
    );
}

const ANSWER: &str = r#"{"explanation":"x","edits":[]}"#;

/// Starts the stand-in. `trained` is the model's `n_ctx_train`. Each chat
/// completion waits for one message on `gate` when it is given.
pub fn fake(trained: u32, gate: Option<Receiver<()>>) -> Fake {
    use std::os::unix::fs::PermissionsExt;
    let tmp = crate::fsops::testdir::fresh("f");
    let record = tmp.join("args");
    let bin = tmp.join("llama-server");
    let model = tmp.join("model.gguf");
    std::fs::write(&model, "").unwrap();
    std::fs::write(
        &bin,
        format!(
            "#!/bin/sh\necho \"$@\" >> '{}'\nexec sleep 600\n",
            record.display()
        ),
    )
    .unwrap();
    std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let thread = {
        let events = events.clone();
        let stop = stop.clone();
        std::thread::spawn(move || serve(&record, trained, gate, &events, &stop))
    };
    Fake {
        bin,
        model,
        tmp,
        events,
        stop,
        thread: Some(thread),
    }
}

fn serve(
    record: &Path,
    trained: u32,
    gate: Option<Receiver<()>>,
    events: &Mutex<Vec<Event>>,
    stop: &std::sync::atomic::AtomicBool,
) {
    let mut started = 0;
    let mut listener: Option<(std::os::unix::net::UnixListener, u32)> = None;
    while !stop.load(std::sync::atomic::Ordering::SeqCst) {
        let lines: Vec<String> = std::fs::read_to_string(record)
            .unwrap_or_default()
            .lines()
            .map(String::from)
            .collect();
        if lines.len() > started {
            let line = &lines[lines.len() - 1];
            started = lines.len();
            let socket = PathBuf::from(arg_after(line, "--host").unwrap());
            let context: u32 = arg_after(line, "--ctx-size").unwrap().parse().unwrap();
            let _ = std::fs::remove_file(&socket);
            let l = std::os::unix::net::UnixListener::bind(&socket).unwrap();
            l.set_nonblocking(true).unwrap();
            events.lock().unwrap().push(Event::Start(context));
            listener = Some((l, context));
        }
        let Some((l, context)) = listener.as_ref() else {
            std::thread::sleep(Duration::from_millis(5));
            continue;
        };
        let mut c = match l.accept() {
            Ok((c, _)) => c,
            Err(_) => {
                std::thread::sleep(Duration::from_millis(5));
                continue;
            }
        };
        let _ = c.set_nonblocking(false);
        let Some((line, body)) = read_request(&mut c) else {
            continue;
        };
        let value: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        if line.starts_with("GET /health") {
            respond(&mut c, "{}");
        } else if line.starts_with("GET /v1/models") {
            respond(
                &mut c,
                &serde_json::json!({ "data": [{ "meta": { "n_ctx_train": trained } }] })
                    .to_string(),
            );
        } else if line.starts_with("POST /apply-template") {
            let messages: Vec<Message> = serde_json::from_value(value["messages"].clone()).unwrap();
            let prompt: String = messages.iter().map(|m| m.content.as_str()).collect();
            respond(&mut c, &serde_json::json!({ "prompt": prompt }).to_string());
        } else if line.starts_with("POST /tokenize") {
            let n = value["content"].as_str().unwrap_or("").chars().count();
            respond(
                &mut c,
                &serde_json::json!({ "tokens": vec![1; n] }).to_string(),
            );
        } else if line.starts_with("POST /v1/chat/completions") {
            if let Some(gate) = gate.as_ref() {
                let _ = gate.recv();
            }
            let messages: Vec<Message> = serde_json::from_value(value["messages"].clone()).unwrap();
            events.lock().unwrap().push(Event::Chat {
                context: *context,
                max_tokens: value["max_tokens"].as_u64().unwrap() as u32,
                tokens: tokens_of(&messages),
                messages,
            });
            respond(
                &mut c,
                &serde_json::json!({
                    "choices": [{ "message": { "content": ANSWER }, "finish_reason": "stop" }]
                })
                .to_string(),
            );
        } else {
            let _ = c.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
        }
    }
}

/// A gate the chat completions wait on.
pub fn gate() -> (Sender<()>, Receiver<()>) {
    std::sync::mpsc::channel()
}
