//! Aleph's typed, embedded Git operations (ADR 0105).
mod conflicts;
mod identity;
mod remote;
pub use identity::Identity;

use crate::guard::{self, Access};
use crate::{messages, platform};
use git2::{DiffOptions, ErrorCode, Repository, RepositoryState, Status, StatusOptions};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

type Result<T> = std::result::Result<T, Error>;

const CONFLICTS_LEFT: &str = "error[A02022]: Git の競合が残っているため、コミットできません。競合を解消してから、Git のパネルの「コミット」でコミットしてください";

const OUTSIDE_WORKTREE: &str = "error[A02012]: ワークスペースが Git の作業ツリーの外にあるため、Git を使えません。設定の「ワークスペース」で、作業ツリーの中のフォルダをワークスペースとして足してください";

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    Invalid,
    Read,
    IdentityRequired,
    AuthRequired,
    Authentication,
    Certificate,
    UnsupportedFilter,
    Conflict,
    Dirty,
    TargetChanged,
    StagedOutside,
    ExcludeUnresolved,
}

#[derive(Debug, Serialize)]
pub struct Error {
    kind: ErrorKind,
    message: String,
    #[serde(rename = "authTarget", skip_serializing_if = "Option::is_none")]
    auth_target: Option<Box<str>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    repository: Option<Box<str>>,
    #[serde(
        rename = "identityTarget",
        skip_serializing_if = "Option::is_none",
        serialize_with = "crate::web_path::opt"
    )]
    identity_target: Option<Box<Path>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    missing: Vec<identity::Field>,
    /// The conflicted files that stopped a commit (docs/adr/0366).
    #[serde(skip_serializing_if = "<[_]>::is_empty")]
    unsettled: Box<[conflicts::Unsettled]>,
}

impl Error {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            auth_target: None,
            repository: None,
            identity_target: None,
            missing: Vec::new(),
            unsettled: Box::default(),
        }
    }

    fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Invalid, message)
    }

    /// Aleph's own inconsistency, with the URL to report it (docs/adr/0189 I3).
    fn internal(what: &str) -> Self {
        Self::invalid(messages::internal(what))
    }

    /// The Git work stopped before it returned, as when its task panicked.
    pub fn stopped(cause: impl std::fmt::Display) -> Self {
        Self::new(
            ErrorKind::Read,
            messages::internal_with_cause("error[A02003]: Git の処理が途中で止まりました", cause),
        )
    }
}

// libgit2's and the OS's texts follow Aleph's, never alone (docs/adr/0189 I2).
impl From<git2::Error> for Error {
    fn from(error: git2::Error) -> Self {
        Self::new(
            ErrorKind::Read,
            messages::with_cause(
                "error[A02001]: Git の操作に失敗しました。Git のパネルの「読みなおす」を押してから、もう一度操作してください",
                error.message(),
            ),
        )
    }
}

impl From<std::io::Error> for Error {
    fn from(error: std::io::Error) -> Self {
        Self::new(
            ErrorKind::Read,
            messages::with_cause(
                "error[A02002]: Git のファイルを読み書きできませんでした。ファイルの権限と空き容量を確かめてから、もう一度操作してください",
                error,
            ),
        )
    }
}

/// What a commit stages: the workspace, the repository when Aleph may write its
/// root, or for the daily commit the workspace without the folders whose
/// automatic commits the writer turned off (docs/adr/0328).
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Scope {
    Workspace,
    Repository,
    Automatic { exclude: Vec<PathBuf> },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Operation {
    Repository,
    Status {
        exclude: Option<Vec<PathBuf>>,
    },
    Head {
        path: String,
    },
    History,
    Diff {
        path: String,
        from: Option<String>,
    },
    RedlineHistory {
        path: String,
    },
    Initialize,
    Identity,
    SaveIdentity {
        target: PathBuf,
        name: String,
        email: String,
    },
    Conflicts,
    Commit {
        message: String,
        scope: Scope,
        /// The conflicted files without a mark that the writer keeps as they are, by their
        /// paths from the root of the repository (docs/adr/0366).
        #[serde(default)]
        decided: Vec<String>,
    },
    Push {
        credentials: Option<remote::Credentials>,
    },
    Pull {
        credentials: Option<remote::Credentials>,
    },
}

impl Operation {
    fn writes(&self) -> bool {
        matches!(
            self,
            Self::Initialize
                | Self::SaveIdentity { .. }
                | Self::Commit { .. }
                | Self::Push { .. }
                | Self::Pull { .. }
        )
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Response {
    Repository(Option<RepositoryInfo>),
    Status(Vec<StatusEntry>),
    Head(HeadText),
    History(Vec<HistoryEntry>),
    Diff(DiffResult),
    RedlineHistory(RedlineHistoryResult),
    Identity(Option<Box<identity::Identity>>),
    Conflicts(Vec<conflicts::Unsettled>),
    Commit(CommitOutcome),
    Done,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedlineHistoryResult {
    status: &'static str,
    branch: Option<String>,
    commit_id: Option<String>,
    author: Option<String>,
    author_date: Option<String>,
    commit_date: Option<String>,
    diff: Option<DiffResult>,
    blame: Option<String>,
}

impl RedlineHistoryResult {
    fn no_history() -> Self {
        Self {
            status: "no_history",
            branch: None,
            commit_id: None,
            author: None,
            author_date: None,
            commit_date: None,
            diff: None,
            blame: None,
        }
    }

    fn uncommitted(branch: Option<String>) -> Self {
        Self {
            status: "uncommitted",
            branch,
            commit_id: None,
            author: None,
            author_date: None,
            commit_date: None,
            diff: None,
            blame: None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryInfo {
    #[serde(serialize_with = "crate::web_path::one")]
    root: PathBuf,
    #[serde(serialize_with = "crate::web_path::one")]
    git_dir: PathBuf,
    linked: bool,
    branch: Option<String>,
    has_head: bool,
    conflicted: bool,
}

// A common lock also covers linked worktrees and initializations before a .git
// directory exists. Readers never take it or write the index.
static WRITES: Mutex<()> = Mutex::new(());

pub fn global_identity() -> Result<identity::Identity> {
    identity::global()
}

pub fn save_global_identity(
    target: PathBuf,
    name: String,
    email: String,
) -> Result<identity::Identity> {
    let _guard = WRITES
        .lock()
        .map_err(|_| Error::internal("error[A02004]: Git の設定をロックできません"))?;
    identity::save_global(&target, &name, &email)
}

/// The native confirmation's text before the global identity changes (docs/adr/0204).
pub fn global_identity_question(target: &Path, name: &str, email: &str) -> String {
    let shown = |value: &str| match value.trim() {
        // ADR 0189: not an error text
        "" => "(空)".to_string(),
        value => value.to_string(),
    };
    format!(
        // ADR 0189: not an error text
        "すべてのリポジトリの既定の名前とメールアドレスを {} <{}> にしますか。保存先：{}",
        shown(name),
        shown(email),
        target.display()
    )
}

/// Saves the global identity only when the writer agreed; none when the writer
/// stopped, and the file stays as it was (docs/adr/0204).
pub fn save_global_identity_answered(
    agreed: bool,
    target: PathBuf,
    name: String,
    email: String,
) -> Result<Option<identity::Identity>> {
    agreed
        .then(|| save_global_identity(target, name, email))
        .transpose()
}

#[cfg(test)]
fn operate(reach: &guard::Reach, cwd: &Path, operation: Operation) -> Result<Response> {
    operate_with_reach(|| Ok(reach.clone()), cwd, operation)
}

pub fn operate_with_reach(
    reach: impl FnOnce() -> Result<guard::Reach>,
    cwd: &Path,
    operation: Operation,
) -> Result<Response> {
    let access = if operation.writes() {
        Access::Write
    } else {
        Access::Read
    };
    let _guard = if operation.writes() {
        Some(
            WRITES
                .lock()
                .map_err(|_| Error::internal("error[A02005]: Git をロックできません"))?,
        )
    } else {
        None
    };
    let reach = reach()?;
    reach.check(cwd, access).map_err(Error::invalid)?;
    let workspace = cwd.canonicalize()?;
    if !workspace.is_dir() {
        return Err(Error::invalid("error[A02010]: ワークスペースがフォルダではないため、Git を使えません。設定の「ワークスペース」で、フォルダをワークスペースとして足してください"));
    }
    let Some(repo) = discover(&workspace)? else {
        return match operation {
            Operation::Repository => Ok(Response::Repository(None)),
            Operation::Head { .. } => Ok(Response::Head(HeadText::NotRepository)),
            Operation::RedlineHistory { .. } => {
                Ok(Response::RedlineHistory(RedlineHistoryResult::no_history()))
            }
            Operation::Identity => Ok(Response::Identity(None)),
            Operation::Initialize => Ok(Response::Repository(Some(repository_info(&initialize(
                &workspace,
            )?)?))),
            _ => Err(Error::invalid("error[A02011]: ワークスペースに Git のリポジトリが無いため、操作できません。Git のパネルの「初期化する」でリポジトリを作ってください")),
        };
    };
    let root = repo
        .workdir()
        .ok_or_else(|| Error::internal("error[A02006]: Git のリポジトリに作業ツリーがありません"))?
        .canonicalize()?;
    if !workspace.starts_with(&root) {
        return Err(Error::invalid(OUTSIDE_WORKTREE));
    }
    validate_metadata(&repo, &root)?;
    let path = |path: &str| -> Result<PathBuf> {
        let path = literal_path(&workspace, path)?;
        Ok(path
            .strip_prefix(&root)
            .map_err(|_| Error::invalid("error[A02013]: ファイルが Git の作業ツリーの外にあるため、Git で比べられません。作業ツリーの中のファイルを選んでください"))?
            .to_path_buf())
    };
    let can_write_root = || reach.check(&root, Access::Write).is_ok();
    match operation {
        Operation::Repository | Operation::Initialize => {
            Ok(Response::Repository(Some(repository_info(&repo)?)))
        }
        Operation::Status { exclude } => {
            let range = exclude
                .map(|exclude| Range::new(&root, &workspace, cwd, &exclude))
                .transpose()?;
            Ok(Response::Status(statuses(
                &repo,
                &workspace,
                range.as_ref(),
            )?))
        }
        Operation::Head { path: file } => Ok(Response::Head(head_text(&repo, &path(&file)?)?)),
        Operation::History => Ok(Response::History(history(&repo)?)),
        Operation::Diff { path: file, from } => Ok(Response::Diff(diff(
            &repo,
            Some(&path(&file)?),
            from.as_deref().map(path).transpose()?.as_deref(),
        )?)),
        Operation::RedlineHistory { path: file } => Ok(Response::RedlineHistory(redline_history(
            &repo,
            &path(&file)?,
        )?)),
        Operation::Identity => Ok(Response::Identity(Some(Box::new(identity::local(&repo)?)))),
        Operation::SaveIdentity {
            target,
            name,
            email,
        } => Ok(Response::Identity(Some(Box::new(identity::save_local(
            &repo, &target, &name, &email,
        )?)))),
        Operation::Commit {
            message,
            scope: Scope::Automatic { exclude },
            ..
        } => Ok(Response::Commit(commit(
            &repo,
            &workspace,
            &repo.config()?,
            &message,
            Some(&Range::new(&root, &workspace, cwd, &exclude)?),
        )?)),
        // the files that a commit of the Git panel would take in
        Operation::Conflicts => {
            let folder = if can_write_root() { &root } else { &workspace };
            Ok(Response::Conflicts(conflicts::unsettled(
                &repo,
                folder,
                &[],
            )?))
        }
        Operation::Commit {
            message,
            scope,
            decided,
        } => {
            if !can_write_root() {
                check_scoped_commit(&repo, &root, &workspace)?;
            }
            let stage = if matches!(scope, Scope::Repository) && can_write_root() {
                &root
            } else {
                &workspace
            };
            conflicts::check(&repo, stage, &decided)?;
            Ok(Response::Commit(commit(
                &repo,
                stage,
                &repo.config()?,
                &message,
                None,
            )?))
        }
        Operation::Push { credentials } => {
            remote::push(&repo, credentials.as_ref())?;
            Ok(Response::Done)
        }
        Operation::Pull { credentials } => {
            reach.check(&root, access).map_err(Error::invalid)?;
            remote::pull(&repo, credentials.as_ref())?;
            Ok(Response::Done)
        }
    }
}

fn absent(error: &git2::Error) -> bool {
    error.code() == ErrorCode::UnbornBranch
}

fn discover(path: &Path) -> Result<Option<Repository>> {
    match Repository::discover(path) {
        Ok(repo) if repo.is_bare() => Ok(None),
        Ok(repo) => Ok(Some(repo)),
        Err(error) if error.code() == ErrorCode::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

/// Whether a file has a conflict that the writer has not settled (docs/adr/0368); a file outside Git has none.
/// `path` is a resolved one.
pub fn is_unsettled(path: &Path) -> Result<bool> {
    let Some(folder) = path.parent() else {
        return Ok(false);
    };
    let Some(repo) = discover(folder)? else {
        return Ok(false);
    };
    let Some(root) = repo.workdir().map(Path::canonicalize).transpose()? else {
        return Ok(false);
    };
    if !repo.index()?.has_conflicts() {
        return Ok(false);
    }
    Ok(conflicts::unsettled(&repo, folder, &[])?
        .iter()
        .any(|file| root.join(file.path()) == path))
}

fn initialize(path: &Path) -> Result<Repository> {
    let mut opts = git2::RepositoryInitOptions::new();
    opts.no_reinit(true).external_template(false);
    Ok(Repository::init_opts(path, &opts)?)
}

fn validate_metadata(repo: &Repository, root: &Path) -> Result<()> {
    let git_dir = repo.path().canonicalize()?;
    let common = repo.commondir().canonicalize()?;
    if git_dir == root.join(".git") && common == git_dir {
        return Ok(());
    }
    // A linked worktree's .git file is allowed to point to its matching
    // registered administrative directory, which points back to this worktree.
    if repo.is_worktree() && git_dir.parent() == Some(common.join("worktrees").as_path()) {
        let backlink = std::fs::read_to_string(git_dir.join("gitdir"))?;
        if Path::new(backlink.trim()).canonicalize()? == root.join(".git") {
            return Ok(());
        }
    }
    Err(Error::invalid("error[A02015]: Git の管理ディレクトリ (.git) が作業ツリーと対応していないため、Git を使えません。.git が作業ツリーを正しく指しているか確かめてください"))
}

fn literal_path(workspace: &Path, file: &str) -> Result<PathBuf> {
    let rel = Path::new(file);
    if file.is_empty()
        || file.contains('\0')
        || !rel
            .components()
            .all(|c| matches!(c, Component::Normal(name) if !name.eq_ignore_ascii_case(".git")))
    {
        return Err(Error::internal(
            "error[A02007]: Git に渡したファイルのパスが、ワークスペースからの相対パスではありません",
        ));
    }
    let path = workspace.join(rel);
    let parent = path.parent().ok_or_else(|| {
        Error::internal("error[A02008]: Git に渡したファイルのパスに親のフォルダがありません")
    })?;
    if !guard::resolve(parent).is_some_and(|p| p.starts_with(workspace)) {
        return Err(Error::invalid("error[A02014]: ファイルがワークスペースの外にあるため、Git で扱えません。ワークスペースの中のファイルを選んでください"));
    }
    Ok(path)
}

fn repository_info(repo: &Repository) -> Result<RepositoryInfo> {
    let head = find_head(repo)?;
    let branch = match &head {
        Some(reference) if reference.is_branch() => Some(reference.shorthand()?.to_owned()),
        None => repo
            .find_reference("HEAD")?
            .symbolic_target()?
            .and_then(|name| name.strip_prefix("refs/heads/"))
            .map(str::to_owned),
        _ => None,
    };
    Ok(RepositoryInfo {
        root: repo
            .workdir()
            .ok_or_else(|| {
                Error::internal("error[A02006]: Git のリポジトリに作業ツリーがありません")
            })?
            .canonicalize()?,
        git_dir: repo.path().canonicalize()?,
        linked: repo.is_worktree(),
        branch,
        has_head: head.is_some(),
        conflicted: repo.index()?.has_conflicts() || repo.state() == RepositoryState::Merge,
    })
}

fn find_head(repo: &Repository) -> Result<Option<git2::Reference<'_>>> {
    match repo.head() {
        Ok(head) => Ok(Some(head)),
        Err(error) if absent(&error) => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HeadText {
    NotRepository,
    Unborn,
    Missing,
    Text { text: String },
}

fn head_text(repo: &Repository, path: &Path) -> Result<HeadText> {
    let Some(head) = find_head(repo)? else {
        return Ok(HeadText::Unborn);
    };
    let tree = head.peel_to_tree()?;
    let entry = match tree.get_path(path) {
        Ok(entry) => entry,
        Err(error) if error.code() == ErrorCode::NotFound => return Ok(HeadText::Missing),
        Err(error) => return Err(error.into()),
    };
    let blob = repo.find_blob(entry.id())?;
    let text = std::str::from_utf8(blob.content()).map_err(|_| {
        Error::new(
            ErrorKind::Read,
            "error[A02016]: 最後のコミットのファイルが UTF-8 のテキストではないため、変更を比べられません。ファイルを UTF-8 で保存してからコミットしてください",
        )
    })?;
    Ok(HeadText::Text { text: text.into() })
}

#[derive(Serialize)]
pub struct StatusEntry {
    xy: String,
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
}

/// The paths an automatic commit records (docs/adr/0328): those of the workspace,
/// without the folders turned off that are the workspace itself or inside it.
struct Range {
    name: String,
    root: PathBuf,
    workspace: PathBuf,
    excluded: Vec<PathBuf>,
}

impl Range {
    /// `root` and `workspace` are canonical; `registered` is the workspace's path as the writer added it.
    fn new(root: &Path, workspace: &Path, registered: &Path, exclude: &[PathBuf]) -> Result<Self> {
        let excluded = exclude
            .iter()
            .map(|path| {
                resolve_excluded(path, 8).ok_or_else(|| {
                    Error::new(
                        ErrorKind::ExcludeUnresolved,
                        format!(
                            "error[A02026]: 自動コミットから除くフォルダ {} を確かめられないため、自動ではコミットしませんでした。フォルダの権限を確かめてください",
                            path.display()
                        ),
                    )
                })
            })
            .filter(|path| !path.as_ref().is_ok_and(|path| !path.starts_with(workspace)))
            .collect::<Result<_>>()?;
        Ok(Self {
            name: registered.file_name().map_or_else(
                || registered.display().to_string(),
                |name| name.to_string_lossy().into_owned(),
            ),
            root: root.to_path_buf(),
            workspace: workspace.to_path_buf(),
            excluded,
        })
    }

    /// Whether a path of the repository is in the range. A file that took the place of a
    /// folder above an excluded one is not: staging it would drop the excluded files.
    fn contains(&self, path: &Path) -> bool {
        let file = !path.as_os_str().as_encoded_bytes().ends_with(b"/");
        let path = self.root.join(path);
        // Git may keep a name composed that the disk has decomposed
        let on_disk = (!self.excluded.is_empty())
            .then(|| path.parent().and_then(guard::resolve))
            .flatten();
        path.starts_with(&self.workspace)
            && !self.excluded.iter().any(|excluded| {
                path.starts_with(excluded)
                    || (file && excluded.starts_with(&path))
                    || on_disk
                        .as_ref()
                        .is_some_and(|parent| parent.starts_with(excluded))
            })
    }

    /// Refuses when the index already holds a change outside the range, which the commit would take in.
    fn check_staged(&self, repo: &Repository, index: &git2::Index) -> Result<()> {
        let tree = find_head(repo)?
            .map(|head| head.peel_to_tree())
            .transpose()?;
        let diff = repo.diff_tree_to_index(tree.as_ref(), Some(index), None)?;
        let outside = diff
            .deltas()
            .filter(|delta| delta.status() != git2::Delta::Conflicted)
            .filter_map(|delta| {
                delta
                    .new_file()
                    .path()
                    .or_else(|| delta.old_file().path())
                    .map(Path::to_path_buf)
            })
            .find(|path| !self.contains(path));
        outside.map_or(Ok(()), |path| {
            Err(Error::new(
                ErrorKind::StagedOutside,
                format!(
                    "error[A02025]: {} を自動ではコミットしませんでした。自動コミットの範囲の外の変更（{} など）がステージにあります。その変更をコミットするか、ステージから外してください",
                    self.name,
                    path.display()
                ),
            ))
        })
    }
}

/// Where an excluded folder is or was: a folder that is gone is placed by its parents, and a link
/// whose target is gone by the target. None when that cannot be told, as without permission.
fn resolve_excluded(path: &Path, links: usize) -> Option<PathBuf> {
    use std::io::ErrorKind::{NotADirectory, NotFound};
    match path.canonicalize() {
        Ok(path) => return Some(path),
        Err(error) if !matches!(error.kind(), NotFound | NotADirectory) => return None,
        Err(_) => {}
    }
    let dangling = path
        .ancestors()
        .find(|path| path.is_symlink() && !path.exists());
    match dangling {
        Some(link) => {
            let target = link.parent()?.join(std::fs::read_link(link).ok()?);
            let below = path.strip_prefix(link).ok()?;
            resolve_excluded(&target.join(below), links.checked_sub(1)?)
        }
        None => guard::resolve(path),
    }
}

/// Without `renames`, a moved file is a deletion and an addition, each with its own path.
fn status_entries(repo: &Repository, renames: bool) -> Result<git2::Statuses<'_>> {
    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(renames)
        .renames_index_to_workdir(renames)
        .update_index(false);
    Ok(repo.statuses(Some(&mut opts))?)
}

/// Where the file of an entry is now, in the repository. On Windows, a path that is not UTF-8 fails.
fn path_now<'a>(
    entry: &git2::StatusEntry<'_>,
    delta: Option<&git2::DiffDelta<'a>>,
) -> std::io::Result<Cow<'a, Path>> {
    delta.and_then(|delta| delta.new_file().path()).map_or_else(
        || platform::path_from_bytes(entry.path_bytes()).map(Cow::Owned),
        |path| Ok(Cow::Borrowed(path)),
    )
}

fn status_code(status: Status, opts: &[(Status, char)]) -> char {
    opts.iter()
        .find_map(|(flag, symbol)| status.contains(*flag).then_some(*symbol))
        .unwrap_or(' ')
}

/// The changes of the workspace, or of an automatic commit's range.
fn statuses(
    repo: &Repository,
    workspace: &Path,
    range: Option<&Range>,
) -> Result<Vec<StatusEntry>> {
    let root = repo
        .workdir()
        .ok_or_else(|| Error::internal("error[A02006]: Git のリポジトリに作業ツリーがありません"))?
        .canonicalize()?;
    let prefix = workspace
        .strip_prefix(&root)
        .map_err(|_| Error::invalid(OUTSIDE_WORKTREE))?;
    let entries = status_entries(repo, range.is_none())?;
    Ok(entries
        .iter()
        .filter_map(|entry| {
            let last_delta = entry.index_to_workdir().or_else(|| entry.head_to_index());
            let current = path_now(&entry, last_delta.as_ref()).ok()?;
            let current = current.as_ref();
            let raw = current.to_str()?;
            let path = current.strip_prefix(prefix).ok()?.to_str()?;
            if range.is_some_and(|range| !range.contains(current)) {
                return None;
            }
            let status = entry.status();
            let index = [
                (Status::INDEX_RENAMED, 'R'),
                (Status::INDEX_NEW, 'A'),
                (Status::INDEX_DELETED, 'D'),
                (Status::INDEX_TYPECHANGE, 'T'),
                (Status::INDEX_MODIFIED, 'M'),
            ];
            let work = [
                (Status::WT_RENAMED, 'R'),
                (Status::WT_NEW, '?'),
                (Status::WT_DELETED, 'D'),
                (Status::WT_TYPECHANGE, 'T'),
                (Status::WT_MODIFIED, 'M'),
            ];
            let x = status_code(status, &index);
            let y = status_code(status, &work);
            let mut xy = if status.contains(Status::CONFLICTED) {
                "UU".to_owned()
            } else if x == ' ' && y == '?' {
                "??".to_owned()
            } else {
                format!("{x}{y}")
            };
            let renamed = [entry.head_to_index(), entry.index_to_workdir()]
                .into_iter()
                .flatten()
                .find(|delta| delta.status() == git2::Delta::Renamed);
            let from = renamed.as_ref().and_then(|d| {
                d.old_file()
                    .path()?
                    .strip_prefix(prefix)
                    .ok()?
                    .to_str()
                    .map(str::to_owned)
            });
            if renamed.is_some() && from.is_none() {
                xy = " A".into();
            }
            let path = if raw.ends_with('/') {
                format!("{path}/")
            } else {
                path.into()
            };
            Some(StatusEntry { xy, path, from })
        })
        .collect())
}

#[derive(Debug, Serialize)]
pub struct HistoryEntry {
    id: String,
    summary: String,
}

/// A commit, if one was made, and the nested repositories left out of it
/// (docs/adr/0185), relative to the staged folder with their final `/`.
#[derive(Debug, Serialize)]
pub struct CommitOutcome {
    commit: Option<HistoryEntry>,
    skipped: Vec<String>,
}

fn history(repo: &Repository) -> Result<Vec<HistoryEntry>> {
    if find_head(repo)?.is_none() {
        return Ok(Vec::new());
    }
    let mut walk = repo.revwalk()?;
    walk.set_sorting(git2::Sort::TIME | git2::Sort::TOPOLOGICAL)?;
    walk.push_head()?;
    walk.take(20)
        .map(|id| {
            let commit = repo.find_commit(id?)?;
            Ok(HistoryEntry {
                id: commit.id().to_string(),
                summary: commit.summary()?.unwrap_or_default().into(),
            })
        })
        .collect()
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DiffBody {
    Lines,
    Binary,
    Folder,
    Empty,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum LineKind {
    Same,
    Removed,
    Added,
}

#[derive(Serialize)]
struct Line {
    kind: LineKind,
    text: String,
}

#[derive(Serialize)]
struct Hunk {
    heading: String,
    lines: Vec<Line>,
}

#[derive(Serialize)]
pub struct DiffResult {
    body: DiffBody,
    hunks: Vec<Hunk>,
    added: usize,
    removed: usize,
}

fn diff(repo: &Repository, path: Option<&Path>, from: Option<&Path>) -> Result<DiffResult> {
    let tree = find_head(repo)?
        .map(|head| head.peel_to_tree())
        .transpose()?;
    let mut opts = DiffOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(true)
        .disable_pathspec_match(true);
    if let Some(path) = path {
        opts.pathspec(path);
    }
    if let Some(from) = from {
        opts.pathspec(from);
    }
    let mut diff = repo.diff_tree_to_workdir_with_index(tree.as_ref(), Some(&mut opts))?;
    if from.is_some() {
        let mut find = git2::DiffFindOptions::new();
        find.renames(true).for_untracked(true);
        diff.find_similar(Some(&mut find))?;
    }
    let mut result = DiffResult {
        body: DiffBody::Empty,
        hunks: Vec::new(),
        added: 0,
        removed: 0,
    };
    for (index, delta) in diff.deltas().enumerate() {
        if delta.new_file().mode() == git2::FileMode::Commit
            || delta.old_file().mode() == git2::FileMode::Commit
        {
            result.body = DiffBody::Folder;
            continue;
        }
        let Some(patch) = git2::Patch::from_diff(&diff, index)? else {
            result.body = DiffBody::Binary;
            continue;
        };
        if patch.delta().new_file().is_binary() || patch.delta().old_file().is_binary() {
            result.body = DiffBody::Binary;
            continue;
        }
        let (_, added, removed) = patch.line_stats()?;
        result.added += added;
        result.removed += removed;
        for index in 0..patch.num_hunks() {
            let (hunk, count) = patch.hunk(index)?;
            let heading = String::from_utf8_lossy(hunk.header())
                .trim_end_matches('\n')
                .to_owned();
            let mut lines = Vec::with_capacity(count);
            for line_index in 0..count {
                let line = patch.line_in_hunk(index, line_index)?;
                let kind = match line.origin() {
                    ' ' => LineKind::Same,
                    '-' => LineKind::Removed,
                    '+' => LineKind::Added,
                    _ => continue,
                };
                let Ok(text) = std::str::from_utf8(line.content()) else {
                    return Ok(DiffResult {
                        body: DiffBody::Binary,
                        hunks: Vec::new(),
                        added: 0,
                        removed: 0,
                    });
                };
                lines.push(Line {
                    kind,
                    text: text.into(),
                });
            }
            result.hunks.push(Hunk { heading, lines });
        }
    }
    if !result.hunks.is_empty() {
        result.body = DiffBody::Lines;
    }
    Ok(result)
}

fn check_filter(repo: &Repository, path: &Path) -> Result<()> {
    check_filter_with_flags(repo, path, git2::AttrCheckFlags::default())
}

fn check_filter_with_flags(
    repo: &Repository,
    path: &Path,
    flags: git2::AttrCheckFlags,
) -> Result<()> {
    for attr in ["filter", "working-tree-encoding"] {
        let value = repo.get_attr_bytes(path, attr, flags)?;
        if matches!(
            git2::AttrValue::from_bytes(value),
            git2::AttrValue::Bytes(_) | git2::AttrValue::String(_)
        ) {
            return Err(Error::new(
                ErrorKind::UnsupportedFilter,
                format!(
                    "error[A02017]: {} に Aleph の未対応の属性 {attr} が設定されているため、Git で扱えません。.gitattributes で、このファイルの {attr} を外してください",
                    path.display()
                ),
            ));
        }
    }
    Ok(())
}

fn check_scoped_commit(repo: &Repository, root: &Path, workspace: &Path) -> Result<()> {
    let prefix = workspace
        .strip_prefix(root)
        .map_err(|_| Error::invalid(OUTSIDE_WORKTREE))?;
    if repo.state() != RepositoryState::Clean
        || status_entries(repo, true)?.iter().any(|entry| {
            entry.head_to_index().is_some_and(|delta| {
                delta
                    .old_file()
                    .path()
                    .into_iter()
                    .chain(delta.new_file().path())
                    .any(|path| !path.starts_with(prefix))
            })
        })
    {
        return Err(Error::invalid("error[A02018]: ワークスペースの外の変更がステージに含まれているため、このワークスペースだけをコミットできません。設定の「ワークスペース」で、リポジトリのルートのフォルダをワークスペースとして足してください"));
    }
    Ok(())
}

fn stage(
    repo: &Repository,
    workspace: &Path,
    index: &mut git2::Index,
    range: Option<&Range>,
) -> Result<Vec<String>> {
    let root = repo
        .workdir()
        .ok_or_else(|| Error::internal("error[A02006]: Git のリポジトリに作業ツリーがありません"))?
        .canonicalize()?;
    let prefix = workspace
        .strip_prefix(&root)
        .map_err(|_| Error::invalid(OUTSIDE_WORKTREE))?;
    let mut skipped = Vec::new();
    for entry in status_entries(repo, range.is_none())?.iter() {
        let status = entry.status();
        let delta = entry.index_to_workdir();
        if let Some(old) = delta
            .as_ref()
            .filter(|d| d.status() == git2::Delta::Renamed)
            .and_then(|d| d.old_file().path())
            .filter(|p| p.starts_with(prefix))
        {
            index.remove_path(old)?;
        }
        let path = path_now(&entry, delta.as_ref())?;
        let path = path.as_ref();
        if !path.starts_with(prefix) || range.is_some_and(|range| !range.contains(path)) {
            continue;
        }
        // libgit2 reports a folder holding its own .git as one entry ending in `/`;
        // the index refuses it, so it is left out and reported (docs/adr/0185).
        if path.as_os_str().as_encoded_bytes().ends_with(b"/") {
            if let Some(relative) = path.strip_prefix(prefix).ok().and_then(Path::to_str) {
                skipped.push(format!("{}/", relative.trim_end_matches('/')));
            }
            continue;
        }
        if status.intersects(
            Status::WT_NEW
                | Status::WT_MODIFIED
                | Status::WT_RENAMED
                | Status::WT_TYPECHANGE
                | Status::CONFLICTED,
        ) {
            let absolute = root.join(path);
            let parent = absolute.parent().and_then(guard::resolve);
            if !parent.is_some_and(|parent| parent.starts_with(workspace)) {
                return Err(Error::invalid(format!(
                    "error[A02019]: ステージするファイル {} がワークスペースの外を指しているため、コミットできません。このファイルのシンボリックリンクの先を確かめてください",
                    path.display()
                )));
            }
            match std::fs::symlink_metadata(absolute) {
                Ok(_) => {
                    check_filter(repo, path)?;
                    index.add_path(path)?;
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    index.remove_path(path)?
                }
                Err(error) => return Err(error.into()),
            }
        } else if status.contains(Status::WT_DELETED) {
            index.remove_path(path)?;
        }
    }
    Ok(skipped)
}

/// Commits the workspace's changes; an automatic commit gives its range.
fn commit(
    repo: &Repository,
    workspace: &Path,
    config: &git2::Config,
    message: &str,
    range: Option<&Range>,
) -> Result<CommitOutcome> {
    let signature = identity::signature(repo, config)?;
    let message = message.trim();
    if message.is_empty() || message.contains('\0') {
        return Err(Error::invalid("error[A02020]: コミットメッセージが空のため、コミットできません。Git のパネルでコミットメッセージを書いてください"));
    }
    let state = repo.state();
    if state != RepositoryState::Clean && (range.is_some() || state != RepositoryState::Merge) {
        return Err(Error::new(
            ErrorKind::Conflict,
            "error[A02021]: Git の統合の途中のため、自動ではコミットできません。統合を終えてから、Git のパネルの「コミット」でコミットしてください",
        ));
    }
    let mut index = repo.index()?;
    if let Some(range) = range {
        // no conflict is settled where the writer does not see it (docs/adr/0366)
        if index.has_conflicts() {
            return Err(Error::new(ErrorKind::Conflict, "error[A02024]: Git の競合が残っているため、自動ではコミットしませんでした。競合を解消してから、Git のパネルの「コミット」でコミットしてください"));
        }
        range.check_staged(repo, &index)?;
    }
    let skipped = stage(repo, workspace, &mut index, range)?;
    if index.has_conflicts() {
        return Err(Error::new(ErrorKind::Conflict, CONFLICTS_LEFT));
    }
    let tree = repo.find_tree(index.write_tree()?)?;
    let mut parents: Vec<git2::Commit<'_>> = find_head(repo)?
        .map(|head| head.peel_to_commit())
        .transpose()?
        .into_iter()
        .collect();
    if state == RepositoryState::Merge {
        let mut worktree_repo = Repository::open(repo.path())?;
        let mut merge_heads = Vec::new();
        worktree_repo.mergehead_foreach(|id| {
            merge_heads.push(*id);
            true
        })?;
        for id in merge_heads {
            parents.push(repo.find_commit(id)?);
        }
    } else if parents.first().is_some_and(|p| p.tree_id() == tree.id())
        || (parents.is_empty() && index.is_empty())
    {
        return Ok(CommitOutcome {
            commit: None,
            skipped,
        });
    }
    let parents: Vec<_> = parents.iter().collect();
    index.write()?;
    let id = repo.commit(
        Some("HEAD"),
        &signature,
        &signature,
        message,
        &tree,
        &parents,
    )?;
    if state == RepositoryState::Merge {
        repo.cleanup_state()?;
    }
    Ok(CommitOutcome {
        commit: Some(HistoryEntry {
            id: id.to_string(),
            summary: message.lines().next().unwrap_or_default().into(),
        }),
        skipped,
    })
}

fn format_git_time(time: git2::Time) -> String {
    let secs = time.seconds();
    let offset_mins = time.offset_minutes();
    let sign = if offset_mins >= 0 { '+' } else { '-' };
    let abs_mins = offset_mins.abs();
    format!("{secs} ({sign}{:02}:{:02})", abs_mins / 60, abs_mins % 60)
}

pub(crate) fn redline_history(repo: &Repository, rel_path: &Path) -> Result<RedlineHistoryResult> {
    let info = repository_info(repo)?;
    let branch = info.branch;
    let Ok(head) = repo.head() else {
        return Ok(RedlineHistoryResult::uncommitted(branch));
    };
    let head_commit = head.peel_to_commit()?;
    let head_tree = head_commit.tree()?;
    if head_tree.get_path(rel_path).is_err() {
        return Ok(RedlineHistoryResult::uncommitted(branch));
    }

    let mut walk = repo.revwalk()?;
    walk.push(head_commit.id())?;
    let mut latest = head_commit.clone();
    for oid in walk.flatten() {
        let Ok(commit) = repo.find_commit(oid) else {
            continue;
        };
        let Ok(tree) = commit.tree() else {
            continue;
        };
        let in_commit = tree.get_path(rel_path).map(|e| e.id()).ok();
        let in_parent = commit
            .parent(0)
            .ok()
            .and_then(|p| p.tree().ok())
            .and_then(|t| t.get_path(rel_path).map(|e| e.id()).ok());
        if in_commit != in_parent {
            latest = commit;
            break;
        }
    }

    let author_sig = latest.author();
    let committer_sig = latest.committer();
    let author = Some(format!(
        "{} <{}>",
        author_sig.name().unwrap_or(""),
        author_sig.email().unwrap_or("")
    ));
    let author_date = Some(format_git_time(author_sig.when()));
    let commit_date = Some(format_git_time(committer_sig.when()));
    let commit_id = Some(latest.id().to_string());
    let file_diff = diff(repo, Some(rel_path), None).ok();
    let blame = repo.blame_file(rel_path, None).ok().map(|b| {
        b.iter()
            .map(|hunk| {
                let sig = hunk.final_signature();
                format!(
                    "L{}-L{}: {} ({})",
                    hunk.final_start_line(),
                    hunk.final_start_line() + hunk.lines_in_hunk().saturating_sub(1),
                    sig.as_ref().and_then(|s| s.name().ok()).unwrap_or(""),
                    &hunk.final_commit_id().to_string()[..7]
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    });

    Ok(RedlineHistoryResult {
        status: "ok",
        branch,
        commit_id,
        author,
        author_date,
        commit_date,
        diff: file_diff,
        blame,
    })
}

#[cfg(test)]
mod tests;
