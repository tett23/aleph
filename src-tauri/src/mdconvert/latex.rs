//! `golem import latex` with the files of the book that are not saved, and the theorem settings that
//! Golem answers for style.toml (docs/adr/0369).
use super::record::slashed;
use super::{checked_path, has_extension, unsupported, Preparation, Result};
use crate::guard::{Access, Reach};
use crate::tree_move::{self, DiskWrite};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const STYLE: &str = "style.toml";

/// What the screen adds to an import of LaTeX.
#[derive(Clone, Debug, Default)]
pub struct Sheets {
    /// The texts of the open files that are not saved.
    pub drafts: BTreeMap<PathBuf, String>,
    /// The text of style.toml last saved in its sheet; none when it is not open.
    pub style_saved: Option<String>,
    pub append_style: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum StyleAddition {
    None,
    /// `toml` goes after the last byte of style.toml as it is.
    Append {
        toml: String,
        added: Vec<AddedStyle>,
    },
    /// Golem would not append; `toml` is only to be shown.
    Blocked {
        reason: String,
        toml: String,
        added: Vec<AddedStyle>,
    },
}

/// `example` is the head at chapter 1, number 1; `shares` is the head whose numbers it continues.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct AddedStyle {
    pub environment: String,
    pub style: String,
    pub example: String,
    pub numbered: bool,
    pub shares: Option<String>,
}

#[derive(Deserialize)]
struct LatexImport {
    schema: u32,
    gm: String,
    style: StyleAddition,
}

/// The one line of JSON of `--format json`. Another shape is of a Golem that Aleph does not know.
pub fn answer(stdout: &str) -> Result<(String, StyleAddition)> {
    serde_json::from_str::<LatexImport>(stdout)
        .ok()
        .filter(|import| import.schema == 1)
        .map(|import| (import.gm, import.style))
        .ok_or_else(|| unsupported("LaTeX", "error[A14045]: 知らない形の答えです"))
}

/// style.toml of the book: on the disk, and as Golem is given it.
struct Style {
    path: PathBuf,
    disk: Option<String>,
    given: Option<String>,
}

/// The texts that Golem reads in place of the files, by their paths in the book.
pub struct Given {
    files: BTreeMap<String, String>,
    /// None outside a book, and when the file cannot be read: Golem tells why it appends nothing.
    style: Option<Style>,
}

impl Given {
    pub fn of(reach: &Reach, plan: &Preparation, source_text: &str) -> Result<Self> {
        let folder = plan.source.parent().unwrap_or(&plan.root);
        let base = plan.project.as_deref().unwrap_or(folder);
        let drafts = plan
            .sheets
            .drafts
            .iter()
            .map(|(path, text)| Ok((checked_path(reach, path, Access::Read)?, text)))
            .collect::<Result<BTreeMap<_, _>>>()?;
        let style = plan.project.as_deref().and_then(|project| {
            let path = project.join(STYLE);
            let disk = tree_move::inspect_text(&plan.root, &path).ok()?;
            let given = drafts
                .get(&path)
                .copied()
                .or(plan.sheets.style_saved.as_ref())
                .or(disk.as_ref())
                .cloned();
            Some(Style { path, disk, given })
        });
        let read_by_latex = |path: &Path| {
            path.starts_with(folder)
                && ["tex", "cls", "sty"]
                    .iter()
                    .any(|extension| has_extension(path, extension))
        };
        let files = drafts
            .iter()
            .filter(|(path, _)| read_by_latex(path))
            .map(|(path, text)| (path.as_path(), text.as_str()))
            .chain([(plan.source.as_path(), source_text)])
            .chain(
                style
                    .iter()
                    .filter_map(|style| Some((style.path.as_path(), style.given.as_deref()?))),
            )
            .filter_map(|(path, text)| {
                Some((slashed(path.strip_prefix(base).ok()?)?, text.to_owned()))
            })
            .collect();
        Ok(Self { files, style })
    }

    pub fn stdin(&self) -> String {
        serde_json::json!({ "revision": 1, "files": self.files }).to_string()
    }

    /// The revision of the preview, with all that Golem was given and what it adds.
    pub fn revision(&self, base: &str, style: &StyleAddition) -> String {
        let bytes = serde_json::to_vec(&(base, &self.files, style)).expect("the texts are UTF-8");
        crate::sha256::hex(&bytes)
    }

    /// The write that puts the settings after the text that Golem was given. The sheet keeps changes of
    /// its own, so a file that is not what the sheet last saved is left alone.
    pub fn append(&self, reach: &Reach, saved: Option<&str>, toml: &str) -> Result<DiskWrite> {
        let Style { path, disk, given } = self
            .style
            .as_ref()
            .ok_or("error[A14043]: style.toml を読めないので、定理などの設定を足せません")?;
        if saved.is_some() && saved != disk.as_deref() {
            return Err("error[A14041]: style.toml がほかのアプリで変わっています。style.toml のシートで変更を確かめてから、もう一度「原稿に変換」を選んでください".into());
        }
        reach.check(path, Access::Write)?;
        Ok(DiskWrite {
            path: path.clone(),
            before: disk.clone(),
            after: Some(format!("{}{toml}", given.as_deref().unwrap_or_default())),
        })
    }
}
