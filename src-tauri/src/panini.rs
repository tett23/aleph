//! panini's writing checks, an experiment (docs/adr/0223): `panini lint` run
//! on a copy of the sheet in an empty folder of its own, its JSON lines turned
//! into the editor's diagnostics at UTF-16 positions.

use crate::connectors;
use crate::messages;
use crate::process::Roots;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

/// The command Aleph runs and the name its path is kept under.
pub const NAME: &str = "panini";
/// The kinds of sheet panini checks.
pub const KINDS: [&str; 3] = ["gm", "md", "txt"];
/// How long one check may take.
pub const TIMEOUT: Duration = Duration::from_secs(10);
/// The text when panini is neither where the setting says nor in the places searched.
pub const NOT_FOUND: &str = "panini が見つかりません。パスを選んでください。";

/// A diagnostic as the editor takes it: UTF-16 positions of the sheet.
#[derive(Serialize, Debug, PartialEq, Eq, Clone)]
pub struct Diag {
    pub from: usize,
    pub to: usize,
    pub severity: &'static str,
    pub message: String,
}

/// One line of `panini lint --json`; other fields (`suggestion`) are ignored.
#[derive(Deserialize)]
#[allow(dead_code)]
struct Line {
    path: String,
    line: u64,
    col: u64,
    range: [usize; 2],
    severity: String,
    code: String,
    message: String,
}

/// The kind of sheet, when panini checks it (I7).
pub fn checked_kind(kind: &str) -> Result<&'static str, String> {
    KINDS.iter().find(|k| **k == kind).copied().ok_or_else(|| {
        messages::internal(&format!("panini で検査できない種類のシートです：{kind}"))
    })
}

/// The arguments, always these five (I2).
pub fn args(file: &Path) -> Vec<String> {
    vec![
        "lint".into(),
        file.display().to_string(),
        "--lang".into(),
        "ja".into(),
        "--json".into(),
    ]
}

/// The UTF-16 position of a UTF-8 byte position of `text`, when it is inside
/// the text and on a character's boundary.
pub fn utf16_at(text: &str, byte: usize) -> Option<usize> {
    text.is_char_boundary(byte)
        .then(|| text[..byte].encode_utf16().count())
}

/// error and warning as they are; notice, info and anything else as info.
pub fn severity(s: &str) -> &'static str {
    match s {
        "error" => "error",
        "warning" => "warning",
        _ => "info",
    }
}

/// One line as a diagnostic: `Err` when it is not the JSON of a diagnostic,
/// `Ok(None)` when its range is outside the text or not on boundaries (I3).
pub fn diag(text: &str, line: &str) -> Result<Option<Diag>, String> {
    let l: Line = serde_json::from_str(line)
        .map_err(|e| messages::with_cause("panini の出力を読めませんでした", e))?;
    let [start, end] = l.range;
    Ok(match (utf16_at(text, start), utf16_at(text, end)) {
        (Some(from), Some(to)) if start <= end => Some(Diag {
            from,
            to,
            severity: severity(&l.severity),
            message: format!("{} ({})", l.message, l.code),
        }),
        _ => None,
    })
}

/// The diagnostics of a finished run: exit 0 or 1 and every line a
/// diagnostic's JSON, else a failure with stderr's first line (I3, I4).
pub fn parse(text: &str, code: i32, stdout: &str, stderr: &str) -> Result<Vec<Diag>, String> {
    let first = stderr
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    if code != 0 && code != 1 {
        return Err(messages::with_cause(
            &format!("panini が終了コード {code} で終わりました"),
            first,
        ));
    }
    stdout
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| diag(text, l))
        .collect::<Result<Vec<_>, _>>()
        .map(|v| v.into_iter().flatten().collect())
        .map_err(|e| messages::with_cause(&e, first))
}

/// panini: the configured path alone when set; else ~/.local/bin, Homebrew,
/// then the login shell's PATH, as the connectors search (docs/adr/0081).
pub fn find(configured: Option<&str>, roots: &Roots, shell: Option<&Path>) -> Option<PathBuf> {
    if configured.is_some_and(|p| !p.is_empty()) {
        return crate::process::find(NAME, configured, &connectors::ORDER, roots);
    }
    crate::process::find(NAME, None, &connectors::ORDER, roots).or_else(|| {
        shell.and_then(|sh| connectors::login_shell_find(sh, NAME, connectors::SHELL_TIMEOUT))
    })
}

static N: AtomicUsize = AtomicUsize::new(0);

/// A new folder of this call's own under the cache.
fn fresh_dir(cache: &Path) -> Result<PathBuf, String> {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = cache.join("panini").join(format!(
        "{}-{}-{nanos}",
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    std::fs::create_dir_all(dir.parent().unwrap_or(cache))
        .and_then(|_| std::fs::create_dir(&dir))
        .map(|_| dir)
        .map_err(|e| messages::with_cause("panini に渡す一時フォルダを作れませんでした", e))
}

fn run_in(
    dir: &Path,
    program: &Path,
    text: &str,
    kind: &str,
    timeout: Duration,
) -> Result<Vec<Diag>, String> {
    let file = dir.join(format!("sheet.{kind}"));
    std::fs::write(&file, text)
        .map_err(|e| messages::with_cause("panini に渡す一時ファイルを書けませんでした", e))?;
    let ran = connectors::run_timed(program, &args(&file), dir, "", None, timeout)
        .map_err(|f| f.message)?;
    parse(text, ran.code, &ran.stdout, &ran.stderr)
}

/// The program `find` gives, or the same text as `lint` when it gives
/// none: what the reload of panini says (docs/adr/0227 I8).
pub fn located(find: impl FnOnce() -> Option<PathBuf>) -> Result<PathBuf, String> {
    find().ok_or_else(|| NOT_FOUND.to_string())
}

/// Checks `text` as a sheet of `kind`: the kind first, then the program,
/// then a run in a new folder under `cache` that is removed whatever the
/// outcome (I2, I4, I7).
pub fn lint(
    text: &str,
    kind: &str,
    cache: &Path,
    program: impl FnOnce() -> Option<PathBuf>,
    timeout: Duration,
) -> Result<Vec<Diag>, String> {
    let kind = checked_kind(kind)?;
    let program = located(program)?;
    let dir = fresh_dir(cache)?;
    let result = run_in(&dir, &program, text, kind, timeout);
    let _ = std::fs::remove_dir_all(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    const TEXT: &str = "これはペンです。これはペンだ。\n\n彼はは走った。\n";

    fn line(range: [usize; 2], severity: &str) -> String {
        format!(
            r#"{{"path":"t2.md","line":3,"col":3,"range":[{},{}],"severity":"{severity}","code":"P02001","message":"助詞が連続しています (二重助詞候補)"}}"#,
            range[0], range[1]
        )
    }

    fn script(dir: &Path, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let p = dir.join("bin/panini");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    fn leftovers(cache: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(cache.join("panini"))
            .map(|r| r.filter_map(|e| e.ok().map(|e| e.path())).collect())
            .unwrap_or_default()
    }

    #[test]
    fn adr0223_i2_the_arguments_are_lint_the_file_lang_ja_json() {
        let file = Path::new("/c/panini/1/sheet.md");
        assert_eq!(
            args(file),
            vec!["lint", "/c/panini/1/sheet.md", "--lang", "ja", "--json"]
        );
    }

    #[test]
    fn adr0223_i2_i3_a_clean_text_runs_in_the_files_folder_and_leaves_nothing() {
        let d = testdir::fresh("panini-clean");
        let log = d.join("log");
        let p = script(
            &d,
            &format!(
                "{{ echo \"$#\"; for a in \"$@\"; do echo \"$a\"; done; [ \"$(cd \"$(dirname \"$2\")\" && pwd -P)\" = \"$(pwd -P)\" ] && echo same; cat \"$2\"; }} > '{}'\nexit 0",
                log.display()
            ),
        );
        let cache = d.join("cache");
        let out = lint(TEXT, "md", &cache, || Some(p.clone()), TIMEOUT);
        assert_eq!(out, Ok(vec![]));
        let logged = std::fs::read_to_string(&log).unwrap();
        let lines: Vec<&str> = logged.lines().collect();
        assert_eq!(lines[0], "5");
        assert_eq!(lines[1], "lint");
        assert!(lines[2].ends_with("/sheet.md"), "{}", lines[2]);
        assert_eq!(&lines[3..6], &["--lang", "ja", "--json"]);
        assert_eq!(lines[6], "same");
        assert!(logged.ends_with(TEXT));
        assert!(leftovers(&cache).is_empty(), "{:?}", leftovers(&cache));
    }

    #[test]
    fn adr0223_i3_the_byte_range_becomes_the_utf16_range() {
        // the second は of line three: bytes 53..56
        let second = TEXT.match_indices('は').nth(3).unwrap().0;
        assert_eq!(second, 53);
        let from = TEXT[..53].encode_utf16().count();
        let got = parse(TEXT, 1, &line([53, 56], "error"), "").unwrap();
        assert_eq!(
            got,
            vec![Diag {
                from,
                to: from + 1,
                severity: "error",
                message: "助詞が連続しています (二重助詞候補) (P02001)".into(),
            }]
        );
    }

    #[test]
    fn adr0223_i3_an_end_at_the_texts_length_is_kept_and_one_past_is_dropped() {
        let len = TEXT.len();
        let kept = parse(TEXT, 0, &line([len - 1, len], "warning"), "").unwrap();
        let u = TEXT.encode_utf16().count();
        assert_eq!(kept.len(), 1);
        assert_eq!((kept[0].from, kept[0].to), (u - 1, u));
        assert_eq!(kept[0].severity, "warning");
        assert_eq!(
            parse(TEXT, 0, &line([len - 1, len + 1], "error"), ""),
            Ok(vec![])
        );
    }

    #[test]
    fn adr0223_i3_a_range_inside_a_character_is_dropped() {
        assert_eq!(parse(TEXT, 1, &line([54, 56], "error"), ""), Ok(vec![]));
        assert_eq!(parse(TEXT, 1, &line([53, 55], "error"), ""), Ok(vec![]));
        let both = format!("{}\n{}\n", line([54, 56], "error"), line([53, 56], "error"));
        assert_eq!(parse(TEXT, 1, &both, "").unwrap().len(), 1);
    }

    #[test]
    fn adr0223_i3_notice_info_and_others_are_info() {
        for (s, want) in [
            ("error", "error"),
            ("warning", "warning"),
            ("notice", "info"),
            ("info", "info"),
            ("hint", "info"),
        ] {
            let got = parse(TEXT, 0, &line([53, 56], s), "").unwrap();
            assert_eq!(got[0].severity, want, "{s}");
        }
    }

    #[test]
    fn adr0223_i4_exit_2_fails_with_the_first_line_of_stderr() {
        let err = parse(TEXT, 2, &line([53, 56], "error"), "\nbad flag\nmore\n").unwrap_err();
        assert!(err.contains("2"), "{err}");
        assert!(err.contains("bad flag"), "{err}");
        assert!(!err.contains("more"), "{err}");
        assert!(parse(TEXT, -1, "", "").is_err());
    }

    #[test]
    fn adr0223_i4_one_line_that_is_not_json_fails_the_whole_run() {
        let out = format!("{}\nnot json\n", line([53, 56], "error"));
        assert!(parse(TEXT, 1, &out, "").is_err());
        let missing = r#"{"range":[53,56],"severity":"error"}"#;
        assert!(parse(TEXT, 1, missing, "").is_err());
    }

    #[test]
    fn adr0223_i2_i4_a_run_past_the_timeout_is_stopped_and_leaves_nothing() {
        let d = testdir::fresh("panini-timeout");
        let p = script(&d, "sleep 30");
        let cache = d.join("cache");
        let started = std::time::Instant::now();
        let out = lint(
            TEXT,
            "gm",
            &cache,
            || Some(p.clone()),
            Duration::from_millis(300),
        );
        assert!(out.is_err());
        assert!(started.elapsed() < Duration::from_secs(10));
        assert!(leftovers(&cache).is_empty(), "{:?}", leftovers(&cache));
    }

    #[test]
    fn adr0223_i4_a_failing_run_leaves_nothing() {
        let d = testdir::fresh("panini-exit2");
        let p = script(&d, "echo oops >&2\nexit 2");
        let cache = d.join("cache");
        let out = lint(TEXT, "txt", &cache, || Some(p.clone()), TIMEOUT);
        assert!(out.unwrap_err().contains("oops"));
        assert!(leftovers(&cache).is_empty());
    }

    #[test]
    fn adr0223_i7_another_kind_is_refused_before_searching_or_writing() {
        let d = testdir::fresh("panini-kind");
        let cache = d.join("cache");
        let mut searched = false;
        let out = lint(
            TEXT,
            "emet",
            &cache,
            || {
                searched = true;
                None
            },
            TIMEOUT,
        );
        assert!(out.is_err());
        assert!(!searched);
        assert!(!cache.exists());
        for k in ["gm", "md", "txt"] {
            assert_eq!(checked_kind(k), Ok(k));
        }
        assert!(checked_kind("csv").is_err());
    }

    #[test]
    fn not_found_is_said_without_starting_anything() {
        let d = testdir::fresh("panini-none");
        let cache = d.join("cache");
        assert_eq!(
            lint(TEXT, "md", &cache, || None, TIMEOUT),
            Err(NOT_FOUND.to_string())
        );
        assert!(!cache.exists());
    }

    #[test]
    fn adr0227_i8_panini_find_says_what_panini_lint_says_when_panini_is_missing() {
        let d = testdir::fresh("panini-find-none");
        let cache = d.join("cache");
        let lint_error = lint(TEXT, "md", &cache, || None, TIMEOUT).unwrap_err();
        assert_eq!(located(|| None), Err(lint_error));
        let found = PathBuf::from("/usr/local/bin/panini");
        assert_eq!(located(|| Some(found.clone())), Ok(found));
    }
}
