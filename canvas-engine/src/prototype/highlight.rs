//! The hand-written highlighting of Markdown and Golem (ADR 0194, stage one
//! decided that tree-sitter does not work; see docs/research).
//!
//! Each line is lexed from the state at its start. An edit lexes again from
//! the first changed line and stops at the first line after the change whose
//! start state is the one it had before, so only the changed block is lexed
//! again (ADR 0194 I4). The class names are the captures of the
//! `highlights.scm` of tree-sitter-markdown and tree-sitter-golem.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Language {
    Markdown,
    Golem,
}

/// A highlighted range of a line, in characters.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Span {
    pub start: usize,
    pub end: usize,
    pub class: &'static str,
}

/// The state at the start of a line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineState {
    Normal,
    MarkdownFence { mark: char, length: usize },
    GolemFence { indent: usize },
    GolemComment,
}

pub struct Highlighter {
    language: Language,
    states: Vec<LineState>,
    spans: Vec<Vec<Span>>,
}

impl Highlighter {
    pub fn full(language: Language, lines: &[String]) -> Self {
        let (states, spans) = lines
            .iter()
            .scan(LineState::Normal, |state, line| {
                let start = *state;
                let (spans, next) = lex(language, line, start);
                *state = next;
                Some((start, spans))
            })
            .unzip();
        Highlighter {
            language,
            states,
            spans,
        }
    }

    /// Lines `first..first + removed` were replaced by `inserted` lines,
    /// already in `lines`. Returns how many lines were lexed again.
    pub fn update(
        &mut self,
        lines: &[String],
        first: usize,
        removed: usize,
        inserted: usize,
    ) -> usize {
        let start = self.states[first];
        self.states.splice(
            first..first + removed,
            std::iter::repeat_n(LineState::Normal, inserted),
        );
        self.spans.splice(
            first..first + removed,
            std::iter::repeat_n(Vec::new(), inserted),
        );
        let (mut state, mut line, mut lexed) = (start, first, 0);
        loop {
            let (spans, next) = lex(self.language, &lines[line], state);
            self.states[line] = state;
            self.spans[line] = spans;
            lexed += 1;
            line += 1;
            if line >= lines.len() || (line >= first + inserted && self.states[line] == next) {
                return lexed;
            }
            state = next;
        }
    }

    pub fn language(&self) -> Language {
        self.language
    }

    pub fn spans(&self, line: usize) -> &[Span] {
        &self.spans[line]
    }

    pub fn spans_all(&self) -> &[Vec<Span>] {
        &self.spans
    }

    pub fn states(&self) -> &[LineState] {
        &self.states
    }
}

pub fn lex(language: Language, line: &str, state: LineState) -> (Vec<Span>, LineState) {
    let chars: Vec<char> = line.chars().collect();
    let mut spans = Vec::new();
    let next = match language {
        Language::Markdown => markdown::line(&chars, state, &mut spans),
        Language::Golem => golem::line(&chars, state, &mut spans),
    };
    (spans, next)
}

fn push(spans: &mut Vec<Span>, start: usize, end: usize, class: &'static str) {
    if start < end {
        spans.push(Span { start, end, class });
    }
}

fn indent(chars: &[char]) -> usize {
    chars
        .iter()
        .take_while(|c| **c == ' ' || **c == '\t')
        .count()
}

fn run(chars: &[char], at: usize, c: char) -> usize {
    chars[at.min(chars.len())..]
        .iter()
        .take_while(|x| **x == c)
        .count()
}

fn starts_with(chars: &[char], at: usize, pattern: &str) -> bool {
    let mut i = at;
    pattern.chars().all(|p| {
        let ok = chars.get(i) == Some(&p);
        i += 1;
        ok
    })
}

fn find(chars: &[char], from: usize, pattern: &str) -> Option<usize> {
    (from..chars.len()).find(|&i| starts_with(chars, i, pattern))
}

fn blank(chars: &[char]) -> bool {
    chars.iter().all(|c| c.is_whitespace())
}

mod markdown {
    use super::*;

    pub fn line(chars: &[char], state: LineState, spans: &mut Vec<Span>) -> LineState {
        let n = chars.len();
        let at = indent(chars);
        if let LineState::MarkdownFence { mark, length } = state {
            let closing = run(chars, at, mark);
            if at < 4 && closing >= length && blank(&chars[at + closing..]) {
                push(spans, at, at + closing, "punctuation.delimiter");
                return LineState::Normal;
            }
            push(spans, 0, n, "markup.raw.block");
            return state;
        }
        if at >= 4 || at >= n {
            return LineState::Normal;
        }
        let first = chars[at];
        if first == '`' || first == '~' {
            let length = run(chars, at, first);
            let info = &chars[at + length..];
            if length >= 3 && !(first == '`' && info.contains(&'`')) {
                push(spans, at, at + length, "punctuation.delimiter");
                let label = at + length + indent(info);
                push(spans, label, n, "label");
                return LineState::MarkdownFence {
                    mark: first,
                    length,
                };
            }
        }
        if first == '#' {
            let level = run(chars, at, '#');
            if level <= 6 && (at + level == n || chars[at + level] == ' ') {
                push(spans, at, at + level, "punctuation.special");
                push(spans, at + level, n, "markup.heading");
                return LineState::Normal;
            }
        }
        if matches!(first, '-' | '*' | '_') {
            let marks = chars[at..].iter().filter(|c| **c == first).count();
            if marks >= 3 && chars[at..].iter().all(|c| *c == first || *c == ' ') {
                push(spans, at, n, "punctuation.special");
                return LineState::Normal;
            }
        }
        let mut from = at;
        if first == '>' {
            push(spans, at, at + 1, "punctuation.special");
            from = at + 1;
        } else if matches!(first, '-' | '*' | '+') && chars.get(at + 1) == Some(&' ') {
            push(spans, at, at + 1, "markup.list");
            from = at + 2;
        } else if first.is_ascii_digit() {
            let digits = chars[at..]
                .iter()
                .take_while(|c| c.is_ascii_digit())
                .count();
            if matches!(chars.get(at + digits), Some('.' | ')'))
                && chars.get(at + digits + 1) == Some(&' ')
            {
                push(spans, at, at + digits + 1, "markup.list");
                from = at + digits + 2;
            }
        }
        inline(chars, from, spans);
        LineState::Normal
    }

    fn inline(chars: &[char], from: usize, spans: &mut Vec<Span>) {
        let n = chars.len();
        let mut i = from;
        while i < n {
            let c = chars[i];
            if c == '\\' && i + 1 < n && chars[i + 1].is_ascii_punctuation() {
                push(spans, i, i + 2, "string.escape");
                i += 2;
            } else if c == '`' {
                let length = run(chars, i, '`');
                let close = (i + length..n)
                    .find(|&j| run(chars, j, '`') == length && (j == 0 || chars[j - 1] != '`'));
                match close {
                    Some(j) => {
                        push(spans, i, j + length, "markup.raw");
                        i = j + length;
                    }
                    None => i += length,
                }
            } else if c == '*' || c == '_' {
                let length = run(chars, i, c).min(2);
                let pattern: String = std::iter::repeat_n(c, length).collect();
                match find(chars, i + length + 1, &pattern) {
                    Some(j) => {
                        let class = if length == 2 {
                            "markup.strong"
                        } else {
                            "markup.italic"
                        };
                        push(spans, i, j + length, class);
                        i = j + length;
                    }
                    None => i += run(chars, i, c),
                }
            } else if c == '[' {
                let link = find(chars, i + 1, "](")
                    .and_then(|close| find(chars, close + 2, ")").map(|end| (close, end)));
                match link {
                    Some((close, end)) => {
                        push(spans, i + 1, close, "markup.link.label");
                        push(spans, close + 2, end, "markup.link.url");
                        i = end + 1;
                    }
                    None => i += 1,
                }
            } else {
                i += 1;
            }
        }
    }
}

mod golem {
    use super::*;

    pub fn line(chars: &[char], state: LineState, spans: &mut Vec<Span>) -> LineState {
        let n = chars.len();
        match state {
            LineState::GolemComment => {
                if blank(chars) {
                    return LineState::Normal;
                }
                match find(chars, 0, "%%") {
                    Some(end) => {
                        push(spans, 0, end + 2, "comment");
                        inline(chars, end + 2, spans, None)
                    }
                    None => {
                        push(spans, 0, n, "comment");
                        LineState::GolemComment
                    }
                }
            }
            LineState::GolemFence { indent: fence } => {
                let at = indent(chars);
                if at == fence && starts_with(chars, at, "```") && blank(&chars[at + 3..]) {
                    push(spans, at, at + 3, "keyword");
                    LineState::Normal
                } else {
                    state
                }
            }
            _ => block(chars, spans),
        }
    }

    fn block(chars: &[char], spans: &mut Vec<Span>) -> LineState {
        let n = chars.len();
        let at = indent(chars);
        if at >= n {
            return LineState::Normal;
        }
        if starts_with(chars, at, "```") {
            push(spans, at, at + 3, "keyword");
            push(spans, at + 3, n, "type");
            return LineState::GolemFence { indent: at };
        }
        let first = chars[at];
        if first == '#' {
            let level = run(chars, at, '#');
            if level <= 6 && chars.get(at + level) == Some(&' ') {
                push(spans, at, at + level, "keyword");
                return inline(chars, at + level, spans, Some("module"));
            }
        }
        if first == '@' && chars.get(at + 1).is_some_and(|c| c.is_ascii_lowercase()) {
            let end = name_end(chars, at + 1);
            push(spans, at, end, "attribute");
            let (end, state) = arguments(chars, end, spans);
            return match state {
                LineState::Normal => inline(chars, end, spans, None),
                other => other,
            };
        }
        if matches!(first, '-' | '+') && chars.get(at + 1) == Some(&' ') {
            push(spans, at, at + 1, "keyword");
            return inline(chars, at + 1, spans, None);
        }
        if starts_with(chars, at, "=:") {
            push(spans, at, at + 2, "keyword");
            return inline(chars, at + 2, spans, None);
        }
        if first == '=' && chars.get(at + 1) == Some(&' ') {
            push(spans, at, at + 1, "keyword");
            return inline(chars, at + 1, spans, None);
        }
        if first == '|' {
            return table(chars, at, spans);
        }
        inline(chars, at, spans, None)
    }

    fn table(chars: &[char], from: usize, spans: &mut Vec<Span>) -> LineState {
        let mut i = from;
        while i < chars.len() {
            if chars[i] == '|' {
                push(spans, i, i + 1, "operator");
                i += 1;
            } else {
                let end = (i..chars.len())
                    .find(|&j| chars[j] == '|')
                    .unwrap_or(chars.len());
                let cell: Vec<char> = chars[..end].to_vec();
                let state = inline(&cell, i, spans, None);
                if state != LineState::Normal {
                    return state;
                }
                i = end;
            }
        }
        LineState::Normal
    }

    fn name_end(chars: &[char], from: usize) -> usize {
        (from..chars.len())
            .find(|&i| {
                !(chars[i].is_ascii_lowercase()
                    || chars[i].is_ascii_digit()
                    || chars[i] == '-'
                    || chars[i] == '.')
            })
            .unwrap_or(chars.len())
    }

    /// Text and inline elements from `from` to the end of the line. Returns
    /// the state at the start of the next line.
    fn inline(
        chars: &[char],
        from: usize,
        spans: &mut Vec<Span>,
        text: Option<&'static str>,
    ) -> LineState {
        let n = chars.len();
        let (mut i, mut text_start) = (from, from);
        let flush = |spans: &mut Vec<Span>, start: usize, end: usize| {
            if let Some(class) = text {
                push(spans, start, end, class);
            }
        };
        while i < n {
            let special = element(chars, i, spans);
            match special {
                Element::None => i += 1,
                Element::At(start, end) => {
                    flush(spans, text_start, start);
                    i = end;
                    text_start = end;
                }
                Element::Open(start) => {
                    flush(spans, text_start, start);
                    return LineState::GolemComment;
                }
            }
        }
        flush(spans, text_start, n);
        LineState::Normal
    }

    enum Element {
        None,
        At(usize, usize),
        /// A comment that goes on to the next line.
        Open(usize),
    }

    fn element(chars: &[char], i: usize, spans: &mut Vec<Span>) -> Element {
        let n = chars.len();
        if starts_with(chars, i, "%%") {
            return match find(chars, i + 2, "%%") {
                Some(end) => {
                    push(spans, i, end + 2, "comment");
                    Element::At(i, end + 2)
                }
                None => {
                    push(spans, i, n, "comment");
                    Element::Open(i)
                }
            };
        }
        if chars[i] == '\\' && i + 1 < n {
            push(spans, i, i + 2, "string.escape");
            return Element::At(i, i + 2);
        }
        if starts_with(chars, i, "##") {
            let body = (i + 2..n)
                .find(|&j| matches!(chars[j], '#' | '[' | ']' | '|' | '\\'))
                .unwrap_or(n);
            if body > i + 2 {
                push(spans, i, i + 2, "operator");
                push(spans, i + 2, body, "number");
                let end = if starts_with(chars, body, "##") {
                    push(spans, body, body + 2, "operator");
                    body + 2
                } else {
                    body
                };
                return Element::At(i, end);
            }
        }
        if starts_with(chars, i, "[=") {
            push(spans, i, i + 2, "keyword");
            let end = (i + 2..n).find(|&j| chars[j] == ']').map_or(n, |j| j + 1);
            return Element::At(i, end);
        }
        if chars[i] == '[' && chars.get(i + 1).is_some_and(|c| c.is_ascii_lowercase()) {
            let name = name_end(chars, i + 1);
            push(spans, i + 1, name, "function");
            let (end, state) = arguments(chars, name, spans);
            return match state {
                LineState::GolemComment => Element::Open(i),
                _ => Element::At(i, end),
            };
        }
        Element::None
    }

    /// The arguments and prose slots of a command, to its closing ] or the
    /// end of the line.
    fn arguments(chars: &[char], from: usize, spans: &mut Vec<Span>) -> (usize, LineState) {
        let n = chars.len();
        let mut i = from;
        while i < n {
            let c = chars[i];
            if c == ']' {
                return (i + 1, LineState::Normal);
            }
            if c == ' ' || c == '\t' || c == '=' {
                i += 1;
            } else if c == ':' {
                i += 1;
                while i < n && chars[i] != ']' {
                    if chars[i] == '|' {
                        push(spans, i, i + 1, "operator");
                        i += 1;
                        continue;
                    }
                    match element(chars, i, spans) {
                        Element::None => i += 1,
                        Element::At(_, end) => i = end,
                        Element::Open(_) => return (n, LineState::GolemComment),
                    }
                }
            } else if c == '"' {
                let end = (i + 1..n)
                    .find(|&j| chars[j] == '"' && chars[j - 1] != '\\')
                    .map_or(n, |j| j + 1);
                push(spans, i, end, "string");
                i = end;
            } else if c == '[' {
                match element(chars, i, spans) {
                    Element::None => i += 1,
                    Element::At(_, end) => i = end,
                    Element::Open(_) => return (n, LineState::GolemComment),
                }
            } else {
                let end = (i..n)
                    .find(|&j| {
                        matches!(
                            chars[j],
                            ' ' | '\t' | ']' | ':' | '|' | '=' | '[' | '"' | '\\'
                        )
                    })
                    .unwrap_or(n);
                let end = end.max(i + 1);
                let class = if chars.get(end) == Some(&'=') {
                    "variable.parameter"
                } else {
                    "string"
                };
                push(spans, i, end, class);
                i = end;
            }
        }
        (n, LineState::Normal)
    }
}
