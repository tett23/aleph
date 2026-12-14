//! The width and height of the PNG pages shem draws, read from their first 24 bytes (docs/adr/0274).
//!
//! A file is a PNG page when its first 8 bytes are the PNG signature, bytes 13 to 16 are `IHDR`, and the
//! width (bytes 17 to 20) and the height (bytes 21 to 24) are both at least 1.

use std::io::Read;

/// How many bytes of a file are read: the signature, the IHDR chunk's length and type, the width and height.
pub const HEAD_BYTES: usize = 24;

const SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];

/// The width and height in the head of a PNG, or `None` when the head is not one.
pub fn size_of_head(head: &[u8]) -> Option<[u32; 2]> {
    let word = |at: usize| u32::from_be_bytes([head[at], head[at + 1], head[at + 2], head[at + 3]]);
    (head.len() >= HEAD_BYTES && head[..8] == SIGNATURE && &head[12..16] == b"IHDR")
        .then(|| [word(16), word(20)])
        .filter(|[width, height]| *width > 0 && *height > 0)
}

/// The first `HEAD_BYTES` bytes of a file, fewer when the file is shorter.
fn head(path: &str) -> std::io::Result<Vec<u8>> {
    let mut bytes = Vec::with_capacity(HEAD_BYTES);
    std::fs::File::open(path)?
        .take(HEAD_BYTES as u64)
        .read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The sizes of `paths`, in their order, after `may` lets each be read; the first refusal or file that
/// is not a PNG page is the error.
pub fn sizes(
    paths: &[String],
    may: impl Fn(&str) -> Result<(), String>,
    unreadable: impl Fn(&str, std::io::Error) -> String,
) -> Result<Vec<[u32; 2]>, String> {
    paths
        .iter()
        .map(|path| {
            may(path)?;
            let bytes = head(path).map_err(|e| unreadable(path, e))?;
            size_of_head(&bytes).ok_or_else(|| not_a_page(path))
        })
        .collect()
}

fn not_a_page(path: &str) -> String {
    format!("{path} は shem が描いたページの画像として読めませんでした。PDF を開きなおしてください")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = SIGNATURE.to_vec();
        bytes.extend_from_slice(&13u32.to_be_bytes());
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&width.to_be_bytes());
        bytes.extend_from_slice(&height.to_be_bytes());
        bytes.extend_from_slice(&[8, 2, 0, 0, 0, 0, 0, 0, 0]);
        bytes
    }

    fn write(dir: &std::path::Path, name: &str, bytes: &[u8]) -> String {
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn allow(_: &str) -> Result<(), String> {
        Ok(())
    }

    fn unreadable(path: &str, e: std::io::Error) -> String {
        format!("{path}: {e}")
    }

    #[test]
    fn adr0274_i7_sizes_come_in_the_order_and_number_of_the_paths() {
        let dir = tempfile::tempdir().unwrap();
        let a = write(dir.path(), "page-0001.png", &png(1364, 1935));
        let b = write(dir.path(), "page-0002.png", &png(1935, 1364));
        let c = write(dir.path(), "page-0003.png", &png(1, 1));
        let paths = [b.clone(), a.clone(), c.clone(), a];
        assert_eq!(
            sizes(&paths, allow, unreadable),
            Ok(vec![[1935, 1364], [1364, 1935], [1, 1], [1364, 1935]])
        );
        assert_eq!(sizes(&[], allow, unreadable), Ok(vec![]));
    }

    #[test]
    fn adr0274_i7_a_file_that_is_not_a_png_page_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let good = write(dir.path(), "good.png", &png(10, 20));
        let short = write(dir.path(), "short.png", &png(10, 20)[..23]);
        let jpeg = write(
            dir.path(),
            "a.jpg",
            &[
                0xff, 0xd8, 0xff, 0xe0, 0, 16, b'J', b'F', b'I', b'F', 0, 1, 1, 0, 0, 1, 0, 1, 0,
                0, 0, 0, 0, 0,
            ],
        );
        let zero_width = write(dir.path(), "w0.png", &png(0, 20));
        let zero_height = write(dir.path(), "h0.png", &png(10, 0));
        let mut not_ihdr = png(10, 20);
        not_ihdr[12..16].copy_from_slice(b"IDAT");
        let not_ihdr = write(dir.path(), "idat.png", &not_ihdr);
        let missing = dir.path().join("none.png").to_string_lossy().into_owned();
        for bad in [short, jpeg, zero_width, zero_height, not_ihdr, missing] {
            let paths = [good.clone(), bad.clone()];
            assert!(sizes(&paths, allow, unreadable).is_err(), "{bad}");
        }
    }

    #[test]
    fn adr0274_i7_a_path_outside_the_reach_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let inside = write(dir.path(), "in.png", &png(10, 20));
        let outside = write(dir.path(), "out.png", &png(10, 20));
        let refuse = |path: &str| {
            if path.ends_with("out.png") {
                Err(format!("refused {path}"))
            } else {
                Ok(())
            }
        };
        assert_eq!(
            sizes(std::slice::from_ref(&inside), refuse, unreadable),
            Ok(vec![[10, 20]])
        );
        assert_eq!(
            sizes(&[inside, outside.clone()], refuse, unreadable),
            Err(format!("refused {outside}"))
        );
    }

    #[test]
    fn adr0274_i7_the_head_reads_the_signature_ihdr_width_and_height() {
        assert_eq!(size_of_head(&png(7, 9)[..HEAD_BYTES]), Some([7, 9]));
        assert_eq!(size_of_head(&png(7, 9)), Some([7, 9]));
        assert_eq!(size_of_head(&[]), None);
        let mut sig = png(7, 9);
        sig[0] = 0;
        assert_eq!(size_of_head(&sig), None);
    }
}
