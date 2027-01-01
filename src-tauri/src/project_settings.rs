//! A project's settings, owned by Rust (docs/adr/0116): the `chapters` array of
//! manifest.toml (docs/adr/0004), the paragraph separators it gives, taking
//! chapters out for the trash and putting them back (docs/adr/0033).
//!
//! Moved from app/manifest.ts with their rules kept: the
//! reading is lenient (a broken manifest gives what can be read, never an
//! error), and whitespace and line ends are those of JavaScript's `\s`, `^`
//! and `$`, which the TypeScript functions used. Offsets are bytes of UTF-8;
//! nothing here returns one.
use crate::mdgm::Separator;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub(crate) mod tables;

/// A chapter taken out of `chapters`: its place (`[k]`, or `[k, j]` in the nested array at `k`) and its text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemovedChapter {
    pub index: Vec<usize>,
    pub text: String,
}

/// The manifest with chapters taken out, and what was taken, in the order to put it back.
#[derive(Debug, PartialEq, Serialize)]
pub struct Removal {
    pub src: String,
    pub removed: Vec<RemovedChapter>,
}

/// A path moved while its chapters were out: every quoted path starting with `from` starts with `to`.
#[derive(Debug, Clone, Deserialize)]
pub struct Rename {
    pub from: String,
    pub to: String,
}

/// A chapter whose item in `chapters` names its paragraph separator.
#[derive(Debug, PartialEq, Serialize)]
pub struct ChapterSeparator {
    pub file: String,
    pub separator: Separator,
}

/// What the screen keeps of a manifest: the chapter files in order, the separators
/// their items name, and the separator of every other file (`[source]`, else blank-line).
#[derive(Debug, PartialEq, Serialize)]
pub struct Settings {
    pub chapters: Vec<String>,
    pub separators: Vec<ChapterSeparator>,
    pub fallback: Separator,
    #[serde(rename = "pdfOutputs")]
    pub pdf_outputs: Vec<String>,
    /// Why some or all of the chapters could not be read, for the screen to say.
    #[serde(rename = "chaptersProblem")]
    pub chapters_problem: Option<String>,
}

// ---- JavaScript's whitespace and line ends ----

fn is_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

fn is_line_end(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

fn trim(s: &str) -> &str {
    s.trim_matches(is_space)
}

fn skip_space(s: &str) -> &str {
    s.trim_start_matches(is_space)
}

/// `src[a..b]` as JavaScript's `slice` takes it: clamped, and empty when `a` is past `b`.
fn sl(src: &str, a: usize, b: usize) -> &str {
    let b = b.min(src.len());
    if a >= b {
        ""
    } else {
        &src[a..b]
    }
}

fn from(src: &str, a: usize) -> &str {
    sl(src, a, src.len())
}

/// The byte offsets where lines begin: 0 and after each line end.
fn line_starts(src: &str) -> impl Iterator<Item = usize> + '_ {
    std::iter::once(0).chain(
        src.char_indices()
            .filter(|(_, c)| is_line_end(*c))
            .map(|(i, c)| i + c.len_utf8()),
    )
}

/// The start of the line holding `at` (after the last `\n` before it).
fn line_start(src: &str, at: usize) -> usize {
    sl(src, 0, at).rfind('\n').map_or(0, |nl| nl + 1)
}

/// The first `\n` at or after `at`.
fn newline(src: &str, at: usize) -> Option<usize> {
    (at <= src.len())
        .then(|| src[at..].find('\n').map(|nl| at + nl))
        .flatten()
}

fn sep(v: Option<&str>) -> Option<Separator> {
    match v? {
        "line" => Some(Separator::Line),
        "blank-line" => Some(Separator::BlankLine),
        _ => None,
    }
}

// ---- the tokens of TOML that matter to arrays ----

#[derive(Debug)]
enum Tok {
    Str { v: String, at: usize, end: usize },
    Ch { v: char, at: usize },
    Word { v: String, at: usize },
}

impl Tok {
    fn is(&self, ch: char) -> bool {
        matches!(self, Tok::Ch { v, .. } if *v == ch)
    }

    fn at(&self) -> usize {
        match self {
            Tok::Str { at, .. } | Tok::Ch { at, .. } | Tok::Word { at, .. } => *at,
        }
    }
}

/// Characters of TOML relevant to arrays, from `from`, skipping comments and string contents.
fn lex(src: &str, from: usize) -> Vec<Tok> {
    let mut out = Vec::new();
    let mut i = from;
    while let Some(c) = src[i..].chars().next() {
        if c == '#' {
            i = newline(src, i).unwrap_or(src.len());
            continue;
        }
        if c == '"' || c == '\'' {
            let triple: String = std::iter::repeat_n(c, 3).collect();
            let q = if src[i..].starts_with(&triple) {
                triple
            } else {
                c.to_string()
            };
            let mut j = i + q.len();
            let mut v = String::new();
            while j < src.len() && !src[j..].starts_with(&q) {
                let ch = src[j..].chars().next().unwrap();
                if c == '"' && ch == '\\' && j + 1 < src.len() {
                    let n = src[j + 1..].chars().next().unwrap();
                    v.push(match n {
                        'n' => '\n',
                        't' => '\t',
                        other => other,
                    });
                    j += 1 + n.len_utf8();
                    continue;
                }
                v.push(ch);
                j += ch.len_utf8();
            }
            let end = j + q.len();
            out.push(Tok::Str { v, at: i, end });
            i = end.min(src.len());
            continue;
        }
        if "[]{},=".contains(c) {
            out.push(Tok::Ch { v: c, at: i });
            i += 1;
            continue;
        }
        let w = src[i..]
            .bytes()
            .take(64)
            .take_while(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            .count();
        if w > 0 {
            out.push(Tok::Word {
                v: src[i..i + w].into(),
                at: i,
            });
            i += w;
            continue;
        }
        i += c.len_utf8();
    }
    out
}

fn blank(s: &str) -> &str {
    s.trim_start_matches([' ', '\t'])
}

/// Where `chapters = [` begins its value: the offset of the bracket, on the first line that has it.
fn chapters_open(src: &str) -> Option<usize> {
    line_starts(src).find_map(|s| {
        let r = blank(&src[s..]).strip_prefix("chapters")?;
        let r = blank(blank(r).strip_prefix('=')?);
        r.starts_with('[').then(|| src.len() - r.len())
    })
}

struct Span {
    open: usize,
    close: usize,
}

/// Where the value of `chapters = [...]` starts and ends (the brackets' offsets).
fn chapters_span(src: &str) -> Option<Span> {
    let open = chapters_open(src)?;
    let mut depth = 0i64;
    lex(src, open).into_iter().find_map(|tk| match tk {
        Tok::Ch { v, at } => {
            if v == '[' || v == '{' {
                depth += 1;
            }
            if v == ']' || v == '}' {
                depth -= 1;
            }
            (depth == 0).then_some(Span { open, close: at })
        }
        _ => None,
    })
}

fn inner_tokens(src: &str, span: &Span) -> Vec<Tok> {
    lex(&src[..span.close], span.open + 1)
}

/// An item of `chapters` that names its file, and the separator it gives.
struct Entry {
    file: String,
    separator: Option<Separator>,
}

/// The entries of a value of `chapters` in order, with those of the nested arrays.
fn entries(value: &toml::Value) -> Vec<Entry> {
    match value {
        toml::Value::String(file) => vec![Entry {
            file: file.clone(),
            separator: None,
        }],
        toml::Value::Array(items) => items.iter().flat_map(entries).collect(),
        toml::Value::Table(table) => table
            .get("file")
            .and_then(toml::Value::as_str)
            .map(|file| Entry {
                file: file.to_owned(),
                separator: sep(table
                    .get("paragraph-separator")
                    .and_then(toml::Value::as_str)),
            })
            .into_iter()
            .collect(),
        _ => vec![],
    }
}

/// The entries of a manifest that reads as TOML, in every form Golem takes; `None` when it does not read.
fn parsed_entries(src: &str) -> Option<Vec<Entry>> {
    let table = toml::from_str::<toml::Table>(src).ok()?;
    Some(
        table
            .get("chapters")
            .filter(|value| value.is_array())
            .map(entries)
            .unwrap_or_default(),
    )
}

fn readable(value: &toml::Value) -> bool {
    match value {
        toml::Value::String(_) => true,
        toml::Value::Array(items) => items.iter().all(readable),
        toml::Value::Table(table) => table.get("file").is_some_and(toml::Value::is_str),
        _ => false,
    }
}

/// Why chapters are missing from what `chapters` gives, or `None` when every one was read.
pub fn chapters_problem(src: &str) -> Option<String> {
    let problem = match toml::from_str::<toml::Table>(src) {
        Err(_) => "error[A03018]: manifest.toml を TOML として読めないので、章の並びが分かりません。manifest.toml を開いて直してください",
        Ok(table) => match table.get("chapters") {
            None => "error[A03019]: manifest.toml に chapters がないので、章の並びが分かりません。manifest.toml を開いて直してください",
            Some(value) if !value.is_array() => {
                "error[A03020]: manifest.toml の chapters が配列でないので、章の並びが分かりません。manifest.toml を開いて直してください"
            }
            Some(value) if !readable(value) => {
                "error[A03021]: manifest.toml の chapters に、読めない項目があります。manifest.toml を開いて直してください"
            }
            Some(_) => return None,
        },
    };
    Some(problem.to_owned())
}

/// The chapter files in order. A nested array gives each of its files; a table its `file`.
/// A manifest that does not read as TOML (one being written) gives the files that can be found in it.
pub fn chapters(src: &str) -> Vec<String> {
    match parsed_entries(src) {
        Some(entries) => entries.into_iter().map(|e| e.file).collect(),
        None => found_chapters(src),
    }
}

/// The chapter files found in the text of a manifest that does not read as TOML.
fn found_chapters(src: &str) -> Vec<String> {
    let Some(span) = chapters_span(src) else {
        return tables::blocks(src)
            .into_iter()
            .filter_map(|b| b.file)
            .collect();
    };
    let toks = inner_tokens(src, &span);
    let mut in_table = 0i64;
    toks.iter()
        .enumerate()
        .filter_map(|(i, tk)| {
            match tk {
                Tok::Ch { v: '{', .. } => in_table += 1,
                Tok::Ch { v: '}', .. } => in_table -= 1,
                Tok::Str { v, .. } => {
                    if in_table == 0 {
                        return Some(v.clone());
                    }
                    // inside an inline table, only the value of `file =`
                    let key = i.checked_sub(2).map(|k| &toks[k]);
                    let file = matches!(key, Some(Tok::Word { v, .. }) if v == "file");
                    if file && toks[i - 1].is('=') {
                        return Some(v.clone());
                    }
                }
                _ => {}
            }
            None
        })
        .collect()
}

/// The separator that a file's item in `chapters` names, if any (the first inline table with its `file`).
pub fn chapter_separator(src: &str, rel: &str) -> Option<Separator> {
    if let Some(entries) = parsed_entries(src) {
        return entries
            .iter()
            .filter(|e| e.file == rel)
            .find_map(|e| e.separator);
    }
    let span = chapters_span(src)?;
    let toks = inner_tokens(src, &span);
    let mut table: Option<HashMap<&str, &str>> = None;
    for (i, tk) in toks.iter().enumerate() {
        if tk.is('{') {
            table = Some(HashMap::new());
        } else if tk.is('}') && table.is_some() {
            let t = table.take().unwrap();
            if t.get("file") == Some(&rel) {
                if let Some(s) = sep(t.get("paragraph-separator").copied()) {
                    return Some(s);
                }
            }
        } else if let (Some(t), Tok::Word { v: key, .. }) = (table.as_mut(), tk) {
            if let (Some(eq), Some(Tok::Str { v, .. })) = (toks.get(i + 1), toks.get(i + 2)) {
                if eq.is('=') {
                    t.insert(key, v);
                }
            }
        }
    }
    None
}

/// The `paragraph-separator` of `[source]`, if it names one.
pub fn source_separator(src: &str) -> Option<Separator> {
    let lines: Vec<&str> = src.split('\n').collect();
    let start = lines.iter().position(|l| trim(l) == "[source]")?;
    lines[start + 1..]
        .iter()
        .take_while(|l| !skip_space(l).starts_with('['))
        .find_map(|l| {
            let r = skip_space(l).strip_prefix("paragraph-separator")?;
            let r = skip_space(r).strip_prefix('=')?;
            let r = skip_space(r).strip_prefix('"')?;
            sep(Some(&r[..r.find('"')?]))
        })
}

/// The chapters, the separators their items name, and the separator of every other file.
fn pdf_outputs(src: &str) -> Vec<String> {
    let Ok(table) = toml::from_str::<toml::Table>(src) else {
        return Vec::new();
    };
    let Some(outputs) = table.get("pdf-outputs").and_then(toml::Value::as_table) else {
        return Vec::new();
    };
    outputs
        .keys()
        .filter(|name| crate::guard::is_named_pdf_name(name))
        .cloned()
        .collect()
}

pub fn settings(src: &str) -> Settings {
    let chapters = chapters(src);
    let mut separators: Vec<ChapterSeparator> = Vec::new();
    for file in &chapters {
        if separators.iter().any(|s| &s.file == file) {
            continue;
        }
        if let Some(separator) = chapter_separator(src, file) {
            separators.push(ChapterSeparator {
                file: file.clone(),
                separator,
            });
        }
    }
    Settings {
        chapters,
        separators,
        fallback: source_separator(src).unwrap_or(Separator::BlankLine),
        pdf_outputs: pdf_outputs(src),
        chapters_problem: chapters_problem(src),
    }
}

// ---- taking chapters out for the trash and putting them back (docs/adr/0033) ----

struct Item {
    start: usize,
    end: usize,
    files: Vec<String>,
    children: Option<Vec<Item>>,
}

/// The items of the array whose brackets are at `open` and `close`.
fn items_of(src: &str, open: usize, close: usize) -> Vec<Item> {
    let toks = lex(&src[..close], open + 1);
    let mut out = Vec::new();
    let mut i = 0;
    while i < toks.len() {
        match &toks[i] {
            Tok::Str { v, at, end } => out.push(Item {
                start: *at,
                end: *end,
                files: vec![v.clone()],
                children: None,
            }),
            Tok::Ch {
                v: v @ ('{' | '['),
                at,
            } => {
                let mut depth = 0i64;
                let mut j = i;
                while j < toks.len() {
                    if let Tok::Ch { v, .. } = toks[j] {
                        if v == '[' || v == '{' {
                            depth += 1;
                        }
                        if v == ']' || v == '}' {
                            depth -= 1;
                        }
                        if depth == 0 {
                            break;
                        }
                    }
                    j += 1;
                }
                let end_at = toks.get(j).map_or(close, Tok::at) + 1;
                if *v == '[' {
                    let children = items_of(src, *at, end_at - 1);
                    out.push(Item {
                        start: *at,
                        end: end_at,
                        files: children.iter().flat_map(|c| c.files.clone()).collect(),
                        children: Some(children),
                    });
                } else {
                    out.push(Item {
                        start: *at,
                        end: end_at,
                        files: chapters(&format!("chapters = [{}]", sl(src, *at, end_at))),
                        children: None,
                    });
                }
                i = j;
            }
            _ => {}
        }
        i += 1;
    }
    out
}

fn multiline(src: &str, open: usize, close: usize) -> bool {
    sl(src, open + 1, close).contains('\n')
}

/// Whether what follows an item on its line is only its comma and a comment.
fn only_comma_and_comment(after: &str) -> bool {
    let r = skip_space(after);
    let r = skip_space(r.strip_prefix(',').unwrap_or(r));
    r.is_empty()
        || r.strip_prefix('#')
            .is_some_and(|c| !c.contains(is_line_end))
}

/// The source with one item of a list taken out, with its comma and (one per line) its line.
fn cut(src: &str, items: &[Item], k: usize, lines: bool) -> String {
    let it = &items[k];
    if lines {
        let line = line_start(src, it.start);
        let nl = newline(src, it.end);
        let before = sl(src, line, it.start);
        let after = sl(src, it.end, nl.unwrap_or(src.len()));
        if trim(before).is_empty() && only_comma_and_comment(after) {
            return [sl(src, 0, line), from(src, nl.map_or(src.len(), |n| n + 1))].concat();
        }
    }
    if items.len() == 1 {
        let tail = from(src, it.end);
        let rest = skip_space(tail);
        let comma = if rest.starts_with(',') {
            tail.len() - rest.len() + 1
        } else {
            0
        };
        return [sl(src, 0, it.start), from(src, it.end + comma)].concat();
    }
    if let Some(next) = items.get(k + 1) {
        return [sl(src, 0, it.start), from(src, next.start)].concat();
    }
    if k > 0 {
        return [sl(src, 0, items[k - 1].end), from(src, it.end)].concat();
    }
    [sl(src, 0, it.start), from(src, it.end)].concat()
}

fn indent_at(src: &str, line: usize) -> &str {
    let rest = from(src, line);
    &rest[..rest.len() - rest.trim_start_matches([' ', '\t']).len()]
}

/// One item put into a list at `k` (the end when past it).
fn put(src: &str, items: &[Item], k: usize, text: &str, open: usize, lines: bool) -> String {
    if lines && !items.is_empty() {
        if let Some(item) = items.get(k) {
            let line = line_start(src, item.start);
            let indent = indent_at(src, line);
            return format!("{}{indent}{text},\n{}", sl(src, 0, line), from(src, line));
        }
        let last = &items[items.len() - 1];
        let indent = indent_at(src, line_start(src, last.start));
        let line_end = newline(src, last.end).unwrap_or(src.len());
        let comma = trim(sl(src, last.end, line_end)).starts_with(',');
        return if comma {
            format!(
                "{}{indent}{text},\n{}",
                sl(src, 0, line_end + 1),
                from(src, line_end + 1)
            )
        } else {
            format!(
                "{},{}{indent}{text}\n{}",
                sl(src, 0, last.end),
                sl(src, last.end, line_end + 1),
                from(src, line_end + 1)
            )
        };
    }
    if let Some(item) = items.get(k) {
        return format!(
            "{}{text}, {}",
            sl(src, 0, item.start),
            from(src, item.start)
        );
    }
    if let Some(last) = items.last() {
        return format!("{}, {text}{}", sl(src, 0, last.end), from(src, last.end));
    }
    format!("{}{text}{}", sl(src, 0, open + 1), from(src, open + 1))
}

fn names_any(item: &Item, rels: &[String]) -> bool {
    item.files.iter().any(|f| rels.contains(f))
}

/// The manifest with the chapters `rels` taken out of `chapters` (in nested
/// arrays too; a nested array left empty goes whole), and what was taken with
/// its place, in the order to put it back.
pub fn remove_chapters(src: &str, rels: &[String]) -> Removal {
    let mut src = src.to_owned();
    let mut removed = Vec::new();
    while let Some(span) = chapters_span(&src) {
        let items = items_of(&src, span.open, span.close);
        // the last match first, so the earlier places stay as they were
        let Some(k) = items.iter().rposition(|it| names_any(it, rels)) else {
            break;
        };
        let it = &items[k];
        if let Some(kids) = it
            .children
            .as_ref()
            .filter(|kids| kids.iter().any(|c| !names_any(c, rels)))
        {
            let j = kids.iter().rposition(|c| names_any(c, rels)).unwrap();
            removed.push(RemovedChapter {
                index: vec![k, j],
                text: sl(&src, kids[j].start, kids[j].end).into(),
            });
            src = cut(&src, kids, j, multiline(&src, it.start, it.end - 1));
            continue;
        }
        removed.push(RemovedChapter {
            index: vec![k],
            text: sl(&src, it.start, it.end).into(),
        });
        src = cut(&src, &items, k, multiline(&src, span.open, span.close));
    }
    while let Some((k, block)) = tables::blocks(&src)
        .into_iter()
        .enumerate()
        .rfind(|(_, b)| b.file.as_ref().is_some_and(|f| rels.contains(f)))
    {
        removed.push(RemovedChapter {
            index: vec![k],
            text: src[block.start..block.end].into(),
        });
        src.replace_range(block.start..block.end, "");
    }
    let key = |r: &RemovedChapter| (r.index[0] as i64, r.index.get(1).map_or(-1, |&j| j as i64));
    removed.sort_by_key(key);
    Removal { src, removed }
}

/// The chapters of a text that was taken out of a manifest, as TOML values.
fn values_of(manifest: &str) -> Vec<toml::Value> {
    match toml::from_str::<toml::Table>(manifest)
        .ok()
        .and_then(|mut t| t.remove("chapters"))
    {
        Some(toml::Value::Array(items)) => items,
        _ => vec![],
    }
}

/// A taken-out `[[chapters]]` block as an item of an array, for a manifest rewritten since.
fn as_item(block: &str) -> String {
    values_of(block)
        .first()
        .map_or_else(|| block.to_owned(), toml::Value::to_string)
}

/// A key as TOML writes it: bare when it can be.
fn key_text(key: &str) -> String {
    let bare = !key.is_empty()
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'));
    if bare {
        key.to_owned()
    } else {
        toml::Value::String(key.to_owned()).to_string()
    }
}

/// A taken-out item of an array as `[[chapters]]` blocks, for a manifest rewritten since.
fn as_table(item: &str) -> String {
    fn block(value: &toml::Value) -> String {
        match value {
            toml::Value::Array(items) => items.iter().map(block).collect(),
            toml::Value::Table(table) => {
                let lines: String = table
                    .iter()
                    .map(|(k, v)| format!("{} = {v}\n", key_text(k)))
                    .collect();
                format!("[[chapters]]\n{lines}\n")
            }
            file => format!("[[chapters]]\nfile = {file}\n\n"),
        }
    }
    values_of(&format!("chapters = [{item}]"))
        .iter()
        .map(block)
        .collect()
}

/// The manifest with removed chapters put back at their places, under their moved paths when given.
pub fn restore_chapters(src: &str, removed: &[RemovedChapter], moved: Option<&Rename>) -> String {
    removed.iter().fold(src.to_owned(), |src, r| {
        let text = moved.map_or(r.text.clone(), |m| {
            r.text
                .replace(&format!("\"{}", m.from), &format!("\"{}", m.to))
        });
        let blocks = tables::blocks(&src);
        let of_table = !tables::blocks(&text).is_empty();
        if !blocks.is_empty() || of_table && chapters_span(&src).is_none() {
            let text = if of_table { text } else { as_table(&text) };
            return tables::insert(&src, &blocks, r.index[0], &text);
        }
        let text = if of_table { as_item(&text) } else { text };
        let Some(span) = chapters_span(&src) else {
            return format!("chapters = [{text}]\n{src}");
        };
        let items = items_of(&src, span.open, span.close);
        let nested = (r.index.len() == 2)
            .then(|| items.get(r.index[0]))
            .flatten()
            .and_then(|it| it.children.as_ref().map(|kids| (it, kids)));
        // an index past the list (or none) puts it at the end
        let k = r.index.first().copied().unwrap_or(usize::MAX);
        match nested {
            Some((it, kids)) => put(
                &src,
                kids,
                r.index[1],
                &text,
                it.start,
                multiline(&src, it.start, it.end - 1),
            ),
            None => put(
                &src,
                &items,
                k,
                &text,
                span.open,
                multiline(&src, span.open, span.close),
            ),
        }
    })
}

// ---- the commands ----

/// The chapters of a manifest and the paragraph separators it gives.
#[tauri::command]
pub async fn manifest_settings(manifest: String) -> Settings {
    settings(&manifest)
}

/// The manifest with the chapters `rels` taken out, and what was taken.
#[tauri::command]
pub async fn remove_manifest_chapters(manifest: String, rels: Vec<String>) -> Removal {
    remove_chapters(&manifest, &rels)
}

/// The manifest with removed chapters put back, under their moved paths when given.
#[tauri::command]
pub async fn restore_manifest_chapters(
    manifest: String,
    removed: Vec<RemovedChapter>,
    moved: Option<Rename>,
) -> String {
    restore_chapters(&manifest, &removed, moved.as_ref())
}

#[cfg(test)]
mod table_tests;
#[cfg(test)]
mod tests;
