use std::cell::RefCell;
use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::{
    Editor, Selection,
    delimited::{self, Separator},
    layout::{Options, Viewport},
    plot::{self, PlotCellKind},
};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Request {
    ParseDelimited {
        text: String,
        separator: Separator,
    },
    WriteDelimited {
        rows: Vec<Vec<String>>,
        separator: Separator,
    },
    PlotColumns,
    ParsePlot {
        text: String,
    },
    WritePlot {
        rows: Vec<HashMap<String, String>>,
        extras: Vec<String>,
    },
    SplitPlotCell {
        text: String,
        kind: PlotCellKind,
    },
    SplitPlotCells {
        texts: Vec<String>,
        kind: PlotCellKind,
    },
    Open {
        text: String,
    },
    Options {
        options: Options,
    },
    State,
    MissingMetrics,
    ClearMetrics,
    Metrics {
        widths: HashMap<String, f32>,
    },
    Advances {
        widths: Vec<(usize, f32)>,
    },
    /// The gaps of the inlay hints (docs/adr/0277), replacing those sent before.
    Gaps {
        widths: Vec<(usize, f32)>,
    },
    Select {
        selection: Selection,
    },
    LineSelection {
        at: usize,
    },
    ContextSelection {
        at: usize,
    },
    StartComposition,
    EndComposition {
        text: String,
    },
    Insert {
        text: String,
    },
    ExternalEdit {
        from: usize,
        to: usize,
        text: String,
        revision: u64,
    },
    Backspace,
    SelectAll,
    LineBoundary {
        forward: bool,
        extend: bool,
    },
    DeleteForward,
    DeleteToLineEnd,
    DeleteBackTo {
        at: usize,
    },
    Undo,
    Redo,
    View(Viewport),
    PointAt {
        at: usize,
        viewport: Viewport,
    },
    StepCharacter {
        at: usize,
        forward: bool,
    },
}

#[derive(Serialize)]
struct State<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<&'a str>,
    selection: Selection,
    revision: u64,
    vertical: bool,
    composing: bool,
}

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
        session.response = serde_json::from_slice::<Request>(&session.request)
            .and_then(|request| execute(&mut session.editor, request))
            .unwrap_or_else(|error| {
                serde_json::to_vec(&serde_json::json!({ "error": error.to_string() }))
                    .unwrap_or_default()
            });
        session.response.len()
    })
}

#[unsafe(no_mangle)]
extern "C" fn hit_test(x: f32, y: f32, viewport_width: f32) -> usize {
    SESSION.with_borrow_mut(|session| session.editor.hit(x, y, viewport_width))
}

fn state(editor: &Editor, send_text: bool) -> State<'_> {
    State {
        text: send_text.then_some(editor.text.as_str()),
        selection: editor.selection,
        revision: editor.revision,
        vertical: editor.options.vertical,
        composing: editor.composing.is_some(),
    }
}

fn execute(editor: &mut Editor, request: Request) -> serde_json::Result<Vec<u8>> {
    let revision = editor.revision;
    let opening = matches!(request, Request::Open { .. });
    match request {
        Request::ParseDelimited { text, separator } => {
            return serde_json::to_vec(&delimited::parse(&text, separator));
        }
        Request::WriteDelimited { rows, separator } => {
            return serde_json::to_vec(&delimited::write(&rows, separator));
        }
        Request::PlotColumns => {
            return serde_json::to_vec(&plot::PLOT_COLUMNS);
        }
        Request::ParsePlot { text } => {
            return serde_json::to_vec(&plot::parse(&text));
        }
        Request::WritePlot { rows, extras } => {
            return serde_json::to_vec(&plot::write(&rows, &extras));
        }
        Request::SplitPlotCell { text, kind } => {
            return serde_json::to_vec(&plot::split_cell(&text, kind));
        }
        Request::SplitPlotCells { texts, kind } => {
            return serde_json::to_vec(&plot::split_cells(&texts, kind));
        }
        Request::Open { text } => {
            *editor = Editor::new(text);
        }
        Request::Options { mut options } => {
            options.inline_limit = options.inline_limit.clamp(24.0, 4800.0);
            options.font_size = options.font_size.clamp(8.0, 40.0);
            options.line_step = options.line_step.clamp(8.0, 120.0);
            if editor.composing.is_none() {
                editor.options = options;
                editor.advances.clear();
                editor.reset_layout();
            }
        }
        Request::State => {}
        Request::ClearMetrics => {
            editor.metrics.clear();
            editor.advances.clear();
            editor.refresh_metrics();
        }
        Request::MissingMetrics => return serde_json::to_vec(&editor.missing_metrics()),
        Request::Metrics { widths } => {
            editor.metrics.extend(
                widths
                    .into_iter()
                    .filter(|(_, width)| width.is_finite() && *width >= 0.0),
            );
            editor.refresh_metrics();
        }
        Request::Advances { widths } => {
            editor.advances = widths
                .into_iter()
                .filter(|(_, width)| width.is_finite() && *width >= 0.0)
                .collect();
            editor.refresh_metrics();
        }
        Request::Gaps { widths } => {
            editor.gaps = widths
                .into_iter()
                .filter(|(_, width)| width.is_finite() && *width > 0.0)
                .collect();
            editor.refresh_metrics();
        }
        Request::Select { selection } => {
            editor.select(selection);
            return serde_json::to_vec(&editor.selection);
        }
        Request::LineSelection { at } => return serde_json::to_vec(&editor.line_selection(at)),
        Request::ContextSelection { at } => {
            let range = editor.selection.ordered();
            if at < range.start || at > range.end {
                editor.select(Selection {
                    anchor: at,
                    head: at,
                });
            }
            return serde_json::to_vec(&editor.selection);
        }
        Request::StartComposition => editor.start_composition(),
        Request::EndComposition { text } => {
            editor.end_composition(&text);
        }
        Request::Insert { text } => {
            editor.insert(&text);
        }
        Request::ExternalEdit {
            from,
            to,
            text,
            revision,
        } => {
            editor.external_edit(from, to, &text, revision);
        }
        Request::Backspace => {
            editor.backspace();
        }
        Request::SelectAll => editor.select_all(),
        Request::LineBoundary { forward, extend } => editor.move_to_line_boundary(forward, extend),
        Request::DeleteForward => {
            editor.delete_forward();
        }
        Request::DeleteToLineEnd => {
            editor.delete_to_line_end();
        }
        Request::DeleteBackTo { at } => {
            editor.delete_back_to(at);
        }
        Request::Undo => {
            editor.undo();
        }
        Request::Redo => {
            editor.redo();
        }
        Request::PointAt { at, viewport } => {
            return serde_json::to_vec(&editor.point_at_offset(at, viewport));
        }
        Request::StepCharacter { at, forward } => {
            return serde_json::to_vec(&editor.step_character(at, forward));
        }
        Request::View(view) => {
            return serde_json::to_vec(&editor.frame(view));
        }
    }
    serde_json::to_vec(&state(editor, !opening && editor.revision != revision))
}
