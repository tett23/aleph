//! The interface of engine-prototype.wasm: JSON requests in, JSON responses
//! out, through two buffers. The names start with `prototype_` so that they
//! do not meet the exports of engine.wasm.

use std::cell::RefCell;
use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::{Caret, Direction, Engine, Frame, Language, Metrics, Viewport};

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum LanguageName {
    Markdown,
    Golem,
}

#[derive(Deserialize)]
struct MetricsRequest {
    /// Advances by character (a string of one character).
    advances: HashMap<String, f64>,
    default_advance: f64,
    line_pitch: f64,
}

#[derive(Deserialize)]
struct ViewportRequest {
    block: f64,
    inline: f64,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Request {
    Open {
        text: String,
        language: LanguageName,
        metrics: MetricsRequest,
        viewport: ViewportRequest,
    },
    Viewport {
        viewport: ViewportRequest,
    },
    Scroll {
        to: f64,
    },
    Frame,
    Select {
        anchor: usize,
        head: usize,
    },
    Insert {
        text: String,
    },
    Replace {
        from: usize,
        to: usize,
        text: String,
    },
    Delete {
        forward: bool,
    },
    Move {
        direction: Direction,
        extend: bool,
    },
    Page {
        forward: bool,
    },
    Hit {
        block: f64,
        inline: f64,
    },
    Text,
    Memory,
}

#[derive(Serialize)]
struct Response<'a> {
    #[serde(skip_serializing_if = "Option::is_none")]
    frame: Option<Frame>,
    #[serde(skip_serializing_if = "Option::is_none")]
    caret: Option<Caret>,
    #[serde(skip_serializing_if = "Option::is_none")]
    selection: Option<(usize, usize)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    offset: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    memory: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'a str>,
}

const EMPTY: Response = Response {
    frame: None,
    caret: None,
    selection: None,
    offset: None,
    text: None,
    memory: None,
    error: None,
};

struct Session {
    engine: Option<Engine>,
    request: Vec<u8>,
    response: Vec<u8>,
}

thread_local! {
    static SESSION: RefCell<Session> = const {
        RefCell::new(Session { engine: None, request: Vec::new(), response: Vec::new() })
    };
}

#[unsafe(no_mangle)]
extern "C" fn prototype_request_buffer(size: usize) -> *mut u8 {
    SESSION.with_borrow_mut(|session| {
        session.request.resize(size, 0);
        session.request.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
extern "C" fn prototype_response_buffer() -> *const u8 {
    SESSION.with_borrow(|session| session.response.as_ptr())
}

/// Runs the request in the request buffer and returns the length of the
/// response.
#[unsafe(no_mangle)]
extern "C" fn prototype_dispatch() -> usize {
    SESSION.with_borrow_mut(|session| {
        let response = match serde_json::from_slice::<Request>(&session.request) {
            Ok(request) => execute(&mut session.engine, request),
            Err(_) => serde_json::to_vec(&Response {
                error: Some("bad request"),
                ..EMPTY
            }),
        };
        session.response = response.unwrap_or_default();
        session.response.len()
    })
}

fn state(engine: &mut Engine, frame: bool) -> Response<'static> {
    Response {
        frame: frame.then(|| engine.frame()),
        caret: Some(engine.caret()),
        selection: Some(engine.selection()),
        ..EMPTY
    }
}

fn execute(slot: &mut Option<Engine>, request: Request) -> serde_json::Result<Vec<u8>> {
    if let Request::Open {
        text,
        language,
        metrics,
        viewport,
    } = request
    {
        let metrics = Metrics {
            advances: metrics
                .advances
                .into_iter()
                .filter_map(|(key, value)| {
                    let mut chars = key.chars();
                    match (chars.next(), chars.next()) {
                        (Some(c), None) => Some((c, value)),
                        _ => None,
                    }
                })
                .collect(),
            default_advance: metrics.default_advance,
            line_pitch: metrics.line_pitch,
        };
        let language = match language {
            LanguageName::Markdown => Language::Markdown,
            LanguageName::Golem => Language::Golem,
        };
        let viewport = Viewport {
            block: viewport.block,
            inline: viewport.inline,
        };
        let engine = slot.insert(Engine::open(&text, language, metrics, viewport));
        return serde_json::to_vec(&state(engine, true));
    }
    let Some(engine) = slot.as_mut() else {
        return serde_json::to_vec(&Response {
            error: Some("no text is open"),
            ..EMPTY
        });
    };
    let response = match request {
        Request::Open { .. } => unreachable!(),
        Request::Viewport { viewport } => {
            engine.set_viewport(Viewport {
                block: viewport.block,
                inline: viewport.inline,
            });
            state(engine, true)
        }
        Request::Scroll { to } => {
            engine.user_scroll(to);
            state(engine, true)
        }
        Request::Frame => state(engine, true),
        Request::Select { anchor, head } => {
            engine.select(anchor, head);
            state(engine, false)
        }
        Request::Insert { text } => {
            engine.insert(&text);
            state(engine, true)
        }
        Request::Replace { from, to, text } => {
            engine.replace(from, to, &text);
            state(engine, true)
        }
        Request::Delete { forward } => {
            engine.delete(forward);
            state(engine, true)
        }
        Request::Move { direction, extend } => {
            engine.move_caret(direction, extend);
            state(engine, false)
        }
        Request::Page { forward } => {
            engine.page(forward);
            state(engine, true)
        }
        Request::Hit { block, inline } => Response {
            offset: Some(engine.hit(block, inline)),
            ..EMPTY
        },
        Request::Text => Response {
            text: Some(engine.text()),
            ..EMPTY
        },
        Request::Memory => Response {
            memory: Some(memory_bytes()),
            ..EMPTY
        },
    };
    serde_json::to_vec(&response)
}

/// The size of the linear memory of the module, in bytes.
fn memory_bytes() -> usize {
    #[cfg(target_arch = "wasm32")]
    {
        core::arch::wasm32::memory_size(0) * 65_536
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        0
    }
}
