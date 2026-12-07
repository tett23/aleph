//! The heading a row of the tree shows, read from the head of a gm or md sheet (docs/adr/0186).
//!
//! Only the first `HEAD_BYTES` bytes are read. A head cut short ends at its last whole UTF-8 character and
//! then at its last line break, and the heading is taken from it with the same rule as the tree's `titleOf`.

use regex::Regex;
use std::io::Read;
use std::path::Path;
use std::sync::LazyLock;

/// How many bytes of a sheet are read for its heading.
pub const HEAD_BYTES: usize = 4096;

/// The text a heading is looked for in: the bytes read, cut as the ADR says when the sheet is longer than
/// them. `None` when the bytes are not UTF-8 (the tree then shows the file's name).
pub fn head_text(bytes: &[u8], cut_short: bool) -> Option<&str> {
    if !cut_short {
        return std::str::from_utf8(bytes).ok();
    }
    let whole = match std::str::from_utf8(bytes) {
        Ok(text) => text,
        // a character cut at the end: keep what comes before it
        Err(e) if e.error_len().is_none() => std::str::from_utf8(&bytes[..e.valid_up_to()]).ok()?,
        Err(_) => return None,
    };
    Some(whole.rfind('\n').map_or("", |at| &whole[..=at]))
}

static FENCE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*(```|~~~)").unwrap());
static HEADING: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^#{1,6}\s+(.*?)\s*#*\s*$").unwrap());
static COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"%%.*?%%").unwrap());
static EXPRESSION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[=[^\]]*\]").unwrap());
static COMMAND_TEXT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[[a-z][0-9A-Za-z_.-]*:\s*([^\]|]*)(?:\|[^\]]*)?\]").unwrap());
static COMMAND: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[[a-z][0-9A-Za-z_.-]*[^\]]*\]").unwrap());
static ESCAPE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\\(.)").unwrap());

/// The text of a heading line without Golem's commands, expressions and comments (as `plainHeading`).
fn plain_heading(s: &str) -> String {
    let s = COMMENT.replace_all(s, "");
    let s = EXPRESSION.replace_all(&s, "");
    let s = COMMAND_TEXT.replace_all(&s, "${1}");
    let s = COMMAND.replace_all(&s, "");
    ESCAPE.replace_all(&s, "${1}").trim().to_string()
}

/// The first heading of a gm or md sheet, or `None` (as the tree's `titleOf` in app/workspace.ts).
pub fn title_of(kind: &str, text: &str) -> Option<String> {
    if kind != "gm" && kind != "md" {
        return None;
    }
    text.split('\n')
        .scan(false, |fence, line| {
            if FENCE.is_match(line) {
                *fence = !*fence;
            }
            Some((*fence, line))
        })
        .filter(|(fence, _)| !fence)
        .find_map(|(_, line)| HEADING.captures(line))
        .map(|m| {
            if kind == "gm" {
                plain_heading(&m[1])
            } else {
                m[1].to_string()
            }
        })
        .filter(|t| !t.is_empty())
}

/// The kind of a path as the tree names it: its extension in lower case (a dotfile has none).
fn kind_of(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .map(str::to_lowercase)
        .unwrap_or_default()
}

/// The heading of a sheet read from its head; `None` for a sheet without one or one that cannot be read.
pub fn sheet_title(path: &Path) -> Option<String> {
    let kind = kind_of(path);
    if kind != "gm" && kind != "md" {
        return None;
    }
    let mut bytes = Vec::with_capacity(HEAD_BYTES + 1);
    std::fs::File::open(path)
        .ok()?
        .take(HEAD_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    let cut_short = bytes.len() > HEAD_BYTES;
    bytes.truncate(HEAD_BYTES);
    title_of(&kind, head_text(&bytes, cut_short)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(name: &str, text: &[u8]) -> (tempfile_dir::Dir, std::path::PathBuf) {
        let dir = tempfile_dir::Dir::new();
        let path = dir.0.join(name);
        std::fs::write(&path, text).unwrap();
        (dir, path)
    }

    /// A directory of its own under the system's temporary directory, removed when dropped.
    mod tempfile_dir {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        pub struct Dir(pub std::path::PathBuf);
        impl Dir {
            pub fn new() -> Self {
                let path = std::env::temp_dir().join(format!(
                    "aleph-tree-title-{}-{}",
                    std::process::id(),
                    NEXT.fetch_add(1, Ordering::SeqCst)
                ));
                std::fs::create_dir_all(&path).unwrap();
                Dir(path)
            }
        }
        impl Drop for Dir {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
    }

    fn filler(len: usize) -> String {
        // lines of "x" ending in a line break, `len` bytes in all
        (0..len)
            .map(|i| if i % 64 == 63 { '\n' } else { 'x' })
            .collect()
    }

    #[test]
    fn adr0186_i4_title_of_matches_the_tree() {
        assert_eq!(
            title_of(
                "gm",
                "@import a.emet as a\n\n# [ruby: 霧笛|むてき] の [= a.x(1)]夜\n"
            )
            .as_deref(),
            Some("霧笛 の 夜")
        );
        assert_eq!(
            title_of("gm", "```\n# not\n```\n## 本当\n").as_deref(),
            Some("本当")
        );
        assert_eq!(
            title_of("md", "text\n# あとがき #\n").as_deref(),
            Some("あとがき")
        );
        assert_eq!(title_of("gm", "本文だけ\n"), None);
        assert_eq!(title_of("toml", "# comment\n"), None);
        // the same results as titleOf in app/workspace.ts gives for these
        assert_eq!(title_of("gm", "# %%c%%\\[x\\]\n").as_deref(), Some("\\"));
        assert_eq!(
            title_of("gm", "# a\\*b %%c%% [em: 強調]\n").as_deref(),
            Some("a*b  強調")
        );
    }

    #[test]
    fn adr0186_i4_a_short_sheet_is_read_whole() {
        let (_d, path) = sheet("a.md", "# 見出し".as_bytes());
        assert_eq!(sheet_title(&path).as_deref(), Some("見出し"));
    }

    #[test]
    fn adr0186_i4_a_heading_after_4096_bytes_is_not_read() {
        let text = format!("{}# 後ろ\n", filler(HEAD_BYTES));
        let (_d, path) = sheet("a.md", text.as_bytes());
        assert_eq!(sheet_title(&path), None);
    }

    #[test]
    fn adr0186_i4_a_heading_line_across_4096_bytes_is_cut_off() {
        let text = format!("{}# 跨ぐ見出し\n", filler(HEAD_BYTES - 4));
        assert!(text.len() > HEAD_BYTES);
        let (_d, path) = sheet("a.gm", text.as_bytes());
        assert_eq!(sheet_title(&path), None);
    }

    #[test]
    fn adr0186_i4_a_character_across_4096_bytes_is_cut_before_it() {
        // "あ" is three bytes; the 4096th byte falls inside it
        let mut bytes = b"# a\n".to_vec();
        bytes.resize(HEAD_BYTES - 1, b'x');
        bytes.extend("あ\n".as_bytes());
        let (head, rest) = bytes.split_at(HEAD_BYTES);
        assert!(!rest.is_empty());
        let text = head_text(head, true).unwrap();
        assert_eq!(text, "# a\n");
        let (_d, path) = sheet("a.md", &bytes);
        assert_eq!(sheet_title(&path).as_deref(), Some("a"));
    }

    #[test]
    fn adr0186_i4_a_cut_ends_at_the_last_whole_character_then_the_last_line_break() {
        let mut bytes = "# 一\n".as_bytes().to_vec();
        bytes.extend("あい".as_bytes());
        // cut inside "い"
        assert_eq!(head_text(&bytes[..bytes.len() - 1], true), Some("# 一\n"));
        assert_eq!(head_text(b"no line break", true), Some(""));
        assert_eq!(head_text(&[0xff, b'\n'], true), None);
    }

    #[test]
    fn adr0186_i4_a_fence_left_open_before_4096_bytes() {
        let text = format!("```\n# 中\n{}```\n# 外\n", filler(HEAD_BYTES));
        let (_d, path) = sheet("a.gm", text.as_bytes());
        let expected = title_of(
            "gm",
            head_text(&text.as_bytes()[..HEAD_BYTES], true).unwrap(),
        );
        assert_eq!(expected, None);
        assert_eq!(sheet_title(&path), expected);
    }

    #[test]
    fn adr0186_i4_only_gm_and_md_have_titles() {
        let (_d, path) = sheet("a.toml", b"# comment\n");
        assert_eq!(sheet_title(&path), None);
        let (_e, upper) = sheet("B.MD", b"# Upper\n");
        assert_eq!(sheet_title(&upper).as_deref(), Some("Upper"));
    }
}
