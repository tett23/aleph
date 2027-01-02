//! Manuscript conversion via `golem import` and chapter registration (ADR 0061, ADR 0116).
use crate::fsops::project_of;
use crate::guard::{self, Access, Reach};
use crate::process::{self, Out};
use crate::stops::{Stop, Stops};
use crate::tree_move::{self, DiskWrite, Document, WritePlan};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use tauri::{AppHandle, Manager};

pub mod again;
mod latex;
mod manifest;
mod record;

use latex::{Given, Sheets, StyleAddition};
use record::{Dialect, Slot};

type Result<T> = std::result::Result<T, String>;
const MANIFEST: &str = "manifest.toml";
/// Takes the limits of calculation and memory off a LaTeX import (docs/adr/0374).
const NO_LIMITS: &str = "--no-resource-limits";

static DIAG_LINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(.+?):(\d+):(\d+):\s*(warning|error)\[([^\]]+)\]:\s*(.*)$").unwrap()
});

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChapterMode {
    Add,
    Toggle,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportFormat {
    Gfm,
    Zenn,
    Latex,
    Tikz,
}

impl ImportFormat {
    /// Markdown and TikZ go through the standard input. LaTeX is read from its place in the book, with
    /// the unsaved files on the standard input (docs/adr/0369).
    fn args(self, source: &Path, project: Option<&Path>) -> Vec<String> {
        let source = source.to_string_lossy();
        let project = project.map(Path::to_string_lossy);
        let words: Vec<&str> = match self {
            Self::Gfm => vec!["markdown", "--dialect", "gfm", "-", "--output", "-"],
            Self::Zenn => vec!["markdown", "--dialect", "zenn", "-", "--output", "-"],
            Self::Tikz => vec!["tikz", "-", "--output", "-"],
            Self::Latex => ["latex", &source]
                .into_iter()
                .chain(project.iter().flat_map(|project| ["--project", project]))
                .chain(["--snapshot-stdin", "--output", "-", "--format", "json"])
                .collect(),
        };
        std::iter::once("import")
            .chain(words)
            .map(str::to_owned)
            .collect()
    }

    /// The dialect of Markdown, which a record keeps (docs/adr/0368).
    fn dialect(self) -> Option<Dialect> {
        match self {
            Self::Gfm => Some(Dialect::Gfm),
            Self::Zenn => Some(Dialect::Zenn),
            Self::Latex | Self::Tikz => None,
        }
    }

    fn expected_extension(self) -> &'static str {
        match self {
            Self::Gfm | Self::Zenn => "md",
            Self::Latex | Self::Tikz => "tex",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Gfm => "GFM",
            Self::Zenn => "Zenn Markdown",
            Self::Latex => "LaTeX",
            Self::Tikz => "TikZ",
        }
    }
}

/// What an import gives the screen (docs/adr/0374).
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Conversion<T> {
    Done {
        value: T,
    },
    /// The stop came before golem ended.
    Cancelled,
    /// G10110: over the limits of calculation or memory.
    Limited,
    /// G10111: the output did not pass golem's own check, or the module broke.
    Broken,
}

/// Why an import has no result.
#[derive(Debug, PartialEq, Eq)]
enum Halt {
    Cancelled,
    Limited,
    Broken,
    Error(String),
}

impl From<String> for Halt {
    fn from(error: String) -> Self {
        Self::Error(error)
    }
}

type Halted<T> = std::result::Result<T, Halt>;

impl<T> Conversion<T> {
    fn of(result: Halted<T>) -> Result<Self> {
        match result {
            Ok(value) => Ok(Self::Done { value }),
            Err(Halt::Cancelled) => Ok(Self::Cancelled),
            Err(Halt::Limited) => Ok(Self::Limited),
            Err(Halt::Broken) => Ok(Self::Broken),
            Err(Halt::Error(error)) => Err(error),
        }
    }
}

/// An error that comes once the stop is asked is not told: the writer gave the import up.
fn unless_stopped<T>(stop: &Stop, result: Halted<T>) -> Halted<T> {
    result.map_err(|halt| if stop.asked() { Halt::Cancelled } else { halt })
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportDiagnostic {
    /// The file that the source reads, when the line is not of the source itself (docs/adr/0369).
    pub file: Option<String>,
    pub line: usize,
    pub column: usize,
    pub severity: String,
    pub code: String,
    pub message: String,
    pub snippet: Option<String>,
    pub is_preamble: bool,
    pub is_unsupported: bool,
    pub output_line: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionPreview {
    #[serde(serialize_with = "crate::web_path::one")]
    pub source: PathBuf,
    #[serde(serialize_with = "crate::web_path::one")]
    pub destination: PathBuf,
    #[serde(serialize_with = "crate::web_path::opt")]
    pub project: Option<PathBuf>,
    pub format: ImportFormat,
    pub overwrite: bool,
    pub revision: String,
    pub source_text: String,
    pub existing_gm: Option<String>,
    pub gm: String,
    pub diagnostics: Vec<ImportDiagnostic>,
    pub raw_stderr: String,
    /// The manuscripts whose Markdown is gone (docs/adr/0368).
    #[serde(serialize_with = "crate::web_path::many")]
    pub orphans: Vec<PathBuf>,
    /// What style.toml lacks for the theorems of a LaTeX source (docs/adr/0369).
    pub style: StyleAddition,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionOutcome {
    #[serde(serialize_with = "crate::web_path::one")]
    pub destination: PathBuf,
    #[serde(serialize_with = "crate::web_path::opt")]
    pub project: Option<PathBuf>,
    pub chapter_registered: bool,
    pub style_appended: bool,
}

#[derive(Serialize)]
pub struct ManifestUpdate {
    text: String,
    registered: bool,
}

struct Manifest {
    path: PathBuf,
    text: String,
    chapter: String,
}

struct Preparation {
    root: PathBuf,
    source: PathBuf,
    /// The book of the source.
    project: Option<PathBuf>,
    destination: PathBuf,
    old_destination: Option<String>,
    manifest: Option<Manifest>,
    format: ImportFormat,
    /// The record of what the destination was imported from (docs/adr/0368).
    slot: Slot,
    sheets: Sheets,
    /// The writer chose to convert without the limits (docs/adr/0374).
    no_limits: bool,
}

impl Preparation {
    fn revision(&self, input: &str, gm: &str) -> String {
        let manifest = self.manifest.as_ref().map(|m| (&m.path, &m.text));
        let bytes = serde_json::to_vec(&(
            &self.root,
            &self.source,
            &self.destination,
            &self.old_destination,
            manifest,
            &self.format,
            &self.slot.text,
            input,
            gm,
        ))
        .expect("conversion fields are UTF-8");
        crate::sha256::hex(&bytes)
    }
}

fn checked_path(reach: &Reach, path: &Path, access: Access) -> Result<PathBuf> {
    if path.components().any(|c| c == Component::ParentDir) {
        return Err(format!(
            "error[A14002]: 不正なファイルのパスです：{}",
            path.display()
        ));
    }
    reach.check(path, access)?;
    guard::resolve(path)
        .filter(|p| p.to_str().is_some())
        .ok_or_else(|| {
            format!(
                "error[A14003]: ファイルのパスを確かめられません：{}",
                path.display()
            )
        })
}

fn has_extension(path: &Path, extension: &str) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
}

fn workspace(roots: &[PathBuf], path: &Path) -> Result<PathBuf> {
    roots
        .iter()
        .filter(|root| path.starts_with(root))
        .max_by_key(|root| root.components().count())
        .cloned()
        .ok_or_else(|| {
            format!(
                "error[A14004]: 登録済みのワークスペースの外です：{}",
                path.display()
            )
        })
}

fn planned_manifest(
    reach: &Reach,
    root: &Path,
    project: &Path,
    destination: &Path,
) -> Result<Manifest> {
    let path = project.join(MANIFEST);
    reach.check(&path, Access::Read)?;
    reach.check(&path, Access::Write)?;
    let text = tree_move::inspect_text(root, &path)?
        .ok_or_else(|| format!("error[A14005]: {} が見つかりません", path.display()))?;
    let chapter = destination
        .strip_prefix(project)
        .ok()
        // manifest.toml has `/` between names on Windows too
        .and_then(record::slashed)
        .filter(|path| !path.is_empty())
        .ok_or_else(|| {
            format!(
                "error[A14006]: プロジェクトの外です：{}",
                destination.display()
            )
        })?;
    Ok(Manifest {
        path,
        text,
        chapter,
    })
}

fn prepare(
    reach: &Reach,
    roots: &[PathBuf],
    source: &Path,
    project: Option<&Path>,
    format: ImportFormat,
    destination: Option<&Path>,
) -> Result<Preparation> {
    let ext = format.expected_extension();
    if !has_extension(source, ext) {
        return Err(format!(
            "error[A14007]: {} 形式は .{ext} ファイルにだけ使えます：{}",
            format.label(),
            source.display()
        ));
    }
    let source = checked_path(reach, source, Access::Read)?;
    if !has_extension(&source, ext) || !source.is_file() {
        return Err(format!(
            "error[A14008]: 原稿ファイルが見つかりません：{}",
            source.display()
        ));
    }
    let root = workspace(roots, &source)?;
    let destination = match destination {
        Some(path) => checked_destination(reach, &root, path)?,
        None => source.with_extension("gm"),
    };
    reach.check(&destination, Access::Read)?;
    reach.check(&destination, Access::Write)?;
    for path in [&source, &destination] {
        // Git's own troubles are told by the Git panel
        if crate::git::is_unsettled(path).unwrap_or(false) {
            return Err(unsettled(path));
        }
    }
    let old_destination = tree_move::inspect_text(&root, &destination)?;
    let slot = Slot::of(&root, &destination)?;
    reach.check(&slot.path, Access::Write)?;
    let detected = project_of(&root, &source);
    if let Some(project) = project {
        let project = checked_path(reach, project, Access::Read)?;
        if detected.as_ref() != Some(&project) {
            return Err(format!(
                "error[A14013]: プロジェクトが変わりました：{}",
                source.display()
            ));
        }
    }
    let manifest = project_of(&root, &destination)
        .as_deref()
        .map(|project| planned_manifest(reach, &root, project, &destination))
        .transpose()?;
    Ok(Preparation {
        root,
        source,
        project: detected,
        destination,
        old_destination,
        manifest,
        format,
        slot,
        sheets: Sheets::default(),
        no_limits: false,
    })
}

/// A manuscript that an import goes to by its record, not by the name of the Markdown (docs/adr/0368).
fn checked_destination(reach: &Reach, root: &Path, path: &Path) -> Result<PathBuf> {
    let path = checked_path(reach, path, Access::Read)?;
    if !has_extension(&path, "gm") || !path.starts_with(root) {
        return Err(format!(
            "error[A14029]: 取り込み先の原稿ではありません：{}",
            path.display()
        ));
    }
    Ok(path)
}

fn unsettled(path: &Path) -> String {
    format!(
        "error[A14022]: {} に、Git の競合が残っています。先に競合を直してください",
        path.display()
    )
}

fn byte_offset_to_line(text: &str, offset: usize) -> usize {
    text[..offset.min(text.len())]
        .bytes()
        .filter(|&b| b == b'\n')
        .count()
        + 1
}

/// Parses `golem import` stderr diagnostics and locates raw snippets in `gm`
/// in source order so both input and output panes can highlight them (ADR 0061). Golem names the source
/// as it was given: `-`, or the path of a LaTeX source (ADR 0369).
fn parse_import_diagnostics(stderr: &str, gm: &str, source: &Path) -> Vec<ImportDiagnostic> {
    let mut diagnostics = Vec::new();
    let mut lines = stderr.lines().peekable();
    let mut output_cursor = 0usize;
    while let Some(line) = lines.next() {
        let Some(caps) = DIAG_LINE.captures(line) else {
            continue;
        };
        let file = Some(&caps[1])
            .filter(|name| *name != "-" && Path::new(name) != source)
            .map(str::to_owned);
        let src_line = caps[2].parse::<usize>().unwrap_or(1);
        let column = caps[3].parse::<usize>().unwrap_or(1);
        let severity = caps[4].to_owned();
        let code = caps[5].to_owned();
        let message = caps[6].to_owned();
        let snippet = lines
            .peek()
            .and_then(|next| next.strip_prefix("  | "))
            .map(str::to_owned);
        if snippet.is_some() {
            lines.next();
        }
        let is_preamble = code == "G10102";
        let is_unsupported = matches!(code.as_str(), "G10100" | "G10102");
        let output_line = snippet.as_deref().filter(|s| !s.is_empty()).and_then(|s| {
            if let Some(pos) = gm[output_cursor..].find(s) {
                let abs = output_cursor + pos;
                output_cursor = abs + s.len();
                Some(byte_offset_to_line(gm, abs))
            } else {
                gm.find(s).map(|abs| byte_offset_to_line(gm, abs))
            }
        });
        diagnostics.push(ImportDiagnostic {
            file,
            line: src_line,
            column,
            severity,
            code,
            message,
            snippet,
            is_preamble,
            is_unsupported,
            output_line,
        });
    }
    diagnostics
}

fn is_missing_import_subcommand(code: i32, stderr: &str) -> bool {
    stderr.contains("unknown")
        || stderr.contains("Invalid")
        || (code == 2 && stderr.contains("import"))
}

/// How Golem says that it stopped a conversion: the code of an error, and not the words of the manuscript,
/// which it quotes in the lines that begin with `  | ` (docs/adr/0374).
fn stopped_by(stderr: &str) -> Option<Halt> {
    stderr
        .lines()
        .filter(|line| !line.starts_with("  | "))
        .filter_map(|line| DIAG_LINE.captures(line))
        .filter(|caps| &caps[4] == "error")
        .find_map(|caps| match &caps[5] {
            "G10110" => Some(Halt::Limited),
            "G10111" => Some(Halt::Broken),
            _ => None,
        })
}

fn unsupported(label: &str, detail: &str) -> String {
    format!("error[A14011]: この Golem は golem import（{label} 変換）に対応していません。新しい版に更新してください。以前の変換器には切り替えません：{detail}")
}

/// Runs `golem import` with UTF-8 stdin/stdout. Never falls back to a legacy converter (ADR 0061). None when
/// the stop was asked before it ended (docs/adr/0374).
fn golem_import(
    golem: &Path,
    cwd: &Path,
    reach: &Reach,
    args: &[String],
    input: &str,
    stop: &Stop,
) -> Result<Option<Out>> {
    guard::allowed("golem", args, cwd, reach)?;
    process::run_input_stoppable(golem, cwd, args, input, stop).map_err(|e| {
        format!("error[A14010]: golem import に対応した Golem を起動できませんでした。以前の変換器には切り替えません：{e}")
    })
}

/// The output and the diagnostics of a `golem import` that ended well.
fn finished(format: ImportFormat, out: Out) -> Result<(String, String)> {
    if out.code != 0 {
        let detail = if !out.stderr.trim().is_empty() {
            out.stderr.trim().to_owned()
        } else {
            out.code.to_string()
        };
        if is_missing_import_subcommand(out.code, &out.stderr) {
            return Err(unsupported(format.label(), &detail));
        }
        return Err(format!(
            "error[A14012]: golem import に失敗しました（{}）：{detail}",
            format.label()
        ));
    }
    Ok((out.stdout, out.stderr))
}

/// A `golem import` of Markdown for a manuscript imported again, which nothing stops.
fn run_golem_import(
    golem: &Path,
    cwd: &Path,
    reach: &Reach,
    format: ImportFormat,
    args: &[String],
    input: &str,
) -> Result<(String, String)> {
    let out = golem_import(golem, cwd, reach, args, input, &Stop::NEVER)?;
    finished(format, out.expect("nothing can stop this run"))
}

fn read_source_text(
    plan: &Preparation,
    live: Option<String>,
) -> Result<(String, Option<Document>)> {
    match live {
        Some(text) => Ok((text, None)),
        None => {
            let text = tree_move::inspect_text(&plan.root, &plan.source)?.ok_or_else(|| {
                format!("error[A14005]: {} が見つかりません", plan.source.display())
            })?;
            let doc = Document {
                path: plan.source.clone(),
                text: text.clone(),
            };
            Ok((text, Some(doc)))
        }
    }
}

/// A manuscript as Golem converted it.
struct Converted {
    gm: String,
    stderr: String,
    style: StyleAddition,
    /// What Golem was given of the book, for LaTeX.
    given: Option<Given>,
}

impl Converted {
    fn revision(&self, plan: &Preparation, source_text: &str) -> String {
        let revision = plan.revision(source_text, &self.gm);
        match &self.given {
            Some(given) => given.revision(&revision, &self.style),
            None => revision,
        }
    }
}

fn convert(
    golem: &Path,
    reach: &Reach,
    plan: &Preparation,
    source_text: &str,
    stop: &Stop,
) -> Halted<Converted> {
    let given = matches!(plan.format, ImportFormat::Latex)
        .then(|| Given::of(reach, plan, source_text))
        .transpose()?;
    let mut args = plan.format.args(&plan.source, plan.project.as_deref());
    args.extend(plan.no_limits.then(|| NO_LIMITS.to_owned()));
    let stdin = given.as_ref().map(Given::stdin);
    let input = stdin.as_deref().unwrap_or(source_text);
    let out = golem_import(golem, &plan.root, reach, &args, input, stop)?.ok_or(Halt::Cancelled)?;
    if let Some(halt) = Some(&out)
        .filter(|out| out.code != 0)
        .and_then(|out| stopped_by(&out.stderr))
    {
        return Err(halt);
    }
    let (stdout, stderr) = finished(plan.format, out)?;
    let (gm, style) = match given {
        Some(_) => latex::answer(&stdout)?,
        None => (stdout, StyleAddition::None),
    };
    Ok(Converted {
        gm,
        stderr,
        style,
        given,
    })
}

fn preview_with_golem(
    golem: &Path,
    reach: &Reach,
    plan: Preparation,
    live: Option<String>,
    stop: &Stop,
) -> Halted<ConversionPreview> {
    let (source_text, _) = read_source_text(&plan, live)?;
    let converted = convert(golem, reach, &plan, &source_text, stop)?;
    let revision = converted.revision(&plan, &source_text);
    let Converted {
        gm,
        stderr: raw_stderr,
        style,
        ..
    } = converted;
    let diagnostics = parse_import_diagnostics(&raw_stderr, &gm, &plan.source);
    let project = plan
        .manifest
        .as_ref()
        .and_then(|m| m.path.parent().map(Path::to_owned));
    let overwrite = plan.old_destination.is_some();
    let orphans = again::orphans(&plan);
    Ok(ConversionPreview {
        source: plan.source,
        destination: plan.destination,
        project,
        format: plan.format,
        overwrite,
        revision,
        source_text,
        existing_gm: plan.old_destination,
        gm,
        diagnostics,
        raw_stderr,
        orphans,
        style,
    })
}

/// Recorded as a move is, so that a write that is stopped can go back (docs/adr/0339).
fn write(roots: &[PathBuf], records: &Path, plan: WritePlan) -> Result<()> {
    settled(tree_move::apply_writes(&plan, roots, Some(records))?)
}

fn settled(result: tree_move::Outcome) -> Result<()> {
    match result.error {
        None => Ok(()),
        Some(error) if result.remaining_writes.is_empty() => Err(error),
        Some(error) => {
            let paths = result
                .remaining_writes
                .iter()
                .map(|path| path.display().to_string())
                .collect::<Vec<_>>()
                .join("、");
            Err(format!("{error}\n")
                + &format!("error[A14014]: 書き戻しを確かめられませんでした：{paths}"))
        }
    }
}

/// Adds the chapter to the manifest when it is asked for and not there yet. True when it was added.
fn register(
    manifest: Option<Manifest>,
    asked: bool,
    writes: &mut Vec<DiskWrite>,
    documents: &mut Vec<Document>,
) -> Result<bool> {
    let Some(Manifest {
        path,
        text,
        chapter,
    }) = manifest.filter(|_| asked)
    else {
        return Ok(false);
    };
    let (next, _) = manifest::update(&text, &chapter, ChapterMode::Add)?;
    if next == text {
        documents.push(Document { path, text });
        return Ok(false);
    }
    writes.push(DiskWrite {
        path,
        before: Some(text),
        after: Some(next),
    });
    Ok(true)
}

/// What was converted for the preview is not what is there now.
fn changed(format: ImportFormat) -> String {
    match format {
        ImportFormat::Latex => "error[A14040]: 変換元の原稿、変換先、style.toml、または manifest.toml が変わりました。もう一度「原稿に変換」から確認してください",
        _ => "error[A14015]: 変換元の原稿、変換先、または manifest.toml が変わりました。もう一度「原稿に変換」から確認してください",
    }
    .into()
}

/// Converts again, and plans the writes when the revision is still that of the preview. The settings of
/// the theorems come before the manuscript that needs them (docs/adr/0369). The same input stops at the same
/// place, so a limit that the preview did not reach tells of a change (docs/adr/0374).
fn planned(
    golem: &Path,
    reach: &Reach,
    plan: Preparation,
    revision: &str,
    register_chapter: bool,
    live: Option<String>,
    stop: &Stop,
) -> Halted<(WritePlan, ConversionOutcome)> {
    let (source_text, source_doc) = read_source_text(&plan, live)?;
    let converted =
        convert(golem, reach, &plan, &source_text, stop).map_err(|halt| match halt {
            Halt::Limited | Halt::Broken => Halt::Error(changed(plan.format)),
            halt => halt,
        })?;
    let style = match (&converted.given, &converted.style) {
        (Some(given), StyleAddition::Append { toml, .. }) if plan.sheets.append_style => {
            Some(given.append(reach, plan.sheets.style_saved.as_deref(), toml)?)
        }
        _ => None,
    };
    if converted.revision(&plan, &source_text) != revision {
        return Err(Halt::Error(changed(plan.format)));
    }
    let style_appended = style.is_some();
    let mut documents: Vec<Document> = source_doc.into_iter().collect();
    // the record names a Markdown that a manuscript from TeX no longer comes from
    let (record, removal) = match plan.format.dialect() {
        Some(dialect) => (
            plan.slot
                .writes(&plan.root, &plan.source, dialect, source_text)?,
            None,
        ),
        None => (Vec::new(), plan.slot.removal()),
    };
    let mut writes: Vec<DiskWrite> = style.into_iter().chain(record).collect();
    writes.push(DiskWrite {
        path: plan.destination.clone(),
        before: plan.old_destination,
        after: Some(converted.gm),
    });
    let project = plan
        .manifest
        .as_ref()
        .and_then(|m| m.path.parent().map(Path::to_owned));
    let chapter_registered =
        register(plan.manifest, register_chapter, &mut writes, &mut documents)?;
    writes.extend(removal);
    Ok((
        WritePlan {
            workspace: plan.root,
            documents,
            writes,
        },
        ConversionOutcome {
            destination: plan.destination,
            project,
            chapter_registered,
            style_appended,
        },
    ))
}

#[allow(clippy::too_many_arguments)]
fn apply_with_golem(
    golem: &Path,
    reach: &Reach,
    plan: Preparation,
    roots: &[PathBuf],
    records: &Path,
    revision: &str,
    overwrite: bool,
    register_chapter: bool,
    live: Option<String>,
    stop: &Stop,
) -> Halted<ConversionOutcome> {
    if plan.old_destination.is_some() && !overwrite {
        return Err(Halt::Error(
            "error[A14033]: 変換先を上書きするには確認が必要です".into(),
        ));
    }
    let planned = planned(golem, reach, plan, revision, register_chapter, live, stop);
    let (writes, outcome) = unless_stopped(stop, planned)?;
    // from here a stop comes too late: the files are written to the end
    write(roots, records, writes)?;
    Ok(outcome)
}

fn canonical_workspaces(app: &AppHandle) -> Vec<PathBuf> {
    crate::registered_roots(app)
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .collect()
}

fn import_golem_bin(app: &AppHandle) -> Result<PathBuf> {
    crate::resolve_tool_path(app, "golem").map_err(|e| {
        format!(
            "error[A14009]: golem import に対応した Golem が見つかりません。以前の変換器には切り替えません：{e}"
        )
    })
}

/// Does an import under its number: `Cancelled` when the stop came before it began or before golem ended
/// (docs/adr/0374).
async fn stoppable<T: Send + 'static>(
    app: AppHandle,
    number: u64,
    work: impl FnOnce(&AppHandle, &Stop) -> Halted<T> + Send + 'static,
) -> Result<Conversion<T>> {
    crate::blocking(move || {
        let done = app
            .state::<Stops>()
            .run(number, |stop| Conversion::of(work(&app, stop)).map(Some))?;
        Ok(done.unwrap_or(Conversion::Cancelled))
    })
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn preview_manuscript_conversion(
    app: AppHandle,
    source: PathBuf,
    project: Option<PathBuf>,
    format: ImportFormat,
    text: Option<String>,
    destination: Option<PathBuf>,
    drafts: BTreeMap<PathBuf, String>,
    style_saved: Option<String>,
    stop: u64,
    no_limits: bool,
) -> Result<Conversion<ConversionPreview>> {
    stoppable(app, stop, move |app, stop| {
        let reach = crate::reach(app)?;
        let roots = canonical_workspaces(app);
        let golem = import_golem_bin(app)?;
        let plan = prepare(
            &reach,
            &roots,
            &source,
            project.as_deref(),
            format,
            destination.as_deref(),
        )?;
        let plan = Preparation {
            sheets: Sheets {
                drafts,
                style_saved,
                append_style: false,
            },
            no_limits,
            ..plan
        };
        unless_stopped(stop, preview_with_golem(&golem, &reach, plan, text, stop))
    })
    .await
}

/// Answers `Done` or `Cancelled` only.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn save_manuscript_conversion(
    app: AppHandle,
    source: PathBuf,
    project: Option<PathBuf>,
    format: ImportFormat,
    revision: String,
    overwrite: bool,
    register_chapter: bool,
    text: Option<String>,
    destination: Option<PathBuf>,
    drafts: BTreeMap<PathBuf, String>,
    style_saved: Option<String>,
    append_style: bool,
    stop: u64,
    no_limits: bool,
) -> Result<Conversion<ConversionOutcome>> {
    stoppable(app, stop, move |app, stop| {
        let reach = crate::reach(app)?;
        let roots = canonical_workspaces(app);
        let golem = import_golem_bin(app)?;
        let plan = prepare(
            &reach,
            &roots,
            &source,
            project.as_deref(),
            format,
            destination.as_deref(),
        )?;
        let plan = Preparation {
            sheets: Sheets {
                drafts,
                style_saved,
                append_style,
            },
            no_limits,
            ..plan
        };
        apply_with_golem(
            &golem,
            &reach,
            plan,
            &roots,
            &crate::tree_move_records(app)?,
            &revision,
            overwrite,
            register_chapter,
            text,
            stop,
        )
    })
    .await
}

#[tauri::command]
pub async fn update_manifest_chapter(
    app: AppHandle,
    project: PathBuf,
    chapter: PathBuf,
    mode: ChapterMode,
) -> Result<ManifestUpdate> {
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let roots = canonical_workspaces(&app);
        let chapter = checked_path(&reach, &chapter, Access::Read)?;
        if !has_extension(&chapter, "gm") || !chapter.is_file() {
            return Err(format!(
                "error[A14034]: gm の章が見つかりません：{}",
                chapter.display()
            ));
        }
        let root = workspace(&roots, &chapter)?;
        let project = checked_path(&reach, &project, Access::Read)?;
        if project_of(&root, &chapter).as_ref() != Some(&project) {
            return Err(format!(
                "error[A14006]: プロジェクトの外です：{}",
                chapter.display()
            ));
        }
        let Manifest {
            path,
            text,
            chapter,
        } = planned_manifest(&reach, &root, &project, &chapter)?;
        let (next, registered) = manifest::update(&text, &chapter, mode)?;
        if next != text {
            write(
                &roots,
                &crate::tree_move_records(&app)?,
                WritePlan {
                    workspace: root,
                    documents: vec![],
                    writes: vec![DiskWrite {
                        path,
                        before: Some(text),
                        after: Some(next.clone()),
                    }],
                },
            )?;
        }
        Ok(ManifestUpdate {
            text: next,
            registered,
        })
    })
    .await
}

#[cfg(test)]
mod tests;
