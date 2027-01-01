//! What a manuscript was last imported from (docs/adr/0368): one file for each manuscript in
//! `.aleph/imports/` of its project, or of its workspace outside projects.
use super::{Result, MANIFEST};
use crate::fsops::project_of;
use crate::tree_move::{self, DiskWrite};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

const VERSION: u32 = 1;
const IMPORTS: &str = ".aleph/imports";
/// Git writes no conflict marks into the records, and keeps the own version.
const ATTRIBUTES: &str = "*.json -merge\n";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Dialect {
    Gfm,
    Zenn,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct ImportRecord {
    version: u32,
    /// The Markdown, by its path from the root that holds the record, with `/` between names.
    pub source: String,
    pub dialect: Dialect,
    pub markdown: String,
    sha256: String,
}

/// A record as it was read.
#[derive(Debug, PartialEq)]
pub enum Read {
    Good(ImportRecord),
    /// It cannot serve as the base, for this reason.
    Broken(String),
    /// A newer Aleph wrote it.
    Newer(u64),
}

fn digest(version: u32, source: &str, dialect: Dialect, markdown: &str) -> String {
    let bytes = serde_json::to_vec(&(version, source, dialect, markdown)).expect("plain values");
    crate::sha256::hex(&bytes)
}

impl ImportRecord {
    pub fn new(source: String, dialect: Dialect, markdown: String) -> Self {
        Self {
            version: VERSION,
            sha256: digest(VERSION, &source, dialect, &markdown),
            source,
            dialect,
            markdown,
        }
    }

    pub fn text(&self) -> String {
        let line = serde_json::to_string(self).expect("plain values");
        format!("{line}\n")
    }

    pub fn read(text: &str) -> Read {
        #[derive(Deserialize)]
        struct Version {
            version: u64,
        }
        match serde_json::from_str::<Version>(text) {
            Ok(Version { version }) if version > u64::from(VERSION) => return Read::Newer(version),
            Err(e) => {
                return Read::Broken(format!("error[A14024]: 取り込みの記録を読めません（{e}）"))
            }
            Ok(_) => {}
        }
        match serde_json::from_str::<Self>(text) {
            Ok(r) if r.version != VERSION => {
                Read::Broken("error[A14025]: 取り込みの記録の版が正しくありません".into())
            }
            Ok(r) if r.sha256 != digest(r.version, &r.source, r.dialect, &r.markdown) => {
                Read::Broken("error[A14026]: 取り込みの記録の中身が、書いたときと違います".into())
            }
            Ok(r) => Read::Good(r),
            Err(e) => Read::Broken(format!("error[A14024]: 取り込みの記録を読めません（{e}）")),
        }
    }
}

/// The root that holds the record of a manuscript: its innermost project, or its workspace.
pub fn root_of(workspace: &Path, manuscript: &Path) -> PathBuf {
    project_of(workspace, manuscript).unwrap_or_else(|| workspace.to_owned())
}

/// The names of a relative path with `/` between them; none when one is not UTF-8.
pub fn slashed(path: &Path) -> Option<String> {
    path.components()
        .map(|c| c.as_os_str().to_str())
        .collect::<Option<Vec<_>>>()
        .map(|names| names.join("/"))
}

/// The path from a folder to a file, through `..` when the file is outside the folder.
fn relative(folder: &Path, file: &Path) -> Option<String> {
    let up = folder.ancestors().position(|a| file.starts_with(a))?;
    let common = folder.ancestors().nth(up)?;
    let down = slashed(file.strip_prefix(common).ok()?)?;
    Some(format!("{}{down}", "../".repeat(up)))
}

/// The file that a `/`-separated path from a folder names; none when it leads above the file system.
fn joined(folder: &Path, path: &str) -> Option<PathBuf> {
    let mut out = folder.to_owned();
    for part in Path::new(path).components() {
        match part {
            Component::Normal(name) => out.push(name),
            Component::ParentDir if out.pop() => {}
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

fn record_path(root: &Path, manuscript: &Path) -> Result<PathBuf> {
    let key = relative(root, manuscript)
        .filter(|key| !key.starts_with("../"))
        .ok_or_else(|| {
            format!(
                "error[A14030]: 取り込みの記録の場所を決められません：{}",
                manuscript.display()
            )
        })?;
    Ok(root.join(IMPORTS).join(format!("{key}.json")))
}

/// Where the record of a manuscript is, and its text when there is one.
pub struct Slot {
    pub root: PathBuf,
    pub path: PathBuf,
    pub text: Option<String>,
}

impl Slot {
    pub fn of(workspace: &Path, manuscript: &Path) -> Result<Self> {
        let root = root_of(workspace, manuscript);
        let path = record_path(&root, manuscript)?;
        // a file that is not UTF-8 is an error, for it could not be put back
        let text = tree_move::inspect_text(workspace, &path)?;
        Ok(Self { root, path, text })
    }

    pub fn read(&self) -> Option<Read> {
        self.text.as_deref().map(ImportRecord::read)
    }

    /// The Markdown a record names.
    pub fn source_of(&self, record: &ImportRecord) -> Option<PathBuf> {
        joined(&self.root, &record.source)
    }

    /// The writes that record an import: the record, and the attributes of Git beside the first one.
    pub fn writes(
        &self,
        workspace: &Path,
        source: &Path,
        dialect: Dialect,
        markdown: String,
    ) -> Result<Vec<DiskWrite>> {
        if let Some(Read::Newer(version)) = self.read() {
            return Err(newer(version));
        }
        let source = relative(&self.root, source).ok_or_else(|| {
            format!(
                "error[A14031]: 取り込みの記録に書けない場所です：{}",
                source.display()
            )
        })?;
        let record = DiskWrite {
            path: self.path.clone(),
            before: self.text.clone(),
            after: Some(ImportRecord::new(source, dialect, markdown).text()),
        };
        Ok(attributes(workspace, &self.root)?
            .into_iter()
            .chain([record])
            .collect())
    }

    /// The write that takes the record away, when there is one.
    pub fn removal(&self) -> Option<DiskWrite> {
        self.text.as_ref().map(|text| DiskWrite {
            path: self.path.clone(),
            before: Some(text.clone()),
            after: None,
        })
    }
}

fn attributes(workspace: &Path, root: &Path) -> Result<Option<DiskWrite>> {
    let path = root.join(IMPORTS).join(".gitattributes");
    Ok(tree_move::inspect_text(workspace, &path)?
        .is_none()
        .then(|| DiskWrite {
            path,
            before: None,
            after: Some(ATTRIBUTES.into()),
        }))
}

pub fn newer(version: u64) -> String {
    format!("error[A14023]: 取り込みの記録が、新しい Aleph の形（版 {version}）で書かれています。新しい Aleph で開いてください")
}

/// A record on disk, and the manuscript it is of.
pub struct Found {
    pub root: PathBuf,
    pub manuscript: PathBuf,
    pub text: String,
    pub record: ImportRecord,
}

impl Found {
    pub fn source(&self) -> Option<PathBuf> {
        joined(&self.root, &self.record.source)
    }
}

fn below(folder: &Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<_> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => below(&entry.path(), out),
            Ok(kind) if kind.is_file() => out.push(entry.path()),
            _ => {}
        }
    }
}

/// The records of a root that can be read, in the order of their paths.
fn records_of(root: &Path) -> Vec<Found> {
    let folder = root.join(IMPORTS);
    let mut files = Vec::new();
    below(&folder, &mut files);
    files
        .into_iter()
        .filter_map(|path| {
            let name = path.strip_prefix(&folder).ok()?.to_str()?;
            let manuscript = root.join(name.strip_suffix(".json")?);
            let text = fs::read_to_string(&path).ok()?;
            match ImportRecord::read(&text) {
                Read::Good(record) => Some(Found {
                    root: root.to_owned(),
                    manuscript,
                    text,
                    record,
                }),
                _ => None,
            }
        })
        .collect()
}

/// The records of a workspace and its projects.
pub fn every(workspace: &Path, projects: &[PathBuf]) -> Vec<Found> {
    let mut roots = vec![workspace.to_owned()];
    roots.extend(projects.iter().filter(|p| *p != workspace).cloned());
    roots.iter().flat_map(|root| records_of(root)).collect()
}

/// The projects of a workspace, or those around a file when the folders cannot all be read.
pub fn projects(workspace: &Path, near: &Path) -> Vec<PathBuf> {
    tree_move::inventory(workspace)
        .map(|tree| tree.projects)
        .unwrap_or_else(|_| {
            near.ancestors()
                .take_while(|p| p.starts_with(workspace))
                .filter(|p| p.join(MANIFEST).is_file())
                .map(Path::to_owned)
                .collect()
        })
}

/// The writes that keep the records with their manuscripts and Markdown when `from` moves to `to`
/// inside the workspace. The paths are those before the move, as in the plan of a move.
pub fn moves(
    workspace: &Path,
    projects: &[PathBuf],
    from: &Path,
    to: &Path,
) -> Result<Vec<DiskWrite>> {
    let moved = |path: &Path| tree_move::moved(path, from, to);
    let owner = |path: &Path| {
        projects
            .iter()
            .map(|p| moved(p))
            .filter(|p| path.starts_with(p))
            .max_by_key(|p| p.components().count())
            .unwrap_or_else(|| workspace.to_owned())
    };
    let mut gone: Vec<DiskWrite> = Vec::new();
    let mut kept: Vec<DiskWrite> = Vec::new();
    for found in every(workspace, projects) {
        let Some(source) = found.source() else {
            continue;
        };
        let (manuscript, source) = (moved(&found.manuscript), moved(&source));
        let root = owner(&manuscript);
        let old = record_path(&found.root, &found.manuscript)?;
        let new = record_path(&root, &manuscript)?;
        let source = relative(&root, &source).unwrap_or(found.record.source.clone());
        if moved(&old) == new && source == found.record.source {
            continue;
        }
        let text = ImportRecord::new(source, found.record.dialect, found.record.markdown).text();
        // the path the new record has before the move
        let place = tree_move::moved(&new, to, from);
        if place == old {
            kept.push(DiskWrite {
                path: place,
                before: Some(found.text),
                after: Some(text),
            });
            continue;
        }
        gone.push(DiskWrite {
            path: old,
            before: Some(found.text),
            after: None,
        });
        kept.push(DiskWrite {
            before: tree_move::inspect_text(workspace, &place)?,
            path: place,
            after: Some(text),
        });
    }
    let folders: Vec<PathBuf> = kept
        .iter()
        .filter(|w| w.before.is_none())
        .filter_map(|w| {
            w.path
                .ancestors()
                .find(|p| p.ends_with(IMPORTS))
                .and_then(|p| p.parent()?.parent())
                .map(Path::to_owned)
        })
        .collect();
    let mut out: Vec<DiskWrite> = Vec::new();
    for root in folders {
        if let Some(write) = attributes(workspace, &root)? {
            if out.iter().all(|w| w.path != write.path) {
                out.push(write);
            }
        }
    }
    // a record may take the place of one that goes
    for write in gone {
        if kept.iter().all(|k| k.path != write.path) {
            kept.push(write);
        }
    }
    out.extend(kept);
    Ok(out)
}

#[cfg(test)]
mod tests;
