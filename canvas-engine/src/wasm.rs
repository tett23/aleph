use std::borrow::Cow;
use std::cell::RefCell;

use crate::{
    Editor, Selection,
    delimited::{self, Separator},
    json::{self, JsonError, Reader},
    layout::{Frame, Options, Point, Viewport},
    plot::{self, PlotCellKind},
};

struct Session {
    editor: Editor,
    request: Vec<u8>,
    response: Vec<u8>,
}

thread_local! {
    // The host owns one WebAssembly instance per editor. These buffers are
    // valid until the host starts its next request on this instance.
    static SESSION: RefCell<Session> = RefCell::new(Session {
        editor: Editor::new(String::new()), request: Vec::new(), response: Vec::new(),
    });
}

#[unsafe(no_mangle)]
extern "C" fn request_buffer(size: usize) -> *mut u8 {
    SESSION.with_borrow_mut(|session| {
        session.request.resize(size, 0);
        session.request.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
extern "C" fn response_buffer() -> *const u8 {
    SESSION.with_borrow(|session| session.response.as_ptr())
}

#[unsafe(no_mangle)]
extern "C" fn dispatch() -> usize {
    SESSION.with_borrow_mut(|session| {
        dispatch_json(&mut session.editor, &session.request, &mut session.response);
        session.response.len()
    })
}

#[unsafe(no_mangle)]
extern "C" fn hit_test(x: f32, y: f32, viewport_width: f32) -> usize {
    SESSION.with_borrow_mut(|session| session.editor.hit(x, y, viewport_width))
}

pub(crate) fn dispatch_json(editor: &mut Editor, request: &[u8], response: &mut Vec<u8>) {
    response.clear();
    if let Err(err) = execute_json(editor, request, response) {
        response.clear();
        response.extend_from_slice(br#"{"error":"#);
        json::write_json_escaped_str(response, &err.to_string());
        response.push(b'}');
    }
}

fn find_op(request: &[u8]) -> Result<String, JsonError> {
    let mut reader = Reader::new(request);
    let mut op: Option<String> = None;
    reader.for_each_object_entry(|r, key| {
        if op.is_none() && key == "op" {
            op = Some(r.read_str()?.into_owned());
            Ok(())
        } else {
            r.skip_value()
        }
    })?;
    reader.finish()?;
    op.ok_or_else(|| JsonError::new("missing field `op`"))
}

fn require<T>(val: Option<T>, name: &str) -> Result<T, JsonError> {
    val.ok_or_else(|| JsonError::new(format!("missing field `{name}`")))
}

fn read_separator(r: &mut Reader<'_>) -> Result<Separator, JsonError> {
    match r.read_str()?.as_ref() {
        "," => Ok(Separator::Csv),
        "\t" => Ok(Separator::Tsv),
        _ => Err(JsonError::new("invalid separator")),
    }
}

fn read_plot_cell_kind(r: &mut Reader<'_>) -> Result<PlotCellKind, JsonError> {
    match r.read_str()?.as_ref() {
        "Names" => Ok(PlotCellKind::Names),
        "Lines" => Ok(PlotCellKind::Lines),
        _ => Err(JsonError::new("invalid plot cell kind")),
    }
}

fn read_selection(r: &mut Reader<'_>) -> Result<Selection, JsonError> {
    let mut anchor = None;
    let mut head = None;
    r.for_each_object_entry(|r, key| match key.as_ref() {
        "anchor" => {
            anchor = Some(r.read_usize()?);
            Ok(())
        }
        "head" => {
            head = Some(r.read_usize()?);
            Ok(())
        }
        _ => r.skip_value(),
    })?;
    Ok(Selection {
        anchor: require(anchor, "anchor")?,
        head: require(head, "head")?,
    })
}

fn read_options(r: &mut Reader<'_>) -> Result<Options, JsonError> {
    let mut vertical = None;
    let mut inline_limit = None;
    let mut horizontal_reference_width = None;
    let mut strict = None;
    let mut hanging = None;
    let mut font_size = None;
    let mut line_step = None;
    let mut block_tail = 0.0_f32;
    r.for_each_object_entry(|r, key| match key.as_ref() {
        "vertical" => {
            vertical = Some(r.read_bool()?);
            Ok(())
        }
        "inline_limit" => {
            inline_limit = Some(r.read_f32()?);
            Ok(())
        }
        "horizontal_reference_width" => {
            horizontal_reference_width = r.read_opt_f32()?;
            Ok(())
        }
        "strict" => {
            strict = Some(r.read_bool()?);
            Ok(())
        }
        "hanging" => {
            hanging = Some(r.read_bool()?);
            Ok(())
        }
        "font_size" => {
            font_size = Some(r.read_f32()?);
            Ok(())
        }
        "line_step" => {
            line_step = Some(r.read_f32()?);
            Ok(())
        }
        "block_tail" => {
            block_tail = r.read_f32()?;
            Ok(())
        }
        _ => r.skip_value(),
    })?;
    Ok(Options {
        vertical: require(vertical, "vertical")?,
        inline_limit: require(inline_limit, "inline_limit")?,
        horizontal_reference_width,
        strict: require(strict, "strict")?,
        hanging: require(hanging, "hanging")?,
        font_size: require(font_size, "font_size")?,
        line_step: require(line_step, "line_step")?,
        block_tail,
    })
}

fn read_viewport_entries(
    r: &mut Reader<'_>,
    ignore_op: bool,
) -> Result<Viewport, JsonError> {
    let mut x = None;
    let mut y = None;
    let mut width = None;
    let mut height = None;
    let mut affinity = None;
    let mut overlay_only = false;
    let mut from_right = None;
    r.for_each_object_entry(|r, key| match key.as_ref() {
        "op" if ignore_op => r.skip_value(),
        "x" => {
            x = Some(r.read_f32()?);
            Ok(())
        }
        "y" => {
            y = Some(r.read_f32()?);
            Ok(())
        }
        "width" => {
            width = Some(r.read_f32()?);
            Ok(())
        }
        "height" => {
            height = Some(r.read_f32()?);
            Ok(())
        }
        "affinity" => {
            affinity = r.read_opt_f32()?;
            Ok(())
        }
        "overlay_only" => {
            overlay_only = r.read_bool()?;
            Ok(())
        }
        "from_right" => {
            from_right = r.read_opt_f32()?;
            Ok(())
        }
        _ => r.skip_value(),
    })?;
    Ok(Viewport {
        x: require(x, "x")?,
        y: require(y, "y")?,
        width: require(width, "width")?,
        height: require(height, "height")?,
        affinity,
        overlay_only,
        from_right,
    })
}

fn read_pos_widths(r: &mut Reader<'_>) -> Result<Vec<(usize, f32)>, JsonError> {
    let mut out = Vec::new();
    r.for_each_array_elem(|r| {
        let mut idx = 0usize;
        let mut pos = 0usize;
        let mut width = 0.0_f32;
        r.for_each_array_elem(|r| {
            match idx {
                0 => pos = r.read_usize()?,
                1 => width = r.read_f32()?,
                _ => return Err(JsonError::new("expected 2-element tuple")),
            }
            idx += 1;
            Ok(())
        })?;
        if idx != 2 {
            return Err(JsonError::new("expected 2-element tuple"));
        }
        out.push((pos, width));
        Ok(())
    })?;
    Ok(out)
}

fn write_selection(out: &mut Vec<u8>, sel: Selection) {
    out.extend_from_slice(br#"{"anchor":"#);
    json::write_usize(out, sel.anchor);
    out.extend_from_slice(br#","head":"#);
    json::write_usize(out, sel.head);
    out.push(b'}');
}

fn write_state(out: &mut Vec<u8>, editor: &Editor, send_text: bool) {
    out.push(b'{');
    if send_text {
        out.extend_from_slice(br#""text":"#);
        json::write_json_escaped_str(out, &editor.text);
        out.push(b',');
    }
    out.extend_from_slice(br#""selection":"#);
    write_selection(out, editor.selection);
    out.extend_from_slice(br#","revision":"#);
    json::write_u64(out, editor.revision);
    out.extend_from_slice(br#","vertical":"#);
    json::write_bool(out, editor.options.vertical);
    out.extend_from_slice(br#","composing":"#);
    json::write_bool(out, editor.composing.is_some());
    out.push(b'}');
}

fn write_point(out: &mut Vec<u8>, p: Point) {
    out.extend_from_slice(br#"{"x":"#);
    json::write_f32(out, p.x);
    out.extend_from_slice(br#","y":"#);
    json::write_f32(out, p.y);
    out.extend_from_slice(br#","offset":"#);
    json::write_usize(out, p.offset);
    out.push(b'}');
}

fn write_frame(out: &mut Vec<u8>, frame: &Frame<'_>) {
    out.extend_from_slice(br#"{"vertical":"#);
    json::write_bool(out, frame.vertical);
    out.extend_from_slice(br#","totalLines":"#);
    json::write_usize(out, frame.total_lines);
    out.extend_from_slice(br#","lines":["#);
    for (i, line) in frame.lines.iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        out.extend_from_slice(br#"{"x":"#);
        json::write_f32(out, line.x);
        out.extend_from_slice(br#","y":"#);
        json::write_f32(out, line.y);
        out.extend_from_slice(br#","stops":["#);
        for (j, stop) in line.stops.iter().enumerate() {
            if j > 0 {
                out.push(b',');
            }
            write_point(out, *stop);
        }
        out.extend_from_slice(br#"],"glyphs":["#);
        for (j, glyph) in line.glyphs.iter().enumerate() {
            if j > 0 {
                out.push(b',');
            }
            out.extend_from_slice(br#"{"text":"#);
            json::write_json_escaped_str(out, glyph.text);
            out.extend_from_slice(br#","x":"#);
            json::write_f32(out, glyph.x);
            out.extend_from_slice(br#","y":"#);
            json::write_f32(out, glyph.y);
            out.extend_from_slice(br#","sideways":"#);
            json::write_bool(out, glyph.sideways);
            out.extend_from_slice(br#","offset":"#);
            json::write_usize(out, glyph.offset);
            out.push(b'}');
        }
        out.extend_from_slice(b"]}");
    }
    out.extend_from_slice(br#"],"selectionRects":["#);
    for (i, rect) in frame.selection_rects.iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        out.extend_from_slice(br#"{"x":"#);
        json::write_f32(out, rect.x);
        out.extend_from_slice(br#","y":"#);
        json::write_f32(out, rect.y);
        out.extend_from_slice(br#","width":"#);
        json::write_f32(out, rect.width);
        out.extend_from_slice(br#","height":"#);
        json::write_f32(out, rect.height);
        out.push(b'}');
    }
    out.extend_from_slice(br#"],"caret":"#);
    match frame.caret {
        Some(p) => write_point(out, p),
        None => out.extend_from_slice(b"null"),
    }
    out.extend_from_slice(br#","width":"#);
    json::write_f32(out, frame.width);
    out.extend_from_slice(br#","height":"#);
    json::write_f32(out, frame.height);
    out.extend_from_slice(br#","scrollX":"#);
    match frame.scroll_x {
        Some(v) => json::write_f32(out, v),
        None => out.extend_from_slice(b"null"),
    }
    out.extend_from_slice(br#","scrollY":"#);
    match frame.scroll_y {
        Some(v) => json::write_f32(out, v),
        None => out.extend_from_slice(b"null"),
    }
    out.extend_from_slice(br#","measuredSegments":"#);
    match frame.measured_segments {
        Some(v) => json::write_usize(out, v),
        None => out.extend_from_slice(b"null"),
    }
    out.push(b'}');
}

fn read_single_text(request: &[u8]) -> Result<Cow<'_, str>, JsonError> {
    let mut reader = Reader::new(request);
    let mut text = None;
    reader.for_each_object_entry(|r, key| match key.as_ref() {
        "text" => {
            text = Some(r.read_str()?);
            Ok(())
        }
        _ => r.skip_value(),
    })?;
    require(text, "text")
}

fn read_single_at(request: &[u8]) -> Result<usize, JsonError> {
    let mut reader = Reader::new(request);
    let mut at = None;
    reader.for_each_object_entry(|r, key| match key.as_ref() {
        "at" => {
            at = Some(r.read_usize()?);
            Ok(())
        }
        _ => r.skip_value(),
    })?;
    require(at, "at")
}

fn execute_json(editor: &mut Editor, request: &[u8], out: &mut Vec<u8>) -> Result<(), JsonError> {
    let op = find_op(request)?;
    let revision = editor.revision;
    let mut opening = false;

    match op.as_str() {
        "parse_delimited" => {
            let mut reader = Reader::new(request);
            let mut text = None;
            let mut separator = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "text" => {
                    text = Some(r.read_str()?);
                    Ok(())
                }
                "separator" => {
                    separator = Some(read_separator(r)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            let rows = delimited::parse(&require(text, "text")?, require(separator, "separator")?);
            out.push(b'[');
            for (r, row) in rows.iter().enumerate() {
                if r > 0 {
                    out.push(b',');
                }
                out.push(b'[');
                for (c, cell) in row.iter().enumerate() {
                    if c > 0 {
                        out.push(b',');
                    }
                    json::write_json_escaped_str(out, cell);
                }
                out.push(b']');
            }
            out.push(b']');
            return Ok(());
        }
        "write_delimited" => {
            let mut reader = Reader::new(request);
            let mut rows = None;
            let mut separator = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "rows" => {
                    let mut parsed_rows = Vec::new();
                    r.for_each_array_elem(|r| {
                        let mut row = Vec::new();
                        r.for_each_array_elem(|r| {
                            row.push(r.read_str()?.into_owned());
                            Ok(())
                        })?;
                        parsed_rows.push(row);
                        Ok(())
                    })?;
                    rows = Some(parsed_rows);
                    Ok(())
                }
                "separator" => {
                    separator = Some(read_separator(r)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            let written =
                delimited::write(&require(rows, "rows")?, require(separator, "separator")?);
            json::write_json_escaped_str(out, &written);
            return Ok(());
        }
        "plot_columns" => {
            out.push(b'[');
            for (i, &col) in plot::PLOT_COLUMNS.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                json::write_json_escaped_str(out, col);
            }
            out.push(b']');
            return Ok(());
        }
        "parse_plot" => {
            let text = read_single_text(request)?;
            plot::parse_to_json(&text, out);
            return Ok(());
        }
        "write_plot" => {
            let mut reader = Reader::new(request);
            let mut rows_slice = None;
            let mut extras = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "rows" => {
                    rows_slice = Some(r.capture_value_slice()?);
                    Ok(())
                }
                "extras" => {
                    let mut list = Vec::new();
                    r.for_each_array_elem(|r| {
                        list.push(r.read_str()?);
                        Ok(())
                    })?;
                    extras = Some(list);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            plot::write_from_json_rows(
                require(rows_slice, "rows")?,
                &require(extras, "extras")?,
                out,
            )?;
            return Ok(());
        }
        "split_plot_cell" => {
            let mut reader = Reader::new(request);
            let mut text = None;
            let mut kind = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "text" => {
                    text = Some(r.read_str()?);
                    Ok(())
                }
                "kind" => {
                    kind = Some(read_plot_cell_kind(r)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            plot::write_split_cell_json(&require(text, "text")?, require(kind, "kind")?, out);
            return Ok(());
        }
        "split_plot_cells" => {
            let mut reader = Reader::new(request);
            let mut texts_slice = None;
            let mut kind = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "texts" => {
                    texts_slice = Some(r.capture_value_slice()?);
                    Ok(())
                }
                "kind" => {
                    kind = Some(read_plot_cell_kind(r)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            let kind = require(kind, "kind")?;
            let mut texts_reader = Reader::new(require(texts_slice, "texts")?);
            out.push(b'[');
            let mut first = true;
            texts_reader.for_each_array_elem(|r| {
                let text = r.read_str()?;
                if !first {
                    out.push(b',');
                }
                first = false;
                plot::write_split_cell_json(&text, kind, out);
                Ok(())
            })?;
            texts_reader.finish()?;
            out.push(b']');
            return Ok(());
        }
        "open" => {
            let text = read_single_text(request)?;
            *editor = Editor::new(text.into_owned());
            opening = true;
        }
        "options" => {
            let mut reader = Reader::new(request);
            let mut opts = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "options" => {
                    opts = Some(read_options(r)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            let mut options = require(opts, "options")?;
            options.inline_limit = options.inline_limit.clamp(24.0, 4800.0);
            options.font_size = options.font_size.clamp(8.0, 40.0);
            options.line_step = options.line_step.clamp(8.0, 120.0);
            if editor.composing.is_none() {
                editor.options = options;
                editor.advances.clear();
                editor.reset_layout();
            }
        }
        "state" => {}
        "clear_metrics" => {
            editor.metrics.clear();
            editor.advances.clear();
            editor.refresh_metrics();
        }
        "missing_metrics" => {
            let missing = editor.missing_metrics();
            out.push(b'[');
            for (i, m) in missing.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                json::write_json_escaped_str(out, m);
            }
            out.push(b']');
            return Ok(());
        }
        "metrics" => {
            let mut reader = Reader::new(request);
            let mut widths = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "widths" => {
                    let mut parsed = Vec::new();
                    r.for_each_object_entry(|r, k| {
                        let w = r.read_f32()?;
                        if w.is_finite() && w >= 0.0 {
                            parsed.push((k.into_owned(), w));
                        }
                        Ok(())
                    })?;
                    widths = Some(parsed);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            editor.metrics.extend(require(widths, "widths")?);
            editor.refresh_metrics();
        }
        "advances" => {
            let mut reader = Reader::new(request);
            let mut widths = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "widths" => {
                    widths = Some(read_pos_widths(r)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            editor.advances = require(widths, "widths")?
                .into_iter()
                .filter(|(_, width)| width.is_finite() && *width >= 0.0)
                .collect();
            editor.refresh_metrics();
        }
        "gaps" => {
            let mut reader = Reader::new(request);
            let mut widths = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "widths" => {
                    widths = Some(read_pos_widths(r)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            editor.gaps = require(widths, "widths")?
                .into_iter()
                .filter(|(_, width)| width.is_finite() && *width > 0.0)
                .collect();
            editor.refresh_metrics();
        }
        "select" => {
            let mut reader = Reader::new(request);
            let mut sel = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "selection" => {
                    sel = Some(read_selection(r)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            editor.select(require(sel, "selection")?);
            write_selection(out, editor.selection);
            return Ok(());
        }
        "line_selection" => {
            let at = read_single_at(request)?;
            write_selection(out, editor.line_selection(at));
            return Ok(());
        }
        "context_selection" => {
            let at = read_single_at(request)?;
            let range = editor.selection.ordered();
            if at < range.start || at > range.end {
                editor.select(Selection {
                    anchor: at,
                    head: at,
                });
            }
            write_selection(out, editor.selection);
            return Ok(());
        }
        "start_composition" => editor.start_composition(),
        "end_composition" => {
            let text = read_single_text(request)?;
            editor.end_composition(&text);
        }
        "insert" => {
            let text = read_single_text(request)?;
            editor.insert(&text);
        }
        "external_edit" => {
            let mut reader = Reader::new(request);
            let mut from = None;
            let mut to = None;
            let mut text = None;
            let mut rev = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "from" => {
                    from = Some(r.read_usize()?);
                    Ok(())
                }
                "to" => {
                    to = Some(r.read_usize()?);
                    Ok(())
                }
                "text" => {
                    text = Some(r.read_str()?);
                    Ok(())
                }
                "revision" => {
                    rev = Some(r.read_u64()?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            editor.external_edit(
                require(from, "from")?,
                require(to, "to")?,
                &require(text, "text")?,
                require(rev, "revision")?,
            );
        }
        "backspace" => {
            editor.backspace();
        }
        "select_all" => editor.select_all(),
        "line_boundary" => {
            let mut reader = Reader::new(request);
            let mut forward = None;
            let mut extend = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "forward" => {
                    forward = Some(r.read_bool()?);
                    Ok(())
                }
                "extend" => {
                    extend = Some(r.read_bool()?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            editor.move_to_line_boundary(require(forward, "forward")?, require(extend, "extend")?);
        }
        "delete_forward" => {
            editor.delete_forward();
        }
        "delete_to_line_end" => {
            editor.delete_to_line_end();
        }
        "delete_back_to" => {
            let at = read_single_at(request)?;
            editor.delete_back_to(at);
        }
        "undo" => {
            editor.undo();
        }
        "redo" => {
            editor.redo();
        }
        "point_at" => {
            let mut reader = Reader::new(request);
            let mut at = None;
            let mut viewport = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "at" => {
                    at = Some(r.read_usize()?);
                    Ok(())
                }
                "viewport" => {
                    viewport = Some(read_viewport_entries(r, false)?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            match editor.point_at_offset(require(at, "at")?, require(viewport, "viewport")?) {
                Some(p) => write_point(out, p),
                None => out.extend_from_slice(b"null"),
            }
            return Ok(());
        }
        "step_character" => {
            let mut reader = Reader::new(request);
            let mut at = None;
            let mut forward = None;
            reader.for_each_object_entry(|r, key| match key.as_ref() {
                "at" => {
                    at = Some(r.read_usize()?);
                    Ok(())
                }
                "forward" => {
                    forward = Some(r.read_bool()?);
                    Ok(())
                }
                _ => r.skip_value(),
            })?;
            let next = editor.step_character(require(at, "at")?, require(forward, "forward")?);
            json::write_usize(out, next);
            return Ok(());
        }
        "view" => {
            let mut reader = Reader::new(request);
            let view = read_viewport_entries(&mut reader, true)?;
            let frame = editor.frame(view);
            write_frame(out, &frame);
            return Ok(());
        }
        _ => return Err(JsonError::new(format!("unknown op `{op}`"))),
    }

    write_state(out, editor, !opening && editor.revision != revision);
    Ok(())
}
