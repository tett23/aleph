//! Read-only local visual regression comparison (docs/adr/0253, docs/adr/0261).
use crate::platform::EntryKind;
use crate::project_init::relative;
use crate::{messages, process, sha256};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tempfile::TempDir;

type Result<T> = std::result::Result<T, String>;
type Key = (String, u32);

/// 「見た目の回帰」 asked for by a window other than the main one.
pub fn main_only() -> String {
    "error[A15002]: 見た目の回帰は、メインのウィンドウでだけ開けます。メインのウィンドウのコマンドパレットで、もう一度「見た目の回帰」を選んでください".to_owned()
}

/// The folder of a comparison could not be made in the cache.
pub fn workspace_failed(cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A15003]: 比べる画像を置く一時のフォルダを作れませんでした",
        cause,
    )
}
type BoxPixels = [u32; 4];
const DISPLAY_DPI: u32 = 150;
const REPORT_DPI: u32 = 72;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Report,
    Pdf,
}

pub enum Selection {
    Report(PathBuf),
    Pdf(PathBuf, PathBuf),
}

/// The temporary directory is owned by exactly the currently open comparison.
#[derive(Default)]
pub struct Sessions {
    next: AtomicU64,
    open: Mutex<Option<(u64, TempDir)>>,
}

impl Sessions {
    pub fn begin(&self) -> u64 {
        self.next.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn install(&self, id: u64, dir: TempDir) -> Result<()> {
        let mut open = self.open.lock().map_err(messages::locked)?;
        if self.next.load(Ordering::SeqCst) != id {
            return Err("error[A15004]: 新しい比較が始まりました".into());
        }
        *open = Some((id, dir));
        Ok(())
    }

    pub fn close(&self, id: u64) {
        if let Ok(mut open) = self.open.lock() {
            if open.as_ref().is_some_and(|(active, _)| id == *active) {
                *open = None;
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Unchanged,
    Changed,
    Added,
    Removed,
    Uncompared,
}

#[derive(Debug, Serialize)]
pub struct Image {
    #[serde(serialize_with = "crate::web_path::one")]
    path: PathBuf,
    width: u32,
    height: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    input: String,
    pub page: u32,
    pub verdict: Verdict,
    pub ci_verdict: Option<Verdict>,
    before_hash: Option<String>,
    after_hash: Option<String>,
    before: Option<Image>,
    after: Option<Image>,
    diff: Option<Image>,
    region: Option<BoxPixels>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Condition {
    shem_version: Option<String>,
    page_box: Option<&'static str>,
    dpi: Option<u32>,
    comparison_dpi: Option<u32>,
    color: Option<&'static str>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub id: u64,
    source: &'static str,
    before_name: String,
    after_name: String,
    before_hash: Option<String>,
    after_hash: Option<String>,
    condition: Condition,
    note: Option<&'static str>,
    reported_page_count: Option<u64>,
    pub pages: Vec<Page>,
}

fn name(path: &Path) -> Result<&OsStr> {
    path.file_name()
        .ok_or_else(|| "error[A15005]: ファイル名を取得できません".into())
}

fn regular_file(dir: &File, name: &OsStr) -> io::Result<File> {
    if relative::entry_kind(dir, name)? != EntryKind::File {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "error[A15006]: 通常ファイルを選んでください",
        ));
    }
    let file = relative::open_entry(dir, name)?;
    if !file.metadata()?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "error[A15006]: 通常ファイルを選んでください",
        ));
    }
    Ok(file)
}

fn selected_file(path: &Path) -> Result<File> {
    let parent = path
        .parent()
        .ok_or("error[A15007]: 親フォルダがありません")?;
    let held = relative::directory(parent).map_err(|e| e.to_string())?;
    regular_file(&held, name(path)?).map_err(|e| e.to_string())
}

fn numbers(name: &str, suffix: &str) -> Option<u32> {
    let digits = name.strip_prefix("page-")?.strip_suffix(suffix)?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok().filter(|n| *n > 0)
}

fn image(file: &mut File, path: PathBuf) -> Option<Image> {
    let (width, height) = crate::png_header::size(file)?;
    Some(Image {
        path,
        width,
        height,
    })
}

fn dir_entries(dir: &File) -> Vec<std::ffi::OsString> {
    let mut names = Vec::new();
    let _ = relative::names(dir, |name| {
        names.push(name.to_owned());
        true
    });
    names.sort();
    names
}

fn read_text(dir: &File, name: &OsStr) -> Option<String> {
    let file = regular_file(dir, name).ok()?;
    let mut text = String::new();
    file.take(8 * 1024 * 1024).read_to_string(&mut text).ok()?;
    Some(text)
}

fn coordinates(s: &str) -> Option<BoxPixels> {
    let values = s
        .split_whitespace()
        .map(str::parse)
        .collect::<std::result::Result<Vec<u32>, _>>()
        .ok()?;
    let rectangle: BoxPixels = values.try_into().ok()?;
    (rectangle[0] <= rectangle[2] && rectangle[1] <= rectangle[3]).then_some(rectangle)
}

fn bounds(line: &str) -> Option<BoxPixels> {
    let (description, rectangle) = line.split_once(" pixels in ")?;
    let count = description.rsplit_once(": ")?.1.parse::<u64>().ok()?;
    (count > 0).then(|| coordinates(rectangle)).flatten()
}

fn region_at_dpi(area: BoxPixels, from: u32, to: u32) -> BoxPixels {
    area.map(|value| {
        ((u64::from(value) * u64::from(to) + u64::from(from / 2)) / u64::from(from))
            .try_into()
            .unwrap_or(u32::MAX)
    })
}

/// One per-page summary line from Golem report.sh. Aggregate summaries cannot prove the verdict of a page.
fn summary(text: &str) -> BTreeMap<Key, (Verdict, Option<BoxPixels>)> {
    text.lines()
        .filter_map(|line| {
            let cells: [_; 5] = line
                .strip_prefix('|')?
                .strip_suffix('|')?
                .split('|')
                .map(str::trim)
                .collect::<Vec<_>>()
                .try_into()
                .ok()?;
            let [input, page, verdict, _, rectangle] = cells;
            let page = numbers(page, "")?;
            let verdict = match verdict {
                "`changed`" => Verdict::Changed,
                "`added`" => Verdict::Added,
                "`removed`" => Verdict::Removed,
                _ => return None,
            };
            Some(((input.to_owned(), page), (verdict, coordinates(rectangle))))
        })
        .collect()
}

/// Hashes in pages/ are the after-side PPM hashes at 72 dpi, not PDF or PNG hashes.
fn report_hashes(root: &File) -> BTreeMap<Key, String> {
    let Ok(dir) = relative::open_dir(root, OsStr::new("pages")) else {
        return BTreeMap::new();
    };
    dir_entries(&dir)
        .into_iter()
        .flat_map(|file| {
            let Some(input) = file.to_str().and_then(|name| name.strip_suffix(".txt")) else {
                return vec![];
            };
            read_text(&dir, &file)
                .unwrap_or_default()
                .lines()
                .filter_map(|line| {
                    let (digest, page) = line.split_once("  ")?;
                    let page = numbers(page, "")?;
                    (digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit()))
                        .then(|| ((input.to_owned(), page), digest.to_ascii_lowercase()))
                })
                .collect()
        })
        .collect()
}

fn report_images(root: &File, cache: &Path, side: &str) -> Result<BTreeMap<Key, Image>> {
    let Ok(images) = relative::open_dir(root, OsStr::new(side)) else {
        return Ok(BTreeMap::new());
    };
    let folder = cache.join(side);
    fs::create_dir(&folder).map_err(|e| e.to_string())?;
    let mut found = BTreeMap::new();
    let mut seen = BTreeSet::new();
    for input in dir_entries(&images) {
        let Some(input_name) = input.to_str() else {
            continue;
        };
        let Ok(dir) = relative::open_dir(&images, &input) else {
            continue;
        };
        for file in dir_entries(&dir) {
            let Some(page) = file.to_str().and_then(|f| numbers(f, ".png")) else {
                continue;
            };
            let Ok(mut source) = regular_file(&dir, &file) else {
                continue;
            };
            let path = folder.join(format!("{}.png", seen.len()));
            let Some(asset) = image(&mut source, path.clone()) else {
                continue;
            };
            let key = (input_name.to_owned(), page);
            if !seen.insert(key.clone()) {
                // Multiple image names normalized to the same page. The report
                // does not say which image belongs to that page.
                found.remove(&key);
                continue;
            }
            use std::io::Seek;
            source.rewind().map_err(|e| e.to_string())?;
            io::copy(
                &mut source,
                &mut File::create(&path).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            found.insert(key, asset);
        }
    }
    Ok(found)
}

fn report_verdict(ci: Option<Verdict>, before: bool, after: bool) -> Verdict {
    match (ci, before, after) {
        (Some(Verdict::Added), false, true) => Verdict::Added,
        (Some(Verdict::Removed), true, false) => Verdict::Removed,
        (Some(Verdict::Changed), true, true) => Verdict::Changed,
        _ => Verdict::Uncompared,
    }
}

pub fn import(root: &Path, cache: &Path) -> Result<Comparison> {
    let root = relative::directory(root).map_err(|e| e.to_string())?;
    let report = read_text(&root, OsStr::new("summary.md")).unwrap_or_default();
    let reported_page_count = report.lines().find_map(|line| {
        line.strip_prefix("### 変わったページ（")? // ADR 0189: not an error text
            .strip_suffix('）')?
            .parse()
            .ok()
    });
    let mut summary = summary(&report);
    let mut a = report_images(&root, cache, "before")?;
    let mut b = report_images(&root, cache, "after")?;
    let mut diffs = report_images(&root, cache, "diff")?;
    let mut hashes = report_hashes(&root);
    let keys: BTreeSet<_> = a
        .keys()
        .chain(b.keys())
        .chain(diffs.keys())
        .chain(summary.keys())
        .cloned()
        .collect();
    if keys.is_empty() && report.is_empty() {
        return Err("error[A15008]: visual-diff の画像または summary.md が見つかりません".into());
    }
    let pages = keys
        .into_iter()
        .map(|key| {
            let before = a.remove(&key);
            let after = b.remove(&key);
            let (ci_verdict, region) = summary
                .remove(&key)
                .map_or((None, None), |(v, r)| (Some(v), r));
            let verdict = report_verdict(ci_verdict, before.is_some(), after.is_some());
            Page {
                diff: diffs.remove(&key),
                after_hash: hashes.remove(&key),
                input: key.0,
                page: key.1,
                verdict,
                ci_verdict,
                before_hash: None,
                before,
                after,
                region: region.map(|r| region_at_dpi(r, REPORT_DPI, DISPLAY_DPI)),
            }
        })
        .collect();
    Ok(Comparison {
        id: 0,
        source: "report",
        before_name: "基準".into(),  // ADR 0189: not an error text
        after_name: "比較先".into(), // ADR 0189: not an error text
        before_hash: None,
        after_hash: None,
        condition: Condition::default(),
        pages,
        reported_page_count,
        note: None,
    })
}

fn run(tool: &Path, cache: &Path, args: &[String]) -> Result<String> {
    let out = process::run(tool, cache, args)?;
    if out.code == 0 {
        return Ok(out.stdout);
    }
    Err(messages::with_cause(
        "error[A15009]: shem で描画または比較ができませんでした。PDF と shem の版を確かめてください",
        out.stderr.trim(),
    ))
}

/// shem diff directory mode reports each addition, removal and changed pair.
fn parse_diff(code: i32, stdout: &str) -> Result<BTreeMap<u32, (Verdict, Option<BoxPixels>)>> {
    let mut pages = BTreeMap::new();
    let invalid = || {
        "error[A15010]: shem の差分結果を読み取れません。同じ版で PDF を再描画してください"
            .to_owned()
    };
    for line in stdout
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
    {
        let (kind, details) = line.split_once(": ").ok_or_else(invalid)?;
        let (name, verdict, rectangle) = match kind {
            "differ" => (
                details.split_once(": ").ok_or_else(invalid)?.0,
                Verdict::Changed,
                Some(bounds(line).ok_or_else(invalid)?),
            ),
            "added" => (details, Verdict::Added, None),
            "removed" => (details, Verdict::Removed, None),
            _ => return Err(invalid()),
        };
        let page = numbers(name, ".png").ok_or_else(invalid)?;
        if pages.insert(page, (verdict, rectangle)).is_some() {
            return Err(invalid());
        }
    }
    match (code, pages.is_empty()) {
        (0, true) | (1, false) => Ok(pages),
        _ => Err(invalid()),
    }
}

#[derive(Clone, Copy)]
enum Rendered {
    Available,
    Missing,
    BeyondEnd,
}

impl Rendered {
    fn for_page(image: &Option<Image>, page: u32, last: u32) -> Self {
        if page > last {
            Self::BeyondEnd
        } else if image.is_some() {
            Self::Available
        } else {
            Self::Missing
        }
    }
}

fn pdf_verdict(
    before: Rendered,
    after: Rendered,
    reported: Option<Verdict>,
    difference: bool,
) -> Verdict {
    use Rendered::{Available, BeyondEnd};
    match (before, after, reported, difference) {
        (BeyondEnd, Available, Some(Verdict::Added), false) => Verdict::Added,
        (Available, BeyondEnd, Some(Verdict::Removed), false) => Verdict::Removed,
        (Available, Available, Some(Verdict::Changed), true) => Verdict::Changed,
        (Available, Available, None, false) => Verdict::Unchanged,
        _ => Verdict::Uncompared,
    }
}

/// Normalize shem's padding, which changes when the documents have different page counts.
fn rendered(cache: &Path, original: &str, side: &str) -> Result<BTreeMap<u32, Option<Image>>> {
    let original = cache.join(original);
    let target = cache.join(side);
    fs::create_dir(&target).map_err(|e| e.to_string())?;
    let mut found = BTreeMap::new();
    for entry in fs::read_dir(&original)
        .map_err(|e| e.to_string())?
        .filter_map(std::result::Result::ok)
    {
        let Some(page) = entry.file_name().to_str().and_then(|f| numbers(f, ".png")) else {
            continue;
        };
        let source = entry.path();
        let path = target.join(format!("page-{page:08}.png"));
        let asset = selected_file(&source)
            .ok()
            .and_then(|mut f| image(&mut f, path.clone()));
        if asset.is_some() {
            fs::rename(source, &path).map_err(|e| e.to_string())?;
        }
        found.insert(page, asset);
    }
    Ok(found)
}

fn render_pdf(
    tool: &Path,
    cache: &Path,
    source: &Path,
    side: &str,
) -> Result<(BTreeMap<u32, Option<Image>>, String)> {
    let pdf = cache.join(format!("{side}.pdf"));
    io::copy(
        &mut selected_file(source)?,
        &mut File::create(&pdf).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let raw = format!("{side}-render");
    // MediaBox is shem's default, including versions before --box was added.
    run(
        tool,
        cache,
        &[
            "render".into(),
            "--dpi".into(),
            DISPLAY_DPI.to_string(),
            "--format".into(),
            "png".into(),
            pdf.to_string_lossy().into_owned(),
            cache.join(&raw).to_string_lossy().into_owned(),
        ],
    )?;
    Ok((
        rendered(cache, &raw, side)?,
        sha256::file_hex(&pdf).map_err(|e| e.to_string())?,
    ))
}

pub fn compare(tool: &Path, cache: &Path, before: &Path, after: &Path) -> Result<Comparison> {
    let tool_hash = sha256::file_hex(tool).map_err(|e| e.to_string())?;
    let version = run(tool, cache, &["--version".into()])?;
    let version = version
        .trim()
        .strip_prefix("shem ")
        .filter(|version| !version.is_empty())
        .ok_or(
            "error[A15011]: shem の版がわかりません。設定で shem の実行ファイルを確かめてください",
        )?;
    let (mut a, before_hash) = render_pdf(tool, cache, before, "before")?;
    let (mut b, after_hash) = render_pdf(tool, cache, after, "after")?;
    let output = process::run(
        tool,
        cache,
        &[
            "diff".into(),
            "before".into(),
            "after".into(),
            "diff-render".into(),
        ],
    )?;
    if output.code != 0 && output.code != 1 {
        return Err(messages::with_cause(
            "error[A15012]: shem で画像を比較できませんでした。PDF と shem の版を確かめてください",
            output.stderr.trim(),
        ));
    }
    let mut reported = parse_diff(output.code, &output.stdout)?;
    if tool_hash != sha256::file_hex(tool).map_err(|e| e.to_string())? {
        return Err(
            "error[A15013]: 比較中に shem が変わりました。同じ版でもう一度描画してください".into(),
        );
    }
    let mut diffs = if cache.join("diff-render").is_dir() {
        rendered(cache, "diff-render", "diff")?
    } else {
        BTreeMap::new()
    };
    let before_name = name(before)?.to_string_lossy().into_owned();
    let after_name = name(after)?.to_string_lossy().into_owned();
    let input = format!("{before_name} / {after_name}");
    let a_last = a.keys().next_back().copied().unwrap_or(0);
    let b_last = b.keys().next_back().copied().unwrap_or(0);
    let last = a_last.max(b_last);
    if reported.keys().any(|page| *page > last) {
        return Err(
            "error[A15014]: shem の差分結果と描画したページが一致しません。PDF を再描画してください".into(),
        );
    }
    let pages = (1..=last)
        .map(|page| {
            let before = a.remove(&page).flatten();
            let after = b.remove(&page).flatten();
            let diff = diffs.remove(&page).flatten();
            let (observation, region) = reported
                .remove(&page)
                .map_or((None, None), |(verdict, region)| (Some(verdict), region));
            let verdict = pdf_verdict(
                Rendered::for_page(&before, page, a_last),
                Rendered::for_page(&after, page, b_last),
                observation,
                diff.is_some(),
            );
            Page {
                input: input.clone(),
                page,
                verdict,
                ci_verdict: None,
                before_hash: None,
                after_hash: None,
                before,
                after,
                diff,
                region,
            }
        })
        .collect();
    Ok(Comparison {
        id: 0,
        source: "pdf",
        before_name,
        after_name,
        before_hash: Some(before_hash),
        after_hash: Some(after_hash),
        condition: Condition {
            shem_version: Some(version.to_owned()),
            page_box: Some("media"),
            dpi: Some(DISPLAY_DPI),
            comparison_dpi: Some(DISPLAY_DPI),
            color: Some("RGB"),
        },
        pages,
        note: None,
        reported_page_count: None,
    })
}

#[cfg(test)]
#[path = "visual_regression_tests.rs"]
mod tests;
