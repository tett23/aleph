//! Read-only EPUB sessions for Aleph (docs/adr/0249).
//! Megillah owns parsing, navigation and the document sent to the browser.
//! The error texts say what to do next (docs/adr/0189).

use crate::messages::{internal, with_cause};
use crate::platform;
use megillah::{Book, ContentsEntry, Limits, Node, Reader, RenderSettings, Target};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::Path;
use std::sync::{Arc, Mutex};

type Result<T> = std::result::Result<T, String>;

/// Check both the supplied path and the resolved file using the host's reach.
pub fn load(path: &Path, authorize: impl Fn(&Path) -> Result<()>) -> Result<Book> {
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("epub"))
    {
        return Err(internal(&format!(
            "error[A11009]: 拡張子が epub でないファイルを EPUB として開こうとしました：{}",
            path.display()
        )));
    }
    authorize(path)?;
    let resolved = path.canonicalize().map_err(|e| file_error(path, e))?;
    authorize(&resolved)?;
    let file = platform::open_nofollow(&resolved).map_err(|e| file_error(path, e))?;
    let metadata = file.metadata().map_err(|e| file_error(path, e))?;
    if !metadata.is_file() {
        return Err(format!(
            "error[A11011]: {} は通常のファイルではないため、EPUB として開けません。ファイルツリーで EPUB のファイルを選んでください",
            path.display()
        ));
    }
    let limits = Limits::default();
    if metadata.len() > limits.input_bytes as u64 {
        return Err(format!(
            "error[A11012]: {} は {} バイトより大きいため、開けません。画像を減らすなどして EPUB を小さくしてから、もう一度開いてください",
            path.display(),
            limits.input_bytes
        ));
    }
    let mut bytes = Vec::new();
    file.take(limits.input_bytes as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| file_error(path, e))?;
    megillah::open(&bytes, limits).map_err(|e| {
        with_cause(
            &format!(
                "error[A11013]: {} を EPUB として読めませんでした。EPUB の形が壊れていないかを確かめ、作りなおしてから、もう一度開いてください",
                path.display()
            ),
            e,
        )
    })
}

/// Only the application windows which can own a book tab may invoke its reader.
pub fn check_window(label: &str) -> Result<()> {
    if label == "main" {
        Ok(())
    } else {
        Err(internal(&format!(
            "error[A11023]: メインのウィンドウでないウィンドウ {label} から EPUB を開こうとしました"
        )))
    }
}

/// The window of the tab closed while the book was being opened.
pub fn window_closed() -> String {
    "error[A11024]: EPUB を開いているあいだにウィンドウが閉じられました。ウィンドウを開きなおしてから、もう一度 EPUB を開いてください".into()
}

fn file_error(path: &Path, error: std::io::Error) -> String {
    with_cause(
        &format!(
            "error[A11010]: {} を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、ファイルツリーでもう一度開いてください",
            path.display()
        ),
        error,
    )
}

fn unshown(error: megillah::Error) -> String {
    with_cause(
        "error[A11014]: EPUB の章を表示できませんでした。EPUB の形が壊れていないかを確かめ、作りなおしてから、もう一度開いてください",
        error,
    )
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    Follow { href: String },
    Contents { index: usize },
    Step { direction: i8 },
    Back,
    Settings { vertical: bool, font_size: u16 },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    session: String,
    sha256: String,
    chapter_index: usize,
    chapter_count: usize,
    can_back: bool,
    vertical: bool,
    font_size: u16,
    chapter_html: String,
    element_id: Option<String>,
    contents: Vec<Toc>,
    diagnostics: Vec<String>,
}

#[derive(Clone, Serialize)]
struct Toc {
    label: String,
    index: Option<usize>,
    children: Vec<Toc>,
}

fn make_toc(entries: &[ContentsEntry], targets: &mut Vec<Target>) -> Vec<Toc> {
    entries
        .iter()
        .map(|entry| {
            let index = entry.target.as_ref().map(|target| {
                let index = targets.len();
                targets.push(target.clone());
                index
            });
            Toc {
                label: entry.label.clone(),
                index,
                children: make_toc(&entry.children, targets),
            }
        })
        .collect()
}

fn diagnostics(node: &Node, notices: &mut Vec<String>) {
    match node {
        Node::Fallback(message, item) => notices.push(format!("{item}: {message}")),
        Node::Element(_, nodes) => {
            for node in nodes {
                diagnostics(node, notices);
            }
        }
        _ => {}
    }
}

struct OpenBook {
    reader: Reader,
    contents: Vec<Toc>,
    targets: Vec<Target>,
}

impl OpenBook {
    fn new(book: Book) -> Self {
        let mut targets = Vec::new();
        let contents = make_toc(book.contents(), &mut targets);
        Self {
            reader: Reader::new(book),
            contents,
            targets,
        }
    }

    fn snapshot(&self, session: String) -> Result<Snapshot> {
        let reader = &self.reader;
        let position = reader.position();
        let mut notices = Vec::new();
        if let Ok(chapter) = reader.book().chapter(position.spine_index) {
            diagnostics(&chapter, &mut notices);
        }
        dedup_notices(&mut notices);
        Ok(Snapshot {
            session,
            sha256: position.sha256.clone(),
            chapter_index: position.spine_index,
            chapter_count: reader.book().chapter_count(),
            can_back: reader.can_back(),
            vertical: reader.settings().vertical,
            font_size: reader.settings().font_size,
            chapter_html: reader.document().map_err(unshown)?,
            element_id: position.element_id.clone(),
            contents: self.contents.clone(),
            diagnostics: notices,
        })
    }

    fn apply(&mut self, action: Action) -> Result<()> {
        match action {
            Action::Follow { href } => self.reader.follow(&href).map_err(|e| {
                with_cause(
                    &format!(
                        "error[A11015]: リンク先 {href} を開けませんでした。EPUB の中のリンク先を確かめるか、目次から章を選んでください"
                    ),
                    e,
                )
            }),
            Action::Contents { index } => {
                let target = self.targets.get(index).ok_or_else(|| {
                    internal(&format!("error[A11018]: 目次の {index} 番目の項目がありません"))
                })?;
                self.reader.open_target(target.clone()).map_err(|e| {
                    with_cause(
                        "error[A11016]: 目次の項目の先を開けませんでした。EPUB の目次のリンク先を確かめるか、ほかの項目を選んでください",
                        e,
                    )
                })
            }
            Action::Step { direction } if matches!(direction, -1 | 1) => self
                .reader
                .step(direction.into())
                .map_err(|e| with_cause("error[A11017]: 隣の章を開けませんでした。目次から章を選んでください", e)),
            Action::Step { direction } => Err(internal(&format!(
                "error[A11019]: 章の移動方向 {direction} が -1 でも 1 でもありません"
            ))),
            Action::Back => {
                self.reader.back();
                Ok(())
            }
            Action::Settings {
                vertical,
                font_size,
            } => {
                self.reader.set_settings(RenderSettings {
                    vertical,
                    font_size,
                });
                Ok(())
            }
        }
    }
}

fn dedup_notices(notices: &mut Vec<String>) {
    let mut seen = std::collections::BTreeSet::new();
    notices.retain(|notice| seen.insert(notice.clone()));
}

struct Session {
    window: String,
    book: Arc<Mutex<OpenBook>>,
}

#[derive(Default)]
struct State {
    next_id: u64,
    sessions: BTreeMap<String, Session>,
}

#[derive(Default)]
pub struct Readers(Mutex<State>);

fn closed() -> String {
    "error[A11020]: この EPUB のタブは閉じています。ファイルツリーで EPUB をもう一度開いてください"
        .to_owned()
}

fn locked() -> String {
    internal("error[A11021]: EPUB の表示の状態をロックできません")
}

impl Readers {
    pub fn open(&self, window: &str, book: Book) -> Result<Snapshot> {
        let book = OpenBook::new(book);
        let id = {
            let mut state = self.0.lock().map_err(|_| locked())?;
            state.next_id = state
                .next_id
                .checked_add(1)
                .ok_or_else(|| internal("error[A11022]: EPUB の表示の番号が上限に達しました"))?;
            state.next_id.to_string()
        };
        let view = book.snapshot(id.clone())?;
        self.0.lock().map_err(|_| locked())?.sessions.insert(
            id,
            Session {
                window: window.to_owned(),
                book: Arc::new(Mutex::new(book)),
            },
        );
        Ok(view)
    }

    pub fn update(&self, window: &str, session: &str, action: Action) -> Result<Snapshot> {
        let book = {
            let state = self.0.lock().map_err(|_| locked())?;
            Arc::clone(
                &state
                    .sessions
                    .get(session)
                    .filter(|entry| entry.window == window)
                    .ok_or_else(closed)?
                    .book,
            )
        };
        let mut book = book.lock().map_err(|_| locked())?;
        book.apply(action)?;
        book.snapshot(session.to_owned())
    }

    pub fn close(&self, window: &str, session: &str) -> Result<()> {
        let mut state = self.0.lock().map_err(|_| locked())?;
        if let Some(entry) = state.sessions.get(session) {
            if entry.window != window {
                return Err(closed());
            }
            state.sessions.remove(session);
        }
        Ok(())
    }

    pub fn close_window(&self, window: &str) {
        if let Ok(mut state) = self.0.lock() {
            state.sessions.retain(|_, entry| entry.window != window);
        }
    }
}

#[cfg(test)]
#[path = "epub_tests.rs"]
mod tests;
