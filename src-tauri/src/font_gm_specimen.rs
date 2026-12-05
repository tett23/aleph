//! Isolated Golem font specimens (Aleph ADR 0170).
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::sofel_specimen::Controls;

static SEQUENCE: AtomicU64 = AtomicU64::new(0);
static RENDER: Mutex<()> = Mutex::new(());
const MANIFEST: &str = r#"chapters = ["sample.gm"]
[metadata]
id = "urn:aleph:font-specimen"
title = "Font specimen"
language = "ja"
date = 2000-01-01
[source]
paragraph-separator = "line"
[targets.pdf]
"#;
const STYLE: &str = r#"[page]
size = { width = "100mm", height = "48mm" }
writing-mode = "horizontal"
[page.grid]
font-size = "16Q"
line-pitch = "24H"
characters = 20
lines = 5
position = { top = "7mm", gutter = "7mm" }
[fonts.body]
"#;

// The root itself is read by dyld to discover firmlinks. There is no recursive
// access to the root or home directory. Both tools are confined separately.
const PROFILE: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "TOOL")))
(allow process-info* (target self))
(allow sysctl-read)
(allow mach-lookup (global-name "com.apple.system.logger"))
(allow file-read*
  (literal "/")
  (literal (param "TOOL"))
  (subpath (param "PROJECT"))
  (subpath "/System")
  (subpath "/usr/lib")
  (subpath "/usr/share")
  (subpath "/private/var/run/com.apple.security.cryptexd")
  (subpath "/private/var/db/dyld")
  (literal "/dev/null")
  (literal "/dev/urandom"))
(allow file-read-metadata
  (literal "/private") (literal "/private/tmp")
  (literal "/private/var") (literal "/private/var/run") (literal "/private/var/db")
  (literal "/var") (literal "/tmp"))
(allow file-map-executable
  (literal (param "TOOL")) (subpath "/System") (subpath "/usr/lib"))
(allow file-write* (subpath (param "PROJECT")) (literal "/dev/null"))
"#;

struct Project(PathBuf);

impl Drop for Project {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn temporary_project() -> std::io::Result<Project> {
    use std::os::unix::fs::DirBuilderExt;
    let temp = std::env::temp_dir().canonicalize()?;
    let mut builder = fs::DirBuilder::new();
    builder.mode(0o700);
    for _ in 0..32 {
        let path = temp.join(format!(
            "aleph-font-gm-{}-{}",
            std::process::id(),
            SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        match builder.create(&path) {
            Ok(()) => return Ok(Project(path)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "見本の一時領域を作れません",
    ))
}

fn style_for(extension: &str, controls: &Controls) -> Result<String, String> {
    let valid_tag =
        |tag: &String| tag.len() == 4 && tag.bytes().all(|byte| byte.is_ascii_alphanumeric());
    if controls.features.len() > 256
        || controls.variations.len() > 64
        || !controls
            .features
            .keys()
            .chain(controls.variations.keys())
            .all(valid_tag)
        || !controls
            .variations
            .values()
            .all(|value| value.is_finite() && (-32768.0..32768.0).contains(value))
    {
        return Err("OpenType 機能または可変軸の指定が不正です。".into());
    }
    let features = controls
        .features
        .iter()
        .map(|(tag, on)| {
            if *on {
                format!("\"{tag}\"")
            } else {
                format!("\"-{tag}\"")
            }
        })
        .collect::<Vec<_>>()
        .join(", ");
    let axes = controls
        .variations
        .iter()
        .map(|(tag, value)| format!("{tag} = {value}"))
        .collect::<Vec<_>>()
        .join(", ");
    Ok(format!("{STYLE}ja = \"font.{extension}\"\nlatin = \"font.{extension}\"\nfeatures = [{features}]\naxes = {{ {axes} }}\n"))
}

fn confined_command(tool: &Path, project: &Path) -> Result<Command, String> {
    if !cfg!(target_os = "macos") {
        return Err("この環境では Golem 見本用の隔離が利用できません。".into());
    }
    let tool = tool.canonicalize().map_err(|error| error.to_string())?;
    let mut command = Command::new("/usr/bin/sandbox-exec");
    command
        .arg("-D")
        .arg(format!("TOOL={}", tool.display()))
        .arg("-D")
        .arg(format!("PROJECT={}", project.display()))
        .args(["-p", PROFILE])
        .arg(tool)
        .current_dir(project)
        .env_clear()
        .env("HOME", project)
        .env("TMPDIR", project)
        .env("LANG", "en_US.UTF-8")
        .stdin(Stdio::null());
    Ok(command)
}

fn read_artifact(project: &Path, relative: &str, max: u64) -> std::io::Result<Vec<u8>> {
    let path = project.join(relative);
    if !fs::symlink_metadata(&path)?.is_file() || path.canonicalize()? != path {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "見本の出力パスが不正です",
        ));
    }
    let mut data = Vec::new();
    File::open(path)?.take(max + 1).read_to_end(&mut data)?;
    if data.len() as u64 > max {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "見本の出力が大きすぎます",
        ));
    }
    Ok(data)
}

fn run(tool: &Path, project: &Path, args: &[&str], name: &str) -> Result<(), String> {
    let display = |error: std::io::Error| error.to_string();
    let stdout = File::create(project.join("stdout.log")).map_err(display)?;
    let stderr = File::create(project.join("stderr.log")).map_err(display)?;
    let mut child = confined_command(tool, project)?
        .args(args)
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr))
        .spawn()
        .map_err(display)?;
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match child.try_wait() {
            Ok(Some(exit)) if exit.success() => return Ok(()),
            Ok(Some(_)) => {
                let details: Vec<_> = ["stdout.log", "stderr.log"]
                    .iter()
                    .filter_map(|file| read_artifact(project, file, 32 * 1024).ok())
                    .map(|bytes| String::from_utf8_lossy(&bytes).trim().to_owned())
                    .filter(|text| !text.is_empty())
                    .collect();
                if details.is_empty() {
                    return Err(format!("{name} を隔離環境で実行できませんでした。"));
                }
                return Err(details.join("\n"));
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(30)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(match result {
                    Err(error) => error.to_string(),
                    _ => format!("{name} の見本描画が時間切れになりました。"),
                });
            }
        }
    }
}

pub(super) fn render(
    golem: &Path,
    shem: &Path,
    font: &Path,
    face: u32,
    text: &str,
    controls: &Controls,
) -> Result<Vec<String>, String> {
    if text.is_empty() {
        return Ok(Vec::new());
    }
    if text.len() > 4096 || text.split('\n').count() > 32 || text.contains('\0') {
        return Err("Golem 見本文字列は UTF-8 で 4096 バイト、32 行までです。".into());
    }
    if face != 0 {
        return Err("現在の Golem 見本では、コレクションの先頭フェイスを選んでください。".into());
    }
    let display = |error: std::io::Error| error.to_string();
    let extension = font
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(extension.as_str(), "ttf" | "otf" | "ttc" | "otc") {
        return Err("このフォント形式では Golem 見本を描画できません。".into());
    }
    let style = style_for(&extension, controls)?;
    let _render = RENDER.lock().map_err(|error| error.to_string())?;
    let project = temporary_project().map_err(display)?;
    let root = &project.0;
    fs::write(root.join("manifest.toml"), MANIFEST).map_err(display)?;
    fs::write(root.join("style.toml"), style).map_err(display)?;
    fs::write(root.join("sample.gm"), text).map_err(display)?;
    fs::copy(font, root.join(format!("font.{extension}"))).map_err(display)?;
    run(
        golem,
        root,
        &["build", "--target", "pdf", "--format", "json"],
        "Golem",
    )?;
    let pdf = "build/pdf/urn-aleph-font-specimen.pdf";
    if !read_artifact(root, pdf, 8 * 1024 * 1024)
        .map_err(display)?
        .starts_with(b"%PDF-")
    {
        return Err("Golem の組版結果が有効な PDF ではありません。".into());
    }
    let page_index = read_artifact(root, "build/pdf/pages.json", 32 * 1024).map_err(display)?;
    let pages: Vec<serde_json::Value> =
        serde_json::from_slice(&page_index).map_err(|error| error.to_string())?;
    if pages.is_empty() || pages.len() > 10 {
        return Err("Golem 見本は 1〜10 ページまでです。".into());
    }
    run(
        shem,
        root,
        &["render", "--dpi", "144", pdf, "pages"],
        "shem",
    )?;
    let mut paths = fs::read_dir(root.join("pages"))
        .map_err(display)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(display)?;
    paths.sort_by_key(|entry| entry.file_name());
    if paths.is_empty() || paths.len() > 10 {
        return Err("Golem 見本は 1〜10 ページまでです。".into());
    }
    let mut bytes = 0;
    paths
        .into_iter()
        .map(|entry| {
            let path = entry.path();
            let relative = path
                .strip_prefix(root)
                .ok()
                .and_then(Path::to_str)
                .ok_or_else(|| "描画結果のパスが不正です。".to_owned())?;
            let data = read_artifact(root, relative, 2 * 1024 * 1024).map_err(display)?;
            bytes += data.len();
            if bytes > 8 * 1024 * 1024 || !data.starts_with(b"\x89PNG\r\n\x1a\n") {
                return Err("Golem 見本の画像が不正、または大きすぎます。".into());
            }
            Ok(format!(
                "data:image/png;base64,{}",
                crate::sofel_specimen::base64(&data)
            ))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0170_i1_passes_preview_features_and_variation_coordinates() {
        let controls = Controls {
            features: [("liga".to_owned(), false), ("smcp".to_owned(), true)].into(),
            variations: [("wght".to_owned(), 650.0)].into(),
        };
        let style = style_for("otf", &controls).unwrap();
        assert!(style.contains("features = [\"-liga\", \"smcp\"]"));
        assert!(style.contains("axes = { wght = 650 }"));
    }

    #[test]
    #[ignore = "requires Golem ADR 0582, Shem, and the Noto Serif JP / Source Serif fixtures"]
    fn adr0170_a1_a2_a3_renders_ruby_ivs_and_opentype() {
        let required_path = |variable| PathBuf::from(std::env::var_os(variable).unwrap());
        let golem = required_path("ALEPH_TEST_GOLEM");
        let shem = required_path("ALEPH_TEST_SHEM");
        let noto = required_path("ALEPH_TEST_NOTO_SERIF_JP");
        let source_serif = required_path("ALEPH_TEST_SOURCE_SERIF");
        let specimen = |font: &Path, text| {
            let pages = render(&golem, &shem, font, 0, text, &Controls::default()).unwrap();
            assert_eq!(pages.len(), 1);
            assert!(pages[0].starts_with("data:image/png;base64,iVBOR"));
            pages.into_iter().next().unwrap()
        };
        assert_ne!(
            specimen(&noto, "[ruby \"とうきょう\": 東京]"),
            specimen(&noto, "東京")
        );
        let direct = specimen(&noto, "㐂\u{E0101}");
        assert_eq!(direct, specimen(&noto, "[ivs \"U+E0101\": 㐂]"));
        assert_ne!(direct, specimen(&noto, "㐂"));
        assert_ne!(
            specimen(
                &source_serif,
                "office [ot-features \"liga\": office] office"
            ),
            specimen(
                &source_serif,
                "office [ot-features \"-liga\": office] office"
            ),
        );
        assert!(render(
            &golem,
            &shem,
            &noto,
            0,
            "[ivs \"invalid\": 㐂]",
            &Controls::default()
        )
        .is_err());
    }

    #[test]
    fn adr0170_i2_refuses_an_output_symlink() {
        let project = temporary_project().unwrap();
        let outside = temporary_project().unwrap();
        let file = outside.0.join("outside");
        fs::write(&file, "outside").unwrap();
        std::os::unix::fs::symlink(file, project.0.join("output")).unwrap();
        assert!(read_artifact(&project.0, "output", 500).is_err());
    }
}
