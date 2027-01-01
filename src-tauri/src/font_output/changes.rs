//! What changed since each output in `build/` was exported (docs/adr/0378).
//!
//! An export records every file of the project that Golem may read, and [`states`] compares the
//! record with the files of now. Whatever cannot be told is said to be unknown, never unchanged.
use super::publish::{font_bom_dir, output_dir, FONT_BOMS};
use super::{preview_root, unreadable, Result};
use crate::guard::is_named_pdf_target;
use crate::{platform, sha256};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::DirEntry;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

const VERSION: u32 = 1;
const RECORDS: &str = "build-records";
/// The names of files that a state gives; the others are counted.
const NAMES: usize = 5;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Profile {
    Dev,
    Prod,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Marks {
    Japanese,
    Western,
}

/// What one export put in the folder of one target, and what it was made from.
#[derive(Debug, Deserialize, Serialize)]
struct ExportRecord {
    version: u32,
    /// Seconds since 1970.
    started_at: u64,
    profile: Profile,
    marks: Option<Marks>,
    golem: Stamp,
    /// By the path from the project, with `/`.
    inputs: BTreeMap<String, Input>,
    /// The SHA-256 of each file, by its path from the folder of the target.
    outputs: BTreeMap<String, String>,
    /// The files that changed while it was exported.
    unsettled: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
enum Input {
    File { sha256: String, stamp: Stamp },
    Link { to: String },
}

/// What is the same as long as a file on APFS is not written to or replaced.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
struct Stamp {
    size: u64,
    modified: i128,
    changed: i128,
    id: u64,
}

impl From<platform::Stamp> for Stamp {
    fn from(stamp: platform::Stamp) -> Self {
        Self {
            size: stamp.len,
            modified: stamp.modified,
            changed: stamp.changed,
            id: stamp.id.index as u64,
        }
    }
}

/// An output in `build/`, and what can be said of it now.
#[derive(Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Export {
    /// The name that `golem build --target` takes, or the folder of an output that Golem's targets
    /// do not have, like `galley`.
    target: String,
    profile: Option<Profile>,
    marks: Option<Marks>,
    started_at: Option<u64>,
    state: State,
}

/// The first [`NAMES`] of some files, and how many there are.
#[derive(Debug, Eq, PartialEq, Serialize)]
pub(crate) struct Files {
    count: usize,
    names: Vec<String>,
}

#[derive(Debug, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum State {
    NoRecord,
    OutputsChanged,
    Changed(Files),
    Unsettled(Files),
    Unreadable(Files),
    GolemReplaced,
    Same,
}

impl Files {
    fn of(names: impl IntoIterator<Item = String>) -> Option<Self> {
        let mut names: Vec<_> = names.into_iter().collect();
        let count = names.len();
        names.truncate(NAMES);
        (count > 0).then_some(Self { count, names })
    }
}

/// An entry of the project as it is now.
#[derive(Clone, Debug)]
enum Found {
    File(platform::Stamp),
    Link(String),
    Unreadable,
}

/// The files of a project, by their path from it.
struct Scan {
    root: PathBuf,
    found: BTreeMap<String, Found>,
    /// The volume whose stamps tell of every change to a file; none outside APFS.
    trusted: Option<u64>,
}

/// Whether an export is compared with this path: not the outputs, nor what Git, Golem, Aleph and
/// the Finder keep for themselves.
fn compared(path: &str) -> bool {
    let parts: Vec<_> = path.split('/').collect();
    let of_golem = parts.iter().position(|part| *part == ".golem");
    !matches!(parts[0], "build" | ".aleph")
        && !parts
            .iter()
            .any(|part| matches!(*part, ".git" | ".DS_Store") || part.starts_with(".aleph-"))
        // the redlines are printed in a galley
        && of_golem.is_none_or(|at| parts.get(at + 1).is_none_or(|next| *next == "redlines"))
}

impl Scan {
    fn of(project: &Path) -> Self {
        let trusted = platform::stamps_tell_changes(project)
            .then(|| platform::file_id_at(project).ok())
            .flatten()
            .map(|id| id.volume);
        let mut scan = Self {
            root: project.to_owned(),
            found: BTreeMap::new(),
            trusted,
        };
        scan.folder("");
        scan
    }

    fn folder(&mut self, at: &str) {
        let entries = match std::fs::read_dir(self.root.join(at)) {
            Ok(entries) => entries,
            // it went since the folder above was read
            Err(error) if error.kind() == io::ErrorKind::NotFound && !at.is_empty() => return,
            Err(_) => {
                self.found.insert(at.to_owned(), Found::Unreadable);
                return;
            }
        };
        for entry in entries {
            match entry {
                Ok(entry) => self.entry(at, &entry),
                Err(_) => {
                    self.found.insert(at.to_owned(), Found::Unreadable);
                }
            }
        }
    }

    fn entry(&mut self, at: &str, entry: &DirEntry) {
        let name = entry.file_name();
        let path = match at {
            "" => name.to_string_lossy().into_owned(),
            _ => format!("{at}/{}", name.to_string_lossy()),
        };
        if !compared(&path) {
            return;
        }
        // such a name cannot be told from another one
        if name.to_str().is_none() {
            self.found.insert(path, Found::Unreadable);
            return;
        }
        let found = match entry.file_type() {
            Ok(kind) if kind.is_symlink() => std::fs::read_link(entry.path())
                .map(|to| Found::Link(to.to_string_lossy().into_owned())),
            Ok(kind) if kind.is_dir() => return self.folder(&path),
            Ok(kind) if kind.is_file() => stamp(&entry.path()).map(Found::File),
            // a socket or a pipe is no input
            Ok(_) => return,
            Err(error) => Err(error),
        };
        // one that went since the folder was read is not there
        match found {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            found => {
                self.found.insert(path, found.unwrap_or(Found::Unreadable));
            }
        }
    }

    fn trusts(&self, stamp: &platform::Stamp) -> bool {
        self.trusted == Some(stamp.id.volume)
    }

    fn digest(&self, path: &str) -> io::Result<(platform::Stamp, String)> {
        digest(&self.root.join(path), self.trusted)
    }

    /// Whether an entry of the record is under a folder that could not be read.
    fn hidden(&self, path: &str) -> bool {
        std::iter::once("")
            .chain(path.match_indices('/').map(|(at, _)| &path[..at]))
            .any(|folder| matches!(self.found.get(folder), Some(Found::Unreadable)))
    }
}

fn stamp(path: &Path) -> io::Result<platform::Stamp> {
    platform::stamp(&platform::open_nofollow(path)?)
}

/// The SHA-256 of a file that did not change while it was read, with its stamp. One whose stamp is
/// the same as at the last reading is not read again on `trusted`, the volume of an APFS.
fn digest(path: &Path, trusted: Option<u64>) -> io::Result<(platform::Stamp, String)> {
    static READ: Mutex<Option<HashMap<PathBuf, (platform::Stamp, String)>>> = Mutex::new(None);
    let before = stamp(path)?;
    if trusted == Some(before.id.volume) {
        let read = held(&READ);
        if let Some((_, known)) = read
            .as_ref()
            .and_then(|read| read.get(path))
            .filter(|(at, _)| *at == before)
        {
            return Ok((before, known.clone()));
        }
    }
    let file = platform::open_nofollow(path)?;
    let opened = platform::stamp(&file)?;
    let digest = sha256::reader_hex(&file)?;
    if opened != before || platform::stamp(&file)? != before {
        return Err(io::Error::from(io::ErrorKind::Interrupted));
    }
    if trusted == Some(before.id.volume) {
        held(&READ)
            .get_or_insert_default()
            .insert(path.to_owned(), (before, digest.clone()));
    }
    Ok((before, digest))
}

fn held<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The exports whose record is not written yet, by the folder of the records of their project, and
/// the number of the last export of each record.
#[derive(Default)]
struct Writing {
    pending: BTreeMap<PathBuf, usize>,
    last: BTreeMap<PathBuf, u64>,
}

static WRITING: Mutex<Writing> = Mutex::new(Writing {
    pending: BTreeMap::new(),
    last: BTreeMap::new(),
});
static WRITTEN: Condvar = Condvar::new();

/// Removes the record of an output that is to be replaced. The number tells whether another export
/// of the same output came after this one.
fn forget(record: &Path) -> u64 {
    let mut writing = held(&WRITING);
    let last = writing.last.entry(record.to_owned()).or_default();
    *last += 1;
    // one that stays names other outputs, or tells of the same ones
    let _ = std::fs::remove_file(record);
    *last
}

/// `folder` is the one of the output, from `build/`.
fn record_path(records: &Path, folder: &Path) -> PathBuf {
    let mut name = folder.as_os_str().to_owned();
    name.push(".json");
    records.join(name)
}

/// The project before an export.
pub(super) struct Before {
    started_at: u64,
    golem: Option<Stamp>,
    scan: Scan,
    /// What the files had in them, where the stamps do not tell.
    digests: BTreeMap<String, String>,
}

impl Before {
    pub(super) fn of(project: &Path, golem: &Path) -> Self {
        let started_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_secs());
        let scan = Scan::of(project);
        let digests = scan
            .found
            .iter()
            .filter(|(_, found)| matches!(found, Found::File(stamp) if !scan.trusts(stamp)))
            .filter_map(|(path, _)| Some((path.clone(), scan.digest(path).ok()?.1)))
            .collect();
        Self {
            started_at,
            golem: stamp(golem).ok().map(Stamp::from),
            scan,
            digests,
        }
    }

    /// What is written of this export once its outputs are in place. `stage` has the outputs as
    /// Golem wrote them in the folders `dirs`, from `build/`. None when nothing was replaced, or
    /// when there is no place to write to; the outputs have no record then.
    pub(super) fn placed(
        self,
        cache: &Path,
        args: &[String],
        stage: tempfile::TempDir,
        dirs: BTreeSet<PathBuf>,
    ) -> Option<Recording> {
        if !stage.path().join("build").is_dir() {
            return None;
        }
        let records = records(cache, &self.scan.root)?;
        let dirs = dirs
            .into_iter()
            // what is in it is recorded with its output
            .filter(|dir| !dir.starts_with(FONT_BOMS))
            .map(|dir| {
                let number = forget(&record_path(&records, &dir));
                (dir, number)
            })
            .collect();
        *held(&WRITING).pending.entry(records.clone()).or_default() += 1;
        Some(Recording {
            before: self,
            profile: match after(args, "--profile") {
                Some("prod") => Profile::Prod,
                _ => Profile::Dev,
            },
            marks: match after(args, "--marks") {
                Some("japanese") => Some(Marks::Japanese),
                Some("western") => Some(Marks::Western),
                _ => None,
            },
            stage,
            dirs,
            records,
        })
    }
}

/// The last value of `flag` in the arguments that Golem was given.
fn after<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    args.windows(2)
        .rev()
        .find(|pair| pair[0] == flag)
        .map(|pair| pair[1].as_str())
}

fn records(cache: &Path, project: &Path) -> Option<PathBuf> {
    std::fs::create_dir_all(cache).ok()?;
    preview_root(cache, RECORDS, project).ok()
}

/// Forgets what was exported to `target`, before Golem writes it by itself.
pub(super) fn forget_target(cache: &Path, project: &Path, target: &str) {
    if let Some(records) = records(cache, project) {
        forget(&record_path(&records, &output_dir(target)));
    }
}

/// An export whose outputs are in place, to be recorded apart from it: reading every file takes
/// long.
pub(crate) struct Recording {
    before: Before,
    profile: Profile,
    marks: Option<Marks>,
    stage: tempfile::TempDir,
    /// The folders of the outputs, with the number that [`forget`] gave.
    dirs: Vec<(PathBuf, u64)>,
    records: PathBuf,
}

impl Drop for Recording {
    fn drop(&mut self) {
        let mut writing = held(&WRITING);
        if let Some(pending) = writing.pending.get_mut(&self.records) {
            *pending -= 1;
            if *pending == 0 {
                writing.pending.remove(&self.records);
            }
        }
        WRITTEN.notify_all();
    }
}

impl Recording {
    /// Writes the records. An output whose record cannot be written has none.
    pub(crate) fn write(self) {
        let Some(golem) = self.before.golem else {
            return;
        };
        let (inputs, unsettled) = self.inputs();
        let mut record = ExportRecord {
            version: VERSION,
            started_at: self.before.started_at,
            profile: self.profile,
            marks: self.marks,
            golem,
            inputs,
            outputs: BTreeMap::new(),
            unsettled,
        };
        for (dir, number) in &self.dirs {
            let Ok(outputs) = outputs(&self.stage.path().join("build"), dir, None) else {
                continue;
            };
            record.outputs = outputs;
            let path = record_path(&self.records, dir);
            let writing = held(&WRITING);
            // a later export of the same output writes its own
            if writing.last.get(&path) == Some(number) {
                let _ = write_record(&path, &record);
            }
        }
    }

    /// The files after the export, and the ones that are not as they were before it.
    fn inputs(&self) -> (BTreeMap<String, Input>, Vec<String>) {
        let before = &self.before;
        let scan = Scan::of(&before.scan.root);
        let mut inputs = BTreeMap::new();
        let mut unsettled: BTreeSet<_> = before
            .scan
            .found
            .keys()
            .filter(|path| !scan.found.contains_key(*path))
            .cloned()
            .collect();
        for (path, found) in &scan.found {
            let was = before.scan.found.get(path);
            let (input, same) = match found {
                Found::File(_) => match scan.digest(path) {
                    Ok((stamp, sha256)) => {
                        let same = matches!(was, Some(Found::File(was)) if *was == stamp)
                            && (before.scan.trusts(&stamp)
                                || before.digests.get(path) == Some(&sha256));
                        let stamp = stamp.into();
                        (Some(Input::File { sha256, stamp }), same)
                    }
                    Err(_) => (None, false),
                },
                Found::Link(to) => (
                    Some(Input::Link { to: to.clone() }),
                    matches!(was, Some(Found::Link(was)) if was == to),
                ),
                Found::Unreadable => (None, false),
            };
            if let Some(input) = input {
                inputs.insert(path.clone(), input);
            }
            if !same {
                unsettled.insert(path.clone());
            }
        }
        (inputs, unsettled.into_iter().collect())
    }
}

fn write_record(path: &Path, record: &ExportRecord) -> io::Result<()> {
    let folder = path.parent().expect("a record is in a folder");
    std::fs::create_dir_all(folder)?;
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    serde_json::to_writer(&mut file, record)?;
    file.flush()?;
    file.persist(path)?;
    Ok(())
}

fn read_record(path: &Path) -> Option<ExportRecord> {
    let record: ExportRecord = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    (record.version == VERSION).then_some(record)
}

/// The SHA-256 of every file of an output and of the list of its fonts, by its path from `dir`, the
/// folder of the output in `build`; or a file that cannot be read.
fn outputs(
    build: &Path,
    dir: &Path,
    trusted: Option<u64>,
) -> std::result::Result<BTreeMap<String, String>, PathBuf> {
    fn add(
        dir: &Path,
        at: &str,
        trusted: Option<u64>,
        files: &mut BTreeMap<String, String>,
    ) -> std::result::Result<(), PathBuf> {
        let folder = dir.join(at);
        let failed = |_| folder.clone();
        for entry in std::fs::read_dir(&folder).map_err(failed)? {
            let entry = entry.map_err(failed)?;
            let name = entry.file_name();
            if name == ".DS_Store" {
                continue;
            }
            let path = match at {
                "" => name.to_string_lossy().into_owned(),
                _ => format!("{at}/{}", name.to_string_lossy()),
            };
            if entry.file_type().map_err(failed)?.is_dir() {
                add(dir, &path, trusted, files)?;
            } else {
                // Golem writes no link, and one cannot be read here
                let (_, sha256) = digest(&entry.path(), trusted).map_err(|_| entry.path())?;
                files.insert(path, sha256);
            }
        }
        Ok(())
    }
    let mut files = BTreeMap::new();
    add(&build.join(dir), "", trusted, &mut files)?;
    let list = build.join(font_bom_dir("html"));
    // HTML with no fonts in it has no list
    let absent = |found: io::Result<_>| {
        found.is_err_and(|error: io::Error| error.kind() == io::ErrorKind::NotFound)
    };
    if dir == output_dir("html") && !absent(list.symlink_metadata()) {
        let mut listed = BTreeMap::new();
        add(&list, "", trusted, &mut listed)?;
        let from_dir = |(path, sha256)| (format!("../{FONT_BOMS}/html/{path}"), sha256);
        files.extend(listed.into_iter().map(from_dir));
    }
    Ok(files)
}

/// The folders of the outputs in `build/`, from it, with their targets.
fn exported(build: &Path) -> Result<Vec<(PathBuf, String)>> {
    let folders = |at: &Path| -> Result<Vec<String>> {
        let entries = match std::fs::read_dir(at) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            entries => entries.map_err(|error| unreadable(at, error))?,
        };
        let mut names = entries
            .map(|entry| {
                let entry = entry.map_err(|error| unreadable(at, error))?;
                Ok(entry
                    .path()
                    .is_dir()
                    .then(|| entry.file_name().to_string_lossy().into_owned()))
            })
            .filter_map(Result::transpose)
            .collect::<Result<Vec<_>>>()?;
        names.sort();
        Ok(names)
    };
    let mut all = Vec::new();
    for folder in folders(build)? {
        if folder == "pdf-outputs" {
            for name in folders(&build.join(&folder))? {
                let target =
                    Some(format!("pdf:{name}")).filter(|target| is_named_pdf_target(target));
                let dir = Path::new(&folder).join(&name);
                all.push((dir, target.unwrap_or_else(|| format!("{folder}/{name}"))));
            }
        } else if folder != FONT_BOMS {
            all.push((PathBuf::from(&folder), folder));
        }
    }
    Ok(all)
}

/// What can be said of every output in the `build/` of a project, once the exports that ended are
/// recorded. `unsaved` has the files, from the project, with edits that are not on the disk.
pub(crate) fn states(
    project: &Path,
    cache: &Path,
    golem: Option<&Path>,
    unsaved: &[String],
) -> Result<Vec<Export>> {
    let build = project.join("build");
    let records = records(cache, project);
    if let Some(records) = &records {
        let writing = held(&WRITING);
        drop(
            WRITTEN
                .wait_while(writing, |writing| writing.pending.contains_key(records))
                .unwrap_or_else(PoisonError::into_inner),
        );
    }
    let exported = exported(&build)?;
    if exported.is_empty() {
        return Ok(Vec::new());
    }
    let scan = Scan::of(project);
    let golem = golem.and_then(|golem| stamp(golem).ok()).map(Stamp::from);
    Ok(exported
        .into_iter()
        .map(|(dir, target)| {
            let record = records
                .as_ref()
                .and_then(|records| read_record(&record_path(records, &dir)));
            let state = record.as_ref().map_or(State::NoRecord, |record| {
                state(record, (&build, &dir), &scan, golem, unsaved)
            });
            Export {
                target,
                profile: record.as_ref().map(|record| record.profile),
                marks: record.as_ref().and_then(|record| record.marks),
                started_at: record.as_ref().map(|record| record.started_at),
                state,
            }
        })
        .collect())
}

fn state(
    record: &ExportRecord,
    (build, dir): (&Path, &Path),
    scan: &Scan,
    golem: Option<Stamp>,
    unsaved: &[String],
) -> State {
    match outputs(build, dir, scan.trusted) {
        Err(path) => {
            let name = path.strip_prefix(&scan.root).unwrap_or(&path);
            return State::Unreadable(Files {
                count: 1,
                names: vec![name.to_string_lossy().replace('\\', "/")],
            });
        }
        Ok(outputs) if outputs != record.outputs => return State::OutputsChanged,
        Ok(_) => {}
    }
    let (changed, unread) = compare(record, scan, unsaved);
    if let Some(files) = Files::of(changed) {
        State::Changed(files)
    } else if let Some(files) = Files::of(record.unsettled.iter().cloned()) {
        State::Unsettled(files)
    } else if let Some(files) = Files::of(unread) {
        State::Unreadable(files)
    } else if golem != Some(record.golem) {
        State::GolemReplaced
    } else {
        State::Same
    }
}

/// The files that are not as in the record, and the ones that cannot be read.
fn compare(
    record: &ExportRecord,
    scan: &Scan,
    unsaved: &[String],
) -> (BTreeSet<String>, BTreeSet<String>) {
    let mut changed: BTreeSet<_> = unsaved
        .iter()
        .filter(|path| compared(path))
        .cloned()
        .collect();
    let mut unread = BTreeSet::new();
    for (path, found) in &scan.found {
        let same = match (record.inputs.get(path), found) {
            (_, Found::Unreadable) => {
                unread.insert(if path.is_empty() {
                    ".".into()
                } else {
                    path.clone()
                });
                continue;
            }
            (Some(Input::Link { to }), Found::Link(now)) => to == now,
            (Some(Input::File { sha256, stamp }), Found::File(now)) => {
                if scan.trusts(now) && *stamp == Stamp::from(*now) {
                    true
                } else if let Ok((_, now)) = scan.digest(path) {
                    *sha256 == now
                } else {
                    unread.insert(path.clone());
                    continue;
                }
            }
            // what it had in it during the export was never known
            (None, _) => record.unsettled.contains(path),
            _ => false,
        };
        if !same {
            changed.insert(path.clone());
        }
    }
    changed.extend(
        record
            .inputs
            .keys()
            .filter(|path| !scan.found.contains_key(*path) && !scan.hidden(path))
            .cloned(),
    );
    (changed, unread)
}
