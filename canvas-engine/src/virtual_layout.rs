use std::{collections::HashMap, ops::Range};

use unicode_segmentation::{GraphemeCursor, UnicodeSegmentation};

use crate::layout::Point;

use crate::{
    Selection,
    layout::{Frame, GUTTER, Layout, Options, PAD, PAGE_GAP, Viewport},
};

pub(crate) const MIN_BYTES: usize = 256 * 1024;
const SEGMENT_BYTES: usize = 2048;

struct Segment {
    bytes: Range<usize>,
    start: usize,
    end: usize,
    page: bool,
}

struct Heights {
    values: Vec<f32>,
    tree: Vec<f32>,
}

impl Heights {
    fn new(values: Vec<f32>) -> Self {
        let mut tree = vec![0.0; values.len() + 1];
        for (i, value) in values.iter().enumerate() {
            let index = i + 1;
            tree[index] += value;
            let parent = index + index.isolate_lowest_one();
            if parent < tree.len() {
                tree[parent] += tree[index];
            }
        }
        Self { tree, values }
    }

    fn at(&self, mut i: usize) -> f32 {
        let mut sum = 0.0;
        while i > 0 {
            sum += self.tree[i];
            i &= i - 1;
        }
        sum
    }

    fn set(&mut self, i: usize, value: f32) {
        let delta = value - self.values[i];
        if delta == 0.0 {
            return;
        }
        self.values[i] = value;
        let mut index = i + 1;
        while index < self.tree.len() {
            self.tree[index] += delta;
            index += index.isolate_lowest_one();
        }
    }

    fn line_at(&self, mut offset: f32) -> usize {
        let count = self.values.len();
        let mut step = 1 << count.ilog2();
        let mut pos = 0;
        while step > 0 {
            let next = pos + step;
            if next <= count && self.tree[next] <= offset {
                offset -= self.tree[next];
                pos = next;
            }
            step >>= 1;
        }
        pos.min(count - 1)
    }
}

pub(crate) struct VirtualLayout {
    options: Options,
    segments: Vec<Segment>,
    blocks: Heights,
    cache: HashMap<usize, Layout>,
    measured: usize,
}

impl VirtualLayout {
    pub(crate) fn new(text: &str, options: Options, breaks: &[usize]) -> Self {
        let mut segments = Vec::new();
        let mut sizes = Vec::new();
        let mut line = 0;
        let mut utf16 = 0;
        let per_line = (options.inline_limit / options.font_size).max(1.0);
        loop {
            let end = text[line..]
                .find(['\r', '\n'])
                .map_or(text.len(), |end| line + end);
            let paragraph = &text[line..end];
            let mut at = 0;
            loop {
                let next = chunk_end(paragraph, at);
                let len = paragraph[at..next].encode_utf16().count();
                let page = at == 0 && breaks.binary_search(&utf16).is_ok();
                segments.push(Segment {
                    bytes: line + at..line + next,
                    start: utf16,
                    end: utf16 + len,
                    page,
                });
                sizes.push(
                    ((len as f32 / per_line).ceil().max(1.0)) * options.line_step
                        + if page { PAGE_GAP } else { 0.0 },
                );
                utf16 += len;
                if next == paragraph.len() {
                    break;
                }
                at = next;
            }
            if end == text.len() {
                break;
            }
            let newline = if text[end..].starts_with("\r\n") {
                2
            } else {
                1
            };
            line = end + newline;
            utf16 += newline;
        }
        Self {
            options,
            segments,
            blocks: Heights::new(sizes),
            cache: HashMap::new(),
            measured: 0,
        }
    }

    fn segment_at(&self, offset: usize) -> usize {
        self.segments
            .partition_point(|segment| segment.start <= offset)
            .saturating_sub(1)
    }

    pub(crate) fn boundary(&self, text: &str, offset: usize, previous: bool) -> (usize, usize) {
        let mut i = self.segment_at(offset);
        if previous && self.segments[i].start == offset && i > 0 {
            i -= 1;
        }
        let segment = &self.segments[i];
        if !previous && offset >= segment.end {
            return (segment.end, segment.bytes.end);
        }
        let mut utf16 = segment.start;
        let mut last = (utf16, segment.bytes.start);
        for (byte, grapheme) in text[segment.bytes.clone()].grapheme_indices(true) {
            if utf16 > offset || (previous && utf16 == offset) {
                return last;
            }
            last = (utf16, segment.bytes.start + byte);
            utf16 += grapheme.encode_utf16().count();
        }
        if utf16 < offset {
            (utf16, segment.bytes.end)
        } else {
            last
        }
    }

    pub(crate) fn invalidate_widths(&mut self) {
        self.cache.clear();
    }

    fn measure(
        &mut self,
        i: usize,
        text: &str,
        widths: &HashMap<String, f32>,
        advances: &HashMap<usize, f32>,
    ) {
        if self.cache.contains_key(&i) {
            return;
        }
        let segment = &self.segments[i];
        let breaks: &[usize] = if segment.page { &[0] } else { &[] };
        let layout = Layout::with_page_breaks(
            &text[segment.bytes.clone()],
            self.options,
            widths,
            breaks,
            (advances, segment.start),
        );
        self.blocks.set(i, layout.block_size());
        self.cache.insert(i, layout);
        self.measured += 1;
    }

    fn extent(&self, width: f32, height: f32) -> (f32, f32) {
        let block = self.blocks.at(self.segments.len()) + PAD + self.options.block_tail;
        let inline = self.options.inline_limit + PAD;
        if self.options.vertical {
            (width.max(block), height.max(inline + GUTTER))
        } else {
            (
                width.max(inline + self.options.horizontal_origin(width)),
                height.max(block),
            )
        }
    }

    fn displacement(&self, i: usize, layout: &Layout, view: Viewport, width: f32) -> (f32, f32) {
        let before = self.blocks.at(i);
        if self.options.vertical {
            (
                width - before - layout.extent(view.width, view.height).0,
                0.0,
            )
        } else {
            (0.0, before)
        }
    }

    pub(crate) fn point_at_offset(
        &mut self,
        text: &str,
        widths: (&HashMap<String, f32>, &HashMap<usize, f32>),
        offset: usize,
        view: Viewport,
    ) -> Option<Point> {
        let i = self.segment_at(offset);
        self.measure(i, text, widths.0, widths.1);
        let width = self.extent(view.width, view.height).0;
        let layout = self.cache.get(&i)?;
        let origin = self.segments[i].start;
        let mut point = layout.point_at_offset(offset - origin, view.width)?;
        let (dx, dy) = self.displacement(i, layout, view, width);
        point.x += dx;
        point.y += dy;
        point.offset = offset;
        Some(point)
    }

    pub(crate) fn hit(
        &mut self,
        text: &str,
        (widths, advances): (&HashMap<String, f32>, &HashMap<usize, f32>),
        x: f32,
        y: f32,
        w: f32,
    ) -> usize {
        let (width, _) = self.extent(w, 0.0);
        let block = if self.options.vertical { width - x } else { y };
        let i = self.blocks.line_at((block - PAD).max(0.0));
        self.measure(i, text, widths, advances);
        let layout = &self.cache[&i];
        let view = Viewport {
            x,
            y,
            width: w,
            height: 0.0,
            affinity: None,
            overlay_only: false,
            from_right: None,
        };
        let (dx, dy) = self.displacement(i, layout, view, width);
        self.segments[i].start + layout.hit(x - dx, y - dy, w)
    }

    pub(crate) fn frame(
        &mut self,
        text: &str,
        widths: &HashMap<String, f32>,
        advances: &HashMap<usize, f32>,
        mut view: Viewport,
        selection: Selection,
    ) -> Frame<'_> {
        let is_vertical = self.options.vertical;
        let (old_width, old_height) = self.extent(view.width, view.height);
        let block_start = if is_vertical {
            view.from_right.unwrap_or(old_width - view.x - view.width)
        } else {
            view.y
        }
        .max(0.0);
        let view_size = if is_vertical { view.width } else { view.height };
        let old_limit = if is_vertical {
            old_width - view.width
        } else {
            old_height - view.height
        };
        let end_pinned = old_limit > 0.0 && block_start >= old_limit - 1.0;
        let margin = self.options.line_step * 3.0;
        let anchor = self.blocks.line_at((block_start - PAD).max(0.0));
        let anchor_local = block_start - self.blocks.at(anchor);
        let mut first = self.blocks.line_at((block_start - PAD - margin).max(0.0));
        let mut last = self
            .blocks
            .line_at((block_start + view_size + margin - PAD).max(0.0));

        // After replacing estimates with measured sizes, keep the same
        // segment at the viewport start. A scrollbar at the end stays there.
        let (width, height, block) = loop {
            for i in first..=last {
                self.measure(i, text, widths, advances);
            }
            let (width, height) = self.extent(view.width, view.height);
            let limit = if is_vertical {
                width - view.width
            } else {
                height - view.height
            };
            let top = if end_pinned {
                limit
            } else {
                (self.blocks.at(anchor) + anchor_local.min(self.blocks.values[anchor] + PAD))
                    .clamp(0.0, limit)
            };
            let a = self.blocks.line_at((top - PAD - margin).max(0.0));
            let b = self
                .blocks
                .line_at((top + view_size + margin - PAD).max(0.0));
            if a >= first && b <= last {
                break (width, height, top);
            }
            first = first.min(a);
            last = last.max(b);
        };
        self.cache.retain(|i, _| (first..=last).contains(i));
        if is_vertical {
            view.x = width - view.width - block;
        } else {
            view.y = block;
        }

        let mut result = Frame {
            vertical: is_vertical,
            total_lines: self.segments.len(),
            lines: Vec::new(),
            selection_rects: Vec::new(),
            caret: None,
            width,
            height,
            scroll_x: Some(view.x),
            scroll_y: Some(view.y),
            measured_segments: Some(self.measured),
        };
        let range = selection.ordered();
        for i in first..=last {
            let layout = &self.cache[&i];
            let segment = &self.segments[i];
            let (dx, dy) = self.displacement(i, layout, view, width);
            let local_bounds =
                |offset: usize| offset.clamp(segment.start, segment.end) - segment.start;
            let local_sel = if range.end < segment.start || range.start > segment.end {
                Selection::default()
            } else {
                Selection {
                    anchor: local_bounds(selection.anchor),
                    head: local_bounds(selection.head),
                }
            };
            let mut frame = layout.frame(
                Viewport {
                    x: view.x - dx,
                    y: view.y - dy,
                    affinity: view
                        .affinity
                        .map(|axis| axis - if is_vertical { dx } else { dy }),
                    ..view
                },
                local_sel,
            );
            if !(segment.start..=segment.end).contains(&selection.head) {
                frame.caret = None;
            }
            frame.translate(dx, dy, segment.start);
            result.lines.extend(frame.lines);
            result.selection_rects.extend(frame.selection_rects);
            if frame.caret.is_some() {
                result.caret = frame.caret;
            }
        }
        result
    }
}

fn chunk_end(line: &str, at: usize) -> usize {
    if line.len() - at <= SEGMENT_BYTES {
        return line.len();
    }
    let mut cut = at + SEGMENT_BYTES;
    while !line.is_char_boundary(cut) {
        cut -= 1;
    }
    let mut cursor = GraphemeCursor::new(cut, line.len(), true);
    if cursor.is_boundary(line, 0).unwrap_or(false) {
        return cut;
    }
    cursor
        .next_boundary(line, 0)
        .ok()
        .flatten()
        .unwrap_or(line.len())
}
