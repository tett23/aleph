//! The lists of the fonts in the outputs, which ktav writes beside them (docs/adr/0375).
use super::publish::{font_bom_dir, output_dir};
use super::{hash, is_pdf, project_root, utf8, Choice, Font, Plan, Result};
use crate::messages;
use crate::stops::Stop;
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::fs::File;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

const NAME: &str = "fonts.cdx.json";

/// ktav with its arguments and its standard input; it gives the bytes of its standard output.
pub(crate) type FontBomKtav<'a> = &'a mut dyn FnMut(&[String], &str) -> Result<Vec<u8>>;

/// Whether a build writes the lists. Those of an export take the place of the earlier ones.
pub(crate) enum FontBoms<'a> {
    /// The writer's own build.
    Write(FontBomKtav<'a>),
    /// A galley or a preview, for which ktav is never asked for a list.
    Skip,
}

/// A list that Golem asks for.
#[derive(Deserialize)]
struct FontBom {
    /// From the staging folder.
    path: PathBuf,
    /// The standard input of ktav. Aleph only adds the ids of the editions chosen.
    input: Value,
}

/// What Aleph checks of `FontBom::input`.
#[derive(Deserialize)]
struct Input {
    target: String,
    artifact: Option<Artifact>,
    fonts: Vec<Font>,
}

#[derive(Deserialize)]
struct Artifact {
    name: String,
    sha256: String,
}

/// The place of the list of a target, from `build/`.
pub(super) fn font_bom_path(target: &str) -> PathBuf {
    font_bom_dir(target).join(NAME)
}

fn can_hold_fonts(target: &str) -> bool {
    is_pdf(target) || matches!(target, "html" | "epub")
}

/// `part` names the target, and the field of the notice that is wrong.
fn unmatched(part: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A09112]: Golem が知らせたフォントの一覧の材料が、確かめた計画と合いません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください",
        part,
    )
}

/// The lists Golem asks for, each with its place from the staging folder, once they fit the plan
/// and the outputs in `stage`.
fn checked(stage: &File, plan: &Plan, given: Value) -> Result<Vec<(PathBuf, Value)>> {
    let boms: Vec<FontBom> = serde_json::from_value(given).map_err(unmatched)?;
    let mut listed = BTreeSet::new();
    let checked = boms
        .into_iter()
        .map(|FontBom { path, input }| {
            let Input {
                target,
                artifact,
                fonts,
            } = Input::deserialize(&input).map_err(unmatched)?;
            let wrong = |field: &str| Err(unmatched(format!("{target}: {field}")));
            if !plan.targets.contains(&target) || !can_hold_fonts(&target) {
                return wrong("target");
            }
            let place = Path::new("build").join(font_bom_path(&target));
            if path != place || !listed.insert(target.clone()) {
                return wrong("path");
            }
            // an id of Golem's would stand where the writer has chosen no edition
            let mut items = input["fonts"].as_array().into_iter().flatten();
            if !fonts.iter().eq(plan.fonts_of(&target))
                || items.any(|font| font.get("id").is_some())
            {
                return wrong("fonts");
            }
            if target != "html" && !artifact.is_some_and(|artifact| artifact.is_in(stage, &target))
            {
                return wrong("artifact");
            }
            Ok((place, input))
        })
        .collect::<Result<Vec<_>>>()?;
    // without the setting to bundle them, HTML and EPUB have no fonts in the plan
    let missing = plan.targets.iter().find(|target| {
        !listed.contains(*target) && (is_pdf(target) || plan.fonts_of(target).next().is_some())
    });
    match missing {
        Some(target) => Err(unmatched(format!("{target}: fontBoms"))),
        None => Ok(checked),
    }
}

impl Artifact {
    /// Whether it is a file right in the folder of the target's output.
    fn is_in(&self, stage: &File, target: &str) -> bool {
        let name = Path::new(&self.name);
        let path = Path::new("build").join(output_dir(target)).join(name);
        name.file_name() == Some(OsStr::new(&self.name))
            && hash(stage, &path).is_ok_and(|digest| digest == self.sha256)
    }
}

/// The input with the id of each edition that the writer chose, as `license check` gets it.
fn with_ids(mut input: Value, approvals: &BTreeMap<(PathBuf, u32), Choice>) -> Value {
    for font in input["fonts"].as_array_mut().into_iter().flatten() {
        let key = Font::deserialize(&*font).map(|font| (font.path, font.face));
        if let Some(chosen) = key.ok().and_then(|key| approvals.get(&key)) {
            font["id"] = chosen.id.clone().into();
        }
    }
    input
}

/// Writes the lists of the outputs in `stage`, and gives their places from there. The stop is
/// looked for before each ktav.
pub(super) fn write(
    project: &Path,
    stage: &Path,
    plan: &Plan,
    approvals: &BTreeMap<(PathBuf, u32), Choice>,
    given: Option<Value>,
    ktav: FontBomKtav,
    stop: &Stop,
) -> Result<Vec<PathBuf>> {
    if !plan.targets.iter().any(|target| can_hold_fonts(target)) {
        return Ok(Vec::new());
    }
    let given = given.ok_or("error[A09111]: この Golem はフォントの一覧に対応していません。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください")?;
    let boms = checked(&project_root(stage)?, plan, given)?;
    let args = bom_args(project)?;
    boms.into_iter()
        .map(|(path, input)| {
            let input = with_ids(input, approvals);
            stop.unless_asked()?;
            let list = ktav(&args, &input.to_string())
                .map_err(|reason| format!("{}: {reason}", path.display()))?;
            put(&stage.join(&path), &list).map_err(|error| {
                messages::with_cause(
                    &format!(
                        "error[A09113]: フォントの一覧 {} を一時フォルダに書けませんでした。ディスクの空き容量を確かめてから、もう一度ビルドしてください",
                        path.display()
                    ),
                    error,
                )
            })?;
            Ok(path)
        })
        .collect()
}

fn bom_args(project: &Path) -> Result<Vec<String>> {
    Ok(vec![
        "license".into(),
        "bom".into(),
        "--project".into(),
        utf8(project)?,
        "--require-approved".into(),
    ])
}

fn put(path: &Path, list: &[u8]) -> io::Result<()> {
    path.parent().map_or(Ok(()), std::fs::create_dir_all)?;
    File::create_new(path)?.write_all(list)
}
