//! Golem's layout-map.json (Golem root ADR 0663), read, checked and kept here for the page preview
//! (docs/adr/0352). The screen gets the part that does not grow with the runs, and asks for the runs
//! it needs by the number of the table. Which of them it takes is decided in `app/preview/`.

use crate::guard::{Access, Reach};
use crate::sha256;
use serde::de::{self, Deserializer, IntoDeserializer, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::marker::PhantomData;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// The file Golem writes next to the PDF with --source-map.
const LAYOUT_MAP: &str = "layout-map.json";

/// [left, bottom, right, top] in the PDF's default user space, each times 65536.
type Rect = [i32; 4];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Body,
    Ruby,
    Copy,
    Generated,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Galley,
    Final,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum WritingMode {
    Horizontal,
    Vertical,
}

/// A place in a manuscript: its UTF-8 byte, and its 0-based line and UTF-16 column.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Position {
    byte: u32,
    line: u32,
    column: u32,
}

// ---- the file ----

/// A `T` written as an object: an array of its fields, which serde would take too, is refused.
struct Object<T>(T);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Object<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Fields<T>(PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for Fields<T> {
            type Value = Object<T>;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("an object")
            }
            fn visit_map<A: MapAccess<'de>>(self, map: A) -> Result<Self::Value, A::Error> {
                T::deserialize(de::value::MapAccessDeserializer::new(map)).map(Object)
            }
        }
        deserializer.deserialize_map(Fields(PhantomData))
    }
}

/// A field that may be null but not left out.
fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    Option::deserialize(d)
}

/// One of the words of an enum, written as a string: serde would take an object of the word too.
fn word<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    T::deserialize(Cow::<str>::deserialize(d)?.into_deserializer())
}

#[derive(Deserialize)]
struct RawTable<'a> {
    version: u32,
    #[serde(rename = "pdfSha256")]
    pdf_sha256: String,
    #[serde(deserialize_with = "word")]
    mode: Mode,
    #[serde(borrow)]
    inputs: Vec<Object<RawInput<'a>>>,
    #[serde(borrow)]
    pages: Vec<Object<RawPage<'a>>>,
    runs: Table,
}

#[derive(Deserialize)]
struct RawInput<'a> {
    #[serde(borrow)]
    name: Cow<'a, str>,
    sha256: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPage<'a> {
    media_box: Rect,
    trim_box: Rect,
    #[serde(deserialize_with = "word")]
    writing_mode: WritingMode,
    column_rects: Vec<Rect>,
    first_run_by_column: Vec<Option<u32>>,
    #[serde(borrow)]
    starts: Vec<Option<Object<RawStart<'a>>>>,
    #[serde(borrow, deserialize_with = "nullable")]
    page_start: Option<Object<RawStart<'a>>>,
    #[serde(default, deserialize_with = "folds")]
    folds: Folds,
}

/// The folds of a page, in the coordinates of its boxes (Golem root ADR 0797).
#[derive(Debug, Default, Deserialize, Serialize)]
struct Folds {
    x: Vec<i64>,
    y: Vec<i64>,
}

/// None at all for folds of another shape: the rest of the table is used without them (docs/adr/0356).
fn folds<'de, D: Deserializer<'de>>(d: D) -> Result<Folds, D::Error> {
    let raw = serde_json::Value::deserialize(d)?;
    Ok(Object::deserialize(raw).map_or_else(|_| Folds::default(), |Object(folds)| folds))
}

#[derive(Deserialize)]
struct RawStart<'a> {
    #[serde(borrow)]
    file: Cow<'a, str>,
    position: Object<Position>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRun<'a> {
    id: u32,
    page: u32,
    #[serde(deserialize_with = "nullable")]
    column: Option<u32>,
    /// Checked and dropped: nothing uses it.
    #[serde(rename = "lineId", deserialize_with = "nullable")]
    _line_id: Option<u32>,
    rect: Rect,
    #[serde(borrow)]
    sources: Vec<Object<RawSource<'a>>>,
    #[serde(deserialize_with = "word")]
    role: Role,
}

#[derive(Deserialize)]
struct RawSource<'a> {
    #[serde(borrow)]
    file: Cow<'a, str>,
    start: Object<Position>,
    end: Object<Position>,
}

// ---- the runs kept ----

#[derive(Debug, PartialEq)]
struct PackedRun {
    rect: Rect,
    page: u32,
    /// 0 for none.
    column: u32,
    first_source: u32,
    source_count: u16,
    role: Role,
}

#[derive(Debug, PartialEq)]
struct PackedSource {
    file: u32,
    start: Position,
    end: Position,
}

/// The runs of a table, each at the index of its id.
#[derive(Debug, Default, PartialEq)]
pub struct Table {
    files: Vec<String>,
    runs: Vec<PackedRun>,
    sources: Vec<PackedSource>,
}

fn ordered(rect: &Rect) -> bool {
    rect[0] <= rect[2] && rect[1] <= rect[3]
}

impl Table {
    /// Adds the next run of the file; None when it breaks a rule that needs no other run or page.
    fn add(&mut self, numbers: &mut HashMap<String, u32>, run: RawRun) -> Option<()> {
        if run.id as usize != self.runs.len() || run.column == Some(0) || !ordered(&run.rect) {
            return None;
        }
        self.runs.push(PackedRun {
            rect: run.rect,
            page: run.page,
            column: run.column.unwrap_or(0),
            first_source: u32::try_from(self.sources.len()).ok()?,
            source_count: u16::try_from(run.sources.len()).ok()?,
            role: run.role,
        });
        for Object(source) in run.sources {
            let (Object(start), Object(end)) = (source.start, source.end);
            if start.byte > end.byte {
                return None;
            }
            let file = match numbers.get(source.file.as_ref()) {
                Some(&number) => number,
                None => {
                    let number = u32::try_from(self.files.len()).ok()?;
                    numbers.insert(source.file.clone().into_owned(), number);
                    self.files.push(source.file.into_owned());
                    number
                }
            };
            self.sources.push(PackedSource { file, start, end });
        }
        Some(())
    }

    /// Gives the files their names on the screen; two that become one name become one file.
    fn rename(&mut self, name: impl Fn(&str) -> String) {
        let mut files: Vec<String> = Vec::new();
        let numbers: Vec<u32> = self
            .files
            .iter()
            .map(|file| {
                let file = name(file);
                let at = files.iter().position(|known| *known == file);
                at.unwrap_or_else(|| {
                    files.push(file);
                    files.len() - 1
                }) as u32
            })
            .collect();
        for source in &mut self.sources {
            source.file = numbers[source.file as usize];
        }
        self.files = files;
    }

    fn sources(&self, run: &PackedRun) -> &[PackedSource] {
        let first = run.first_source as usize;
        &self.sources[first..first + usize::from(run.source_count)]
    }

    fn number(&self, file: &str) -> Option<u32> {
        let at = self.files.iter().position(|known| known == file)?;
        u32::try_from(at).ok()
    }

    fn run(&self, id: usize) -> Run {
        let run = &self.runs[id];
        Run {
            id,
            page: run.page,
            column: (run.column != 0).then_some(run.column),
            rect: run.rect,
            sources: self
                .sources(run)
                .iter()
                .map(|source| Source {
                    file: self.files[source.file as usize].clone(),
                    start: source.start,
                    end: source.end,
                })
                .collect(),
            role: run.role,
        }
    }

    /// The runs that `take` accepts, from the first to the last.
    fn select(&self, take: impl Fn(&PackedRun) -> bool) -> Vec<Run> {
        self.runs
            .iter()
            .enumerate()
            .filter(|(_, run)| take(run))
            .map(|(id, _)| self.run(id))
            .collect()
    }

    /// Every run of a page (1-based).
    pub fn page(&self, page: u32) -> Vec<Run> {
        self.select(|run| run.page == page)
    }

    /// The runs with a source that has, or meets at an end, the bytes `start` to `end` of the file.
    pub fn touching(&self, file: &str, start: u32, end: u32) -> Vec<Run> {
        let Some(file) = self.number(file) else {
            return Vec::new();
        };
        self.select(|run| {
            self.sources(run).iter().any(|source| {
                source.file == file && source.start.byte <= end && start <= source.end.byte
            })
        })
    }

    /// For each column with any of the body: where the file begins in it, and its first other file.
    pub fn columns(&self, file: &str) -> Vec<ColumnFirst> {
        let Some(file) = self.number(file) else {
            return Vec::new();
        };
        let mut firsts: BTreeMap<(u32, u32), (Option<Position>, Option<u32>)> = BTreeMap::new();
        let body = |run: &&PackedRun| run.role == Role::Body && run.column != 0;
        for run in self.runs.iter().filter(body) {
            for source in self.sources(run) {
                let (start, other) = firsts.entry((run.page, run.column)).or_default();
                if source.file == file {
                    start.get_or_insert(source.start);
                } else {
                    other.get_or_insert(source.file);
                }
            }
        }
        firsts
            .into_iter()
            .map(|((page, column), (start, other))| ColumnFirst {
                page,
                column,
                start,
                other_file: other.map(|file| self.files[file as usize].clone()),
            })
            .collect()
    }
}

/// The runs go into the table as they are read, so that the whole list is never kept in its long form.
impl<'de> Deserialize<'de> for Table {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Runs;
        impl<'de> Visitor<'de> for Runs {
            type Value = Table;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a list of runs")
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Table, A::Error> {
                let mut table = Table::default();
                let mut numbers = HashMap::new();
                while let Some(Object(run)) = seq.next_element::<Object<RawRun>>()? {
                    table
                        .add(&mut numbers, run)
                        .ok_or_else(|| de::Error::custom("not a run"))?;
                }
                Ok(table)
            }
        }
        deserializer.deserialize_seq(Runs)
    }
}

// ---- what the screen gets ----

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Source {
    file: String,
    start: Position,
    end: Position,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Run {
    id: usize,
    page: u32,
    column: Option<u32>,
    rect: Rect,
    sources: Vec<Source>,
    role: Role,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnFirst {
    page: u32,
    column: u32,
    start: Option<Position>,
    other_file: Option<String>,
}

#[derive(Debug, Serialize)]
struct Start {
    file: String,
    position: Position,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    media_box: Rect,
    trim_box: Rect,
    writing_mode: WritingMode,
    column_rects: Vec<Rect>,
    first_run_by_column: Vec<Option<u32>>,
    starts: Vec<Option<Start>>,
    page_start: Option<Start>,
    folds: Folds,
    /// The file of each column's first run.
    first_file_by_column: Vec<Option<String>>,
}

#[derive(Debug, Serialize)]
struct Input {
    name: String,
    sha256: String,
}

#[derive(Debug, Serialize)]
struct FileFirst {
    file: String,
    run: Run,
}

/// The table without its runs, but for the first ones that the screen needs at once.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutIndex {
    id: u64,
    pdf_sha256: String,
    mode: Mode,
    inputs: Vec<Input>,
    pages: Vec<Page>,
    first_body_runs: Vec<FileFirst>,
    first_run: Option<Run>,
}

fn hex64(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The page for the screen; None when its arrays, its boxes or its first runs do not fit (Golem root ADR 0663 I3).
fn page(
    raw: RawPage,
    number: usize,
    table: &Table,
    name: &impl Fn(&str) -> String,
) -> Option<Page> {
    let columns = raw.column_rects.len();
    let boxes = [&raw.media_box, &raw.trim_box];
    let fits = boxes.into_iter().chain(&raw.column_rects).all(ordered)
        && raw.first_run_by_column.len() == columns
        && raw.starts.len() == columns;
    // a column's first run is a run of that page and column
    let first_of = |(c, id): (usize, &Option<u32>)| {
        id.is_none_or(|id| {
            let run = table.runs.get(id as usize);
            run.is_some_and(|run| run.page as usize == number && run.column as usize == c + 1)
        })
    };
    if !fits || !raw.first_run_by_column.iter().enumerate().all(first_of) {
        return None;
    }
    let start = |Object(start): Object<RawStart>| Start {
        file: name(&start.file),
        position: start.position.0,
    };
    let first_file = |id: &Option<u32>| {
        let source = table.sources(&table.runs[(*id)? as usize]).first()?;
        Some(table.files[source.file as usize].clone())
    };
    Some(Page {
        media_box: raw.media_box,
        trim_box: raw.trim_box,
        writing_mode: raw.writing_mode,
        first_file_by_column: raw.first_run_by_column.iter().map(first_file).collect(),
        column_rects: raw.column_rects,
        first_run_by_column: raw.first_run_by_column,
        starts: raw.starts.into_iter().map(|s| s.map(start)).collect(),
        page_start: raw.page_start.map(start),
        folds: raw.folds,
    })
}

/// The table of a layout-map.json, or None when it is not one of version 1. On Windows the \ of its
/// files separate, as `toolFiles` of app/path.ts has it (docs/adr/0334).
fn parse(json: &str, windows: bool) -> Option<(LayoutIndex, Table)> {
    let Object(raw) = serde_json::from_str::<Object<RawTable>>(json).ok()?;
    let name = |file: &str| {
        if windows {
            file.replace('\\', "/")
        } else {
            file.to_owned()
        }
    };
    let mut table = raw.runs;
    if windows {
        table.rename(name);
    }
    let pages = raw.pages.len();
    let sound = raw.version == 1
        && hex64(&raw.pdf_sha256)
        && raw.inputs.iter().all(|Object(input)| hex64(&input.sha256))
        && table
            .runs
            .iter()
            .all(|run| run.page >= 1 && run.page as usize <= pages);
    if !sound {
        return None;
    }
    let body = |run: &&PackedRun| run.role == Role::Body && run.source_count > 0;
    let mut firsts: Vec<Option<usize>> = vec![None; table.files.len()];
    let mut order = Vec::new();
    for (id, run) in table.runs.iter().enumerate().filter(|(_, run)| body(run)) {
        for source in table.sources(run) {
            if firsts[source.file as usize].is_none() {
                firsts[source.file as usize] = Some(id);
                order.push((source.file, id));
            }
        }
    }
    let first_run = table
        .runs
        .iter()
        .position(|run| body(&run))
        .or((!table.runs.is_empty()).then_some(0));
    let index = LayoutIndex {
        id: 0,
        pdf_sha256: raw.pdf_sha256,
        mode: raw.mode,
        inputs: raw
            .inputs
            .into_iter()
            .map(|Object(input)| Input {
                name: name(&input.name),
                sha256: input.sha256,
            })
            .collect(),
        pages: raw
            .pages
            .into_iter()
            .enumerate()
            .map(|(n, Object(raw))| page(raw, n + 1, &table, &name))
            .collect::<Option<_>>()?,
        first_body_runs: order
            .into_iter()
            .map(|(file, id)| FileFirst {
                file: table.files[file as usize].clone(),
                run: table.run(id),
            })
            .collect(),
        first_run: first_run.map(|id| table.run(id)),
    };
    Some((index, table))
}

/// The table next to a PDF, when it was written for the bytes of this PDF (docs/adr/0238 I4). An error
/// is for a path out of reach alone; a table that is absent or broken is none.
fn read(reach: &Reach, pdf: &Path) -> Result<Option<(LayoutIndex, Table)>, String> {
    let map = pdf.with_file_name(LAYOUT_MAP);
    reach.check(pdf, Access::Read)?;
    reach.check(&map, Access::Read)?;
    let parsed = std::fs::read_to_string(map)
        .ok()
        .and_then(|json| parse(&json, cfg!(windows)));
    Ok(parsed
        .filter(|(index, _)| sha256::file_hex(pdf).is_ok_and(|digest| digest == index.pdf_sha256)))
}

// ---- the tables open ----

/// The tables open, by number; each belongs to the window that opened it.
#[derive(Default)]
pub struct Tables(Mutex<State>);

#[derive(Default)]
struct State {
    next: u64,
    open: BTreeMap<u64, (String, Arc<Table>)>,
    /// How often each window closed all of its tables.
    generations: BTreeMap<String, u64>,
}

impl Tables {
    fn state(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The window's generation, for `open`: a table that was being read when the window closed all of
    /// its tables is not kept.
    pub fn generation(&self, window: &str) -> u64 {
        let state = self.state();
        state.generations.get(window).copied().unwrap_or(0)
    }

    /// Reads the table next to the PDF and keeps it for the window.
    pub fn open(
        &self,
        window: &str,
        generation: u64,
        reach: &Reach,
        pdf: &Path,
    ) -> Result<Option<LayoutIndex>, String> {
        Ok(
            read(reach, pdf)?
                .and_then(|(index, table)| self.keep(window, generation, index, table)),
        )
    }

    fn keep(
        &self,
        window: &str,
        generation: u64,
        index: LayoutIndex,
        table: Table,
    ) -> Option<LayoutIndex> {
        let mut state = self.state();
        if state.generations.get(window).copied().unwrap_or(0) != generation {
            return None;
        }
        let id = state.next;
        state.next += 1;
        state.open.insert(id, (window.to_owned(), Arc::new(table)));
        Some(LayoutIndex { id, ..index })
    }

    /// The window's own table of the number.
    pub fn get(&self, window: &str, id: u64) -> Option<Arc<Table>> {
        let state = self.state();
        let (owner, table) = state.open.get(&id)?;
        (owner == window).then(|| Arc::clone(table))
    }

    /// Closes the window's table of the number, or every table of the window.
    pub fn close(&self, window: &str, id: Option<u64>) {
        let mut state = self.state();
        if id.is_none() {
            *state.generations.entry(window.to_owned()).or_default() += 1;
        }
        state
            .open
            .retain(|number, (owner, _)| owner != window || id.is_some_and(|id| id != *number));
    }
}

#[cfg(test)]
#[path = "layout_map_tests.rs"]
mod tests;
