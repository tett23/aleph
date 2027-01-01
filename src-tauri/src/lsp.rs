//! The bridge to `golem lsp` (docs/adr/0009): a server process per project,
//! messages framed over standard input and output as
//! `Content-Length: N\r\n\r\n` followed by N bytes of JSON.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, Weak};

use crate::messages;

/// A lock of the servers' table or a slot found poisoned: a panic of Aleph's own.
fn poisoned(e: impl std::fmt::Display) -> String {
    messages::internal_with_cause("error[A03001]: Golem LSP の管理の表をロックできません", e)
}

/// A child that cannot be waited on or killed.
fn unstoppable(e: impl std::fmt::Display) -> String {
    messages::internal_with_cause("error[A03002]: Golem LSP を止められません", e)
}

type Slot = Arc<Mutex<Option<Server>>>;

struct Server {
    id: String,
    /// The working directory of the child, resolved.
    cwd: PathBuf,
    child: Child,
    stdin: Arc<Mutex<ChildStdin>>,
}

#[derive(Default)]
struct Registry {
    by_id: HashMap<String, Slot>,
    editing: HashMap<PathBuf, Weak<Mutex<Option<Server>>>>,
    closing: bool,
}

/// The project lock orders editing child replacements. The registry only locates
/// slots and never waits on a child or its pipes.
#[derive(Clone, Default)]
pub struct Servers(Arc<Mutex<Registry>>);

impl Servers {
    /// Starts a child. File operations have private slots; editors share a slot
    /// keyed by the canonical project path.
    pub fn start(
        &self,
        id: &str,
        program: &Path,
        args: &[&str],
        cwd: &Path,
        temporary: bool,
        events: (
            impl Fn(String) + Send + 'static,
            impl FnOnce() + Send + 'static,
        ),
    ) -> Result<(), String> {
        let cwd = cwd.canonicalize().map_err(|e| {
            messages::with_cause(
                &format!(
                    "error[A03003]: {} を開けないため、Golem LSP を起動できません。プロジェクトのフォルダがあるかを確かめてください",
                    cwd.display()
                ),
                e,
            )
        })?;
        let slot = if temporary {
            Slot::default()
        } else {
            let mut registry = self.0.lock().map_err(poisoned)?;
            registry.editing.retain(|_, weak| weak.strong_count() > 0);
            let weak = registry.editing.entry(cwd.clone()).or_default();
            weak.upgrade().unwrap_or_else(|| {
                let slot = Slot::default();
                *weak = Arc::downgrade(&slot);
                slot
            })
        };
        let mut current = slot.lock().map_err(poisoned)?;
        {
            let mut registry = self.0.lock().map_err(poisoned)?;
            if registry.closing || registry.by_id.contains_key(id) {
                return Err(messages::internal(
                    "error[A03004]: Golem LSP の起動を、終了の処理中か同じ ID の接続があるため受け付けられません",
                ));
            }
            registry.by_id.insert(id.to_owned(), slot.clone());
        }
        let start = (|| {
            self.terminate(&mut current)?;
            let mut child = Command::new(program)
                .args(args)
                .current_dir(&cwd)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| {
                    messages::with_cause(
                        &format!(
                            "error[A03005]: {} を Golem LSP として起動できませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem の行の「再読み込み」を押してください",
                            program.display()
                        ),
                        e,
                    )
                })?;
            let (Some(stdin), Some(mut stdout)) = (child.stdin.take(), child.stdout.take()) else {
                let _ = child.kill();
                let _ = child.wait();
                return Err(messages::internal(
                    "error[A03006]: Golem LSP の入出力を開けません",
                ));
            };
            *current = Some(Server {
                id: id.to_owned(),
                cwd,
                child,
                stdin: Arc::new(Mutex::new(stdin)),
            });
            let servers = self.clone();
            let id = id.to_owned();
            let (on_message, on_exit) = events;
            std::thread::spawn(move || {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 8192];
                while let Ok(n) = stdout.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    take_messages(&mut buf).into_iter().for_each(&on_message);
                }
                let _ = servers.stop(&id);
                on_exit();
            });
            Ok(())
        })();
        if start.is_err() {
            self.forget(id);
        }
        start
    }

    fn forget(&self, id: &str) {
        if let Ok(mut registry) = self.0.lock() {
            registry.by_id.remove(id);
        }
    }

    fn terminate(&self, current: &mut Option<Server>) -> Result<(), String> {
        if let Some(server) = current {
            if server.child.try_wait().map_err(unstoppable)?.is_none() {
                // The child may exit between try_wait and kill.
                match server.child.kill() {
                    Err(error) if server.child.try_wait().map_err(unstoppable)?.is_none() => {
                        return Err(unstoppable(error));
                    }
                    _ => {}
                }
                server.child.wait().map_err(unstoppable)?;
            }
            self.forget(&server.id);
            *current = None;
        }
        Ok(())
    }

    fn get(&self, id: &str) -> Option<Slot> {
        self.0.lock().ok()?.by_id.get(id).cloned()
    }

    /// Writes only to the child that owns this ID, without locking other projects.
    pub fn send(&self, id: &str, message: &str) -> Result<(), String> {
        let stdin = self
            .get(id)
            .and_then(|slot| {
                slot.lock()
                    .ok()?
                    .as_ref()
                    .filter(|s| s.id == id)
                    .map(|s| s.stdin.clone())
            })
            .ok_or_else(|| {
                messages::internal(&format!(
                    "error[A03007]: Golem LSP の接続がありません：{id}"
                ))
            })?;
        let mut stdin = stdin.lock().map_err(poisoned)?;
        stdin
            .write_all(&frame(message))
            .and_then(|_| stdin.flush())
            .map_err(|e| {
                messages::with_cause(
                    "error[A03008]: Golem LSP に送れませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem の行の「再読み込み」を押してください",
                    e,
                )
            })
    }

    /// Stops the generation named by this ID. The slot might have a newer child.
    pub fn stop(&self, id: &str) -> Result<(), String> {
        let Some(slot) = self.get(id) else {
            return Ok(());
        };
        let mut current = slot.lock().map_err(poisoned)?;
        if current.as_ref().is_some_and(|server| server.id == id) {
            self.terminate(&mut current)?;
        }
        Ok(())
    }

    /// Stops the children whose working directory is `item` or below it, so that Windows lets it move
    /// (docs/adr/0339).
    pub fn stop_in(&self, item: &Path) -> Result<(), String> {
        let Ok(item) = item.canonicalize() else {
            return Ok(());
        };
        let slots: Vec<Slot> = self
            .0
            .lock()
            .map_err(poisoned)?
            .by_id
            .values()
            .cloned()
            .collect();
        for slot in slots {
            let mut current = slot.lock().map_err(poisoned)?;
            if current.as_ref().is_some_and(|s| s.cwd.starts_with(&item)) {
                self.terminate(&mut current)?;
            }
        }
        Ok(())
    }

    /// Stops every child and disallows further startup during app exit.
    pub fn stop_all(&self) {
        let ids: Vec<_> = self
            .0
            .lock()
            .map(|mut registry| {
                registry.closing = true;
                registry.by_id.keys().cloned().collect()
            })
            .unwrap_or_default();
        for id in ids {
            let _ = self.stop(&id);
        }
    }
}

/// Takes every complete message from the front of `buf`; the rest stays for the next read.
pub fn take_messages(buf: &mut Vec<u8>) -> Vec<String> {
    let mut out = Vec::new();
    while let Some(end) = find(buf, b"\r\n\r\n") {
        let head = String::from_utf8_lossy(&buf[..end]).to_string();
        let len = head.lines().find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim()
                .eq_ignore_ascii_case("content-length")
                .then(|| v.trim().parse::<usize>().ok())
                .flatten()
        });
        let Some(len) = len else {
            // a header without a length cannot be framed: drop it
            buf.drain(..end + 4);
            continue;
        };
        let start = end + 4;
        if buf.len() < start + len {
            break;
        }
        out.push(String::from_utf8_lossy(&buf[start..start + len]).to_string());
        buf.drain(..start + len);
    }
    out
}

/// One message with its header, to write to the server.
pub fn frame(message: &str) -> Vec<u8> {
    let mut v = format!("Content-Length: {}\r\n\r\n", message.len()).into_bytes();
    v.extend_from_slice(message.as_bytes());
    v
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::platform::testkit;

    #[test]
    fn one_message() {
        let mut b = frame(r#"{"a":1}"#);
        assert_eq!(take_messages(&mut b), vec![r#"{"a":1}"#]);
        assert!(b.is_empty());
    }

    #[test]
    fn several_messages_at_once() {
        let mut b = [frame("{}"), frame("[1]"), frame("\"x\"")].concat();
        assert_eq!(take_messages(&mut b), vec!["{}", "[1]", "\"x\""]);
    }

    #[test]
    fn a_header_and_a_body_arriving_in_pieces() {
        let whole = frame(r#"{"m":"日本語"}"#);
        let mut b = Vec::new();
        let mut got = Vec::new();
        for chunk in whole.chunks(3) {
            b.extend_from_slice(chunk);
            got.extend(take_messages(&mut b));
        }
        assert_eq!(got, vec![r#"{"m":"日本語"}"#]);
    }

    #[test]
    fn the_length_counts_bytes_not_characters() {
        let body = r#"{"m":"霧笛"}"#;
        assert_eq!(body.chars().count(), 10);
        assert_eq!(body.len(), 14);
        assert!(frame(body).starts_with(b"Content-Length: 14\r\n\r\n"));
    }

    #[test]
    fn other_headers_and_case() {
        let mut b = b"content-length: 2\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n{}".to_vec();
        assert_eq!(take_messages(&mut b), vec!["{}"]);
    }

    #[test]
    fn a_server_gets_messages_and_answers() {
        // cat answers each framed message with the same bytes
        let servers = Servers::default();
        let (tx, rx) = std::sync::mpsc::channel();
        let (etx, erx) = std::sync::mpsc::channel();
        servers
            .start(
                "t",
                &testkit::cat(),
                &[],
                Path::new("/"),
                false,
                (move |m| tx.send(m).unwrap(), move || etx.send(()).unwrap()),
            )
            .unwrap();
        servers.send("t", r#"{"id":1,"m":"霧笛"}"#).unwrap();
        servers.send("t", "{}").unwrap();
        let wait = std::time::Duration::from_secs(5);
        assert_eq!(rx.recv_timeout(wait).unwrap(), r#"{"id":1,"m":"霧笛"}"#);
        assert_eq!(rx.recv_timeout(wait).unwrap(), "{}");
        servers.stop("t").unwrap();
        erx.recv_timeout(wait).unwrap();
        assert!(servers.send("t", "{}").is_err());
    }

    #[test]
    fn adr0177_i1_i2_i3_an_editing_replacement_stops_only_the_existing_generation() {
        let servers = Servers::default();
        let (end, ended) = std::sync::mpsc::channel();
        let (reply, replies) = std::sync::mpsc::channel();
        servers
            .start(
                "old",
                &testkit::cat(),
                &[],
                Path::new("/"),
                false,
                (
                    |_| {},
                    move || {
                        let _ = end.send(());
                    },
                ),
            )
            .unwrap();
        servers
            .start(
                "new",
                &testkit::cat(),
                &[],
                Path::new("/."),
                false,
                (
                    move |m| {
                        let _ = reply.send(m);
                    },
                    || {},
                ),
            )
            .unwrap();
        let reaped = ended
            .recv_timeout(std::time::Duration::from_millis(500))
            .is_ok();
        let stale_send = servers.send("old", "{}").is_err();
        servers.stop("old").unwrap();
        servers.send("new", "{}").unwrap();
        let live = replies
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        servers.stop_all();
        assert!(reaped && stale_send);
        assert_eq!(live, "{}");
    }

    #[test]
    fn adr0177_i1_i2_concurrent_editors_leave_one_child() {
        let servers = Servers::default();
        let barrier = std::sync::Barrier::new(8);
        let (ended, exits) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            for i in 0..8 {
                let ended = ended.clone();
                let servers = &servers;
                let barrier = &barrier;
                scope.spawn(move || {
                    let id = format!("editor-{i}");
                    barrier.wait();
                    servers
                        .start(
                            &id,
                            &testkit::cat(),
                            &[],
                            Path::new("/"),
                            false,
                            (
                                |_| {},
                                move || {
                                    let _ = ended.send(());
                                },
                            ),
                        )
                        .unwrap();
                });
            }
        });
        let active = (0..8)
            .filter(|i| servers.send(&format!("editor-{i}"), "{}").is_ok())
            .count();
        servers.stop_all();
        for _ in 0..8 {
            exits
                .recv_timeout(std::time::Duration::from_secs(5))
                .unwrap();
        }
        assert_eq!(active, 1);
    }

    #[test]
    fn adr0177_i4_a_file_operation_reaps_its_own_child() {
        let servers = Servers::default();
        let (end, ended) = std::sync::mpsc::channel();
        let (editor, op) = ("editor", "operation");
        servers
            .start(
                editor,
                &testkit::cat(),
                &[],
                Path::new("/"),
                false,
                (|_| {}, || {}),
            )
            .unwrap();
        servers
            .start(
                op,
                &testkit::cat(),
                &[],
                Path::new("/"),
                true,
                (
                    |_| {},
                    move || {
                        let _ = end.send(());
                    },
                ),
            )
            .unwrap();
        servers.send(op, "{}").unwrap();
        servers.stop(op).unwrap();
        ended
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap();
        assert!(servers.send(op, "{}").is_err());
        servers.send(editor, "{}").unwrap();
        servers.stop_all();
    }

    #[test]
    fn adr0339_a2_a_folder_moves_once_the_servers_in_it_are_stopped() {
        use crate::tree_move::{apply, Plan};
        let workspace = crate::fsops::testdir::fresh("move-with-server");
        let from = workspace.join("a/book");
        let to = workspace.join("b/book");
        let beside = workspace.join("a/bookshelf");
        for dir in [&from.join("chapters"), &beside, &workspace.join("b")] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let servers = Servers::default();
        let cwds = [
            ("moved", &from),
            ("below", &from.join("chapters")),
            ("beside", &beside),
        ];
        for (id, cwd) in cwds {
            servers
                .start(id, &testkit::cat(), &[], cwd, false, (|_| {}, || {}))
                .unwrap();
        }
        servers.stop_in(&from).unwrap();
        let plan = Plan {
            from: from.clone(),
            to: to.clone(),
            rename: false,
            workspace,
            documents: Vec::new(),
            directories: Vec::new(),
            writes: Vec::new(),
        };
        let outcome = apply(&plan, std::slice::from_ref(&plan.workspace), None).unwrap();
        assert_eq!(outcome.error, None);
        assert!(outcome.moved && to.join("chapters").is_dir() && !from.exists());
        assert!(servers.send("moved", "{}").is_err());
        assert!(servers.send("below", "{}").is_err());
        servers.send("beside", "{}").unwrap();
        servers.stop_all();
    }

    #[test]
    fn adr0189_i2_a_golem_lsp_that_cannot_start_says_what_to_check() {
        let e = Servers::default()
            .start(
                "x",
                Path::new("/nonexistent/golem"),
                &[],
                Path::new("/"),
                false,
                (|_| {}, || {}),
            )
            .unwrap_err();
        assert!(
            e.starts_with(
                "error[A03005]: /nonexistent/golem を Golem LSP として起動できませんでした。"
            ),
            "{e}"
        );
        assert!(e.ends_with('）'), "{e}");
    }

    #[test]
    fn adr0189_i3_a_message_to_a_server_that_is_not_there_carries_the_url() {
        let e = Servers::default().send("none", "{}").unwrap_err();
        assert!(e.contains(crate::messages::INTERNAL_REPORT), "{e}");
    }

    #[test]
    fn a_missing_program_is_an_error() {
        let servers = Servers::default();
        let e = servers.start(
            "x",
            Path::new("/nonexistent/golem"),
            &[],
            Path::new("/"),
            false,
            (|_| {}, || {}),
        );
        assert!(e.is_err());
    }

    #[test]
    fn a_header_without_a_length_is_dropped() {
        let mut b = [b"X: 1\r\n\r\n".to_vec(), frame("{}")].concat();
        assert_eq!(take_messages(&mut b), vec!["{}"]);
    }
}
