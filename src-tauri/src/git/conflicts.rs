//! The conflicted files the writer has not settled, which stop a commit (docs/adr/0366).
use super::{Error, ErrorKind, Result, OUTSIDE_WORKTREE};
use crate::{guard, platform};
use git2::build::CheckoutBuilder;
use git2::{AttrCheckFlags, AttrValue, IndexConflict, IndexEntry, Repository};
use serde::Serialize;
use std::path::Path;

/// A conflicted file the writer has not settled, by its path from the root of the repository.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Unsettled {
    /// The text still has the marks of the conflict.
    Marks {
        path: String,
        places: Vec<LineRange>,
    },
    /// No mark is in the file: the writer decides on it as it is.
    Choice { path: String, reason: ChoiceReason },
}

impl Unsettled {
    pub(super) fn path(&self) -> &str {
        match self {
            Self::Marks { path, .. } | Self::Choice { path, .. } => path,
        }
    }
}

/// 1-based, both ends included.
#[derive(Debug, Serialize)]
pub struct LineRange {
    start: usize,
    end: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ChoiceReason {
    Binary,
    OneSide,
    NotMerged,
}

/// How many characters a mark of Git has, unless the attribute `conflict-marker-size` says otherwise.
const MARK_SIZE: usize = 7;

/// The unsettled files under `folder`, in the order of their paths. `decided` holds the
/// files without a mark that the writer keeps as they are; a mark counts all the same.
pub(super) fn unsettled(
    repo: &Repository,
    folder: &Path,
    decided: &[String],
) -> Result<Vec<Unsettled>> {
    let root = repo
        .workdir()
        .ok_or_else(|| Error::internal("error[A02006]: Git のリポジトリに作業ツリーがありません"))?
        .canonicalize()?;
    let prefix = folder
        .strip_prefix(&root)
        .map_err(|_| Error::invalid(OUTSIDE_WORKTREE))?;
    let mut found = Vec::new();
    for conflict in repo.index()?.conflicts()? {
        let conflict = conflict?;
        let Some(name) = versions(&conflict).next().map(|entry| entry.path.clone()) else {
            continue;
        };
        let path = platform::path_from_bytes(&name)?;
        if !path.starts_with(prefix) {
            continue;
        }
        let shown = String::from_utf8_lossy(&name).into_owned();
        let text = working_text(&root, &path)?;
        let places = marks_left(repo, &path, &conflict, text.as_deref().unwrap_or_default())?;
        if !places.is_empty() {
            found.push(Unsettled::Marks {
                path: shown,
                places,
            });
        } else if let Some(reason) =
            choice(repo, &path, &conflict)?.filter(|_| !decided.contains(&shown))
        {
            found.push(Unsettled::Choice {
                path: shown,
                reason,
            });
        }
    }
    // the index of a file system that ignores case has an order of its own
    found.sort_by(|a, b| a.path().cmp(b.path()));
    Ok(found)
}

/// Refuses a commit by hand while a file under `folder` is not settled.
pub(super) fn check(repo: &Repository, folder: &Path, decided: &[String]) -> Result<()> {
    let unsettled = unsettled(repo, folder, decided)?;
    if unsettled.is_empty() {
        return Ok(());
    }
    Err(Error {
        unsettled: unsettled.into(),
        ..Error::new(ErrorKind::Conflict, super::CONFLICTS_LEFT)
    })
}

fn versions(conflict: &IndexConflict) -> impl Iterator<Item = &IndexEntry> {
    [&conflict.ancestor, &conflict.our, &conflict.their]
        .into_iter()
        .flatten()
}

/// The bytes of a regular file of the working tree; none when it is gone, is not a
/// regular file, or is reached through a link out of the working tree.
fn working_text(root: &Path, path: &Path) -> Result<Option<Vec<u8>>> {
    let file = root.join(path);
    let inside = file
        .parent()
        .and_then(guard::resolve)
        .is_some_and(|parent| parent.starts_with(root));
    match std::fs::symlink_metadata(&file) {
        Ok(metadata) if inside && metadata.is_file() => Ok(Some(std::fs::read(file)?)),
        Ok(_) => Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

/// Why Git cannot merge the file as text; none when it can, or when both sides removed it.
fn choice(
    repo: &Repository,
    path: &Path,
    conflict: &IndexConflict,
) -> Result<Option<ChoiceReason>> {
    match (&conflict.our, &conflict.their) {
        (None, None) => return Ok(None),
        (Some(_), Some(_)) => {}
        _ => return Ok(Some(ChoiceReason::OneSide)),
    }
    let regular = |entry: &IndexEntry| {
        [git2::FileMode::Blob, git2::FileMode::BlobExecutable]
            .into_iter()
            .any(|mode| entry.mode == u32::from(mode))
    };
    if versions(conflict).any(|entry| !regular(entry)) {
        return Ok(Some(ChoiceReason::NotMerged));
    }
    for entry in versions(conflict) {
        if repo.find_blob(entry.id)?.is_binary() {
            return Ok(Some(ChoiceReason::Binary));
        }
    }
    Ok(kept_whole(repo, path)?.then_some(ChoiceReason::NotMerged))
}

/// Whether the attributes say that Git does not merge the file as text.
fn kept_whole(repo: &Repository, path: &Path) -> Result<bool> {
    let merge = repo.get_attr_bytes(path, "merge", AttrCheckFlags::default())?;
    Ok(matches!(
        AttrValue::from_bytes(merge),
        AttrValue::False | AttrValue::String("binary") | AttrValue::Bytes(b"binary")
    ))
}

/// Puts our side back in the files that the attributes keep from being merged as text, as
/// Git does. libgit2 leaves them in conflict, but writes marks in them (docs/adr/0368).
pub(super) fn keep_ours_whole(repo: &Repository) -> Result<()> {
    let mut ours = CheckoutBuilder::new();
    ours.force()
        .use_ours(true)
        .update_index(false)
        .disable_pathspec_match(true);
    let mut any = false;
    for conflict in repo.index()?.conflicts()? {
        let IndexConflict {
            our: Some(our),
            their: Some(_),
            ..
        } = conflict?
        else {
            continue;
        };
        let path = platform::path_from_bytes(&our.path)?;
        if kept_whole(repo, &path)? {
            ours.path(&path);
            any = true;
        }
    }
    if any {
        repo.checkout_index(None, Some(&mut ours))?;
    }
    Ok(())
}

/// The marks in the text that neither side had before the merge.
fn marks_left(
    repo: &Repository,
    path: &Path,
    conflict: &IndexConflict,
    text: &[u8],
) -> Result<Vec<LineRange>> {
    let sides = [&conflict.our, &conflict.their]
        .into_iter()
        .flatten()
        .filter(|entry| entry.mode != u32::from(git2::FileMode::Commit))
        .map(|entry| repo.find_blob(entry.id))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let sides: Vec<_> = sides.iter().map(|blob| lines(blob.content())).collect();
    let before = |range: &[&[u8]]| {
        sides
            .iter()
            .any(|side| side.windows(range.len()).any(|part| part == range))
    };
    let size = repo.get_attr_bytes(path, "conflict-marker-size", AttrCheckFlags::default())?;
    let size = size
        .and_then(|size| std::str::from_utf8(size).ok()?.parse().ok())
        .filter(|size| ![0, MARK_SIZE].contains(size));
    let text = lines(text);
    let mut places: Vec<_> = std::iter::once(MARK_SIZE)
        .chain(size)
        .flat_map(|size| new_marks(&text, size, before))
        .collect();
    places.sort_unstable();
    Ok(places
        .into_iter()
        .map(|(start, end)| LineRange {
            start: start + 1,
            end: end + 1,
        })
        .collect())
}

/// The lines without their LF or CRLF.
fn lines(text: &[u8]) -> Vec<&[u8]> {
    text.split_inclusive(|byte| *byte == b'\n')
        .map(|line| {
            let line = line.strip_suffix(b"\n").unwrap_or(line);
            line.strip_suffix(b"\r").unwrap_or(line)
        })
        .collect()
}

/// The marks, 0-based, except those that were `before` the merge. An example that was
/// there is taken for plain text, so that a mark around it is still found.
fn new_marks(
    lines: &[&[u8]],
    size: usize,
    before: impl Fn(&[&[u8]]) -> bool,
) -> Vec<(usize, usize)> {
    let mut signs: Vec<_> = lines.iter().map(|line| sign(line, size)).collect();
    loop {
        let (examples, marks): (Vec<_>, Vec<_>) = regions(&signs)
            .into_iter()
            .partition(|(start, end)| before(&lines[*start..=*end]));
        if examples.is_empty() {
            return marks;
        }
        for (start, end) in examples {
            signs[start..=end].fill(Sign::Other);
        }
    }
}

#[derive(Clone, Copy)]
enum Sign {
    Open,
    Middle,
    Close,
    Other,
}

/// What a line is by the rule of golem's root ADR 0853.
fn sign(line: &[u8], size: usize) -> Sign {
    let after = |byte: u8| {
        line.split_at_checked(size)
            .filter(|(mark, _)| mark.iter().all(|b| *b == byte))
            .map(|(_, rest)| rest)
    };
    let named = |byte| after(byte).is_some_and(|rest| rest.first().is_none_or(|b| *b == b' '));
    if named(b'<') {
        Sign::Open
    } else if named(b'>') {
        Sign::Close
    } else if after(b'=').is_some_and(<[u8]>::is_empty) {
        Sign::Middle
    } else {
        Sign::Other
    }
}

/// The ranges from the last opening line to the closing line with a middle line between them.
fn regions(signs: &[Sign]) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    // the opening line, and whether a middle line followed it
    let mut open: Option<(usize, bool)> = None;
    for (at, sign) in signs.iter().enumerate() {
        open = match (sign, open) {
            (Sign::Open, _) => Some((at, false)),
            (Sign::Middle, Some((start, _))) => Some((start, true)),
            (Sign::Close, Some((start, true))) => {
                found.push((start, at));
                None
            }
            (Sign::Close, _) => None,
            (_, open) => open,
        };
    }
    found
}
