//! The fonts that the PDF of one sheet may embed (docs/adr/0361): Golem's language server names them,
//! and they pass the check of a whole build before the request is sent again.
use super::{
    choices, inspect, optional_hash, project_root, regular_file, Font, PERMISSIONS, RECORD,
};
use super::{Document, Result};
use crate::stops::Stop;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

/// A font as Golem compares it with those it is about to embed.
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd, Serialize)]
pub(crate) struct ApprovedFont {
    sha256: String,
    face: u32,
}

/// What a file is known by: a font by its size and time, since Golem compares its bytes itself;
/// a record or a document by its SHA-256, and None when it is absent.
#[derive(Clone, Debug, PartialEq)]
enum Known {
    Stamp(u64, SystemTime),
    Digest(Option<String>),
}

#[derive(Clone, Default)]
struct Approvals {
    fonts: BTreeSet<ApprovedFont>,
    /// The files that the approvals came from.
    inputs: BTreeMap<PathBuf, Known>,
}

impl Approvals {
    fn current(&self, root: &File) -> bool {
        self.inputs.iter().all(|(path, known)| {
            let now = match known {
                Known::Stamp(..) => stamp(root, path),
                Known::Digest(_) => optional_hash(root, path).map(Known::Digest),
            };
            now.is_ok_and(|now| now == *known)
        })
    }
}

fn stamp(root: &File, path: &Path) -> Result<Known> {
    regular_file(root, path)
        .and_then(|file| file.metadata())
        .and_then(|data| Ok(Known::Stamp(data.len(), data.modified()?)))
        .map_err(|error| super::unreadable(path, error))
}

/// The choices of the editions and the manual permissions.
fn records(root: &File) -> Result<BTreeMap<PathBuf, Known>> {
    [RECORD, PERMISSIONS]
        .into_iter()
        .map(PathBuf::from)
        .map(|path| Ok((path.clone(), Known::Digest(optional_hash(root, &path)?))))
        .collect()
}

/// The approvals of each project, kept in memory while the app runs.
#[derive(Default)]
pub(crate) struct SheetFonts(Mutex<BTreeMap<PathBuf, Approvals>>);

impl SheetFonts {
    fn projects(&self) -> MutexGuard<'_, BTreeMap<PathBuf, Approvals>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The approvals that still hold; all of the project's are dropped once a file they came from changed.
    fn kept(&self, root: &File, project: &Path) -> Approvals {
        let kept = self.projects().get(project).cloned().unwrap_or_default();
        if kept.current(root) {
            return kept;
        }
        self.projects().remove(project);
        Approvals::default()
    }

    pub(crate) fn approved(&self, project: &Path) -> Result<Vec<ApprovedFont>> {
        let root = project_root(project)?;
        Ok(self.kept(&root, project).fonts.into_iter().collect())
    }

    /// Checks `fonts`, and gives them with those approved before; the reason when one may not be used.
    pub(crate) fn approve(
        &self,
        project: &Path,
        fonts: &[Font],
        license: &mut impl FnMut(&[String]) -> Result<serde_json::Value>,
        missing: &mut impl FnMut(&str) -> Option<String>,
    ) -> Result<Vec<ApprovedFont>> {
        let root = project_root(project)?;
        let kept = self.kept(&root, project);
        let mut inputs = records(&root)?;
        for font in fonts {
            font.usage()?;
            inputs.insert(font.path.clone(), stamp(&root, &font.path)?);
            font.verify(&root)?;
        }
        let approvals = choices(&root)?;
        let checked = inspect(
            &root,
            project,
            fonts,
            &approvals,
            license,
            missing,
            &Stop::NEVER,
        )?;
        let documents = fonts
            .iter()
            .flat_map(|font| &font.documents)
            .chain(checked.evidence.iter().flat_map(|(_, documents)| documents));
        inputs.extend(
            documents.map(|Document { path, sha256 }| {
                (path.clone(), Known::Digest(Some(sha256.clone())))
            }),
        );
        let found = Approvals {
            fonts: fonts
                .iter()
                .map(|font| ApprovedFont {
                    sha256: font.sha256.clone(),
                    face: font.face,
                })
                .collect(),
            inputs,
        };
        if !found.current(&root) {
            return Err("error[A09046]: フォントを確かめているあいだに、フォントか許諾のファイルが変更されました。もう一度組みなおしてください".into());
        }
        let all = Approvals {
            fonts: kept.fonts.into_iter().chain(found.fonts).collect(),
            inputs: kept.inputs.into_iter().chain(found.inputs).collect(),
        };
        let fonts = all.fonts.iter().cloned().collect();
        self.projects().insert(project.to_owned(), all);
        Ok(fonts)
    }
}
