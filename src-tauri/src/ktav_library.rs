//! Fixed ktav operations for the shared library (ADR 0154).
use crate::messages::{internal, with_cause};
use crate::platform::EntryKind;
use crate::process::{run_input_bytes, text_of};
use crate::project_init::relative;
use crate::resource_library::locked;
use crate::stops::Stop;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex, MutexGuard, TryLockError,
};
use std::time::{Duration, Instant, SystemTime};

type Result<T> = std::result::Result<T, String>;
static STATE_ACCESS: Mutex<()> = Mutex::new(());
static MEMO_ACCESS: Mutex<()> = Mutex::new(());
static STAGE: AtomicU64 = AtomicU64::new(0);
const CATALOG_VERSION: &str = "1";

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Source {
    All,
    Catalog,
    Local,
    Import,
    System,
}

/// The text of a shared library folder that cannot be opened (also resource_library/templates.rs).
pub(crate) fn unopened_library(root: &Path, error: impl std::fmt::Display) -> String {
    with_cause(&format!("error[A07001]: 共有ライブラリのフォルダ {} を開けませんでした。フォルダがあるかを確かめるか、ライブラリの「フォルダを選ぶ…」で選びなおしてください", root.display()), error)
}

/// The text of a folder that cannot be made in the shared library (also resource_library/templates.rs).
pub(crate) fn unmade_in_library(path: &Path, error: impl std::fmt::Display) -> String {
    with_cause(&format!("error[A07002]: 共有ライブラリに {} を作れませんでした。共有ライブラリのフォルダに書く権限があるかを確かめてから、もう一度操作してください", path.display()), error)
}

fn unreadable_state(path: &Path, error: impl std::fmt::Display) -> String {
    with_cause(&format!("error[A07003]: ktav の管理先 {} を読めませんでした。読む権限があるかを確かめてから、もう一度操作してください", path.display()), error)
}

fn child_dir(root: &Path, name: &str, mode: u32) -> Result<PathBuf> {
    let parent = relative::directory(root).map_err(|err| unopened_library(root, err))?;
    let path = root.join(name);
    let name = OsStr::new(name);
    match relative::new_dir(&parent, name, mode) {
        Ok(()) => (),
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => (),
        Err(err) => return Err(unmade_in_library(&path, err)),
    }
    relative::open_dir(&parent, name).map_err(|err| unmade_in_library(&path, err))?;
    Ok(path)
}

pub(crate) fn fonts_root(shared: &Path) -> Result<PathBuf> {
    child_dir(shared, "fonts", 0o777)
}

pub(crate) fn state_root(shared: &Path) -> Result<PathBuf> {
    let root = child_dir(shared, ".ktav", 0o700)?;
    let mut pending = vec![root.clone()];
    while let Some(path) = pending.pop() {
        for entry in fs::read_dir(&path).map_err(|err| unreadable_state(&path, err))? {
            let entry = entry.map_err(|err| unreadable_state(&path, err))?;
            let kind = entry
                .file_type()
                .map_err(|err| unreadable_state(&entry.path(), err))?;
            if kind.is_dir() {
                pending.push(entry.path());
            } else if !kind.is_file() {
                return Err(format!(
                    "error[A07004]: ktav の管理先の {} は、通常のファイルでもフォルダでもありません。その項目を共有ライブラリの外に移してから、もう一度操作してください",
                    entry.path().display()
                ));
            }
        }
    }
    Ok(root)
}

pub(crate) fn path_text(path: &Path) -> Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| {
            format!(
                "error[A07013]: {} は UTF-8 でない文字を含むため、ktav に渡せません。ファイルかフォルダの名前を変えてから、もう一度操作してください",
                path.display()
            )
        })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum KtavCatalog {
    /// ktavCatalogDir が未設定のため、ktav の OS 既定カタログ先を使う。
    Default { resolved: PathBuf },
    /// 利用者がネイティブ選択ダイアログで選んだカタログ先を使う。
    Custom { path: PathBuf },
}

impl KtavCatalog {
    pub(crate) fn path(&self) -> &Path {
        match self {
            Self::Default { resolved } | Self::Custom { path: resolved } => resolved,
        }
    }

    pub(crate) fn is_default(&self) -> bool {
        matches!(self, Self::Default { .. })
    }
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct KtavCatalogStatus {
    pub(crate) path: String,
    pub(crate) is_default: bool,
    pub(crate) catalog_available: bool,
    pub(crate) catalog_bytes: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Os {
    Mac,
    Linux,
    Windows,
    Other,
}

const CURRENT_OS: Os = if cfg!(target_os = "macos") {
    Os::Mac
} else if cfg!(target_os = "linux") {
    Os::Linux
} else if cfg!(target_os = "windows") {
    Os::Windows
} else {
    Os::Other
};

pub(crate) fn default_catalog_dir_for(
    os: Os,
    home: Option<&OsStr>,
    xdg_data_home: Option<&OsStr>,
    local_app_data: Option<&OsStr>,
) -> Option<PathBuf> {
    let base = match os {
        Os::Windows => local_app_data
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from)?,
        Os::Mac => {
            let home = Path::new(home.filter(|home| !home.is_empty())?);
            home.join("Library/Application Support")
        }
        Os::Linux => {
            let home = Path::new(home.filter(|home| !home.is_empty())?);
            xdg_data_home
                .map(Path::new)
                .filter(|path| path.is_absolute())
                .map_or_else(|| home.join(".local/share"), Path::to_path_buf)
        }
        Os::Other => return None,
    };
    Some(base.join("ktav").join("catalog"))
}

fn default_catalog_dir() -> Option<PathBuf> {
    default_catalog_dir_for(
        CURRENT_OS,
        std::env::var_os("HOME").as_deref(),
        std::env::var_os("XDG_DATA_HOME").as_deref(),
        std::env::var_os("LOCALAPPDATA").as_deref(),
    )
}

pub(crate) fn validate_custom_catalog_dir(path: &Path) -> Result<String> {
    if !path.is_absolute() {
        return Err(format!(
            "error[A07005]: ktav のカタログフォルダ {} が絶対パスではありません。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」から選びなおすか「デフォルトに戻す」を押してください",
            path.display()
        ));
    }
    let text = path_text(path)?;
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => Ok(text),
        Ok(_) => Err(format!(
            "error[A07006]: ktav のカタログフォルダ {} が通常のフォルダではありません。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」から選びなおすか「デフォルトに戻す」を押してください",
            path.display()
        )),
        Err(err) => Err(with_cause(
            &format!(
                "error[A07007]: ktav のカタログフォルダ {} を開けませんでした。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」から選びなおすか「デフォルトに戻す」を押してください",
                path.display()
            ),
            err,
        )),
    }
}

pub(crate) fn resolve_catalog(config: &Value) -> Result<KtavCatalog> {
    resolve_catalog_with_default(config, default_catalog_dir)
}

fn resolve_catalog_with_default(
    config: &Value,
    default_dir: impl FnOnce() -> Option<PathBuf>,
) -> Result<KtavCatalog> {
    if let Some(raw) = config
        .get("ktavCatalogDir")
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())
    {
        let path = PathBuf::from(raw);
        validate_custom_catalog_dir(&path)?;
        return Ok(KtavCatalog::Custom { path });
    }
    let resolved = default_dir().ok_or_else(|| {
        "error[A07008]: ktav の既定のカタログフォルダを決められませんでした。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」からフォルダを選んでください".to_owned()
    })?;
    if !resolved.is_absolute() {
        return Err(format!(
            "error[A07009]: ktav の既定のカタログフォルダ {} が絶対パスではありません。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で、「選ぶ」からフォルダを選んでください",
            resolved.display()
        ));
    }
    path_text(&resolved)?;
    match fs::symlink_metadata(&resolved) {
        Ok(metadata) if metadata.is_dir() => Ok(KtavCatalog::Default { resolved }),
        Ok(_) => Err(format!(
            "error[A07010]: ktav の既定のカタログフォルダ {} が通常のフォルダではありません。その項目を移すか、設定の「共有ライブラリ」の「ktav のカタログフォルダ」で「選ぶ」から別のフォルダを選んでください",
            resolved.display()
        )),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(KtavCatalog::Default { resolved }),
        Err(err) => Err(with_cause(
            &format!(
                "error[A07011]: ktav の既定のカタログフォルダ {} を開けませんでした。設定の「共有ライブラリ」の「ktav のカタログフォルダ」で「選ぶ」から別のフォルダを選ぶか、権限を確かめてください",
                resolved.display()
            ),
            err,
        )),
    }
}

fn catalog_zip_bytes(catalog: &KtavCatalog) -> Option<u64> {
    fs::symlink_metadata(catalog.path().join("current.zip"))
        .ok()
        .filter(fs::Metadata::is_file)
        .map(|metadata| metadata.len())
}

pub(crate) fn catalog_available(catalog: &KtavCatalog) -> bool {
    catalog_zip_bytes(catalog).is_some()
}

pub(crate) fn catalog_status(config: &Value) -> Result<KtavCatalogStatus> {
    catalog_status_with_default(config, default_catalog_dir)
}

fn catalog_status_with_default(
    config: &Value,
    default_dir: impl FnOnce() -> Option<PathBuf>,
) -> Result<KtavCatalogStatus> {
    let catalog = resolve_catalog_with_default(config, default_dir)?;
    let catalog_bytes = catalog_zip_bytes(&catalog);
    Ok(KtavCatalogStatus {
        path: crate::web_path::shown(Path::new(&path_text(catalog.path())?))?,
        is_default: catalog.is_default(),
        catalog_available: catalog_bytes.is_some(),
        catalog_bytes,
    })
}

pub(crate) fn run(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    args: &[String],
) -> Result<Value> {
    run_state(shared, ktav, catalog, args).map_err(Failure::text)
}

fn run_state(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    args: &[String],
) -> std::result::Result<Value, Failure> {
    let _access = locked(&STATE_ACCESS).map_err(Failure::Aleph)?;
    let command = state_command(shared, catalog, args).map_err(Failure::Aleph)?;
    run_value(ktav, shared, &command)
}

/// The arguments of a ktav run on the shared library's state; the caller holds `STATE_ACCESS`.
fn state_command(shared: &Path, catalog: &KtavCatalog, args: &[String]) -> Result<Vec<String>> {
    let state = state_root(shared)?;
    let mut command = vec![
        "--state-dir".into(),
        path_text(&state)?,
        "--catalog-dir".into(),
        path_text(catalog.path())?,
        "--json".into(),
    ];
    command.extend_from_slice(args);
    Ok(command)
}

/// How long a font search may take, its wait for `STATE_ACCESS` included (docs/budgets.md, ADR 0327).
/// app/library-ktav.ts has the same limit.
pub(crate) const SEARCH_LIMIT_SECONDS: u64 = 10;
const LOCK_RETRY: Duration = Duration::from_millis(20);
static SEARCH: AtomicU64 = AtomicU64::new(1);

fn search_log_line(number: u64, step: &str, at: SystemTime) -> String {
    let seconds = at
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0.0, |since| since.as_secs_f64());
    format!("aleph: font search {number}: {step} at {seconds:.3} (UNIX time)")
}

/// The limit of one font search, and what tells how far it came: the page and the log (ADR 0327).
pub(crate) struct SearchWait {
    number: u64,
    limit: Duration,
    deadline: Instant,
    access: &'static Mutex<()>,
    waiting: Box<dyn Fn(bool) + Send>,
}

impl SearchWait {
    /// Starts the time of a search. `waiting` gets true when the search has to wait for another font
    /// operation, and false when that wait ends with the lock.
    pub(crate) fn new(limit: Duration, waiting: impl Fn(bool) + Send + 'static) -> Self {
        let wait = Self {
            number: SEARCH.fetch_add(1, Ordering::Relaxed),
            limit,
            deadline: Instant::now() + limit,
            access: &STATE_ACCESS,
            waiting: Box::new(waiting),
        };
        wait.log("started");
        wait
    }

    pub(crate) fn within_limit(waiting: impl Fn(bool) + Send + 'static) -> Self {
        Self::new(Duration::from_secs(SEARCH_LIMIT_SECONDS), waiting)
    }

    #[cfg(test)]
    fn with_access(mut self, access: &'static Mutex<()>) -> Self {
        self.access = access;
        self
    }

    fn log(&self, step: &str) {
        eprintln!("{}", search_log_line(self.number, step, SystemTime::now()));
    }

    fn lock(&self) -> Result<MutexGuard<'static, ()>> {
        let mut waited = false;
        loop {
            // Read before the try, so that the lock is tried once more after the limit.
            let late = Instant::now() >= self.deadline;
            match self.access.try_lock() {
                Ok(access) => {
                    self.log("lock acquired");
                    if waited {
                        (self.waiting)(false);
                    }
                    return Ok(access);
                }
                // The same text as every other operation on a poisoned lock.
                Err(TryLockError::Poisoned(_)) => return locked(self.access),
                Err(TryLockError::WouldBlock) if late => {
                    return Err(format!(
                        "error[A07015]: ほかのフォントの操作が終わらないため、検索が {} 秒で終わりませんでした。その操作が終わってから、もう一度検索してください",
                        self.limit.as_secs_f32()
                    ));
                }
                Err(TryLockError::WouldBlock) => {
                    if !waited {
                        waited = true;
                        self.log("waiting for the lock");
                        (self.waiting)(true);
                    }
                    std::thread::sleep(LOCK_RETRY);
                }
            }
        }
    }

    /// One ktav run of the search, like `run_state`, stopped at the limit.
    fn run(
        &self,
        shared: &Path,
        ktav: &Path,
        catalog: &KtavCatalog,
        args: &[String],
    ) -> std::result::Result<Value, Failure> {
        let _access = self.lock().map_err(Failure::Late)?;
        let command = state_command(shared, catalog, args).map_err(Failure::Aleph)?;
        self.log("starting ktav");
        let out = crate::process::run_until(ktav, shared, &command, self.deadline, |pid| {
            self.log(&format!("ktav started (pid {pid})"));
        })
        .inspect_err(|_| self.log("ktav not started"))
        .map_err(Failure::Aleph)?;
        match out {
            Some(out) => {
                self.log(&format!("ktav ended (exit code {})", out.code));
                value_of(&out)
            }
            None => {
                self.log("ktav stopped at the limit");
                Err(Failure::Late(format!(
                    "error[A07014]: 検索が {} 秒で終わりませんでした。もう一度検索してください",
                    self.limit.as_secs_f32()
                )))
            }
        }
    }
}

impl Drop for SearchWait {
    /// A search whose log has no end is one that still waits somewhere.
    fn drop(&mut self) {
        self.log("ended");
    }
}

/// The arguments of a ktav run without a shared library.
fn project_command(catalog: &KtavCatalog, args: &[String]) -> Result<Vec<String>> {
    let mut command = vec![
        "--catalog-dir".into(),
        path_text(catalog.path())?,
        "--json".into(),
    ];
    command.extend_from_slice(args);
    Ok(command)
}

pub(crate) fn run_for_output(
    shared: Option<&Path>,
    ktav: &Path,
    catalog: &KtavCatalog,
    project: &Path,
    args: &[String],
) -> Result<Value> {
    output_value(shared, ktav, catalog, project, args).map_err(Failure::text)
}

fn output_value(
    shared: Option<&Path>,
    ktav: &Path,
    catalog: &KtavCatalog,
    project: &Path,
    args: &[String],
) -> std::result::Result<Value, Failure> {
    match shared {
        Some(shared) => run_state(shared, ktav, catalog, args),
        None => {
            let command = project_command(catalog, args).map_err(Failure::Aleph)?;
            run_value(ktav, project, &command)
        }
    }
}

/// Has ktav write the list of the fonts of one output (docs/adr/0375), with the library and the
/// catalog of [`run_for_output`], and gives the bytes of the list. `input` goes to its standard
/// input. `stop` is looked for before the second ktav, which tells why the first one failed.
pub(crate) fn font_bom(
    shared: Option<&Path>,
    ktav: &Path,
    catalog: &KtavCatalog,
    project: &Path,
    args: &[String],
    input: &str,
    stop: &Stop,
) -> Result<Vec<u8>> {
    let out = match shared {
        Some(shared) => {
            let _access = locked(&STATE_ACCESS)?;
            let command = state_command(shared, catalog, args)?;
            run_input_bytes(ktav, shared, &command, input)?
        }
        None => run_input_bytes(ktav, project, &project_command(catalog, args)?, input)?,
    };
    if out.status.success() {
        serde_json::from_slice::<serde::de::IgnoredAny>(&out.stdout)
            .map_err(|err| unread(err).text())?;
        return Ok(out.stdout);
    }
    stop.unless_asked()?;
    let help = ["license", "bom", "--help"].map(str::to_owned);
    if crate::process::run(ktav, project, &help)?.code != 0 {
        return Err(FONT_BOM_UNSUPPORTED.into());
    }
    Err(refused(&text_of(out)).text())
}

const FONT_BOM_UNSUPPORTED: &str = "error[A07194]: この ktav はフォントの一覧に対応していません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください";

/// A failed ktav call, with ktav's own code when it refused.
pub(crate) struct Refusal {
    pub code: Option<String>,
    pub text: String,
}

/// [`run_for_output`] for a caller that tells ktav's refusals apart (docs/adr/0365).
pub(crate) fn run_for_permission(
    shared: Option<&Path>,
    ktav: &Path,
    catalog: &KtavCatalog,
    project: &Path,
    args: &[String],
) -> std::result::Result<Value, Refusal> {
    output_value(shared, ktav, catalog, project, args).map_err(|failure| Refusal {
        code: match &failure {
            Failure::Refused { reason, .. } => reason.clone(),
            _ => None,
        },
        text: failure.text(),
    })
}

/// Whether this ktav takes a permission for terms the writer has read (ktav ADR 0090), asked once
/// for each build of the program.
pub(crate) fn reads_terms(ktav: &Path, cwd: &Path) -> bool {
    type Known = Mutex<Vec<(PathBuf, Option<std::time::SystemTime>, bool)>>;
    static KNOWN: Known = Mutex::new(Vec::new());
    let modified = std::fs::metadata(ktav)
        .and_then(|data| data.modified())
        .ok();
    let known = |list: &[(PathBuf, Option<std::time::SystemTime>, bool)]| {
        list.iter()
            .find(|(path, at, _)| path == ktav && *at == modified)
            .map(|(_, _, answer)| *answer)
    };
    let mut list = KNOWN
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(answer) = known(&list) {
        return answer;
    }
    let args = ["license", "permission", "add", "--help"].map(str::to_owned);
    let Ok(out) = crate::process::run(ktav, cwd, &args) else {
        return false;
    };
    let answer = out.code == 0 && out.stdout.contains("--reviewed-terms");
    list.retain(|(path, _, _)| path != ktav);
    list.push((ktav.to_owned(), modified, answer));
    answer
}

pub(crate) const CATALOG_DIR_UNSUPPORTED: &str = "error[A07012]: 設定した ktav は --catalog-dir に対応していません。設定の「Golem・shem・ktav・Sofel」で、新しい版の ktav を選んでください";

fn unsupported_catalog_dir_line(message: &str) -> Option<&str> {
    message.lines().find(|line| {
        line.contains("--catalog-dir")
            && (line.contains("unexpected argument")
                || line.contains("unrecognized")
                || line.contains("unknown"))
    })
}

/// Why a ktav call gave no value: ktav refused with a nonzero exit, or Aleph could not
/// start it or read its result.
enum Failure {
    Refused {
        code: i32,
        /// The name ktav gives to the refusal, such as `terms_not_reviewed`.
        reason: Option<String>,
        message: String,
        path: Option<String>,
    },
    Aleph(String),
    /// A font search reached its limit (ADR 0327).
    Late(String),
}

impl Failure {
    fn text(self) -> String {
        match self {
            Failure::Refused {
                code,
                message,
                path,
                ..
            } => {
                // ktav's own text is the lower layer's: it follows Aleph's in parentheses (ADR 0189 I2).
                let cause = match path {
                    Some(path) => format!("{path}: {message}"),
                    None => message,
                };
                if let Some(line) = unsupported_catalog_dir_line(&cause) {
                    return with_cause(CATALOG_DIR_UNSUPPORTED, line.trim());
                }
                match cause.is_empty() {
                    false => with_cause("error[A07016]: ktav が操作を終えられませんでした。括弧の中の ktav の理由を確かめてから、もう一度操作してください", cause),
                    true => format!("error[A07017]: ktav が終了コード {code} で止まりましたが、理由を返しませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてから、もう一度操作してください"),
                }
            }
            Failure::Aleph(text) | Failure::Late(text) => text,
        }
    }
}

fn run_value(ktav: &Path, cwd: &Path, args: &[String]) -> std::result::Result<Value, Failure> {
    value_of(&crate::process::run(ktav, cwd, args).map_err(Failure::Aleph)?)
}

fn value_of(out: &crate::process::Out) -> std::result::Result<Value, Failure> {
    if out.code != 0 {
        return Err(refused(out));
    }
    serde_json::from_str(&out.stdout).map_err(unread)
}

/// The refusal in the outputs of a ktav that ended with a nonzero code.
fn refused(out: &crate::process::Out) -> Failure {
    let raw = out.stderr.trim();
    let details = serde_json::from_str::<Value>(raw).ok();
    let text = |key: &str| {
        details
            .as_ref()
            .and_then(|value| value.get(key))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    Failure::Refused {
        code: out.code,
        reason: text("code"),
        message: text("message").unwrap_or_else(|| raw.to_owned()),
        path: text("path"),
    }
}

fn unread(err: serde_json::Error) -> Failure {
    Failure::Aleph(with_cause(
        "error[A07018]: ktav の結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
        err,
    ))
}

pub(crate) fn search(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    query: String,
    source: Source,
) -> Result<Value> {
    let wait = SearchWait::within_limit(|_| ());
    search_within(shared, ktav, catalog, query, source, &wait)
}

/// Searches the fonts; `wait` bounds the whole of it, its waits and its ktav runs (ADR 0327).
pub(crate) fn search_within(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    query: String,
    source: Source,
    wait: &SearchWait,
) -> Result<Value> {
    let origin = match source {
        Source::All => None,
        Source::Catalog => Some("catalog"),
        Source::Local => Some("local"),
        Source::Import => Some("import"),
        Source::System => Some("system"),
    };
    let mut args = vec!["search".into()];
    if let Some(origin) = origin {
        args.extend(["--source".into(), origin.into()]);
    }
    if !query.trim().is_empty() {
        args.extend(["--".into(), query.clone()]);
    }
    let Value::Array(fonts) = wait
        .run(shared, ktav, catalog, &args)
        .map_err(Failure::text)?
    else {
        return Err("error[A07019]: ktav の検索結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    };
    // The installed state needs the system fonts even when the scope leaves them out (ADR 0167).
    let system = match source {
        Source::All | Source::System => fonts.clone(),
        _ => {
            let mut args = vec!["search".into(), "--source".into(), "system".into()];
            if !query.trim().is_empty() {
                args.extend(["--".into(), query]);
            }
            match wait.run(shared, ktav, catalog, &args) {
                Ok(Value::Array(system)) => system,
                Err(Failure::Late(text)) => return Err(text),
                _ => Vec::new(),
            }
        }
    };
    let fonts = annotate_rows(shared, fonts, &system);
    let catalog_available = catalog_available(catalog);
    Ok(json!({ "fonts": fonts, "catalog_available": catalog_available }))
}

/// Where a result row's edition and face already lie on this machine (ADR 0167).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Acquired {
    Installed,
    Added,
    Specimen,
}

/// A file of the same edition and face that Sofel can draw the family name with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Drawable {
    pub(crate) path: PathBuf,
    pub(crate) face: u32,
    pub(crate) family: String,
}

static DRAWABLE: Mutex<BTreeMap<String, Drawable>> = Mutex::new(BTreeMap::new());

/// The drawable file the last search found for a row id, if any.
pub(crate) fn drawable(id: &str) -> Option<Drawable> {
    DRAWABLE.lock().ok()?.get(id).cloned()
}

/// A regular file at a path relative to the shared library, reached without following links.
fn managed_file(shared: &Path, path: &Path) -> Option<PathBuf> {
    let name = path.file_name()?;
    let anchor = relative::directory(shared).ok()?;
    let dir = relative::parent(&anchor, path).ok()?;
    (relative::entry_kind(&dir, name).ok()? == EntryKind::File).then(|| shared.join(path))
}

fn regular_file(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file())
}

fn row_face(row: &Value) -> Option<u32> {
    row["face"]
        .as_u64()
        .and_then(|face| u32::try_from(face).ok())
}

/// The system font with the same file contents and face as the row.
fn system_twin<'a>(row: &Value, system: &'a [Value]) -> Option<&'a Value> {
    let sha = row["sha256"].as_str().filter(|sha| !sha.is_empty())?;
    let face = row_face(row)?;
    system.iter().find(|font| {
        font["origin"] == "system"
            && font["available"] != false
            && font["sha256"].as_str() == Some(sha)
            && row_face(font) == Some(face)
    })
}

/// The acquisition states and the drawable file of one result row.
pub(crate) fn locate(
    shared: &Path,
    row: &Value,
    system: &[Value],
) -> (Vec<Acquired>, Option<(PathBuf, u32)>) {
    let face = row_face(row);
    let own = || {
        let path = PathBuf::from(row["path"].as_str()?);
        (row["available"] != false && path.is_absolute() && regular_file(&path))
            .then_some((path, face?))
    };
    let twin = system_twin(row, system).and_then(|font| {
        let path = PathBuf::from(font["path"].as_str()?);
        regular_file(&path).then_some((path, row_face(font)?))
    });
    match row["origin"].as_str() {
        Some("system") => {
            let file = own();
            (vec![Acquired::Installed], file)
        }
        Some("import") => {
            let states = twin.iter().map(|_| Acquired::Installed).collect();
            (states, own().or(twin))
        }
        Some("catalog") => {
            let leaf = row["path"]
                .as_str()
                .map(Path::new)
                .and_then(Path::file_name);
            let digest = row["id"].as_str().and_then(|id| catalog_digest(id).ok());
            let managed = |dir: PathBuf| Some((managed_file(shared, &dir.join(leaf?))?, face?));
            let added = digest
                .and_then(|digest| managed(Path::new("fonts").join(format!("ktav-{digest}"))));
            let specimen =
                digest.and_then(|digest| managed(Path::new(".ktav/specimens").join(digest)));
            let states = [
                (Acquired::Installed, twin.is_some()),
                (Acquired::Added, added.is_some()),
                (Acquired::Specimen, specimen.is_some()),
            ]
            .into_iter()
            .filter_map(|(state, present)| present.then_some(state))
            .collect();
            (states, added.or(specimen).or(twin))
        }
        _ => {
            let states = twin.iter().map(|_| Acquired::Installed).collect();
            (states, twin)
        }
    }
}

/// Whether a font has a glyph for every visible character of the family name.
fn covers(has_char: impl Fn(u32) -> bool, family: &str) -> bool {
    !family.trim().is_empty()
        && family
            .chars()
            .all(|c| c.is_whitespace() || has_char(u32::from(c)))
}

/// The family name of a row drawn with its own drawable file as one P5 line, or None
/// when the row has none or the file lacks a glyph of the name (ADR 0167).
pub(crate) fn family_name(sofel: &Path, id: &str, ppem: u32) -> Result<Option<String>> {
    family_name_in(&FAMILY_NAMES, sofel, id, ppem)
}

/// The file, face, size, modification time, family and ppem of a drawn family name.
type FamilyKey = (PathBuf, u32, u64, SystemTime, String, u32);

/// Family name images drawn while the app runs (ADR 0220).
pub(crate) struct FamilyNames(BTreeMap<FamilyKey, Option<String>>);

const FAMILY_NAME_LIMIT: usize = 4096;

static FAMILY_NAMES: Mutex<FamilyNames> = Mutex::new(FamilyNames(BTreeMap::new()));

/// A remembered image for the same file, face, size, time, family and ppem, or a new
/// drawing that is remembered; a full store is emptied before it remembers (ADR 0220 I1).
fn family_name_in(
    names: &Mutex<FamilyNames>,
    sofel: &Path,
    id: &str,
    ppem: u32,
) -> Result<Option<String>> {
    let Some(file) = drawable(id) else {
        return Ok(None);
    };
    if file.family.contains(['\n', '\r']) {
        return Ok(None);
    }
    let key = fs::metadata(&file.path)
        .and_then(|metadata| Ok((metadata.len(), metadata.modified()?)))
        .ok()
        .map(|(size, time)| {
            let (path, family) = (file.path.clone(), file.family.clone());
            (path, file.face, size, time, family, ppem)
        });
    let remembered = key.as_ref().and_then(|key| {
        names
            .lock()
            .ok()
            .and_then(|known| known.0.get(key).cloned())
    });
    if let Some(image) = remembered {
        return Ok(image);
    }
    let image = draw_family_name(sofel, &file, ppem)?;
    if let (Some(key), Ok(mut known)) = (key, names.lock()) {
        if known.0.len() >= FAMILY_NAME_LIMIT {
            known.0.clear();
        }
        known.0.insert(key, image.clone());
    }
    Ok(image)
}

fn draw_family_name(sofel: &Path, file: &Drawable, ppem: u32) -> Result<Option<String>> {
    let covered = fs::read(&file.path)
        .ok()
        .and_then(|data| crate::cmap::parse(data).ok())
        .is_some_and(|map| covers(|c| map.has_char(c), &file.family));
    if !covered {
        return Ok(None);
    }
    crate::sofel_specimen::render(
        sofel,
        &file.path,
        &file.family,
        ppem,
        file.face,
        &crate::sofel_specimen::Shaping::default(),
    )
    .map(|lines| lines.into_iter().next().flatten())
}

fn annotate_rows(shared: &Path, fonts: Vec<Value>, system: &[Value]) -> Vec<Value> {
    let located: Vec<_> = fonts
        .into_iter()
        .map(|mut row| {
            let (states, file) = locate(shared, &row, system);
            row["acquired"] = json!(states);
            row["drawable"] = json!(file.is_some());
            let entry =
                file.zip(row["id"].as_str().map(str::to_owned))
                    .map(|((path, face), id)| {
                        let family = row["family"].as_str().unwrap_or_default().to_owned();
                        (id, Drawable { path, face, family })
                    });
            (row, entry)
        })
        .collect();
    if let Ok(mut known) = DRAWABLE.lock() {
        known.extend(located.iter().filter_map(|(_, entry)| entry.clone()));
    }
    located.into_iter().map(|(row, _)| row).collect()
}

pub(crate) fn catalog_update(shared: &Path, ktav: &Path, catalog: &KtavCatalog) -> Result<Value> {
    run(
        shared,
        ktav,
        catalog,
        &["catalog".into(), "update".into(), CATALOG_VERSION.into()],
    )
}

fn valid_digest(digest: &str) -> bool {
    digest.len() == 64
        && digest
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn catalog_digest(id: &str) -> Result<&str> {
    id.strip_prefix("catalog:")
        .filter(|digest| valid_digest(digest))
        .ok_or_else(|| "error[A07020]: カタログのフォントではないため、この操作はできません。「カタログ」の一覧からフォントを選んでください".to_owned())
}

pub(crate) fn is_catalog_package(path: &Path) -> bool {
    path.file_name()
        .and_then(OsStr::to_str)
        .and_then(|name| name.strip_prefix("ktav-"))
        .is_some_and(valid_digest)
}

struct Stage(PathBuf);

impl Drop for Stage {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn start_stage(root: &Path) -> Result<Stage> {
    for _ in 0..32 {
        let path = root.join(format!(
            ".aleph-ktav-stage-{}-{}",
            std::process::id(),
            STAGE.fetch_add(1, Ordering::Relaxed)
        ));
        match fs::create_dir(&path) {
            Ok(()) => return Ok(Stage(path)),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(with_cause(&format!("error[A07021]: {} に一時フォルダを作れませんでした。共有ライブラリのフォルダに書く権限と空き容量を確かめてから、もう一度操作してください", root.display()), err)),
        }
    }
    Err(format!(
        "error[A07022]: {} に一時フォルダを作れませんでした。フォルダの中の .aleph-ktav-stage- で始まる項目を消してから、もう一度操作してください",
        root.display()
    ))
}

fn install_result(result: &mut Value, stage: &Path, package: &Path) -> Result<()> {
    fn publish_path(value: &mut Value, stage: &Path, package: &Path) -> Result<()> {
        let path = Path::new(value.as_str().ok_or("error[A07023]: ktav の結果の出力パスを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?);
        let outside = || {
            format!(
                "error[A07024]: ktav の出力 {} が、指定した一時フォルダの直下にありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
                path.display()
            )
        };
        let relative = path.strip_prefix(stage).map_err(|_| outside())?;
        let mut parts = relative.components();
        let Some(Component::Normal(leaf)) = parts.next() else {
            return Err(outside());
        };
        if parts.next().is_some() {
            return Err(outside());
        }
        if !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file()) {
            return Err(format!(
                "error[A07025]: ktav の出力 {} が通常のファイルではありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
                path.display()
            ));
        }
        *value = Value::String(path_text(&package.join(leaf))?);
        Ok(())
    }

    publish_path(&mut result["font"], stage, package)?;
    let documents = result["documents"]
        .as_array()
        .ok_or("error[A07026]: ktav の結果のライセンス文書の一覧を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    if documents.is_empty() {
        return Err("error[A07027]: ktav の結果にライセンス文書がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".to_owned());
    }
    for key in ["documents", "saved", "reused"] {
        for path in result[key]
            .as_array_mut()
            .ok_or("error[A07028]: ktav の結果の出力の一覧を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?
        {
            publish_path(path, stage, package)?;
        }
    }
    Ok(())
}

fn copy_edition(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
    destination: &Path,
) -> Result<Value> {
    let result = run(
        shared,
        ktav,
        catalog,
        &[
            "copy".into(),
            "--to".into(),
            path_text(destination)?,
            "--".into(),
            id.into(),
        ],
    )?;
    if result.get("font_id").and_then(Value::as_str) != Some(id) {
        return Err("error[A07029]: ktav の結果が、選んだ版と違います。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".to_owned());
    }
    Ok(result)
}

pub(crate) fn copy(shared: &Path, ktav: &Path, catalog: &KtavCatalog, id: &str) -> Result<Value> {
    let digest = catalog_digest(id)?;
    let fonts = fonts_root(shared)?;
    let package = fonts.join(format!("ktav-{digest}"));
    if fs::symlink_metadata(&package).is_ok() {
        return Err(format!(
            "error[A07030]: この版はすでに共有ライブラリの {} にあります。「共有アセット」の一覧から使ってください",
            package.display()
        ));
    }
    let temporary = start_stage(&fonts)?;
    let mut result = copy_edition(shared, ktav, catalog, id, &temporary.0)?;
    install_result(&mut result, &temporary.0, &package)?;
    crate::fsops::rename_without_replacing(&temporary.0, &package).map_err(|err| {
        with_cause(&format!("error[A07031]: 版を {} に置けませんでした。共有ライブラリのフォルダに書く権限を確かめてから、もう一度「共有アセットに追加」を押してください", package.display()), err)
    })?;
    Ok(result)
}

/// Resolves a searched `system` or `local` font ID via `ktav show` and imports its file
/// into shared assets without accepting a path from the WebView (ADR 0306).
pub(crate) fn copy_searched(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
) -> Result<Value> {
    if !(id.starts_with("system-") || id.starts_with("system:") || id.starts_with("local-")) {
        return Err("error[A07065]: システムフォントまたは手元のフォントではないため、この操作では追加できません。カタログから選ぶか、フォントファイルをドロップして取り込んでください".to_owned());
    }
    let entry = run(
        shared,
        ktav,
        catalog,
        &["show".into(), "--".into(), id.into()],
    )?;
    if entry.get("id").and_then(Value::as_str) != Some(id) {
        return Err("error[A07029]: ktav の結果が、選んだ版と違います。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".to_owned());
    }
    match entry["origin"].as_str() {
        Some("system" | "local") => {}
        Some("import") => {
            return Err("error[A07066]: このフォントはすでに共有アセットに取り込み済みです。「共有アセット」の一覧から使ってください".to_owned());
        }
        _ => {
            return Err("error[A07065]: システムフォントまたは手元のフォントではないため、この操作では追加できません。カタログから選ぶか、フォントファイルをドロップして取り込んでください".to_owned());
        }
    }
    if entry["available"].as_bool() == Some(false) {
        return Err("error[A07067]: フォントのファイルを読めないため、共有アセットに追加できません。フォントファイルがあるかを確かめてから、もう一度操作してください".to_owned());
    }
    let raw_path = entry["path"]
        .as_str()
        .filter(|path| !path.is_empty())
        .ok_or("error[A07035]: ktav の結果にフォントのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    let path = Path::new(raw_path);
    if !path.is_absolute() || !fs::metadata(path).is_ok_and(|metadata| metadata.is_file()) {
        return Err(format!(
            "error[A07068]: フォントファイル {} が見つからないか、通常のファイルではないため、共有アセットに追加できません。フォントファイルがあるかを確かめてから、もう一度操作してください",
            path.display()
        ));
    }
    let resolved = path.canonicalize().map_err(|err| {
        with_cause(
            &format!(
                "error[A07069]: フォントファイル {} を読めませんでした。ファイルがあるかを確かめてから、もう一度操作してください",
                path.display()
            ),
            err,
        )
    })?;
    let imported = import(shared, ktav, catalog, &resolved)?;
    let font_path = imported
        .as_array()
        .and_then(|rows| rows.first())
        .unwrap_or(&imported)
        .get("path")
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())
        .ok_or("error[A07070]: ktav の取り込み結果にフォントのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    Ok(json!({ "font": font_path }))
}

#[derive(Clone, Serialize)]
pub(crate) struct Specimen {
    path: String,
    face: u32,
}

fn specimen_root(shared: &Path, id: &str) -> Result<PathBuf> {
    let digest = catalog_digest(id)?;
    let state = child_dir(shared, ".ktav", 0o700)?;
    let root = child_dir(&state, "specimens", 0o700)?;
    child_dir(&root, digest, 0o700)
}

fn specimen_face(entry: &Value, id: &str) -> Result<u32> {
    if entry.get("id").and_then(Value::as_str) != Some(id) {
        return Err("error[A07029]: ktav の結果が、選んだ版と違います。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".to_owned());
    }
    entry["face"]
        .as_u64()
        .and_then(|face| u32::try_from(face).ok())
        .ok_or_else(|| "error[A07032]: ktav の結果のフェイス番号を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".to_owned())
}

fn imported_specimen(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
) -> Result<Specimen> {
    let (package, expected_face) = id
        .split_once(':')
        .filter(|(package, _)| package.strip_prefix("import-").is_some_and(valid_digest))
        .and_then(|(package, face)| face.parse::<u32>().ok().map(|face| (package, face)))
        .ok_or_else(|| internal("error[A07033]: 取り込み済みフォントの ID の形が違います"))?;
    let entry = run(
        shared,
        ktav,
        catalog,
        &["show".into(), "--".into(), id.into()],
    )?;
    let face = specimen_face(&entry, id)?;
    if entry["origin"].as_str() != Some("import") || face != expected_face {
        return Err("error[A07034]: ktav の結果が、選んだ取り込み済みフォントと違います。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    }
    let shared = shared
        .canonicalize()
        .map_err(|err| unopened_library(shared, err))?;
    let font_dir = Path::new(".ktav/local/fonts").join(package).join("font");
    let path = Path::new(
        entry["path"]
            .as_str()
            .ok_or("error[A07035]: ktav の結果にフォントのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?,
    );
    let file = path
        .strip_prefix(shared.join(&font_dir))
        .ok()
        .and_then(|suffix| {
            let mut parts = suffix.components();
            match (parts.next(), parts.next()) {
                (Some(Component::Normal(file)), None) => Some(file),
                _ => None,
            }
        })
        .ok_or_else(|| {
            format!(
                "error[A07036]: ktav の結果のフォント {} が、取り込み済みフォントの保存先にありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
                path.display()
            )
        })?;
    let unreadable = |err: io::Error| {
        with_cause(&format!("error[A07037]: 取り込み済みフォント {} を読めませんでした。ライブラリの「取り込み」で、フォントを取り込みなおしてください", path.display()), err)
    };
    let anchor = relative::directory(&shared).map_err(|err| unopened_library(&shared, err))?;
    let dir = relative::parent(&anchor, &font_dir.join(file)).map_err(unreadable)?;
    let kind = relative::entry_kind(&dir, file).map_err(unreadable)?;
    if kind != EntryKind::File {
        return Err(format!(
            "error[A07038]: 取り込み済みフォント {} が通常のファイルではありません。ライブラリの「取り込み」で、フォントを取り込みなおしてください",
            path.display()
        ));
    }
    Ok(Specimen {
        path: path_text(&shared.join(font_dir).join(file))?,
        face,
    })
}

pub(crate) fn specimen(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
) -> Result<Specimen> {
    let found = if id.starts_with("import-") {
        imported_specimen(shared, ktav, catalog, id)
    } else {
        checked_catalog_specimen(shared, ktav, catalog, id)
    }?;
    // the pair the page gives back is the one remembered (docs/adr/0334)
    let found = Specimen {
        path: crate::web_path::shown(Path::new(&found.path))?,
        ..found
    };
    remember_specimen(&found)?;
    Ok(found)
}

/// The size and modification time of a regular file, not following links.
fn file_stamp(path: &Path) -> Option<(u64, SystemTime)> {
    fs::symlink_metadata(path)
        .ok()
        .filter(fs::Metadata::is_file)
        .and_then(|metadata| Some((metadata.len(), metadata.modified().ok()?)))
}

/// A catalog specimen Aleph checked: its file, size, modification time and epoch.
#[derive(Clone)]
struct CheckedSpecimen {
    found: Specimen,
    stamp: (u64, SystemTime),
    epoch: u64,
}

/// Catalog specimens checked while the app runs, by shared library and font id (ADR 0220).
static CHECKED_SPECIMENS: Mutex<BTreeMap<(PathBuf, String), CheckedSpecimen>> =
    Mutex::new(BTreeMap::new());

/// A remembered specimen whose file keeps its size and time within the same epoch, or
/// else the specimen `catalog_specimen` checks again (ADR 0220 I3).
fn checked_catalog_specimen(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
) -> Result<Specimen> {
    let key = (shared.to_path_buf(), id.to_owned());
    let epoch = cache_epoch(shared)?;
    let remembered = locked(&CHECKED_SPECIMENS)?.remove(&key).filter(|checked| {
        checked.epoch == epoch && file_stamp(Path::new(&checked.found.path)) == Some(checked.stamp)
    });
    let checked = match remembered {
        Some(checked) => checked,
        None => {
            let found = catalog_specimen(shared, ktav, catalog, id, epoch)?;
            let stamp =
                file_stamp(Path::new(&found.path)).ok_or_else(|| missing_specimen(&found.path))?;
            CheckedSpecimen {
                found,
                stamp,
                epoch,
            }
        }
    };
    let found = checked.found.clone();
    locked(&CHECKED_SPECIMENS)?.insert(key, checked);
    Ok(found)
}

/// The (path, face) pairs `specimen` returned while the app runs (ADR 0198 I4).
static SPECIMENS: Mutex<BTreeSet<(String, u32)>> = Mutex::new(BTreeSet::new());

fn remember_specimen(found: &Specimen) -> Result<()> {
    locked(&SPECIMENS).map(|mut known| {
        known.insert((found.path.clone(), found.face));
    })
}

fn missing_specimen(path: &str) -> String {
    format!(
        "error[A07039]: 見本のファイル {path} がありません。フォントを選びなおして、見本を開きなおしてください"
    )
}

fn remembered_specimen(path: &str, face: u32) -> bool {
    SPECIMENS
        .lock()
        .is_ok_and(|known| known.contains(&(path.to_owned(), face)))
}

/// The first face of a `ktav font inspect` result.
fn first_face(result: Value) -> Result<Value> {
    match result
        .get("faces")
        .and_then(Value::as_array)
        .and_then(|faces| faces.first())
    {
        Some(face) if face.is_object() => Ok(face.clone()),
        _ => Err("error[A07040]: ktav の結果にフェイスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".to_owned()),
    }
}

/// The features and axes of a specimen face, read with `ktav font inspect` from the same
/// file Sofel draws (ADR 0198). Only pairs `specimen` returned, and only while the file
/// is there, reach ktav (I4).
pub(crate) fn inspect(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    path: &str,
    face: u32,
) -> Result<Value> {
    if !remembered_specimen(path, face) {
        return Err(internal(
            "error[A07041]: 見本として開いていないファイルの機能を読もうとしました",
        ));
    }
    if !regular_file(Path::new(path)) {
        return Err(missing_specimen(path));
    }
    let args = [
        "font".into(),
        "inspect".into(),
        "--file".into(),
        path.to_owned(),
        "--face".into(),
        face.to_string(),
    ];
    first_face(run(shared, ktav, catalog, &args)?)
}

/// The text for a configured ktav that has no `font batch` (ktav ADR 0061), such as the
/// bundled 1.0.0-rc7 (ADR 0269).
pub(crate) const BATCH_UNSUPPORTED: &str = "error[A07042]: 設定の ktav はフォントの一括編集（font batch）を持たないため、字形を開けず、別名でも保存できません。設定の「Golem・shem・ktav・Sofel」で、font batch を持つ ktav を選んでから、もう一度操作してください";

/// The text for a configured ktav that has `font batch` but reads neither a few glyphs nor
/// axis values (before ktav ADR 0091).
pub(crate) const GLYPHS_UNSUPPORTED: &str = "error[A07043]: 設定の ktav は軸の値での字形の読み取り（--glyphs と --variations）を持たないため、字形を読めませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください";

static BATCH_FILE: AtomicU64 = AtomicU64::new(0);

/// The text of a failed `font batch` call. A ktav that does not know the subcommand
/// gets `BATCH_UNSUPPORTED`; a refused operation is named by its number (ADR 0269 I3).
/// `edits` is the batch file Aleph wrote, which ktav names but the user never saw.
fn batch_failure(failure: Failure, edits: Option<&str>) -> String {
    let Failure::Refused {
        code,
        reason,
        message,
        path,
    } = failure
    else {
        return failure.text();
    };
    if let Some(line) = message
        .lines()
        .find(|line| line.contains("unrecognized subcommand 'batch'"))
    {
        return with_cause(BATCH_UNSUPPORTED, line.trim());
    }
    if let Some(line) = message.lines().find(|line| {
        ["--glyphs", "--variations"]
            .iter()
            .any(|option| line.contains(&format!("unexpected argument '{option}'")))
    }) {
        return with_cause(GLYPHS_UNSUPPORTED, line.trim());
    }
    let path = path.filter(|path| Some(path.as_str()) != edits);
    let operation = message
        .strip_prefix("Operation ")
        .and_then(|rest| rest.split_once(':'))
        .and_then(|(number, _)| number.parse::<u64>().ok());
    match (operation, edits) {
        (Some(number), Some(_)) => with_cause(
            &format!("error[A07047]: ktav が変更列の操作 {number} を拒んだため、別名で保存しませんでした。試し組みで操作 {number} を直してから、もう一度保存してください"),
            match path {
                Some(path) => format!("{path}: {message}"),
                None => message,
            },
        ),
        _ => Failure::Refused {
            code,
            reason,
            message,
            path,
        }
        .text(),
    }
}

/// Read the exact edition and face by ID without fetching a specimen or applying edits.
pub(crate) fn inspect_batch(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
) -> Result<Value> {
    run_state(
        shared,
        ktav,
        catalog,
        &[
            "font".into(),
            "batch".into(),
            "inspect".into(),
            "--".into(),
            id.into(),
        ],
    )
    .map_err(|failure| batch_failure(failure, None))
}

/// The glyph IDs and axis values of a read as ktav's `--glyphs` and `--variations` take them.
/// No values means the defaults, and then `--variations` is left out.
fn glyph_options(glyphs: &[u32], values: &BTreeMap<String, f64>) -> Result<Vec<String>> {
    if glyphs.is_empty() || glyphs.iter().any(|glyph| *glyph > u32::from(u16::MAX)) {
        return Err(internal(
            "error[A07044]: フォントに無いグリフ ID の字形を読もうとしました",
        ));
    }
    // ktav splits the list at commas and spaces, and a tag from its value at `=`.
    let tag = |tag: &str| {
        tag.len() == 4
            && tag
                .bytes()
                .all(|byte| byte.is_ascii_graphic() && !b",=\"'".contains(&byte))
    };
    if values
        .iter()
        .any(|(name, value)| !tag(name) || !value.is_finite())
    {
        return Err(internal(
            "error[A07045]: 可変軸の値として読めない値で字形を読もうとしました",
        ));
    }
    let list = |items: Vec<String>| items.join(",");
    let mut options = vec![
        "--glyphs".into(),
        list(glyphs.iter().map(u32::to_string).collect()),
    ];
    if !values.is_empty() {
        options.push("--variations".into());
        options.push(list(
            values
                .iter()
                .map(|(tag, value)| format!("{tag}={value}"))
                .collect(),
        ));
    }
    Ok(options)
}

/// Read a few glyphs, their components and the metrics at axis values (ADR 0364, ktav ADR 0091).
pub(crate) fn inspect_glyphs(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
    glyphs: &[u32],
    values: &BTreeMap<String, f64>,
) -> Result<Value> {
    let mut args = vec!["font".into(), "batch".into(), "inspect".into()];
    args.extend(glyph_options(glyphs, values)?);
    args.extend(["--".into(), id.into()]);
    run_state(shared, ktav, catalog, &args).map_err(|failure| batch_failure(failure, None))
}

/// Whether `batch` has the shape of a version-one (ktav ADR 0055) or version-two
/// (ktav ADR 0077) batch; ktav checks the operations.
fn supported_batch(batch: &Value) -> bool {
    if !batch["sha256"].is_string() || !batch["face"].is_u64() || !batch["edits"].is_array() {
        return false;
    }
    match batch["version"].as_u64() {
        Some(1) => batch.get("axes").is_none(),
        Some(2) => match batch.get("axes") {
            None | Some(Value::Null) => true,
            Some(Value::Object(axes)) => axes
                .values()
                .all(|value| value.as_f64().is_some_and(f64::is_finite)),
            Some(_) => false,
        },
        _ => false,
    }
}

/// Write the tried batch (version 1 or 2) to a file and publish the edited face of `id`
/// into `to` with `ktav font batch apply` (ADR 0269, ADR 0296). The result names ktav's
/// font and record.
pub(crate) fn apply_batch(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
    batch: &Value,
    to: &Path,
) -> Result<Value> {
    if !supported_batch(batch) {
        return Err(internal(
            "error[A07048]: 版 1 または版 2 の形式でない変更列を保存しようとしました",
        ));
    }
    if !to.is_absolute() {
        return Err(internal("error[A07049]: 保存先に相対パスを渡しました"));
    }
    let to = path_text(to)?;
    let file = std::env::temp_dir().join(format!(
        "aleph-font-batch-{}-{}.json",
        std::process::id(),
        BATCH_FILE.fetch_add(1, Ordering::Relaxed)
    ));
    let edits = path_text(&file)?;
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&file)
        .and_then(|mut out| io::Write::write_all(&mut out, batch.to_string().as_bytes()))
        .map_err(|err| {
            with_cause(&format!("error[A07050]: 変更列を一時ファイル {edits} に書けませんでした。一時フォルダに書く権限と空きがあるかを確かめてから、もう一度保存してください"), err)
        })?;
    let result = run_state(
        shared,
        ktav,
        catalog,
        &[
            "font".into(),
            "batch".into(),
            "apply".into(),
            "--to".into(),
            to,
            "--".into(),
            id.into(),
            edits.clone(),
        ],
    );
    let _ = fs::remove_file(&file);
    let saved = result.map_err(|failure| batch_failure(failure, Some(&edits)))?;
    match (saved["font"].is_string(), saved["record"].is_string()) {
        (true, true) => Ok(saved),
        _ => Err("error[A07051]: ktav の保存の結果にフォントか記録のパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into()),
    }
}

/// Serializes catalog specimen fetches, so that concurrent openings share one extraction.
static SPECIMEN_FETCH: Mutex<()> = Mutex::new(());
/// Counts the clearings of each shared library's specimen cache; a fetch publishes only
/// within the epoch it started in.
static CACHE_EPOCH: Mutex<BTreeMap<PathBuf, u64>> = Mutex::new(BTreeMap::new());

fn cache_epoch(shared: &Path) -> Result<u64> {
    locked(&CACHE_EPOCH).map(|epochs| epochs.get(shared).copied().unwrap_or(0))
}

/// A managed file whose contents match the SHA-256 ktav records for the edition.
fn verified_file(shared: &Path, path: &Path, sha256: &str) -> Option<PathBuf> {
    managed_file(shared, path).filter(|file| {
        crate::sha256::file_hex(file).is_ok_and(|digest| digest.eq_ignore_ascii_case(sha256))
    })
}

/// A catalog specimen: a verified cached or shared copy, or else one new extraction of
/// that edition, published only if the cache was not cleared since `epoch` (ADR 0171).
fn catalog_specimen(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    id: &str,
    epoch: u64,
) -> Result<Specimen> {
    let digest = catalog_digest(id)?;
    let _fetch = locked(&SPECIMEN_FETCH)?;
    let edition = run(
        shared,
        ktav,
        catalog,
        &["show".into(), "--".into(), id.into()],
    )?;
    let face = specimen_face(&edition, id)?;
    let sha256 = edition["sha256"]
        .as_str()
        .filter(|sha| !sha.is_empty())
        .ok_or("error[A07052]: ktav の結果にフォントの SHA-256 がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    let leaf = edition["path"]
        .as_str()
        .and_then(|path| Path::new(path).file_name())
        .ok_or("error[A07035]: ktav の結果にフォントのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    let cached = [
        Path::new("fonts").join(format!("ktav-{digest}")),
        Path::new(".ktav/specimens").join(digest),
    ]
    .into_iter()
    .find_map(|dir| verified_file(shared, &dir.join(leaf), sha256));
    if let Some(path) = cached {
        let path = path_text(&path)?;
        return Ok(Specimen { path, face });
    }

    let target = specimen_root(shared, id)?;
    let root = target
        .parent()
        .ok_or_else(|| internal("error[A07053]: 見本の保存先に親のフォルダがありません"))?
        .to_owned();
    let stage = start_stage(&root)?;
    let mut result = copy_edition(shared, ktav, catalog, id, &stage.0)?;
    install_result(&mut result, &stage.0, &target)?;
    if verified_file(shared, &relative_to(shared, &stage.0.join(leaf))?, sha256).is_none() {
        return Err("error[A07054]: ktav が取り出したフォントの中身が、ktav の記録と違います。「キャッシュを削除」を押してから、もう一度見本を開いてください".to_owned());
    }
    let epochs = locked(&CACHE_EPOCH)?;
    if epochs.get(shared).copied().unwrap_or(0) != epoch {
        drop(epochs);
        drop(stage);
        let _ = fs::remove_dir(&target);
        // The extraction ktav made for this request belongs to the cleared cache too.
        run(shared, ktav, catalog, &["cache".into(), "clear".into()])?;
        return Err("error[A07055]: 見本を取り出しているあいだに、見本のキャッシュが削除されました。もう一度見本を開いてください".to_owned());
    }
    let unplaced = |err: io::Error| {
        with_cause(&format!("error[A07056]: 見本を {} に置けませんでした。共有ライブラリのフォルダに書く権限を確かめてから、もう一度見本を開いてください", target.display()), err)
    };
    fs::remove_dir_all(&target).map_err(unplaced)?;
    fs::rename(&stage.0, &target).map_err(unplaced)?;
    drop(epochs);
    let path = result["font"]
        .as_str()
        .ok_or("error[A07057]: ktav の結果のフォントの出力パスを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?
        .to_owned();
    Ok(Specimen { path, face })
}

fn relative_to(shared: &Path, path: &Path) -> Result<PathBuf> {
    path.strip_prefix(shared)
        .map(Path::to_path_buf)
        .map_err(|_| {
            internal(&format!(
                "error[A07058]: 一時フォルダ {} が共有ライブラリの外にあります",
                path.display()
            ))
        })
}

/// Bytes in a tree, not following links.
fn tree_size(path: &Path) -> u64 {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => metadata.len(),
        Ok(metadata) if metadata.is_dir() => fs::read_dir(path)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| tree_size(&entry.path()))
                    .sum()
            })
            .unwrap_or(0),
        _ => 0,
    }
}

/// The extracted bundles and abandoned extractions that `ktav cache clear` removes.
fn ktav_extractions(shared: &Path) -> Vec<PathBuf> {
    let cache = shared.join(".ktav/cache/fonts");
    fs::read_dir(&cache)
        .map(|entries| {
            entries
                .flatten()
                .filter(|entry| {
                    let name = entry.file_name();
                    let name = name.to_string_lossy();
                    entry.file_type().is_ok_and(|kind| kind.is_dir())
                        && (name.starts_with("bundle-") || name.starts_with(".extract-"))
                })
                .map(|entry| entry.path())
                .collect()
        })
        .unwrap_or_default()
}

/// The bytes of the current shared library's specimen cache (ADR 0171 I5).
pub(crate) fn specimen_cache_size(shared: &Path) -> Result<u64> {
    let specimens = tree_size(&shared.join(".ktav/specimens"));
    let extractions: u64 = ktav_extractions(shared)
        .iter()
        .map(|dir| tree_size(dir))
        .sum();
    Ok(specimens + extractions)
}

/// Removes the specimens and ktav's extractions, and returns the size left (ADR 0171).
pub(crate) fn clear_specimen_cache(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
) -> Result<u64> {
    {
        let mut epochs = locked(&CACHE_EPOCH)?;
        *epochs.entry(shared.to_path_buf()).or_default() += 1;
        let specimens = shared.join(".ktav/specimens");
        let unreadable = |err: io::Error| {
            with_cause(&format!("error[A07059]: 見本のキャッシュ {} を読めませんでした。読む権限を確かめてから、もう一度「キャッシュを削除」を押してください", specimens.display()), err)
        };
        match fs::symlink_metadata(&specimens) {
            Ok(metadata) if metadata.is_dir() => {
                for entry in fs::read_dir(&specimens).map_err(unreadable)? {
                    let path = entry.map_err(unreadable)?.path();
                    let removed = match fs::symlink_metadata(&path) {
                        Ok(metadata) if metadata.is_dir() => fs::remove_dir_all(&path),
                        _ => fs::remove_file(&path),
                    };
                    removed.map_err(|err| {
                        with_cause(&format!("error[A07060]: 見本のキャッシュの {} を消せませんでした。書く権限を確かめてから、もう一度「キャッシュを削除」を押してください", path.display()), err)
                    })?;
                }
            }
            Ok(_) => {
                return Err(format!(
                    "error[A07061]: 見本のキャッシュ {} がフォルダではありません。その項目を共有ライブラリの外に移してから、もう一度「キャッシュを削除」を押してください",
                    specimens.display()
                ))
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => (),
            Err(err) => return Err(unreadable(err)),
        }
    }
    run(shared, ktav, catalog, &["cache".into(), "clear".into()])?;
    specimen_cache_size(shared)
}

pub(crate) fn approved_font_drop(path: &Path, dropped: &[PathBuf]) -> Result<PathBuf> {
    let extension = path
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !path.is_absolute()
        || !matches!(extension.as_str(), "ttf" | "otf" | "ttc" | "otc")
        || !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file())
    {
        return Err(format!(
            "error[A07062]: {} はフォントファイルではないため、取り込めません。拡張子が ttf、otf、ttc、otc の通常のファイルをドロップしてください",
            path.display()
        ));
    }
    let resolved = path.canonicalize().map_err(|err| {
        with_cause(&format!("error[A07063]: {} を読めませんでした。ファイルがあるかを確かめてから、もう一度ドロップしてください", path.display()), err)
    })?;
    if !dropped
        .iter()
        .any(|allowed| allowed.canonicalize().is_ok_and(|path| path == resolved))
    {
        return Err(format!(
            "error[A07064]: {} は Finder からドロップしたファイルではないため、取り込めません。Finder からファイルをもう一度ドロップしてください",
            path.display()
        ));
    }
    Ok(resolved)
}

pub(crate) fn import(
    shared: &Path,
    ktav: &Path,
    catalog: &KtavCatalog,
    path: &Path,
) -> Result<Value> {
    run(
        shared,
        ktav,
        catalog,
        &["import".into(), "--".into(), path_text(path)?],
    )
}

fn font_memos_path(shared: &Path) -> PathBuf {
    shared.join("ktav").join("font-memos.json")
}

fn read_font_memos(path: &Path) -> Result<BTreeMap<String, String>> {
    match fs::read_to_string(path) {
        Ok(raw) => serde_json::from_str(&raw).map_err(|err| {
            with_cause(
                &format!(
                    "error[A07176]: フォントメモ {} の形式が正しくありません。ファイルを確認してください",
                    path.display()
                ),
                err,
            )
        }),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(err) => Err(with_cause(
            &format!(
                "error[A07177]: フォントメモ {} を読めませんでした。読む権限があるかを確かめてから、もう一度操作してください",
                path.display()
            ),
            err,
        )),
    }
}

/// Reads the saved memo for a font ID from `ktav/font-memos.json` (ADR 0305).
pub(crate) fn font_memo(shared: &Path, id: &str) -> Result<String> {
    let _access = locked(&MEMO_ACCESS)?;
    relative::directory(shared).map_err(|err| unopened_library(shared, err))?;
    let memos = read_font_memos(&font_memos_path(shared))?;
    Ok(memos.get(id).cloned().unwrap_or_default())
}

/// Saves or deletes a memo for a font ID in `ktav/font-memos.json` atomically (ADR 0305).
pub(crate) fn save_font_memo(shared: &Path, id: &str, memo: &str) -> Result<()> {
    if id.is_empty() {
        return Err("error[A07178]: フォント ID が空のため、メモを保存できません".to_owned());
    }
    let _access = locked(&MEMO_ACCESS)?;
    let dir = child_dir(shared, "ktav", 0o777)?;
    let path = dir.join("font-memos.json");
    let mut memos = read_font_memos(&path)?;
    if memo.is_empty() {
        memos.remove(id);
    } else {
        memos.insert(id.to_owned(), memo.to_owned());
    }
    let content = serde_json::to_string_pretty(&memos).map_err(|err| {
        internal(&format!(
            "error[A07179]: フォントメモを JSON にできませんでした: {err}"
        ))
    })?;
    let temp = dir.join(format!(
        ".font-memos-{}-{}",
        std::process::id(),
        STAGE.fetch_add(1, Ordering::Relaxed)
    ));
    let unwritten = |err: io::Error| {
        with_cause(
            &format!(
                "error[A07180]: フォントメモ {} を保存できませんでした。共有ライブラリのフォルダに書く権限と空き容量を確かめてから、もう一度操作してください",
                path.display()
            ),
            err,
        )
    };
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(unwritten)?;
    let result = (|| {
        io::Write::write_all(&mut file, content.as_bytes())?;
        file.sync_all()?;
        fs::rename(&temp, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(unwritten)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    use crate::platform::testkit;

    fn test_catalog(sandbox: &Path) -> KtavCatalog {
        let dir = sandbox.join("catalog-dir");
        fs::create_dir_all(&dir).unwrap();
        KtavCatalog::Custom { path: dir }
    }

    /// A fake ktav that leaves its process id in `pid.txt` beside it and then runs `body`.
    fn searching_ktav(sandbox: &Path, body: &str) -> PathBuf {
        testkit::fake_tool(
            sandbox,
            "ktav",
            &format!(
                "echo $$ > {}\n{body}\n",
                testkit::quoted(&sandbox.join("pid.txt"))
            ),
        )
    }

    fn system_search(sandbox: &Path, ktav: &Path, wait: &SearchWait) -> Result<Value> {
        let catalog = test_catalog(sandbox);
        search_within(sandbox, ktav, &catalog, String::new(), Source::System, wait)
    }

    /// A lock of the test's own, so that the ktav runs of other tests do not use up its limit.
    fn own_access() -> &'static Mutex<()> {
        Box::leak(Box::new(Mutex::new(())))
    }

    /// Holds `STATE_ACCESS` in another thread until the sender is used or dropped.
    fn hold_state() -> (std::sync::mpsc::Sender<()>, std::thread::JoinHandle<()>) {
        let (release, released) = std::sync::mpsc::channel::<()>();
        let (held, holding) = std::sync::mpsc::channel::<()>();
        let holder = std::thread::spawn(move || {
            let _access = STATE_ACCESS.lock();
            let _ = held.send(());
            let _ = released.recv();
        });
        holding.recv().unwrap();
        (release, holder)
    }

    #[test]
    fn adr0327_i2_a_held_lock_ends_the_search_at_the_limit() {
        let sandbox = testdir::fresh("adr0327-held");
        let ktav = searching_ktav(&sandbox, "echo '[]'");
        let (release, holder) = hold_state();
        let (told, tells) = std::sync::mpsc::channel();
        let limit = Duration::from_millis(300);
        let wait = SearchWait::new(limit, move |waiting| told.send(waiting).unwrap());
        let started = Instant::now();
        let result = system_search(&sandbox, &ktav, &wait);
        let took = started.elapsed();
        release.send(()).unwrap();
        holder.join().unwrap();

        let error = result.unwrap_err();
        assert!(
            error.contains("ほかのフォントの操作") && error.contains("0.3 秒で終わりませんでした"),
            "{error}"
        );
        assert!(took >= limit, "{took:?}");
        assert_eq!(tells.try_iter().collect::<Vec<_>>(), [true]);
        assert!(!sandbox.join("pid.txt").exists(), "ktav must not start");
    }

    #[test]
    fn adr0327_i1_a_lock_freed_before_the_limit_lets_the_search_answer() {
        let sandbox = testdir::fresh("adr0327-freed");
        let ktav = searching_ktav(&sandbox, r#"echo '[{"origin":"system"}]'"#);
        let (release, holder) = hold_state();
        let (told, tells) = std::sync::mpsc::channel();
        // The lock is freed once the search says that it waits, so the time of the machine does not matter.
        let release = Mutex::new(Some(release));
        let wait = SearchWait::new(Duration::from_secs(60), move |waiting| {
            told.send(waiting).unwrap();
            drop(release.lock().unwrap().take());
        });
        let result = system_search(&sandbox, &ktav, &wait).unwrap();
        holder.join().unwrap();
        assert_eq!(result["fonts"].as_array().unwrap().len(), 1);
        assert_eq!(tells.try_iter().collect::<Vec<_>>(), [true, false]);
    }

    #[test]
    fn adr0327_i1_i2_a_lock_is_tried_once_more_at_the_limit() {
        // Freed in the last sleep before the limit: the last try takes it.
        let access = own_access();
        let wait = SearchWait::new(Duration::ZERO, |_| ()).with_access(access);
        assert!(
            wait.lock().is_ok(),
            "a free lock is taken even at the limit"
        );
        let _held = access.lock().unwrap();
        assert!(wait.lock().is_err());
    }

    #[test]
    fn adr0327_i1_a_slow_ktav_is_stopped_at_the_limit_with_its_children() {
        let sandbox = testdir::fresh("adr0327-slow");
        let ktav = searching_ktav(&sandbox, "sleep 600 &\nwait");
        let limit = Duration::from_secs(3);
        let access = own_access();
        let started = Instant::now();
        let wait = SearchWait::new(limit, |_| ()).with_access(access);
        let error = system_search(&sandbox, &ktav, &wait).unwrap_err();
        let took = started.elapsed();
        assert!(
            error.starts_with("error[A07014]: 検索が 3 秒で終わりませんでした"),
            "{error}"
        );
        assert!(took >= limit && took < Duration::from_secs(300), "{took:?}");
        crate::process::assert_stopped_outputs_end();
        // The lock is free again for the next operation.
        assert!(access.try_lock().is_ok());
    }

    #[test]
    fn adr0327_i1_the_limit_covers_the_second_ktav_run_too() {
        let sandbox = testdir::fresh("adr0327-second");
        // The search of the scope answers at once, and the one for the system fonts does not.
        let ktav = searching_ktav(
            &sandbox,
            r#"case "$*" in *"--source system"*) exec sleep 600;; esac; echo '[]'"#,
        );
        let catalog = test_catalog(&sandbox);
        let error = search_within(
            &sandbox,
            &ktav,
            &catalog,
            String::new(),
            Source::Catalog,
            &SearchWait::new(Duration::from_secs(3), |_| ()).with_access(own_access()),
        )
        .unwrap_err();
        assert!(
            error.starts_with("error[A07014]: 検索が 3 秒で終わりませんでした"),
            "{error}"
        );
    }

    // ADR 0327: the log that tells where a search stopped
    #[test]
    fn the_search_log_names_the_search_the_step_and_the_time() {
        let at = std::time::UNIX_EPOCH + Duration::from_millis(1_700_000_000_250);
        assert_eq!(
            search_log_line(7, "lock acquired", at),
            "aleph: font search 7: lock acquired at 1700000000.250 (UNIX time)"
        );
    }

    #[test]
    fn adr0181_i1_i3_search_scope_controls_ktav_arguments() {
        let shared = testdir::fresh("ktav-search-scopes");
        let catalog = test_catalog(&shared);
        let ktav = testkit::fake_tool(
            &shared,
            "ktav",
            r#"[ "$1" = --state-dir ] && [ "$3" = --catalog-dir ] && [ "$5" = --json ] && [ "$6" = search ] || exit 1
shift 6
[ -e args.txt ] || printf '%s\n' "$@" > args.txt
echo "$*" >> calls.txt
printf '[{"origin":"catalog"},{"origin":"local"},{"origin":"import"},{"origin":"system"}]\n'
"#,
        );

        for (scope, flag) in [
            ("all", None),
            ("catalog", Some("catalog")),
            ("local", Some("local")),
            ("import", Some("import")),
            ("system", Some("system")),
        ] {
            let _ = fs::remove_file(shared.join("args.txt"));
            let _ = fs::remove_file(shared.join("calls.txt"));
            let source = serde_json::from_value(json!(scope)).unwrap();
            let result = search(&shared, &ktav, &catalog, "-font".into(), source).unwrap();
            let args = fs::read_to_string(shared.join("args.txt")).unwrap();
            // ADR 0167: scopes without system fonts also ask for them, with the same query.
            let calls = fs::read_to_string(shared.join("calls.txt")).unwrap();
            let extra = matches!(scope, "catalog" | "local" | "import");
            assert_eq!(calls.lines().count(), if extra { 2 } else { 1 }, "{scope}");
            if extra {
                assert_eq!(calls.lines().nth(1), Some("--source system -- -font"));
            }
            let expected = flag.map_or_else(
                || "--\n-font\n".to_owned(),
                |flag| format!("--source\n{flag}\n--\n-font\n"),
            );
            assert_eq!(args, expected);
            assert_eq!(result["catalog_available"], false);
            assert_eq!(result["fonts"].as_array().unwrap().len(), 4);
        }
    }

    /// A fake ktav that shows one catalog edition, extracts it on copy (counting the
    /// extractions), and clears its extraction cache.
    fn specimen_ktav(sandbox: &Path, digest: &str) -> PathBuf {
        let sha = crate::sha256::hex(b"font bytes");
        testkit::fake_tool(
            sandbox,
            "ktav",
            &format!(
                r#"{json}state="$2"
shift 5
case "$1" in
show)
  echo show >> {shows}
  printf '{{"id":"%s","face":1,"path":"fonts/F/Font.ttc","sha256":"{sha}"}}\n' "$3" ;;
copy)
  echo copy >> {log}
  saved=$(json "$3")
  mkdir -p "$state/cache/fonts/bundle-{digest}"
  printf 'bundle' > "$state/cache/fonts/bundle-{digest}/blob"
  printf 'font bytes' > "$3/Font.ttc"
  printf 'license' > "$3/LICENSE-OFL.txt"
  printf '{{"font_id":"%s","font":"%s/Font.ttc","documents":["%s/LICENSE-OFL.txt"],"saved":[],"reused":[]}}\n' "$5" "$saved" "$saved" ;;
cache) (cd "$state" && rm -rf cache/fonts/bundle-*) ; echo 1 ;;
*) exit 1 ;;
esac
"#,
                json = testkit::JSON_WORD,
                log = testkit::quoted(&sandbox.join("copies.log")),
                shows = testkit::quoted(&sandbox.join("shows.log")),
            ),
        )
    }

    fn copies(sandbox: &Path) -> usize {
        fs::read_to_string(sandbox.join("copies.log")).map_or(0, |log| log.lines().count())
    }

    #[test]
    fn adr0171_i1_verified_specimens_are_reused_and_shared_once() {
        let sandbox = testdir::fresh("ktav-specimen-reuse");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let digest = "f".repeat(64);
        let id = format!("catalog:{digest}");
        let ktav = specimen_ktav(&sandbox, &digest);

        let first = specimen(&shared, &ktav, &catalog, &id).unwrap();
        let cached = shared
            .join(".ktav/specimens")
            .join(&digest)
            .join("Font.ttc");
        assert_eq!((Path::new(&first.path), first.face), (cached.as_path(), 1));
        let again = specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!(again.path, first.path);
        assert_eq!(copies(&sandbox), 1, "the second opening does not extract");

        // A corrupted cache file is extracted again, only for that edition.
        fs::write(&cached, b"broken").unwrap();
        specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!(copies(&sandbox), 2);
        assert_eq!(fs::read(&cached).unwrap(), b"font bytes");

        // Two openings at once share one extraction.
        fs::remove_dir_all(shared.join(".ktav/specimens")).unwrap();
        let (shared_a, ktav_a, catalog_a, id_a) =
            (shared.clone(), ktav.clone(), catalog.clone(), id.clone());
        let other =
            std::thread::spawn(move || specimen(&shared_a, &ktav_a, &catalog_a, &id_a).unwrap());
        let here = specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!(other.join().unwrap().path, here.path);
        assert_eq!(copies(&sandbox), 3);

        // The same edition in the shared assets is used as it is.
        fs::remove_dir_all(shared.join(".ktav/specimens")).unwrap();
        let asset = shared.join(format!("fonts/ktav-{digest}"));
        fs::create_dir_all(&asset).unwrap();
        fs::write(asset.join("Font.ttc"), b"font bytes").unwrap();
        let reused = specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!(Path::new(&reused.path), asset.join("Font.ttc"));
        assert_eq!(copies(&sandbox), 3);
    }

    #[test]
    fn adr0171_i2_i3_i5_size_and_clear_cover_only_the_specimen_cache() {
        let sandbox = testdir::fresh("ktav-specimen-cache");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let digest = "e".repeat(64);
        let ktav = specimen_ktav(&sandbox, &digest);
        assert_eq!(specimen_cache_size(&shared).unwrap(), 0);

        let kept = [
            "fonts/ktav-x/Kept.ttf",
            "fonts/composites/Mix/Mix.otf",
            "fonts/composites/Mix/composition.json",
            ".ktav/local/fonts/import-x/font/Import.ttf",
            ".ktav/catalog/current.zip",
        ];
        for path in kept {
            fs::create_dir_all(shared.join(path).parent().unwrap()).unwrap();
            fs::write(shared.join(path), b"keep me").unwrap();
        }
        assert_eq!(specimen_cache_size(&shared).unwrap(), 0);
        specimen(&shared, &ktav, &catalog, &format!("catalog:{digest}")).unwrap();
        // Font.ttc (10) and LICENSE-OFL.txt (7) in the specimen, and the 6-byte bundle.
        assert_eq!(specimen_cache_size(&shared).unwrap(), 10 + 7 + 6);

        assert_eq!(clear_specimen_cache(&shared, &ktav, &catalog).unwrap(), 0);
        assert_eq!(specimen_cache_size(&shared).unwrap(), 0);
        for path in kept {
            assert_eq!(fs::read(shared.join(path)).unwrap(), b"keep me", "{path}");
        }
    }

    #[test]
    fn adr0171_i4_a_request_started_before_clearing_leaves_no_cache() {
        let sandbox = testdir::fresh("ktav-specimen-race");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let digest = "d".repeat(64);
        let id = format!("catalog:{digest}");
        let ktav = specimen_ktav(&sandbox, &digest);
        let started = cache_epoch(&shared).unwrap();
        clear_specimen_cache(&shared, &ktav, &catalog).unwrap();
        assert!(catalog_specimen(&shared, &ktav, &catalog, &id, started).is_err());
        let specimens = shared.join(".ktav/specimens");
        assert!(fs::read_dir(&specimens).unwrap().next().is_none());
        // ktav's own extraction from that request is cleared too.
        assert_eq!(specimen_cache_size(&shared).unwrap(), 0);
        // A request started after clearing writes the cache again.
        catalog_specimen(&shared, &ktav, &catalog, &id, cache_epoch(&shared).unwrap()).unwrap();
        assert!(specimen_cache_size(&shared).unwrap() > 0);
    }

    #[test]
    fn adr0167_i1_i3_drawable_files_and_states_follow_edition_and_face() {
        let sandbox = testdir::fresh("ktav-drawable");
        let shared = sandbox.join("shared");
        let (a, b, c) = ("a".repeat(64), "b".repeat(64), "c".repeat(64));
        let added = shared.join(format!("fonts/ktav-{a}"));
        let specimens = shared.join(".ktav/specimens");
        fs::create_dir_all(&added).unwrap();
        fs::create_dir_all(specimens.join(&b)).unwrap();
        fs::write(added.join("Added.ttf"), b"added").unwrap();
        fs::write(specimens.join(&b).join("Sample.ttc"), b"sample").unwrap();
        let system_font = sandbox.join("System.ttc");
        fs::write(&system_font, b"system").unwrap();
        let catalog = |digest: &str, leaf: &str, face: u32, sha: &str| {
            json!({"id": format!("catalog:{digest}"), "origin": "catalog", "family": "F",
                   "path": format!("fonts/F/{leaf}"), "face": face, "sha256": sha, "available": true})
        };
        let system = vec![
            json!({"id": "system:1", "origin": "system", "path": system_font, "face": 1,
                        "sha256": "s", "available": true}),
        ];

        // Two editions of one family: only the one with a file of its own is drawn (I1).
        assert_eq!(
            locate(&shared, &catalog(&a, "Added.ttf", 0, "x"), &system),
            (vec![Acquired::Added], Some((added.join("Added.ttf"), 0)))
        );
        assert_eq!(
            locate(&shared, &catalog(&c, "Added.ttf", 0, "x"), &system),
            (vec![], None)
        );
        // A specimen with the same edition but another file name is not that edition.
        assert_eq!(
            locate(&shared, &catalog(&b, "Sample.ttc", 2, "x"), &system),
            (
                vec![Acquired::Specimen],
                Some((specimens.join(&b).join("Sample.ttc"), 2))
            )
        );
        assert_eq!(
            locate(&shared, &catalog(&b, "Other.ttc", 2, "x"), &system),
            (vec![], None)
        );
        // The same file contents with the same face are installed; another face is not.
        assert_eq!(
            locate(&shared, &catalog(&c, "Same.ttc", 1, "s"), &system),
            (vec![Acquired::Installed], Some((system_font.clone(), 1)))
        );
        assert_eq!(
            locate(&shared, &catalog(&c, "Same.ttc", 0, "s"), &system),
            (vec![], None)
        );
        assert_eq!(
            locate(&shared, &system[0], &system),
            (vec![Acquired::Installed], Some((system_font.clone(), 1)))
        );
        let mut missing = system[0].clone();
        missing["available"] = json!(false);
        assert_eq!(
            locate(&shared, &missing, &[]),
            (vec![Acquired::Installed], None)
        );
        let local = json!({"id": "local-x:0", "origin": "local", "path": sandbox.join("L.ttf"),
                           "face": 0, "sha256": "l", "available": true});
        assert_eq!(locate(&shared, &local, &system), (vec![], None));

        // A linked package is not followed, and a removed asset loses its state (I3).
        fs::remove_dir_all(&added).unwrap();
        let elsewhere = sandbox.join("elsewhere");
        fs::create_dir(&elsewhere).unwrap();
        fs::write(elsewhere.join("Added.ttf"), b"outside").unwrap();
        testkit::symlink(&elsewhere, &added);
        assert_eq!(
            locate(&shared, &catalog(&a, "Added.ttf", 0, "x"), &system),
            (vec![], None)
        );
        testkit::remove_link(&added);
        assert_eq!(
            locate(&shared, &catalog(&a, "Added.ttf", 0, "x"), &system),
            (vec![], None)
        );
    }

    #[test]
    fn adr0167_i1_search_rows_carry_states_and_register_only_drawable_files() {
        let sandbox = testdir::fresh("ktav-search-drawable");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let system_font = sandbox.join("Sys.ttf");
        fs::write(&system_font, b"system").unwrap();
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            &format!(
                r#"[ "$6" = search ] || exit 1
if [ "$8" = system ]; then
  printf '[{{"id":"system:adr0167","origin":"system","family":"Sys","path":"%s","face":0,"sha256":"s","available":true}}]\n' {}
else
  printf '[{{"id":"catalog:{}","origin":"catalog","family":"Sys","path":"p/Sys.ttf","face":0,"sha256":"s","available":true}},{{"id":"catalog:{}","origin":"catalog","family":"None","path":"p/None.ttf","face":0,"sha256":"n","available":false}}]\n'
fi
"#,
                testkit::quoted(&system_font),
                "d".repeat(64),
                "e".repeat(64)
            ),
        );
        let source = serde_json::from_value(json!("catalog")).unwrap();
        let result = search(&shared, &ktav, &catalog, "Sys".into(), source).unwrap();
        let rows = result["fonts"].as_array().unwrap();
        assert_eq!(rows[0]["acquired"], json!(["installed"]));
        assert_eq!(rows[0]["drawable"], true);
        assert_eq!(rows[1]["acquired"], json!([]));
        assert_eq!(rows[1]["drawable"], false);
        assert_eq!(rows[1]["available"], false);
        let found = drawable(&format!("catalog:{}", "d".repeat(64))).unwrap();
        assert_eq!(
            (found.path, found.face, found.family.as_str()),
            (system_font, 0, "Sys")
        );
        assert!(drawable(&format!("catalog:{}", "e".repeat(64))).is_none());
    }

    #[test]
    fn adr0167_i1_family_names_need_every_glyph() {
        let map = crate::cmap::parse(crate::cmap::tests::sample()).unwrap();
        assert!(covers(|c| map.has_char(c), "葛 漢"));
        assert!(!covers(|c| map.has_char(c), "葛あ"));
        assert!(!covers(|c| map.has_char(c), " "));
        let sofel = Path::new("/nonexistent/sofel");
        assert_eq!(family_name(sofel, "catalog:never-searched", 24), Ok(None));
    }

    /// A fake Sofel that counts its runs and draws one black pixel.
    fn counting_sofel(sandbox: &Path) -> PathBuf {
        testkit::fake_tool(
            sandbox,
            "sofel",
            &format!(
                "echo render >> {}\nprintf 'P5\\n1 1\\n255\\n\\000'\n",
                testkit::quoted(&sandbox.join("renders.log"))
            ),
        )
    }

    fn renders(sandbox: &Path) -> usize {
        fs::read_to_string(sandbox.join("renders.log")).map_or(0, |log| log.lines().count())
    }

    /// A searched row whose drawable file is the cmap sample font.
    fn drawable_sample(sandbox: &Path, id: &str) -> PathBuf {
        let font = sandbox.join("Sample.ttf");
        fs::write(&font, crate::cmap::tests::sample()).unwrap();
        DRAWABLE.lock().unwrap().insert(
            id.to_owned(),
            Drawable {
                path: font.clone(),
                face: 0,
                family: "葛漢".to_owned(),
            },
        );
        font
    }

    fn touch_later(path: &Path) {
        let later = SystemTime::now() + std::time::Duration::from_secs(60);
        fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(later)
            .unwrap();
    }

    fn empty_family_names() -> Mutex<FamilyNames> {
        Mutex::new(FamilyNames(BTreeMap::new()))
    }

    #[test]
    fn adr0220_i1_remembered_family_names_neither_read_the_file_nor_run_sofel() {
        let sandbox = testdir::fresh("ktav-family-name-cache");
        let sofel = counting_sofel(&sandbox);
        let id = "catalog:adr0220-i1-cache";
        let font = drawable_sample(&sandbox, id);
        let names = empty_family_names();

        let first = family_name_in(&names, &sofel, id, 24).unwrap();
        assert!(first.is_some());
        assert_eq!(renders(&sandbox), 1);
        // Another content with the same size and time gives no image, so only a remembered one comes back.
        let content = fs::read(&font).unwrap();
        let changed = fs::metadata(&font).unwrap().modified().unwrap();
        let rewrite = |bytes: &[u8]| {
            fs::write(&font, bytes).unwrap();
            testkit::set_modified(&font, changed);
        };
        rewrite(&vec![0; content.len()]);
        let again = family_name_in(&names, &sofel, id, 24);
        rewrite(&content);
        assert_eq!(again.unwrap(), first);
        assert_eq!(
            renders(&sandbox),
            1,
            "the second request does not run sofel"
        );
        // Another ppem is another key.
        family_name_in(&names, &sofel, id, 30).unwrap();
        assert_eq!(renders(&sandbox), 2);
    }

    #[test]
    fn adr0220_i1_a_rewritten_file_is_drawn_again() {
        let sandbox = testdir::fresh("ktav-family-name-rewrite");
        let sofel = counting_sofel(&sandbox);
        let id = "catalog:adr0220-i1-rewrite";
        let font = drawable_sample(&sandbox, id);
        let names = empty_family_names();

        family_name_in(&names, &sofel, id, 24).unwrap();
        family_name_in(&names, &sofel, id, 24).unwrap();
        assert_eq!(renders(&sandbox), 1);
        // The same bytes and size, with a later modification time.
        fs::write(&font, crate::cmap::tests::sample()).unwrap();
        touch_later(&font);
        assert!(family_name_in(&names, &sofel, id, 24).unwrap().is_some());
        assert_eq!(renders(&sandbox), 2);
    }

    #[test]
    fn adr0220_i1_a_full_cache_is_emptied_and_draws_the_same_image() {
        let sandbox = testdir::fresh("ktav-family-name-limit");
        let sofel = counting_sofel(&sandbox);
        let id = "catalog:adr0220-i1-limit";
        drawable_sample(&sandbox, id);
        let names = empty_family_names();
        let image = family_name_in(&names, &sofel, id, 24).unwrap();
        {
            let mut known = names.lock().unwrap();
            known.0.clear();
            for n in 0..FAMILY_NAME_LIMIT {
                let file = PathBuf::from(format!("/x/{n}.ttf"));
                let key = (file, 0, 1, SystemTime::UNIX_EPOCH, "F".to_owned(), 24);
                known.0.insert(key, None);
            }
        }
        assert_eq!(family_name_in(&names, &sofel, id, 24).unwrap(), image);
        assert_eq!(names.lock().unwrap().0.len(), 1);
        assert_eq!(renders(&sandbox), 2);
    }

    fn shows(sandbox: &Path) -> usize {
        fs::read_to_string(sandbox.join("shows.log")).map_or(0, |log| log.lines().count())
    }

    #[test]
    fn adr0220_i3_remembered_specimens_skip_show_only_while_size_time_and_epoch_hold() {
        let sandbox = testdir::fresh("ktav-specimen-remembered");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let digest = "c".repeat(64);
        let id = format!("catalog:{digest}");
        let ktav = specimen_ktav(&sandbox, &digest);

        let first = specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!((shows(&sandbox), copies(&sandbox)), (1, 1));
        assert_eq!(
            specimen(&shared, &ktav, &catalog, &id).unwrap().path,
            first.path
        );
        assert_eq!(shows(&sandbox), 1, "a remembered specimen skips ktav show");

        // A changed size goes back to the check, which extracts the edition again.
        fs::write(&first.path, b"broken").unwrap();
        specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!((shows(&sandbox), copies(&sandbox)), (2, 2));
        specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!(shows(&sandbox), 2);

        // A changed modification time goes back to the check, which keeps the file.
        touch_later(Path::new(&first.path));
        specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!((shows(&sandbox), copies(&sandbox)), (3, 2));

        // A new epoch goes back to the check, even with the file unchanged.
        *CACHE_EPOCH
            .lock()
            .unwrap()
            .entry(shared.clone())
            .or_default() += 1;
        specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!((shows(&sandbox), copies(&sandbox)), (4, 2));

        // After clearing the cache, the remembered specimen is not returned.
        clear_specimen_cache(&shared, &ktav, &catalog).unwrap();
        let fetched = specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!((shows(&sandbox), copies(&sandbox)), (5, 3));
        assert_eq!(fs::read(&fetched.path).unwrap(), b"font bytes");
    }

    #[test]
    fn adr0162_i1_i2_specimen_uses_only_its_catalog_edition_and_private_destination() {
        let shared = testdir::fresh("ktav-specimen");
        let id = format!("catalog:{}", "a".repeat(64));
        let base = specimen_root(&shared, &id).unwrap();
        assert_eq!(base, shared.join(".ktav/specimens").join("a".repeat(64)));
        assert!(!shared.join("fonts").exists());
        assert!(specimen_root(&shared, "catalog:../outside").is_err());

        let valid = json!({"id": id, "face": 2});
        assert_eq!(specimen_face(&valid, &id).unwrap(), 2);
        assert!(specimen_face(&json!({"id": "other", "face": 0}), &id).is_err());
        assert!(specimen_face(&json!({"id": id, "face": -1}), &id).is_err());

        let escaped = shared.join("outside");
        fs::create_dir(&escaped).unwrap();
        fs::remove_dir(&base).unwrap();
        testkit::symlink(&escaped, &base);
        assert!(specimen_root(&shared, &id).is_err());
        assert!(fs::read_dir(escaped).unwrap().next().is_none());
    }

    #[test]
    fn adr0180_i2_i3_imported_specimens_use_the_selected_managed_font() {
        let sandbox = testdir::fresh("ktav-imported-specimen");
        let shared = sandbox.join("shared");
        let catalog = test_catalog(&sandbox);
        let package = format!("import-{}", "a".repeat(64));
        let id = format!("{package}:2");
        let font_dir = shared.join(".ktav/local/fonts").join(&package).join("font");
        fs::create_dir_all(&font_dir).unwrap();
        let font_dir = font_dir.canonicalize().unwrap();
        let font = font_dir.join("Faces.ttc");
        fs::write(&font, b"registered font").unwrap();
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            r#"[ "$#" -eq 8 ] && [ "$3" = --catalog-dir ] && [ "$5" = --json ] && [ "$6" = show ] && [ "$7" = -- ] || exit 1
cat "${0%/*}/response.json"
"#,
        );
        let response = |id: &str, origin: &str, face: u32, path: &Path| {
            fs::write(
                sandbox.join("response.json"),
                json!({
                    "id": id, "origin": origin, "face": face, "path": path,
                    "license_unconfirmed": true,
                })
                .to_string(),
            )
            .unwrap();
        };

        response(&id, "import", 2, &font);
        let found = specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!(
            Path::new(&found.path).canonicalize().unwrap(),
            font.canonicalize().unwrap()
        );
        assert_eq!(found.face, 2);
        assert!(!shared.join(".ktav/specimens").exists());
        assert!(!shared.join("fonts").exists());

        for (wrong_id, origin, face, path) in [
            ("wrong", "import", 2, font.as_path()),
            (id.as_str(), "catalog", 2, font.as_path()),
            (id.as_str(), "import", 0, font.as_path()),
            (id.as_str(), "import", 2, font_dir.as_path()),
            (id.as_str(), "import", 2, &font_dir.join("missing.ttc")),
            (id.as_str(), "import", 2, &sandbox.join("outside.ttc")),
        ] {
            response(wrong_id, origin, face, path);
            assert!(
                specimen(&shared, &ktav, &catalog, &id).is_err(),
                "{wrong_id}, {origin}, {face}, {path:?}"
            );
        }
        let outside = sandbox.join("outside.ttc");
        fs::write(&outside, b"outside font").unwrap();
        response(&id, "import", 2, &outside);
        assert!(specimen(&shared, &ktav, &catalog, &id).is_err());

        let linked = font_dir.join("linked.ttc");
        testkit::symlink(&outside, &linked);
        response(&id, "import", 2, &linked);
        assert!(specimen(&shared, &ktav, &catalog, &id).is_err());
    }

    #[test]
    fn adr0198_i4_inspect_reads_only_remembered_specimen_files() {
        let sandbox = testdir::fresh("ktav-inspect");
        let shared = sandbox.join("shared");
        let catalog = test_catalog(&sandbox);
        let package = format!("import-{}", "c".repeat(64));
        let id = format!("{package}:1");
        let font_dir = shared.join(".ktav/local/fonts").join(&package).join("font");
        fs::create_dir_all(&font_dir).unwrap();
        let font = font_dir.canonicalize().unwrap().join("Variable.ttc");
        fs::write(&font, b"variable font").unwrap();
        let log = sandbox.join("calls.log");
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            &format!(
                r#"{json}shift 5
printf '%s\n' "$*" >> {log}
case "$1" in
show) printf '{{"id":"{id}","origin":"import","face":1,"path":"%s"}}\n' "$(json '{font}')" ;;
font) printf '{{"source":{{}},"faces":[{{"axes":[{{"tag":"wght","min":100,"default":400,"max":900}}],"gsub":null,"gpos":null}}]}}\n' ;;
*) exit 1 ;;
esac
"#,
                json = testkit::JSON_WORD,
                log = testkit::quoted(&log),
                font = font.display(),
            ),
        );
        let calls = || fs::read_to_string(&log).unwrap_or_default();
        let path = crate::web_path::shown(&font).unwrap();

        // Neither a path nor a face that specimen has not returned reaches ktav.
        assert!(inspect(&shared, &ktav, &catalog, &path, 1).is_err());
        assert_eq!(calls(), "");
        let found = specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!((found.path.as_str(), found.face), (path.as_str(), 1));
        let shown = calls();
        let other = sandbox.join("Other.ttf");
        fs::write(&other, b"other font").unwrap();
        for (path, face) in [
            (path.as_str(), 0),
            (path_text(&other).unwrap().as_str(), 1),
            ("relative.ttf", 1),
        ] {
            assert!(
                inspect(&shared, &ktav, &catalog, path, face).is_err(),
                "{path} {face}"
            );
        }
        assert_eq!(calls(), shown, "refused pairs do not invoke ktav");

        // The remembered pair is read from its file, and the first face is returned.
        let face = inspect(&shared, &ktav, &catalog, &path, 1).unwrap();
        assert_eq!(face["axes"][0]["tag"], "wght");
        assert_eq!(
            calls().lines().last(),
            Some(format!("font inspect --file {path} --face 1").as_str())
        );

        // A remembered file that is gone is refused without invoking ktav.
        let before = calls();
        fs::remove_file(&font).unwrap();
        assert!(inspect(&shared, &ktav, &catalog, &path, 1).is_err());
        assert_eq!(calls(), before);
    }

    #[test]
    fn adr0269_i2_i3_read_only_batch_uses_the_managed_id_and_propagates_errors() {
        let sandbox = testdir::fresh("ktav-batch-inspect");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            r#"test "$1" = "--state-dir" && test "$2" -ef "$PWD/.ktav" && test "$3" = "--catalog-dir" && test "$5" = "--json" || exit 2
shift 5
test "$#" = 5 && test "$1 $2 $3 $4" = "font batch inspect --" || exit 3
case "$5" in
    import-font:2) printf '{"sha256":"%064d","face":2,"units_per_em":1000,"glyphs":[]}\n' 0 ;;
    missing) printf '%s\n' '{"message":"Operation 3: Missing glyph.","path":"Missing.otf"}' >&2; exit 1 ;;
    *) exit 4 ;;
esac
"#,
        );

        let result = inspect_batch(&shared, &ktav, &catalog, "import-font:2").unwrap();
        assert_eq!(result["face"], 2);
        assert_eq!(result["sha256"], "0".repeat(64));
        // ADR 0189 I2: ktav's diagnostic, with its operation number, follows Aleph's text.
        let error = inspect_batch(&shared, &ktav, &catalog, "missing").unwrap_err();
        assert!(
            error.ends_with("（Missing.otf: Operation 3: Missing glyph.）"),
            "{error}"
        );
        assert!(!shared.join("fonts").exists());
        assert_eq!(fs::read_dir(shared.join(".ktav")).unwrap().count(), 0);
    }

    #[test]
    fn adr0364_i8_glyphs_are_read_at_the_checked_axis_values_of_the_request() {
        let sandbox = testdir::fresh("ktav-batch-glyphs");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            r#"test "$1" = "--state-dir" && test "$2" -ef "$PWD/.ktav" && test "$3" = "--catalog-dir" && test "$5" = "--json" || exit 2
shift 5
printf '%s\n' "$*" >> "$PWD/../calls"
case "$*" in
    *" -- old") printf "error: unexpected argument '--glyphs' found\n\nUsage: ktav font batch inspect <FONT_ID>\n" >&2; exit 2 ;;
    *" -- far") printf '%s\n' '{"code":"invalid_axes","message":"The axis value is out of range."}' >&2; exit 1 ;;
    *) printf '{"axis_values":{"wght":700},"glyphs":[{"id":34}]}\n' ;;
esac
"#,
        );
        let calls = || fs::read_to_string(sandbox.join("calls")).unwrap_or_default();
        let at = |items: &[(&str, f64)]| -> BTreeMap<String, f64> {
            items
                .iter()
                .map(|(tag, value)| ((*tag).to_owned(), *value))
                .collect()
        };
        let read = |id: &str, glyphs: &[u32], values: &BTreeMap<String, f64>| {
            inspect_glyphs(&shared, &ktav, &catalog, id, glyphs, values)
        };

        let found = read(
            "import-font:2",
            &[34, 3977],
            &at(&[("wght", 700.0), ("wdth", 87.5)]),
        )
        .unwrap();
        assert_eq!(found["glyphs"][0]["id"], 34);
        read("import-font:2", &[0], &at(&[("slnt", -12.0)])).unwrap();
        read("import-font:2", &[65535], &at(&[])).unwrap();
        assert_eq!(
            calls(),
            "font batch inspect --glyphs 34,3977 --variations wdth=87.5,wght=700 -- import-font:2\n\
             font batch inspect --glyphs 0 --variations slnt=-12 -- import-font:2\n\
             font batch inspect --glyphs 65535 -- import-font:2\n"
        );

        // What ktav could take for another list never reaches it.
        let before = calls();
        assert!(read("import-font:2", &[], &at(&[])).is_err());
        assert!(read("import-font:2", &[65536], &at(&[])).is_err());
        for tag in ["", "wgh", "wghtx", "wg,t", "wg=t", "wg t", "wg\"t", "太"] {
            assert!(
                read("import-font:2", &[1], &at(&[(tag, 1.0)])).is_err(),
                "{tag}"
            );
        }
        for value in [f64::NAN, f64::INFINITY] {
            assert!(read("import-font:2", &[1], &at(&[("wght", value)])).is_err());
        }
        assert_eq!(calls(), before);

        let old = read("old", &[1], &at(&[("wght", 700.0)])).unwrap_err();
        assert!(old.starts_with(GLYPHS_UNSUPPORTED), "{old}");
        assert!(
            old.ends_with("（error: unexpected argument '--glyphs' found）"),
            "{old}"
        );
        let refused = read("far", &[1], &at(&[("wght", 7000.0)])).unwrap_err();
        assert!(
            refused.contains("The axis value is out of range."),
            "{refused}"
        );
    }

    /// A ktav that follows ktav main's `font batch apply` (ktav ADR 0061): the font and
    /// record paths on success, the JSON diagnostic with the operation number on a
    /// refusal, and the rc7 parse error for a ktav without `font batch`.
    fn batch_apply_ktav(sandbox: &Path) -> PathBuf {
        let script = r#"
test "$1" = "--state-dir" && test "$2" -ef "$PWD/.ktav" && test "$3" = "--catalog-dir" && test "$5" = "--json" || exit 2
shift 5
printf '%s\n' "$*" >> "$PWD/../calls"
case "$1 $2 $3" in
    "font batch inspect") test "$5" = old || exit 4 ;;
    "font batch apply") test "$#" = 8 && test "$4 $6" = "--to --" || exit 3
        cp "$8" "$PWD/../edits.json" ;;
    *) exit 4 ;;
esac
case "${7:-$5}" in
    import-font:2) saved=$(json "$5")
        printf '{"font":"%s/Edited.otf","record":"%s/edit.json"}\n' "$saved" "$saved" ;;
    conflict) printf '{"code":"invalid_batch","message":"Operation 2: The advance is set more than once.","path":"%s"}\n' "$(json "$8")" >&2; exit 1 ;;
    old) printf "error: unrecognized subcommand 'batch'\n\nUsage: ktav font [OPTIONS] <COMMAND>\n\nFor more information, try '--help'.\n" >&2; exit 2 ;;
    *) exit 5 ;;
esac
"#;
        testkit::fake_tool(sandbox, "ktav", &format!("{}{script}", testkit::JSON_WORD))
    }

    #[test]
    fn adr0269_i1_i2_i3_apply_passes_the_tried_batch_and_reports_the_operation() {
        let sandbox = testdir::fresh("ktav-batch-apply");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let ktav = batch_apply_ktav(&sandbox);
        let calls = || fs::read_to_string(sandbox.join("calls")).unwrap_or_default();
        let out = sandbox.join("Saved");
        let batch = json!({
            "version": 1, "sha256": "c".repeat(64), "face": 2,
            "edits": [
                {"op": "setAdvance", "glyph": {"existing": 1}, "value": 480},
                {"op": "setPair", "left": {"existing": 1}, "right": {"existing": 2}, "value": -40},
            ],
        });

        // I1: ktav receives the same batch, in the same order, as a file, and the
        // result names ktav's font and record.
        let saved = apply_batch(&shared, &ktav, &catalog, "import-font:2", &batch, &out).unwrap();
        let to = path_text(&out).unwrap();
        assert_eq!(saved["font"], format!("{to}/Edited.otf"));
        assert_eq!(saved["record"], format!("{to}/edit.json"));
        let passed: Value =
            serde_json::from_slice(&fs::read(sandbox.join("edits.json")).unwrap()).unwrap();
        assert_eq!(passed, batch);
        let call = calls();
        let words: Vec<&str> = call.trim().split(' ').collect();
        assert_eq!(words[..6], ["font", "batch", "apply", "--to", &to, "--"]);
        assert_eq!(words[6], "import-font:2");
        assert!(!Path::new(words[7]).exists(), "the batch file is removed");

        // I3: a refusal names the operation, keeps ktav's text, and hides the batch file.
        let error = apply_batch(&shared, &ktav, &catalog, "conflict", &batch, &out).unwrap_err();
        assert!(error.contains("操作 2"), "{error}");
        assert!(
            error.ends_with("（Operation 2: The advance is set more than once.）"),
            "{error}"
        );
        assert!(!error.contains(".json"), "{error}");

        // I2: a batch that is not a supported version is refused without invoking ktav.
        let before = calls();
        for wrong in [
            json!({"version": 3, "sha256": "c".repeat(64), "face": 2, "edits": []}),
            json!({"version": 1, "face": 2, "edits": []}),
            json!({"version": 1, "sha256": "c".repeat(64), "face": 2}),
            json!([]),
        ] {
            assert!(apply_batch(&shared, &ktav, &catalog, "import-font:2", &wrong, &out).is_err());
        }
        assert!(apply_batch(
            &shared,
            &ktav,
            &catalog,
            "import-font:2",
            &batch,
            Path::new("Saved")
        )
        .is_err());
        assert_eq!(calls(), before);
    }

    #[test]
    fn adr0269_i3_a_ktav_without_font_batch_says_what_to_do() {
        let sandbox = testdir::fresh("ktav-batch-old");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let ktav = batch_apply_ktav(&sandbox);
        let batch = json!({"version": 1, "sha256": "c".repeat(64), "face": 0, "edits": []});

        let inspected = inspect_batch(&shared, &ktav, &catalog, "old").unwrap_err();
        let applied = apply_batch(
            &shared,
            &ktav,
            &catalog,
            "old",
            &batch,
            &sandbox.join("Saved"),
        )
        .unwrap_err();
        for error in [inspected, applied] {
            assert!(error.starts_with(BATCH_UNSUPPORTED), "{error}");
            assert!(
                error.ends_with("（error: unrecognized subcommand 'batch'）"),
                "{error}"
            );
        }
    }

    #[test]
    fn adr0296_i1_i2_apply_batch_accepts_v2_and_rejects_v1_with_axes() {
        let sandbox = testdir::fresh("ktav-batch-v2");
        let shared = sandbox.join("shared");
        fs::create_dir(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let ktav = batch_apply_ktav(&sandbox);
        let calls = || fs::read_to_string(sandbox.join("calls")).unwrap_or_default();
        let out = sandbox.join("Saved");

        let v2_with_axes = json!({
            "version": 2,
            "sha256": "c".repeat(64),
            "face": 0,
            "axes": {"wght": 500.0},
            "edits": [
                {"op": "setVerticalAdvance", "glyph": {"existing": 1}, "value": 1000},
                {"op": "setVerticalPair", "left": {"existing": 1}, "right": {"existing": 2}, "value": -30},
            ],
        });
        let saved = apply_batch(
            &shared,
            &ktav,
            &catalog,
            "import-font:2",
            &v2_with_axes,
            &out,
        )
        .unwrap();
        let to = path_text(&out).unwrap();
        assert_eq!(saved["font"], format!("{to}/Edited.otf"));
        let passed: Value =
            serde_json::from_slice(&fs::read(sandbox.join("edits.json")).unwrap()).unwrap();
        assert_eq!(passed, v2_with_axes);

        let v2_without_axes = json!({
            "version": 2,
            "sha256": "c".repeat(64),
            "face": 0,
            "edits": [{"op": "setVerticalAdvance", "glyph": {"existing": 1}, "value": 1000}],
        });
        assert!(apply_batch(
            &shared,
            &ktav,
            &catalog,
            "import-font:2",
            &v2_without_axes,
            &out
        )
        .is_ok());

        // I2: Operation N: error from ktav includes the operation number and hides the temp path.
        let error =
            apply_batch(&shared, &ktav, &catalog, "conflict", &v2_with_axes, &out).unwrap_err();
        assert!(error.contains("操作 2"), "{error}");
        assert!(
            error.ends_with("（Operation 2: The advance is set more than once.）"),
            "{error}"
        );
        assert!(!error.contains(".json"), "{error}");

        // I1: version 1 with axes, version 3, and non-finite/invalid axes are rejected before invoking ktav.
        let before = calls();
        for wrong in [
            json!({"version": 1, "sha256": "c".repeat(64), "face": 0, "axes": {"wght": 500}, "edits": []}),
            json!({"version": 3, "sha256": "c".repeat(64), "face": 0, "edits": []}),
            json!({"version": 2, "sha256": "c".repeat(64), "face": 0, "axes": {"wght": "500"}, "edits": []}),
            json!({"version": 2, "sha256": "c".repeat(64), "face": 0, "axes": [], "edits": []}),
        ] {
            assert!(
                apply_batch(&shared, &ktav, &catalog, "import-font:2", &wrong, &out).is_err(),
                "{wrong}"
            );
        }
        assert_eq!(calls(), before);
    }

    #[test]
    fn adr0198_i4_inspect_needs_a_face_in_the_output() {
        assert!(first_face(json!({"faces": []})).is_err());
        assert!(first_face(json!({"faces": [1]})).is_err());
        assert!(first_face(json!({})).is_err());
        assert_eq!(
            first_face(json!({"faces": [{"axes": []}, {"axes": [1]}]})).unwrap(),
            json!({"axes": []})
        );
    }

    #[test]
    fn adr0317_i3_adr0154_i3_paths_are_derived_and_import_requires_an_exact_drop() {
        let sandbox = testdir::fresh("ktav-library");
        let shared = sandbox.join("shared");
        std::fs::create_dir(&shared).unwrap();
        let state = state_root(&shared).unwrap();
        assert_eq!(state, shared.join(".ktav"));
        assert_eq!(fonts_root(&shared).unwrap(), shared.join("fonts"));
        let input = sandbox.join("Sample.TTF");
        std::fs::write(&input, b"font bytes").unwrap();
        assert!(approved_font_drop(&input, &[]).is_err());
        assert!(approved_font_drop(&input, std::slice::from_ref(&sandbox)).is_err());
        assert!(approved_font_drop(&input, std::slice::from_ref(&input)).is_ok());
        let wrong = sandbox.join("Sample.txt");
        std::fs::write(&wrong, b"not a font").unwrap();
        assert!(approved_font_drop(&wrong, std::slice::from_ref(&wrong)).is_err());
    }

    #[test]
    fn adr0317_i3_i6_adr0154_i2_management_and_output_do_not_follow_links() {
        let sandbox = testdir::fresh("ktav-library-links");
        let shared = sandbox.join("shared");
        let other = sandbox.join("other");
        std::fs::create_dir(&shared).unwrap();
        std::fs::create_dir(&other).unwrap();
        testkit::symlink(&other, shared.join(".ktav"));
        testkit::symlink(&other, shared.join("fonts"));
        assert!(state_root(&shared).is_err());
        assert!(fonts_root(&shared).is_err());
        testkit::remove_link(&shared.join(".ktav"));
        let state = state_root(&shared).unwrap();
        testkit::symlink(&other, state.join("catalog"));
        assert!(state_root(&shared).is_err());
        assert!(std::fs::read_dir(&other).unwrap().next().is_none());
    }

    #[test]
    fn adr0154_i2_publish_remaps_only_files_in_the_private_staging_folder() {
        let sandbox = testdir::fresh("ktav-install-result");
        let stage = sandbox.join("stage");
        let live = sandbox.join("package");
        fs::create_dir(&stage).unwrap();
        let font = stage.join("font.ttf");
        let license = stage.join("LICENSE-OFL.txt");
        fs::write(&font, b"font").unwrap();
        fs::write(&license, b"license").unwrap();
        let result =
            json!({ "font": font, "documents": [license], "saved": [font, license], "reused": [] });
        let mut valid = result.clone();
        install_result(&mut valid, &stage, &live).unwrap();
        assert_eq!(valid["font"], json!(live.join("font.ttf")));
        assert_eq!(valid["documents"], json!([live.join("LICENSE-OFL.txt")]));
        let mut outside = result;
        outside["documents"] = json!([sandbox.join("outside")]);
        assert!(install_result(&mut outside, &stage, &live).is_err());
    }

    #[test]
    fn adr0154_i2_only_catalog_editions_can_be_published() {
        assert!(catalog_digest(&format!("catalog:{}", "a".repeat(64))).is_ok());
        for id in [
            "../outside",
            "--help",
            "catalog:short",
            "import-example:0",
            "catalog:../outside",
        ] {
            assert!(catalog_digest(id).is_err(), "{id}");
        }
    }

    /// A fake ktav that writes `stderr` and exits with `code`.
    fn failing_ktav(sandbox: &Path, stderr: &str, code: i32) -> PathBuf {
        testkit::fake_tool(
            sandbox,
            "ktav",
            &format!("printf '%s' '{stderr}' >&2\nexit {code}\n"),
        )
    }

    #[test]
    fn adr0189_i2_ktavs_own_text_follows_alephs_in_parentheses() {
        let sandbox = testdir::fresh("adr0189-ktav-text");
        let catalog = test_catalog(&sandbox);
        let json = failing_ktav(
            &sandbox,
            r#"{"message":"no such edition","path":"/x/y"}"#,
            2,
        );
        let error = run_for_output(None, &json, &catalog, &sandbox, &[]).unwrap_err();
        assert!(
            error.starts_with("error[A07016]: ktav が操作を終えられませんでした。"),
            "{error}"
        );
        assert!(
            error.ends_with("ください（/x/y: no such edition）"),
            "{error}"
        );
        let plain = failing_ktav(&sandbox, "broken state", 2);
        let error = run_for_output(None, &plain, &catalog, &sandbox, &[]).unwrap_err();
        assert!(error.ends_with("ください（broken state）"), "{error}");
    }

    #[test]
    fn adr0375_i1_i7_the_list_is_asked_for_like_a_check_and_comes_back_as_it_is() {
        let sandbox = testdir::fresh("adr0375-list");
        let catalog = test_catalog(&sandbox);
        let (shared, project) = (sandbox.join("shared"), sandbox.join("project"));
        fs::create_dir_all(&shared).unwrap();
        fs::create_dir_all(&project).unwrap();
        let (log, given) = (sandbox.join("log"), sandbox.join("given"));
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            &format!(
                "printf '%s\n' \"$*\" > {}\ncat > {}\nprintf ' {{\"b\": 1,\\r\\n\"a\": \"あ\"}}\\n\\n'\n",
                testkit::quoted(&log),
                testkit::quoted(&given)
            ),
        );
        let args = ["license", "bom", "--require-approved"].map(str::to_owned);
        let input = format!("{{\"名前\":\"{}\"}}", "字".repeat(100_000));
        for shared in [None, Some(shared.as_path())] {
            let list = font_bom(
                shared,
                &ktav,
                &catalog,
                &project,
                &args,
                &input,
                &Stop::NEVER,
            )
            .unwrap();
            assert_eq!(list, " {\"b\": 1,\r\n\"a\": \"あ\"}\n\n".as_bytes());
            assert_eq!(fs::read_to_string(&given).unwrap(), input);
            let asked = fs::read_to_string(&log).unwrap();
            run_for_output(shared, &ktav, &catalog, &project, &args).unwrap();
            assert_eq!(asked, fs::read_to_string(&log).unwrap());
            assert_eq!(asked.contains("--state-dir"), shared.is_some());
        }
    }

    #[test]
    fn adr0375_i3_a_failed_list_asks_ktav_whether_it_knows_them_unless_stopped() {
        let sandbox = testdir::fresh("adr0375-failed-list");
        let catalog = test_catalog(&sandbox);
        let log = sandbox.join("log");
        let args = ["license", "bom"].map(str::to_owned);
        for (help, stopped) in [(0, false), (2, false), (0, true)] {
            let _ = fs::remove_file(&log);
            let ktav = testkit::fake_tool(
                &sandbox,
                "ktav",
                &format!(
                    "printf '%s\n' \"$*\" >> {}\ncase \"$*\" in *--help*) exit {help} ;; esac\nprintf '%s' '{{\"message\":\"no list\"}}' >&2\nexit 1\n",
                    testkit::quoted(&log)
                ),
            );
            let stops = crate::stops::Stops::default();
            let number = stops.new_stop("page".into());
            let error = stops.run(number, |stop| {
                if stopped {
                    stops.stop(number);
                }
                let list = font_bom(None, &ktav, &catalog, &sandbox, &args, "{}", stop);
                Ok(Some(list.unwrap_err()))
            });
            let error = error.unwrap().unwrap();
            let runs = fs::read_to_string(&log).unwrap();
            let runs = runs.lines().collect::<Vec<_>>();
            if stopped {
                assert_eq!((error.as_str(), runs.len()), ("", 1));
                continue;
            }
            assert_eq!(runs[1..], ["license bom --help"]);
            if help == 0 {
                assert!(error.ends_with("（no list）"), "{error}");
            } else {
                assert_eq!(error, FONT_BOM_UNSUPPORTED);
            }
        }
    }

    #[test]
    fn adr0365_i8_a_refusal_keeps_the_code_of_ktav() {
        let sandbox = testdir::fresh("adr0365-refusal-code");
        let catalog = test_catalog(&sandbox);
        for (stderr, code) in [
            (
                r#"{"code":"terms_not_reviewed","message":"the terms"}"#,
                Some("terms_not_reviewed"),
            ),
            (r#"{"message":"the terms"}"#, None),
            ("the terms", None),
        ] {
            let ktav = failing_ktav(&sandbox, stderr, 2);
            let refusal = run_for_permission(None, &ktav, &catalog, &sandbox, &[])
                .err()
                .unwrap();
            assert_eq!(refusal.code.as_deref(), code);
            assert!(refusal.text.contains("the terms"), "{}", refusal.text);
        }
    }

    #[test]
    fn adr0365_i10_the_help_of_ktav_says_whether_it_takes_reviewed_terms() {
        let sandbox = testdir::fresh("adr0365-reads-terms");
        for (name, help, reads) in [
            ("new", "  --reviewed-terms <DIGEST>", true),
            ("old", "  --basis <BASIS>", false),
        ] {
            let ktav = testkit::fake_tool(
                &sandbox.join(name),
                "ktav",
                &format!(
                    "printf x >> {}\nprintf '%s' '{help}'\n",
                    testkit::quoted(&sandbox.join(name).join("runs"))
                ),
            );
            assert_eq!(reads_terms(&ktav, &sandbox), reads);
            assert_eq!(reads_terms(&ktav, &sandbox), reads);
            assert_eq!(
                fs::read_to_string(sandbox.join(name).join("runs")).unwrap(),
                "x"
            );
        }
        assert!(!reads_terms(&sandbox.join("absent"), &sandbox));
    }

    #[test]
    fn adr0189_i1_a_ktav_that_stops_without_a_reason_says_to_update_it() {
        let sandbox = testdir::fresh("adr0189-ktav-silent");
        let catalog = test_catalog(&sandbox);
        let ktav = failing_ktav(&sandbox, "", 3);
        let error = run_for_output(None, &ktav, &catalog, &sandbox, &[]).unwrap_err();
        assert!(error.contains("終了コード 3"), "{error}");
        assert!(error.contains("「Golem・shem・ktav・Sofel」"), "{error}");
    }

    #[test]
    fn adr0189_i2_a_shared_library_folder_that_cannot_be_opened_puts_the_os_text_after_alephs() {
        let sandbox = testdir::fresh("adr0189-ktav-root");
        let file = sandbox.join("not-a-folder");
        fs::write(&file, "").unwrap();
        let error = fonts_root(&file).unwrap_err();
        assert!(
            error.starts_with(&format!(
                "error[A07001]: 共有ライブラリのフォルダ {} を開けませんでした。",
                file.display()
            )),
            "{error}"
        );
        assert!(
            error.contains("ください（") && error.ends_with('）'),
            "{error}"
        );
    }

    #[test]
    fn adr0189_i3_a_poisoned_lock_asks_for_a_report() {
        let lock = std::sync::Arc::new(Mutex::new(()));
        let held = lock.clone();
        let _ = std::thread::spawn(move || {
            let _guard = held.lock().unwrap();
            panic!("poison the lock");
        })
        .join();
        let error = crate::resource_library::locked(&lock)
            .map(|_| ())
            .unwrap_err();
        assert!(error.contains(crate::messages::INTERNAL_REPORT), "{error}");
    }

    #[test]
    fn adr0305_i1_font_memo_saves_and_restores_per_font_id() {
        let sandbox = testdir::fresh("adr0305-memo-save");
        assert_eq!(font_memo(&sandbox, "font-a").unwrap(), "");
        save_font_memo(&sandbox, "font-a", "見出し用").unwrap();
        save_font_memo(&sandbox, "font-b", "本文用").unwrap();
        assert_eq!(font_memo(&sandbox, "font-a").unwrap(), "見出し用");
        assert_eq!(font_memo(&sandbox, "font-b").unwrap(), "本文用");

        let stored: BTreeMap<String, String> =
            serde_json::from_slice(&fs::read(sandbox.join("ktav/font-memos.json")).unwrap())
                .unwrap();
        assert_eq!(stored.get("font-a").map(String::as_str), Some("見出し用"));
        assert_eq!(stored.get("font-b").map(String::as_str), Some("本文用"));

        save_font_memo(&sandbox, "font-a", "注記あり").unwrap();
        assert_eq!(font_memo(&sandbox, "font-a").unwrap(), "注記あり");
        assert_eq!(font_memo(&sandbox, "font-b").unwrap(), "本文用");
    }

    #[test]
    fn adr0305_i2_empty_memo_deletes_entry() {
        let sandbox = testdir::fresh("adr0305-memo-delete");
        save_font_memo(&sandbox, "font-a", "見出し用").unwrap();
        save_font_memo(&sandbox, "font-b", "本文用").unwrap();
        save_font_memo(&sandbox, "font-a", "").unwrap();
        assert_eq!(font_memo(&sandbox, "font-a").unwrap(), "");

        let stored: BTreeMap<String, String> =
            serde_json::from_slice(&fs::read(sandbox.join("ktav/font-memos.json")).unwrap())
                .unwrap();
        assert!(!stored.contains_key("font-a"));
        assert_eq!(stored.get("font-b").map(String::as_str), Some("本文用"));
    }

    #[test]
    fn adr0305_i3_memo_errors_report_reason_without_corrupting_file() {
        let sandbox = testdir::fresh("adr0305-memo-error");
        let not_dir = sandbox.join("not-a-dir");
        fs::write(&not_dir, "").unwrap();
        let err = save_font_memo(&not_dir, "font-a", "memo").unwrap_err();
        assert!(err.contains("共有ライブラリ"), "{err}");

        let ktav_dir = sandbox.join("ktav");
        fs::create_dir_all(&ktav_dir).unwrap();
        let memos_path = ktav_dir.join("font-memos.json");
        fs::write(&memos_path, "{broken").unwrap();
        let read_err = font_memo(&sandbox, "font-a").unwrap_err();
        assert!(read_err.contains("メモ"), "{read_err}");
        let save_err = save_font_memo(&sandbox, "font-a", "memo").unwrap_err();
        assert!(save_err.contains("メモ"), "{save_err}");
        assert_eq!(fs::read_to_string(&memos_path).unwrap(), "{broken");
    }

    #[test]
    fn adr0306_i1_i2_copy_searched_resolves_system_and_local_via_show_and_imports() {
        let sandbox = testdir::fresh("adr0306-copy-searched");
        let shared = sandbox.join("shared");
        fs::create_dir_all(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let system_font = sandbox.join("SystemFont.ttc");
        let local_font = sandbox.join("LocalFont.ttf");
        fs::write(&system_font, b"sys").unwrap();
        fs::write(&local_font, b"loc").unwrap();
        let imported_sys = shared.join(".ktav/local/fonts/import-sys/font/SystemFont.ttc");
        let imported_loc = shared.join(".ktav/local/fonts/import-loc/font/LocalFont.ttf");
        let log = sandbox.join("calls.log");
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            &format!(
                r#"{json}shift 5
printf '%s\n' "$*" >> {log}
case "$1" in
show)
  case "$3" in
  system-abc) printf '{{"id":"system-abc","origin":"system","path":"%s","available":true}}\n' "$(json '{sys}')" ;;
  local-xyz:0) printf '{{"id":"local-xyz:0","origin":"local","path":"%s","available":true}}\n' "$(json '{loc}')" ;;
  *) exit 1 ;;
  esac
  ;;
import)
  case "$3" in
  *SystemFont.ttc) printf '[{{"id":"import-sys:0","origin":"import","path":"%s"}}]\n' "$(json '{imp_sys}')" ;;
  *LocalFont.ttf) printf '[{{"id":"import-loc:0","origin":"import","path":"%s"}}]\n' "$(json '{imp_loc}')" ;;
  *) exit 1 ;;
  esac
  ;;
*) exit 1 ;;
esac
"#,
                json = testkit::JSON_WORD,
                log = testkit::quoted(&log),
                sys = system_font.display(),
                loc = local_font.display(),
                imp_sys = imported_sys.display(),
                imp_loc = imported_loc.display(),
            ),
        );

        let sys_res = copy_searched(&shared, &ktav, &catalog, "system-abc").unwrap();
        assert_eq!(sys_res["font"], json!(imported_sys.display().to_string()));
        let loc_res = copy_searched(&shared, &ktav, &catalog, "local-xyz:0").unwrap();
        assert_eq!(loc_res["font"], json!(imported_loc.display().to_string()));

        let calls = fs::read_to_string(&log).unwrap();
        let lines: Vec<_> = calls.lines().collect();
        assert_eq!(
            lines,
            vec![
                "show -- system-abc".to_owned(),
                format!(
                    "import -- {}",
                    system_font.canonicalize().unwrap().display()
                ),
                "show -- local-xyz:0".to_owned(),
                format!("import -- {}", local_font.canonicalize().unwrap().display()),
            ]
        );
    }

    #[test]
    fn adr0306_i2_copy_searched_rejects_invalid_id_origin_and_missing_path() {
        let sandbox = testdir::fresh("adr0306-copy-searched-err");
        let shared = sandbox.join("shared");
        fs::create_dir_all(&shared).unwrap();
        let catalog = test_catalog(&sandbox);
        let valid_font = sandbox.join("Valid.ttf");
        fs::write(&valid_font, b"valid").unwrap();
        let log = sandbox.join("calls.log");
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            &format!(
                r#"shift 5
echo called >> {log}
case "$1" in
show) cat {resp} ;;
import) printf '[]\n' ;;
*) exit 1 ;;
esac
"#,
                log = testkit::quoted(&log),
                resp = testkit::quoted(&sandbox.join("response.json")),
            ),
        );

        for bad_id in ["", "catalog:abc", "import-abc:0", "../escape"] {
            assert!(
                copy_searched(&shared, &ktav, &catalog, bad_id).is_err(),
                "{bad_id}"
            );
        }
        assert!(!log.exists(), "invalid IDs must not invoke ktav");

        let write_resp = |v: Value| {
            fs::write(sandbox.join("response.json"), v.to_string()).unwrap();
        };

        // Mismatched ID
        write_resp(
            json!({"id": "system-other", "origin": "system", "path": valid_font, "available": true}),
        );
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());

        // Disallowed origin
        write_resp(
            json!({"id": "system-1", "origin": "catalog", "path": valid_font, "available": true}),
        );
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());
        write_resp(
            json!({"id": "system-1", "origin": "import", "path": valid_font, "available": true}),
        );
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());

        // Unavailable font
        write_resp(
            json!({"id": "system-1", "origin": "system", "path": valid_font, "available": false}),
        );
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());

        // Missing or relative or directory path
        write_resp(json!({"id": "system-1", "origin": "system", "available": true}));
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());
        write_resp(
            json!({"id": "system-1", "origin": "system", "path": "relative/Font.ttf", "available": true}),
        );
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());
        write_resp(
            json!({"id": "system-1", "origin": "system", "path": sandbox.join("missing.ttf"), "available": true}),
        );
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());
        write_resp(
            json!({"id": "system-1", "origin": "system", "path": &sandbox, "available": true}),
        );
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());

        // Empty import output
        write_resp(
            json!({"id": "system-1", "origin": "system", "path": valid_font, "available": true}),
        );
        assert!(copy_searched(&shared, &ktav, &catalog, "system-1").is_err());
    }

    #[test]
    fn adr0317_i1_default_catalog_dir_resolves_os_defaults_and_allows_missing_dir() {
        fn os(value: &str) -> Option<&OsStr> {
            Some(OsStr::new(value))
        }
        assert_eq!(
            default_catalog_dir_for(Os::Mac, os("/Users/u"), os("/xdg"), None).as_deref(),
            Some(Path::new(
                "/Users/u/Library/Application Support/ktav/catalog"
            ))
        );
        // unix-only: `/custom-xdg` is not absolute on Windows, which has no XDG_DATA_HOME
        #[cfg(unix)]
        assert_eq!(
            default_catalog_dir_for(Os::Linux, os("/home/u"), os("/custom-xdg"), None).as_deref(),
            Some(Path::new("/custom-xdg/ktav/catalog"))
        );
        for xdg in [None, os(""), os("relative/xdg")] {
            assert_eq!(
                default_catalog_dir_for(Os::Linux, os("/home/u"), xdg, None).as_deref(),
                Some(Path::new("/home/u/.local/share/ktav/catalog"))
            );
        }
        assert_eq!(
            default_catalog_dir_for(Os::Windows, None, None, os(r"C:\Users\u\AppData\Local"))
                .as_deref(),
            Some(
                Path::new(r"C:\Users\u\AppData\Local")
                    .join("ktav")
                    .join("catalog")
                    .as_path()
            )
        );
        for missing_os in [
            default_catalog_dir_for(Os::Mac, None, os("/xdg"), None),
            default_catalog_dir_for(Os::Mac, os(""), os("/xdg"), None),
            default_catalog_dir_for(Os::Linux, None, os("/xdg"), None),
            default_catalog_dir_for(Os::Windows, os("/h"), None, Some(OsStr::new(""))),
            default_catalog_dir_for(Os::Other, os("/h"), os("/xdg"), os("C:\\x")),
        ] {
            assert_eq!(missing_os, None);
        }

        // Missing OS default directory is allowed and reports catalog_available = false.
        let sandbox = testdir::fresh("adr0317-default-missing");
        let missing_default = sandbox.join("app-support/ktav/catalog");
        for cfg in [json!({}), json!({ "ktavCatalogDir": "" })] {
            let resolved =
                resolve_catalog_with_default(&cfg, || Some(missing_default.clone())).unwrap();
            assert_eq!(
                resolved,
                KtavCatalog::Default {
                    resolved: missing_default.clone()
                }
            );
            assert!(!catalog_available(&resolved));
            let status =
                catalog_status_with_default(&cfg, || Some(missing_default.clone())).unwrap();
            assert!(status.is_default);
            assert!(!status.catalog_available);
            assert_eq!(status.catalog_bytes, None);
            assert_eq!(Path::new(&status.path), missing_default);
        }

        // When current.zip exists in the OS default dir, catalog_available is true and its bytes match.
        fs::create_dir_all(&missing_default).unwrap();
        fs::write(missing_default.join("current.zip"), b"catalog-zip-bytes").unwrap();
        let status =
            catalog_status_with_default(&json!({}), || Some(missing_default.clone())).unwrap();
        assert!(status.is_default);
        assert!(status.catalog_available);
        assert_eq!(status.catalog_bytes, Some(17));
    }

    #[test]
    fn adr0317_i1_i2_search_and_output_pass_catalog_dir_directly_without_suffix() {
        let sandbox = testdir::fresh("adr0317-args");
        let shared = sandbox.join("shared");
        let project = sandbox.join("project");
        fs::create_dir_all(&shared).unwrap();
        fs::create_dir_all(&project).unwrap();
        // Put a decoy current.zip in shared/.ktav/catalog to prove Aleph checks catalog_dir, not .ktav/catalog.
        fs::create_dir_all(shared.join(".ktav/catalog")).unwrap();
        fs::write(shared.join(".ktav/catalog/current.zip"), b"decoy").unwrap();

        let default_dir = sandbox.join("os-default/ktav/catalog");
        let custom_dir = sandbox.join("direct-custom-dir");
        fs::create_dir_all(&custom_dir).unwrap();
        fs::write(custom_dir.join("current.zip"), b"custom-zip").unwrap();

        let log = sandbox.join("args.log");
        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            &format!(
                r#"printf '%s\n' "$*" >> {log}
printf '[]\n'
"#,
                log = testkit::quoted(&log)
            ),
        );

        let default_cat =
            resolve_catalog_with_default(&json!({}), || Some(default_dir.clone())).unwrap();
        let res_default = search(
            &shared,
            &ktav,
            &default_cat,
            String::new(),
            serde_json::from_value(json!("catalog")).unwrap(),
        )
        .unwrap();
        assert_eq!(res_default["catalog_available"], false);

        let custom_cat = resolve_catalog(&json!({
            "ktavCatalogDir": custom_dir.to_str().unwrap()
        }))
        .unwrap();
        assert_eq!(
            custom_cat,
            KtavCatalog::Custom {
                path: custom_dir.clone()
            }
        );
        let res_custom = search(
            &shared,
            &ktav,
            &custom_cat,
            String::new(),
            serde_json::from_value(json!("catalog")).unwrap(),
        )
        .unwrap();
        assert_eq!(res_custom["catalog_available"], true);

        // output_font_ktav unified path: shared vs project-only
        let inspect_args = vec![
            "font".into(),
            "inspect".into(),
            "--".into(),
            "/tmp/Font.ttf".into(),
        ];
        run_for_output(Some(&shared), &ktav, &custom_cat, &project, &inspect_args).unwrap();
        run_for_output(None, &ktav, &custom_cat, &project, &inspect_args).unwrap();
        run_for_output(None, &ktav, &default_cat, &project, &inspect_args).unwrap();

        let calls: Vec<String> = fs::read_to_string(&log)
            .unwrap()
            .lines()
            .map(str::to_owned)
            .collect();
        assert_eq!(
            calls[0],
            format!(
                "--state-dir {} --catalog-dir {} --json search --source catalog",
                shared.join(".ktav").display(),
                default_dir.display()
            )
        );
        assert_eq!(
            calls[2],
            format!(
                "--state-dir {} --catalog-dir {} --json search --source catalog",
                shared.join(".ktav").display(),
                custom_dir.display()
            )
        );
        assert_eq!(
            calls[4],
            format!(
                "--state-dir {} --catalog-dir {} --json font inspect -- /tmp/Font.ttf",
                shared.join(".ktav").display(),
                custom_dir.display()
            )
        );
        assert_eq!(
            calls[5],
            format!(
                "--catalog-dir {} --json font inspect -- /tmp/Font.ttf",
                custom_dir.display()
            )
        );
        assert_eq!(
            calls[6],
            format!(
                "--catalog-dir {} --json font inspect -- /tmp/Font.ttf",
                default_dir.display()
            )
        );
    }

    #[test]
    fn adr0317_i3_shared_state_keeps_imports_and_assets_without_migration() {
        let sandbox = testdir::fresh("adr0317-shared-imports");
        let shared = sandbox.join("shared");
        let package = format!("import-{}", "7".repeat(64));
        let id = format!("{package}:0");
        let font_dir = shared.join(".ktav/local/fonts").join(&package).join("font");
        fs::create_dir_all(&font_dir).unwrap();
        let font = font_dir.canonicalize().unwrap().join("Imported.ttf");
        fs::write(&font, b"imported-font").unwrap();
        save_font_memo(&shared, &id, "保持されるメモ").unwrap();

        let default_dir = sandbox.join("os-default/ktav/catalog");
        fs::create_dir_all(&default_dir).unwrap();
        let catalog = resolve_catalog_with_default(&json!({}), || Some(default_dir)).unwrap();

        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            &format!(
                r#"{json}[ "$1" = --state-dir ] && [ "$2" -ef {state} ] && [ "$3" = --catalog-dir ] && [ "$5" = --json ] || exit 1
shift 5
case "$1" in
show) printf '{{"id":"{id}","origin":"import","face":0,"path":"%s"}}\n' "$(json '{font}')" ;;
*) exit 1 ;;
esac
"#,
                json = testkit::JSON_WORD,
                state = testkit::quoted(&shared.join(".ktav")),
                font = font.display(),
            ),
        );

        let found = specimen(&shared, &ktav, &catalog, &id).unwrap();
        assert_eq!(
            Path::new(&found.path).canonicalize().unwrap(),
            font.canonicalize().unwrap()
        );
        assert_eq!(font_memo(&shared, &id).unwrap(), "保持されるメモ");
        assert!(font.is_file());
    }

    #[test]
    fn adr0317_i4_clear_specimen_cache_leaves_catalog_dir_untouched() {
        let sandbox = testdir::fresh("adr0317-cache-isolation");
        let shared = sandbox.join("shared");
        fs::create_dir_all(shared.join(".ktav/specimens/abc")).unwrap();
        fs::write(shared.join(".ktav/specimens/abc/Sample.ttf"), b"specimen").unwrap();
        fs::create_dir_all(shared.join(".ktav/cache/fonts/bundle-abc")).unwrap();
        fs::write(shared.join(".ktav/cache/fonts/bundle-abc/blob"), b"bundle").unwrap();

        let catalog_dir = sandbox.join("os-default/ktav/catalog");
        fs::create_dir_all(&catalog_dir).unwrap();
        for (name, bytes) in [
            ("current.zip", b"zip" as &[u8]),
            ("search-index.v2", b"search"),
            ("verified-index.v2", b"verified"),
        ] {
            fs::write(catalog_dir.join(name), bytes).unwrap();
        }
        let catalog = KtavCatalog::Default {
            resolved: catalog_dir.clone(),
        };

        let ktav = testkit::fake_tool(
            &sandbox,
            "ktav",
            &format!(
                r#"[ "$1" = --state-dir ] && [ "$2" -ef {state} ] && [ "$3" = --catalog-dir ] && [ "$4" = '{cat}' ] && [ "$5" = --json ] && [ "$6" = cache ] && [ "$7" = clear ] || exit 1
(cd "$2" && rm -rf cache/fonts/bundle-*)
printf '1\n'
"#,
                state = testkit::quoted(&shared.join(".ktav")),
                cat = catalog_dir.display(),
            ),
        );

        assert_eq!(clear_specimen_cache(&shared, &ktav, &catalog).unwrap(), 0);
        assert_eq!(fs::read(catalog_dir.join("current.zip")).unwrap(), b"zip");
        assert_eq!(
            fs::read(catalog_dir.join("search-index.v2")).unwrap(),
            b"search"
        );
        assert_eq!(
            fs::read(catalog_dir.join("verified-index.v2")).unwrap(),
            b"verified"
        );
    }

    #[test]
    fn adr0317_i6_catalog_validation_and_available_do_not_follow_symlinks() {
        let sandbox = testdir::fresh("adr0317-symlinks");
        let real_dir = sandbox.join("real-dir");
        fs::create_dir_all(&real_dir).unwrap();
        let real_zip = sandbox.join("real.zip");
        fs::write(&real_zip, b"zip").unwrap();

        // Symlink as custom ktavCatalogDir is rejected.
        let link_dir = sandbox.join("link-dir");
        testkit::symlink(&real_dir, &link_dir);
        assert!(validate_custom_catalog_dir(&link_dir).is_err());
        assert!(resolve_catalog(&json!({
            "ktavCatalogDir": link_dir.to_str().unwrap()
        }))
        .is_err());

        // Relative path, missing path, and regular file as ktavCatalogDir are rejected.
        assert!(validate_custom_catalog_dir(Path::new("relative/dir")).is_err());
        assert!(validate_custom_catalog_dir(&sandbox.join("missing")).is_err());
        assert!(validate_custom_catalog_dir(&real_zip).is_err());

        // Symlink at OS default catalog directory is rejected.
        assert!(resolve_catalog_with_default(&json!({}), || Some(link_dir.clone())).is_err());

        // Symlink current.zip inside a valid catalog dir is not followed.
        testkit::symlink(&real_zip, real_dir.join("current.zip"));
        let custom = resolve_catalog(&json!({
            "ktavCatalogDir": real_dir.to_str().unwrap()
        }))
        .unwrap();
        assert!(!catalog_available(&custom));
        let status = catalog_status(&json!({
            "ktavCatalogDir": real_dir.to_str().unwrap()
        }))
        .unwrap();
        assert!(!status.catalog_available);
        assert_eq!(status.catalog_bytes, None);
    }

    #[test]
    fn adr0317_i7_old_ktav_and_unresolvable_catalog_fail_closed_with_next_step() {
        let sandbox = testdir::fresh("adr0317-fail-closed");
        let shared = sandbox.join("shared");
        let project = sandbox.join("project");
        fs::create_dir_all(&shared).unwrap();
        fs::create_dir_all(&project).unwrap();
        let catalog = test_catalog(&sandbox);

        let log = sandbox.join("calls.log");
        let old_ktav = testkit::fake_tool(
            &sandbox,
            "old-ktav",
            &format!(
                r#"echo called >> {log}
printf "error: unexpected argument '--catalog-dir' found\n\nUsage: ktav [OPTIONS] <COMMAND>\n\nFor more information, try '--help'.\n" >&2
exit 2
"#,
                log = testkit::quoted(&log)
            ),
        );

        let err_run = search(
            &shared,
            &old_ktav,
            &catalog,
            String::new(),
            serde_json::from_value(json!("catalog")).unwrap(),
        )
        .unwrap_err();
        let err_proj = run_for_output(
            None,
            &old_ktav,
            &catalog,
            &project,
            &["font".into(), "inspect".into()],
        )
        .unwrap_err();
        let err_batch = inspect_batch(&shared, &old_ktav, &catalog, "import-font:0").unwrap_err();
        for err in [&err_run, &err_proj, &err_batch] {
            assert!(err.starts_with(CATALOG_DIR_UNSUPPORTED), "{err}");
            assert!(
                err.ends_with("（error: unexpected argument '--catalog-dir' found）"),
                "{err}"
            );
        }
        // No fallback invocation without --catalog-dir happened (exactly 3 calls total).
        assert_eq!(fs::read_to_string(&log).unwrap().lines().count(), 3);

        // Unresolvable OS default returns ADR 0189 error pointing to settings.
        let unresolvable = resolve_catalog_with_default(&json!({}), || None).unwrap_err();
        assert!(
            unresolvable.contains("設定の「共有ライブラリ」の「ktav のカタログフォルダ」"),
            "{unresolvable}"
        );
        assert!(unresolvable.contains("「選ぶ」"), "{unresolvable}");

        // Invalid custom ktavCatalogDir returns ADR 0189 error pointing to settings.
        let invalid = resolve_catalog(&json!({ "ktavCatalogDir": "relative" })).unwrap_err();
        assert!(
            invalid.contains("設定の「共有ライブラリ」の「ktav のカタログフォルダ」"),
            "{invalid}"
        );
        assert!(invalid.contains("「デフォルトに戻す」"), "{invalid}");
    }
}
