//! What the webview may reach (docs/adr/0042, docs/adr/0050): the paths it may
//! read and write, the subcommands it may run, and the settings only Rust changes.
//! Everything here is pure or touches only the file system, so it is tested
//! without Tauri; lib.rs puts it in front of the commands.

use crate::messages;
use serde_json::{Map, Value};

/// A workspace the settings do not register.
pub fn not_registered(path: &Path) -> String {
    format!(
        "error[A05020]: {} は登録済みのワークスペースではありません。ワークスペースバーの「ワークスペースを足す…」で足してから、もう一度操作してください",
        path.display()
    )
}
use std::path::{Component, Path, PathBuf};

/// The places the webview may reach, canonical.
#[derive(Clone, Debug, Default)]
pub struct Reach {
    /// Read and written: the workspaces, the shared library, the app's temporary directory.
    pub roots: Vec<PathBuf>,
    /// Read only, except for the trash in it: config.json, plugins/, trash/.
    pub config: PathBuf,
    /// The trash in the config directory, read and written.
    pub trash: PathBuf,
    /// Files and folders dropped from Finder while the app runs: read only.
    pub dropped: Vec<PathBuf>,
    pub template_workspace: Option<PathBuf>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Access {
    Read,
    Write,
}

/// An absolute path made canonical; a path that does not exist yet is checked
/// through its nearest existing parent, and may not climb with `..` after it.
pub fn resolve(p: &Path) -> Option<PathBuf> {
    if !p.is_absolute() {
        return None;
    }
    if let Ok(c) = p.canonicalize() {
        return Some(c);
    }
    let base = p.ancestors().skip(1).find(|a| a.exists())?;
    let rest = p.strip_prefix(base).ok()?;
    rest.components()
        .all(|c| matches!(c, Component::Normal(_)))
        .then(|| base.canonicalize().ok().map(|b| b.join(rest)))
        .flatten()
}

pub fn shared_library(config: &Value) -> Option<&Path> {
    config
        .get("libraryDir")?
        .as_str()
        .filter(|path| !path.is_empty())
        .map(Path::new)
}

fn template_workspace(config: &Value) -> Option<PathBuf> {
    shared_library(config).map(|shared| shared.join("templates"))
}

pub fn matches_template_workspace(shared: &Path, path: &Path) -> bool {
    let template = shared.join("templates");
    path == template
        || (ordinary_directory(&template)
            && canon(path)
                .zip(canon(&template))
                .is_some_and(|(a, b)| a == b))
}

fn ordinary_directory(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_dir())
}

pub fn editing_workspaces(config: &Value) -> Vec<PathBuf> {
    let mut roots: Vec<_> = strings(config.get("workspaces"))
        .into_iter()
        .map(PathBuf::from)
        .collect();
    if let Some(template) = template_workspace(config).filter(|path| ordinary_directory(path)) {
        if !roots.contains(&template) {
            roots.push(template);
        }
    }
    roots
}

/// The workspace containing a rename source. Moving any registered
/// workspace, including one nested in another, is outside the rename operation.
#[cfg(test)]
pub fn workspace_for_rename(config: &Value, source: &Path) -> Option<PathBuf> {
    let roots: Vec<_> = editing_workspaces(config)
        .iter()
        .filter_map(|path| canon(path))
        .collect();
    if roots.iter().any(|root| root.starts_with(source)) {
        return None;
    }
    roots
        .into_iter()
        .filter(|root| source.starts_with(root))
        .max_by_key(|root| root.components().count())
}

fn canon(p: &Path) -> Option<PathBuf> {
    (!p.as_os_str().is_empty())
        .then(|| p.canonicalize().ok())
        .flatten()
}

/// Whether a path has a `.git` component; case is ignored, as APFS ignores it (docs/adr/0204).
fn has_git_dir(p: &Path) -> bool {
    p.components()
        .any(|c| matches!(c, Component::Normal(name) if name.eq_ignore_ascii_case(".git")))
}

/// Whether `p` as given, or `r` as resolved, has a `.git` component below `root`.
/// The given path is cut at its deepest ancestor that resolves to `root`.
fn into_git_dir(p: &Path, r: &Path, root: &Path) -> bool {
    let given = || {
        p.ancestors()
            .find(|a| canon(a).as_deref() == Some(root))
            .and_then(|a| p.strip_prefix(a).ok())
    };
    r.strip_prefix(root).is_ok_and(has_git_dir) || given().is_some_and(has_git_dir)
}

impl Reach {
    /// The reach from the settings Rust keeps and the app's own directories.
    pub fn new(config: &Value, config_dir: &Path, cache_dir: &Path, dropped: &[PathBuf]) -> Reach {
        let workspaces = config
            .get("workspaces")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(PathBuf::from);
        let library = config
            .get("libraryDir")
            .and_then(Value::as_str)
            .map(PathBuf::from);
        let template_workspace = template_workspace(config);
        let config = canon(config_dir).unwrap_or_else(|| config_dir.to_path_buf());
        Reach {
            roots: workspaces
                .chain(library)
                .chain(std::iter::once(cache_dir.to_path_buf()))
                .filter_map(|p| canon(&p))
                .collect(),
            trash: config.join("trash"),
            config,
            dropped: dropped.iter().filter_map(|p| canon(p)).collect(),
            template_workspace,
        }
    }

    /// Whether the webview may read or write `p`; the error names the path.
    pub fn check(&self, p: &Path, access: Access) -> Result<(), String> {
        let refuse = || {
            Err(format!(
                "error[A05001]: Aleph の扱う範囲の外です：{}。設定の「ワークスペース」で、このパスを含むフォルダを足してください",
                p.display()
            ))
        };
        if self.template_workspace.as_ref().is_some_and(|root| {
            p.starts_with(root)
                && std::fs::symlink_metadata(root).is_ok_and(|meta| meta.is_symlink())
        }) {
            return refuse();
        }
        let Some(r) = resolve(p) else {
            return refuse();
        };
        let under = |root: &PathBuf| !root.as_os_str().is_empty() && r.starts_with(root);
        let in_config = under(&self.config);
        let in_trash = under(&self.trash);
        let ok = match access {
            Access::Read => {
                self.roots.iter().any(under) || in_config || self.dropped.iter().any(under)
            }
            // config.json and plugins/ are written by Rust alone; the trash is the webview's
            Access::Write => in_trash || (self.roots.iter().any(under) && !in_config),
        };
        // Git's own directory is never written from the webview, even in the trash
        // (docs/adr/0204); counted below the root, so a root inside one still works.
        if ok
            && access == Access::Write
            && self
                .roots
                .iter()
                .chain(std::iter::once(&self.trash))
                .filter(|root| under(root))
                .any(|root| into_git_dir(p, &r, root))
        {
            return Err(format!(
                "error[A05002]: Git の管理ディレクトリ (.git) の中には書けません：{}",
                p.display()
            ));
        }
        if ok {
            Ok(())
        } else {
            refuse()
        }
    }
}

// ---- subcommands ----

/// A Golem diagnostic code, `^G[0-9]{5}$` (docs/adr/0190).
fn golem_code(s: &str) -> bool {
    s.len() == 6 && s.starts_with('G') && s[1..].bytes().all(|b| b.is_ascii_digit())
}

/// A word that starts with `[a-z0-9]` and goes on with `[a-z0-9]` or one of `more`.
fn plugin_word(s: &str, more: &[u8]) -> bool {
    let plain = |b: &u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    s.as_bytes()
        .split_first()
        .is_some_and(|(h, t)| plain(h) && t.iter().all(|b| plain(b) || more.contains(b)))
}

/// A plugin's diagnostic code, `^[a-z0-9][a-z0-9_-]*/[a-z0-9][a-z0-9_.-]*$` (docs/adr/0190).
fn plugin_code(s: &str) -> bool {
    s.split_once('/')
        .is_some_and(|(p, c)| plugin_word(p, b"_-") && plugin_word(c, b"_.-"))
}

/// An Emet diagnostic code, `^emet/E[0-9]{5}$` (docs/adr/0293).
fn emet_code(s: &str) -> bool {
    s.strip_prefix("emet/E")
        .is_some_and(|digits| digits.len() == 5 && digits.bytes().all(|b| b.is_ascii_digit()))
}

/// `golem explain` takes exactly one diagnostic code (docs/adr/0190, I4; docs/adr/0293, I4).
fn explain_args(rest: &[String]) -> Result<(), String> {
    match rest {
        [code] if golem_code(code) || plugin_code(code) || emet_code(code) => Ok(()),
        [code] => Err(format!(
            "error[A05013]: 診断のコード {code} は golem explain に渡せない形のため、説明を出せません。Golem のマニュアルで、このコードを探してください"
        )),
        [] => Err(messages::internal("error[A05014]: golem explain に診断のコードがありません")),
        _ => Err(messages::internal(
            "error[A05015]: golem explain に渡せる診断のコードは一つだけです",
        )),
    }
}

// ---- the arguments of golem and shem (docs/adr/0203) ----

/// What follows an option on the command line.
#[derive(Clone, Copy)]
enum Takes {
    Nothing,
    OneOf(&'static [&'static str]),
    /// A whole dpi from 36 to 1200, written without a sign or leading zeros.
    Dpi,
    /// A range from page 1 through 65535, without leading zeros.
    FirstPages,
    /// A path checked against `Reach` with the given access mode.
    Path(Access),
    /// 規則名 (`^[a-z0-9][a-z0-9-]*$`) を受け取り、複数回指定できる。
    RuleName,
    /// `OneOf` に加えて `pdf:<name>` を許可する。
    TargetOrNamedPdf(&'static [&'static str]),
}

/// What a positional argument names.
#[derive(Clone, Copy)]
enum Positional {
    /// A path, absolute or from the working directory, that the reach lets be read or written.
    Path(Access),
    /// A folder name made right under the working directory, which must be writable there.
    NewName,
}

type Options = &'static [(&'static str, Takes)];

const FORMAT_JSON: (&str, Takes) = ("--format", Takes::OneOf(&["json"]));
const VERBOSE: (&str, Takes) = ("-v", Takes::Nothing);

/// The options and positional arguments Aleph passes to each subcommand; the rest are refused.
fn shape(program: &str, sub: &str) -> Option<(Options, &'static [Positional])> {
    match (program, sub) {
        ("golem", "build") => Some((
            &[
                FORMAT_JSON,
                ("--no-notices", Takes::Nothing),
                // the layout map of Golem root ADR 0663 (docs/adr/0238, docs/adr/0242)
                ("--source-map", Takes::Nothing),
                // galley preview and redline options (docs/adr/0245, docs/adr/0246)
                ("--galley", Takes::Nothing),
                ("--show-redlines", Takes::Nothing),
                ("--galley-redlines", Takes::Path(Access::Read)),
                ("--profile", Takes::OneOf(&["dev", "prod"])),
                (
                    "--target",
                    Takes::TargetOrNamedPdf(&["html", "epub", "text", "pdf", "pdf-screen"]),
                ),
                ("--marks", Takes::OneOf(&["japanese", "western", "none"])),
                // the style panel's trial (docs/adr/0254, Golem root ADR 0674)
                ("--snapshot-stdin", Takes::Nothing),
                // without the output (docs/adr/0333, Golem root ADR 0776)
                ("--no-output", Takes::Nothing),
            ],
            &[],
        )),
        ("golem", "check" | "lint") => Some((&[FORMAT_JSON, VERBOSE], &[])),
        ("golem", "preflight") => Some((
            &[FORMAT_JSON, ("--target", Takes::TargetOrNamedPdf(&[]))],
            &[],
        )),
        ("golem", "fmt") => Some((&[], &[Positional::Path(Access::Write)])),
        ("golem", "new") => Some((&[("--no-fonts", Takes::Nothing)], &[Positional::NewName])),
        // the resolved kinsoku and hanging of a project (docs/adr/0090), and its sets of an unsaved style.toml (docs/adr/0254, Golem root ADR 0675)
        ("golem", "kinsoku") => Some((
            &[
                ("--schema", Takes::OneOf(&["1", "2"])),
                ("--snapshot-stdin", Takes::Nothing),
            ],
            &[Positional::Path(Access::Read)],
        )),
        ("golem", "cover") => Some((
            &[
                ("--plan", Takes::Nothing),
                ("--output", Takes::Path(Access::Write)),
            ],
            &[Positional::Path(Access::Read)],
        )),
        ("shem", "render") => Some((
            &[
                ("--dpi", Takes::Dpi),
                ("--box", Takes::OneOf(&["trim"])),
                ("--pages", Takes::FirstPages),
            ],
            &[
                Positional::Path(Access::Read),
                Positional::Path(Access::Write),
            ],
        )),
        ("shem", "cover-preview") => Some((
            &[
                ("--finishing", Takes::Path(Access::Read)),
                ("--box", Takes::OneOf(&["trim", "bleed"])),
                ("--dpi", Takes::Dpi),
                ("--guides", Takes::Nothing),
                ("--pp", Takes::Nothing),
            ],
            &[
                Positional::Path(Access::Read),
                Positional::Path(Access::Write),
            ],
        )),
        _ => None,
    }
}

fn is_windows_reserved_name(name: &str) -> bool {
    matches!(
        name,
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

pub(crate) fn is_named_pdf_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    !bytes.is_empty()
        && bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
        && !is_windows_reserved_name(name)
}

pub(crate) fn is_named_pdf_target(v: &str) -> bool {
    v.strip_prefix("pdf:").is_some_and(is_named_pdf_name)
}

fn dpi(s: &str) -> bool {
    !s.starts_with('0')
        && !s.is_empty()
        && s.bytes().all(|b| b.is_ascii_digit())
        && s.parse::<u32>().is_ok_and(|n| (36..=1200).contains(&n))
}

fn first_pages(s: &str) -> bool {
    let Some(last) = s.strip_prefix("1-") else {
        return false;
    };
    !last.is_empty()
        && !last.starts_with('0')
        && last.bytes().all(|b| b.is_ascii_digit())
        // shem expands the range before comparing it with the document length.
        && last.parse::<u16>().is_ok_and(|n| n > 0)
}

fn rule_name(s: &str) -> bool {
    let mut bytes = s.bytes();
    matches!(bytes.next(), Some(b) if b.is_ascii_lowercase() || b.is_ascii_digit())
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn takes(t: Takes, v: &str) -> bool {
    match t {
        Takes::Nothing => true,
        Takes::OneOf(list) => list.contains(&v),
        Takes::Dpi => dpi(v),
        Takes::FirstPages => first_pages(v),
        Takes::Path(_) => !v.is_empty() && !v.starts_with('-'),
        Takes::RuleName => rule_name(v),
        Takes::TargetOrNamedPdf(list) => list.contains(&v) || is_named_pdf_target(v),
    }
}

/// The positional arguments of `rest`, after checking every option in it against `options`:
/// each word exactly as listed, at most once, its value in the next argument.
fn positionals<'a>(
    what: &str,
    options: Options,
    rest: &'a [String],
    seen: &[&str],
    opt_paths: &mut Vec<(Access, &'a str)>,
) -> Result<Vec<&'a str>, String> {
    match rest {
        [] => Ok(vec![]),
        [a, tail @ ..] if a.starts_with('-') => {
            let Some(&(name, t)) = options.iter().find(|(n, _)| n == a) else {
                return Err(messages::internal(&format!(
                    "error[A05005]: {what} の引数 {a} は Aleph から使えません"
                )));
            };
            if !matches!(t, Takes::RuleName) && seen.contains(&name) {
                return Err(messages::internal(&format!(
                    "error[A05006]: {what} の引数 {a} が二度あります"
                )));
            }
            let tail = match (t, tail) {
                (Takes::Nothing, _) => tail,
                (Takes::Path(access), [v, after @ ..]) if takes(t, v) => {
                    opt_paths.push((access, v));
                    after
                }
                (_, [v, after @ ..]) if takes(t, v) => after,
                (_, [v, ..]) => {
                    return Err(messages::internal(&format!(
                        "error[A05007]: {what} の {a} に {v} は渡せません"
                    )))
                }
                (_, []) => {
                    return Err(messages::internal(&format!(
                        "error[A05008]: {what} の {a} に値がありません"
                    )))
                }
            };
            positionals(what, options, tail, &[seen, &[name]].concat(), opt_paths)
        }
        [a, tail @ ..] => positionals(what, options, tail, seen, opt_paths)
            .map(|later| std::iter::once(a.as_str()).chain(later).collect()),
    }
}

/// A name for `golem new`: one plain folder name, no path.
fn folder_name(s: &str) -> bool {
    !s.is_empty()
        && !s.contains('/')
        && s != "."
        && s != ".."
        && (cfg!(not(windows)) || windows_folder_name(s))
}

/// Whether Windows takes the name as it is: it reads `\` and `:` as separators, and drops a period
/// or a space at the end (docs/adr/0336 I4).
fn windows_folder_name(s: &str) -> bool {
    !s.contains(['\\', ':']) && !s.ends_with(['.', ' '])
}

fn positional(
    what: &str,
    kind: Positional,
    a: &str,
    cwd: &Path,
    reach: &Reach,
) -> Result<(), String> {
    let at = |p: &str| {
        let p = Path::new(p);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            cwd.join(p)
        }
    };
    match kind {
        Positional::NewName if folder_name(a) => reach.check(&cwd.join(a), Access::Write),
        Positional::NewName if cfg!(windows) => Err(format!(
            "error[A05012]: プロジェクトの名前 {a} は使えません。「/」「\\」「:」を含まず、「.」か空白で終わらない一つのフォルダ名にしてください"
        )),
        Positional::NewName => Err(format!(
            "error[A05011]: プロジェクトの名前 {a} は使えません。「/」を含まない一つのフォルダ名にしてください"
        )),
        Positional::Path(_) if a.is_empty() => {
            Err(messages::internal(&format!("error[A05010]: {what} に空の引数があります")))
        }
        Positional::Path(access) => reach.check(&at(a), access),
    }
}

fn migrate_args(rest: &[String], cwd: &Path, reach: &Reach) -> Result<(), String> {
    const OPTIONS: Options = &[
        ("--list", Takes::Nothing),
        ("--check", Takes::Nothing),
        ("--rule", Takes::RuleName),
    ];
    let what = "golem migrate";
    let mut opt_paths = Vec::new();
    let found = positionals(what, OPTIONS, rest, &[], &mut opt_paths)?;
    if rest.iter().any(|a| a == "--list") && (rest.len() > 1 || !found.is_empty()) {
        return Err(messages::internal(&format!(
            "error[A05021]: {what} の --list は単独で指定してください"
        )));
    }
    let access = if rest.iter().any(|a| a == "--check") {
        Access::Read
    } else {
        Access::Write
    };
    found
        .into_iter()
        .try_for_each(|a| positional(what, Positional::Path(access), a, cwd, reach))
}

/// `golem aleph regex-matches [PROJECT] [--snapshot-stdin]` (docs/adr/0244, Golem root ADR 0736).
fn aleph_args(rest: &[String], cwd: &Path, reach: &Reach) -> Result<(), String> {
    let program = "golem aleph";
    let Some((sub, tail)) = rest.split_first() else {
        return Err(messages::internal(&format!(
            "error[A05004]: {program} のサブコマンドがありません"
        )));
    };
    match sub.as_str() {
        "regex-matches" => {
            const OPTIONS: Options = &[("--snapshot-stdin", Takes::Nothing)];
            let what = "golem aleph regex-matches";
            let mut opt_paths = Vec::new();
            let found = positionals(what, OPTIONS, tail, &[], &mut opt_paths)?;
            if found.len() > 1 {
                return Err(messages::internal(&format!(
                    "error[A05009]: {what} に渡せる位置引数は {} 個です（渡されたのは {} 個）",
                    1,
                    found.len()
                )));
            }
            found
                .into_iter()
                .try_for_each(|a| positional(what, Positional::Path(Access::Read), a, cwd, reach))
        }
        _ => Err(messages::internal(&format!(
            "error[A05003]: {program} の {sub} は Aleph から使えません"
        ))),
    }
}

/// `golem import` takes stdin/stdout only with an explicit format (docs/adr/0061, docs/adr/0203). LaTeX
/// is read from its absolute path, and its answer goes to stdout too (docs/adr/0369); it alone may go without
/// its limits (docs/adr/0374).
fn import_args(rest: &[String], reach: &Reach) -> Result<(), String> {
    let words = rest.iter().map(String::as_str).collect::<Vec<_>>();
    let latex = match words.as_slice() {
        ["latex", source, "--project", project, tail @ ..] => Some((*source, Some(*project), tail)),
        ["latex", source, tail @ ..] => Some((*source, None, tail)),
        _ => None,
    };
    if let Some((
        source,
        project,
        ["--snapshot-stdin", "--output", "-", "--format", "json"]
        | ["--snapshot-stdin", "--output", "-", "--format", "json", "--no-resource-limits"],
    )) = latex
    {
        let source = Path::new(source);
        if source.is_absolute()
            && source
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("tex"))
            && project.is_none_or(|project| Path::new(project).is_absolute())
        {
            return std::iter::once(source)
                .chain(project.map(Path::new))
                .try_for_each(|path| reach.check(path, Access::Read));
        }
    }
    let ok = matches!(
        words.as_slice(),
        [
            "markdown",
            "--dialect",
            "gfm" | "zenn",
            "-",
            "--output",
            "-"
        ] | ["tikz", "-", "--output", "-"]
    );
    if ok {
        Ok(())
    } else {
        let what = "golem import";
        let joined = rest.join(" ");
        Err(messages::internal(&format!(
            "error[A05005]: {what} の引数 {joined} は Aleph から使えません"
        )))
    }
}

/// Exactly the command that lists Golem's targets, which writes no output (docs/adr/0324, golem root ADR 0774).
pub(crate) fn lists_targets(args: &[String]) -> bool {
    args == ["build", "--list-targets", "--format", "json"]
}

/// Whether `tool` may run this: a build puts its outputs in the project's `build/`, so it is the
/// writer's own (`export`), a galley, or the list of the targets. The previews of the pages and of
/// the text are built by `build_page_preview` (docs/adr/0377).
pub fn allowed_tool(program: &str, args: &[String], export: bool) -> Result<(), String> {
    let galley = args.iter().any(|arg| arg == "--galley");
    if !builds(program, args) || export || galley || lists_targets(args) {
        Ok(())
    } else {
        Err(messages::internal(
            "error[A05027]: 書き出しの印のない golem build は build フォルダに書けません",
        ))
    }
}

/// Whether `tool_stoppable` may run this: no build at all (docs/adr/0377).
pub fn allowed_stoppable(program: &str, args: &[String]) -> Result<(), String> {
    if builds(program, args) {
        Err(messages::internal(
            "error[A05028]: golem build は、途中で止める命令では動かせません",
        ))
    } else {
        Ok(())
    }
}

fn builds(program: &str, args: &[String]) -> bool {
    program == "golem" && args.first().is_some_and(|sub| sub == "build")
}

/// `allowed` for Golem run with a text on its standard input. A build there does not go
/// through the font check, so it must be the trial that writes no output (docs/adr/0333).
pub fn allowed_input(args: &[String], cwd: &Path, reach: &Reach) -> Result<(), String> {
    allowed("golem", args, cwd, reach)?;
    let missing = ["--snapshot-stdin", "--no-output"]
        .into_iter()
        .find(|option| !args.iter().any(|a| a == option));
    match missing {
        Some(option) if args.first().is_some_and(|sub| sub == "build") => Err(messages::internal(
            &format!("error[A05022]: 標準入力を渡す golem build に {option} がありません"),
        )),
        _ => Ok(()),
    }
}

/// Whether `args` are an argument list Aleph passes to `program` run in `cwd`: the
/// subcommand, its options and their values, and its positional arguments, whose
/// paths `reach` must let be read or written (docs/adr/0042, docs/adr/0190, docs/adr/0203).
pub fn allowed(program: &str, args: &[String], cwd: &Path, reach: &Reach) -> Result<(), String> {
    let Some((sub, rest)) = args.split_first() else {
        return Err(messages::internal(&format!(
            "error[A05004]: {program} のサブコマンドがありません"
        )));
    };
    if program == "golem" && lists_targets(args) {
        return Ok(());
    }
    if program == "golem" && sub == "explain" {
        return explain_args(rest);
    }
    if program == "golem" && sub == "migrate" {
        return migrate_args(rest, cwd, reach);
    }
    if program == "golem" && sub == "aleph" {
        return aleph_args(rest, cwd, reach);
    }
    if program == "golem" && sub == "import" {
        return import_args(rest, reach);
    }
    let what = format!("{program} {sub}");
    let Some((options, kinds)) = shape(program, sub) else {
        return Err(messages::internal(&format!(
            "error[A05003]: {program} の {sub} は Aleph から使えません"
        )));
    };
    let mut opt_paths = Vec::new();
    let found = positionals(&what, options, rest, &[], &mut opt_paths)?;
    if program == "golem" && sub == "cover" {
        let has_plan = rest.iter().any(|a| a == "--plan");
        let has_output = rest.iter().any(|a| a == "--output");
        match (has_plan, has_output) {
            (true, false) | (false, true) => {}
            (true, true) => {
                return Err(messages::internal(
                    "error[A05023]: golem cover に --plan と --output は同時に渡せません",
                ))
            }
            (false, false) => {
                return Err(messages::internal(
                    "error[A05024]: golem cover には --plan か --output のどちらかが必要です",
                ))
            }
        }
    }
    if found.len() != kinds.len() {
        return Err(messages::internal(&format!(
            "error[A05009]: {what} に渡せる位置引数は {} 個です（渡されたのは {} 個）",
            kinds.len(),
            found.len()
        )));
    }
    kinds
        .iter()
        .zip(found)
        .try_for_each(|(&kind, a)| positional(&what, kind, a, cwd, reach))?;
    opt_paths
        .into_iter()
        .try_for_each(|(access, a)| positional(&what, Positional::Path(access), a, cwd, reach))
}

// ---- the settings Rust alone changes (docs/adr/0050) ----

pub const PATHS: [&str; 10] = [
    "libraryDir",
    "golemPath",
    "shemPath",
    "ktavPath",
    "ktavCatalogDir",
    "sofelPath",
    "claudePath",
    "codexPath",
    "paniniPath",
    "geminiPath",
];

/// The model of the local connector (docs/adr/0081), chosen through Rust,
/// which checks it against the list; the webview's saves keep it as it was.
pub const ASSISTANT_MODEL: &str = "assistantModel";

/// The connectors the writer approved in Rust's native dialog (docs/adr/0081,
/// I6); the webview's saves keep it as it was.
pub const ASSISTANT_APPROVED: &str = "assistantApproved";

/// The connectors the writer approved for CLI mode in Rust's native dialog
/// (docs/adr/0313, I2); kept separate from `assistantApproved` and never
/// auto-migrated from it. The webview's saves keep it as it was.
pub const ASSISTANT_CLI_APPROVED: &str = "assistantCliApproved";

/// Whether the writer approved the connector `id`.
pub fn approved(current: &Value, id: &str) -> bool {
    strings(current.get(ASSISTANT_APPROVED))
        .iter()
        .any(|a| a == id)
}

/// Whether the writer approved CLI mode for the connector `id` (docs/adr/0313, I2).
pub fn approved_cli(current: &Value, id: &str) -> bool {
    strings(current.get(ASSISTANT_CLI_APPROVED))
        .iter()
        .any(|a| a == id)
}

/// The settings with the connector `id` approved once.
pub fn approve(current: &Value, id: &str) -> Value {
    let mut o = object(current);
    let mut ids = strings(current.get(ASSISTANT_APPROVED));
    if !ids.iter().any(|a| a == id) {
        ids.push(id.into());
    }
    o.insert(ASSISTANT_APPROVED.into(), ids.into());
    Value::Object(o)
}

/// The settings with CLI mode for the connector `id` approved once (docs/adr/0313, I2).
pub fn approve_cli(current: &Value, id: &str) -> Value {
    let mut o = object(current);
    let mut ids = strings(current.get(ASSISTANT_CLI_APPROVED));
    if !ids.iter().any(|a| a == id) {
        ids.push(id.into());
    }
    o.insert(ASSISTANT_CLI_APPROVED.into(), ids.into());
    Value::Object(o)
}

/// The settings with the connector `id` no longer approved (docs/adr/0089, I1,
/// docs/adr/0313, I11): removes `id` from `assistantApproved` and, when
/// present, from `assistantCliApproved`; non-string elements are dropped, as
/// `approve` drops them.
pub fn revoke(current: &Value, id: &str) -> Value {
    let mut o = object(current);
    let ids: Vec<String> = strings(current.get(ASSISTANT_APPROVED))
        .into_iter()
        .filter(|a| a != id)
        .collect();
    o.insert(ASSISTANT_APPROVED.into(), ids.into());
    if o.contains_key(ASSISTANT_CLI_APPROVED) {
        let cli_ids: Vec<String> = strings(current.get(ASSISTANT_CLI_APPROVED))
            .into_iter()
            .filter(|a| a != id)
            .collect();
        o.insert(ASSISTANT_CLI_APPROVED.into(), cli_ids.into());
    }
    Value::Object(o)
}

/// `revoke` for Claude Code, Codex, Gemini, and Grok, the connectors that are approved (I3).
pub fn revoked(current: &Value, id: &str) -> Result<Value, String> {
    match id {
        "claude" | "codex" | "gemini" | "grok" => Ok(revoke(current, id)),
        _ => Err(messages::internal(&format!(
            "error[A05016]: 承認を取り消せないコネクタです：{id}"
        ))),
    }
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect()
}

/// The settings to write when the webview saves `incoming`: its values, except
/// that it may only remove workspaces and empty the paths, never add or change them,
/// and the chosen model and the approved connectors stay as Rust wrote them.
pub fn merge(current: &Value, incoming: Value) -> Value {
    let Value::Object(mut out) = incoming else {
        return current.clone();
    };
    out.remove("gitPath");
    for k in [ASSISTANT_MODEL, ASSISTANT_APPROVED, ASSISTANT_CLI_APPROVED] {
        match current.get(k) {
            Some(v) => out.insert(k.into(), v.clone()),
            None => out.remove(k),
        };
    }
    let had = strings(current.get("workspaces"));
    let mut kept: Vec<String> = Vec::new();
    for w in strings(out.get("workspaces")) {
        if had.contains(&w) && !kept.contains(&w) {
            kept.push(w);
        }
    }
    out.insert("workspaces".into(), kept.into());
    for k in PATHS {
        let emptied = out.get(k).and_then(Value::as_str) == Some("");
        match current.get(k) {
            _ if emptied => {
                out.insert(k.into(), "".into());
            }
            Some(v) => {
                out.insert(k.into(), v.clone());
            }
            None => {
                out.remove(k);
            }
        }
    }
    Value::Object(out)
}

fn object(v: &Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

/// The settings with a workspace the writer chose added once.
pub fn add_workspace(current: &Value, path: &str) -> Value {
    let mut o = object(current);
    let mut ws = strings(current.get("workspaces"));
    if !ws.iter().any(|w| w == path) {
        ws.push(path.into());
    }
    o.insert("workspaces".into(), ws.into());
    Value::Object(o)
}

/// The settings key a program's path is kept under.
pub fn binary_key(name: &str) -> Option<&'static str> {
    match name {
        "golem" => Some("golemPath"),
        "shem" => Some("shemPath"),
        "ktav" => Some("ktavPath"),
        "sofel" => Some("sofelPath"),
        "claude" => Some("claudePath"),
        "codex" => Some("codexPath"),
        "gemini" => Some("geminiPath"),
        "panini" => Some("paniniPath"),
        _ => None,
    }
}

/// The settings with one of the paths Rust keeps set.
pub fn set_path(current: &Value, key: &str, path: &str) -> Value {
    let mut o = object(current);
    o.insert(key.into(), path.into());
    Value::Object(o)
}

/// Makes a new shared library under `parent` and returns its path.
pub fn make_library(parent: &Path) -> std::io::Result<PathBuf> {
    let lib = parent.join("Aleph Library");
    for sub in ["fonts", "plugins", "functions"] {
        std::fs::create_dir_all(lib.join(sub))?;
    }
    Ok(lib)
}

// ---- plugins (docs/adr/0042) ----

/// A plain name: no folders, no `..`, not hidden.
pub fn plain_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
}

/// The file of a plugin in the plugins folder, by its name.
pub fn plugin_file(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if plain_name(name) && name.ends_with(".js") {
        Ok(dir.join(name))
    } else {
        Err(format!(
            "error[A05017]: プラグインの名前として使えません：{name}。プラグインのファイルの名前を、.js で終わり、. で始まらず、フォルダの区切りと .. を含まないものにしてください"
        ))
    }
}

#[derive(Debug, PartialEq)]
pub enum Install {
    Copied(String),
    /// A plugin of that name is there; copy again with `overwrite`.
    Exists(String),
}

/// Copies a chosen `.js` into the plugins folder.
pub fn install_plugin(src: &Path, dir: &Path, overwrite: bool) -> Result<Install, String> {
    let name = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();
    let to = plugin_file(dir, &name)?;
    if to.exists() && !overwrite {
        return Ok(Install::Exists(name));
    }
    let failed = |e: std::io::Error| {
        messages::with_cause(
            "error[A05018]: プラグインをプラグインのフォルダにコピーできませんでした。フォルダの権限と空き容量を確かめてから、もう一度追加してください",
            e,
        )
    };
    std::fs::create_dir_all(dir).map_err(failed)?;
    std::fs::copy(src, &to).map_err(failed)?;
    Ok(Install::Copied(name))
}

/// Removes a plugin from the plugins folder by its name.
pub fn remove_plugin(dir: &Path, name: &str) -> Result<(), String> {
    std::fs::remove_file(plugin_file(dir, name)?).map_err(|e| {
        messages::with_cause(
            "error[A05019]: プラグインをプラグインのフォルダから外せませんでした。「フォルダを開く」でフォルダを開き、ファイルの権限を確かめてください",
            e,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    #[test]
    fn adr0189_i1_a_workspace_not_registered_says_how_to_add_it() {
        assert_eq!(
            not_registered(Path::new("/w")),
            "error[A05020]: /w は登録済みのワークスペースではありません。ワークスペースバーの「ワークスペースを足す…」で足してから、もう一度操作してください"
        );
    }
    use serde_json::json;

    fn setup(tag: &str) -> (PathBuf, Reach) {
        let d = testdir::fresh(tag);
        for p in ["ws/a", "cfg/plugins", "cfg/trash", "cache", "lib", "out/x"] {
            std::fs::create_dir_all(d.join(p)).unwrap();
        }
        let config = json!({ "workspaces": [d.join("ws").to_str().unwrap()], "libraryDir": d.join("lib").to_str().unwrap() });
        let r = Reach::new(&config, &d.join("cfg"), &d.join("cache"), &[]);
        (d, r)
    }

    #[test]
    fn inside_the_workspace_the_config_and_the_temporary_directory_passes() {
        let (d, r) = setup("reach-in");
        assert!(r.check(&d.join("ws/a/章.gm"), Access::Write).is_ok());
        assert!(r.check(&d.join("ws/new/deep/x.gm"), Access::Write).is_ok());
        assert!(r.check(&d.join("cache/pages/1.png"), Access::Write).is_ok());
        assert!(r.check(&d.join("lib/fonts/a.otf"), Access::Write).is_ok());
        assert!(r.check(&d.join("cfg/config.json"), Access::Read).is_ok());
        assert!(r.check(&d.join("cfg/plugins/a.js"), Access::Read).is_ok());
        assert!(r.check(&d.join("cfg/trash/1/a.gm"), Access::Write).is_ok());
    }

    #[test]
    fn outside_paths_and_climbing_out_are_refused() {
        let (d, r) = setup("reach-out");
        assert!(r.check(Path::new("/etc/hosts"), Access::Read).is_err());
        assert!(r.check(&d.join("out/x"), Access::Read).is_err());
        assert!(r.check(&d.join("ws/../out/x"), Access::Read).is_err());
        assert!(r
            .check(&d.join("ws/none/../../out/y"), Access::Write)
            .is_err());
        assert!(
            r.check(Path::new("ws/a"), Access::Read).is_err(),
            "relative"
        );
        assert!(
            r.check(&d.join("wsx/a"), Access::Read).is_err(),
            "a prefix is not a parent"
        );
    }

    #[test]
    fn a_link_from_the_workspace_to_the_outside_is_refused() {
        let (d, r) = setup("reach-link");
        crate::platform::testkit::symlink(d.join("out"), d.join("ws/link"));
        assert!(r.check(&d.join("ws/link/x"), Access::Read).is_err());
        assert!(r.check(&d.join("ws/link/new.gm"), Access::Write).is_err());
    }

    #[test]
    fn the_webview_cannot_write_the_plugins_or_the_settings() {
        let (d, r) = setup("reach-cfg");
        assert!(r
            .check(&d.join("cfg/plugins/evil.js"), Access::Write)
            .is_err());
        assert!(r.check(&d.join("cfg/config.json"), Access::Write).is_err());
        assert!(r.check(&d.join("cfg/window.json"), Access::Write).is_err());
    }

    #[test]
    fn dropped_paths_are_read_but_not_written() {
        let (d, _) = setup("reach-drop");
        std::fs::write(d.join("out/x/a.png"), "x").unwrap();
        let config = json!({ "workspaces": [d.join("ws").to_str().unwrap()] });
        let r = Reach::new(
            &config,
            &d.join("cfg"),
            &d.join("cache"),
            &[d.join("out/x")],
        );
        assert!(r.check(&d.join("out/x/a.png"), Access::Read).is_ok());
        assert!(r.check(&d.join("out/x/a.png"), Access::Write).is_err());
        assert!(r.check(&d.join("out/y.png"), Access::Read).is_err());
    }

    #[test]
    fn a_missing_workspace_reaches_nothing() {
        let d = testdir::fresh("reach-none");
        let config = json!({ "workspaces": [d.join("gone").to_str().unwrap()] });
        let r = Reach::new(&config, &d.join("cfg"), &d.join("cache"), &[]);
        assert!(r.check(&d.join("gone/a.gm"), Access::Read).is_err());
    }

    #[test]
    fn adr0070_i2_a_registered_nested_workspace_and_its_ancestors_cannot_be_renamed() {
        let (d, _) = setup("rename-workspaces");
        std::fs::create_dir_all(d.join("ws/a/b")).unwrap();
        let config = json!({ "workspaces": [d.join("ws").to_str().unwrap(), d.join("ws/a/b").to_str().unwrap()] });
        for source in [d.join("ws"), d.join("ws/a"), d.join("ws/a/b")] {
            assert!(workspace_for_rename(&config, &source.canonicalize().unwrap()).is_none());
        }
        assert_eq!(
            workspace_for_rename(
                &config,
                &d.join("ws/a/b").canonicalize().unwrap().join("sheet.gm")
            ),
            Some(d.join("ws/a/b").canonicalize().unwrap())
        );
    }

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    /// The project `ws/p` with a sheet and a PDF, and the reach around it (docs/adr/0203).
    fn tool_setup(tag: &str) -> (PathBuf, PathBuf, Reach) {
        let (d, r) = setup(tag);
        let cwd = d.join("ws/p");
        std::fs::create_dir_all(cwd.join("chapters")).unwrap();
        std::fs::write(cwd.join("a.gm"), "").unwrap();
        std::fs::write(cwd.join("a.pdf"), "").unwrap();
        (d, cwd, r)
    }

    fn tool_ok(program: &str, a: &[&str], cwd: &Path, r: &Reach) -> Result<(), String> {
        allowed(program, &args(a), cwd, r)
    }

    fn input_ok(args: &[&str], cwd: &Path, r: &Reach) -> Result<(), String> {
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        allowed_input(&args, cwd, r)
    }

    #[test]
    fn only_the_subcommands_aleph_uses_pass() {
        let (_, cwd, r) = tool_setup("tool-subcommands");
        for s in ["build", "check", "lint", "preflight"] {
            assert!(tool_ok("golem", &[s], &cwd, &r).is_ok(), "{s}");
        }
        assert!(tool_ok("git", &["status"], &cwd, &r).is_err());
        assert!(tool_ok("golem", &["serve"], &cwd, &r).is_err());
        assert!(tool_ok("golem", &[], &cwd, &r).is_err());
        assert!(tool_ok("sh", &["-c"], &cwd, &r).is_err());
    }

    #[test]
    fn adr0287_i1_named_pdf_targets_are_checked() {
        let (_, cwd, r) = tool_setup("adr0287-i1");
        assert_eq!(
            tool_ok("golem", &["build", "--target", "pdf:bunko"], &cwd, &r),
            Ok(())
        );
        assert_eq!(
            tool_ok("golem", &["build", "--target", "pdf:a1-2"], &cwd, &r),
            Ok(())
        );
        assert_eq!(
            tool_ok(
                "golem",
                &["preflight", "--target", "pdf:bunko", "--format", "json"],
                &cwd,
                &r
            ),
            Ok(())
        );
        for bad_preflight in ["html", "pdf", "pdf-screen", "epub", "text"] {
            assert!(
                tool_ok("golem", &["preflight", "--target", bad_preflight], &cwd, &r).is_err(),
                "{bad_preflight}"
            );
        }
        for bad_name in [
            "pdf:",
            "pdf:con",
            "pdf:prn",
            "pdf:aux",
            "pdf:nul",
            "pdf:com1",
            "pdf:com9",
            "pdf:lpt1",
            "pdf:lpt9",
            "pdf:Bunko",
            "pdf:1bunko",
            "pdf:-bunko",
            "pdf:../evil",
            "pdf:a/b",
            "pdf:a_b",
        ] {
            assert!(
                tool_ok("golem", &["build", "--target", bad_name], &cwd, &r).is_err(),
                "build {bad_name}"
            );
            assert!(
                tool_ok(
                    "golem",
                    &["preflight", "--target", bad_name, "--format", "json"],
                    &cwd,
                    &r
                )
                .is_err(),
                "preflight {bad_name}"
            );
        }
    }

    #[test]
    fn adr0203_i1_every_argument_aleph_passes_is_allowed() {
        let (d, cwd, r) = tool_setup("adr0203-i1");
        let out = d.join("cache/pdf-1");
        let out = out.to_str().unwrap();
        let project = cwd.to_str().unwrap();
        let golem: [&[&str]; 20] = [
            &["preflight", "--format", "json"],
            &["check", "--format", "json", "-v"],
            &["lint", "--format", "json", "-v"],
            // the outputs of buildArgs in app/projectbuild.test.ts
            &[
                "build",
                "--format",
                "json",
                "--no-notices",
                "--profile",
                "dev",
            ],
            &[
                "build",
                "--format",
                "json",
                "--no-notices",
                "--profile",
                "prod",
                "--target",
                "pdf",
                "--marks",
                "japanese",
            ],
            &[
                "build",
                "--format",
                "json",
                "--no-notices",
                "--profile",
                "dev",
                "--marks",
                "western",
            ],
            &[
                "build",
                "--format",
                "json",
                "--no-notices",
                "--profile",
                "dev",
                "--target",
                "pdf",
                "--marks",
                "none",
            ],
            &["build", "--target", "html"],
            &["build", "--target", "pdf"],
            &["build", "--target", "epub"],
            &["build", "--target", "text"],
            &["build", "--target", "pdf-screen"],
            &["build", "--target", "pdf", "--source-map"],
            &["build", "--target", "pdf", "--galley"],
            &["build", "--target", "pdf", "--galley", "--show-redlines"],
            &[
                "build",
                "--target",
                "pdf",
                "--galley",
                "--show-redlines",
                "--galley-redlines",
                "./redlines.json",
            ],
            &["fmt", "./a.gm"],
            &["new", "book", "--no-fonts"],
            &["kinsoku", project],
            &["explain", "G01001"],
        ];
        for a in golem {
            assert_eq!(tool_ok("golem", a, &cwd, &r), Ok(()), "{a:?}");
        }
        assert!(
            tool_ok(
                "golem",
                &[
                    "build",
                    "--target",
                    "pdf",
                    "--galley",
                    "--galley-redlines",
                    "/etc/passwd",
                ],
                &cwd,
                &r,
            )
            .is_err(),
            "--galley-redlines outside Reach must be refused"
        );
        let shem: [&[&str]; 4] = [
            &["render", "--dpi", "144", "./a.pdf", out],
            &["render", "--dpi", "36", "./a.pdf", "./out"],
            &["render", "--dpi", "1200", "./a.pdf", "./out"],
            &["render", "--dpi", "72", "./a.pdf", out],
        ];
        for a in shem {
            assert_eq!(tool_ok("shem", a, &cwd, &r), Ok(()), "{a:?}");
        }
    }

    #[test]
    fn adr0289_i1_golem_migrate_allows_valid_forms_and_refuses_invalid_ones() {
        let (_, cwd, r) = tool_setup("adr0289-i1");
        let allowed_cases: [&[&str]; 6] = [
            &["migrate"],
            &["migrate", "--list"],
            &["migrate", "--check"],
            &["migrate", "--check", "./a.gm"],
            &[
                "migrate",
                "--rule",
                "ruby-0511",
                "--rule",
                "import-star-0451",
                "--check",
                "./a.gm",
            ],
            &["migrate", "--rule", "index-levels-0511", "./a.gm"],
        ];
        for a in allowed_cases {
            assert_eq!(tool_ok("golem", a, &cwd, &r), Ok(()), "{a:?}");
        }

        let refused_cases: [&[&str]; 11] = [
            &["migrate", "--list", "--check"],
            &["migrate", "--list", "--rule", "ruby-0511"],
            &["migrate", "--list", "./a.gm"],
            &["migrate", "--list", "--list"],
            &["migrate", "--check", "--check"],
            &["migrate", "--rule"],
            &["migrate", "--rule", "../bad"],
            &["migrate", "--rule", ""],
            &["migrate", "--rule", "-ruby"],
            &["migrate", "--rule", "Ruby_0511"],
            &["migrate", "--check", "../../outside.gm"],
        ];
        for a in refused_cases {
            assert!(tool_ok("golem", a, &cwd, &r).is_err(), "{a:?}");
        }

        let ro_reach = Reach {
            dropped: vec![cwd.canonicalize().unwrap()],
            ..Default::default()
        };
        assert_eq!(
            tool_ok("golem", &["migrate", "--list"], &cwd, &ro_reach),
            Ok(())
        );
        assert_eq!(
            tool_ok("golem", &["migrate", "--check", "./a.gm"], &cwd, &ro_reach),
            Ok(())
        );
        assert!(tool_ok("golem", &["migrate", "./a.gm"], &cwd, &ro_reach).is_err());
    }

    #[test]
    fn adr0324_i2_only_the_whole_target_list_command_passes() {
        let (_, cwd, r) = tool_setup("adr0324-i2");
        let list = ["build", "--list-targets", "--format", "json"];
        assert_eq!(tool_ok("golem", &list, &cwd, &r), Ok(()));
        let refused: [&[&str]; 5] = [
            &["build", "--list-targets"],
            &["build", "--format", "json", "--list-targets"],
            &["build", "--list-targets", "--format", "human"],
            &[
                "build",
                "--list-targets",
                "--format",
                "json",
                "--target",
                "pdf",
            ],
            &["check", "--list-targets", "--format", "json"],
        ];
        for a in refused {
            assert!(tool_ok("golem", a, &cwd, &r).is_err(), "{a:?}");
        }
        assert!(tool_ok("shem", &list, &cwd, &r).is_err());
    }

    #[test]
    fn adr0271_a1_shem_can_render_the_trim_box_for_facing_pages() {
        let (_, cwd, r) = tool_setup("adr0271-a1");
        let args = [
            "render", "--dpi", "144", "--box", "trim", "./a.pdf", "./out",
        ];
        assert_eq!(tool_ok("shem", &args, &cwd, &r), Ok(()));
        for page_box in ["media", "crop", "bleed", "art"] {
            let args = ["render", "--box", page_box, "./a.pdf", "./out"];
            assert!(tool_ok("shem", &args, &cwd, &r).is_err(), "{page_box}");
        }
        assert!(tool_ok(
            "shem",
            &["render", "--box", "trim", "--box", "trim", "./a.pdf", "./out"],
            &cwd,
            &r
        )
        .is_err());
    }

    #[test]
    fn adr0203_i2_shem_render_accepts_only_first_page_ranges() {
        let (_, cwd, r) = tool_setup("adr0274-pages");
        for pages in ["1-1", "1-4", "1-516", "1-65535"] {
            let args = ["render", "--pages", pages, "./a.pdf", "./out"];
            assert_eq!(tool_ok("shem", &args, &cwd, &r), Ok(()), "{pages}");
        }
        for pages in [
            "2-4", "1", "1-0", "1-", "-4", "1-04", "1-4,6", "01-4", "", "1-65536",
        ] {
            let args = ["render", "--pages", pages, "./a.pdf", "./out"];
            assert!(tool_ok("shem", &args, &cwd, &r).is_err(), "{pages:?}");
        }
        let duplicate = [
            "render", "--pages", "1-4", "--pages", "1-4", "./a.pdf", "./out",
        ];
        assert!(tool_ok("shem", &duplicate, &cwd, &r).is_err());
    }

    #[test]
    fn adr0203_i2_an_option_outside_the_table_is_refused() {
        let (_, cwd, r) = tool_setup("adr0203-i2");
        let refused: [&[&str]; 8] = [
            &[
                "build",
                "--target",
                "pdf",
                "--check-font-licenses",
                "--ktav",
                "/bin/sh",
            ],
            &["build", "--staging-dir", "/tmp/x"],
            &["build", "--ktav-state-dir", "/tmp/x"],
            &["build", "--font-approval"],
            &["preflight", "--format", "json", "--rules", "/etc/passwd"],
            &["check", "--format=json"],
            &["check", "--for", "json"],
            &["lint", "-v", "--verbose"],
        ];
        for a in refused {
            let e = tool_ok("golem", a, &cwd, &r).unwrap_err();
            assert!(e.contains(crate::messages::INTERNAL_REPORT), "{a:?}: {e}");
        }
        let jobs = ["render", "--jobs", "4", "./a.pdf", "./out"];
        assert!(tool_ok("shem", &jobs, &cwd, &r).is_err());
        assert!(tool_ok("golem", &["fmt", "--check", "./a.gm"], &cwd, &r).is_err());
        let e = tool_ok("golem", &["build", "--ktav", "/bin/sh"], &cwd, &r).unwrap_err();
        assert!(e.contains("--ktav"), "{e}");
    }

    #[test]
    fn adr0330_i4_tool_refuses_a_staging_folder_and_the_markdown_target() {
        let (_, cwd, r) = tool_setup("adr0330-i4");
        for a in [
            &["build", "--target", "markdown"][..],
            &["build", "--target", "pdf", "--staging-dir", "/tmp/x"],
            &["build", "--target", "markdown", "--staging-dir", "/tmp/x"],
        ] {
            assert!(tool_ok("golem", a, &cwd, &r).is_err(), "{a:?}");
        }
    }

    #[test]
    fn adr0203_i3_a_value_outside_the_list_is_refused() {
        let (_, cwd, r) = tool_setup("adr0203-i3");
        let golem: [&[&str]; 6] = [
            &["build", "--target", "exe"],
            &["build", "--format", "human"],
            &["build", "--profile", "release"],
            &["build", "--marks", "both"],
            &["build", "--target"],
            &["check", "--format", "human"],
        ];
        for a in golem {
            assert!(tool_ok("golem", a, &cwd, &r).is_err(), "{a:?}");
        }
        for dpi in ["150.5", "0", "35", "1201", "", "+144", "0144", "1e3", "-1"] {
            let a = ["render", "--dpi", dpi, "./a.pdf", "./out"];
            assert!(tool_ok("shem", &a, &cwd, &r).is_err(), "{dpi}");
        }
    }

    #[test]
    fn adr0203_i4_an_option_given_twice_is_refused() {
        let (_, cwd, r) = tool_setup("adr0203-i4");
        let twice: [(&str, &[&str]); 4] = [
            ("golem", &["build", "--target", "pdf", "--target", "html"]),
            ("golem", &["check", "-v", "-v"]),
            ("golem", &["new", "book", "--no-fonts", "--no-fonts"]),
            (
                "shem",
                &["render", "--dpi", "72", "--dpi", "144", "./a.pdf", "./out"],
            ),
        ];
        for (program, a) in twice {
            assert!(tool_ok(program, a, &cwd, &r).is_err(), "{a:?}");
        }
    }

    #[test]
    fn adr0203_i5_a_wrong_number_of_positional_arguments_is_refused() {
        let (_, cwd, r) = tool_setup("adr0203-i5");
        let refused: [(&str, &[&str]); 9] = [
            ("golem", &["fmt"]),
            ("golem", &["fmt", "./a.gm", "./b.gm"]),
            ("golem", &["new", "--no-fonts"]),
            ("golem", &["new", "a", "b", "--no-fonts"]),
            ("golem", &["kinsoku"]),
            ("golem", &["build", "./a.gm"]),
            ("golem", &["check", "./a.gm"]),
            ("shem", &["render", "--dpi", "72", "./a.pdf"]),
            (
                "shem",
                &["render", "--dpi", "72", "./a.pdf", "./out", "./more"],
            ),
        ];
        for (program, a) in refused {
            assert!(tool_ok(program, a, &cwd, &r).is_err(), "{a:?}");
        }
    }

    #[test]
    fn adr0203_i6_a_path_outside_the_reach_is_refused() {
        let (d, cwd, r) = tool_setup("adr0203-i6");
        let outside = d.join("out/x");
        let outside = outside.to_str().unwrap();
        let refused: [(&str, &[&str]); 6] = [
            ("golem", &["fmt", "../../outside.gm"]),
            ("golem", &["fmt", outside]),
            ("golem", &["kinsoku", outside]),
            ("golem", &["kinsoku", "/etc"]),
            ("shem", &["render", "--dpi", "144", "./a.pdf", outside]),
            ("shem", &["render", "--dpi", "144", "/etc/hosts", "./out"]),
        ];
        for (program, a) in refused {
            assert!(tool_ok(program, a, &cwd, &r).is_err(), "{a:?}");
        }
        // the settings are read, never written: fmt and shem's output need writing
        let config = d.join("cfg/config.json");
        std::fs::write(&config, "{}").unwrap();
        let config = config.to_str().unwrap();
        let plugins = d.join("cfg/plugins");
        let plugins = plugins.to_str().unwrap();
        assert!(tool_ok("golem", &["kinsoku", config], &cwd, &r).is_ok());
        assert!(tool_ok("golem", &["fmt", config], &cwd, &r).is_err());
        assert!(tool_ok("shem", &["render", "./a.pdf", plugins], &cwd, &r).is_err());
        // golem new makes its folder in a working directory it may write
        let cfg = d.join("cfg");
        assert!(tool_ok("golem", &["new", "book", "--no-fonts"], &cfg, &r).is_err());
        let e = tool_ok("golem", &["fmt", outside], &cwd, &r).unwrap_err();
        assert!(e.contains("Aleph の扱う範囲の外です"), "{e}");
    }

    // ADR 0254: the style panel's trial passes the options of Golem root ADR 0674 and 0675
    #[test]
    fn the_style_panel_trial_options_pass_and_others_are_refused() {
        let (_, cwd, r) = tool_setup("adr0254-trial");
        let p = cwd.to_str().unwrap();
        let passed: [&[&str]; 4] = [
            &["kinsoku", "--schema", "2", "--snapshot-stdin", p],
            &["kinsoku", "--schema", "1", p],
            &[
                "build",
                "--target",
                "pdf",
                "--profile",
                "dev",
                "--format",
                "json",
                "--snapshot-stdin",
                "--no-output",
            ],
            &["kinsoku", p],
        ];
        for a in passed {
            assert!(input_ok(a, &cwd, &r).is_ok(), "{a:?}");
        }
        let refused: [&[&str]; 3] = [
            &["kinsoku", "--schema", "3", p],
            &["kinsoku", "--snapshot-stdin", "--snapshot-stdin", p],
            &["check", "--snapshot-stdin"],
        ];
        for a in refused {
            assert!(input_ok(a, &cwd, &r).is_err(), "{a:?}");
        }
    }

    #[test]
    fn adr0377_i6_only_an_export_a_galley_and_the_target_list_build_through_tool() {
        let list = ["build", "--list-targets", "--format", "json"];
        let builds: [(&[&str], bool); 9] = [
            (&["build"], false),
            (&["build", "--target", "html"], false),
            (&["build", "--target", "text"], false),
            (&["build", "--target", "pdf", "--source-map"], false),
            (&["build", "--target", "pdf:bunko"], false),
            (&["build", "--list-targets"], false),
            (&["build", "--galley", "--format", "json"], true),
            (&["build", "--galley", "--show-redlines"], true),
            (&list, true),
        ];
        for (build, without_export) in builds {
            let build = args(build);
            assert_eq!(allowed_tool("golem", &build, true), Ok(()), "{build:?}");
            assert_eq!(
                allowed_tool("golem", &build, false).is_ok(),
                without_export,
                "{build:?}"
            );
            assert!(allowed_stoppable("golem", &build).is_err(), "{build:?}");
        }
        for (program, rest) in [
            ("golem", ["check"]),
            ("golem", ["fmt"]),
            ("shem", ["render"]),
            ("shem", ["build"]),
        ] {
            assert_eq!(allowed_tool(program, &args(&rest), false), Ok(()));
            assert_eq!(allowed_stoppable(program, &args(&rest)), Ok(()));
        }
    }

    #[test]
    fn adr0333_i2_tool_input_builds_only_a_trial_that_writes_no_output() {
        let (_, cwd, r) = tool_setup("adr0333-i2");
        let trial = [
            "build",
            "--target",
            "pdf",
            "--profile",
            "dev",
            "--format",
            "json",
        ];
        let with = |more: &[&'static str]| [&trial[..], more].concat();
        assert!(input_ok(&with(&["--snapshot-stdin", "--no-output"]), &cwd, &r).is_ok());
        for a in [
            vec!["build"],
            vec!["build", "--target", "pdf"],
            with(&["--snapshot-stdin"]),
            with(&["--no-output"]),
            vec!["build", "--list-targets", "--format", "json"],
        ] {
            let e = input_ok(&a, &cwd, &r).unwrap_err();
            assert!(e.contains(crate::messages::INTERNAL_REPORT), "{a:?}: {e}");
        }
        // the arguments are still checked one by one
        let staged = with(&["--snapshot-stdin", "--no-output", "--staging-dir", "/tmp/x"]);
        assert!(input_ok(&staged, &cwd, &r).is_err());
    }

    #[test]
    fn adr0203_i7_a_positional_argument_like_an_option_is_refused() {
        let (_, cwd, r) = tool_setup("adr0203-i7");
        let refused: [(&str, &[&str]); 5] = [
            ("golem", &["kinsoku", "-x"]),
            ("golem", &["fmt", "-a.gm"]),
            ("golem", &["new", "-book", "--no-fonts"]),
            ("shem", &["render", "--dpi", "72", "-a.pdf", "./out"]),
            ("shem", &["render", "./a.pdf", "-out"]),
        ];
        for (program, a) in refused {
            assert!(tool_ok(program, a, &cwd, &r).is_err(), "{a:?}");
        }
    }

    #[test]
    fn adr0203_i8_lsp_and_version_are_not_run_through_tool() {
        let (_, cwd, r) = tool_setup("adr0203-i8");
        assert!(tool_ok("golem", &["lsp"], &cwd, &r).is_err());
        assert!(tool_ok("golem", &["--version"], &cwd, &r).is_err());
        assert!(tool_ok("shem", &["--version"], &cwd, &r).is_err());
    }

    #[test]
    fn adr0203_i9_golem_new_takes_one_plain_name() {
        let (_, cwd, r) = tool_setup("adr0203-i9");
        for name in ["/abs/path", "../x", "..", ".", "a/b", ""] {
            let a = ["new", name, "--no-fonts"];
            assert!(tool_ok("golem", &a, &cwd, &r).is_err(), "{name}");
        }
    }

    #[test]
    fn adr0336_i4_windows_takes_no_other_separator_and_no_period_or_space_at_the_end() {
        for name in ["a\\b", "\\", "C:x", "a:b", "name.", "name ", "name. "] {
            assert!(!windows_folder_name(name), "{name:?}");
        }
        for name in ["name", "a.b", "a b", ".name", " name", "本"] {
            assert!(windows_folder_name(name), "{name:?}");
        }
        // only Windows refuses them
        let (_, cwd, r) = tool_setup("adr0336-i4");
        for name in ["a\\b", "C:x", "name.", "name "] {
            let a = ["new", name, "--no-fonts"];
            assert_eq!(
                tool_ok("golem", &a, &cwd, &r).is_err(),
                cfg!(windows),
                "{name:?}"
            );
        }
        assert!(tool_ok("golem", &["new", "name", "--no-fonts"], &cwd, &r).is_ok());
    }

    #[test]
    fn adr0190_i4_golem_explain_takes_one_diagnostic_code() {
        let (_, cwd, r) = tool_setup("adr0190-explain-ok");
        for code in ["G01001", "G99999", "myplug/foo", "my-plug_2/foo.bar-baz_1"] {
            assert!(
                tool_ok("golem", &["explain", code], &cwd, &r).is_ok(),
                "{code}"
            );
        }
    }

    #[test]
    fn adr0190_i4_golem_explain_refuses_anything_else() {
        let (_, cwd, r) = tool_setup("adr0190-explain-refused");
        let refused: [&[&str]; 14] = [
            &["explain"],
            &["explain", "--help"],
            &["explain", "G01001", "G01002"],
            &["explain", ""],
            &["explain", "G0100"],
            &["explain", "G010011"],
            &["explain", "g01001"],
            &["explain", "G0100a"],
            &["explain", "Myplug/foo"],
            &["explain", "-plug/foo"],
            &["explain", "plug/.foo"],
            &["explain", "plug/foo/bar"],
            &["explain", "plug/"],
            &["explain", "/foo"],
        ];
        for a in refused {
            assert!(tool_ok("golem", a, &cwd, &r).is_err(), "{a:?}");
        }
        assert!(tool_ok("shem", &["explain", "G01001"], &cwd, &r).is_err());
    }

    #[test]
    fn adr0293_i4_golem_explain_allows_emet_codes_and_refuses_invalid_forms() {
        let (_, cwd, r) = tool_setup("adr0293-explain");
        for code in ["emet/E00000", "emet/E01001", "emet/E09999"] {
            assert!(
                tool_ok("golem", &["explain", code], &cwd, &r).is_ok(),
                "{code}"
            );
        }
        for bad in [
            "Myplug/foo",
            "Emet/E01001",
            "emet/E0100",
            "emet/E010011",
            "emet/G01001",
            "emet/E0100a",
            "emet/E",
        ] {
            assert!(
                tool_ok("golem", &["explain", bad], &cwd, &r).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn adr0090_i1_golem_kinsoku_passes() {
        let (_, cwd, r) = tool_setup("adr0090-kinsoku");
        assert!(tool_ok("golem", &["kinsoku", cwd.to_str().unwrap()], &cwd, &r).is_ok());
    }

    #[test]
    fn adr0286_i1_guard_allows_cover_preview_and_rejects_extras() {
        let (d, cwd, r) = tool_setup("adr0286-cover-preview");
        let config = d.join("cfg/config.json");
        std::fs::write(&config, "{}").unwrap();
        let config = config.to_str().unwrap();
        let outside = d.join("out/finishing.json");
        let outside = outside.to_str().unwrap();
        let plugins = d.join("cfg/plugins");
        let plugins = plugins.to_str().unwrap();

        let allowed_cases: [&[&str]; 4] = [
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--box",
                "bleed",
                "--dpi",
                "150",
                "--guides",
                "--pp",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--box",
                "trim",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                config,
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--dpi",
                "36",
                "./in.pdf",
                "./out.png",
            ],
        ];
        for args in allowed_cases {
            assert_eq!(tool_ok("shem", args, &cwd, &r), Ok(()), "{args:?}");
        }

        let refused_cases: [&[&str]; 14] = [
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--dpi",
                "35",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--dpi",
                "1201",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--dpi",
                "0150",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "/etc/passwd",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                outside,
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "-finishing.json",
                "./in.pdf",
                "./out.png",
            ],
            &["cover-preview", "--finishing", "", "./in.pdf", "./out.png"],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--format",
                "png",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--box",
                "media",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "--guides",
                "--guides",
                "./in.pdf",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "./in.pdf",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "./in.pdf",
                "./out.png",
                "./extra.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "/etc/hosts",
                "./out.png",
            ],
            &[
                "cover-preview",
                "--finishing",
                "./finishing.json",
                "./in.pdf",
                plugins,
            ],
        ];
        for args in refused_cases {
            assert!(tool_ok("shem", args, &cwd, &r).is_err(), "{args:?}");
        }
    }

    #[test]
    fn adr0288_i1_guard_allows_cover_and_rejects_invalid() {
        let (d, cwd, r) = tool_setup("adr0288-cover");
        let outside_read = "/etc/passwd";
        let outside_write = d.join("out/cover");
        let outside_write = outside_write.to_str().unwrap();
        let plugins = d.join("cfg/plugins");
        let plugins = plugins.to_str().unwrap();

        let allowed_cases: [&[&str]; 4] = [
            &["cover", "./cover.json", "--plan"],
            &["cover", "--plan", "./cover.json"],
            &["cover", "./cover.json", "--output", "./build/cover"],
            &["cover", "--output", "./build/cover", "./cover.json"],
        ];
        for args in allowed_cases {
            assert_eq!(tool_ok("golem", args, &cwd, &r), Ok(()), "{args:?}");
        }

        let refused_cases: [&[&str]; 11] = [
            &["cover", "./cover.json"],
            &[
                "cover",
                "./cover.json",
                "--plan",
                "--output",
                "./build/cover",
            ],
            &[
                "cover",
                "--plan",
                "--output",
                "./build/cover",
                "./cover.json",
            ],
            &["cover", "./cover.json", "--plan", "--plan"],
            &[
                "cover",
                "./cover.json",
                "--output",
                "./build/cover",
                "--output",
                "./build/other",
            ],
            &["cover", "--plan"],
            &["cover", "./cover.json", "./extra.json", "--plan"],
            &["cover", outside_read, "--plan"],
            &["cover", "./cover.json", "--output", outside_write],
            &["cover", "./cover.json", "--output", plugins],
            &["cover", "./cover.json", "--unknown", "--plan"],
        ];
        for args in refused_cases {
            assert!(tool_ok("golem", args, &cwd, &r).is_err(), "{args:?}");
        }
    }

    #[test]
    fn saving_cannot_add_workspaces_or_change_paths_but_can_remove_and_empty() {
        let cur = json!({ "workspaces": ["/w/a", "/w/b"], "gitPath": "/usr/bin/git", "libraryDir": "/lib", "theme": "light" });
        let out = merge(
            &cur,
            json!({ "workspaces": ["/", "/w/b", "/w/b"], "gitPath": "/tmp/evil", "golemPath": "/tmp/evil", "libraryDir": "/lib", "theme": "dark" }),
        );
        assert_eq!(out["workspaces"], json!(["/w/b"]));
        assert_eq!(out.get("gitPath"), None);
        assert_eq!(out.get("golemPath"), None);
        assert_eq!(out["libraryDir"], json!("/lib"));
        assert_eq!(out["theme"], json!("dark"));
        let emptied = merge(
            &cur,
            json!({ "workspaces": ["/w/a", "/w/b"], "gitPath": "", "libraryDir": "" }),
        );
        assert_eq!(emptied.get("gitPath"), None);
        assert_eq!(emptied["libraryDir"], json!(""));
        assert_eq!(merge(&cur, json!("x")), cur);
    }

    // ADR 0081
    #[test]
    fn saving_keeps_the_chosen_model_rust_wrote() {
        // the model is chosen through Rust, which checks it against the list
        let cur = json!({ "assistantModel": "qwen3.5-2b", "theme": "light" });
        let out = merge(
            &cur,
            json!({ "assistantModel": "/tmp/evil.gguf", "theme": "dark" }),
        );
        assert_eq!(out["assistantModel"], json!("qwen3.5-2b"));
        assert_eq!(out["theme"], json!("dark"));
        let kept = merge(&cur, json!({ "theme": "dark" }));
        assert_eq!(kept["assistantModel"], json!("qwen3.5-2b"));
        let none = merge(&json!({}), json!({ "assistantModel": "qwen3.5-2b" }));
        assert_eq!(none.get("assistantModel"), None);
    }

    #[test]
    fn adr0081_i6_saving_the_settings_cannot_approve_a_connector() {
        let none = merge(
            &json!({ "theme": "light" }),
            json!({ "assistantApproved": ["claude", "codex"], "theme": "dark" }),
        );
        assert_eq!(none.get("assistantApproved"), None);
        assert!(!approved(&none, "claude"));
        let cur = json!({ "assistantApproved": ["claude"] });
        let out = merge(&cur, json!({ "assistantApproved": ["claude", "codex"] }));
        assert_eq!(out["assistantApproved"], json!(["claude"]));
        assert!(!approved(&out, "codex"));
        let kept = merge(&cur, json!({ "theme": "dark" }));
        assert_eq!(kept["assistantApproved"], json!(["claude"]));
    }

    #[test]
    fn adr0081_i6_rust_approves_a_connector_once() {
        let cur = json!({ "theme": "dark" });
        assert!(!approved(&cur, "claude"));
        let once = approve(&approve(&cur, "claude"), "claude");
        assert_eq!(once["assistantApproved"], json!(["claude"]));
        assert_eq!(once["theme"], json!("dark"));
        assert!(approved(&once, "claude"));
        assert!(!approved(&once, "codex"));
        let both = approve(&once, "codex");
        assert!(approved(&both, "claude") && approved(&both, "codex"));
        // anything but a list approves nothing
        assert!(!approved(
            &json!({ "assistantApproved": "claude" }),
            "claude"
        ));
        assert!(!approved(
            &json!({ "assistantApproved": { "claude": true } }),
            "claude"
        ));
    }

    #[test]
    fn adr0089_i1_i2_revoke_drops_every_id_from_the_string_elements() {
        // ADR 0089's boundary table: (assistantApproved, id) -> assistantApproved
        let rows = [
            (json!(["claude", "codex"]), "claude", json!(["codex"])),
            (json!(["claude"]), "claude", json!([])),
            (json!(["codex"]), "claude", json!(["codex"])),
            (
                json!(["claude", "claude", "codex"]),
                "claude",
                json!(["codex"]),
            ),
            (json!(["claude", 1, null]), "claude", json!([])),
            (json!("claude"), "claude", json!([])),
        ];
        for (before, id, after) in rows {
            let cur = json!({ "assistantApproved": before, "theme": "dark" });
            let out = revoke(&cur, id);
            assert_eq!(out["assistantApproved"], after, "{before} - {id}");
            assert_eq!(out["theme"], json!("dark"));
            assert!(!approved(&out, id), "{before} - {id}");
        }
    }

    #[test]
    fn adr0089_i1_i2_revoke_adds_an_empty_list_when_there_is_none() {
        let cur = json!({ "theme": "dark", "workspaces": ["/w"] });
        let out = revoke(&cur, "claude");
        assert_eq!(
            out,
            json!({ "theme": "dark", "workspaces": ["/w"], "assistantApproved": [] })
        );
        assert!(!approved(&out, "claude"));
    }

    #[test]
    fn adr0310_i8_gemini_can_be_revoked_and_merge_keeps_it_revoked() {
        let cur = json!({ "assistantApproved": ["claude", "gemini", "gemini"], "theme": "dark" });
        let out = revoked(&cur, "gemini").unwrap();
        assert_eq!(out["assistantApproved"], json!(["claude"]));
        assert_eq!(out["theme"], json!("dark"));
        assert!(!approved(&out, "gemini"));
        let merged = merge(
            &out,
            json!({ "assistantApproved": ["claude", "gemini"], "theme": "light" }),
        );
        assert_eq!(merged["assistantApproved"], json!(["claude"]));
        assert_eq!(merged["theme"], json!("light"));
        assert!(!approved(&merged, "gemini"));
        assert_eq!(binary_key("gemini"), Some("geminiPath"));
        let path_cur = json!({ "geminiPath": "/usr/local/bin/gemini" });
        let path_out = merge(&path_cur, json!({ "geminiPath": "/tmp/evil" }));
        assert_eq!(path_out["geminiPath"], json!("/usr/local/bin/gemini"));
        assert_eq!(
            merge(&path_cur, json!({ "geminiPath": "" }))["geminiPath"],
            json!("")
        );
    }

    #[test]
    fn adr0311_i9_grok_can_be_revoked_and_merge_keeps_it_revoked() {
        let cur = json!({ "assistantApproved": ["claude", "grok", "grok"], "theme": "dark" });
        let out = revoked(&cur, "grok").unwrap();
        assert_eq!(out["assistantApproved"], json!(["claude"]));
        assert_eq!(out["theme"], json!("dark"));
        assert!(!approved(&out, "grok"));
        let merged = merge(
            &out,
            json!({ "assistantApproved": ["claude", "grok"], "theme": "light" }),
        );
        assert_eq!(merged["assistantApproved"], json!(["claude"]));
        assert_eq!(merged["theme"], json!("light"));
        assert!(!approved(&merged, "grok"));
        // API-only connector: no binary path key exists.
        assert_eq!(binary_key("grok"), None);
    }

    #[test]
    fn adr0313_i2_i7_assistant_approved_does_not_migrate_to_cli_approved() {
        let cur = json!({ "assistantApproved": ["claude", "codex"], "theme": "dark" });
        assert!(approved(&cur, "claude"));
        assert!(approved(&cur, "codex"));
        assert!(!approved_cli(&cur, "claude"));
        assert!(!approved_cli(&cur, "codex"));
        let merged = merge(
            &cur,
            json!({
                "assistantApproved": ["claude", "codex"],
                "assistantCliApproved": ["claude", "codex"],
                "claudeMode": "cli",
                "codexMode": "cli",
            }),
        );
        assert!(merged.get(ASSISTANT_CLI_APPROVED).is_none());
        assert!(!approved_cli(&merged, "claude"));
        assert!(!approved_cli(&merged, "codex"));
        let cli = approve_cli(&cur, "claude");
        assert!(approved_cli(&cli, "claude"));
        assert!(!approved_cli(&cli, "codex"));
        assert_eq!(cli[ASSISTANT_CLI_APPROVED], json!(["claude"]));
        let cli_twice = approve_cli(&cli, "claude");
        assert_eq!(cli_twice[ASSISTANT_CLI_APPROVED], json!(["claude"]));
    }

    #[test]
    fn adr0313_i11_revoke_removes_from_both_keys_and_merge_refuses_overwrite() {
        let cur = json!({
            "assistantApproved": ["claude", "codex"],
            "assistantCliApproved": ["claude", "claude", "codex"],
            "theme": "dark",
        });
        let out = revoked(&cur, "claude").unwrap();
        assert_eq!(out[ASSISTANT_APPROVED], json!(["codex"]));
        assert_eq!(out[ASSISTANT_CLI_APPROVED], json!(["codex"]));
        assert_eq!(out["theme"], json!("dark"));
        assert!(!approved(&out, "claude"));
        assert!(!approved_cli(&out, "claude"));
        assert!(approved(&out, "codex"));
        assert!(approved_cli(&out, "codex"));

        let merged = merge(
            &out,
            json!({
                "assistantApproved": ["claude", "codex"],
                "assistantCliApproved": ["claude", "codex"],
                "theme": "light",
            }),
        );
        assert_eq!(merged[ASSISTANT_APPROVED], json!(["codex"]));
        assert_eq!(merged[ASSISTANT_CLI_APPROVED], json!(["codex"]));
        assert_eq!(merged["theme"], json!("light"));

        let out_codex = revoked(&out, "codex").unwrap();
        assert_eq!(out_codex[ASSISTANT_APPROVED], json!([]));
        assert_eq!(out_codex[ASSISTANT_CLI_APPROVED], json!([]));
    }

    #[test]
    fn adr0089_i3_only_claude_and_codex_can_be_revoked() {
        let cur = json!({ "assistantApproved": ["claude", "codex", "local", "other"] });
        assert!(revoked(&cur, "local").is_err());
        assert!(revoked(&cur, "other").is_err());
        assert!(revoked(&cur, "").is_err());
        assert_eq!(
            revoked(&cur, "claude").unwrap()["assistantApproved"],
            json!(["codex", "local", "other"])
        );
        assert_eq!(
            revoked(&cur, "codex").unwrap()["assistantApproved"],
            json!(["claude", "local", "other"])
        );
    }

    #[test]
    fn adr0089_i4_saving_keeps_the_revoked_approvals() {
        let cur = revoked(
            &json!({ "assistantApproved": ["claude", "codex"] }),
            "claude",
        )
        .unwrap();
        let out = merge(
            &cur,
            json!({ "assistantApproved": ["claude"], "theme": "light" }),
        );
        assert_eq!(out["assistantApproved"], json!(["codex"]));
        assert_eq!(out["theme"], json!("light"));
        assert!(!approved(&out, "claude"));
        let emptied = revoked(&json!({ "assistantApproved": ["claude"] }), "claude").unwrap();
        let out = merge(&emptied, json!({ "assistantApproved": ["claude"] }));
        assert_eq!(out["assistantApproved"], json!([]));
    }

    #[test]
    fn adr0223_i8_saving_cannot_add_or_change_the_panini_path() {
        let cur = json!({ "paniniPath": "/usr/local/bin/panini" });
        let out = merge(&cur, json!({ "paniniPath": "/tmp/evil", "theme": "dark" }));
        assert_eq!(out["paniniPath"], json!("/usr/local/bin/panini"));
        assert_eq!(out["theme"], json!("dark"));
        assert_eq!(
            merge(&json!({}), json!({ "paniniPath": "/tmp/evil" })).get("paniniPath"),
            None
        );
        assert_eq!(
            merge(&cur, json!({ "paniniPath": "" }))["paniniPath"],
            json!("")
        );
        assert_eq!(binary_key("panini"), Some("paniniPath"));
        let set = set_path(&cur, binary_key("panini").unwrap(), "/opt/panini");
        assert_eq!(set["paniniPath"], json!("/opt/panini"));
    }

    // ADR 0081
    #[test]
    fn saving_cannot_set_the_paths_of_claude_and_codex() {
        let cur = json!({ "claudePath": "/usr/local/bin/claude" });
        let out = merge(
            &cur,
            json!({ "claudePath": "/tmp/evil", "codexPath": "/tmp/evil" }),
        );
        assert_eq!(out["claudePath"], json!("/usr/local/bin/claude"));
        assert_eq!(out.get("codexPath"), None);
        assert_eq!(
            merge(&cur, json!({ "claudePath": "" }))["claudePath"],
            json!("")
        );
        assert_eq!(binary_key("claude"), Some("claudePath"));
        assert_eq!(binary_key("codex"), Some("codexPath"));
    }

    #[test]
    fn a_chosen_workspace_is_added_once_and_paths_are_set() {
        let cur = json!({ "workspaces": ["/w/a"], "theme": "dark" });
        let once = add_workspace(&add_workspace(&cur, "/w/b"), "/w/b");
        assert_eq!(once["workspaces"], json!(["/w/a", "/w/b"]));
        assert_eq!(once["theme"], json!("dark"));
        assert_eq!(binary_key("git"), None);
        assert_eq!(binary_key("shem"), Some("shemPath"));
        assert_eq!(binary_key("sh"), None);
    }

    #[test]
    fn adr0153_i2_i4_ktav_path_is_rust_owned_and_not_an_execution_tool() {
        let key = binary_key("ktav").expect("ktav should be a configurable binary");
        assert_eq!(key, "ktavPath");
        let config = json!({"golemPath": "/golem", "shemPath": "/shem"});
        assert!(merge(&config, json!({"ktavPath": "/unconfirmed"}))
            .get(key)
            .is_none());
        let selected = set_path(&config, key, "/custom/ktav");
        assert_eq!(
            merge(&selected, json!({"ktavPath": "/unconfirmed"}))[key],
            "/custom/ktav"
        );
        let reset = set_path(&selected, key, "");
        assert_eq!(reset[key], "");
        assert_eq!(reset["golemPath"], "/golem");
        assert_eq!(reset["shemPath"], "/shem");
        let (_, cwd, r) = tool_setup("adr0153-ktav");
        assert!(tool_ok("ktav", &["--version"], &cwd, &r).is_err());
        assert!(tool_ok("ktav", &["list"], &cwd, &r).is_err());
    }

    #[test]
    fn adr0160_i2_sofel_path_is_rust_owned() {
        let key = binary_key("sofel").expect("sofel is configurable");
        assert_eq!(key, "sofelPath");
        let unconfirmed = json!({"sofelPath": "/unconfirmed"});
        let config = json!({});
        assert!(merge(&config, unconfirmed.clone()).get(key).is_none());
        let selected = set_path(&config, key, "/custom/sofel");
        assert_eq!(merge(&selected, unconfirmed.clone())[key], "/custom/sofel");
        let reset = set_path(&selected, key, "");
        assert_eq!(merge(&reset, unconfirmed)[key], "");
    }

    #[test]
    fn making_a_library_makes_its_folders() {
        let d = testdir::fresh("makelib");
        let lib = make_library(&d).unwrap();
        assert_eq!(lib, d.join("Aleph Library"));
        for sub in ["fonts", "plugins", "functions"] {
            assert!(lib.join(sub).is_dir());
        }
    }

    #[test]
    fn installing_a_plugin_copies_a_js_and_asks_before_overwriting() {
        let d = testdir::fresh("install");
        let dir = d.join("plugins");
        std::fs::write(d.join("count.js"), "v1").unwrap();
        std::fs::write(d.join("notes.txt"), "x").unwrap();
        assert_eq!(
            install_plugin(&d.join("count.js"), &dir, false),
            Ok(Install::Copied("count.js".into()))
        );
        assert_eq!(std::fs::read_to_string(dir.join("count.js")).unwrap(), "v1");
        std::fs::write(d.join("count.js"), "v2").unwrap();
        assert_eq!(
            install_plugin(&d.join("count.js"), &dir, false),
            Ok(Install::Exists("count.js".into()))
        );
        assert_eq!(std::fs::read_to_string(dir.join("count.js")).unwrap(), "v1");
        assert_eq!(
            install_plugin(&d.join("count.js"), &dir, true),
            Ok(Install::Copied("count.js".into()))
        );
        assert_eq!(std::fs::read_to_string(dir.join("count.js")).unwrap(), "v2");
        assert!(install_plugin(&d.join("notes.txt"), &dir, false).is_err());
    }

    #[test]
    fn removing_a_plugin_takes_a_plain_name_and_stays_in_the_folder() {
        let d = testdir::fresh("rmplugin");
        let dir = d.join("plugins");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.js"), "x").unwrap();
        std::fs::write(d.join("outside.js"), "x").unwrap();
        for bad in ["../outside.js", "sub/a.js", "..", "", ".hidden.js", "a.txt"] {
            assert!(remove_plugin(&dir, bad).is_err(), "{bad}");
        }
        assert!(d.join("outside.js").exists());
        remove_plugin(&dir, "a.js").unwrap();
        assert!(!dir.join("a.js").exists());
    }

    #[test]
    fn plain_names_have_no_folders() {
        assert!(plain_name("pages"));
        for bad in ["", "..", "a/b", "../x", ".x", "a\\b"] {
            assert!(!plain_name(bad), "{bad}");
        }
    }

    #[test]
    fn adr0189_i1_a_path_outside_the_reach_says_to_add_a_workspace() {
        let (d, r) = setup("reach-message");
        let outside = d.join("out/x/a.gm");
        let error = r.check(&outside, Access::Read).unwrap_err();
        assert_eq!(
            error,
            format!(
                "error[A05001]: Aleph の扱う範囲の外です：{}。設定の「ワークスペース」で、このパスを含むフォルダを足してください",
                outside.display()
            )
        );
    }

    #[test]
    fn adr0189_i3_requests_aleph_never_makes_carry_the_url_to_report() {
        let cur = json!({});
        let (_, cwd, r) = tool_setup("adr0189-report");
        for error in [
            revoked(&cur, "other").unwrap_err(),
            tool_ok("golem", &["rm"], &cwd, &r).unwrap_err(),
            tool_ok("golem", &[], &cwd, &r).unwrap_err(),
        ] {
            assert!(error.ends_with(crate::messages::INTERNAL_REPORT), "{error}");
            assert!(error.contains("https://github.com/tett23/aleph/issues"));
        }
    }

    #[test]
    fn adr0189_i2_a_failed_plugin_copy_keeps_the_os_text_after_alephs() {
        let d = testdir::fresh("plugin-copy-message");
        let error = install_plugin(&d.join("missing.js"), &d.join("plugins"), false).unwrap_err();
        let (aleph, cause) = error.split_once('（').unwrap();
        assert!(aleph.ends_with("ください"), "{error}");
        assert!(cause.ends_with('）') && cause.len() > "）".len(), "{error}");
    }

    fn git_setup(tag: &str) -> (PathBuf, Reach) {
        let (d, r) = setup(tag);
        for p in ["ws/.git/hooks", "ws/sub/.git/hooks"] {
            std::fs::create_dir_all(d.join(p)).unwrap();
        }
        std::fs::write(d.join("ws/.git/config"), "").unwrap();
        (d, r)
    }

    fn refused_as_git(r: &Reach, p: &Path) -> bool {
        r.check(p, Access::Write).is_err_and(|e| {
            e.starts_with("error[A05002]: Git の管理ディレクトリ (.git) の中には書けません：")
        })
    }

    #[test]
    fn adr0204_i1_a_component_named_git_below_the_root_refuses_writes() {
        let (d, r) = git_setup("adr0204-i1");
        for p in [
            "ws/.git/config",
            "ws/.GIT/config",
            "ws/.Git/new",
            "ws/sub/.git/hooks/pre-commit",
            "ws/.git",
            "cfg/trash/1/.git/config",
        ] {
            assert!(refused_as_git(&r, &d.join(p)), "{p}");
        }
    }

    #[test]
    fn adr0204_i2_a_link_resolving_into_git_refuses_writes() {
        let (d, r) = git_setup("adr0204-i2");
        crate::platform::testkit::symlink(d.join("ws/.git"), d.join("ws/link"));
        assert!(refused_as_git(&r, &d.join("ws/link/config")));
        assert!(refused_as_git(&r, &d.join("ws/link/new")));
    }

    #[test]
    fn adr0204_i3_other_paths_keep_their_result() {
        let (d, r) = git_setup("adr0204-i3");
        std::fs::create_dir_all(d.join("ws/a.git")).unwrap();
        assert!(r.check(&d.join("ws/.gitignore"), Access::Write).is_ok());
        assert!(r.check(&d.join("ws/.gitattributes"), Access::Write).is_ok());
        assert!(r.check(&d.join("ws/a.git/x"), Access::Write).is_ok());
        assert!(r.check(&d.join("ws/.gitx/x"), Access::Write).is_ok());
        let outside = r.check(&d.join("out/x/y"), Access::Write).unwrap_err();
        assert!(
            outside.starts_with("error[A05001]: Aleph の扱う範囲の外です："),
            "{outside}"
        );
        let outside_git = r
            .check(&d.join("out/.git/config"), Access::Write)
            .unwrap_err();
        assert!(
            outside_git.starts_with("error[A05001]: Aleph の扱う範囲の外です："),
            "{outside_git}"
        );
        assert!(r
            .check(&d.join("cfg/plugins/.git/x"), Access::Write)
            .is_err());
    }

    #[test]
    fn adr0204_i3_a_root_below_a_git_directory_is_still_written() {
        let d = testdir::fresh("adr0204-root");
        std::fs::create_dir_all(d.join("x/.git/ws")).unwrap();
        let config = json!({ "workspaces": [d.join("x/.git/ws").to_str().unwrap()] });
        let r = Reach::new(&config, &d.join("cfg"), &d.join("cache"), &[]);
        assert!(r.check(&d.join("x/.git/ws/a.gm"), Access::Write).is_ok());
        assert!(refused_as_git(&r, &d.join("x/.git/ws/.git/config")));
    }

    #[test]
    fn adr0204_i4_reading_inside_git_is_unchanged() {
        let (d, r) = git_setup("adr0204-i4");
        crate::platform::testkit::symlink(d.join("ws/.git"), d.join("ws/link"));
        assert!(r.check(&d.join("ws/.git/config"), Access::Read).is_ok());
        assert!(r.check(&d.join("ws/.GIT/config"), Access::Read).is_ok());
        assert!(r.check(&d.join("ws/link/config"), Access::Read).is_ok());
        assert!(r.check(&d.join("out/.git/config"), Access::Read).is_err());
    }

    #[test]
    fn adr0244_i1_aleph_regex_matches_allowed_within_reach() {
        let d = testdir::fresh("adr0244-aleph");
        let ws = d.join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        let config = json!({ "workspaces": [ws.to_str().unwrap()] });
        let r = Reach::new(&config, &d.join("cfg"), &d.join("cache"), &[]);
        assert!(allowed(
            "golem",
            &[
                "aleph".into(),
                "regex-matches".into(),
                ws.to_str().unwrap().into(),
                "--snapshot-stdin".into(),
            ],
            &ws,
            &r
        )
        .is_ok());
        assert!(allowed("golem", &["aleph".into(), "unknown".into()], &ws, &r).is_err());
    }

    #[test]
    fn adr0317_i5_ktav_catalog_dir_is_rust_owned_and_not_in_reach() {
        let d = testdir::fresh("adr0317-guard");
        let catalog = d.join("ktav-catalog");
        std::fs::create_dir_all(&catalog).unwrap();
        let catalog_zip = catalog.join("current.zip");
        std::fs::write(&catalog_zip, b"zip").unwrap();

        let cur = json!({});
        assert!(merge(&cur, json!({ "ktavCatalogDir": "/unconfirmed" }))
            .get("ktavCatalogDir")
            .is_none());

        let selected = set_path(&cur, "ktavCatalogDir", catalog.to_str().unwrap());
        assert_eq!(
            merge(&selected, json!({ "ktavCatalogDir": "/unconfirmed" }))["ktavCatalogDir"],
            json!(catalog.to_str().unwrap())
        );
        assert_eq!(
            merge(&selected, json!({ "ktavCatalogDir": "" }))["ktavCatalogDir"],
            json!("")
        );

        let r = Reach::new(&selected, &d.join("cfg"), &d.join("cache"), &[]);
        assert!(r.check(&catalog_zip, Access::Read).is_err());
        assert!(r.check(&catalog_zip, Access::Write).is_err());
    }
}
