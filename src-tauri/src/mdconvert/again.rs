//! Imports Markdown again into a manuscript an editor has changed (docs/adr/0368): which manuscript
//! it goes to, what the screen shows, and the one plan that writes the result.
use super::record::{self, Found, Read};
use super::*;
use crate::reimport::{Merged, Pick, Place, Settled};

/// Where a Markdown goes, before anything is converted.
#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Route {
    /// No manuscript is there: it is converted as a new one.
    Fresh,
    /// The manuscript and its record are there: the author's changes go into it.
    Again {
        #[serde(serialize_with = "crate::web_path::one")]
        destination: PathBuf,
        dialect: Dialect,
        /// The Markdown of the record, when it is another one.
        #[serde(serialize_with = "crate::web_path::opt")]
        other: Option<PathBuf>,
    },
    /// The manuscript is there, and nothing tells what it was imported from.
    NoBase {
        #[serde(serialize_with = "crate::web_path::one")]
        destination: PathBuf,
        reason: Option<String>,
    },
    /// The manuscript the Markdown was imported to is gone.
    Missing {
        #[serde(serialize_with = "crate::web_path::one")]
        manuscript: PathBuf,
    },
    /// The Markdown was imported to more than one manuscript.
    Choose {
        #[serde(serialize_with = "crate::web_path::many")]
        manuscripts: Vec<PathBuf>,
    },
    /// Manuscripts beside a new Markdown whose own Markdown is gone: it may be one of them, renamed.
    Renamed {
        #[serde(serialize_with = "crate::web_path::many")]
        manuscripts: Vec<PathBuf>,
        #[serde(serialize_with = "crate::web_path::many")]
        sources: Vec<PathBuf>,
    },
}

/// The changes of the author and the manuscript, up to the places to settle.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReimportPreview {
    #[serde(serialize_with = "crate::web_path::one")]
    pub source: PathBuf,
    #[serde(serialize_with = "crate::web_path::one")]
    pub destination: PathBuf,
    #[serde(serialize_with = "crate::web_path::opt")]
    pub project: Option<PathBuf>,
    pub format: ImportFormat,
    pub revision: String,
    /// The author changed nothing since the last import.
    pub unchanged: bool,
    pub base: String,
    pub current: String,
    pub author: String,
    pub places: Vec<Place>,
    pub settled: Settled,
    pub diagnostics: Vec<ImportDiagnostic>,
    /// The manuscripts whose Markdown is gone.
    #[serde(serialize_with = "crate::web_path::many")]
    pub orphans: Vec<PathBuf>,
}

/// An import again that can start, or a record that cannot serve as its base.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Reimport {
    Ready(Box<ReimportPreview>),
    NoBase { reason: String },
}

/// A change that a write made, to put back.
#[derive(Debug, Serialize)]
pub struct Undo {
    #[serde(serialize_with = "crate::web_path::one")]
    pub path: PathBuf,
    pub before: Option<String>,
    pub after: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReimportOutcome {
    #[serde(serialize_with = "crate::web_path::one")]
    pub destination: PathBuf,
    #[serde(serialize_with = "crate::web_path::opt")]
    pub project: Option<PathBuf>,
    pub chapter_registered: bool,
    pub settled: Settled,
    #[serde(serialize_with = "crate::web_path::one")]
    pub workspace: PathBuf,
    /// The writes that put the manuscript and its record back.
    pub undo: Vec<Undo>,
}

impl Dialect {
    fn format(self) -> ImportFormat {
        match self {
            Self::Gfm => ImportFormat::Gfm,
            Self::Zenn => ImportFormat::Zenn,
        }
    }
}

fn is_there(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file())
}

/// The manuscripts of the same project whose Markdown is gone.
pub(super) fn orphans(plan: &Preparation) -> Vec<PathBuf> {
    if plan.format.dialect().is_none() {
        return vec![];
    }
    record::every(&plan.slot.root, &[])
        .into_iter()
        .filter(|f| f.manuscript != plan.destination && is_orphan(f))
        .map(|f| f.manuscript)
        .collect()
}

fn is_orphan(found: &Found) -> bool {
    is_there(&found.manuscript) && found.source().is_some_and(|s| !is_there(&s))
}

fn locate(plan: &Preparation, chosen: bool) -> Result<Route> {
    if !chosen {
        let projects = record::projects(&plan.root, &plan.source);
        let every = record::every(&plan.root, &projects);
        let (there, gone): (Vec<&Found>, Vec<&Found>) = every
            .iter()
            .filter(|f| f.source().as_ref() == Some(&plan.source))
            .partition(|f| is_there(&f.manuscript));
        match (&there[..], &gone[..]) {
            ([one], _) if one.manuscript != plan.destination => {
                return Ok(Route::Again {
                    destination: one.manuscript.clone(),
                    dialect: one.record.dialect,
                    other: None,
                })
            }
            ([], [one, ..]) if plan.old_destination.is_none() => {
                return Ok(Route::Missing {
                    manuscript: one.manuscript.clone(),
                })
            }
            ([_, _, ..], _) => {
                return Ok(Route::Choose {
                    manuscripts: there.iter().map(|f| f.manuscript.clone()).collect(),
                })
            }
            _ => {}
        }
        if plan.old_destination.is_none() {
            let renamed: Vec<&Found> = every
                .iter()
                .filter(|f| is_orphan(f) && f.manuscript.parent() == plan.source.parent())
                .collect();
            if !renamed.is_empty() {
                return Ok(Route::Renamed {
                    manuscripts: renamed.iter().map(|f| f.manuscript.clone()).collect(),
                    sources: renamed.iter().filter_map(|f| f.source()).collect(),
                });
            }
        }
    }
    if plan.old_destination.is_none() {
        return Ok(Route::Fresh);
    }
    let destination = plan.destination.clone();
    match plan.slot.read() {
        None => Ok(Route::NoBase {
            destination,
            reason: None,
        }),
        Some(Read::Broken(reason)) => Ok(Route::NoBase {
            destination,
            reason: Some(reason),
        }),
        Some(Read::Newer(version)) => Err(record::newer(version)),
        Some(Read::Good(record)) => Ok(Route::Again {
            destination,
            dialect: record.dialect,
            other: plan
                .slot
                .source_of(&record)
                .filter(|other| *other != plan.source),
        }),
    }
}

/// The three texts of an import again, converted by one Golem.
struct Texts {
    input: String,
    source: Option<Document>,
    base: String,
    current: String,
    author: String,
    stderr: String,
}

/// Why an import cannot start.
#[derive(Debug)]
enum Stop {
    /// The record cannot serve as the base, so the manuscript is taken as one without a record.
    NoBase(String),
    Error(String),
}

impl From<String> for Stop {
    fn from(why: String) -> Self {
        Self::Error(why)
    }
}

impl From<Stop> for String {
    fn from(stop: Stop) -> Self {
        match stop {
            Stop::NoBase(why) | Stop::Error(why) => why,
        }
    }
}

fn texts(
    golem: &Path,
    reach: &Reach,
    plan: &Preparation,
    live: Option<String>,
) -> std::result::Result<Texts, Stop> {
    let record = match plan.slot.read() {
        Some(Read::Good(record)) => record,
        Some(Read::Newer(version)) => return Err(record::newer(version).into()),
        Some(Read::Broken(reason)) => return Err(Stop::NoBase(reason)),
        None => {
            return Err(Stop::NoBase(
                "error[A14028]: 取り込みの記録がありません".into(),
            ))
        }
    };
    let current = plan.old_destination.clone().ok_or_else(|| {
        format!(
            "error[A14005]: {} が見つかりません",
            plan.destination.display()
        )
    })?;
    let (input, source) = read_source_text(plan, live)?;
    // the new Markdown first, so that a Golem that converts nothing is not taken for a broken base
    let import = |format: ImportFormat, markdown: &str| {
        let args = format.args(&plan.source, None);
        run_golem_import(golem, &plan.root, reach, format, &args, markdown)
    };
    let (author, stderr) = import(plan.format, &input)?;
    let (base, _) = import(record.dialect.format(), &record.markdown).map_err(|e| {
        Stop::NoBase(format!(
            "error[A14027]: 前に取り込んだ Markdown を、もう一度変換できませんでした：{e}"
        ))
    })?;
    Ok(Texts {
        input,
        source,
        base,
        current,
        author,
        stderr,
    })
}

impl Texts {
    fn revision(&self, plan: &Preparation) -> String {
        plan.revision(&self.input, &format!("{}\0{}", self.base, self.author))
    }
}

fn project(plan: &Preparation) -> Option<PathBuf> {
    plan.manifest
        .as_ref()
        .and_then(|m| m.path.parent().map(Path::to_owned))
}

fn preview(
    golem: &Path,
    reach: &Reach,
    plan: &Preparation,
    live: Option<String>,
) -> Result<Reimport> {
    let texts = match texts(golem, reach, plan, live) {
        Ok(texts) => texts,
        Err(Stop::NoBase(reason)) => return Ok(Reimport::NoBase { reason }),
        Err(Stop::Error(why)) => return Err(why),
    };
    let merged = Merged::of(&texts.base, &texts.current, &texts.author);
    Ok(Reimport::Ready(Box::new(ReimportPreview {
        source: plan.source.clone(),
        destination: plan.destination.clone(),
        project: project(plan),
        format: plan.format,
        revision: texts.revision(plan),
        unchanged: merged.unchanged(),
        places: merged.places().to_vec(),
        settled: merged.settle(&[]),
        diagnostics: parse_import_diagnostics(&texts.stderr, &texts.author, &plan.source),
        orphans: orphans(plan),
        base: texts.base,
        current: texts.current,
        author: texts.author,
    })))
}

#[allow(clippy::too_many_arguments)]
fn save(
    golem: &Path,
    reach: &Reach,
    plan: Preparation,
    roots: &[PathBuf],
    records: &Path,
    revision: &str,
    picks: &[Option<Pick>],
    register_chapter: bool,
    live: Option<String>,
) -> Result<ReimportOutcome> {
    let texts = texts(golem, reach, &plan, live)?;
    if texts.revision(&plan) != revision {
        return Err(
            "error[A14020]: Markdown、原稿、取り込みの記録、または manifest.toml が変わりました。もう一度「原稿に変換」から確認してください"
                .into(),
        );
    }
    let settled = Merged::of(&texts.base, &texts.current, &texts.author).settle(picks);
    if settled.open > 0 {
        return Err(format!(
            "error[A14021]: 選んでいない所が {} か所あります",
            settled.open
        ));
    }
    let dialect = plan
        .format
        .dialect()
        .ok_or("error[A14032]: Markdown のほかは取り込みなおせません")?;
    let mut writes = plan
        .slot
        .writes(&plan.root, &plan.source, dialect, texts.input)?;
    writes.push(DiskWrite {
        path: plan.destination.clone(),
        before: Some(texts.current),
        after: Some(settled.text.clone()),
    });
    let undo = writes
        .iter()
        .rev()
        .filter(|w| w.path == plan.destination || w.path == plan.slot.path)
        .map(|w| Undo {
            path: w.path.clone(),
            before: w.after.clone(),
            after: w.before.clone(),
        })
        .collect();
    let mut documents: Vec<Document> = texts.source.into_iter().collect();
    let project = project(&plan);
    let chapter_registered =
        register(plan.manifest, register_chapter, &mut writes, &mut documents)?;
    write(
        roots,
        records,
        WritePlan {
            workspace: plan.root.clone(),
            documents,
            writes,
        },
    )?;
    Ok(ReimportOutcome {
        destination: plan.destination,
        project,
        chapter_registered,
        settled,
        workspace: plan.root,
        undo,
    })
}

/// Records the Markdown as the one the manuscript has, without a change to the manuscript.
fn adopt(
    golem: &Path,
    reach: &Reach,
    plan: &Preparation,
    roots: &[PathBuf],
    records: &Path,
    live: Option<String>,
) -> Result<()> {
    let current = plan.old_destination.clone().ok_or_else(|| {
        format!(
            "error[A14005]: {} が見つかりません",
            plan.destination.display()
        )
    })?;
    let dialect = plan
        .format
        .dialect()
        .ok_or("error[A14032]: Markdown のほかは取り込みなおせません")?;
    let (input, source) = read_source_text(plan, live)?;
    // a Markdown that cannot be converted could not be the base either
    let args = plan.format.args(&plan.source, None);
    run_golem_import(golem, &plan.root, reach, plan.format, &args, &input)?;
    let mut documents: Vec<Document> = source.into_iter().collect();
    documents.push(Document {
        path: plan.destination.clone(),
        text: current,
    });
    write(
        roots,
        records,
        WritePlan {
            workspace: plan.root.clone(),
            documents,
            writes: plan.slot.writes(&plan.root, &plan.source, dialect, input)?,
        },
    )
}

#[tauri::command]
pub async fn locate_import(
    app: AppHandle,
    source: PathBuf,
    project: Option<PathBuf>,
    destination: Option<PathBuf>,
) -> Result<Route> {
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let roots = canonical_workspaces(&app);
        let plan = prepare(
            &reach,
            &roots,
            &source,
            project.as_deref(),
            ImportFormat::Gfm,
            destination.as_deref(),
        )?;
        locate(&plan, destination.is_some())
    })
    .await
}

#[tauri::command]
pub async fn preview_reimport(
    app: AppHandle,
    source: PathBuf,
    project: Option<PathBuf>,
    destination: PathBuf,
    format: ImportFormat,
    text: Option<String>,
) -> Result<Reimport> {
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let roots = canonical_workspaces(&app);
        let golem = import_golem_bin(&app)?;
        let plan = prepare(
            &reach,
            &roots,
            &source,
            project.as_deref(),
            format,
            Some(&destination),
        )?;
        preview(&golem, &reach, &plan, text)
    })
    .await
}

/// The manuscript as the editor's picks settle it so far.
#[tauri::command]
pub async fn settle_reimport(
    base: String,
    current: String,
    author: String,
    picks: Vec<Option<Pick>>,
) -> Result<Settled> {
    crate::blocking(move || Ok(Merged::of(&base, &current, &author).settle(&picks))).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn save_reimport(
    app: AppHandle,
    source: PathBuf,
    project: Option<PathBuf>,
    destination: PathBuf,
    format: ImportFormat,
    revision: String,
    picks: Vec<Option<Pick>>,
    register_chapter: bool,
    text: Option<String>,
) -> Result<ReimportOutcome> {
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let roots = canonical_workspaces(&app);
        let golem = import_golem_bin(&app)?;
        let plan = prepare(
            &reach,
            &roots,
            &source,
            project.as_deref(),
            format,
            Some(&destination),
        )?;
        save(
            &golem,
            &reach,
            plan,
            &roots,
            &crate::tree_move_records(&app)?,
            &revision,
            &picks,
            register_chapter,
            text,
        )
    })
    .await
}

#[tauri::command]
pub async fn record_import(
    app: AppHandle,
    source: PathBuf,
    project: Option<PathBuf>,
    destination: PathBuf,
    format: ImportFormat,
    text: Option<String>,
) -> Result<()> {
    crate::blocking(move || {
        let reach = crate::reach(&app)?;
        let roots = canonical_workspaces(&app);
        let golem = import_golem_bin(&app)?;
        let plan = prepare(
            &reach,
            &roots,
            &source,
            project.as_deref(),
            format,
            Some(&destination),
        )?;
        adopt(
            &golem,
            &reach,
            &plan,
            &roots,
            &crate::tree_move_records(&app)?,
            text,
        )
    })
    .await
}

/// The writes that keep the import records with their files in a move or a rename of the tree.
#[tauri::command]
pub async fn plan_import_record_moves(
    app: AppHandle,
    workspace: PathBuf,
    from: PathBuf,
    to: PathBuf,
    projects: Vec<PathBuf>,
) -> Result<Vec<Undo>> {
    crate::blocking(move || {
        crate::reach(&app)?.check(&workspace, Access::Read)?;
        Ok(record::moves(&workspace, &projects, &from, &to)?
            .into_iter()
            .map(|w| Undo {
                path: w.path,
                before: w.before,
                after: w.after,
            })
            .collect())
    })
    .await
}

#[cfg(test)]
mod tests;
