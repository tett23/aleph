//! The colouring grammars bundled with golem, copied into a book (docs/adr/0373).
use super::*;

/// The directory of the resources that scripts/bundle-tools.sh fills.
const BUNDLED: &str = "golem-grammars";
/// The project's directory of the grammars.
const FOLDER: &str = "grammars";
const LICENSE: &str = "LICENSE-golem";

/// A file of the plan, by its path in the project.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct File {
    path: String,
    /// Whether the project has the same file already.
    present: bool,
}

/// What a confirmed copy writes: the files, and the lines added to style.toml, if any.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Plan {
    pub revision: String,
    files: Vec<File>,
    lines: Option<String>,
}

/// The bundled grammars, when the golem in use is the bundled one (I3): another
/// golem may not read them.
pub fn bundle(golem: &Path, resources: Option<&Path>) -> Option<PathBuf> {
    let resources = resources?;
    let bundled = resources.join(format!("golem{}", std::env::consts::EXE_SUFFIX));
    (golem == bundled).then(|| resources.join(BUNDLED))
}

/// The languages with a bundled grammar: the lowercase names of the files.
pub fn names(bundle: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(bundle)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| path.extension().is_some_and(|x| x == "hpeg") && regular(path))
        .filter_map(|path| path.file_stem()?.to_str().map(str::to_owned))
        .filter(|name| *name == name.to_lowercase())
        .collect();
    names.sort();
    names
}

fn copied(name: &str) -> String {
    format!("{FOLDER}/{name}.hpeg")
}

/// The line of `[code.grammars]` for a language.
fn declaration(name: &str) -> String {
    let bare = !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'));
    let key = if bare {
        name.to_owned()
    } else {
        toml::Value::String(name.to_owned()).to_string()
    };
    format!("{key} = {}", toml::Value::String(copied(name)))
}

/// The table with the language added to `[code.grammars]`; None when `code` or `grammars` is no table.
fn with_language(mut table: toml::Table, name: &str) -> Option<toml::Table> {
    let empty = || toml::Value::Table(toml::Table::new());
    table
        .entry("code")
        .or_insert_with(empty)
        .as_table_mut()?
        .entry("grammars")
        .or_insert_with(empty)
        .as_table_mut()?
        .insert(name.to_owned(), toml::Value::String(copied(name)));
    Some(table)
}

/// Where a line goes into the table `[code.grammars]`: the end of its last line
/// that is neither blank nor a comment. Read by lines only, so the caller reads the result as TOML.
fn end_of_table(text: &str) -> Option<usize> {
    let lines = || {
        text.split_inclusive('\n').scan(0, |at, line| {
            *at += line.len();
            Some((line.trim(), *at))
        })
    };
    let header = lines().position(|(line, _)| {
        line.split('#')
            .next()
            .is_some_and(|head| head.split_whitespace().collect::<String>() == "[code.grammars]")
    })?;
    lines()
        .skip(header)
        .enumerate()
        .take_while(|(i, (line, _))| *i == 0 || !line.starts_with('['))
        .filter(|(_, (line, _))| !line.is_empty() && !line.starts_with('#'))
        .last()
        .map(|(_, (_, end))| end)
}

/// style.toml with the language added, and the lines added to it; None when it names the
/// language's file already. The new text is read again: unless it is the old one and one key, nothing is answered.
fn declare(text: &str, name: &str) -> Result<Option<(String, String)>> {
    let table = text.parse::<toml::Table>().map_err(|e| {
        with_cause("style.toml の書式が正しくないため、文法を足せません。style.toml を直してから、もう一度「文法を本に足す」を押してください", e)
    })?;
    let kept = table
        .get("code")
        .and_then(|code| code.get("grammars"))
        .and_then(toml::Value::as_table)
        .and_then(|grammars| grammars.iter().find(|(key, _)| key.to_lowercase() == name));
    if let Some((key, value)) = kept {
        return if value.as_str() == Some(copied(name).as_str()) {
            Ok(None)
        } else {
            Err(format!(
                "style.toml の [code.grammars] の {key} が、{} でない場所 {value} を指しているため、文法を足せません。そこに文法のファイルを置くか、{key} の行を消してから、もう一度「文法を本に足す」を押してください",
                copied(name)
            ))
        };
    }
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let line = declaration(name);
    let ended = |head: &str| {
        if head.is_empty() || head.ends_with('\n') {
            ""
        } else {
            newline
        }
    };
    let (after, lines) = match end_of_table(text) {
        Some(at) => {
            let (head, tail) = text.split_at(at);
            (
                format!("{head}{}{line}{newline}{tail}", ended(head)),
                line.clone(),
            )
        }
        None => {
            let blank = if text.is_empty() { "" } else { newline };
            (
                format!(
                    "{text}{}{blank}[code.grammars]{newline}{line}{newline}",
                    ended(text)
                ),
                format!("[code.grammars]\n{line}"),
            )
        }
    };
    if after.parse::<toml::Table>().ok() == with_language(table, name) {
        Ok(Some((after, lines)))
    } else {
        Err(format!(
            "style.toml の今の書き方には行を足せないため、何も書きませんでした。style.toml の [code.grammars] に次の行にあたる指定を手で書いてから、もう一度「文法を本に足す」を押してください\n{line}"
        ))
    }
}

/// A file copied as it is; one of the same name with other contents stays, with the reason.
fn copy(roots: &Roots, source: &Path, target: PathBuf) -> Result<Edit> {
    if !registered(roots, &target) {
        return Err(outside(&target));
    }
    let after = read_existing(source)?.ok_or_else(|| {
        internal(&format!(
            "同梱した文法のファイル {} がありません",
            source.display()
        ))
    })?;
    let edit = Edit {
        before: read_existing(&target)?,
        path: target,
        after,
        declaration: None,
    };
    if edit.state() == "changed" {
        return Err(format!(
            "{} に中身の違うファイルがあるため、上書きせずにやめました。そのファイルを移すか消してから、もう一度「文法を本に足す」を押してください",
            edit.path.display()
        ));
    }
    Ok(edit)
}

fn outside(path: &Path) -> String {
    format!(
        "{} は登録したワークスペースのプロジェクトの中にないため、文法を足せません。プロジェクトのあるフォルダをワークスペースに足してから、もう一度「文法を本に足す」を押してください",
        path.display()
    )
}

fn style_edit(roots: &Roots, project: &Path, name: &str) -> Result<Option<(Edit, String)>> {
    let path = project.join("style.toml");
    if !registered(roots, &path) {
        return Err(outside(&path));
    }
    let before = read_existing(&path)?.ok_or_else(|| {
        format!(
            "{} がありません。プロジェクトに style.toml を置いてから、もう一度「文法を本に足す」を押してください",
            path.display()
        )
    })?;
    let text = std::str::from_utf8(&before).map_err(|e| {
        with_cause(
            "style.toml が UTF-8 でないため、文法を足せません。UTF-8 で保存してから、もう一度「文法を本に足す」を押してください",
            e,
        )
    })?;
    Ok(declare(text, name)?.map(|(after, lines)| {
        let edit = Edit {
            path,
            after: after.into_bytes(),
            declaration: Some(lines.clone()),
            before: Some(before),
        };
        (edit, lines)
    }))
}

fn prepare(
    bundle: Option<&Path>,
    roots: &Roots,
    project: &Path,
    name: &str,
) -> Result<(Plan, Vec<Edit>)> {
    let bundle = bundle.ok_or_else(|| {
        "同梱の Golem を使っていないため、文法を足せません。設定の「Golem のバイナリ」をデフォルトに戻してから、もう一度「文法を本に足す」を押してください".to_owned()
    })?;
    // the name is one of the files found, never a path made from what the screen sent
    if !names(bundle).iter().any(|known| known == name) {
        return Err(format!("言語 {name} の文法は同梱していません。自分で書いた文法は、プロジェクトに置いて style.toml の [code.grammars] に書いてください"));
    }
    if !project_target(roots, project) {
        return Err(outside(project));
    }
    let folder = project.join(FOLDER);
    let copies = vec![
        copy(
            roots,
            &bundle.join(format!("{name}.hpeg")),
            folder.join(format!("{name}.hpeg")),
        )?,
        copy(roots, &bundle.join("LICENSE"), folder.join(LICENSE))?,
    ];
    let files = [copied(name), format!("{FOLDER}/{LICENSE}")]
        .into_iter()
        .zip(&copies)
        .map(|(path, edit)| File {
            path,
            present: edit.state() == "same",
        })
        .collect();
    let (style, lines) = style_edit(roots, project, name)?.unzip();
    // style.toml last: it never names a file that is not there yet
    let edits: Vec<Edit> = copies.into_iter().chain(style).collect();

    let mut hash = DefaultHasher::new();
    project.hash(&mut hash);
    for edit in &edits {
        edit.path.hash(&mut hash);
        edit.before.hash(&mut hash);
        edit.after.hash(&mut hash);
    }
    let plan = Plan {
        revision: format!("{:016x}", hash.finish()),
        files,
        lines,
    };
    Ok((plan, edits))
}

pub fn plan(bundle: Option<&Path>, roots: &Roots, project: &Path, name: &str) -> Result<Plan> {
    prepare(bundle, roots, project, name).map(|(plan, _)| plan)
}

/// Writes the plan that was confirmed, all of it or nothing (I1, I2).
pub fn apply(
    bundle: Option<&Path>,
    roots: &Roots,
    project: &Path,
    name: &str,
    revision: &str,
    authorize: impl Fn(&Path) -> Result<()>,
) -> Result<()> {
    let _guard = locked(&COPYING)?;
    let (plan, edits) = prepare(bundle, roots, project, name)?;
    if plan.revision != revision {
        return Err("確認の後にプロジェクトのファイルが変わったため、何も書きませんでした。もう一度「文法を本に足す」を押してください".to_owned());
    }
    for edit in &edits {
        authorize(&edit.path)?;
    }
    let folder = project.join(FOLDER);
    let made = !folder.exists();
    let written = commit(
        edits,
        |path| {
            format!(
                "{} が確認の後に変わったため、文法を足すのをやめました。もう一度「文法を本に足す」を押してください",
                path.display()
            )
        },
        |path, bytes| {
            authorize(path)?;
            replace(path, bytes)
        },
    );
    if written.is_err() && made {
        // only the empty directory that this call made
        let _ = fs::remove_dir(&folder);
    }
    written
}
