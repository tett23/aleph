//! Variant characters (docs/adr/0192): the candidates of a base character from
//! the bundled table (IVD and Unihan, built by scripts/variant-table.sh), each
//! marked whether the specimen font can set it.

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// 「異体字を探す」 with a selection that is not one character.
pub(crate) fn one_char() -> String {
    "error[A09099]: 異体字は一字ずつ探します。本文で一字だけを選んでから、もう一度「異体字を探す」を選んでください"
        .to_owned()
}

/// The body font whose character table could not be read; `cause` says why (src-tauri/src/cmap.rs or the OS).
pub(crate) fn font_unreadable(font: &Path, cause: impl std::fmt::Display) -> String {
    crate::messages::with_cause(
        &format!(
            "error[A09100]: 本文のフォント {} の文字の表を読めないため、異体字を探せません。プロジェクトの style.toml で本文のフォントを確かめてください",
            font.display()
        ),
        cause,
    )
}

/// The variants of one base character in the table.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Entry {
    /// The variation selectors IVD registers for the base.
    selectors: Vec<u32>,
    /// The other characters Unihan relates to the base as variants.
    variants: Vec<u32>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Kind {
    /// The base followed by `selector`.
    Ivd { selector: u32 },
    /// Another character, without a selector.
    Unihan { char: u32 },
}

#[derive(Debug, PartialEq, Serialize)]
pub(crate) struct Candidate {
    #[serde(flatten)]
    kind: Kind,
    /// Whether the specimen font can set it; None without a specimen font.
    renderable: Option<bool>,
}

/// What a specimen font has: characters, and sequences of a base and a selector.
pub(crate) trait Coverage {
    fn has_char(&self, c: u32) -> bool;
    fn has_pair(&self, base: u32, selector: u32) -> bool;
}

impl Coverage for crate::cmap::Cmap {
    fn has_char(&self, c: u32) -> bool {
        crate::cmap::Cmap::has_char(self, c)
    }
    fn has_pair(&self, base: u32, selector: u32) -> bool {
        crate::cmap::Cmap::has_pair(self, base, selector)
    }
}

fn hex_list(field: &str) -> Vec<u32> {
    field
        .split(' ')
        .filter_map(|x| u32::from_str_radix(x, 16).ok())
        .collect()
}

/// The table: `<base>\t<selectors>\t<variants>` per line, `#` lines are comments.
pub(crate) fn parse_table(text: &str) -> HashMap<u32, Entry> {
    text.lines()
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| {
            let mut fields = line.split('\t');
            let base = u32::from_str_radix(fields.next()?, 16).ok()?;
            let selectors = hex_list(fields.next().unwrap_or(""));
            let variants = hex_list(fields.next().unwrap_or(""));
            Some((
                base,
                Entry {
                    selectors,
                    variants,
                },
            ))
        })
        .collect()
}

/// The bundled table.
pub(crate) fn table() -> &'static HashMap<u32, Entry> {
    static TABLE: OnceLock<HashMap<u32, Entry>> = OnceLock::new();
    TABLE.get_or_init(|| parse_table(include_str!("../data/variants.tsv")))
}

/// The candidates of `base`: the IVD sequences, then the Unihan variants, each
/// marked by the specimen font when there is one.
pub(crate) fn candidates(
    table: &HashMap<u32, Entry>,
    base: u32,
    font: Option<&dyn Coverage>,
) -> Vec<Candidate> {
    let Some(entry) = table.get(&base) else {
        return Vec::new();
    };
    let ivd = entry.selectors.iter().map(|&selector| Candidate {
        kind: Kind::Ivd { selector },
        renderable: font.map(|f| f.has_pair(base, selector)),
    });
    let unihan = entry.variants.iter().map(|&char| Candidate {
        kind: Kind::Unihan { char },
        renderable: font.map(|f| f.has_char(char)),
    });
    ivd.chain(unihan).collect()
}

/// The specimen font named by a project's style.toml: `ja` of `[fonts.body]`,
/// relative to the project. None when style.toml does not name one.
pub(crate) fn body_ja_font(project: &Path, style: &str) -> Option<PathBuf> {
    let value: toml::Value = toml::from_str(style).ok()?;
    let ja = value.get("fonts")?.get("body")?.get("ja")?.as_str()?;
    Some(project.join(ja))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0189_i1_i2_a_selection_of_more_than_one_character_says_to_select_one() {
        assert_eq!(
            one_char(),
            "error[A09099]: 異体字は一字ずつ探します。本文で一字だけを選んでから、もう一度「異体字を探す」を選んでください"
        );
        assert_eq!(
            font_unreadable(Path::new("/p/fonts/a.otf"), "no cmap"),
            "error[A09100]: 本文のフォント /p/fonts/a.otf の文字の表を読めないため、異体字を探せません。プロジェクトの style.toml で本文のフォントを確かめてください（no cmap）"
        );
    }

    struct Font {
        chars: Vec<u32>,
        pairs: Vec<(u32, u32)>,
    }
    impl Coverage for Font {
        fn has_char(&self, c: u32) -> bool {
            self.chars.contains(&c)
        }
        fn has_pair(&self, base: u32, selector: u32) -> bool {
            self.pairs.contains(&(base, selector))
        }
    }

    const SMALL: &str = "# comment\n845B\tE0100 E0101\t\n9F8D\tE0100\t7ADC 9F99\n5F0C\t\t4E00\n";

    // ADR 0192
    #[test]
    fn parses_the_table() {
        let table = parse_table(SMALL);
        assert_eq!(table.len(), 3);
        assert_eq!(
            table[&0x9F8D],
            Entry {
                selectors: vec![0xE0100],
                variants: vec![0x7ADC, 0x9F99]
            }
        );
        assert_eq!(table[&0x5F0C].selectors, Vec::<u32>::new());
    }

    #[test]
    fn adr0192_i5_lists_every_candidate_of_the_table() {
        let table = parse_table(SMALL);
        let kinds: Vec<Kind> = candidates(&table, 0x9F8D, None)
            .into_iter()
            .map(|c| c.kind)
            .collect();
        assert_eq!(
            kinds,
            vec![
                Kind::Ivd { selector: 0xE0100 },
                Kind::Unihan { char: 0x7ADC },
                Kind::Unihan { char: 0x9F99 }
            ]
        );
        assert!(candidates(&table, 0x3042, None).is_empty(), "あ has none");
    }

    #[test]
    fn adr0192_i3_marks_what_the_font_cannot_set() {
        let table = parse_table(SMALL);
        let font = Font {
            chars: vec![0x9F8D, 0x7ADC],
            pairs: vec![(0x9F8D, 0xE0100)],
        };
        let marks: Vec<Option<bool>> = candidates(&table, 0x9F8D, Some(&font))
            .into_iter()
            .map(|c| c.renderable)
            .collect();
        assert_eq!(marks, vec![Some(true), Some(true), Some(false)]);
        let none = Font {
            chars: vec![],
            pairs: vec![],
        };
        assert!(candidates(&table, 0x845B, Some(&none))
            .iter()
            .all(|c| c.renderable == Some(false)));
        assert!(candidates(&table, 0x845B, None)
            .iter()
            .all(|c| c.renderable.is_none()));
    }

    #[test]
    fn adr0192_i3_marks_by_a_real_cmap() {
        let map = crate::cmap::parse(crate::cmap::tests::sample()).unwrap();
        let table = parse_table("845B\tE0100 E0101 E0102\t6F22 3042\n");
        let marks: Vec<Option<bool>> = candidates(&table, 0x845B, Some(&map))
            .into_iter()
            .map(|c| c.renderable)
            .collect();
        assert_eq!(
            marks,
            vec![Some(true), Some(true), Some(false), Some(true), Some(false)]
        );
    }

    // ADR 0192
    #[test]
    fn the_bundled_table_has_kudzu_and_dragon() {
        let table = table();
        assert_eq!(
            table[&0x845B].selectors,
            (0xE0100..=0xE0109).collect::<Vec<u32>>()
        );
        assert!(table[&0x9F8D].variants.contains(&0x7ADC));
        assert!(!table.contains_key(&0x3042));
    }

    // ADR 0192
    #[test]
    fn the_specimen_font_is_body_ja() {
        let project = Path::new("/w/p");
        assert_eq!(
            body_ja_font(
                project,
                "[fonts.body]\nja = \"fonts/A.otf\"\nlatin = \"fonts/B.otf\"\n"
            ),
            Some(PathBuf::from("/w/p/fonts/A.otf"))
        );
        assert_eq!(
            body_ja_font(project, "[fonts.body]\nlatin = \"fonts/B.otf\"\n"),
            None
        );
        assert_eq!(
            body_ja_font(project, "[fonts.heading]\nja = \"fonts/A.otf\"\n"),
            None
        );
        assert_eq!(body_ja_font(project, "not toml ["), None);
    }
}
