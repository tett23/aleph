//! Golem's staged build handshake and ktav's output-use decisions (ADRs 0178 and 0179).
mod bom;
mod changes;
mod page_preview;
mod publish;
mod reasons;
mod sheet;
#[cfg(test)]
mod tests;

use crate::ktav_library::Refusal;
use crate::process::{Out, Running};
use crate::resource_library::usable_shared_folder;
use crate::stops::Stop;
use crate::{messages, project_init::relative, sha256};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{ChildStdout, Command, Stdio};
use std::thread::{self, JoinHandle};

pub(crate) use bom::FontBoms;
pub(crate) use changes::{states as export_states, Export, Recording};
pub(crate) use page_preview::{page_preview, page_preview_dir, PagePreview};
pub(crate) use sheet::{ApprovedFont, SheetFonts};

type Result<T> = std::result::Result<T, String>;
const PERMISSIONS: &str = ".ktav/font-permissions.json";
const RECORD: &str = ".aleph/font-approvals.json";
const SETTINGS: [&str; 2] = ["manifest.toml", "style.toml"];
const TARGETS: [&str; 6] = ["pdf", "pdf-screen", "html", "epub", "text", "markdown"];

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub(crate) struct Choice {
    path: PathBuf,
    face: u32,
    sha256: String,
    id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Plan {
    #[serde(rename = "type")]
    kind: String,
    version: u32,
    plan_id: String,
    targets: BTreeSet<String>,
    fonts: Vec<Font>,
}

#[derive(Debug, Deserialize, PartialEq)]
pub(crate) struct Font {
    target: String,
    role: String,
    path: PathBuf,
    face: u32,
    sha256: String,
    #[serde(rename = "use")]
    use_: String,
    documents: Vec<Document>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Document {
    #[serde(serialize_with = "crate::web_path::one")]
    path: PathBuf,
    sha256: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Completed {
    #[serde(rename = "type")]
    kind: String,
    version: u32,
    plan_id: String,
    files: Vec<PathBuf>,
    /// What the lists of the fonts are made of (docs/adr/0375), read only by a build that writes
    /// them; none from a Golem that does not know of them.
    font_boms: Option<serde_json::Value>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct Candidate {
    id: String,
    face: u32,
    sha256: String,
    available: bool,
    family: String,
    style: String,
    source: Option<String>,
    version: Option<String>,
    license_kind: Option<String>,
    #[serde(default)]
    licenses: Vec<Document>,
}

#[derive(Serialize)]
pub(crate) struct Review {
    #[serde(serialize_with = "crate::web_path::one")]
    path: PathBuf,
    face: u32,
    sha256: String,
    #[serde(serialize_with = "crate::web_path::set")]
    documents: BTreeSet<PathBuf>,
    candidates: Vec<Candidate>,
    selected: Option<String>,
    uses: Vec<UseReview>,
    /// The documents next to the font whose text ktav did not give (docs/adr/0365).
    texts: Vec<DocumentText>,
}

/// A document next to a font, read by Aleph: the screen finds its character encoding.
#[derive(Serialize)]
struct DocumentText {
    #[serde(serialize_with = "crate::web_path::one")]
    path: PathBuf,
    sha256: String,
    bytes: Vec<u8>,
}

/// Whether a font can be used in the output, as the build itself will judge it (ADR 0365 I5).
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
enum UseState {
    TermsChanged,
    Eligible,
    Denied,
    KtavTooOld,
    EditionMissing,
    Usable,
}

/// What ktav asks the writer to read before a permission (ktav ADR 0090). The digest is ktav's own.
#[derive(Clone, Deserialize, Serialize)]
struct Terms {
    digest: String,
    items: Vec<TermsItem>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "source", rename_all = "snake_case")]
enum TermsItem {
    Embedded {
        name_id: u16,
        language_id: u16,
        text: String,
    },
    Document {
        #[serde(serialize_with = "crate::web_path::one")]
        path: PathBuf,
        sha256: String,
        applied: bool,
        text: Option<String>,
    },
    Standard {
        kind: String,
        sha256: String,
        text: String,
    },
}

#[derive(Serialize)]
struct UseReview {
    purpose: String,
    family: Option<String>,
    version: Option<String>,
    state: UseState,
    why: String,
    next: String,
    /// ktav's code and its own text, for the details.
    detail: String,
    terms: Option<Terms>,
    #[serde(serialize_with = "crate::web_path::many")]
    nearby_documents: Vec<PathBuf>,
    permissions: Vec<Permission>,
    #[serde(serialize_with = "crate::web_path::many")]
    documents: Vec<PathBuf>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Permission {
    id: String,
    #[serde(serialize_with = "crate::web_path::one")]
    path: PathBuf,
    face: u32,
    sha256: String,
    purpose: String,
    basis: String,
    documents: Vec<Document>,
}

#[derive(Deserialize)]
pub(crate) struct PermissionInput {
    path: PathBuf,
    face: u32,
    sha256: String,
    purpose: String,
    basis: String,
    documents: Vec<PathBuf>,
    /// The digest of the terms on the screen, when ktav gave any (ADR 0365 I1).
    reviewed_terms: Option<String>,
}

/// How far a save of several permissions went.
#[derive(Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum AddOutcome {
    Saved,
    /// The first `saved` permissions are kept; the next one was refused.
    Stopped {
        saved: usize,
        reason: StopReason,
    },
}

#[derive(Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", content = "text", rename_all = "kebab-case")]
pub(crate) enum StopReason {
    /// The terms are not the ones on the screen any more.
    TermsChanged,
    Refused(String),
}

#[derive(Deserialize)]
struct LicenseReport {
    format: String,
    usage: String,
    status: String,
    fonts: Vec<LicenseFont>,
    documents: Vec<RequiredDocument>,
}

#[derive(Deserialize)]
struct LicenseFont {
    id: String,
    path: Option<PathBuf>,
    face: u32,
    sha256: String,
    status: String,
    #[serde(default)]
    reason: Option<String>,
    selection: Decision,
    body_credit_required: Option<bool>,
    family: Option<String>,
    version: Option<String>,
    #[serde(default)]
    manual_confirmation_eligible: bool,
    manual_permission_id: Option<String>,
    #[serde(default)]
    selection_basis: Option<String>,
    #[serde(default)]
    evidence_documents: Vec<Document>,
    #[serde(default)]
    documents: Vec<RequiredDocument>,
    terms: Option<Terms>,
    #[serde(default)]
    nearby_documents: Vec<PathBuf>,
}

/// Why a font cannot go into the output; `text` is without the font's label.
struct Denial {
    kind: DenialKind,
    text: String,
}

#[derive(Clone, Copy, Eq, PartialEq)]
enum DenialKind {
    /// ktav does not enable the font for this use.
    NotEnabled,
    /// ktav enables the font, but the writer has not chosen its edition.
    EditionMissing,
    Other,
}

impl From<String> for Denial {
    fn from(text: String) -> Self {
        Self {
            kind: DenialKind::Other,
            text,
        }
    }
}

impl From<&str> for Denial {
    fn from(text: &str) -> Self {
        text.to_owned().into()
    }
}

impl LicenseFont {
    fn code(&self) -> &str {
        self.selection.reason.as_deref().unwrap_or("unknown")
    }

    /// ktav's code and its own text.
    fn detail(&self) -> String {
        match self.reason.as_deref().filter(|reason| !reason.is_empty()) {
            Some(reason) => format!("{}: {reason}", self.code()),
            None => self.code().to_owned(),
        }
    }
}

struct LicenseApproval {
    grant: Option<String>,
    evidence: Vec<Document>,
}

#[derive(Deserialize)]
struct Decision {
    status: String,
    reason: Option<String>,
}

#[derive(Deserialize)]
struct RequiredDocument {
    path: Option<PathBuf>,
    sha256: String,
    required: bool,
}

/// A file of the project that could not be read: Aleph's text, then the OS's (docs/adr/0189).
fn unreadable(path: &Path, cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        &format!(
            "error[A09001]: {} を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、もう一度操作してください",
            path.display()
        ),
        cause,
    )
}

/// The project folder that could not be opened.
fn project_root(project: &Path) -> Result<File> {
    relative::directory(project).map_err(|error| {
        messages::with_cause(
            &format!(
                "error[A09005]: プロジェクト {} を開けませんでした。フォルダがあり、読む権限があるかを確かめてから、もう一度操作してください",
                project.display()
            ),
            error,
        )
    })
}

/// A temporary folder that could not be made.
fn temporary() -> Result<tempfile::TempDir> {
    tempfile::tempdir().map_err(|error| {
        messages::with_cause(
            "error[A09006]: 一時フォルダを作れませんでした。ディスクの空き容量を確かめてから、もう一度操作してください",
            error,
        )
    })
}

/// A broken pipe or a failed wait while Golem runs.
fn golem_output(cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A09008]: Golem の出力を読めませんでした。もう一度操作してください",
        cause,
    )
}

/// The name of a path inside the project, or why it is not one.
fn local_path(path: &Path) -> io::Result<&OsStr> {
    if path
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(io::Error::other(
            "error[A09002]: プロジェクトの中の相対パスではありません",
        ));
    }
    path.file_name()
        .ok_or_else(|| io::Error::other("error[A09003]: ファイルの名前がありません"))
}

fn regular_file(root: &File, path: &Path) -> io::Result<File> {
    let name = local_path(path)?;
    let dir = relative::parent(root, path)?;
    let entry = relative::open_entry(&dir, name)?;
    if !entry.metadata()?.is_file() {
        return Err(io::Error::other(
            "error[A09004]: 通常のファイルではありません",
        ));
    }
    Ok(entry)
}

fn hash(root: &File, path: &Path) -> Result<String> {
    regular_file(root, path)
        .and_then(sha256::reader_hex)
        .map_err(|error| unreadable(path, error))
}

fn optional_hash(root: &File, path: &Path) -> Result<Option<String>> {
    match regular_file(root, path).and_then(sha256::reader_hex) {
        Ok(digest) => Ok(Some(digest)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(unreadable(path, error)),
    }
}

fn choices(root: &File) -> Result<BTreeMap<(PathBuf, u32), Choice>> {
    let path = Path::new(RECORD);
    let broken = |cause: &dyn std::fmt::Display| {
        messages::with_cause(
            &format!(
                "error[A09009]: 出力フォントの選択の記録 {} を読めませんでした。このファイルを消してから、「出力フォントを確認…」で版を選びなおしてください",
                path.display()
            ),
            cause,
        )
    };
    let file = match regular_file(root, path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(error) => return Err(broken(&error)),
    };
    let entries: Vec<Choice> =
        serde_json::from_reader(BufReader::new(file)).map_err(|error| broken(&error))?;
    let mut result = BTreeMap::new();
    for choice in entries {
        local_path(&choice.path).map_err(|error| broken(&error))?;
        if result
            .insert((choice.path.clone(), choice.face), choice)
            .is_some()
        {
            return Err(broken(
                &"error[A09010]: 同じファイルとフェイスの選択が二つ以上あります",
            ));
        }
    }
    Ok(result)
}

fn setting_hashes(root: &File) -> Result<Vec<(&'static str, Option<String>)>> {
    SETTINGS
        .into_iter()
        .map(|name| optional_hash(root, Path::new(name)).map(|value| (name, value)))
        .collect()
}

fn still_current(root: &File, before: &[(&str, Option<String>)], plan: &Plan) -> Result<()> {
    for (name, selected) in before {
        if &optional_hash(root, Path::new(name))? != selected {
            return Err(format!(
                "error[A09011]: フォントを確かめているあいだに {name} が変更されたため、出力を止めました。もう一度ビルドしてください"
            ));
        }
    }
    plan.check_bytes(root)
}

fn utf8(path: &Path) -> Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| {
            format!(
                "error[A09012]: {} は UTF-8 でない文字を含むため、ktav に渡せません。ファイルかフォルダの名前を変えてから、もう一度操作してください",
                path.display()
            )
        })
}

impl Font {
    fn label(&self) -> String {
        format!(
            "{} のフォント「{}」（{}、フェイス {}）", // ADR 0376: no code
            self.target,
            self.path.display(),
            self.role,
            self.face
        )
    }

    fn verify(&self, root: &File) -> Result<()> {
        let verify = |path: &Path, expected: &str| {
            let digest = hash(root, path).map_err(|error| self.deny(&error))?;
            if digest != expected {
                return Err(self.deny(&format!(
                    "error[A09013]: {} の SHA-256 が、確かめたときと違います。元のファイルに戻すか、「出力フォントを確認…」で版を選びなおしてください",
                    path.display()
                )));
            }
            Ok(())
        };
        verify(&self.path, &self.sha256)?;
        for document in &self.documents {
            verify(&document.path, &document.sha256)?;
        }
        Ok(())
    }

    fn deny(&self, reason: &str) -> String {
        format!("{}: {reason}", self.label())
    }

    fn usage(&self) -> Result<(&'static str, &'static str, bool)> {
        match (is_pdf(&self.target), self.target.as_str(), self.use_.as_str()) {
            (true, _, "pdf-subset") => Ok(("pdf", "embedded", false)),
            (true, _, "pdf-whole") => Ok(("pdf", "embedded", true)),
            (_, "html", "html-bundle") => Ok(("html", "bundled", false)),
            (_, "epub", "epub-bundle") => Ok(("epub", "bundled", false)),
            _ => Err(self.deny("error[A09015]: Golem が知らせたフォントの用途を、Aleph が扱えません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください")),
        }
    }

    fn license_args(&self, project: &Path, id: Option<&str>) -> Result<Vec<String>> {
        let (format, use_, whole) = self.usage()?;
        let mut args = vec![
            "license".to_owned(),
            "check".into(),
            "--format".into(),
            format.into(),
            "--font-use".into(),
            use_.into(),
            "--project".into(),
            utf8(project)?,
            "--font-path".into(),
            utf8(&self.path)?,
            "--face".into(),
            self.face.to_string(),
            "--sha256".into(),
            self.sha256.clone(),
        ];
        if whole {
            args.push("--whole-font".into());
        }
        if let Some(id) = id {
            args.extend(["--".into(), id.to_owned()]);
        }
        Ok(args)
    }

    fn license_report(&self, result: serde_json::Value) -> Result<LicenseReport> {
        let (format, use_, _) = self.usage()?;
        let missing = || {
            self.deny("error[A09016]: ktav の用途ごとの許諾の結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")
        };
        let report: LicenseReport = serde_json::from_value(result).map_err(|_| missing())?;
        let [font] = report.fonts.as_slice() else {
            return Err(missing());
        };
        if report.format != format || report.usage != use_ || font.face != self.face {
            return Err(missing());
        }
        Ok(report)
    }

    fn is_project_document_verified(&self, font: &LicenseFont) -> bool {
        font.selection_basis.as_deref() == Some("project_document")
            && font.id.starts_with("project:")
            && font.path.as_ref() == Some(&self.path)
            && !font.evidence_documents.is_empty()
            && font
                .evidence_documents
                .iter()
                .all(|doc| !doc.sha256.is_empty() && local_path(&doc.path).is_ok())
    }

    fn verify_evidence(&self, root: &File, evidence: &[Document]) -> Result<()> {
        for doc in evidence {
            let digest = hash(root, &doc.path).map_err(|reason| self.deny(&reason))?;
            if digest != doc.sha256 {
                return Err(self.deny(&format!(
                    "error[A09014]: {} の SHA-256 が、ktav で確かめたときと違います。元のファイルに戻してから、もう一度ビルドしてください",
                    doc.path.display()
                )));
            }
        }
        Ok(())
    }

    fn check_license(
        &self,
        id: Option<&str>,
        result: serde_json::Value,
    ) -> Result<LicenseApproval> {
        let report = self.license_report(result)?;
        self.approve(id, &report)
            .map_err(|denial| self.deny(&denial.text))
    }

    /// The one judgement of the build and of the list of the output's fonts (ADR 0365 I5).
    fn approve(
        &self,
        id: Option<&str>,
        report: &LicenseReport,
    ) -> std::result::Result<LicenseApproval, Denial> {
        let font = &report.fonts[0];
        if font.selection.status != "enabled" {
            let code = font.code();
            let reason = if font.manual_confirmation_eligible {
                reasons::eligible(code)
            } else {
                reasons::denied(code)
            };
            let mut text = format!("{}。{}", reason.why, reason.next);
            if !font.manual_confirmation_eligible {
                text = format!("{text}。{}", reasons::DETAILS);
            }
            return Err(Denial {
                kind: DenialKind::NotEnabled,
                text: messages::with_cause(&text, font.detail()),
            });
        }
        if font.sha256 != self.sha256 {
            return Err("error[A09032]: ktav が確かめたフォントの SHA-256 が、出力に使うフォントと違います。「出力フォントを確認…」で版を選びなおしてください".into());
        }
        let grant = font.manual_permission_id.as_deref();
        let project_doc = grant.is_none()
            && id != Some(font.id.as_str())
            && self.is_project_document_verified(font);
        match grant {
            Some(value)
                if value.is_empty()
                    || !font.manual_confirmation_eligible
                    || font.path.as_ref() != Some(&self.path) =>
            {
                return Err("error[A09033]: ktav の個別許可の結果を確かめられませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
            }
            None if id != Some(font.id.as_str()) && !project_doc => {
                return Err(Denial {
                    kind: DenialKind::EditionMissing,
                    text: "error[A09034]: 出力に使うフォントの版が決まっていません。「出力フォントを確認…」で版を選んでください".into(),
                });
            }
            _ => (),
        }
        if !matches!(font.status.as_str(), "none" | "required")
            || !matches!(report.status.as_str(), "none" | "required")
            || font.body_credit_required != Some(false)
        {
            return Err("error[A09036]: ktav が、要る許諾や記載の条件を確かめられませんでした。「出力フォントを確認…」で別の版を選ぶか、個別許可を追加してください".into());
        }
        let documents = font
            .documents
            .iter()
            .chain(&report.documents)
            .filter(|doc| doc.required);
        if documents.clone().any(|doc| {
            !self.documents.iter().any(|planned| {
                planned.sha256 == doc.sha256
                    && (grant.is_none() || doc.path.as_ref() == Some(&planned.path))
            })
        }) || ((font.status == "required" || report.status == "required")
            && documents.count() == 0)
        {
            return Err("error[A09037]: ktav が求めるライセンス文書を、成果物に含められません。「出力フォントを確認…」で、ライセンス文書のそろった版を選んでください".into());
        }
        let evidence = if project_doc {
            font.evidence_documents.clone()
        } else {
            Vec::new()
        };
        Ok(LicenseApproval {
            grant: font.manual_permission_id.clone(),
            evidence,
        })
    }
}

fn is_pdf(target: &str) -> bool {
    matches!(target, "pdf" | "pdf-screen") || crate::guard::is_named_pdf_target(target)
}

fn is_valid_target(target: &str) -> bool {
    TARGETS.contains(&target) || crate::guard::is_named_pdf_target(target)
}

impl Plan {
    fn validate(&self, requested: &BTreeSet<String>) -> Result<()> {
        if self.kind != "font-plan" || self.version != 1 || self.plan_id.is_empty() {
            return Err(old_golem());
        }
        if self
            .targets
            .iter()
            .any(|target| !is_valid_target(target.as_str()))
            || (!requested.is_empty() && !self.targets.is_subset(requested))
        {
            return Err("error[A09042]: Golem が知らせた出力の形式が、指定した形式と合いません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください".to_owned());
        }
        // a Golem that leaves a named PDF out of the plan writes it unchecked (docs/adr/0332)
        if let Some(missing) = requested.iter().find(|target| {
            crate::guard::is_named_pdf_target(target) && !self.targets.contains(*target)
        }) {
            return Err(format!(
                "error[A09043]: Golem のフォントの計画に {missing} がないため、この PDF のフォントを確かめられません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください"
            ));
        }
        for font in &self.fonts {
            if !self.targets.contains(&font.target) {
                return Err(font.deny("error[A09044]: Golem が知らせたフォントの出力の形式が、計画の形式にありません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください"));
            }
            font.usage()?;
        }
        Ok(())
    }

    fn fonts_of<'a>(&'a self, target: &'a str) -> impl Iterator<Item = &'a Font> {
        self.fonts.iter().filter(move |font| font.target == target)
    }

    fn check_bytes(&self, root: &File) -> Result<()> {
        for font in &self.fonts {
            font.verify(root)?;
        }
        Ok(())
    }
}

struct BuildArgs {
    requested: BTreeSet<String>,
    args: Vec<String>,
}

fn build_args(args: &[String]) -> Result<BuildArgs> {
    let invalid = |flag: &str| {
        messages::internal(&format!(
            "error[A09045]: Golem のビルドに使えない引数です：「{flag}」"
        ))
    };
    let Some((command, tail)) = args.split_first() else {
        return Err(invalid(""));
    };
    if command != "build" {
        return Err(invalid(command));
    }
    let mut out = vec![command.clone(), "--format".into(), "json".into()];
    let mut requested = BTreeSet::new();
    let mut tail = tail.iter().map(String::as_str);
    while let Some(arg) = tail.next() {
        let (key, given) = arg
            .split_once('=')
            .map_or((arg, None), |(k, v)| (k, Some(v)));
        match key {
            "--target" | "--profile" | "--marks" | "--format" => {
                let value = given.or_else(|| tail.next()).ok_or_else(|| invalid(arg))?;
                let valid = match key {
                    "--target" => is_valid_target(value) && requested.insert(value.to_owned()),
                    "--profile" => matches!(value, "dev" | "prod"),
                    "--marks" => matches!(value, "none" | "japanese" | "western"),
                    _ => matches!(value, "human" | "json"),
                };
                if !valid {
                    return Err(invalid(value));
                }
                if key != "--format" {
                    out.extend([key.to_owned(), value.to_owned()]);
                }
            }
            "--no-notices" | "--verbose" | "-v" | "--source-map" | "--galley"
            | "--show-redlines"
                if given.is_none() =>
            {
                out.push(arg.to_owned())
            }
            "--galley-redlines" => {
                let value = given.or_else(|| tail.next()).ok_or_else(|| invalid(arg))?;
                if value.trim().is_empty() {
                    return Err(invalid(value));
                }
                out.extend(["--galley-redlines".to_owned(), value.to_owned()]);
            }
            _ => return Err(invalid(arg)),
        }
    }
    Ok(BuildArgs {
        requested,
        args: out,
    })
}

struct Job {
    program: Running,
    output: BufReader<ChildStdout>,
    error: Option<JoinHandle<io::Result<String>>>,
    ended: bool,
}

impl Job {
    fn start(
        golem: &Path,
        project: &Path,
        stage: &Path,
        args: &[String],
        stop: &Stop,
    ) -> Result<Self> {
        let mut command = Command::new(golem);
        command
            .current_dir(project)
            .args(args)
            .arg("--font-approval")
            .arg("--staging-dir")
            .arg(stage)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut program = Running::start(&mut command, stop)
            .map_err(|err| crate::process::not_started(golem, err))?;
        let child = program.child();
        let output = BufReader::new(child.stdout.take().unwrap());
        let mut stderr = child.stderr.take().unwrap();
        let error = thread::spawn(move || {
            let mut bytes = Vec::new();
            stderr.read_to_end(&mut bytes)?;
            Ok(String::from_utf8_lossy(&bytes).into_owned())
        });
        Ok(Self {
            program,
            output,
            error: Some(error),
            ended: false,
        })
    }

    fn read(&mut self) -> Result<Option<String>> {
        let mut line = String::new();
        let Self {
            program, output, ..
        } = self;
        let read = program.during(|| output.read_line(&mut line));
        if read.map_err(golem_output)? == 0 {
            return Ok(None);
        }
        Ok(Some(line))
    }

    fn reply(&mut self, plan: &Plan, approved: bool) -> Result<()> {
        let mut stdin = self.program.child().stdin.take().ok_or_else(|| {
            messages::internal("error[A09047]: Golem に許諾の結果を返す入力がもうありません")
        })?;
        let refused = |error: &dyn std::fmt::Display| {
            messages::with_cause(
                "error[A09048]: Golem に許諾の結果を返せませんでした。もう一度操作してください",
                error,
            )
        };
        serde_json::to_writer(
            &mut stdin,
            &json!({
                "type": "font-approval", "version": 1, "planId": plan.plan_id, "approved": approved
            }),
        )
        .map_err(|error| refused(&error))?;
        stdin.write_all(b"\n").map_err(|error| refused(&error))
    }

    fn finish(&mut self) -> Result<Out> {
        drop(self.program.child().stdin.take());
        let mut remaining = String::new();
        let Self {
            program,
            output,
            error,
            ended,
        } = self;
        // golem is collected after its outputs end: a stop still reaches what it left behind
        let stderr = program.during(|| {
            output
                .read_to_string(&mut remaining)
                .map_err(golem_output)?;
            error
                .take()
                .unwrap()
                .join()
                .map_err(|_| {
                    messages::internal("error[A09049]: Golem の診断を読む処理が止まりました")
                })?
                .map_err(golem_output)
        })?;
        let status = program.wait().map_err(golem_output)?;
        *ended = true;
        Ok(Out {
            code: status.code().unwrap_or(-1),
            stdout: remaining,
            stderr,
        })
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        if self.ended {
            return;
        }
        self.program.end();
        if matches!(self.program, Running::Stoppable(..)) {
            // the outputs end with the last process of the group, which could still write to the
            // folder that is removed next
            let _ = io::copy(&mut self.output, &mut io::sink());
            let _ = self.error.take().map(JoinHandle::join);
        }
    }
}

/// A Golem that does not take part in the font check.
fn old_golem() -> String {
    "error[A09038]: この Golem はフォントの検査に対応していません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください".to_owned()
}

fn parse_plan(first: &str, requested: &BTreeSet<String>) -> Result<Plan> {
    let plan: Plan = serde_json::from_str(first).map_err(|_| old_golem())?;
    plan.validate(requested)?;
    Ok(plan)
}

/// Golem's diagnostic for a font whose own settings forbid the embedding. Golem stops before its
/// plan, so ktav is never asked about the font.
const EMBEDDING_REFUSED: &str = "G08004";

/// What `EMBEDDING_REFUSED` says to the writer: the reason and the next step that ktav's code for
/// the same setting has (docs/adr/0365).
fn embedding_refusal(diagnostic: &serde_json::Value) -> Option<String> {
    let text = |key: &str| diagnostic.get(key).and_then(serde_json::Value::as_str);
    if text("code") != Some(EMBEDDING_REFUSED) {
        return None;
    }
    let (what, path) = text("message")?.split_once(": ")?;
    let bits = what
        .split_once("0x")
        .and_then(|(_, rest)| u16::from_str_radix(rest.get(..4)?, 16).ok());
    let reason = reasons::denied(match bits {
        Some(bits) if bits & 0x000e == 0x0002 => "embedding_restricted",
        Some(bits) if bits & 0x0100 != 0 => "embedding_no_subsetting",
        Some(bits) if bits & 0x0200 != 0 => "embedding_bitmaps_only",
        _ => "embedding_restricted",
    });
    Some(messages::with_cause(
        &format!(
            "error[A09039]: フォント「{path}」: {}。{}",
            reason.why, reason.next
        ),
        bits.map_or_else(
            || EMBEDDING_REFUSED.to_owned(),
            |bits| format!("{EMBEDDING_REFUSED}: fsType 0x{bits:04X}"),
        ),
    ))
}

/// The diagnostics of a build that stopped, with the refused fonts in the writer's words.
fn explain_refusals(out: Out) -> Out {
    let Ok(mut diagnostics) = serde_json::from_str::<Vec<serde_json::Value>>(&out.stderr) else {
        return out;
    };
    for diagnostic in &mut diagnostics {
        if let Some(text) = embedding_refusal(diagnostic) {
            diagnostic["message"] = text.into();
        }
    }
    Out {
        stderr: serde_json::Value::from(diagnostics).to_string(),
        ..out
    }
}

fn missing_plan(out: &Out) -> String {
    let details = out.stderr.trim();
    if details.is_empty() {
        return old_golem();
    }
    if let Ok(diagnostics) = serde_json::from_str::<Vec<serde_json::Value>>(details) {
        if !diagnostics.is_empty() && diagnostics.iter().all(serde_json::Value::is_object) {
            let refusals: Vec<String> = diagnostics.iter().filter_map(embedding_refusal).collect();
            if !refusals.is_empty() {
                return refusals.join("\n");
            }
            let mut codes = BTreeSet::new();
            for item in &diagnostics {
                if let Some(code) = item.get("code").and_then(serde_json::Value::as_str) {
                    codes.insert(code);
                }
            }
            // the summary of Golem's output, put after the text in its brackets
            let summary = if codes.is_empty() {
                // ADR 0189: not an error text
                format!("終了コード {}、診断 {} 件", out.code, diagnostics.len())
            } else {
                let preview = codes.iter().copied().take(5).collect::<Vec<_>>().join(", ");
                format!(
                    // ADR 0189: not an error text
                    "終了コード {}、診断 {} 件: {preview}",
                    out.code,
                    diagnostics.len()
                )
            };
            let stopped = diagnostics.iter().any(|item| {
                item.get("severity").and_then(serde_json::Value::as_str) == Some("error")
            });
            if stopped {
                return messages::with_cause(
                    "error[A09040]: 原稿か設定にエラーがあるので、出力に使うフォントを確かめられませんでした。「問題」のエラーを直してから、もう一度開いてください",
                    summary,
                );
            }
            return messages::with_cause(
                "error[A09041]: Golem のフォントの計画を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください",
                summary,
            );
        }
    }
    messages::with_cause(
        "error[A09041]: Golem のフォントの計画を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください",
        details,
    )
}

/// Why the approved font `id` cannot be checked, when it is a font of a shared
/// library whose folder cannot be used (docs/adr/0329). ktav keeps only the fonts
/// with these two prefixes in the shared library, and names an unknown one in its text.
pub(crate) fn missing_shared_font(
    shared: Option<&Path>,
    id: &str,
    ktav: impl FnOnce(&[String]) -> Result<serde_json::Value>,
) -> Option<String> {
    let shared = shared.filter(|path| usable_shared_folder(Some(path)).is_none())?;
    let unknown = match id {
        _ if id.starts_with("import-") => format!("Unknown imported font: {id}"),
        _ if id.starts_with("local-") => format!("Unknown local font: {id}"),
        _ => return None,
    };
    ktav(&["show".into(), "--".into(), id.to_owned()])
        .err()
        .filter(|error| error.contains(&unknown))
        .map(|_| {
            format!(
                "error[A09035]: 承認済みの共有フォント「{id}」が見つかりません。共有ライブラリのフォルダ {} が使えません。ライブラリの「管理」でフォルダを選びなおしてください",
                shared.display()
            )
        })
}

/// Where a build that is about to replace the outputs can still stop with nothing placed
/// (docs/adr/0353).
#[derive(Clone, Copy, Debug, PartialEq)]
enum Step {
    /// The project is locked.
    Locked,
    /// The outputs are together with those they leave alone.
    Combined,
    /// The first rename is next: the inputs are checked again here.
    Ready,
}

/// Outputs that passed every check, still in the folder Golem wrote them to.
struct Staged<'a> {
    root: &'a File,
    stage: &'a Path,
    /// The output folders, from `build/` (docs/adr/0332).
    dirs: BTreeSet<PathBuf>,
    /// The files Golem reported and the lists of their fonts, from the staging folder.
    files: Vec<PathBuf>,
}

/// What the check of a plan's fonts found, to be made sure of again before the outputs are placed.
struct Inspected<'a> {
    /// A manual permission: the font, the edition chosen, the question to ktav, and the permission.
    grants: Vec<(&'a Font, Option<&'a str>, Vec<String>, String)>,
    /// The documents of the project that a decision came from.
    evidence: Vec<(&'a Font, Vec<Document>)>,
}

/// Checks each font as the output uses it: the edition chosen, and what ktav says of its license
/// (docs/adr/0178). A whole build and a sheet (docs/adr/0361) both go through here.
fn inspect<'a>(
    root: &File,
    project: &Path,
    fonts: &'a [Font],
    approvals: &'a BTreeMap<(PathBuf, u32), Choice>,
    license: &mut impl FnMut(&[String]) -> Result<serde_json::Value>,
    missing: &mut impl FnMut(&str) -> Option<String>,
    stop: &Stop,
) -> Result<Inspected<'a>> {
    let mut grants = Vec::new();
    let mut evidence = Vec::new();
    for font in fonts {
        let chosen = approvals.get(&(font.path.clone(), font.face));
        if chosen.is_some_and(|chosen| chosen.sha256 != font.sha256) {
            return Err(font.deny("error[A09050]: SHA-256 が、版を選んだときと違います。元のファイルに戻すか、「出力フォントを確認…」で版を選びなおしてください"));
        }
        let id = chosen.map(|chosen| chosen.id.as_str());
        let request = font.license_args(project, id)?;
        stop.unless_asked()?;
        let approval = license(&request)
            .map_err(|reason| font.deny(&reason))
            .and_then(|report| font.check_license(id, report))
            .map_err(|reason| {
                id.filter(|_| !stop.asked())
                    .and_then(&mut *missing)
                    .map_or(reason, |text| font.deny(&text))
            })?;
        if !approval.evidence.is_empty() {
            font.verify_evidence(root, &approval.evidence)?;
            evidence.push((font, approval.evidence));
        }
        if let Some(grant) = approval.grant {
            grants.push((font, id, request, grant));
        }
    }
    Ok(Inspected { grants, evidence })
}

/// Builds in a temporary folder with the fonts checked, and gives the outputs to `place`
/// with the check for each step until they are put in place. A stop that is asked before the end of
/// the last check is an error without a text (docs/adr/0353). A build that failed places
/// nothing. An ordinary build and an output preview both go through here (docs/adr/0330).
/// Gives the staging folder back with what `place` gave.
fn checked_build<T>(
    golem: &Path,
    project: &Path,
    (BuildArgs { requested, args }, boms): (BuildArgs, FontBoms),
    license: &mut impl FnMut(&[String]) -> Result<serde_json::Value>,
    missing: &mut impl FnMut(&str) -> Option<String>,
    stop: &Stop,
    place: impl FnOnce(&Staged, &mut dyn FnMut(Step) -> Result<()>) -> Result<T>,
) -> Result<(Out, Option<(T, tempfile::TempDir)>)> {
    let root = project_root(project)?;
    let before = setting_hashes(&root)?;
    let stage = temporary()?;
    stop.unless_asked()?;
    let mut job = Job::start(golem, project, stage.path(), &args, stop)?;
    let Some(first) = job.read()? else {
        let out = job.finish()?;
        if serde_json::from_str::<Vec<serde_json::Value>>(&out.stderr)
            .is_ok_and(|diagnostics| !diagnostics.is_empty())
            && out.code != 0
        {
            return Ok((explain_refusals(out), None));
        }
        return Err(missing_plan(&out));
    };
    let plan = parse_plan(&first, &requested)?;
    let approvals = if plan.fonts.is_empty() {
        BTreeMap::new()
    } else {
        choices(&root)?
    };
    let permissions_before = if plan.fonts.is_empty() {
        None
    } else {
        optional_hash(&root, Path::new(PERMISSIONS))?
    };
    // a stop ends golem at once; the ktav that runs goes on to its end, and no other starts
    let inspection = job.program.during(|| {
        still_current(&root, &before, &plan)?;
        inspect(
            &root,
            project,
            &plan.fonts,
            &approvals,
            license,
            missing,
            stop,
        )
    });
    let Inspected { grants, evidence } = match inspection {
        Ok(checked) => checked,
        Err(reason) => {
            let _ = job.reply(&plan, false);
            return Err(reason);
        }
    };
    job.reply(&plan, true)?;
    let mut result = job.finish()?;
    if result.code != 0 {
        // A native build may catch a change before it reaches the publication step.
        // Report affected font and output when it is still possible to identify them.
        still_current(&root, &before, &plan)?;
        return Ok((result, None));
    }
    let done: Completed = serde_json::from_str(&result.stdout)
        .map_err(|_| "error[A09051]: Golem からビルドの完了の知らせを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください")?;
    if done.kind != "build-complete" || done.version != 1 || done.plan_id != plan.plan_id {
        return Err("error[A09052]: Golem のビルドの完了の知らせが、確かめた計画と合いません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください".into());
    }

    let galley = args.iter().any(|arg| arg == "--galley");
    let mut files = done.files;
    if let (FontBoms::Write(ktav), false) = (boms, galley) {
        let given = done.font_boms;
        files.extend(bom::write(
            project,
            stage.path(),
            &plan,
            &approvals,
            given,
            ktav,
            stop,
        )?);
    }
    let staged = Staged {
        root: &root,
        stage: stage.path(),
        dirs: publish::output_dirs(&plan.targets, galley),
        files,
    };
    let mut recheck = || {
        still_current(&root, &before, &plan)?;
        if !plan.fonts.is_empty() && choices(&root)? != approvals {
            return Err("error[A09053]: ビルドのあいだに出力フォントの選択が変更されたため、出力を止めました。もう一度ビルドしてください".into());
        }
        for (font, id, request, original) in &grants {
            stop.unless_asked()?;
            let report = license(request).map_err(|reason| font.deny(&reason))?;
            if font.check_license(*id, report)?.grant.as_ref() != Some(original) {
                return Err(font.deny("error[A09054]: ビルドのあいだに個別許可が変更されたため、出力を止めました。もう一度ビルドしてください"));
            }
        }
        for (font, documents) in &evidence {
            font.verify_evidence(&root, documents)?;
        }
        if !grants.is_empty() && optional_hash(&root, Path::new(PERMISSIONS))? != permissions_before
        {
            return Err(format!("error[A09055]: ビルドのあいだに個別許可のファイル {PERMISSIONS} が変更されたため、出力を止めました。もう一度ビルドしてください"));
        }
        Ok(())
    };
    let placed = place(&staged, &mut |step| {
        if step == Step::Ready {
            recheck()?;
        }
        #[cfg(test)]
        tests::reached(Some(step));
        stop.unless_asked()
    })?;
    #[cfg(test)]
    tests::reached(None);
    result.stdout = grants
        .iter()
        // ADR 0189: not an error text
        .map(|(font, _, _, _)| format!("個別許可: {} ({})", font.label(), font.use_))
        .collect::<Vec<_>>()
        .join("\n");
    Ok((result, Some((placed, stage))))
}

/// `cache` is the cache of the app, where Windows keeps the lock of the project (docs/adr/0336).
/// None when the stop was asked before the outputs were being put in place (docs/adr/0353).
/// `boms` is `Write` for the writer's own build (docs/adr/0375) and `Skip` for a galley; no preview
/// comes here (docs/adr/0377). The recording is to be written once the writer has the answer
/// (docs/adr/0378).
pub(crate) fn build(
    golem: &Path,
    project: &Path,
    cache: &Path,
    (args, boms): (&[String], FontBoms),
    stop: &Stop,
    license: &mut impl FnMut(&[String]) -> Result<serde_json::Value>,
    missing: &mut impl FnMut(&str) -> Option<String>,
) -> Result<Option<(Out, Option<Recording>)>> {
    let unrecorded = |out: Option<Out>| out.map(|out| (out, None));
    // the list of targets makes no output, so there is no font to check (docs/adr/0324)
    if crate::guard::lists_targets(args) {
        return crate::process::run_stoppable(golem, project, args, stop).map(unrecorded);
    }
    let build_args = build_args(args)?;
    if build_args.requested.len() == 1 && build_args.requested.contains("text") {
        // Golem writes into build/ by itself, so that nothing tells what it wrote
        changes::forget_target(cache, project, "text");
        return crate::process::run_stoppable(golem, project, args, stop).map(unrecorded);
    }
    let before = changes::Before::of(project, golem);
    let built = checked_build(
        golem,
        project,
        (build_args, boms),
        license,
        missing,
        stop,
        |staged, check| {
            publish::outputs(
                project,
                staged.root,
                cache,
                staged.stage,
                &staged.dirs,
                &staged.files,
                check,
            )?;
            Ok(staged.dirs.clone())
        },
    );
    match built {
        Ok((out, Some((dirs, stage)))) => {
            let recording = before.placed(cache, args, stage, dirs);
            Ok(Some((out, recording)))
        }
        _ if stop.asked() => Ok(None),
        built => built.map(|(out, _)| Some((out, None))),
    }
}

/// What an output preview builds (docs/adr/0330).
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum PreviewTarget {
    Pdf,
    PdfScreen,
    Epub,
    Markdown,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum PreviewProfile {
    Dev,
    Prod,
}

impl PreviewTarget {
    fn word(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::PdfScreen => "pdf-screen",
            Self::Epub => "epub",
            Self::Markdown => "markdown",
        }
    }
}

impl PreviewProfile {
    fn word(self) -> &'static str {
        match self {
            Self::Dev => "dev",
            Self::Prod => "prod",
        }
    }
}

/// `dir` is the output folder of the preview, and `files` are its files from there;
/// a build whose `code` is not 0 has none.
#[derive(Debug, Serialize)]
pub(crate) struct PreviewBuild {
    code: i32,
    stdout: String,
    stderr: String,
    #[serde(serialize_with = "crate::web_path::one")]
    dir: PathBuf,
    #[serde(serialize_with = "crate::web_path::many")]
    files: Vec<PathBuf>,
}

/// The folder in the app's cache, under `kind`, that keeps the last previews of a project.
fn preview_root(cache: &Path, kind: &str, project: &Path) -> Result<PathBuf> {
    let canonical = |path: &Path| path.canonicalize().map_err(|error| unreadable(path, error));
    Ok(canonical(cache)?.join(kind).join(sha256::hex(
        canonical(project)?.as_os_str().as_encoded_bytes(),
    )))
}

/// Builds one output for a preview, checked like an ordinary build, and puts it in `place`, in the
/// app's cache, instead of the project's `build/` (docs/adr/0330, docs/adr/0377). `output` is its
/// folder from there. None when the stop was asked before it was being put in place.
fn build_in_cache(
    golem: &Path,
    project: &Path,
    cache: &Path,
    (place, output, args): (&Path, &Path, BuildArgs),
    stop: &Stop,
    license: &mut impl FnMut(&[String]) -> Result<serde_json::Value>,
    missing: &mut impl FnMut(&str) -> Option<String>,
) -> Result<Option<PreviewBuild>> {
    let built = checked_build(
        golem,
        project,
        (args, FontBoms::Skip),
        license,
        missing,
        stop,
        |staged, check| {
            let root = std::fs::create_dir_all(place)
                .and_then(|()| relative::directory(place))
                .map_err(|error| {
                    messages::with_cause(
                        &format!(
                            "error[A09007]: プレビューの出力を置くフォルダ {} を作れませんでした。書く権限と空き容量を確かめてから、もう一度更新してください",
                            place.display()
                        ),
                        error,
                    )
                })?;
            publish::outputs(
                place,
                &root,
                cache,
                staged.stage,
                &staged.dirs,
                &staged.files,
                check,
            )?;
            Ok(staged
                .files
                .iter()
                .filter_map(|file| file.strip_prefix(output).ok())
                .map(Path::to_path_buf)
                .collect())
        },
    );
    let preview = |(out, placed): (Out, Option<(Vec<PathBuf>, tempfile::TempDir)>)| PreviewBuild {
        code: out.code,
        stdout: out.stdout,
        stderr: out.stderr,
        dir: place.join(output),
        files: placed.map(|(files, _)| files).unwrap_or_default(),
    };
    match built {
        Ok(placed @ (_, Some(_))) => Ok(Some(preview(placed))),
        _ if stop.asked() => Ok(None),
        built => built.map(|failed| Some(preview(failed))),
    }
}

/// Builds one target for the output preview (docs/adr/0330).
pub(crate) fn preview(
    golem: &Path,
    project: &Path,
    cache: &Path,
    (target, profile): (PreviewTarget, PreviewProfile),
    license: &mut impl FnMut(&[String]) -> Result<serde_json::Value>,
    missing: &mut impl FnMut(&str) -> Option<String>,
) -> Result<PreviewBuild> {
    let place = preview_root(cache, "publication-preview", project)?.join(target.word());
    let args = [
        "build",
        "--no-notices",
        "--profile",
        profile.word(),
        "--target",
        target.word(),
    ]
    .map(str::to_owned);
    build_in_cache(
        golem,
        project,
        cache,
        (
            &place,
            &Path::new("build").join(target.word()),
            build_args(&args)?,
        ),
        &Stop::NEVER,
        license,
        missing,
    )
    .map(|built| built.expect("nothing stops this build"))
}

fn plan_for_review(golem: &Path, project: &Path, args: &[String]) -> Result<Plan> {
    let BuildArgs { requested, args } = build_args(args)?;
    let stage = temporary()?;
    let mut job = Job::start(golem, project, stage.path(), &args, &Stop::NEVER)?;
    let Some(first) = job.read()? else {
        return Err(missing_plan(&job.finish()?));
    };
    let plan = parse_plan(&first, &requested)?;
    job.reply(&plan, false)?;
    let _ = job.finish()?;
    Ok(plan)
}

/// What the list of the output's fonts says of one use.
struct Judged {
    state: UseState,
    why: String,
    next: String,
    detail: String,
}

impl Font {
    /// The state of this use. `stale`: the edition chosen for the path has other bytes, which the
    /// build refuses whatever ktav says.
    fn judge(
        &self,
        root: &File,
        id: Option<&str>,
        stale: bool,
        report: &Result<LicenseReport>,
        reads_terms: &mut impl FnMut() -> bool,
    ) -> Judged {
        let judged = |state, reason: reasons::Reason, detail: String| Judged {
            state,
            why: reason.why.into(),
            next: reason.next.into(),
            detail,
        };
        let report = match report {
            Ok(report) => report,
            Err(error) => return judged(UseState::Denied, reasons::denied(""), error.clone()),
        };
        let font = &report.fonts[0];
        let denial = match self.approve(id, report) {
            Ok(_) if stale => Denial {
                kind: DenialKind::EditionMissing,
                text: String::new(),
            },
            Ok(approval) => match self.verify_evidence(root, &approval.evidence) {
                Ok(()) => {
                    return Judged {
                        state: UseState::Usable,
                        why: String::new(),
                        next: String::new(),
                        detail: String::new(),
                    }
                }
                Err(text) => text.into(),
            },
            Err(denial) => denial,
        };
        let code = font.code();
        match denial.kind {
            DenialKind::NotEnabled if font.sha256 != self.sha256 => judged(
                UseState::Denied,
                reasons::denied("font_changed"),
                font.detail(),
            ),
            DenialKind::NotEnabled if font.manual_confirmation_eligible => {
                let state = match code {
                    "permission_terms_changed" => UseState::TermsChanged,
                    _ => UseState::Eligible,
                };
                judged(state, reasons::eligible(code), font.detail())
            }
            DenialKind::NotEnabled
                if matches!(
                    code,
                    "embedded_license_incomplete" | "embedded_license_unverified"
                ) && font.terms.is_none()
                    && !reads_terms() =>
            {
                judged(UseState::KtavTooOld, reasons::KTAV_TOO_OLD, font.detail())
            }
            DenialKind::NotEnabled => {
                judged(UseState::Denied, reasons::denied(code), font.detail())
            }
            DenialKind::EditionMissing => Judged {
                state: UseState::EditionMissing,
                why: String::new(),
                next: String::new(),
                detail: denial.text,
            },
            DenialKind::Other => judged(UseState::Denied, reasons::denied(""), denial.text),
        }
    }
}

const MAX_DOCUMENT_BYTES: u64 = 1_048_576;

/// The bytes of a document of up to 1 MiB; none for a larger one or one that cannot be read.
fn document_bytes(root: &File, path: &Path) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    regular_file(root, path)
        .ok()?
        .take(MAX_DOCUMENT_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= MAX_DOCUMENT_BYTES).then_some(bytes)
}

/// Reads what ktav named without its text: the terms' documents that are not UTF-8, and the
/// text files next to the font (docs/adr/0365).
fn read_documents(
    root: &File,
    terms: Option<&Terms>,
    nearby: &[PathBuf],
    texts: &mut Vec<DocumentText>,
) -> Result<()> {
    let named = terms
        .into_iter()
        .flat_map(|terms| &terms.items)
        .filter_map(|item| match item {
            TermsItem::Document {
                path,
                sha256,
                text: None,
                ..
            } => Some((path, Some(sha256))),
            _ => None,
        });
    let plain = nearby.iter().filter(|path| {
        path.extension().and_then(OsStr::to_str).is_some_and(|ext| {
            ["txt", "md"]
                .iter()
                .any(|known| ext.eq_ignore_ascii_case(known))
        })
    });
    for (path, expected) in named.chain(plain.map(|path| (path, None))) {
        // another use of the font may have read the document before it changed
        let (sha256, bytes) = match texts.iter().find(|known| known.path == *path) {
            Some(known) => (known.sha256.clone(), None),
            None => {
                let Some(bytes) = document_bytes(root, path) else {
                    continue;
                };
                let sha256 = sha256::reader_hex(bytes.as_slice())
                    .map_err(|error| unreadable(path, error))?;
                (sha256, Some(bytes))
            }
        };
        if expected.is_some_and(|expected| *expected != sha256) {
            return Err(format!(
                "error[A09031]: 規約の文書 {} が、確かめているあいだに変わりました。「出力フォントを確認…」をもう一度開いてください",
                path.display()
            ));
        }
        if let Some(bytes) = bytes {
            texts.push(DocumentText {
                path: path.clone(),
                sha256,
                bytes,
            });
        }
    }
    Ok(())
}

pub(crate) fn review(
    golem: &Path,
    project: &Path,
    args: &[String],
    include_editions: bool,
    mut ktav: impl FnMut(&[String]) -> Result<serde_json::Value>,
    mut reads_terms: impl FnMut() -> bool,
) -> Result<Vec<Review>> {
    let root = project_root(project)?;
    let plan = plan_for_review(golem, project, args)?;
    plan.check_bytes(&root)?;
    if plan.fonts.is_empty() {
        return Ok(Vec::new());
    }
    let saved = choices(&root)?;
    let permits: Vec<Permission> =
        serde_json::from_value(ktav(&permission_args("list", project)?)?)
            .map_err(|error| {
                messages::with_cause(
                    "error[A09056]: ktav の個別許可の一覧を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
                    error,
                )
            })?;
    let mut rows: BTreeMap<(PathBuf, u32), Review> = BTreeMap::new();
    for font in &plan.fonts {
        let key = (font.path.clone(), font.face);
        let selected = saved
            .get(&key)
            .filter(|choice| choice.sha256 == font.sha256)
            .map(|choice| choice.id.clone());
        let row = rows.entry(key).or_insert_with(|| Review {
            path: font.path.clone(),
            face: font.face,
            sha256: font.sha256.clone(),
            documents: BTreeSet::new(),
            candidates: Vec::new(),
            selected,
            uses: Vec::new(),
            texts: Vec::new(),
        });
        row.documents
            .extend(font.documents.iter().map(|doc| doc.path.clone()));
        if !row.uses.iter().any(|usage| usage.purpose == font.use_) {
            let args = font.license_args(project, row.selected.as_deref())?;
            let report = match ktav(&args) {
                Ok(value) => Ok(font.license_report(value)?),
                Err(error) => Err(error),
            };
            let stale = saved
                .get(&(font.path.clone(), font.face))
                .is_some_and(|choice| choice.sha256 != font.sha256);
            let judged = font.judge(
                &root,
                row.selected.as_deref(),
                stale,
                &report,
                &mut reads_terms,
            );
            let details = report
                .ok()
                .and_then(|report| report.fonts.into_iter().next());
            let (family, version, terms, nearby_documents) = details.map_or_else(
                || (None, None, None, Vec::new()),
                |font| (font.family, font.version, font.terms, font.nearby_documents),
            );
            read_documents(&root, terms.as_ref(), &nearby_documents, &mut row.texts)?;
            row.uses.push(UseReview {
                purpose: font.use_.clone(),
                family,
                version,
                state: judged.state,
                why: judged.why,
                next: judged.next,
                detail: judged.detail,
                terms,
                nearby_documents,
                // a permission of an earlier file at the path stops every use of the font in ktav
                permissions: permits
                    .iter()
                    .filter(|permit| {
                        permit.path == font.path
                            && (permit.sha256 != font.sha256
                                || (permit.face == font.face && permit.purpose == font.use_))
                    })
                    .cloned()
                    .collect(),
                documents: font.documents.iter().map(|doc| doc.path.clone()).collect(),
            });
        }
    }

    // A portable permission uses the workspace bytes and makes system font enumeration optional.
    if !include_editions
        && rows.values().any(|row| {
            row.uses.iter().any(|usage| {
                matches!(usage.state, UseState::TermsChanged | UseState::Eligible)
                    || !usage.permissions.is_empty()
            })
        })
    {
        return Ok(rows.into_values().collect());
    }

    let results = ktav(&["search".into()])?;
    let items = results.as_array().ok_or("error[A09057]: ktav のフォントの一覧を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    for value in items {
        let Ok(candidate) = serde_json::from_value::<Candidate>(value.clone()) else {
            continue;
        };
        if !candidate.available {
            continue;
        }
        for row in rows
            .values_mut()
            .filter(|row| row.face == candidate.face && row.sha256 == candidate.sha256)
        {
            row.candidates.push(candidate.clone());
        }
    }
    Ok(rows.into_values().collect())
}

fn permission_args(command: &str, project: &Path) -> Result<Vec<String>> {
    Ok(vec![
        "license".into(),
        "permission".into(),
        command.into(),
        "--project".into(),
        utf8(project)?,
    ])
}

/// Saves the permissions of one screen, with one plan of Golem for all of them (ADR 0365 I9).
/// Every input is checked before the first save; a refusal of ktav keeps those already saved.
/// `cache` is that of [`build`].
pub(crate) fn add_permissions(
    golem: &Path,
    project: &Path,
    cache: &Path,
    args: &[String],
    inputs: Vec<PermissionInput>,
    mut ktav: impl FnMut(&[String]) -> std::result::Result<serde_json::Value, Refusal>,
) -> Result<AddOutcome> {
    let root = project_root(project)?;
    let plan = plan_for_review(golem, project, args)?;
    let commands = inputs
        .iter()
        .map(|input| permission_command(&root, project, &plan, input))
        .collect::<Result<Vec<_>>>()?;
    let mut saved = 0;
    let mut stopped = None;
    for command in &commands {
        match ktav(command) {
            Ok(_) => saved += 1,
            Err(refusal) => {
                stopped = Some(match refusal.code.as_deref() {
                    Some("terms_not_reviewed") => StopReason::TermsChanged,
                    _ => StopReason::Refused(refusal.text),
                });
                break;
            }
        }
    }
    forget_replaced(&root, cache, &inputs[..saved])?;
    Ok(match stopped {
        None => AddOutcome::Saved,
        Some(reason) => AddOutcome::Stopped { saved, reason },
    })
}

/// Drops the chosen editions of files that a permission has replaced: the permission records the
/// edition from now on (docs/adr/0179), and the old choice would stop every build.
fn forget_replaced(root: &File, cache: &Path, permitted: &[PermissionInput]) -> Result<()> {
    let replaced = |choice: &Choice| {
        permitted.iter().any(|input| {
            input.path == choice.path && input.face == choice.face && input.sha256 != choice.sha256
        })
    };
    if !choices(root)?.values().any(replaced) {
        return Ok(());
    }
    let _lock = publish::lock(root, cache)?;
    let kept: Vec<_> = choices(root)?
        .into_values()
        .filter(|choice| !replaced(choice))
        .collect();
    save_choices(root, &kept)
}

fn save_choices(root: &File, choices: &[Choice]) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(choices).map_err(|error| {
        messages::internal_with_cause(
            "error[A09064]: 出力フォントの選択を JSON にできません",
            error,
        )
    })?;
    publish::save_choices(root, &bytes)
}

/// The ktav command that saves one permission of the plan.
fn permission_command(
    root: &File,
    project: &Path,
    plan: &Plan,
    input: &PermissionInput,
) -> Result<Vec<String>> {
    let Some(font) = plan.fonts.iter().find(|font| {
        font.path == input.path
            && font.face == input.face
            && font.sha256 == input.sha256
            && font.use_ == input.purpose
    }) else {
        return Err(format!(
            "error[A09058]: {} のフォントか出力の用途が、確かめたときから変わりました。「出力フォントを確認…」からもう一度個別許可を追加してください",
            input.path.display()
        ));
    };
    font.verify(root)?;
    if input.basis.trim().is_empty() {
        return Err(font.deny(
            "error[A09059]: 許可の根拠が空です。規約から根拠にする文を選ぶか、補足を書いてください",
        ));
    }
    let mut command = permission_args("add", project)?;
    command.extend([
        "--font-path".into(),
        utf8(&input.path)?,
        "--face".into(),
        input.face.to_string(),
        "--sha256".into(),
        input.sha256.clone(),
        "--purpose".into(),
        input.purpose.clone(),
        format!("--basis={}", input.basis.trim()),
    ]);
    if let Some(digest) = &input.reviewed_terms {
        command.extend(["--reviewed-terms".into(), digest.clone()]);
    }
    for document in &input.documents {
        if !font
            .documents
            .iter()
            .any(|planned| planned.path == *document)
        {
            return Err(font.deny("error[A09060]: 選んだ添付文書が、出力の計画にありません。「出力フォントを確認…」からもう一度個別許可を追加してください"));
        }
        command.extend(["--document".into(), utf8(document)?]);
    }
    Ok(command)
}

pub(crate) fn revoke_permission(
    project: &Path,
    id: &str,
    ktav: impl FnOnce(&[String]) -> Result<serde_json::Value>,
) -> Result<()> {
    if id.is_empty() {
        return Err(messages::internal(
            "error[A09061]: 取り消す個別許可の ID が空です",
        ));
    }
    let mut command = permission_args("revoke", project)?;
    command.push(format!("--id={id}"));
    ktav(&command).map(|_| ())
}

/// `cache` is that of [`build`].
pub(crate) fn remember(
    golem: &Path,
    project: &Path,
    cache: &Path,
    args: &[String],
    selections: Vec<Choice>,
    mut lookup: impl FnMut(&str) -> Result<serde_json::Value>,
) -> Result<()> {
    let root = project_root(project)?;
    let before = setting_hashes(&root)?;
    let plan = plan_for_review(golem, project, args)?;
    still_current(&root, &before, &plan)?;
    let planned: BTreeMap<_, _> = plan
        .fonts
        .iter()
        .map(|font| ((font.path.clone(), font.face), font.sha256.as_str()))
        .collect();
    let mut changes = BTreeMap::new();
    for choice in selections {
        let key = (choice.path.clone(), choice.face);
        let stale = || {
            format!(
                "error[A09062]: {} のフォントか版の候補が、確かめたときから変わりました。「出力フォントを確認…」で版を選びなおしてください",
                choice.path.display()
            )
        };
        if planned.get(&key).copied() != Some(choice.sha256.as_str()) || changes.contains_key(&key)
        {
            return Err(stale());
        }
        let candidate: Candidate = serde_json::from_value(lookup(&choice.id)?).map_err(|error| {
            messages::with_cause(
                &format!(
                    "error[A09063]: {} の版を ktav で確かめられませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
                    choice.path.display()
                ),
                error,
            )
        })?;
        if !candidate.available
            || candidate.id != choice.id
            || candidate.face != choice.face
            || candidate.sha256 != choice.sha256
        {
            return Err(stale());
        }
        changes.insert(key, choice);
    }
    if changes.is_empty() {
        return Ok(());
    }

    let _lock = publish::lock(&root, cache)?;
    let mut saved = choices(&root)?;
    saved.extend(changes);
    still_current(&root, &before, &plan)?;
    save_choices(&root, &saved.into_values().collect::<Vec<_>>())
}
