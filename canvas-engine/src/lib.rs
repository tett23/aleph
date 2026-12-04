mod layout;

mod virtual_layout;
mod wasm;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use layout::{Frame, Layout, Options, Point, Viewport};
use serde::{Deserialize, Serialize};
use unicode_segmentation::UnicodeSegmentation;
use virtual_layout::{MIN_BYTES, VirtualLayout};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
struct Selection {
    anchor: usize,
    head: usize,
}

impl Selection {
    fn ordered(self) -> Range<usize> {
        self.anchor.min(self.head)..self.anchor.max(self.head)
    }
}

struct Edit {
    from: usize,
    removed: String,
    inserted: String,
    before: Selection,
    after: Selection,
}

struct Editor {
    text: String,
    selection: Selection,
    revision: u64,
    composing: Option<Selection>,
    undo: Vec<Edit>,
    redo: Vec<Edit>,
    options: Options,
    metrics: HashMap<String, f32>,
    advances: HashMap<usize, f32>,
    layout: Option<Layout>,
    virtual_layout: Option<VirtualLayout>,
    page_breaks: Vec<usize>,
}

impl Editor {
    fn new(text: String) -> Self {
        Self {
            text,
            selection: Selection::default(),
            revision: 0,
            composing: None,
            undo: Vec::new(),
            redo: Vec::new(),
            options: Options::default(),
            metrics: HashMap::new(),
            advances: HashMap::new(),
            layout: None,
            virtual_layout: None,
            page_breaks: Vec::new(),
        }
    }

    fn layout(&mut self) -> &Layout {
        self.layout.get_or_insert_with(|| {
            Layout::with_page_breaks(
                &self.text,
                self.options,
                &self.metrics,
                &self.page_breaks,
                (&self.advances, 0),
            )
        })
    }

    fn uses_virtual_layout(&self) -> bool {
        self.text.len() >= MIN_BYTES
    }

    fn reset_layout(&mut self) {
        self.layout = None;
        self.virtual_layout = None;
    }

    fn refresh_metrics(&mut self) {
        self.layout = None;
        if let Some(layout) = &mut self.virtual_layout {
            layout.invalidate_widths();
        }
    }

    fn virtual_layout(&mut self) -> &mut VirtualLayout {
        self.virtual_layout
            .get_or_insert_with(|| VirtualLayout::new(&self.text, self.options, &self.page_breaks))
    }

    fn frame(&mut self, view: Viewport) -> Frame<'_> {
        let selection = self.selection;
        if self.uses_virtual_layout() {
            let layout = self.virtual_layout.get_or_insert_with(|| {
                VirtualLayout::new(&self.text, self.options, &self.page_breaks)
            });
            layout.frame(&self.text, &self.metrics, &self.advances, view, selection)
        } else {
            self.layout().frame(view, selection)
        }
    }

    fn hit(&mut self, x: f32, y: f32, width: f32) -> usize {
        if self.uses_virtual_layout() {
            let layout = self.virtual_layout.get_or_insert_with(|| {
                VirtualLayout::new(&self.text, self.options, &self.page_breaks)
            });
            layout.hit(&self.text, (&self.metrics, &self.advances), x, y, width)
        } else {
            self.layout().hit(x, y, width)
        }
    }

    fn point_at_offset(&mut self, offset: usize, view: Viewport) -> Option<Point> {
        if self.uses_virtual_layout() {
            let layout = self.virtual_layout.get_or_insert_with(|| {
                VirtualLayout::new(&self.text, self.options, &self.page_breaks)
            });
            layout.point_at_offset(&self.text, (&self.metrics, &self.advances), offset, view)
        } else {
            self.layout().point_at_offset(offset, view.width)
        }
    }

    fn step_character(&mut self, offset: usize, forward: bool) -> usize {
        if !forward {
            return self.snap(offset, true);
        }
        let offset = self.snap(offset, false);
        let Some(byte) = self.byte_at(offset) else {
            return offset;
        };
        offset
            + self.text[byte..]
                .graphemes(true)
                .next()
                .map_or(0, |g| g.encode_utf16().count())
    }

    fn snap(&mut self, offset: usize, previous: bool) -> usize {
        if self.uses_virtual_layout() {
            self.virtual_layout();
            self.virtual_layout
                .as_ref()
                .unwrap()
                .boundary(&self.text, offset, previous)
                .0
        } else if previous {
            self.layout().previous(offset)
        } else {
            self.layout().snap(offset)
        }
    }

    fn byte_at(&mut self, offset: usize) -> Option<usize> {
        if self.uses_virtual_layout() {
            self.virtual_layout();
            let (exact, byte) = self
                .virtual_layout
                .as_ref()
                .unwrap()
                .boundary(&self.text, offset, false);
            (exact == offset).then_some(byte)
        } else {
            self.layout().byte_at(offset)
        }
    }

    fn line_selection(&mut self, offset: usize) -> Selection {
        let snapped = self.snap(offset, false);
        let Some(byte) = self.byte_at(snapped) else {
            return Selection::default();
        };
        let anchor = snapped
            - self.text[..byte]
                .rsplit(['\r', '\n'])
                .next()
                .unwrap_or("")
                .encode_utf16()
                .count();
        let head = snapped
            + self.text[byte..]
                .split(['\r', '\n'])
                .next()
                .unwrap_or("")
                .encode_utf16()
                .count();
        Selection { anchor, head }
    }

    fn select(&mut self, selection: Selection) {
        if self.composing.is_none() {
            self.selection = Selection {
                anchor: self.snap(selection.anchor, false),
                head: self.snap(selection.head, false),
            };
        }
    }

    fn start_composition(&mut self) {
        self.composing.get_or_insert(self.selection);
    }

    fn end_composition(&mut self, text: &str) -> bool {
        let Some(selection) = self.composing.take() else {
            return false;
        };
        !text.is_empty() && self.replace(selection, text)
    }

    fn insert(&mut self, text: &str) -> bool {
        self.composing.is_none() && self.replace(self.selection, text)
    }

    fn backspace(&mut self) -> bool {
        if self.composing.is_some() {
            return false;
        }
        let mut selection = self.selection;
        if selection.anchor == selection.head {
            let head = selection.head;
            selection.anchor = self.snap(head, true);
        }
        self.replace(selection, "")
    }

    fn external_edit(&mut self, from: usize, to: usize, text: &str, revision: u64) -> bool {
        if self.revision != revision || self.composing.is_some() || from > to {
            return false;
        }
        self.replace(
            Selection {
                anchor: from,
                head: to,
            },
            text,
        )
    }

    fn replace(&mut self, selection: Selection, text: &str) -> bool {
        let range = selection.ordered();
        let Some(start) = self.byte_at(range.start) else {
            return false;
        };
        let Some(end) = self.byte_at(range.end) else {
            return false;
        };
        let source = &self.text[start..end];
        if source == text {
            return false;
        }
        let offset = range.start + text.encode_utf16().count();
        let edit = Edit {
            from: start,
            removed: source.to_owned(),
            inserted: text.to_owned(),
            before: self.selection,
            after: Selection {
                anchor: offset,
                head: offset,
            },
        };
        self.apply(&edit, false);
        self.undo.push(edit);
        self.redo.clear();
        true
    }

    fn apply(&mut self, edit: &Edit, reverse: bool) {
        let (removed, inserted, selection) = if reverse {
            (&edit.inserted, &edit.removed, edit.before)
        } else {
            (&edit.removed, &edit.inserted, edit.after)
        };
        self.text
            .replace_range(edit.from..edit.from + removed.len(), inserted);
        self.selection = selection;
        self.advances.clear();
        self.reset_layout();
        self.revision += 1;
    }

    fn undo(&mut self) -> bool {
        if self.composing.is_some() {
            return false;
        }
        let Some(edit) = self.undo.pop() else {
            return false;
        };
        self.apply(&edit, true);
        self.redo.push(edit);
        true
    }

    fn redo(&mut self) -> bool {
        if self.composing.is_some() {
            return false;
        }
        let Some(edit) = self.redo.pop() else {
            return false;
        };
        self.apply(&edit, false);
        self.undo.push(edit);
        true
    }

    fn missing_metrics(&self) -> Vec<&str> {
        let sample = if self.uses_virtual_layout() {
            &self.text[..self.text.floor_char_boundary(4096)]
        } else {
            &self.text
        };
        let unique: HashSet<_> = sample
            .graphemes(true)
            .filter(|g| !self.metrics.contains_key(*g) && !g.contains(['\r', '\n']))
            .collect();
        let mut missing: Vec<_> = unique.into_iter().collect();
        missing.sort_unstable();
        missing
    }
}
