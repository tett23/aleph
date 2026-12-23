//! Manuscript conversion via `golem import` and chapter registration (ADR 0061, ADR 0116).
use crate::guard::{self, Access, Reach};
use crate::process;
use crate::tree_move::{self, DiskWrite, Document, WritePlan};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use tauri::AppHandle;

mod manifest;

type Result<T> = std::result::Result<T, String>;
const MANIFEST: &str = "manifest.toml";

static DIAG_LINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^-:(\d+):(\d+):\s*(warning|error)\[([^\]]+)\]:\s*(.*)$").unwrap()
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
    pub fn args(self) -> Vec<String> {
        match self {
            Self::Gfm => [
                "import",
                "markdown",
                "--dialect",
                "gfm",
                "-",
                "--output",
                "-",
            ]
            .into_iter()
            .map(str::to_owned)
            .collect(),
            Self::Zenn => [
                "import",
                "markdown",
                "--dialect",
                "zenn",
                "-",
                "--output",
                "-",
            ]
            .into_iter()
            .map(str::to_owned)
            .collect(),
            Self::Latex => ["import", "latex", "-", "--output", "-"]
                .into_iter()
                .map(str::to_owned)
                .collect(),
            Self::Tikz => ["import", "tikz", "-", "--output", "-"]
                .into_iter()
                .map(str::to_owned)
                .collect(),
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

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportDiagnostic {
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
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionOutcome {
    #[serde(serialize_with = "crate::web_path::one")]
    pub destination: PathBuf,
    #[serde(serialize_with = "crate::web_path::opt")]
    pub project: Option<PathBuf>,
    pub chapter_registered: bool,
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
    destination: PathBuf,
    old_destination: Option<String>,
    manifest: Option<Manifest>,
    format: ImportFormat,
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
            input,
            gm,
        ))
        .expect("conversion fields are UTF-8");
        crate::sha256::hex(&bytes)
    }
}

fn checked_path(reach: &Reach, path: &Path, access: Access) -> Result<PathBuf> {
    if path.components().any(|c| c == Component::ParentDir) {
        return Err(format!("不正なファイルのパスです：{}", path.display()));
    }
    reach.check(path, access)?;
    guard::resolve(path)
        .filter(|p| p.to_str().is_some())
        .ok_or_else(|| format!("ファイルのパスを確かめられません：{}", path.display()))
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
        .ok_or_else(|| format!("登録済みのワークスペースの外です：{}", path.display()))
}

fn project_of(root: &Path, path: &Path) -> Option<PathBuf> {
    // A manifest inside an existing project does not start a second project.
    let mut ancestors: Vec<_> = path
        .parent()?
        .ancestors()
        .take_while(|ancestor| ancestor.starts_with(root))
        .collect();
    ancestors.reverse();
    ancestors
        .into_iter()
        .find(|ancestor| {
            fs::symlink_metadata(ancestor.join(MANIFEST)).is_ok_and(|meta| meta.is_file())
        })
        .map(Path::to_owned)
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
        .ok_or_else(|| format!("{} が見つかりません", path.display()))?;
    let chapter = destination
        .strip_prefix(project)
        .ok()
        .and_then(|path| path.to_str())
        .filter(|path| !path.is_empty())
        .ok_or_else(|| format!("プロジェクトの外です：{}", destination.display()))?;
    Ok(Manifest {
        path,
        text,
        chapter: chapter.to_owned(),
    })
}

fn prepare(
    reach: &Reach,
    roots: &[PathBuf],
    source: &Path,
    project: Option<&Path>,
    format: ImportFormat,
) -> Result<Preparation> {
    let ext = format.expected_extension();
    if !has_extension(source, ext) {
        return Err(format!(
            "{} 形式は .{ext} ファイルにだけ使えます：{}",
            format.label(),
            source.display()
        ));
    }
    let source = checked_path(reach, source, Access::Read)?;
    if !has_extension(&source, ext) || !source.is_file() {
        return Err(format!(
            "原稿ファイルが見つかりません：{}",
            source.display()
        ));
    }
    let root = workspace(roots, &source)?;
    let destination = source.with_extension("gm");
    reach.check(&destination, Access::Read)?;
    reach.check(&destination, Access::Write)?;
    let old_destination = tree_move::inspect_text(&root, &destination)?;
    let detected = project_of(&root, &source);
    if let Some(project) = project {
        let project = checked_path(reach, project, Access::Read)?;
        if detected.as_ref() != Some(&project) {
            return Err(format!("プロジェクトが変わりました：{}", source.display()));
        }
    }
    let manifest = detected
        .as_deref()
        .map(|project| planned_manifest(reach, &root, project, &destination))
        .transpose()?;
    Ok(Preparation {
        root,
        source,
        destination,
        old_destination,
        manifest,
        format,
    })
}

fn byte_offset_to_line(text: &str, offset: usize) -> usize {
    text[..offset.min(text.len())]
        .bytes()
        .filter(|&b| b == b'\n')
        .count()
        + 1
}

/// Parses `golem import` stderr diagnostics and locates raw snippets in `gm`
/// in source order so both input and output panes can highlight them (ADR 0061).
pub(crate) fn parse_import_diagnostics(stderr: &str, gm: &str) -> Vec<ImportDiagnostic> {
    let mut diagnostics = Vec::new();
    let mut lines = stderr.lines().peekable();
    let mut output_cursor = 0usize;
    while let Some(line) = lines.next() {
        let Some(caps) = DIAG_LINE.captures(line) else {
            continue;
        };
        let src_line = caps[1].parse::<usize>().unwrap_or(1);
        let column = caps[2].parse::<usize>().unwrap_or(1);
        let severity = caps[3].to_owned();
        let code = caps[4].to_owned();
        let message = caps[5].to_owned();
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

/// Runs `golem import` with UTF-8 stdin/stdout. Never falls back to a legacy converter (ADR 0061).
fn run_golem_import(
    golem: &Path,
    cwd: &Path,
    reach: &Reach,
    format: ImportFormat,
    input: &str,
) -> Result<(String, String)> {
    let args = format.args();
    guard::allowed("golem", &args, cwd, reach)?;
    let out = process::run_input(golem, cwd, &args, input).map_err(|e| {
        format!("golem import に対応した Golem を起動できませんでした。以前の変換器には切り替えません：{e}")
    })?;
    if out.code != 0 {
        let detail = if !out.stderr.trim().is_empty() {
            out.stderr.trim().to_owned()
        } else {
            out.code.to_string()
        };
        if is_missing_import_subcommand(out.code, &out.stderr) {
            return Err(format!(
                "この Golem は golem import（{} 変換）に対応していません。新しい版に更新してください。以前の変換器には切り替えません：{detail}",
                format.label()
            ));
        }
        return Err(format!(
            "golem import に失敗しました（{}）：{detail}",
            format.label()
        ));
    }
    Ok((out.stdout, out.stderr))
}

fn read_source_text(
    plan: &Preparation,
    live: Option<String>,
) -> Result<(String, Option<Document>)> {
    match live {
        Some(text) => Ok((text, None)),
        None => {
            let text = tree_move::inspect_text(&plan.root, &plan.source)?
                .ok_or_else(|| format!("{} が見つかりません", plan.source.display()))?;
            let doc = Document {
                path: plan.source.clone(),
                text: text.clone(),
            };
            Ok((text, Some(doc)))
        }
    }
}

fn preview_with_golem(
    golem: &Path,
    reach: &Reach,
    plan: Preparation,
    live: Option<String>,
) -> Result<ConversionPreview> {
    let (source_text, _) = read_source_text(&plan, live)?;
    let (gm, raw_stderr) = run_golem_import(golem, &plan.root, reach, plan.format, &source_text)?;
    let diagnostics = parse_import_diagnostics(&raw_stderr, &gm);
    let revision = plan.revision(&source_text, &gm);
    let project = plan
        .manifest
        .as_ref()
        .and_then(|m| m.path.parent().map(Path::to_owned));
    let overwrite = plan.old_destination.is_some();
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
    })
}

/// Recorded as a move is, so that a write that is stopped can go back (docs/adr/0339).
fn write(roots: &[PathBuf], records: &Path, plan: WritePlan) -> Result<()> {
    let result = tree_move::apply_writes(&plan, roots, Some(records))?;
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
            Err(format!(
                "{error}\n書き戻しを確かめられませんでした：{paths}"
            ))
        }
    }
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
) -> Result<ConversionOutcome> {
    if plan.old_destination.is_some() && !overwrite {
        return Err("変換先を上書きするには確認が必要です".into());
    }
    let (source_text, source_doc) = read_source_text(&plan, live)?;
    let (gm, _) = run_golem_import(golem, &plan.root, reach, plan.format, &source_text)?;
    if plan.revision(&source_text, &gm) != revision {
        return Err(
            "変換元の原稿、変換先、または manifest.toml が変わりました。もう一度「原稿に変換」から確認してください"
                .into(),
        );
    }
    let mut documents = Vec::new();
    if let Some(doc) = source_doc {
        documents.push(doc);
    }
    let mut writes = vec![DiskWrite {
        path: plan.destination.clone(),
        before: plan.old_destination,
        after: gm,
    }];
    let mut chapter_registered = false;
    let project = plan
        .manifest
        .as_ref()
        .and_then(|m| m.path.parent().map(Path::to_owned));
    if register_chapter {
        if let Some(Manifest {
            path,
            text,
            chapter,
        }) = plan.manifest
        {
            let (next, _) = manifest::update(&text, &chapter, ChapterMode::Add)?;
            chapter_registered = next != text;
            if chapter_registered {
                writes.push(DiskWrite {
                    path,
                    before: Some(text),
                    after: next,
                });
            } else {
                documents.push(Document { path, text });
            }
        }
    }
    write(
        roots,
        records,
        WritePlan {
            workspace: plan.root,
            documents,
            writes,
        },
    )?;
    Ok(ConversionOutcome {
        destination: plan.destination,
        project,
        chapter_registered,
    })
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
            "golem import に対応した Golem が見つかりません。以前の変換器には切り替えません：{e}"
        )
    })
}

#[tauri::command]
pub async fn preview_manuscript_conversion(
    app: AppHandle,
    source: PathBuf,
    project: Option<PathBuf>,
    format: ImportFormat,
    text: Option<String>,
) -> Result<ConversionPreview> {
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let roots = canonical_workspaces(&app);
        let golem = import_golem_bin(&app)?;
        let plan = prepare(&reach, &roots, &source, project.as_deref(), format)?;
        preview_with_golem(&golem, &reach, plan, text)
    })
    .await
}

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
) -> Result<ConversionOutcome> {
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let roots = canonical_workspaces(&app);
        let golem = import_golem_bin(&app)?;
        let plan = prepare(&reach, &roots, &source, project.as_deref(), format)?;
        apply_with_golem(
            &golem,
            &reach,
            plan,
            &roots,
            &crate::tree_move_records(&app)?,
            &revision,
            overwrite,
            register_chapter,
            text,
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
            return Err(format!("gm の章が見つかりません：{}", chapter.display()));
        }
        let root = workspace(&roots, &chapter)?;
        let project = checked_path(&reach, &project, Access::Read)?;
        if project_of(&root, &chapter).as_ref() != Some(&project) {
            return Err(format!("プロジェクトの外です：{}", chapter.display()));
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
                        after: next.clone(),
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
