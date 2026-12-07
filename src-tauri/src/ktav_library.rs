//! Fixed ktav operations for the shared library (Aleph ADR 0154).
use crate::project_init::relative;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};

type Result<T> = std::result::Result<T, String>;
static STATE_ACCESS: Mutex<()> = Mutex::new(());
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

fn failure(path: &Path, error: impl std::fmt::Display) -> String {
    format!("{}: {error}", path.display())
}

fn child_dir(root: &Path, name: &str, mode: u32) -> Result<PathBuf> {
    let parent = relative::directory(root).map_err(|err| failure(root, err))?;
    let path = root.join(name);
    let name = OsStr::new(name);
    match relative::new_dir(&parent, name, mode) {
        Ok(()) => (),
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => (),
        Err(err) => return Err(failure(&path, err)),
    }
    relative::open_dir(&parent, name).map_err(|err| failure(&path, err))?;
    Ok(path)
}

pub(crate) fn fonts_root(shared: &Path) -> Result<PathBuf> {
    child_dir(shared, "fonts", 0o777)
}

pub(crate) fn state_root(shared: &Path) -> Result<PathBuf> {
    let root = child_dir(shared, ".ktav", 0o700)?;
    let mut pending = vec![root.clone()];
    while let Some(path) = pending.pop() {
        for entry in fs::read_dir(&path).map_err(|err| failure(&path, err))? {
            let entry = entry.map_err(|err| failure(&path, err))?;
            let kind = entry
                .file_type()
                .map_err(|err| failure(&entry.path(), err))?;
            if kind.is_dir() {
                pending.push(entry.path());
            } else if !kind.is_file() {
                return Err(failure(
                    &entry.path(),
                    "ktav の管理先に通常でない項目があります",
                ));
            }
        }
    }
    Ok(root)
}

fn path_text(path: &Path) -> Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| failure(path, "パスを文字列として読めません"))
}

pub(crate) fn run(shared: &Path, ktav: &Path, args: &[String]) -> Result<Value> {
    let _access = STATE_ACCESS.lock().map_err(|err| err.to_string())?;
    let state = state_root(shared)?;
    let mut command = vec!["--state-dir".into(), path_text(&state)?, "--json".into()];
    command.extend_from_slice(args);
    run_json(ktav, shared, &command)
}

pub(crate) fn run_project(ktav: &Path, project: &Path, args: &[String]) -> Result<Value> {
    let mut command = vec!["--json".into()];
    command.extend_from_slice(args);
    run_json(ktav, project, &command)
}

fn run_json(ktav: &Path, cwd: &Path, args: &[String]) -> Result<Value> {
    let out = crate::process::run(ktav, cwd, args)?;
    if out.code != 0 {
        let raw = out.stderr.trim();
        let details = serde_json::from_str::<Value>(raw).ok();
        let message = details
            .as_ref()
            .and_then(|value| value.get("message"))
            .and_then(Value::as_str)
            .unwrap_or(raw);
        let path = details
            .as_ref()
            .and_then(|value| value.get("path"))
            .and_then(Value::as_str);
        return Err(match path {
            Some(path) => format!("ktav: {message}（{path}）"),
            None if !message.is_empty() => format!("ktav: {message}"),
            None => format!("ktav の処理に失敗しました（終了コード {}）", out.code),
        });
    }
    serde_json::from_str(&out.stdout)
        .map_err(|err| format!("ktav の結果を読み込めませんでした：{err}"))
}

pub(crate) fn search(shared: &Path, ktav: &Path, query: String, source: Source) -> Result<Value> {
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
        args.extend(["--".into(), query]);
    }
    let fonts = run(shared, ktav, &args)?;
    if !fonts.is_array() {
        return Err("ktav の検索結果が一覧ではありません".into());
    }
    let catalog_available = fs::symlink_metadata(shared.join(".ktav/catalog/current.zip"))
        .is_ok_and(|metadata| metadata.is_file());
    Ok(json!({ "fonts": fonts, "catalog_available": catalog_available }))
}

pub(crate) fn catalog_update(shared: &Path, ktav: &Path) -> Result<Value> {
    run(
        shared,
        ktav,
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
        .ok_or_else(|| "カタログのフォントを選んでください".to_owned())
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
            Err(err) => return Err(failure(&path, err)),
        }
    }
    Err(failure(root, "一時フォルダを作れませんでした"))
}

fn install_result(result: &mut Value, stage: &Path, package: &Path) -> Result<()> {
    fn publish_path(value: &mut Value, stage: &Path, package: &Path) -> Result<()> {
        let path = Path::new(value.as_str().ok_or("ktav の出力パスが不正です")?);
        let relative = path.strip_prefix(stage).map_err(|err| failure(path, err))?;
        let mut parts = relative.components();
        let Some(Component::Normal(leaf)) = parts.next() else {
            return Err(failure(path, "ktav の出力パスが不正です"));
        };
        if parts.next().is_some()
            || !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file())
        {
            return Err(failure(path, "ktav の出力ファイルが不正です"));
        }
        *value = Value::String(path_text(&package.join(leaf))?);
        Ok(())
    }

    publish_path(&mut result["font"], stage, package)?;
    let documents = result["documents"]
        .as_array()
        .ok_or("ktav のライセンス文書の情報が不正です")?;
    if documents.is_empty() {
        return Err("ktav の結果にライセンス文書がありません".to_owned());
    }
    for key in ["documents", "saved", "reused"] {
        for path in result[key]
            .as_array_mut()
            .ok_or("ktav の出力一覧が不正です")?
        {
            publish_path(path, stage, package)?;
        }
    }
    Ok(())
}

fn copy_edition(shared: &Path, ktav: &Path, id: &str, destination: &Path) -> Result<Value> {
    let result = run(
        shared,
        ktav,
        &[
            "copy".into(),
            "--to".into(),
            path_text(destination)?,
            "--".into(),
            id.into(),
        ],
    )?;
    if result.get("font_id").and_then(Value::as_str) != Some(id) {
        return Err("ktav の結果に選んだ版が含まれていません".to_owned());
    }
    Ok(result)
}

pub(crate) fn copy(shared: &Path, ktav: &Path, id: &str) -> Result<Value> {
    let digest = catalog_digest(id)?;
    let fonts = fonts_root(shared)?;
    let package = fonts.join(format!("ktav-{digest}"));
    if fs::symlink_metadata(&package).is_ok() {
        return Err(failure(&package, "この版はすでに共有ライブラリにあります"));
    }
    let temporary = start_stage(&fonts)?;
    let mut result = copy_edition(shared, ktav, id, &temporary.0)?;
    install_result(&mut result, &temporary.0, &package)?;
    crate::fsops::rename_without_replacing(&temporary.0, &package)
        .map_err(|err| failure(&package, err))?;
    Ok(result)
}

#[derive(Serialize)]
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
        return Err("ktav の結果に選んだ版が含まれていません".to_owned());
    }
    entry["face"]
        .as_u64()
        .and_then(|face| u32::try_from(face).ok())
        .ok_or_else(|| "ktav のフォントのフェイス番号が不正です".to_owned())
}

fn imported_specimen(shared: &Path, ktav: &Path, id: &str) -> Result<Specimen> {
    let (package, expected_face) = id
        .split_once(':')
        .filter(|(package, _)| package.strip_prefix("import-").is_some_and(valid_digest))
        .and_then(|(package, face)| face.parse::<u32>().ok().map(|face| (package, face)))
        .ok_or("取り込み済みフォントの ID が不正です")?;
    let entry = run(shared, ktav, &["show".into(), "--".into(), id.into()])?;
    let face = specimen_face(&entry, id)?;
    if entry["origin"].as_str() != Some("import") || face != expected_face {
        return Err("ktav の結果が選んだ取り込み済みフォントと一致しません".into());
    }
    let shared = shared.canonicalize().map_err(|err| failure(shared, err))?;
    let font_dir = Path::new(".ktav/local/fonts").join(package).join("font");
    let path = Path::new(
        entry["path"]
            .as_str()
            .ok_or("ktav の結果にフォントのパスがありません")?,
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
        .ok_or_else(|| failure(path, "選んだ取り込み済みフォントの保存先ではありません"))?;
    let anchor = relative::directory(&shared).map_err(|err| failure(&shared, err))?;
    let dir = relative::parent(&anchor, &font_dir.join(file)).map_err(|err| failure(path, err))?;
    let kind = relative::entry_kind(&dir, file).map_err(|err| failure(path, err))?;
    if kind != libc::S_IFREG {
        return Err(failure(path, "通常のフォントファイルではありません"));
    }
    Ok(Specimen {
        path: path_text(&shared.join(font_dir).join(file))?,
        face,
    })
}

pub(crate) fn specimen(shared: &Path, ktav: &Path, id: &str) -> Result<Specimen> {
    if id.starts_with("import-") {
        return imported_specimen(shared, ktav, id);
    }
    catalog_digest(id)?;
    let edition = run(shared, ktav, &["show".into(), "--".into(), id.into()])?;
    let face = specimen_face(&edition, id)?;
    let root = specimen_root(shared, id)?;
    let mut result = copy_edition(shared, ktav, id, &root)?;
    install_result(&mut result, &root, &root)?;
    let path = result["font"]
        .as_str()
        .ok_or("ktav のフォントの出力パスが不正です")?
        .to_owned();
    Ok(Specimen { path, face })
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
        return Err(failure(
            path,
            "通常のフォントファイルをドロップしてください",
        ));
    }
    let resolved = path.canonicalize().map_err(|err| failure(path, err))?;
    if !dropped
        .iter()
        .any(|allowed| allowed.canonicalize().is_ok_and(|path| path == resolved))
    {
        return Err(failure(
            path,
            "Finder からドロップしたファイルだけを取り込めます",
        ));
    }
    Ok(resolved)
}

pub(crate) fn import(shared: &Path, ktav: &Path, path: &Path) -> Result<Value> {
    run(
        shared,
        ktav,
        &["import".into(), "--".into(), path_text(path)?],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    #[test]
    fn adr0181_i1_i3_search_scope_controls_ktav_arguments() {
        use std::os::unix::fs::PermissionsExt;

        let shared = testdir::fresh("ktav-search-scopes");
        let ktav = shared.join("ktav");
        fs::write(
            &ktav,
            r#"#!/bin/sh
[ "$1" = --state-dir ] && [ "$3" = --json ] && [ "$4" = search ] || exit 1
shift 4
printf '%s\n' "$@" > args.txt
printf '[{"origin":"catalog"},{"origin":"local"},{"origin":"import"},{"origin":"system"}]\n'
"#,
        )
        .unwrap();
        fs::set_permissions(&ktav, fs::Permissions::from_mode(0o755)).unwrap();

        for (scope, flag) in [
            ("all", None),
            ("catalog", Some("catalog")),
            ("local", Some("local")),
            ("import", Some("import")),
            ("system", Some("system")),
        ] {
            let source = serde_json::from_value(json!(scope)).unwrap();
            let result = search(&shared, &ktav, "-font".into(), source).unwrap();
            let args = fs::read_to_string(shared.join("args.txt")).unwrap();
            let expected = flag.map_or_else(
                || "--\n-font\n".to_owned(),
                |flag| format!("--source\n{flag}\n--\n-font\n"),
            );
            assert_eq!(args, expected);
            assert_eq!(result["catalog_available"], false);
            assert_eq!(result["fonts"].as_array().unwrap().len(), 4);
        }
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
        std::os::unix::fs::symlink(&escaped, &base).unwrap();
        assert!(specimen_root(&shared, &id).is_err());
        assert!(fs::read_dir(escaped).unwrap().next().is_none());
    }

    #[test]
    fn adr0180_i2_i3_imported_specimens_use_the_selected_managed_font() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let sandbox = testdir::fresh("ktav-imported-specimen");
        let shared = sandbox.join("shared");
        let package = format!("import-{}", "a".repeat(64));
        let id = format!("{package}:2");
        let font_dir = shared.join(".ktav/local/fonts").join(&package).join("font");
        fs::create_dir_all(&font_dir).unwrap();
        let font_dir = font_dir.canonicalize().unwrap();
        let font = font_dir.join("Faces.ttc");
        fs::write(&font, b"registered font").unwrap();
        let ktav = sandbox.join("ktav");
        fs::write(
            &ktav,
            r#"#!/bin/sh
[ "$#" -eq 6 ] && [ "$4" = show ] && [ "$5" = -- ] || exit 1
cat "${0%/*}/response.json"
"#,
        )
        .unwrap();
        fs::set_permissions(&ktav, fs::Permissions::from_mode(0o755)).unwrap();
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
        let found = specimen(&shared, &ktav, &id).unwrap();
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
                specimen(&shared, &ktav, &id).is_err(),
                "{wrong_id}, {origin}, {face}, {path:?}"
            );
        }
        let outside = sandbox.join("outside.ttc");
        fs::write(&outside, b"outside font").unwrap();
        response(&id, "import", 2, &outside);
        assert!(specimen(&shared, &ktav, &id).is_err());

        let linked = font_dir.join("linked.ttc");
        symlink(&outside, &linked).unwrap();
        response(&id, "import", 2, &linked);
        assert!(specimen(&shared, &ktav, &id).is_err());
    }

    #[test]
    fn adr0154_i1_i3_paths_are_derived_and_import_requires_an_exact_drop() {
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
    fn adr0154_i1_i2_management_and_output_do_not_follow_links() {
        use std::os::unix::fs::symlink;
        let sandbox = testdir::fresh("ktav-library-links");
        let shared = sandbox.join("shared");
        let other = sandbox.join("other");
        std::fs::create_dir(&shared).unwrap();
        std::fs::create_dir(&other).unwrap();
        symlink(&other, shared.join(".ktav")).unwrap();
        symlink(&other, shared.join("fonts")).unwrap();
        assert!(state_root(&shared).is_err());
        assert!(fonts_root(&shared).is_err());
        std::fs::remove_file(shared.join(".ktav")).unwrap();
        let state = state_root(&shared).unwrap();
        symlink(&other, state.join("catalog")).unwrap();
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
}
