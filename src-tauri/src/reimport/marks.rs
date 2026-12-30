//! The marks an editor adds to a manuscript without changing its words: index entries, labels and
//! captions (docs/adr/0368). They are taken off before the texts are merged.

use regex::Regex;
use serde::Serialize;
use std::collections::HashSet;
use std::sync::LazyLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MarkKind {
    Index,
    Label,
    Caption,
    CodeCaption,
}

/// A mark taken off: before which line of what is left it was, and at which character of that line
/// (0 for a mark that had a line of its own).
#[derive(Debug, Clone, PartialEq)]
pub struct Taken {
    pub kind: MarkKind,
    pub source: String,
    pub line: usize,
    pub at: usize,
    /// The line of the manuscript, with the marks, that it was on.
    pub from: usize,
}

/// What a line is, so that a mark goes back only onto the same kind of line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LineKind {
    Blank,
    Heading,
    Table,
    Figure,
    /// A command that belongs to the block below it.
    Attribute,
    Command,
    /// The line that opens a code block, its lines, and the line that closes it.
    Fence,
    Code,
    FenceEnd,
    Item,
    Indented,
    Text,
}

impl LineKind {
    pub fn verbatim(self) -> bool {
        matches!(self, Self::Fence | Self::Code | Self::FenceEnd)
    }
}

/// The commands that belong to the block below them.
const ATTRIBUTES: [&str; 10] = [
    "label",
    "caption",
    "number",
    "nonumber",
    "notoc",
    "toc-title",
    "column-widths",
    "math",
    "style",
    "lang",
];

/// The name of the command a line starts with.
fn command(line: &str) -> Option<&str> {
    line.strip_prefix('@')?.split(char::is_whitespace).next()
}

static CODE_CAPTION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\scaption="(?:[^"\\]|\\.)*""#).unwrap());

fn ticks(line: &str) -> usize {
    line.trim_start().chars().take_while(|&c| c == '`').count()
}

fn is_item(line: &str) -> bool {
    let line = line.trim_start();
    line.starts_with("- ") || line.starts_with("+ ")
}

pub fn kinds(lines: &[String]) -> Vec<LineKind> {
    let mut open: Option<usize> = None;
    lines
        .iter()
        .map(|line| {
            let n = ticks(line);
            if let Some(width) = open {
                if n >= width && line.trim().chars().all(|c| c == '`') {
                    open = None;
                    return LineKind::FenceEnd;
                }
                return LineKind::Code;
            }
            if n >= 3 {
                open = Some(n);
                return LineKind::Fence;
            }
            match line.chars().next() {
                _ if line.trim().is_empty() => LineKind::Blank,
                Some('#') => LineKind::Heading,
                Some('|') => LineKind::Table,
                Some('@') if line.starts_with("@figure") => LineKind::Figure,
                Some('@') if command(line).is_some_and(|c| ATTRIBUTES.contains(&c)) => {
                    LineKind::Attribute
                }
                Some('@') => LineKind::Command,
                _ if is_item(line) => LineKind::Item,
                Some(' ') => LineKind::Indented,
                _ => LineKind::Text,
            }
        })
        .collect()
}

/// The commands `[…]` of a line, as ranges of its characters, in the order they open.
pub fn commands(line: &[char]) -> Vec<(usize, usize)> {
    let mut open = Vec::new();
    let mut out = Vec::new();
    let mut i = 0;
    while i < line.len() {
        match line[i] {
            '\\' => i += 1,
            '[' => open.push(i),
            ']' => out.extend(open.pop().map(|a| (a, i + 1))),
            _ => {}
        }
        i += 1;
    }
    out.sort_unstable();
    out
}

fn starts(line: &[char], at: usize, with: &str) -> bool {
    with.chars()
        .enumerate()
        .all(|(k, c)| line.get(at + k) == Some(&c))
}

/// The commands of a line whose text is kept as it is written: `[code: …]` and `[math: …]`.
pub fn raw_commands(line: &[char]) -> Vec<(usize, usize)> {
    commands(line)
        .into_iter()
        .filter(|&(a, _)| {
            ["[code:", "[code ", "[math:", "[math "]
                .iter()
                .any(|w| starts(line, a, w))
        })
        .collect()
}

/// The word an index entry stands for: what follows its first `:` that is not inside a command or a quotation.
pub fn index_word(source: &str) -> String {
    let body: Vec<char> = source
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(source)
        .chars()
        .collect();
    let (mut depth, mut quoted, mut i) = (0usize, false, 0usize);
    while i < body.len() {
        match body[i] {
            '\\' => i += 1,
            '"' => quoted = !quoted,
            '[' if !quoted => depth += 1,
            ']' if !quoted => depth = depth.saturating_sub(1),
            ':' if depth == 0 && !quoted => {
                return body[i + 1..].iter().collect::<String>().trim().to_owned()
            }
            _ => {}
        }
        i += 1;
    }
    String::new()
}

/// The text without the marks, and the marks. A mark written the same in `keep` is left as text:
/// it came from the author's Markdown.
pub fn take_off(lines: &[String], keep: &HashSet<String>) -> (Vec<String>, Vec<Taken>) {
    let kinds = kinds(lines);
    let mut body: Vec<String> = Vec::new();
    let mut marks: Vec<Taken> = Vec::new();
    for (from, (line, kind)) in lines.iter().zip(&kinds).enumerate() {
        let taken = |kind, source: String, at| Taken {
            kind,
            source,
            line: body.len(),
            at,
            from,
        };
        match kind {
            LineKind::Attribute if !keep.contains(line) => {
                let kind = match command(line) {
                    Some("label") => Some(MarkKind::Label),
                    Some("caption") => Some(MarkKind::Caption),
                    _ => None,
                };
                if let Some(kind) = kind {
                    marks.push(taken(kind, line.clone(), 0));
                    continue;
                }
            }
            LineKind::Fence if line.contains("caption=") => {
                if let Some(m) = CODE_CAPTION
                    .find(line)
                    .filter(|m| !keep.contains(m.as_str()))
                {
                    let at = line[..m.start()].chars().count();
                    marks.push(taken(MarkKind::CodeCaption, m.as_str().to_owned(), at));
                    body.push(format!("{}{}", &line[..m.start()], &line[m.end()..]));
                    continue;
                }
            }
            LineKind::Fence | LineKind::Code | LineKind::FenceEnd => {}
            _ if line.contains("[index") => {
                let chars: Vec<char> = line.chars().collect();
                let raw = raw_commands(&chars);
                let (mut out, mut done) = (String::new(), 0usize);
                for (a, b) in commands(&chars) {
                    let source: String = chars[a..b].iter().collect();
                    if a < done
                        || !["[index ", "[index:"].iter().any(|w| starts(&chars, a, w))
                        || raw.iter().any(|&(x, y)| x < a && b < y)
                        || keep.contains(&source)
                    {
                        continue;
                    }
                    out.extend(&chars[done..a]);
                    marks.push(taken(MarkKind::Index, source, out.chars().count()));
                    done = b;
                }
                out.extend(&chars[done..]);
                body.push(out);
                continue;
            }
            _ => {}
        }
        body.push(line.clone());
    }
    (body, marks)
}

/// The marks written in a conversion, which are the author's.
pub fn written(lines: &[String]) -> HashSet<String> {
    take_off(lines, &HashSet::new())
        .1
        .into_iter()
        .map(|m| m.source)
        .collect()
}
