use std::collections::HashMap;

use crate::layout::{Layout, Options, Spacing, Viewport};
use crate::{Editor, Selection};

#[test]
fn adr0165_i2_explicit_page_break_is_plain_text_without_an_inserted_row() {
    for vertical in [false, true] {
        let options = Options {
            vertical,
            inline_limit: 800.0,
            line_step: 31.0,
            ..Options::default()
        };
        let layout = Layout::new("本文\n@page-break\n続き", options, &HashMap::new());
        assert_eq!(layout.lines.len(), 3);
        let first = layout.point(&layout.lines[0], 0.0);
        let command = layout.point(&layout.lines[1], 0.0);
        let after = layout.point(&layout.lines[2], 0.0);
        if vertical {
            assert_eq!(first.0 - command.0, 31.0);
            assert_eq!(command.0 - after.0, 31.0);
        } else {
            assert_eq!(command.1 - first.1, 31.0);
            assert_eq!(after.1 - command.1, 31.0);
        }
    }
}

#[test]
fn adr0001_i1_utf16_stops_and_geometry_round_trip_in_both_directions() {
    for vertical in [false, true] {
        let options = Options {
            vertical,
            inline_limit: 80.0,
            ..Options::default()
        };
        let layout = Layout::new("雨か\u{3099}🌊。\n次の行\n", options, &HashMap::new());
        let mut offsets = Vec::new();
        for line in &layout.lines {
            for (inline, offset) in &line.stops {
                let (x, y) = layout.point(line, *inline);
                assert_eq!(layout.hit_test(x, y), *offset);
                offsets.push(*offset);
            }
        }
        assert!(!offsets.contains(&2));
        assert!(!offsets.contains(&4));
        assert!(offsets.contains(&5));
        assert!(offsets.contains(&11));
    }
}

#[test]
fn adr0001_i2_composition_undo_and_redo_are_one_edit() {
    let mut editor = Editor::new("前🌊後".to_owned());
    editor.select(Selection { anchor: 3, head: 1 });
    editor.start_composition();
    assert!(!editor.insert("未確定"));
    assert_eq!(editor.text, "前🌊後");
    assert!(editor.end_composition("海"));
    assert!(!editor.end_composition("海"));
    assert_eq!(editor.text, "前海後");
    assert!(editor.undo());
    assert_eq!(editor.text, "前🌊後");
    assert_eq!(editor.selection, Selection { anchor: 3, head: 1 });
    assert!(editor.redo());
    assert_eq!(editor.text, "前海後");
}

#[test]
fn adr0001_i3_a_delayed_edit_is_rejected_after_a_change() {
    let mut editor = Editor::new("五月雨".to_owned());
    let revision = editor.revision;
    assert!(editor.insert("前"));
    assert!(editor.undo());
    assert!(!editor.external_edit(0, 3, "[ruby さみだれ: 五月雨]", revision));
    assert_eq!(editor.text, "五月雨");
    assert!(editor.external_edit(0, 3, "[ruby さみだれ: 五月雨]", editor.revision));
    assert!(editor.undo());
    assert_eq!(editor.text, "五月雨");
}

#[test]
fn adr0001_i4_viewport_does_not_export_the_entire_document() {
    let options = Options {
        vertical: false,
        ..Options::default()
    };
    let layout = Layout::new(&"五月雨\n".repeat(10_000), options, &HashMap::new());
    assert_eq!(layout.lines.len(), 10_001);
    let view = layout.frame(
        Viewport {
            x: 0.0,
            y: 80_000.0,
            width: 560.0,
            height: 340.0,
            affinity: None,
            overlay_only: false,
            from_right: None,
        },
        Selection::default(),
    );
    assert!(view.lines.len() < 20);
    assert!(view.total_lines > view.lines.len());
}

#[test]
fn adr0001_i1_strict_loose_and_hanging_place_punctuation_in_expected_lines() {
    let four_cells = Options {
        inline_limit: 96.0,
        ..Options::default()
    };
    let first_end = |text, options| {
        let layout = Layout::new(text, options, &HashMap::new());
        layout.lines[0].stops.last().unwrap().1
    };
    assert_eq!(first_end("雨風波岸ー雨", four_cells), 3);
    assert_eq!(
        first_end(
            "雨風波岸ー雨",
            Options {
                strict: false,
                ..four_cells
            }
        ),
        4
    );
    assert_eq!(
        first_end(
            "雨風波岸。雨",
            Options {
                hanging: true,
                ..four_cells
            }
        ),
        5
    );
}

#[test]
fn adr0126_i4_very_large_file_only_shapes_near_the_view_and_edits_far_in() {
    for vertical in [false, true] {
        let line = "五月雨の後の ABC123 と 🌊。\n";
        let mut editor = Editor::new(line.repeat(40_000));
        editor.options.vertical = vertical;
        let mut port = Viewport {
            x: 0.0,
            y: 0.0,
            width: 620.0,
            height: 400.0,
            affinity: None,
            overlay_only: false,
            from_right: Some(0.0),
        };
        let first = editor.frame(port);
        assert_eq!(first.lines[0].stops[0].offset, 0);
        assert!(first.measured_segments.unwrap() < 40);
        let horizontal_extent = first.width;
        let vertical_extent = first.height;
        port.y = if vertical { 0.0 } else { vertical_extent / 2.0 };
        port.from_right = Some(if vertical {
            horizontal_extent / 2.0
        } else {
            0.0
        });
        let middle = editor.frame(port);
        assert!(middle.lines[0].stops[0].offset > 100_000);
        assert!(middle.measured_segments.unwrap() < 80);
        let stop = middle
            .lines
            .iter()
            .flat_map(|line| &line.stops)
            .find(|p| p.offset % line.encode_utf16().count() == 1)
            .copied()
            .unwrap();
        let offset = stop.offset;
        assert_eq!(editor.hit(stop.x, stop.y, port.width), offset);
        editor.select(Selection {
            anchor: offset,
            head: offset,
        });
        assert!(editor.insert("火"));
        assert_eq!(editor.text.chars().filter(|c| *c == '火').count(), 1);
        assert!(editor.undo());
        assert_eq!(editor.text, line.repeat(40_000));
    }
}

#[test]
fn adr0126_i4_single_long_logical_line_only_shapes_a_bounded_segment() {
    let text = "aか\u{3099}🌊".repeat(80_000);
    let mut editor = Editor::new(text.clone());
    let frame = editor.frame(Viewport {
        x: 0.0,
        y: 0.0,
        width: 620.0,
        height: 400.0,
        affinity: None,
        overlay_only: false,
        from_right: Some(0.0),
    });
    assert!(frame.measured_segments.unwrap() <= 2);
    assert_eq!(frame.lines[0].stops[0].offset, 0);
    editor.select(Selection { anchor: 3, head: 3 });
    assert!(editor.backspace());
    assert!(editor.text.starts_with("a🌊"));
    assert!(editor.undo());
    assert_eq!(editor.text, text);
}

#[test]
fn adr0126_i5_replacing_estimates_preserves_the_top_segment() {
    let line = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n";
    let text = line.repeat(30_000);
    let mut editor = Editor::new(text);
    editor.options = Options {
        vertical: false,
        inline_limit: 120.0,
        ..Options::default()
    };
    editor.metrics.insert("A".into(), 6.0);
    let row = 15_000;
    let top = row as f32 * 13.0 * editor.options.line_step + 24.0;
    let frame = editor.frame(Viewport {
        x: 0.0,
        y: top,
        width: 620.0,
        height: 400.0,
        affinity: None,
        overlay_only: false,
        from_right: None,
    });
    let scroll = frame.scroll_y.unwrap();
    let first = frame
        .lines
        .iter()
        .filter_map(|line| line.stops.first())
        .find(|point| point.y >= scroll)
        .unwrap();
    assert!(scroll < top);
    assert_eq!(first.offset, row * line.len());
}

#[test]
fn adr0126_i6_styled_advances_control_wrap_caret_and_hit_testing() {
    let mut editor = Editor::new("AV foo".to_owned());
    editor.options = Options {
        vertical: false,
        inline_limit: 23.0,
        ..Options::default()
    };
    editor
        .advances
        .extend([(0, 12.0), (1, 10.0), (2, 5.0), (3, 7.0), (4, 7.0), (5, 7.0)]);
    let frame = editor.frame(Viewport {
        x: 0.0,
        y: 0.0,
        width: 500.0,
        height: 340.0,
        affinity: None,
        overlay_only: false,
        from_right: None,
    });
    let stops = &frame.lines[0].stops;
    assert_eq!(stops[2].x - stops[0].x, 22.0);
    assert_eq!(stops[2].offset, 2);
    let end = stops[2];
    assert_eq!(editor.hit(end.x, end.y, 500.0), 2);
}

#[test]
fn adr0126_i7_line_selection_spans_wrapped_rows_and_excludes_the_newline() {
    let mut editor = Editor::new("first\r\n五月雨が降ります。\r\nlast".to_owned());
    editor.options.inline_limit = 50.0;
    assert_eq!(
        editor.line_selection(11),
        Selection {
            anchor: 7,
            head: 16
        }
    );
    assert_eq!(
        editor.line_selection(7),
        Selection {
            anchor: 7,
            head: 16
        }
    );
}

#[test]
fn adr0126_i8_character_movement_respects_grapheme_and_crlf_boundaries() {
    let mut editor = Editor::new("前か\u{3099}🌊\r\n後".to_owned());
    let offsets = [0, 1, 3, 5, 7, 8];
    for pair in offsets.windows(2) {
        assert_eq!(editor.step_character(pair[0], true), pair[1]);
        assert_eq!(editor.step_character(pair[1], false), pair[0]);
    }
}

#[test]
fn adr0142_i1_i2_horizontal_layout_geometry_uses_one_centered_origin() {
    for large in [false, true] {
        let mut editor = Editor::new("abcdef\n".repeat(if large { 40_000 } else { 1 }));
        assert_eq!(editor.uses_virtual_layout(), large);
        editor.options = serde_json::from_value(serde_json::json!({
            "vertical": false,
            "inline_limit": 160.0,
            "strict": true,
            "hanging": false,
            "font_size": 20.0,
            "line_step": 28.0,
            "horizontal_reference_width": 760.0
        }))
        .unwrap();
        editor.select(Selection { anchor: 0, head: 2 });
        for (width, origin) in [(600.0, 64.0), (760.0, 64.0), (1200.0, 284.0)] {
            let port = Viewport {
                x: 0.0,
                y: 0.0,
                width,
                height: 200.0,
                affinity: None,
                overlay_only: false,
                from_right: None,
            };
            let frame = editor.frame(port);
            let start = frame.lines[0].stops[0];
            let stop = frame.lines[0].stops[2];
            assert_eq!(start.x, origin, "{width}px viewport, large={large}");
            assert_eq!(frame.width, width);
            assert_eq!(frame.caret.unwrap().x, stop.x);
            let displayed = serde_json::to_value(frame).unwrap();
            assert_eq!(displayed["lines"][0]["x"], origin);
            assert_eq!(displayed["lines"][0]["glyphs"][0]["x"], origin);
            assert_eq!(displayed["selectionRects"][0]["x"], origin);
            assert_eq!(displayed["selectionRects"][0]["width"], stop.x - origin);
            assert_eq!(editor.hit(start.x, start.y, width), 0);
            assert_eq!(editor.hit(stop.x, stop.y, width), 2);
            assert_eq!(editor.point_at_offset(2, port).unwrap().x, stop.x);
        }
    }
}

// ADR 0182: the macOS editing keys of the Canvas editor, as the engine's operations.

type Adr0182Delete = fn(&mut Editor) -> bool;

const ADR0182_WRAPPED: &str = "五月雨が降ります。五月雨が降ります。\n次の行";

fn adr0182_wrapped() -> Editor {
    let mut editor = Editor::new(ADR0182_WRAPPED.to_owned());
    editor.options.inline_limit = 50.0;
    editor
}

/// The start of the second display row of the first line, and an offset inside that row.
fn adr0182_second_row(editor: &mut Editor) -> (usize, usize) {
    let lines = &editor.layout().lines;
    assert!(lines.len() >= 3, "the first line wraps");
    let stops = &lines[1].stops;
    assert!(stops.len() >= 3);
    (stops[0].1, stops[2].1)
}

fn adr0182_caret(editor: &mut Editor, at: usize) {
    editor.select(Selection {
        anchor: at,
        head: at,
    });
}

/// The text without the UTF-16 range `from..to`.
fn adr0182_without(text: &str, from: usize, to: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    String::from_utf16(&[&units[..from], &units[to..]].concat()).unwrap()
}

#[test]
fn adr0182_i1_select_all_spans_the_whole_text() {
    let mut editor = Editor::new("前🌊後\n次".to_owned());
    editor.select_all();
    assert_eq!(editor.selection, Selection { anchor: 0, head: 6 });
    let mut empty = Editor::new(String::new());
    empty.select_all();
    assert_eq!(empty.selection, Selection { anchor: 0, head: 0 });
}

#[derive(serde::Deserialize)]
struct Adr0182Case {
    text: String,
    at: usize,
    start: usize,
    end: usize,
}

#[test]
fn adr0182_i2_line_start_and_end_match_the_shared_cases() {
    // The same cases are checked against the regular editor's moveToLineEnd
    // in app/editor/canvas-trial/editing-keys.test.ts.
    let cases: Vec<Adr0182Case> =
        serde_json::from_str(include_str!("adr0182-line-boundaries.json")).unwrap();
    for case in cases {
        let mut editor = Editor::new(case.text.clone());
        editor.options.inline_limit = 50.0;
        for (forward, expected) in [(false, case.start), (true, case.end)] {
            adr0182_caret(&mut editor, case.at);
            editor.move_to_line_boundary(forward, false);
            assert_eq!(
                editor.selection,
                Selection {
                    anchor: expected,
                    head: expected
                },
                "{:?} at {} forward {}",
                case.text,
                case.at,
                forward
            );
        }
    }
}

#[test]
fn adr0182_i2_line_boundaries_ignore_wrapping() {
    let mut editor = adr0182_wrapped();
    let (_, inside) = adr0182_second_row(&mut editor);
    adr0182_caret(&mut editor, inside);
    editor.move_to_line_boundary(false, false);
    assert_eq!(editor.selection, Selection { anchor: 0, head: 0 });
    adr0182_caret(&mut editor, inside);
    editor.move_to_line_boundary(true, false);
    assert_eq!(
        editor.selection,
        Selection {
            anchor: 18,
            head: 18
        }
    );
}

#[test]
fn adr0182_i2_extending_keeps_the_anchor() {
    let mut editor = Editor::new("abc\ndef".to_owned());
    adr0182_caret(&mut editor, 5);
    editor.move_to_line_boundary(true, true);
    assert_eq!(editor.selection, Selection { anchor: 5, head: 7 });
    editor.move_to_line_boundary(false, true);
    assert_eq!(editor.selection, Selection { anchor: 5, head: 4 });
}

#[test]
fn adr0182_i3_delete_to_display_line_start_removes_only_that_row_part() {
    let mut editor = adr0182_wrapped();
    let (row, inside) = adr0182_second_row(&mut editor);
    adr0182_caret(&mut editor, inside);
    assert!(editor.delete_back_to(row));
    assert_eq!(editor.text, adr0182_without(ADR0182_WRAPPED, row, inside));
    assert_eq!(
        editor.selection,
        Selection {
            anchor: row,
            head: row
        }
    );
}

#[test]
fn adr0182_i3_delete_to_line_end_at_a_wrap_a_line_end_and_the_text_end() {
    let mut editor = adr0182_wrapped();
    let (row, _) = adr0182_second_row(&mut editor);
    adr0182_caret(&mut editor, row);
    assert!(editor.delete_to_line_end());
    assert_eq!(editor.text, adr0182_without(ADR0182_WRAPPED, row, 18));

    for text in ["ab\ncd", "ab\r\ncd"] {
        let mut editor = Editor::new(text.to_owned());
        adr0182_caret(&mut editor, 2);
        assert!(editor.delete_to_line_end());
        assert_eq!(editor.text, "abcd");
    }

    let mut editor = Editor::new("ab\ncd".to_owned());
    adr0182_caret(&mut editor, 5);
    assert!(!editor.delete_to_line_end());
    assert_eq!(editor.text, "ab\ncd");
}

#[test]
fn adr0182_i3_deleting_keys_remove_only_a_nonempty_selection() {
    let cases: [(&str, Adr0182Delete); 4] = [
        ("delete_forward", |e| e.delete_forward()),
        ("backspace", |e| e.backspace()),
        ("delete_to_line_end", |e| e.delete_to_line_end()),
        ("delete_back_to", |e| e.delete_back_to(0)),
    ];
    for (name, run) in cases {
        let mut editor = Editor::new("one\ntwo\nthree\nfour".to_owned());
        editor.select(Selection { anchor: 1, head: 9 });
        assert!(run(&mut editor), "{name}");
        assert_eq!(editor.text, "ohree\nfour", "{name}");
        assert_eq!(editor.selection, Selection { anchor: 1, head: 1 }, "{name}");
    }
}

#[test]
fn adr0182_i3_deleting_keys_with_a_caret_remove_their_range() {
    let mut editor = Editor::new("前🌊後".to_owned());
    adr0182_caret(&mut editor, 1);
    assert!(editor.delete_forward());
    assert_eq!(editor.text, "前後");
    adr0182_caret(&mut editor, 2);
    assert!(!editor.delete_forward());

    let mut editor = Editor::new("one two".to_owned());
    adr0182_caret(&mut editor, 7);
    assert!(editor.delete_back_to(4));
    assert_eq!(editor.text, "one ");
    assert!(!editor.delete_back_to(4));
}

#[test]
fn adr0182_i4_one_undo_restores_the_text_and_selection() {
    let ops: [Adr0182Delete; 4] = [
        |e| e.delete_forward(),
        |e| e.backspace(),
        |e| e.delete_to_line_end(),
        |e| e.delete_back_to(0),
    ];
    for run in ops {
        let mut editor = Editor::new("abc\ndef".to_owned());
        adr0182_caret(&mut editor, 2);
        assert!(run(&mut editor));
        assert!(editor.undo());
        assert_eq!(editor.text, "abc\ndef");
        assert_eq!(editor.selection, Selection { anchor: 2, head: 2 });
    }
}

#[test]
fn adr0182_i5_composition_blocks_the_keys() {
    let mut editor = Editor::new("abc\ndef".to_owned());
    adr0182_caret(&mut editor, 5);
    editor.start_composition();
    editor.select_all();
    editor.move_to_line_boundary(true, false);
    assert!(!editor.delete_forward());
    assert!(!editor.delete_to_line_end());
    assert!(!editor.delete_back_to(0));
    assert_eq!(editor.text, "abc\ndef");
    assert_eq!(editor.selection, Selection { anchor: 5, head: 5 });
}

fn adr0277_options() -> Options {
    Options {
        vertical: false,
        inline_limit: 800.0,
        ..Options::default()
    }
}

fn adr0277_widths(text: &str) -> HashMap<String, f32> {
    text.chars()
        .filter(|c| *c != '\n')
        .map(|c| (c.to_string(), 10.0))
        .collect()
}

fn adr0277_spaced(text: &str, options: Options, gaps: &HashMap<usize, f32>) -> Layout {
    let none = HashMap::new();
    Layout::with_advances(
        text,
        options,
        &adr0277_widths(text),
        (
            Spacing {
                advances: &none,
                gaps,
            },
            0,
        ),
    )
}

fn adr0277_stops(layout: &Layout) -> Vec<Vec<usize>> {
    layout
        .lines
        .iter()
        .map(|line| line.stops.iter().map(|stop| stop.1).collect())
        .collect()
}

#[test]
fn adr0277_i6_gaps_leave_the_text_and_the_stops_as_they_are() {
    let text = "let x = 1\nlet yy = x\n";
    let plain = Layout::new(text, adr0277_options(), &adr0277_widths(text));
    let gaps = HashMap::from([(5, 40.0), (9, 30.0), (16, 25.0)]);
    let spaced = adr0277_spaced(text, adr0277_options(), &gaps);
    assert_eq!(adr0277_stops(&spaced), adr0277_stops(&plain));
    let at = |layout: &Layout, line: usize, offset: usize| {
        layout.lines[line]
            .stops
            .iter()
            .find(|stop| stop.1 == offset)
            .unwrap()
            .0
    };
    // the gap goes before its position's character: that position stays, the next moves by the width
    assert_eq!(at(&spaced, 0, 5), at(&plain, 0, 5));
    assert_eq!(at(&spaced, 0, 6), at(&plain, 0, 6) + 40.0);
    // a gap at the end of a line moves no stop
    assert_eq!(at(&spaced, 0, 9), at(&plain, 0, 9) + 40.0);
    assert_eq!(at(&spaced, 1, 16), at(&plain, 1, 16));
    assert_eq!(at(&spaced, 1, 17), at(&plain, 1, 17) + 25.0);
}

#[test]
fn adr0277_i6_an_edit_and_its_undo_clear_the_gaps_and_keep_the_text_and_history() {
    let run = |gaps: bool| {
        let mut editor = Editor::new("let x = 1".to_owned());
        editor.options = adr0277_options();
        if gaps {
            editor.gaps.extend([(5, 40.0), (9, 30.0)]);
        }
        editor.select(Selection { anchor: 3, head: 3 });
        assert!(editor.insert("z"));
        assert!(editor.gaps.is_empty());
        let typed = editor.text.clone();
        if gaps {
            editor.gaps.extend([(6, 40.0)]);
        }
        assert!(editor.undo());
        assert!(editor.gaps.is_empty());
        (
            typed,
            editor.text.clone(),
            editor.undo.len(),
            editor.redo.len(),
            editor.selection,
        )
    };
    assert_eq!(run(true), run(false));
}

#[test]
fn adr0277_i7_a_click_on_a_gap_goes_to_the_position_beside_it() {
    let gaps = HashMap::from([(2, 100.0)]);
    let layout = adr0277_spaced("ab cd", adr0277_options(), &gaps);
    let line = &layout.lines[0];
    let gap = line.stops[2].0;
    let (left, y) = layout.point(line, gap);
    assert_eq!(line.stops[2].1, 2);
    // no stop lies inside the gap
    assert!(
        line.stops
            .iter()
            .all(|stop| stop.0 <= gap || stop.0 >= gap + 100.0)
    );
    // the left half goes to the position before the gap, the right half to the one after it:
    // both are the gap's position, the place before the character after it
    assert_eq!(layout.hit_test(left + 49.0, y), 2);
    assert_eq!(layout.hit_test(left + 51.0, y), 2);
    assert_eq!(layout.hit_test(left + 99.0, y), 2);
    // the character after the gap: its left half before it, its right half after it
    assert_eq!(layout.hit_test(left + 104.0, y), 2);
    assert_eq!(layout.hit_test(left + 106.0, y), 3);
    // the character before the gap
    assert_eq!(layout.hit_test(left - 4.0, y), 2);
    assert_eq!(layout.hit_test(left - 6.0, y), 1);
}

// ADR 0277: a gap takes part in the wrapping as an advance does
#[test]
fn gaps_take_part_in_wrapping() {
    let text = "abcdef";
    let options = Options {
        inline_limit: 60.0,
        ..adr0277_options()
    };
    let plain = Layout::new(text, options, &adr0277_widths(text));
    let spaced = adr0277_spaced(text, options, &HashMap::from([(3, 25.0)]));
    assert_eq!(plain.lines.len(), 1);
    assert_eq!(spaced.lines.len(), 2);
}
