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
    /// panini's code, as `P02005`: what decides the hover's 係り受け (docs/adr/0235).
    pub rule: String,
}

/// One line of `panini lint --json`; unused fields (`path`, `line`, `col`, `suggestion`) are ignored.
#[derive(Deserialize)]
struct Line {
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
            rule: l.code,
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

// ---- the dependency structure of a diagnostic's sentence (docs/adr/0235) ----

/// A node of the tree at UTF-16 positions of the sheet.
#[derive(Serialize, Debug, PartialEq, Eq, Clone)]
pub struct Node {
    pub from: usize,
    pub to: usize,
    pub surface: String,
    pub pos: String,
    pub relation: Option<String>,
    pub distance: u64,
    pub children: Vec<Node>,
}

/// The sentence: its UTF-16 range and the sheet's text in it.
#[derive(Serialize, Debug, PartialEq, Eq, Clone)]
pub struct Sentence {
    pub from: usize,
    pub to: usize,
    pub text: String,
}

/// What `panini_deps` gives when the diagnostic's node is found.
#[derive(Serialize, Debug, PartialEq, Eq, Clone)]
pub struct Deps {
    pub sentence: Sentence,
    pub roots: Vec<Node>,
    pub dependent: Node,
    pub head: Option<Node>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct LineDeps {
    pub sentence: Sentence,
    pub roots: Vec<Node>,
}

/// One node of `panini deps --format json`; other fields (`token_idx`, `id`, `lemma`) are ignored.
#[derive(Deserialize)]
struct RawNode {
    surface: String,
    pos: String,
    range: [usize; 2],
    relation: Option<String>,
    distance: u64,
    children: Vec<RawNode>,
}

#[derive(Deserialize)]
struct RawSentence {
    range: [usize; 2],
    roots: Vec<RawNode>,
}

#[derive(Deserialize)]
struct RawDeps {
    sentences: Vec<RawSentence>,
}

/// The UTF-8 byte position of a UTF-16 position of `text`, when it is inside
/// the text and not inside a character.
pub fn byte_at(text: &str, utf16: usize) -> Option<usize> {
    std::iter::once((0, 0))
        .chain(text.char_indices().scan(0usize, |u, (i, c)| {
            *u += c.len_utf16();
            Some((*u, i + c.len_utf8()))
        }))
        .find(|(u, _)| *u >= utf16)
        .filter(|(u, _)| *u == utf16)
        .map(|(_, b)| b)
}

/// The 1-based lines of two byte positions of `text`.
pub fn lines_of(text: &str, from: usize, to: usize) -> (usize, usize) {
    let line = |b: usize| text[..b].matches('\n').count() + 1;
    (line(from), line(to))
}

/// The arguments, always these eight (docs/adr/0235 I1).
pub fn deps_args(file: &Path, (first, last): (usize, usize)) -> Vec<String> {
    vec![
        "deps".into(),
        file.display().to_string(),
        "--lang".into(),
        "ja".into(),
        "--format".into(),
        "json".into(),
        "--line".into(),
        format!("{first}-{last}"),
    ]
}

/// A node of the tree at UTF-16 positions, when every range is on the text's characters.
fn node(text: &str, raw: &RawNode) -> Option<Node> {
    let children = raw
        .children
        .iter()
        .map(|c| node(text, c))
        .collect::<Option<Vec<_>>>()?;
    Some(Node {
        from: utf16_at(text, raw.range[0])?,
        to: utf16_at(text, raw.range[1])?,
        surface: raw.surface.clone(),
        pos: raw.pos.clone(),
        relation: raw.relation.clone(),
        distance: raw.distance,
        children,
    })
}

/// The node with the byte range `range` among `nodes` and their descendants, with its parent.
fn find_node<'a>(
    nodes: &'a [RawNode],
    parent: Option<&'a RawNode>,
    range: [usize; 2],
) -> Option<(Option<&'a RawNode>, &'a RawNode)> {
    nodes.iter().find_map(|n| {
        if n.range == range {
            Some((parent, n))
        } else {
            find_node(&n.children, Some(n), range)
        }
    })
}

const MISPLACED: &str = "panini の係り受けの位置が本文と合いません";

fn read_deps(json: &str) -> Result<RawDeps, String> {
    serde_json::from_str(json)
        .map_err(|e| messages::with_cause("panini の係り受けの出力を読めませんでした", e))
}

fn placed_node(text: &str, raw: &RawNode) -> Result<Node, String> {
    node(text, raw).ok_or_else(|| MISPLACED.to_string())
}

fn tree(text: &str, raw: &RawSentence) -> Result<LineDeps, String> {
    let [start, end] = raw.range;
    let value = text.get(start..end).ok_or_else(|| MISPLACED.to_string())?;
    Ok(LineDeps {
        sentence: Sentence {
            from: utf16_at(text, start).ok_or_else(|| MISPLACED.to_string())?,
            to: utf16_at(text, end).ok_or_else(|| MISPLACED.to_string())?,
            text: value.to_string(),
        },
        roots: raw
            .roots
            .iter()
            .map(|n| placed_node(text, n))
            .collect::<Result<_, _>>()?,
    })
}

fn line_range(text: &str, line: usize) -> Option<std::ops::Range<usize>> {
    let mut start = 0;
    for _ in 0..line.checked_sub(1)? {
        start += text[start..].find('\n')? + 1;
    }
    let rest = &text[start..];
    let content = rest.split_once('\n').map_or(rest, |(content, _)| {
        content.strip_suffix('\r').unwrap_or(content)
    });
    Some(start..start + content.len())
}

fn select_line(text: &str, json: &str, line: usize) -> Result<Vec<LineDeps>, String> {
    let raw = read_deps(json)?;
    let Some(range) = line_range(text, line).filter(|range| !range.is_empty()) else {
        return Ok(vec![]);
    };
    let mut sentences: Vec<_> = raw
        .sentences
        .iter()
        .filter(|s| {
            let [from, to] = s.range;
            from < to && from < range.end && range.start < to
        })
        .collect();
    sentences.sort_by_key(|s| s.range);
    sentences.into_iter().map(|s| tree(text, s)).collect()
}

/// The sentence holding the node at the UTF-16 range `from`..`to` in the
/// output of deps, with all its roots in order, the node and its parent;
/// `Ok(None)` when no node has the range (I3, I4, I5).
pub fn select(text: &str, json: &str, from: usize, to: usize) -> Result<Option<Deps>, String> {
    let raw = read_deps(json)?;
    let Some(range) = byte_at(text, from)
        .zip(byte_at(text, to))
        .map(|(a, b)| [a, b])
    else {
        return Ok(None);
    };
    let Some((sentence, (parent, found))) = raw
        .sentences
        .iter()
        .find_map(|s| find_node(&s.roots, None, range).map(|hit| (s, hit)))
    else {
        return Ok(None);
    };
    let LineDeps { sentence, roots } = tree(text, sentence)?;
    let convert = |n: &RawNode| placed_node(text, n);
    let without_children = |n: Node| Node {
        children: vec![],
        ..n
    };
    Ok(Some(Deps {
        sentence,
        roots,
        dependent: convert(found)?,
        head: parent.map(convert).transpose()?.map(without_children),
    }))
}

/// The result of a finished run of deps: exit 0 and JSON, else a failure
/// with stderr's first line (I6).
pub fn parse_deps(
    text: &str,
    from: usize,
    to: usize,
    code: i32,
    stdout: &str,
    stderr: &str,
) -> Result<Option<Deps>, String> {
    read_output(code, stdout, stderr, |json| select(text, json, from, to))
}

fn read_output<T>(
    code: i32,
    stdout: &str,
    stderr: &str,
    select: impl FnOnce(&str) -> Result<T, String>,
) -> Result<T, String> {
    let first = stderr
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    if code != 0 {
        return Err(messages::with_cause(
            &format!("panini が終了コード {code} で終わりました"),
            first,
        ));
    }
    select(stdout).map_err(|e| messages::with_cause(&e, first))
}

fn query_deps<T>(
    cache: &Path,
    program: impl FnOnce() -> Option<PathBuf>,
    text: &str,
    kind: &str,
    lines: (usize, usize),
    timeout: Duration,
    parse: impl FnOnce(i32, &str, &str) -> Result<T, String>,
) -> Result<T, String> {
    let program = located(program)?;
    let dir = fresh_dir(cache)?;
    let outcome = (|| {
        let file = dir.join(format!("sheet.{kind}"));
        std::fs::write(&file, text)
            .map_err(|e| messages::with_cause("panini に渡す一時ファイルを書けませんでした", e))?;
        let ran =
            connectors::run_timed(&program, &deps_args(&file, lines), &dir, "", None, timeout)
                .map_err(|f| f.message)?;
        parse(ran.code, &ran.stdout, &ran.stderr)
    })();
    let _ = std::fs::remove_dir_all(&dir);
    outcome
}

/// The dependency structure of the sentence of the diagnostic at `from`..`to`
/// (UTF-16) of `text` as a sheet of `kind`: the kind first, then the
/// program, then a run in a new folder under `cache` that is removed
/// whatever the outcome (docs/adr/0235 I1, I2, I6). `Ok(None)` when no node
/// of the tree has the range.
pub fn deps(
    text: &str,
    kind: &str,
    from: usize,
    to: usize,
    cache: &Path,
    program: impl FnOnce() -> Option<PathBuf>,
    timeout: Duration,
) -> Result<Option<Deps>, String> {
    let kind = checked_kind(kind)?;
    let Some(lines) = byte_at(text, from)
        .zip(byte_at(text, to))
        .filter(|(a, b)| a <= b)
        .map(|(a, b)| lines_of(text, a, b))
    else {
        return Ok(None);
    };
    query_deps(
        cache,
        program,
        text,
        kind,
        lines,
        timeout,
        |code, stdout, stderr| parse_deps(text, from, to, code, stdout, stderr),
    )
}

/// Returns the dependency trees that overlap a one-based source line (docs/adr/0240).
pub fn deps_line(
    text: &str,
    kind: &str,
    line: usize,
    cache: &Path,
    program: impl FnOnce() -> Option<PathBuf>,
    timeout: Duration,
) -> Result<Vec<LineDeps>, String> {
    let kind = checked_kind(kind)?;
    if line_range(text, line).is_none() {
        return Ok(vec![]);
    }
    query_deps(
        cache,
        program,
        text,
        kind,
        (line, line),
        timeout,
        |code, stdout, stderr| {
            read_output(code, stdout, stderr, |json| select_line(text, json, line))
        },
    )
}

#[cfg(test)]
#[cfg_attr(
    windows,
    allow(
        dead_code,
        unused_imports,
        reason = "helpers of the tests that are windows-pending"
    )
)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    #[cfg(unix)]
    use crate::platform::testkit;

    const TEXT: &str = "これはペンです。これはペンだ。\n\n彼はは走った。\n";

    fn line(range: [usize; 2], severity: &str) -> String {
        format!(
            r#"{{"path":"t2.md","line":3,"col":3,"range":[{},{}],"severity":"{severity}","code":"P02001","message":"助詞が連続しています (二重助詞候補)"}}"#,
            range[0], range[1]
        )
    }

    #[cfg(unix)]
    fn script(dir: &Path, body: &str) -> PathBuf {
        let p = dir.join("bin/panini");
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        testkit::set_mode(&p, 0o755);
        p
    }

    fn leftovers(cache: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(cache.join("panini"))
            .map(|r| r.filter_map(|e| e.ok().map(|e| e.path())).collect())
            .unwrap_or_default()
    }

    #[test]
    fn adr0240_i1_selects_only_complete_sentences_overlapping_each_line() {
        let text = "猫。犬。\r\n\n𠮷が\n眠る。\n";
        let first_end = "猫。".len();
        let second_end = "猫。犬。".len();
        let last_start = "猫。犬。\r\n\n".len();
        let last_end = text.trim_end_matches('\n').len();
        let json = serde_json::json!({ "sentences": [
            { "range": [first_end, second_end], "roots": [] },
            { "range": [last_start, last_end], "roots": [] },
            { "range": [0, first_end], "roots": [] },
        ] });
        let at = |line| select_line(text, &json.to_string(), line).unwrap();
        let first = at(1);
        assert_eq!(
            first
                .iter()
                .map(|s| s.sentence.text.as_str())
                .collect::<Vec<_>>(),
            ["猫。", "犬。"]
        );
        assert!(at(2).is_empty());
        assert_eq!(at(3), at(4));
        assert_eq!(at(4)[0].sentence.text, "𠮷が\n眠る。");
        assert!(at(5).is_empty());
    }

    #[test]
    fn adr0223_i2_the_arguments_are_lint_the_file_lang_ja_json() {
        let file = Path::new("/c/panini/1/sheet.md");
        assert_eq!(
            args(file),
            vec!["lint", "/c/panini/1/sheet.md", "--lang", "ja", "--json"]
        );
    }

    // windows-pending: ADR 0336 fake tools wait for the second stage
    #[cfg(unix)]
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
                rule: "P02001".into(),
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

    // windows-pending: ADR 0336 fake tools wait for the second stage
    #[cfg(unix)]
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

    // windows-pending: ADR 0336 fake tools wait for the second stage
    #[cfg(unix)]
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

    // ---- ADR 0235 ----

    /// The ADR's t.txt.
    const T: &str = "今日は晴れだ。\n私は可愛い小さい大きな漢字と漢字と漢字と漢字と漢字を読む。\n";
    /// `panini deps t.txt --lang ja --format json --line 1-2` (~/.local/bin/panini), compacted.
    const DEPS_JSON: &str = r#"{"path":"t.txt","lang":"ja","sentences":[{"sentence_id":0,"span_id":0,"range":[0,21],"text":"今日は晴れだ。","roots":[{"token_idx":3,"id":3,"surface":"だ","lemma":"だ","pos":"助動詞","range":[15,18],"relation":null,"distance":0,"children":[{"token_idx":0,"id":0,"surface":"今日","lemma":"今日","pos":"名詞-普通名詞-副詞可能","range":[0,6],"relation":"nsubj","distance":3,"children":[]}]}]},{"sentence_id":1,"span_id":1,"range":[21,109],"text":"私は可愛い小さい大きな漢字と漢字と漢字と漢字と漢字を読む。","roots":[{"token_idx":10,"id":10,"surface":"漢字","lemma":"漢字","pos":"名詞-普通名詞-一般","range":[55,61],"relation":null,"distance":0,"children":[{"token_idx":7,"id":7,"surface":"可愛い","lemma":"可愛い","pos":"形容詞-一般","range":[28,37],"relation":"amod","distance":3,"children":[]},{"token_idx":8,"id":8,"surface":"小さい","lemma":"小さい","pos":"形容詞-一般","range":[37,46],"relation":"amod","distance":2,"children":[]},{"token_idx":9,"id":9,"surface":"大きな","lemma":"大きな","pos":"連体詞","range":[46,55],"relation":"amod","distance":1,"children":[]}]},{"token_idx":20,"id":20,"surface":"読む","lemma":"読む","pos":"動詞-一般","range":[100,106],"relation":null,"distance":0,"children":[{"token_idx":5,"id":5,"surface":"私","lemma":"私","pos":"代名詞","range":[21,25],"relation":"nsubj","distance":15,"children":[]},{"token_idx":18,"id":18,"surface":"漢字","lemma":"漢字","pos":"名詞-普通名詞-一般","range":[91,97],"relation":"obj","distance":2,"children":[]}]}]}]}"#;

    fn u16(byte: usize) -> usize {
        T[..byte].encode_utf16().count()
    }

    /// 私 with the line break before it, as P02005 gives it: bytes 21..25.
    fn watashi() -> (usize, usize) {
        (u16(21), u16(25))
    }

    #[test]
    fn adr0235_i1_the_arguments_are_deps_the_file_lang_ja_format_json_line_and_the_range() {
        let file = Path::new("/c/panini/1/sheet.txt");
        assert_eq!(
            deps_args(file, (1, 2)),
            vec![
                "deps",
                "/c/panini/1/sheet.txt",
                "--lang",
                "ja",
                "--format",
                "json",
                "--line",
                "1-2"
            ]
        );
    }

    #[test]
    fn adr0235_i1_watashi_with_its_line_break_spans_lines_1_2_and_kyou_line_1_1() {
        assert_eq!(lines_of(T, 21, 25), (1, 2));
        assert_eq!(lines_of(T, 0, 6), (1, 1));
        assert_eq!(byte_at(T, u16(21)), Some(21));
        assert_eq!(byte_at(T, u16(25)), Some(25));
        assert_eq!(byte_at(T, T.encode_utf16().count() + 1), None);
    }

    // windows-pending: ADR 0336 fake tools wait for the second stage
    #[cfg(unix)]
    #[test]
    fn adr0235_i1_a_run_has_eight_arguments_in_the_files_folder_and_leaves_nothing() {
        let d = testdir::fresh("panini-deps-args");
        let log = d.join("log");
        let out = d.join("out.json");
        std::fs::write(&out, DEPS_JSON).unwrap();
        let p = script(
            &d,
            &format!(
                "{{ echo \"$#\"; for a in \"$@\"; do echo \"$a\"; done; [ \"$(cd \"$(dirname \"$2\")\" && pwd -P)\" = \"$(pwd -P)\" ] && echo same; }} > '{}'\ncat '{}'\nexit 0",
                log.display(),
                out.display()
            ),
        );
        let cache = d.join("cache");
        let (from, to) = watashi();
        let got = deps(T, "txt", from, to, &cache, || Some(p.clone()), TIMEOUT).unwrap();
        assert_eq!(got.unwrap().dependent.surface, "私");
        let logged = std::fs::read_to_string(&log).unwrap();
        let lines: Vec<&str> = logged.lines().collect();
        assert_eq!(lines[0], "8");
        assert_eq!(lines[1], "deps");
        assert!(lines[2].ends_with("/sheet.txt"), "{}", lines[2]);
        assert_eq!(
            &lines[3..9],
            &["--lang", "ja", "--format", "json", "--line", "1-2"]
        );
        assert_eq!(lines[9], "same");
        assert!(leftovers(&cache).is_empty(), "{:?}", leftovers(&cache));
    }

    #[test]
    fn adr0235_i2_another_kind_is_refused_before_searching_or_writing() {
        let d = testdir::fresh("panini-deps-kind");
        let cache = d.join("cache");
        let mut searched = false;
        let out = deps(
            T,
            "json",
            0,
            2,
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
    }

    #[test]
    fn adr0235_i3_i9_watashi_gives_the_second_sentence_and_its_node_at_the_same_range() {
        let (from, to) = watashi();
        let got = select(T, DEPS_JSON, from, to).unwrap().unwrap();
        assert_eq!((got.dependent.from, got.dependent.to), (from, to));
        assert_eq!(got.dependent.surface, "私");
        assert_eq!(got.dependent.relation.as_deref(), Some("nsubj"));
        assert_eq!(got.dependent.distance, 15);
        assert!(got.sentence.from <= from && to <= got.sentence.to);
        assert_eq!((got.sentence.from, got.sentence.to), (u16(21), u16(109)));
        // the sentence's text is the sheet's, with the line break the range holds
        assert_eq!(
            got.sentence.text,
            "\n私は可愛い小さい大きな漢字と漢字と漢字と漢字と漢字を読む。"
        );
        let head = got.head.unwrap();
        assert_eq!(head.surface, "読む");
        assert_eq!((head.from, head.to), (u16(100), u16(106)));
    }

    #[test]
    fn adr0235_i3_kyou_inside_one_line_gives_the_first_sentence() {
        let got = select(T, DEPS_JSON, 0, 2).unwrap().unwrap();
        assert_eq!((got.dependent.from, got.dependent.to), (0, 2));
        assert_eq!(got.dependent.surface, "今日");
        assert_eq!((got.sentence.from, got.sentence.to), (0, 7));
        assert_eq!(got.sentence.text, "今日は晴れだ。");
        assert_eq!(got.head.unwrap().surface, "だ");
        assert_eq!(got.roots.len(), 1);
    }

    #[test]
    fn adr0235_i4_a_range_no_node_has_is_not_found() {
        assert_eq!(select(T, DEPS_JSON, 1, 2), Ok(None));
        // 私 without its line break is not 私's range
        assert_eq!(select(T, DEPS_JSON, u16(22), u16(25)), Ok(None));
        assert_eq!(select(T, DEPS_JSON, 900, 901), Ok(None));
    }

    #[test]
    fn adr0235_i5_the_two_roots_of_the_second_sentence_come_in_the_jsons_order() {
        let (from, to) = watashi();
        let got = select(T, DEPS_JSON, from, to).unwrap().unwrap();
        let roots: Vec<&str> = got.roots.iter().map(|r| r.surface.as_str()).collect();
        assert_eq!(roots, vec!["漢字", "読む"]);
        assert_eq!(got.roots[0].children.len(), 3);
        assert_eq!(got.roots[1].children[0].surface, "私");
        assert_eq!(got.roots[1].children[1].relation.as_deref(), Some("obj"));
        assert_eq!(got.roots[0].relation, None);
    }

    #[test]
    fn adr0235_i6_exit_2_and_output_that_is_not_json_fail() {
        let (from, to) = watashi();
        let err = parse_deps(T, from, to, 2, DEPS_JSON, "\nbad flag\nmore\n").unwrap_err();
        assert!(err.contains('2') && err.contains("bad flag"), "{err}");
        assert!(parse_deps(T, from, to, 1, DEPS_JSON, "").is_err());
        assert!(parse_deps(T, from, to, 0, "not json", "").is_err());
        assert!(parse_deps(T, from, to, 0, r#"{"sentences":[{"range":[0,1]}]}"#, "").is_err());
        assert!(parse_deps(T, from, to, 0, DEPS_JSON, "").unwrap().is_some());
    }

    // windows-pending: ADR 0336 fake tools wait for the second stage
    #[cfg(unix)]
    #[test]
    fn adr0235_i6_a_run_exiting_2_leaves_nothing() {
        let d = testdir::fresh("panini-deps-exit2");
        let p = script(&d, "echo oops >&2\nexit 2");
        let cache = d.join("cache");
        let (from, to) = watashi();
        let out = deps(T, "txt", from, to, &cache, || Some(p.clone()), TIMEOUT);
        assert!(out.unwrap_err().contains("oops"));
        assert!(leftovers(&cache).is_empty());
    }

    // windows-pending: ADR 0336 fake tools wait for the second stage
    #[cfg(unix)]
    #[test]
    fn adr0235_i6_a_run_printing_what_is_not_json_leaves_nothing() {
        let d = testdir::fresh("panini-deps-garbage");
        let p = script(&d, "echo 'not json'\nexit 0");
        let cache = d.join("cache");
        let (from, to) = watashi();
        let out = deps(T, "md", from, to, &cache, || Some(p.clone()), TIMEOUT);
        assert!(out.is_err());
        assert!(leftovers(&cache).is_empty());
    }

    // windows-pending: ADR 0336 fake tools wait for the second stage
    #[cfg(unix)]
    #[test]
    fn adr0235_i6_a_run_past_the_timeout_is_stopped_and_leaves_nothing() {
        let d = testdir::fresh("panini-deps-timeout");
        let p = script(&d, "sleep 30");
        let cache = d.join("cache");
        let started = std::time::Instant::now();
        let (from, to) = watashi();
        let out = deps(
            T,
            "gm",
            from,
            to,
            &cache,
            || Some(p.clone()),
            Duration::from_millis(300),
        );
        assert!(out.is_err());
        assert!(started.elapsed() < Duration::from_secs(10));
        assert!(leftovers(&cache).is_empty(), "{:?}", leftovers(&cache));
    }

    #[test]
    fn adr0235_i7_the_rule_is_panini_code_and_the_message_keeps_its_ending() {
        let line = r#"{"path":"t.txt","line":1,"col":8,"range":[21,25],"severity":"notice","code":"P02005","message":"修飾距離が長い可能性があります (距離 15 トークン > 上限 12)"}"#;
        let got = parse(T, 0, line, "").unwrap();
        assert_eq!(got[0].rule, "P02005");
        assert_eq!(
            got[0].message,
            "修飾距離が長い可能性があります (距離 15 トークン > 上限 12) (P02005)"
        );
        assert_eq!((got[0].from, got[0].to), watashi());
    }
}
