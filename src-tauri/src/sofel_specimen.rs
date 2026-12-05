use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};

const MAX_TEXT_BYTES: usize = 4096;
const MAX_LINES: usize = 32;
const MAX_PPEM: u32 = 128;
const MAX_LINE_IMAGE_BYTES: usize = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES: usize = 12 * 1024 * 1024;

pub(super) fn render_family_name(
    sofel: &Path,
    font: &Path,
    family: &str,
    ppem: u32,
    face: u32,
) -> Result<Option<String>, String> {
    check_font(font)?;
    if family.trim().is_empty() || family.len() > 256 || family.contains(['\r', '\n', '\0']) {
        return Ok(None);
    }
    let output = Command::new(sofel)
        .args(["shape", "--output-format=json", "--no-glyph-names"])
        .arg(format!("--face-index={face}"))
        .arg(format!("--text={family}"))
        .arg(font)
        .stdin(Stdio::null())
        .output()
        .map_err(|error| error.to_string())?;
    let glyphs: Vec<serde_json::Value> =
        serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())?;
    if !output.status.success()
        || glyphs.is_empty()
        || !glyphs
            .iter()
            .all(|glyph| glyph["g"].as_u64().is_some_and(|id| id > 0))
    {
        return Ok(None);
    }
    Ok(render(sofel, font, family, ppem, face)?
        .into_iter()
        .next()
        .flatten())
}

pub(super) fn render(
    sofel: &Path,
    font: &Path,
    text: &str,
    ppem: u32,
    face: u32,
) -> Result<Vec<Option<String>>, String> {
    render_with(sofel, font, text, ppem, face, &Controls::default())
}

#[derive(Debug, Default, serde::Deserialize)]
pub(super) struct Controls {
    #[serde(default)]
    pub(crate) features: std::collections::BTreeMap<String, bool>,
    #[serde(default)]
    pub(crate) variations: std::collections::BTreeMap<String, f64>,
}

impl Controls {
    fn arguments(&self) -> Result<Vec<String>, String> {
        let tag = |value: &String| {
            value.len() == 4 && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
        };
        if self.features.len() > 256
            || self.variations.len() > 64
            || !self.features.keys().chain(self.variations.keys()).all(tag)
            || !self.variations.values().all(|value| value.is_finite())
        {
            return Err("OpenType 機能または可変軸の指定が不正です".into());
        }
        let features = self
            .features
            .iter()
            .map(|(tag, on)| format!("{tag}={}", u8::from(*on)))
            .collect::<Vec<_>>()
            .join(",");
        let variations = self
            .variations
            .iter()
            .map(|(tag, value)| format!("{tag}={value}"))
            .collect::<Vec<_>>()
            .join(",");
        Ok([("features", features), ("variations", variations)]
            .into_iter()
            .filter(|(_, value)| !value.is_empty())
            .map(|(name, value)| format!("--{name}={value}"))
            .collect())
    }
}

pub(super) fn render_with(
    sofel: &Path,
    font: &Path,
    text: &str,
    ppem: u32,
    face: u32,
    controls: &Controls,
) -> Result<Vec<Option<String>>, String> {
    check_font(font)?;
    let args = controls.arguments()?;
    render_lines(text, ppem, |line| {
        render_line(sofel, font, line, ppem, face, &args)
    })
}

pub(super) fn inspect(sofel: &Path, font: &Path, face: u32) -> Result<serde_json::Value, String> {
    check_font(font)?;
    let result = Command::new(sofel)
        .args(["info", "--json", "--face-index", &face.to_string()])
        .arg(font)
        .stdin(Stdio::null())
        .output()
        .map_err(|error| error.to_string())?;
    if !result.status.success() {
        return Err(
            "フォント情報を取得できませんでした。sofel info 対応版を設定してください。".into(),
        );
    }
    let value: serde_json::Value =
        serde_json::from_slice(&result.stdout).map_err(|error| error.to_string())?;
    value["faces"]
        .as_array()
        .and_then(|faces| faces.first())
        .filter(|entry| {
            entry["face_index"].as_u64() == Some(u64::from(face)) && entry.get("error").is_none()
        })
        .cloned()
        .ok_or_else(|| "フォント情報に選択中のフェイスがありません".into())
}

fn check_font(path: &Path) -> Result<(), String> {
    let supported = ["ttf", "otf", "ttc", "otc", "woff", "woff2"];
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            supported
                .iter()
                .any(|ext| extension.eq_ignore_ascii_case(ext))
        })
    {
        return Err("対応するフォントファイルを指定してください".to_owned());
    }
    if !path
        .metadata()
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("フォントのパスにファイルがありません".to_owned());
    }
    Ok(())
}

fn render_lines(
    text: &str,
    ppem: u32,
    mut run: impl FnMut(&str) -> Result<Vec<u8>, String>,
) -> Result<Vec<Option<String>>, String> {
    if text.len() > MAX_TEXT_BYTES || text.split('\n').count() > MAX_LINES {
        return Err(format!(
            "見本文字列はUTF-8で {MAX_TEXT_BYTES} バイト、{MAX_LINES} 行までです"
        ));
    }
    if text.contains('\0') {
        return Err("見本文字列にヌル文字が含まれています".to_owned());
    }
    if !(1..=MAX_PPEM).contains(&ppem) {
        return Err(format!("見本の文字サイズは 1〜{MAX_PPEM} ppem です"));
    }

    let mut total = 0;
    text.split('\n')
        .enumerate()
        .map(|(index, line)| {
            let line = line.strip_suffix('\r').unwrap_or(line);
            if line.is_empty() {
                return Ok(None);
            }
            let image = run(line)
                .map_err(|error| format!("見本の {} 行目を描画できません（{error}）", index + 1))?;
            total += image.len();
            if total > MAX_TOTAL_IMAGE_BYTES {
                return Err("見本全体の画像が大きすぎます".to_owned());
            }
            if !valid_pgm(&image) {
                return Err("Sofel が有効な P5 画像を返しませんでした".to_owned());
            }
            Ok(Some(base64(&image)))
        })
        .collect()
}

fn render_line(
    sofel: &Path,
    font: &Path,
    text: &str,
    ppem: u32,
    face: u32,
    controls: &[String],
) -> Result<Vec<u8>, String> {
    let mut child = Command::new(sofel)
        .args([
            "render",
            "--ppem",
            &ppem.to_string(),
            "--face",
            &face.to_string(),
            "--text",
            text,
        ])
        .args(controls)
        .arg(font)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;

    let mut stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    std::thread::scope(|scope| {
        let diagnostics = scope.spawn(move || {
            let mut bytes = Vec::new();
            let _ = stderr.take(4096).read_to_end(&mut bytes);
            bytes
        });
        let mut image = Vec::new();
        let read = (&mut stdout)
            .take(MAX_LINE_IMAGE_BYTES as u64 + 1)
            .read_to_end(&mut image);
        if read.is_err() || image.len() > MAX_LINE_IMAGE_BYTES {
            let _ = child.kill();
        }
        let status = child.wait().map_err(|error| error.to_string())?;
        let diagnostics = diagnostics.join().unwrap_or_default();
        read.map_err(|error| error.to_string())?;
        if image.len() > MAX_LINE_IMAGE_BYTES {
            return Err("見本の1行の画像が大きすぎます".to_owned());
        }
        if !status.success() {
            let message = String::from_utf8_lossy(&diagnostics);
            let message = message.trim();
            return if message.is_empty() {
                Err(format!("Sofel が終了しました（{status}）"))
            } else {
                Err(message.to_owned())
            };
        }
        Ok(image)
    })
}

fn valid_pgm(image: &[u8]) -> bool {
    // Sofel writes three LF-terminated header lines followed immediately by raw pixels.
    let mut fields = image.splitn(4, |&byte| byte == b'\n');
    let (Some(b"P5"), Some(dimensions), Some(b"255"), Some(pixels)) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return false;
    };
    let Ok(dimensions) = std::str::from_utf8(dimensions) else {
        return false;
    };
    let Some((width, height)) = dimensions.split_once(' ') else {
        return false;
    };
    match (width.parse::<usize>(), height.parse::<usize>()) {
        (Ok(width), Ok(height)) => {
            width > 0 && height > 0 && width.checked_mul(height) == Some(pixels.len())
        }
        _ => false,
    }
}

pub(super) fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0];
        let second = chunk.get(1).copied().unwrap_or(0);
        let third = chunk.get(2).copied().unwrap_or(0);
        encoded.push(ALPHABET[(first >> 2) as usize] as char);
        encoded.push(ALPHABET[((first & 3) << 4 | second >> 4) as usize] as char);
        encoded.push(if chunk.len() >= 2 {
            ALPHABET[((second & 15) << 2 | third >> 6) as usize] as char
        } else {
            '='
        });
        encoded.push(if chunk.len() == 3 {
            ALPHABET[(third & 63) as usize] as char
        } else {
            '='
        });
    }
    encoded
}

#[cfg(test)]
mod tests {
    use super::*;

    const PGM: &[u8] = b"P5\n2 1\n255\n \xff";

    #[test]
    fn adr0159_i1_preserves_lines_blank_lines_and_edge_whitespace() {
        let mut inputs = Vec::new();
        let images = render_lines("office \r\n\n -AV\n", 48, |line| {
            inputs.push(line.to_owned());
            Ok(PGM.to_vec())
        })
        .unwrap();
        assert_eq!(inputs, ["office ", " -AV"]);
        let pgm = Some("UDUKMiAxCjI1NQog/w==".to_owned());
        assert_eq!(images, [pgm.clone(), None, pgm, None]);
    }

    #[test]
    fn adr0159_i2_checks_limits_before_invoking_sofel() {
        for (input, size) in [
            ("x".repeat(4097), 48),
            ("\n".repeat(32), 48),
            ("one\0two".to_owned(), 48),
            ("office".to_owned(), 0),
            ("office".to_owned(), 129),
        ] {
            assert!(render_lines(&input, size, |_| panic!("called Sofel")).is_err());
        }
    }

    #[test]
    fn adr0159_i2_rejects_truncated_or_invalid_output() {
        for bytes in [
            &b"P5\n2 1\n255\n "[..],
            &b"P5\n2 1\n255\n \xff\xff"[..],
            &b"P6\n2 1\n255\n \xff"[..],
            &b"P5\n2 1\n256\n \xff"[..],
            &b"P5\n2147483648 2147483648\n255\n \xff"[..],
        ] {
            assert!(render_lines("office", 48, |_| Ok(bytes.to_vec())).is_err());
        }
    }

    #[test]
    fn adr0159_i2_accepts_font_paths_only() {
        let root = crate::fsops::testdir::fresh("sofel-specimen");
        for name in [
            "test.TTF",
            "test.otf",
            "test.ttc",
            "test.otc",
            "test.woff",
            "test.woff2",
        ] {
            let path = root.join(name);
            std::fs::write(&path, []).unwrap();
            assert!(check_font(&path).is_ok(), "{name}");
        }
        let file = root.join("image.txt");
        std::fs::write(&file, []).unwrap();
        let directory = root.join("dir.ttf");
        std::fs::create_dir(&directory).unwrap();
        for path in [file, directory, root.join("missing.ttf")] {
            assert!(check_font(&path).is_err());
        }
    }
}

#[cfg(test)]
#[test]
fn adr0169_i2_checked_controls_become_one_argument_each() {
    let mut controls = Controls::default();
    controls.features.insert("liga".into(), false);
    controls.variations.insert("wght".into(), 650.0);
    assert_eq!(
        controls.arguments().unwrap(),
        ["--features=liga=0", "--variations=wght=650"]
    );
    controls.features.insert("liga=1,xxxx".into(), true);
    assert!(controls.arguments().is_err());
}
