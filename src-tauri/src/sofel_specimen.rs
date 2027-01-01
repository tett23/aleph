use crate::messages::{internal, with_cause};
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};

const MAX_TEXT_BYTES: usize = 4096;
const MAX_LINES: usize = 32;
const MAX_PPEM: u32 = 128;
const MAX_LINE_IMAGE_BYTES: usize = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES: usize = 12 * 1024 * 1024;

/// The OpenType features and axis coordinates of a specimen (docs/adr/0198). The page
/// builds the lists; empty or absent lists are not passed to Sofel.
#[derive(Debug, Default, serde::Deserialize)]
pub(super) struct Shaping {
    pub(super) features: Option<String>,
    pub(super) variations: Option<String>,
}

pub(super) fn render(
    sofel: &Path,
    font: &Path,
    text: &str,
    ppem: u32,
    face: u32,
    shaping: &Shaping,
) -> Result<Vec<Option<String>>, String> {
    check_font(font)?;
    let shaping = shaping_args(shaping)?;
    render_lines(text, ppem, |line| {
        render_line(sofel, font, line, ppem, face, &shaping)
    })
}

/// A feature is a tag of one to four printable characters, `-` before it turns it off.
fn valid_feature(item: &str) -> bool {
    let tag = item.strip_prefix('-').unwrap_or(item);
    (1..=4).contains(&tag.len())
        && tag
            .bytes()
            .all(|byte| (0x21..=0x7e).contains(&byte) && byte != b',' && byte != b'=')
}

/// A coordinate is `tag=value`, with a tag that cannot be read as an option.
fn valid_variation(item: &str) -> bool {
    item.split_once('=').is_some_and(|(tag, value)| {
        !tag.starts_with('-')
            && (1..=4).contains(&tag.len())
            && tag.bytes().all(|byte| (0x21..=0x7e).contains(&byte))
            && value.parse::<f64>().is_ok_and(f64::is_finite)
    })
}

fn given(value: &Option<String>) -> Option<&str> {
    value.as_deref().filter(|value| !value.is_empty())
}

/// The Sofel arguments of the features and coordinates; `--features=` keeps a leading
/// `-` of the list from being read as an option.
fn shaping_args(shaping: &Shaping) -> Result<Vec<String>, String> {
    let features = match given(&shaping.features) {
        Some(value) if value.split(',').all(valid_feature) => vec![format!("--features={value}")],
        Some(_) => {
            return Err(internal(
                "error[A12049]: Sofel に渡す OpenType の機能の指定の形が違います",
            ))
        }
        None => Vec::new(),
    };
    let variations = match given(&shaping.variations) {
        Some(value) if value.split(',').all(valid_variation) => {
            vec!["--variations".to_owned(), value.to_owned()]
        }
        Some(_) => {
            return Err(internal(
                "error[A12050]: Sofel に渡す可変軸の指定の形が違います",
            ))
        }
        None => Vec::new(),
    };
    Ok([features, variations].concat())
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
        return Err(format!(
            "error[A12051]: {} は Sofel で見本を描けるフォントファイルではありません。拡張子が ttf、otf、ttc、otc、woff、woff2 のフォントを選んでください",
            path.display()
        ));
    }
    if !path
        .metadata()
        .map_err(|error| {
            with_cause(&format!("error[A12052]: フォント {} を読めませんでした。ファイルがあるかを確かめてから、フォントを選びなおしてください", path.display()), error)
        })?
        .is_file()
    {
        return Err(format!(
            "error[A12053]: フォント {} が通常のファイルではありません。フォントを選びなおしてください",
            path.display()
        ));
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
            "error[A12054]: 見本文字列が長すぎるため、見本を描けません。見本文字列を UTF-8 で {MAX_TEXT_BYTES} バイト、{MAX_LINES} 行までに縮めてください"
        ));
    }
    if text.contains('\0') {
        return Err("error[A12055]: 見本文字列がヌル文字を含むため、見本を描けません。見本文字列からヌル文字を消してください".to_owned());
    }
    if !(1..=MAX_PPEM).contains(&ppem) {
        return Err(internal(&format!(
            "error[A12056]: 見本の文字サイズ {ppem} ppem が 1〜{MAX_PPEM} ppem の外です"
        )));
    }

    let mut total = 0;
    text.split('\n')
        .enumerate()
        .map(|(index, line)| {
            let line = line.strip_suffix('\r').unwrap_or(line);
            if line.is_empty() {
                return Ok(None);
            }
            // The line's number goes before the text of why it was not drawn.
            // ADR 0376: no code
            let image = run(line).map_err(|error| format!("見本の {} 行目：{error}", index + 1))?;
            total += image.len();
            if total > MAX_TOTAL_IMAGE_BYTES {
                return Err(format!(
                    "error[A12057]: Sofel が描いた見本全体の画像が {MAX_TOTAL_IMAGE_BYTES} バイトを超えました。見本文字列の行を減らしてください"
                ));
            }
            if !valid_pgm(&image) {
                return Err("error[A12059]: Sofel が描いた見本を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、Sofel を新しい版にしてください".to_owned());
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
    shaping: &[String],
) -> Result<Vec<u8>, String> {
    let mut child = Command::new(sofel)
        .args([
            "render",
            "--ppem",
            &ppem.to_string(),
            "--face",
            &face.to_string(),
        ])
        .args(shaping)
        .args(["--text", text])
        .arg(font)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            with_cause(&format!("error[A12060]: Sofel {} を起動できませんでした。設定の「Golem・shem・ktav・Sofel」で、Sofel のバイナリを選びなおしてください", sofel.display()), error)
        })?;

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
        let unread = |error: std::io::Error| {
            with_cause(
                "error[A12061]: Sofel の出力を読めませんでした。フォントを選びなおしてください",
                error,
            )
        };
        let status = child.wait().map_err(unread)?;
        let diagnostics = diagnostics.join().unwrap_or_default();
        read.map_err(unread)?;
        if image.len() > MAX_LINE_IMAGE_BYTES {
            return Err(format!(
                "error[A12058]: Sofel が描いた見本の 1 行の画像が {MAX_LINE_IMAGE_BYTES} バイトを超えました。見本文字列の行を短くしてください"
            ));
        }
        if !status.success() {
            let message = String::from_utf8_lossy(&diagnostics);
            let message = message.trim();
            // Sofel's own text is the lower layer's: it follows Aleph's in parentheses (ADR 0189 I2).
            return if message.is_empty() {
                Err(format!(
                    "error[A12063]: Sofel が {status} で止まりましたが、理由を返しませんでした。設定の「Golem・shem・ktav・Sofel」で、Sofel を新しい版にしてください"
                ))
            } else {
                Err(with_cause(
                    "error[A12062]: Sofel が見本を描けませんでした。括弧の中の Sofel の理由を確かめてから、フォントか見本文字列を変えてください",
                    message,
                ))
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

fn base64(bytes: &[u8]) -> String {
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
    use crate::platform::testkit;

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
    fn adr0198_i2_i3_shaping_arguments_follow_the_request() {
        let none = Shaping::default();
        assert_eq!(shaping_args(&none), Ok(Vec::<String>::new()));
        let both = Shaping {
            features: Some("-liga,ss01".into()),
            variations: Some("wght=700,opsz=12.35".into()),
        };
        assert_eq!(
            shaping_args(&both).unwrap(),
            [
                "--features=-liga,ss01",
                "--variations",
                "wght=700,opsz=12.35"
            ]
        );
        let empty = Shaping {
            features: Some(String::new()),
            variations: Some(String::new()),
        };
        assert_eq!(shaping_args(&empty), Ok(Vec::<String>::new()));
        for shaping in [
            Shaping {
                features: Some("liga,toolong".into()),
                variations: None,
            },
            Shaping {
                features: Some("li\nga".into()),
                variations: None,
            },
            Shaping {
                features: None,
                variations: Some("--face=1".into()),
            },
            Shaping {
                features: None,
                variations: Some("wght=heavy".into()),
            },
            Shaping {
                features: None,
                variations: Some("wght=700,".into()),
            },
        ] {
            assert!(shaping_args(&shaping).is_err(), "{shaping:?}");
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

    /// A fake Sofel that writes `stderr` and exits with `code`.
    fn failing_sofel(root: &Path, stderr: &str, code: i32) -> std::path::PathBuf {
        testkit::fake_tool(
            root,
            "sofel",
            &format!("printf '%s' '{stderr}' >&2\nexit {code}\n"),
        )
    }

    #[test]
    fn adr0189_i2_sofels_own_text_follows_alephs_in_parentheses() {
        let root = crate::fsops::testdir::fresh("adr0189-sofel-text");
        let font = root.join("font.ttf");
        let sofel = failing_sofel(&root, "bad font", 1);
        let error = render_line(&sofel, &font, "office", 48, 0, &[]).unwrap_err();
        assert!(
            error.starts_with("error[A12062]: Sofel が見本を描けませんでした。"),
            "{error}"
        );
        assert!(error.ends_with("ください（bad font）"), "{error}");
        let silent = failing_sofel(&root, "", 3);
        let error = render_line(&silent, &font, "office", 48, 0, &[]).unwrap_err();
        assert!(error.contains("「Golem・shem・ktav・Sofel」"), "{error}");
    }

    #[test]
    fn adr0189_i1_a_line_that_cannot_be_drawn_is_named_before_the_text() {
        let error = render_lines("one\ntwo", 48, |line| match line {
            "two" => Err("Sofel が見本を描けませんでした。".into()),
            _ => Ok(PGM.to_vec()),
        })
        .unwrap_err();
        assert_eq!(error, "見本の 2 行目：Sofel が見本を描けませんでした。");
    }

    #[test]
    fn adr0189_i1_a_long_specimen_text_says_how_far_to_shorten_it() {
        let error = render_lines(&"x".repeat(4097), 48, |_| panic!("called Sofel")).unwrap_err();
        assert!(
            error.contains("4096 バイト、32 行までに縮めてください"),
            "{error}"
        );
    }

    #[test]
    fn adr0189_i3_shaping_the_page_could_not_have_built_asks_for_a_report() {
        let shaping = Shaping {
            features: Some("li\nga".into()),
            variations: None,
        };
        let error = shaping_args(&shaping).unwrap_err();
        assert!(error.contains(crate::messages::INTERNAL_REPORT), "{error}");
    }
}
