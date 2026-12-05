//! Golem's staged build handshake and ktav's output-use decisions (ADR 0178).
mod publish;
#[cfg(test)]
mod tests;

use crate::{process::Out, project_init::relative, sha256};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::thread::{self, JoinHandle};

type Result<T> = std::result::Result<T, String>;
const RECORD: &str = ".aleph/font-approvals.json";
const SETTINGS: [&str; 2] = ["manifest.toml", "style.toml"];
const TARGETS: [&str; 5] = ["pdf", "pdf-screen", "html", "epub", "text"];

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

#[derive(Debug, Deserialize)]
struct Font {
    target: String,
    role: String,
    path: PathBuf,
    face: u32,
    sha256: String,
    #[serde(rename = "use")]
    use_: String,
    documents: Vec<Document>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Document {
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
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct Candidate {
    id: String,
    face: u32,
    sha256: String,
    available: bool,
    family: String,
    style: String,
    source: String,
    version: Option<String>,
    license_kind: Option<String>,
    #[serde(default)]
    licenses: Vec<Document>,
}

#[derive(Serialize)]
pub(crate) struct Review {
    path: PathBuf,
    face: u32,
    sha256: String,
    documents: BTreeSet<PathBuf>,
    candidates: Vec<Candidate>,
    selected: Option<String>,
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
    face: u32,
    sha256: String,
    status: String,
    selection: Decision,
    body_credit_required: Option<bool>,
    #[serde(default)]
    documents: Vec<RequiredDocument>,
}

#[derive(Deserialize)]
struct Decision {
    status: String,
    reason: Option<String>,
}

#[derive(Deserialize)]
struct RequiredDocument {
    sha256: String,
    required: bool,
}

fn failure(path: &Path, reason: impl std::fmt::Display) -> String {
    format!("{}: {reason}", path.display())
}

fn io<T>(result: io::Result<T>) -> Result<T> {
    result.map_err(|error| error.to_string())
}

fn local_path(path: &Path) -> Result<&OsStr> {
    if path
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(failure(path, "プロジェクト内の相対パスではありません"));
    }
    path.file_name()
        .ok_or_else(|| failure(path, "ファイル名がありません"))
}

fn regular_file(root: &File, path: &Path) -> io::Result<File> {
    let name = local_path(path).map_err(io::Error::other)?;
    let dir = relative::parent(root, path)?;
    let entry = relative::open_entry(&dir, name)?;
    if !entry.metadata()?.is_file() {
        return Err(io::Error::other("通常のファイルではありません"));
    }
    Ok(entry)
}

fn hash(root: &File, path: &Path) -> Result<String> {
    regular_file(root, path)
        .and_then(sha256::reader_hex)
        .map_err(|error| failure(path, error))
}

fn optional_hash(root: &File, path: &Path) -> Result<Option<String>> {
    match regular_file(root, path).and_then(sha256::reader_hex) {
        Ok(digest) => Ok(Some(digest)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(failure(path, error)),
    }
}

fn choices(root: &File) -> Result<BTreeMap<(PathBuf, u32), Choice>> {
    let path = Path::new(RECORD);
    let file = match regular_file(root, path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(error) => return Err(failure(path, error)),
    };
    let entries: Vec<Choice> =
        serde_json::from_reader(BufReader::new(file)).map_err(|error| failure(path, error))?;
    let mut result = BTreeMap::new();
    for choice in entries {
        local_path(&choice.path)?;
        if result
            .insert((choice.path.clone(), choice.face), choice)
            .is_some()
        {
            return Err(failure(path, "同じファイルとフェイスの選択が複数あります"));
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
                "{}: フォント検査中に設定が変更されたため、出力を止めました",
                name
            ));
        }
    }
    plan.check_bytes(root)
}

impl Font {
    fn label(&self) -> String {
        format!(
            "{} のフォント「{}」（{}、フェイス {}）",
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
                    "{} の SHA-256 が一致しません。元のファイルに戻すか、出力フォントを選び直してください",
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
        match (self.target.as_str(), self.use_.as_str()) {
            ("pdf" | "pdf-screen", "pdf-subset") => Ok(("pdf", "embedded", false)),
            ("pdf" | "pdf-screen", "pdf-whole") => Ok(("pdf", "embedded", true)),
            ("html", "html-bundle") => Ok(("html", "bundled", false)),
            ("epub", "epub-bundle") => Ok(("epub", "bundled", false)),
            _ => Err(self.deny("Golem が報告したフォントの用途を確認できません")),
        }
    }

    fn license_args(&self, id: &str) -> Result<Vec<String>> {
        let (format, use_, whole) = self.usage()?;
        let mut args = vec!["license", "check", "--format", format, "--font-use", use_];
        if whole {
            args.push("--whole-font");
        }
        args.extend(["--", id]);
        Ok(args.into_iter().map(str::to_owned).collect())
    }

    fn check_license(&self, id: &str, result: serde_json::Value) -> Result<()> {
        let (format, use_, _) = self.usage()?;
        let missing = || self.deny("ktav の用途別の許諾結果を読み取れません");
        let report: LicenseReport = serde_json::from_value(result).map_err(|_| missing())?;
        let [font] = report.fonts.as_slice() else {
            return Err(missing());
        };
        if report.format != format
            || report.usage != use_
            || font.id != id
            || font.face != self.face
        {
            return Err(missing());
        }
        if font.selection.status != "enabled" {
            return Err(self.deny(&format!(
                "ktav がこの用途での使用を許可していません（{}）",
                font.selection.reason.as_deref().unwrap_or("判定不能")
            )));
        }
        if font.sha256 != self.sha256 {
            return Err(self.deny("ktav が確認したフォントと SHA-256 が一致しません"));
        }
        if !matches!(font.status.as_str(), "none" | "required")
            || !matches!(report.status.as_str(), "none" | "required")
            || font.body_credit_required != Some(false)
        {
            return Err(self.deny("ktav が必要な許諾や記載の条件を確認できません"));
        }
        let documents = font
            .documents
            .iter()
            .chain(&report.documents)
            .filter(|doc| doc.required);
        if documents.clone().any(|doc| {
            !self
                .documents
                .iter()
                .any(|planned| planned.sha256 == doc.sha256)
        }) || ((font.status == "required" || report.status == "required")
            && documents.count() == 0)
        {
            return Err(self.deny("ktav が要求するライセンス文書を成果物に含められません"));
        }
        Ok(())
    }
}

impl Plan {
    fn validate(&self, requested: &BTreeSet<String>) -> Result<()> {
        if self.kind != "font-plan" || self.version != 1 || self.plan_id.is_empty() {
            return Err(
                "フォント検査に対応する Golem が必要です。バイナリの設定を確認してください"
                    .to_owned(),
            );
        }
        if self
            .targets
            .iter()
            .any(|target| !TARGETS.contains(&target.as_str()))
            || (!requested.is_empty() && !self.targets.is_subset(requested))
        {
            return Err("Golem が報告した出力形式が、指定した形式と一致しません".to_owned());
        }
        for font in &self.fonts {
            if !self.targets.contains(&font.target) {
                return Err(font.deny("Golem が報告した出力形式を確認できません"));
            }
            font.usage()?;
        }
        Ok(())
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
    let invalid = |flag: &str| format!("Golem のビルドではその引数を使えません: {flag}");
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
                    "--target" => TARGETS.contains(&value) && requested.insert(value.to_owned()),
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
            "--no-notices" | "--verbose" | "-v" if given.is_none() => out.push(arg.to_owned()),
            _ => return Err(invalid(arg)),
        }
    }
    Ok(BuildArgs {
        requested,
        args: out,
    })
}

struct Job {
    child: Child,
    output: BufReader<ChildStdout>,
    error: Option<JoinHandle<io::Result<String>>>,
}

impl Job {
    fn start(golem: &Path, project: &Path, stage: &Path, args: &[String]) -> Result<Self> {
        let mut child = Command::new(golem)
            .current_dir(project)
            .args(args)
            .arg("--font-approval")
            .arg("--staging-dir")
            .arg(stage)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|err| failure(golem, err))?;
        let output = BufReader::new(child.stdout.take().unwrap());
        let mut stderr = child.stderr.take().unwrap();
        let error = thread::spawn(move || {
            let mut bytes = Vec::new();
            stderr.read_to_end(&mut bytes)?;
            Ok(String::from_utf8_lossy(&bytes).into_owned())
        });
        Ok(Self {
            child,
            output,
            error: Some(error),
        })
    }

    fn read(&mut self) -> Result<Option<String>> {
        let mut line = String::new();
        if io(self.output.read_line(&mut line))? == 0 {
            return Ok(None);
        }
        Ok(Some(line))
    }

    fn reply(&mut self, plan: &Plan, approved: bool) -> Result<()> {
        let mut stdin = self
            .child
            .stdin
            .take()
            .ok_or("Golem に許諾結果を返せません")?;
        serde_json::to_writer(
            &mut stdin,
            &json!({
                "type": "font-approval", "version": 1, "planId": plan.plan_id, "approved": approved
            }),
        )
        .map_err(|error| error.to_string())?;
        io(stdin.write_all(b"\n"))
    }

    fn finish(&mut self) -> Result<Out> {
        drop(self.child.stdin.take());
        let mut remaining = String::new();
        io(self.output.read_to_string(&mut remaining))?;
        let status = io(self.child.wait())?;
        let stderr = io(self
            .error
            .take()
            .unwrap()
            .join()
            .map_err(|_| "Golem の診断を読み取れません")?)?;
        Ok(Out {
            code: status.code().unwrap_or(-1),
            stdout: remaining,
            stderr,
        })
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        if self.error.is_some() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

fn parse_plan(first: &str, requested: &BTreeSet<String>) -> Result<Plan> {
    let plan: Plan = serde_json::from_str(first).map_err(|_| {
        "フォント検査に対応する Golem が必要です。バイナリの設定を確認してください".to_owned()
    })?;
    plan.validate(requested)?;
    Ok(plan)
}

fn missing_plan(out: &Out) -> String {
    let details = out.stderr.trim();
    if details.is_empty() {
        "フォント検査に対応する Golem が必要です。バイナリの設定を確認してください".to_owned()
    } else {
        format!(
            "Golem のフォント計画を読み取れません。対応版の設定と診断を確認してください: {details}"
        )
    }
}

pub(crate) fn build(
    golem: &Path,
    project: &Path,
    args: &[String],
    license: &mut impl FnMut(&[String]) -> Result<serde_json::Value>,
) -> Result<Out> {
    let BuildArgs {
        requested,
        args: guarded_args,
    } = build_args(args)?;
    if requested.len() == 1 && requested.contains("text") {
        return crate::process::run(golem, project, args);
    }

    let root = io(relative::directory(project))?;
    let before = setting_hashes(&root)?;
    let stage = io(tempfile::tempdir())?;
    let mut job = Job::start(golem, project, stage.path(), &guarded_args)?;
    let Some(first) = job.read()? else {
        let out = job.finish()?;
        if serde_json::from_str::<Vec<serde_json::Value>>(&out.stderr)
            .is_ok_and(|diagnostics| !diagnostics.is_empty())
            && out.code != 0
        {
            return Ok(out);
        }
        return Err(missing_plan(&out));
    };
    let plan = parse_plan(&first, &requested)?;
    let approvals = if plan.fonts.is_empty() {
        BTreeMap::new()
    } else {
        choices(&root)?
    };
    let mut inspect = || -> Result<()> {
        still_current(&root, &before, &plan)?;
        for font in &plan.fonts {
            let chosen = approvals
                .get(&(font.path.clone(), font.face))
                .ok_or_else(|| font.deny("出力フォントを確認して、版を選んでください"))?;
            if chosen.sha256 != font.sha256 {
                return Err(font.deny("選択時の SHA-256 と一致しません。元のファイルに戻すか、出力フォントを選び直してください"));
            }
            let request = font.license_args(&chosen.id)?;
            font.check_license(
                &chosen.id,
                license(&request).map_err(|reason| font.deny(&reason))?,
            )?;
        }
        Ok(())
    };
    if let Err(reason) = inspect() {
        let _ = job.reply(&plan, false);
        return Err(reason);
    }
    job.reply(&plan, true)?;
    let mut result = job.finish()?;
    if result.code != 0 {
        // A native build may catch a change before it reaches the publication step.
        // Report affected font and output when it is still possible to identify them.
        still_current(&root, &before, &plan)?;
        return Ok(result);
    }
    let done: Completed = serde_json::from_str(&result.stdout)
        .map_err(|_| "Golem から正しいビルド完了通知を取得できません")?;
    if done.kind != "build-complete" || done.version != 1 || done.plan_id != plan.plan_id {
        return Err("Golem のビルド完了通知が、検査した計画と一致しません".into());
    }

    publish::outputs(
        project,
        &root,
        stage.path(),
        &plan.targets,
        &done.files,
        || {
            still_current(&root, &before, &plan)?;
            if !plan.fonts.is_empty() && choices(&root)? != approvals {
                return Err("出力フォントの選択が変更されたため、出力を止めました".into());
            }
            Ok(())
        },
    )?;
    result.stdout.clear();
    Ok(result)
}

fn plan_for_review(golem: &Path, project: &Path, args: &[String]) -> Result<Plan> {
    let BuildArgs { requested, args } = build_args(args)?;
    let stage = io(tempfile::tempdir())?;
    let mut job = Job::start(golem, project, stage.path(), &args)?;
    let Some(first) = job.read()? else {
        return Err(missing_plan(&job.finish()?));
    };
    let plan = parse_plan(&first, &requested)?;
    job.reply(&plan, false)?;
    let _ = job.finish()?;
    Ok(plan)
}

pub(crate) fn review(
    golem: &Path,
    project: &Path,
    args: &[String],
    catalog: impl FnOnce() -> Result<serde_json::Value>,
) -> Result<Vec<Review>> {
    let root = io(relative::directory(project))?;
    let plan = plan_for_review(golem, project, args)?;
    plan.check_bytes(&root)?;
    if plan.fonts.is_empty() {
        return Ok(Vec::new());
    }
    let saved = choices(&root)?;
    let mut rows: BTreeMap<(PathBuf, u32), Review> = BTreeMap::new();
    for font in plan.fonts {
        let key = (font.path.clone(), font.face);
        let selected = saved
            .get(&key)
            .filter(|choice| choice.sha256 == font.sha256)
            .map(|choice| choice.id.clone());
        let row = rows.entry(key).or_insert_with(|| Review {
            path: font.path.clone(),
            face: font.face,
            sha256: font.sha256,
            documents: BTreeSet::new(),
            candidates: Vec::new(),
            selected,
        });
        row.documents
            .extend(font.documents.into_iter().map(|doc| doc.path));
    }

    let results = catalog()?;
    let items = results.as_array().ok_or("ktav の一覧を取得できません")?;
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

pub(crate) fn remember(
    golem: &Path,
    project: &Path,
    args: &[String],
    selections: Vec<Choice>,
    mut lookup: impl FnMut(&str) -> Result<serde_json::Value>,
) -> Result<()> {
    let root = io(relative::directory(project))?;
    let before = setting_hashes(&root)?;
    let plan = plan_for_review(golem, project, args)?;
    still_current(&root, &before, &plan)?;
    let planned: BTreeMap<_, _> = plan
        .fonts
        .iter()
        .map(|font| ((font.path.clone(), font.face), font.sha256.as_str()))
        .collect();
    if selections.len() != planned.len() {
        return Err("すべての出力フォントの版を選んでください".to_owned());
    }
    let mut changes = BTreeMap::new();
    for choice in selections {
        let key = (choice.path.clone(), choice.face);
        let stale = || failure(&choice.path, "フォントまたは選択肢が変更されました");
        if planned.get(&key).copied() != Some(choice.sha256.as_str()) || changes.contains_key(&key)
        {
            return Err(stale());
        }
        let candidate: Candidate = serde_json::from_value(lookup(&choice.id)?)
            .map_err(|error| failure(&choice.path, error))?;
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

    let _lock = publish::lock(&root)?;
    let mut saved = choices(&root)?;
    saved.extend(changes);
    let bytes = serde_json::to_vec_pretty(&saved.into_values().collect::<Vec<_>>())
        .map_err(|error| error.to_string())?;
    still_current(&root, &before, &plan)?;
    publish::save_choices(&root, &bytes)
}
