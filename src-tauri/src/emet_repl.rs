//! Emet REPL session management and IPC bridge (docs/adr/0068).
//! Maintains accepted declarations per `(window_label, session)` in Rust and
//! evaluates each request deterministically via `golem repl emet` without a shell.

use crate::process;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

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
}

#[derive(Debug, Clone, Default)]
pub struct ReplSession {
    pub declarations: Vec<String>,
    pub last_sequence: Option<u64>,
}

#[derive(Default)]
pub struct Sessions(pub Mutex<HashMap<String, ReplSession>>);

pub trait ReplRunner {
    fn check_versions(&self) -> Result<(String, String), String>;
    fn run_repl(&self, stdin_text: &str) -> Result<process::Out, String>;
}

pub struct GolemRunner<'a> {
    pub golem_path: &'a Path,
    pub cwd: &'a Path,
}

impl<'a> ReplRunner for GolemRunner<'a> {
    fn check_versions(&self) -> Result<(String, String), String> {
        let ver_out = process::run(self.golem_path, self.cwd, &["--version".to_string()])?;
        if ver_out.code != 0 {
            let detail = ver_out.stderr.trim();
            return Err(if detail.is_empty() {
                format!(
                    "golem --version が終了コード {} で失敗しました",
                    ver_out.code
                )
            } else {
                format!("golem --version が失敗しました: {detail}")
            });
        }
        let golem_version = ver_out.stdout.trim().to_string();
        let repl_out = process::run_input(
            self.golem_path,
            self.cwd,
            &["repl".to_string(), "emet".to_string()],
            "",
        )?;
        if repl_out.code != 0 || !repl_out.stderr.trim().is_empty() {
            let detail = repl_out.stderr.trim();
            return Err(if detail.is_empty() {
                format!(
                    "GolemPrelude を読み込めませんでした（終了コード {}）",
                    repl_out.code
                )
            } else {
                format!("GolemPrelude を読み込めませんでした: {detail}")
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
            self.cwd,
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
        (*code == "E01100" || *code == "E01101")
            && start == end
            && (*start == len_full || *start == len_trimmed)
    });
    if at_end {
        return true;
    }
    parsed.iter().all(|(code, _, _)| *code == "E02111") && !has_equation_line(input)
}

pub fn start_or_reset(
    sessions: &Sessions,
    window_label: &str,
    session: &str,
    runner: Result<&dyn ReplRunner, String>,
) -> StartStatus {
    let key = session_key(window_label, session);
    if let Ok(mut map) = sessions.0.lock() {
        map.insert(key, ReplSession::default());
    }
    let runner = match runner {
        Ok(r) => r,
        Err(err) => {
            return StartStatus {
                ok: false,
                golem_version: String::new(),
                prelude_version: String::new(),
                error: Some(err),
            };
        }
    };
    match runner.check_versions() {
        Ok((golem_version, prelude_version)) => StartStatus {
            ok: true,
            golem_version,
            prelude_version,
            error: None,
        },
        Err(err) => StartStatus {
            ok: false,
            golem_version: String::new(),
            prelude_version: String::new(),
            error: Some(err),
        },
    }
}

pub fn eval_request(
    sessions: &Sessions,
    window_label: &str,
    request: &EvalRequest,
    runner: Result<&dyn ReplRunner, String>,
) -> ReplResponse {
    // I1: blank or whitespace-only input does not change history or evaluator state
    if request.input.trim().is_empty() {
        return ReplResponse::Value(String::new());
    }
    let runner = match runner {
        Ok(r) => r,
        Err(err) => return ReplResponse::Unavailable(err),
    };
    let key = session_key(window_label, &request.session);
    let mut map = match sessions.0.lock() {
        Ok(m) => m,
        Err(e) => {
            return ReplResponse::Unavailable(format!("セッションのロックに失敗しました: {e}"))
        }
    };
    let entry = map.entry(key).or_default();
    let stdin_text = if entry.declarations.is_empty() {
        request.input.clone()
    } else {
        format!("{}\n\n{}", entry.declarations.join("\n\n"), request.input)
    };
    let out = match runner.run_repl(&stdin_text) {
        Ok(o) => o,
        Err(err) => return ReplResponse::Unavailable(err),
    };
    if out.code == 0 && out.stderr.trim().is_empty() {
        entry.last_sequence = Some(request.sequence);
        let trimmed_out = out.stdout.trim_end_matches(&['\r', '\n'][..]);
        if trimmed_out.is_empty() {
            entry.declarations.push(request.input.clone());
            ReplResponse::Value("定義しました".to_string())
        } else {
            ReplResponse::Value(trimmed_out.to_string())
        }
    } else if is_continue(&request.input, &out.stderr) {
        ReplResponse::Continue
    } else {
        let diag = out.stderr.trim_end();
        let msg = if diag.is_empty() {
            format!("評価に失敗しました（終了コード {}）", out.code)
        } else {
            diag.to_string()
        };
        ReplResponse::Diagnostic(msg)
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
        let status = start_or_reset(&sessions, "main", "default", Ok(&ok_runner));
        assert!(status.ok);
        assert_eq!(status.golem_version, "golem 0.1.0-rc4");
        assert_eq!(status.prelude_version, "GolemPrelude 0.1.0-rc4");
        assert!(status.error.is_none());

        let missing_prelude = FakeRunner::new(
            Err("GolemPrelude が読み込めません: E02100".into()),
            |_| unreachable!(),
        );
        let failed = start_or_reset(&sessions, "main", "default", Ok(&missing_prelude));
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

        let started = start_or_reset(&sessions, "main", "default", Ok(&runner));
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
        let other = start_or_reset(&sessions, "other", "default", Ok(&runner));
        assert!(other.ok);
        close_window_sessions(&sessions, "main");
        let map = sessions.0.lock().unwrap();
        assert!(!map.contains_key(&session_key("main", "default")));
        assert!(map.contains_key(&session_key("other", "default")));
    }

    #[test]
    fn real_golem_repl_emet_integration_when_installed() {
        let golem = Path::new("/Users/tett23/.local/bin/golem");
        if !golem.exists() {
            return;
        }
        let runner = GolemRunner {
            golem_path: golem,
            cwd: Path::new("/tmp"),
        };
        let sessions = Sessions::default();
        let started = start_or_reset(&sessions, "main", "default", Ok(&runner));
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
}
