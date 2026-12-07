//! The prototype editor engine of ADR 0194
//! (docs/adr/0194-evaluate-a-rust-wasm-editor-engine.md).
//!
//! It reads nothing of Aleph: no other module of this crate, no `src-tauri`,
//! no Golem or Git types (ADR 0194 I5). It holds the text, the selection,
//! the highlighting and the layout along the block axis (down in horizontal
//! writing, leftwards in vertical writing). The wrapper in
//! `app/editor/prototype-engine/` draws what `frame` returns.
//!
//! Lines in the render range (the visible range and one screen before and
//! after it) are laid out and measured; the other lines keep an estimate
//! that is never smaller than their measured size. The total size stays as
//! it is until the text changes or the end of the text enters the render
//! range; the difference of a measurement goes to unmeasured lines between
//! it and the visible range, or to a slack after the last line
//! (ADR 0194 I1-I3).

mod highlight;
mod wasm;

#[cfg(test)]
mod tests;

use std::collections::HashMap;

use serde::Serialize;

pub use highlight::{Highlighter, Language, LineState, Span};

/// The advances of characters along a row, and the pitch of rows.
#[derive(Clone, Debug)]
pub struct Metrics {
    pub advances: HashMap<char, f64>,
    pub default_advance: f64,
    pub line_pitch: f64,
}

impl Metrics {
    fn advance(&self, c: char) -> f64 {
        self.advances
            .get(&c)
            .copied()
            .unwrap_or(self.default_advance)
    }

    fn max_advance(&self) -> f64 {
        self.advances
            .values()
            .copied()
            .fold(self.default_advance, f64::max)
    }
}

/// The visible range: `block` along the scroll axis, `inline` along a row.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Viewport {
    pub block: f64,
    pub inline: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Size {
    Estimated(f64),
    Measured(f64),
    /// Measured, but applied at the next scroll by the writer.
    Pending {
        estimate: f64,
        measured: f64,
    },
}

impl Size {
    fn value(self) -> f64 {
        match self {
            Size::Estimated(value) | Size::Measured(value) => value,
            Size::Pending { estimate, .. } => estimate,
        }
    }
}

/// A row of a line, in characters of the line.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Row {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Serialize)]
pub struct FrameLine {
    pub index: usize,
    /// The character offset of the line in the text.
    pub offset: usize,
    pub start: f64,
    pub size: f64,
    pub text: String,
    pub rows: Vec<Row>,
    pub spans: Vec<Span>,
}

#[derive(Debug, Serialize)]
pub struct Frame {
    pub total: f64,
    pub scroll: f64,
    pub first: usize,
    pub last: usize,
    pub lines: Vec<FrameLine>,
}

/// The caret: its line and row, and its position from the start of the
/// text (block) and of the row (inline).
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Caret {
    pub line: usize,
    pub row: usize,
    pub block: f64,
    pub inline: f64,
}

pub struct Engine {
    lines: Vec<String>,
    /// The character offset of each line, and the length of the text last.
    offsets: Vec<usize>,
    sizes: Vec<Size>,
    /// The block position of each line, and the end of the last line last.
    starts: Vec<f64>,
    rows: Vec<Option<Vec<Row>>>,
    tail_slack: f64,
    scroll: f64,
    viewport: Viewport,
    metrics: Metrics,
    highlighter: Highlighter,
    anchor: usize,
    head: usize,
}

fn split_lines(text: &str) -> Vec<String> {
    text.split('\n').map(str::to_owned).collect()
}

/// Greedy wrapping: a row breaks before the character that does not fit.
fn wrap(line: &str, metrics: &Metrics, inline: f64) -> Vec<Row> {
    let (mut rows, mut start, mut used, mut count) = (Vec::new(), 0, 0.0, 0);
    for (i, c) in line.chars().enumerate() {
        let advance = metrics.advance(c);
        if i > start && used + advance > inline {
            rows.push(Row { start, end: i });
            (start, used) = (i, 0.0);
        }
        used += advance;
        count = i + 1;
    }
    rows.push(Row { start, end: count });
    rows
}

/// An upper bound of the size of a line of `chars` characters: every row
/// but the last holds at least floor(inline / widest advance) characters.
fn estimate(chars: usize, metrics: &Metrics, inline: f64) -> f64 {
    let per_row = ((inline / metrics.max_advance()).floor() as usize).max(1);
    (chars.div_ceil(per_row).max(1)) as f64 * metrics.line_pitch
}

impl Engine {
    pub fn open(text: &str, language: Language, metrics: Metrics, viewport: Viewport) -> Self {
        let lines = split_lines(text);
        let sizes = lines
            .iter()
            .map(|line| Size::Estimated(estimate(line.chars().count(), &metrics, viewport.inline)))
            .collect();
        let highlighter = Highlighter::full(language, &lines);
        let mut engine = Engine {
            rows: vec![None; lines.len()],
            offsets: Vec::new(),
            starts: Vec::new(),
            lines,
            sizes,
            tail_slack: 0.0,
            scroll: 0.0,
            viewport,
            metrics,
            highlighter,
            anchor: 0,
            head: 0,
        };
        engine.recompute_from(0);
        engine
    }

    fn recompute_from(&mut self, from: usize) {
        let n = self.lines.len();
        self.offsets.resize(n + 1, 0);
        self.starts.resize(n + 1, 0.0);
        self.offsets.truncate(n + 1);
        self.starts.truncate(n + 1);
        let from = from.min(n);
        let (mut offset, mut start) = if from == 0 {
            (0, 0.0)
        } else {
            (
                self.offsets[from - 1] + self.lines[from - 1].chars().count() + 1,
                self.starts[from - 1] + self.sizes[from - 1].value(),
            )
        };
        for i in from..n {
            self.offsets[i] = offset;
            self.starts[i] = start;
            offset += self.lines[i].chars().count() + 1;
            start += self.sizes[i].value();
        }
        self.offsets[n] = offset - 1;
        self.starts[n] = start;
    }

    pub fn line_count(&self) -> usize {
        self.lines.len()
    }

    pub fn lines(&self) -> &[String] {
        &self.lines
    }

    pub fn char_count(&self) -> usize {
        self.offsets[self.lines.len()]
    }

    pub fn text(&self) -> String {
        self.lines.join("\n")
    }

    pub fn highlighter(&self) -> &Highlighter {
        &self.highlighter
    }

    pub fn total(&self) -> f64 {
        self.starts[self.lines.len()] + self.tail_slack
    }

    pub fn scroll(&self) -> f64 {
        self.scroll
    }

    pub fn viewport(&self) -> Viewport {
        self.viewport
    }

    pub fn line_start(&self, line: usize) -> f64 {
        self.starts[line]
    }

    pub fn line_size(&self, line: usize) -> f64 {
        self.sizes[line].value()
    }

    pub fn is_measured(&self, line: usize) -> bool {
        !matches!(self.sizes[line], Size::Estimated(_))
    }

    /// The line at a block position.
    pub fn line_at(&self, position: f64) -> usize {
        let n = self.lines.len();
        self.starts[..n]
            .partition_point(|start| *start <= position)
            .saturating_sub(1)
    }

    /// The line of a character offset.
    fn line_of(&self, offset: usize) -> usize {
        let n = self.lines.len();
        self.offsets[..n]
            .partition_point(|start| *start <= offset)
            .saturating_sub(1)
    }

    pub fn render_range(&self) -> (f64, f64) {
        (
            self.scroll - self.viewport.block,
            self.scroll + 2.0 * self.viewport.block,
        )
    }

    fn max_scroll(&self) -> f64 {
        (self.total() - self.viewport.block).max(0.0)
    }

    fn lines_in_range(&self) -> (usize, usize) {
        let (low, high) = self.render_range();
        let first = self.line_at(low.max(0.0));
        let last = self.line_at(high).max(first);
        (first, last)
    }

    fn rows_of(&self, line: usize) -> Vec<Row> {
        self.rows[line]
            .clone()
            .unwrap_or_else(|| wrap(&self.lines[line], &self.metrics, self.viewport.inline))
    }

    fn measure(&mut self, line: usize) -> f64 {
        let rows = wrap(&self.lines[line], &self.metrics, self.viewport.inline);
        let size = rows.len() as f64 * self.metrics.line_pitch;
        self.rows[line] = Some(rows);
        size
    }

    /// Replaces the estimate of `line` by its measured size (ADR 0194 I2, I3).
    pub fn replace_estimate(&mut self, line: usize, measured: f64) {
        let Size::Estimated(estimate) = self.sizes[line] else {
            return;
        };
        let difference = estimate - measured;
        let visible = self.line_at(self.scroll);
        if line >= visible {
            self.sizes[line] = Size::Measured(measured);
            self.tail_slack += difference;
        } else if let Some(between) =
            (line + 1..visible).find(|&i| matches!(self.sizes[i], Size::Estimated(_)))
        {
            let Size::Estimated(other) = self.sizes[between] else {
                unreachable!()
            };
            self.sizes[line] = Size::Measured(measured);
            self.sizes[between] = Size::Estimated(other + difference);
        } else {
            self.sizes[line] = Size::Pending { estimate, measured };
        }
        self.recompute_from(line);
    }

    /// The writer scrolls to `to`. Replacements that waited are applied, and
    /// the scroll position keeps the first visible line in place.
    pub fn user_scroll(&mut self, to: f64) {
        self.scroll = to.clamp(0.0, self.max_scroll());
        let visible = self.line_at(self.scroll);
        let pending: Vec<(usize, f64, f64)> = self
            .sizes
            .iter()
            .enumerate()
            .filter_map(|(i, size)| match size {
                Size::Pending { estimate, measured } => Some((i, *estimate, *measured)),
                _ => None,
            })
            .collect();
        let Some(first) = pending.first().map(|(i, _, _)| *i) else {
            return;
        };
        for (line, estimate, measured) in pending {
            let difference = estimate - measured;
            self.sizes[line] = Size::Measured(measured);
            self.tail_slack += difference;
            if line < visible {
                self.scroll -= difference;
            }
        }
        self.recompute_from(first);
        self.scroll = self.scroll.max(0.0);
    }

    /// Lays out the render range and returns the lines to draw.
    pub fn frame(&mut self) -> Frame {
        for _ in 0..256 {
            let (first, last) = self.lines_in_range();
            let unmeasured: Vec<usize> = (first..=last).filter(|&i| !self.is_measured(i)).collect();
            if !unmeasured.is_empty() {
                for line in unmeasured {
                    let size = self.measure(line);
                    self.replace_estimate(line, size);
                }
                continue;
            }
            let end = self.starts[self.lines.len()];
            if end < self.render_range().1
                && (self.tail_slack != 0.0 || self.scroll > self.max_scroll())
            {
                // the end of the text entered the render range
                self.tail_slack = 0.0;
                self.scroll = self.scroll.min(self.max_scroll());
                continue;
            }
            break;
        }
        let (first, last) = self.lines_in_range();
        let lines = (first..=last)
            .map(|i| FrameLine {
                index: i,
                offset: self.offsets[i],
                start: self.starts[i],
                size: self.sizes[i].value(),
                text: self.lines[i].clone(),
                rows: self.rows_of(i),
                spans: self.highlighter.spans(i).to_vec(),
            })
            .collect();
        Frame {
            total: self.total(),
            scroll: self.scroll,
            first,
            last,
            lines,
        }
    }

    // ------------------------------------------------------------ editing

    pub fn selection(&self) -> (usize, usize) {
        (self.anchor, self.head)
    }

    pub fn select(&mut self, anchor: usize, head: usize) {
        let length = self.char_count();
        (self.anchor, self.head) = (anchor.min(length), head.min(length));
    }

    fn locate(&self, offset: usize) -> (usize, usize) {
        let line = self.line_of(offset);
        (line, offset - self.offsets[line])
    }

    pub fn caret(&self) -> Caret {
        self.caret_at(self.head)
    }

    fn caret_at(&self, offset: usize) -> Caret {
        let (line, column) = self.locate(offset);
        let rows = self.rows_of(line);
        let row = rows
            .iter()
            .rposition(|row| row.start <= column)
            .unwrap_or(0);
        let inline = self.lines[line]
            .chars()
            .skip(rows[row].start)
            .take(column - rows[row].start)
            .map(|c| self.metrics.advance(c))
            .sum();
        Caret {
            line,
            row,
            block: self.starts[line] + row as f64 * self.metrics.line_pitch,
            inline,
        }
    }

    /// The character offset at a block and an inline position.
    pub fn hit(&self, block: f64, inline: f64) -> usize {
        let line = self.line_at(block);
        let rows = self.rows_of(line);
        let row = (((block - self.starts[line]) / self.metrics.line_pitch)
            .floor()
            .max(0.0) as usize)
            .min(rows.len() - 1);
        self.offsets[line] + self.column_in_row(line, rows[row], inline)
    }

    fn column_in_row(&self, line: usize, row: Row, inline: f64) -> usize {
        let mut used = 0.0;
        for (i, c) in self.lines[line]
            .chars()
            .enumerate()
            .skip(row.start)
            .take(row.end - row.start)
        {
            let advance = self.metrics.advance(c);
            if used + advance / 2.0 > inline {
                return i;
            }
            used += advance;
        }
        row.end
    }

    /// Replaces the characters `from..to` with `text`. The edited lines are
    /// measured again, and the caret row keeps its place on the screen.
    pub fn replace(&mut self, from: usize, to: usize, text: &str) {
        let length = self.char_count();
        let (from, to) = (from.min(to).min(length), from.max(to).min(length));
        let screen = self.caret().block - self.scroll;
        let (first, start_column) = self.locate(from);
        let (last, end_column) = self.locate(to);
        let before: String = self.lines[first].chars().take(start_column).collect();
        let after: String = self.lines[last].chars().skip(end_column).collect();
        let new_lines = split_lines(&(before + text + &after));
        let inserted = new_lines.len();
        let removed = last - first + 1;
        self.lines.splice(first..=last, new_lines);
        let rows: Vec<Vec<Row>> = self.lines[first..first + inserted]
            .iter()
            .map(|line| wrap(line, &self.metrics, self.viewport.inline))
            .collect();
        let pitch = self.metrics.line_pitch;
        self.sizes.splice(
            first..=last,
            rows.iter()
                .map(|rows| Size::Measured(rows.len() as f64 * pitch)),
        );
        self.rows.splice(first..=last, rows.into_iter().map(Some));
        self.highlighter
            .update(&self.lines, first, removed, inserted);
        self.recompute_from(first);
        let caret = from + text.chars().count();
        (self.anchor, self.head) = (caret, caret);
        self.scroll = (self.caret().block - screen).clamp(0.0, self.max_scroll());
    }

    pub fn insert(&mut self, text: &str) {
        let (anchor, head) = self.selection();
        self.replace(anchor, head, text);
    }

    pub fn delete(&mut self, forward: bool) {
        let (anchor, head) = self.selection();
        if anchor != head {
            self.replace(anchor, head, "");
        } else if forward {
            self.replace(head, head + 1, "");
        } else if head > 0 {
            self.replace(head - 1, head, "");
        }
    }

    pub fn move_caret(&mut self, direction: Direction, extend: bool) {
        let head = match direction {
            Direction::Backward => self.head.saturating_sub(1),
            Direction::Forward => (self.head + 1).min(self.char_count()),
            Direction::Previous | Direction::Next => {
                self.vertical_target(direction == Direction::Next)
            }
        };
        self.anchor = if extend { self.anchor } else { head };
        self.head = head;
    }

    fn vertical_target(&self, next: bool) -> usize {
        let caret = self.caret();
        let rows = self.rows_of(caret.line);
        let (line, row) = match (next, caret.row) {
            (true, row) if row + 1 < rows.len() => (caret.line, rows[row + 1]),
            (true, _) if caret.line + 1 < self.lines.len() => {
                (caret.line + 1, self.rows_of(caret.line + 1)[0])
            }
            (false, row) if row > 0 => (caret.line, rows[row - 1]),
            (false, _) if caret.line > 0 => {
                let rows = self.rows_of(caret.line - 1);
                (caret.line - 1, rows[rows.len() - 1])
            }
            _ => return self.head,
        };
        self.offsets[line] + self.column_in_row(line, row, caret.inline)
    }

    /// Page down or up: scrolls by the visible range and keeps the caret at
    /// the same place on the screen.
    pub fn page(&mut self, forward: bool) {
        let caret = self.caret();
        let screen = caret.block - self.scroll;
        let delta = if forward {
            self.viewport.block
        } else {
            -self.viewport.block
        };
        self.user_scroll(self.scroll + delta);
        self.frame();
        let head = self.hit(self.scroll + screen, caret.inline);
        (self.anchor, self.head) = (head, head);
    }

    pub fn set_viewport(&mut self, viewport: Viewport) {
        if viewport == self.viewport {
            return;
        }
        let text = self.text();
        let (anchor, head, scroll) = (self.anchor, self.head, self.scroll);
        let language = self.highlighter.language();
        *self = Engine::open(&text, language, self.metrics.clone(), viewport);
        self.select(anchor, head);
        self.user_scroll(scroll);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Backward,
    Forward,
    Previous,
    Next,
}
