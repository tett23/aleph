//! The chapters of a manifest written as `[[chapters]]` tables: where each one is in
//! the text, and taking one out, putting one in and adding one with the rest kept.
//!
//! A block runs from its header (with the comment lines just above it) to the next
//! header of another chapter or another table. `[chapters.…]` belongs to the block above it.
use super::{lex, line_start, Tok};

#[derive(Debug, PartialEq)]
pub(crate) struct Block {
    pub start: usize,
    pub end: usize,
    /// The value of its `file`, when that is a string.
    pub file: Option<String>,
}

/// A table's header: where its line begins, its first name, and whether it is `[[name]]` alone.
struct Header {
    start: usize,
    name: String,
    /// The tokens after the header begin at this index.
    body: usize,
    item: bool,
}

fn name_of(token: &Tok) -> Option<&str> {
    match token {
        Tok::Word { v, .. } | Tok::Str { v, .. } => Some(v),
        Tok::Ch { .. } => None,
    }
}

/// The offset of the first of the comment lines just above the line at `line`, or `line` itself.
fn with_comments(src: &str, line: usize) -> usize {
    let mut start = line;
    while start > 0 {
        let above = line_start(src, start - 1);
        if !src[above..start].trim_start().starts_with('#') {
            break;
        }
        start = above;
    }
    start
}

fn headers(src: &str, tokens: &[Tok]) -> Vec<Header> {
    let mut out = Vec::new();
    let mut depth = 0i64;
    let mut i = 0;
    while i < tokens.len() {
        let at = tokens[i].at();
        let line = line_start(src, at);
        if depth == 0 && tokens[i].is('[') && src[line..at].trim().is_empty() {
            let twice = tokens.get(i + 1).is_some_and(|t| t.is('['));
            let first = i + 1 + usize::from(twice);
            let close = (first..tokens.len()).find(|&j| tokens[j].is(']'));
            if let (Some(name), Some(close)) = (tokens.get(first).and_then(name_of), close) {
                out.push(Header {
                    start: with_comments(src, line),
                    name: name.to_owned(),
                    body: close + 1 + usize::from(twice),
                    item: twice && close == first + 1,
                });
                i = close + 1 + usize::from(twice);
                continue;
            }
        }
        if tokens[i].is('[') || tokens[i].is('{') {
            depth += 1;
        } else if tokens[i].is(']') || tokens[i].is('}') {
            depth -= 1;
        }
        i += 1;
    }
    out
}

/// The string that `key = "…"` gives in a block's own table (not in its inline tables or sub-tables).
fn string_of(tokens: &[Tok], key: &str) -> Option<String> {
    let mut depth = 0i64;
    for (i, token) in tokens.iter().enumerate() {
        if token.is('[') || token.is('{') {
            depth += 1;
        } else if token.is(']') || token.is('}') {
            depth -= 1;
        } else if depth == 0 && name_of(token) == Some(key) {
            if let (Some(equals), Some(Tok::Str { v, .. })) = (tokens.get(i + 1), tokens.get(i + 2))
            {
                if equals.is('=') {
                    return Some(v.clone());
                }
            }
        }
    }
    None
}

/// The `file` of a block that is valid TOML by itself.
fn decoded_file(block: &str) -> Option<String> {
    let first = super::values_of(block).into_iter().next()?;
    first.get("file")?.as_str().map(str::to_owned)
}

/// The `[[chapters]]` blocks in order.
pub(crate) fn blocks(src: &str) -> Vec<Block> {
    let tokens = lex(src, 0);
    let headers = headers(src, &tokens);
    headers
        .iter()
        .enumerate()
        .filter(|(_, h)| h.item && h.name == "chapters")
        .map(|(i, h)| {
            let rest = &headers[i + 1..];
            let end = rest
                .iter()
                .find(|n| n.item || n.name != "chapters")
                .map_or(src.len(), |n| n.start);
            let own_end = rest.first().map_or(src.len(), |n| n.start);
            let own: usize = tokens[h.body.min(tokens.len())..]
                .iter()
                .take_while(|t| t.at() < own_end)
                .count();
            let own = &tokens[h.body.min(tokens.len())..][..own];
            Block {
                start: h.start,
                end,
                // as TOML reads it, escapes included; a broken block is searched for the text
                file: decoded_file(&src[h.start..own_end]).or_else(|| string_of(own, "file")),
            }
        })
        .collect()
}

/// The source with a block's text put in at `k` (after the last block, or at the end, when past it).
pub(crate) fn insert(src: &str, blocks: &[Block], k: usize, text: &str) -> String {
    let at = blocks
        .get(k)
        .map(|b| b.start)
        .or_else(|| blocks.last().map(|b| b.end))
        .unwrap_or(src.len());
    let (head, tail) = src.split_at(at);
    let before = if head.is_empty() || head.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    let after = if tail.is_empty() || text.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    format!("{head}{before}{text}{after}{tail}")
}

/// The source with a chapter of `file` added after the last block.
pub(crate) fn append(src: &str, blocks: &[Block], file: &str) -> String {
    let line_end = if src.contains("\r\n") { "\r\n" } else { "\n" };
    let at = blocks.last().map_or(src.len(), |b| b.end);
    let before = &src[..at];
    // the blank line between the blocks: the one the last block ends with, or a new one
    let gap = if before.is_empty() || before.ends_with("\n\n") || before.ends_with("\r\n\r\n") {
        ""
    } else {
        line_end
    };
    let value = toml::Value::String(file.to_owned());
    let closing = if at < src.len() { line_end } else { "" };
    let first_line = if before.is_empty() || before.ends_with('\n') {
        ""
    } else {
        line_end
    };
    format!(
        "{before}{first_line}{gap}[[chapters]]{line_end}file = {value}{line_end}{closing}{}",
        &src[at..]
    )
}
