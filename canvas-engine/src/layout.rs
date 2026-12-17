use std::collections::HashMap;
use std::ops::Range;

#[cfg(any(feature = "prototype", test))]
use serde::{Deserialize, Serialize};
use unicode_segmentation::UnicodeSegmentation;

use crate::Selection;

const CELL: f32 = 24.0;
const STEP: f32 = 34.0;
pub(crate) const PAD: f32 = 24.0;
pub(crate) const GUTTER: f32 = 64.0;

#[derive(Clone, Copy)]
#[cfg_attr(any(feature = "prototype", test), derive(Deserialize))]
pub(crate) struct Options {
    pub(crate) vertical: bool,
    pub(crate) inline_limit: f32,
    pub(crate) horizontal_reference_width: Option<f32>,
    pub(crate) strict: bool,
    pub(crate) hanging: bool,
    pub(crate) font_size: f32,
    pub(crate) line_step: f32,
    #[cfg_attr(any(feature = "prototype", test), serde(default))]
    pub(crate) block_tail: f32,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            vertical: true,
            inline_limit: CELL * 7.0,
            horizontal_reference_width: None,
            strict: true,
            hanging: false,
            font_size: CELL,
            line_step: STEP,
            block_tail: 0.0,
        }
    }
}

impl Options {
    pub(crate) fn horizontal_origin(&self, viewport_width: f32) -> f32 {
        GUTTER
            + self.horizontal_reference_width.map_or(0.0, |reference| {
                ((viewport_width - reference) / 2.0).max(0.0)
            })
    }
}

/// The widths set by position in place of the measured ones: the styled advances, and the gaps
/// (docs/adr/0277), a width before a position's character that is no character of the text.
#[derive(Clone, Copy)]
pub(crate) struct Spacing<'a> {
    pub(crate) advances: &'a HashMap<usize, f32>,
    pub(crate) gaps: &'a HashMap<usize, f32>,
}

impl Spacing<'_> {
    fn gap(&self, offset: usize) -> f32 {
        self.gaps
            .get(&offset)
            .copied()
            .filter(|width| width.is_finite() && *width > 0.0)
            .unwrap_or(0.0)
    }
}

#[derive(Clone, Copy)]
struct Unit<'a> {
    text: &'a str,
    byte: usize,
    start: usize,
    advance: f32,
    sideways: bool,
    /// The gap before the character (docs/adr/0277).
    gap: f32,
}

#[derive(Clone)]
#[cfg_attr(any(feature = "prototype", test), derive(Serialize))]
pub(crate) struct Glyph {
    bytes: Range<usize>,
    pub(crate) offset: usize,
    at: f32,
    advance: f32,
    sideways: bool,
}

#[cfg_attr(any(feature = "prototype", test), derive(Serialize))]
pub(crate) struct Line {
    pub(crate) stops: Vec<(f32, usize)>,
    glyphs: Vec<Glyph>,
    block: f32,
    /// The gaps on the line, by the position they stand before, after the stop of that position (docs/adr/0277).
    gaps: Vec<(usize, f32)>,
}

impl Line {
    fn gap(&self, offset: usize) -> f32 {
        self.gaps
            .iter()
            .find(|gap| gap.0 == offset)
            .map_or(0.0, |gap| gap.1)
    }
}

#[derive(Clone, Copy)]
#[cfg_attr(
    any(feature = "prototype", test),
    derive(Serialize),
    serde(rename_all = "camelCase")
)]
pub(crate) struct Point {
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) offset: usize,
}

#[cfg_attr(any(feature = "prototype", test), derive(Serialize))]
pub(crate) struct Rect {
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) width: f32,
    pub(crate) height: f32,
}

#[cfg_attr(any(feature = "prototype", test), derive(Serialize))]
pub(crate) struct DrawGlyph<'a> {
    pub(crate) text: &'a str,
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) sideways: bool,
    pub(crate) offset: usize,
}

#[cfg_attr(any(feature = "prototype", test), derive(Serialize))]
pub(crate) struct DrawLine<'a> {
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) stops: Vec<Point>,
    pub(crate) glyphs: Vec<DrawGlyph<'a>>,
}

#[derive(Clone, Copy)]
#[cfg_attr(any(feature = "prototype", test), derive(Deserialize))]
pub(crate) struct Viewport {
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) width: f32,
    pub(crate) height: f32,
    pub(crate) affinity: Option<f32>,
    #[cfg_attr(any(feature = "prototype", test), serde(default))]
    pub(crate) overlay_only: bool,
    pub(crate) from_right: Option<f32>,
}

#[cfg_attr(
    any(feature = "prototype", test),
    derive(Serialize),
    serde(rename_all = "camelCase")
)]
pub(crate) struct Frame<'a> {
    pub(crate) vertical: bool,
    pub(crate) total_lines: usize,
    pub(crate) lines: Vec<DrawLine<'a>>,
    pub(crate) selection_rects: Vec<Rect>,
    pub(crate) caret: Option<Point>,
    pub(crate) width: f32,
    pub(crate) height: f32,
    pub(crate) scroll_x: Option<f32>,
    pub(crate) scroll_y: Option<f32>,
    pub(crate) measured_segments: Option<usize>,
}

impl Frame<'_> {
    pub(crate) fn translate(&mut self, dx: f32, dy: f32, offset: usize) {
        let point_at = |point: &mut Point| {
            point.x += dx;
            point.y += dy;
            point.offset += offset;
        };
        for line in &mut self.lines {
            line.x += dx;
            line.y += dy;
            line.stops.iter_mut().for_each(point_at);
            for glyph in &mut line.glyphs {
                glyph.x += dx;
                glyph.y += dy;
                glyph.offset += offset;
            }
        }
        for rect in &mut self.selection_rects {
            rect.x += dx;
            rect.y += dy;
        }
        if let Some(point) = &mut self.caret {
            point_at(point);
        }
    }
}

pub(crate) struct Layout {
    text: String,
    pub(crate) lines: Vec<Line>,
    boundaries: Vec<(usize, usize)>,
    options: Options,
    longest: f32,
    block: f32,
}

impl Layout {
    #[cfg(test)]
    pub(crate) fn new(text: &str, options: Options, widths: &HashMap<String, f32>) -> Self {
        let none = HashMap::new();
        let spacing = Spacing {
            advances: &none,
            gaps: &none,
        };
        Self::with_advances(text, options, widths, (spacing, 0))
    }

    pub(crate) fn with_advances(
        text: &str,
        options: Options,
        widths: &HashMap<String, f32>,
        (spacing, origin): (Spacing<'_>, usize),
    ) -> Self {
        let mut layout = Self {
            text: text.to_owned(),
            lines: Vec::new(),
            boundaries: Vec::new(),
            options,
            longest: 0.0,
            block: PAD,
        };
        let mut units = Vec::new();
        let mut utf16 = 0;
        for (byte, grapheme) in text.grapheme_indices(true) {
            layout.boundaries.push((utf16, byte));
            if grapheme.contains(['\r', '\n']) {
                layout.paragraph(&units, utf16, spacing.gap(origin + utf16));
                units.clear();
            } else {
                let sideways = options.vertical && rotate(grapheme);
                let measured = spacing
                    .advances
                    .get(&(origin + utf16))
                    .or_else(|| widths.get(grapheme))
                    .copied()
                    .unwrap_or(options.font_size);
                let advance = if grapheme == "\t" {
                    options.font_size * 2.0
                } else if options.vertical && !sideways {
                    options.font_size
                } else {
                    measured.max(0.01)
                };
                units.push(Unit {
                    text: grapheme,
                    byte,
                    start: utf16,
                    advance,
                    sideways,
                    gap: spacing.gap(origin + utf16),
                });
            }
            utf16 += grapheme.encode_utf16().count();
        }
        layout.boundaries.push((utf16, text.len()));
        layout.paragraph(&units, utf16, spacing.gap(origin + utf16));
        layout
    }

    /// Lays out a paragraph; `trailing` is the gap at its end, after its last character (docs/adr/0277).
    fn paragraph(&mut self, units: &[Unit<'_>], end: usize, trailing: f32) {
        if units.is_empty() {
            self.add_line(&[], end, trailing);
            return;
        }
        let mut remaining = units;
        while !remaining.is_empty() {
            let mut advance = 0.0;
            let mut count = remaining
                .iter()
                .take_while(|unit| {
                    advance += unit.gap + unit.advance;
                    advance <= self.options.inline_limit
                })
                .count()
                .max(1);

            if let Some(next) = remaining.get(count) {
                if self.options.hanging && matches!(next.text, "。" | "、" | "．" | "，") {
                    count += 1;
                } else {
                    let fit = count;
                    while count > 1
                        && (bad_start(remaining[count].text, self.options.strict)
                            || bad_end(remaining[count - 1].text))
                    {
                        count -= 1;
                    }
                    if bad_start(remaining[count].text, self.options.strict)
                        || bad_end(remaining[count - 1].text)
                    {
                        count = fit;
                    }
                }
            }
            let boundary = remaining.get(count).map_or(end, |unit| unit.start);
            let last = count >= remaining.len();
            self.add_line(
                &remaining[..count],
                boundary,
                if last { trailing } else { 0.0 },
            );
            remaining = &remaining[count..];
        }
    }

    fn add_line(&mut self, units: &[Unit<'_>], end: usize, trailing: f32) {
        let mut advance = 0.0;
        let mut stops = Vec::with_capacity(units.len() + 1);
        let mut glyphs = Vec::with_capacity(units.len());
        let mut gaps = Vec::new();
        for unit in units {
            stops.push((advance, unit.start));
            // the caret stops before the gap, never inside it (docs/adr/0277 I7)
            if unit.gap > 0.0 {
                gaps.push((unit.start, unit.gap));
                advance += unit.gap;
            }
            if unit.text != "\t" {
                glyphs.push(Glyph {
                    bytes: unit.byte..unit.byte + unit.text.len(),
                    offset: unit.start,
                    at: advance,
                    advance: unit.advance,
                    sideways: unit.sideways,
                });
            }
            advance += unit.advance;
        }
        stops.push((advance, end));
        if trailing > 0.0 {
            gaps.push((end, trailing));
            advance += trailing;
        }
        self.longest = self.longest.max(advance);
        let block = self.block;
        self.block += self.options.line_step;
        self.lines.push(Line {
            stops,
            glyphs,
            block,
            gaps,
        });
    }

    pub(crate) fn byte_at(&self, offset: usize) -> Option<usize> {
        self.boundaries
            .binary_search_by_key(&offset, |b| b.0)
            .ok()
            .map(|index| self.boundaries[index].1)
    }

    pub(crate) fn snap(&self, offset: usize) -> usize {
        let index = self.boundaries.partition_point(|b| b.0 <= offset);
        self.boundaries[index.saturating_sub(1)].0
    }

    pub(crate) fn previous(&self, offset: usize) -> usize {
        let index = self.boundaries.partition_point(|b| b.0 < offset);
        self.boundaries[index.saturating_sub(1)].0
    }

    pub(crate) fn extent(&self, viewport_width: f32, viewport_height: f32) -> (f32, f32) {
        let block_extent = self.block + self.options.block_tail;
        let inline_extent = self.longest + PAD;
        if self.options.vertical {
            (
                viewport_width.max(block_extent),
                viewport_height.max(inline_extent + GUTTER),
            )
        } else {
            (
                viewport_width.max(inline_extent + self.options.horizontal_origin(viewport_width)),
                viewport_height.max(block_extent),
            )
        }
    }

    #[cfg(test)]
    pub(crate) fn point(&self, line: &Line, advance: f32) -> (f32, f32) {
        self.coordinates(line, advance, 560.0)
    }

    fn coordinates(&self, line: &Line, advance: f32, viewport_width: f32) -> (f32, f32) {
        if self.options.vertical {
            (
                self.extent(viewport_width, 0.0).0 - line.block,
                advance + GUTTER,
            )
        } else {
            (
                advance + self.options.horizontal_origin(viewport_width),
                line.block,
            )
        }
    }

    #[cfg(test)]
    pub(crate) fn hit_test(&self, x: f32, y: f32) -> usize {
        self.hit(x, y, 560.0)
    }

    pub(crate) fn point_at_offset(&self, offset: usize, width: f32) -> Option<Point> {
        let i = self
            .lines
            .partition_point(|line| line.stops[0].1 <= offset)
            .checked_sub(1)?;
        let line = &self.lines[i];
        let advance = line
            .stops
            .binary_search_by_key(&offset, |stop| stop.1)
            .ok()
            .map(|i| line.stops[i].0)?;
        let (x, y) = self.coordinates(line, advance, width);
        Some(Point { x, y, offset })
    }

    pub(crate) fn hit(&self, x: f32, y: f32, viewport_width: f32) -> usize {
        let (block, inline) = if self.options.vertical {
            (self.extent(viewport_width, 0.0).0 - x, y - GUTTER)
        } else {
            (y, x - self.options.horizontal_origin(viewport_width))
        };
        let next_line = self.lines.partition_point(|line| line.block < block);
        let previous_line = &self.lines[next_line.saturating_sub(1)];
        let line = self
            .lines
            .get(next_line)
            .filter(|next| (next.block - block).abs() < (previous_line.block - block).abs())
            .unwrap_or(previous_line);
        // A stop with a gap after it spans the gap: a point in the gap is that stop's (docs/adr/0277 I7).
        let distance = |&(at, offset): &(f32, usize)| {
            let end = at + line.gap(offset);
            if inline < at {
                at - inline
            } else {
                (inline - end).max(0.0)
            }
        };
        line.stops
            .iter()
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))
            .map_or(0, |stop| stop.1)
    }

    fn block_range(&self, x: f32, y: f32, w: f32, h: f32) -> Range<usize> {
        let (start, end) = if self.options.vertical {
            let right = self.extent(w, h).0;
            (right - x - w, right - x)
        } else {
            (y, y + h)
        };
        self.lines
            .partition_point(|line| line.block < start - self.options.line_step * 2.0)
            ..self
                .lines
                .partition_point(|line| line.block <= end + self.options.line_step * 2.0)
    }

    pub(crate) fn frame(&self, view: Viewport, selection: Selection) -> Frame<'_> {
        let Viewport {
            x,
            y,
            width: w,
            height: h,
            affinity,
            overlay_only,
            from_right: _,
        } = view;
        let (width, height) = self.extent(w, h);
        let selected = selection.ordered();
        let mut selection_rects = Vec::new();
        let mut caret: Option<Point> = None;
        let vertical = self.options.vertical;
        let band = self.options.font_size + 2.0;
        let lines = self.lines[self.block_range(x, y, w, h)]
            .iter()
            .filter_map(|line| {
                let point = |(advance, offset)| {
                    let (x, y) = self.coordinates(line, advance, w);
                    Point { x, y, offset }
                };
                let stops = &line.stops;
                if let Ok(index) = stops.binary_search_by_key(&selection.head, |stop| stop.1) {
                    let p = point(stops[index]);
                    let distance = |q: Point| {
                        affinity.map_or(0.0, |axis| {
                            ((if vertical { q.x } else { q.y }) - axis).abs()
                        })
                    };
                    if caret.is_none_or(|current| distance(p) <= distance(current)) {
                        caret = Some(p);
                    }
                }
                if !selected.is_empty() {
                    let a = stops.partition_point(|stop| stop.1 < selected.start);
                    let b = stops.partition_point(|stop| stop.1 <= selected.end);
                    if b > a + 1 {
                        let start = point(stops[a]);
                        let end = point(stops[b - 1]);
                        selection_rects.push(if vertical {
                            Rect {
                                x: start.x - band / 2.0,
                                y: start.y,
                                width: band,
                                height: end.y - start.y,
                            }
                        } else {
                            Rect {
                                x: start.x,
                                y: start.y - band / 2.0,
                                width: end.x - start.x,
                                height: band,
                            }
                        });
                    }
                }
                if overlay_only {
                    return None;
                }
                let glyphs = line
                    .glyphs
                    .iter()
                    .map(|glyph| {
                        let advance = glyph.at
                            + if vertical && !glyph.sideways {
                                glyph.advance / 2.0
                            } else {
                                0.0
                            };
                        let p = point((advance, glyph.offset));
                        DrawGlyph {
                            text: if vertical && !glyph.sideways {
                                vertical_form(&self.text[glyph.bytes.clone()])
                            } else {
                                &self.text[glyph.bytes.clone()]
                            },
                            x: p.x,
                            y: p.y,
                            sideways: glyph.sideways,
                            offset: glyph.offset,
                        }
                    })
                    .collect();
                let start = point((0.0, 0));
                Some(DrawLine {
                    x: start.x,
                    y: start.y,
                    stops: stops.iter().copied().map(point).collect(),
                    glyphs,
                })
            })
            .collect();
        Frame {
            vertical,
            total_lines: self.lines.len(),
            lines,
            selection_rects,
            caret,
            width,
            height,
            scroll_x: None,
            scroll_y: None,
            measured_segments: None,
        }
    }

    pub(crate) fn block_size(&self) -> f32 {
        self.block - PAD
    }
}

fn rotate(grapheme: &str) -> bool {
    grapheme.starts_with(|c: char| c.is_ascii() && !c.is_ascii_whitespace())
}

fn vertical_form(text: &str) -> &str {
    match text {
        "、" => "︑",
        "。" => "︒",
        "，" => "︐",
        "．" => "︒",
        "「" => "﹁",
        "」" => "﹂",
        "『" => "﹃",
        "』" => "﹄",
        "（" => "︵",
        "）" => "︶",
        "…" => "︙",
        "ー" => "丨",
        _ => text,
    }
}

fn bad_start(text: &str, strict: bool) -> bool {
    text.starts_with(|c| {
        "、。，．」』）】》〉］！？・：；々".contains(c)
            || (strict && "ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ".contains(c))
    })
}

fn bad_end(text: &str) -> bool {
    text.starts_with(|c| "「『（【《〈［".contains(c))
}
