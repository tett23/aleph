// Tests of the selection dictionary (docs/adr/0256).
use super::*;
use std::fs;

const LICENSE: &str = "Copyright: test\nPermission to use, copy, modify and distribute ...\nTHIS DATABASE IS PROVIDED \"AS IS\".\n";

/// A dictionary directory under `root` with the index `lines`.
fn install(
    root: &Path,
    id: &str,
    language: &str,
    rule: &str,
    lines: &[&str],
    license: Option<&str>,
) -> PathBuf {
    let dir = root.join(id);
    fs::create_dir_all(&dir).unwrap();
    let index: String = lines.iter().map(|l| format!("{l}\n")).collect();
    fs::write(dir.join("index.tsv"), &index).unwrap();
    if let Some(text) = license {
        fs::write(dir.join("LICENSE"), text).unwrap();
    }
    let manifest = format!(
        "id = \"{id}\"\nversion = \"1.0\"\nlanguage = \"{language}\"\nindex_sha256 = \"{}\"\n\
         match_rule = \"{rule}\"\nlicense = \"LICENSE\"\nsource = \"https://example.invalid/{id}\"\n\
         inputs = \"test\"\nattribution = \"Test {id}\"\n",
        crate::sha256::hex(index.as_bytes())
    );
    fs::write(dir.join("dictionary.toml"), manifest).unwrap();
    dir
}

const JA: &[&str] = &[
    "pan\tn\t07679356-n\tパンのこと\tブレッド",
    "犬\tn\t02084071-n\tイヌ属の動物\tイヌ; ドッグ",
    "犬\tn\t10641755-n\t秘密諜報部員\tいぬ; スパイ",
    "犬\tv\t01950128-v\t嗅ぎ回る\t",
];
const EN: &[&str] = &[
    "Dog\tn\t09886220-n\tinformal term for a man\tchap; fellow",
    "dog\tn\t02084071-n\ta member of the genus Canis\tdomestic dog; Canis familiaris",
    "pan\tn\t03880531-n\tcooking utensil\tcooking pan",
];
// a third language whose concept numbers repeat those of the Japanese one
const XX: &[&str] = &["犬\tn\t02084071-n\tother gloss\tother"];

fn registry_dir() -> tempfile::TempDir {
    let root = tempfile::tempdir().unwrap();
    install(root.path(), "wordnet-ja", "ja", "exact", JA, Some(LICENSE));
    install(
        root.path(),
        "wordnet-en",
        "en",
        "ascii-case-insensitive",
        EN,
        Some(LICENSE),
    );
    install(root.path(), "test-xx", "xx", "exact", XX, Some(LICENSE));
    root
}

#[test]
fn adr0256_i3_index_rejects_a_dictionary_without_its_license() {
    let root = registry_dir();
    install(
        root.path(),
        "unlicensed",
        "de",
        "exact",
        &["Hund\tn\t1-n\tg\t"],
        None,
    );
    install(
        root.path(),
        "empty-license",
        "fr",
        "exact",
        &["chien\tn\t1-n\tg\t"],
        Some("  \n"),
    );
    let (registry, refused) = read_registry(root.path());
    let ids: Vec<&str> = registry.iter().map(|d| d.id.as_str()).collect();
    assert_eq!(ids, ["wordnet-en", "wordnet-ja", "test-xx"]);
    assert_eq!(refused.len(), 2);
    assert!(
        refused.iter().all(|r| r.contains("ライセンス")),
        "{refused:?}"
    );
    // a lookup in the refused language finds no dictionary of it
    assert!(matches!(
        lookup(root.path(), "Hund", Some("de"), None, None),
        Lookup::Unsupported { .. }
    ));
}

#[test]
fn adr0256_i3_index_rejects_an_index_that_is_not_the_registered_one() {
    let root = tempfile::tempdir().unwrap();
    let dir = install(root.path(), "wordnet-ja", "ja", "exact", JA, Some(LICENSE));
    fs::write(dir.join("index.tsv"), "犬\tn\t1-n\t書き換えた\t\n").unwrap();
    let (registry, refused) = read_registry(root.path());
    assert!(registry.is_empty());
    assert!(refused[0].contains("SHA-256"), "{refused:?}");
    // a dictionary that cannot be read is not the same as no entry
    assert!(matches!(
        lookup(root.path(), "犬", Some("ja"), None, None),
        Lookup::LoadFailed { .. }
    ));
}

#[test]
fn adr0256_i3_index_lists_every_sense_in_the_order_of_the_index() {
    let root = registry_dir();
    let first = lookup(root.path(), "犬", Some("ja"), None, None);
    let Lookup::Found { dictionary, senses } = &first else {
        panic!("{first:?}")
    };
    assert_eq!(dictionary.id, "wordnet-ja");
    assert_eq!(dictionary.license, LICENSE);
    assert_eq!(dictionary.attribution, "Test wordnet-ja");
    let synsets: Vec<&str> = senses.iter().map(|s| s.synset.as_str()).collect();
    assert_eq!(synsets, ["02084071-n", "10641755-n", "01950128-v"]);
    assert_eq!(senses[0].synonyms, ["イヌ", "ドッグ"]);
    assert!(senses[2].synonyms.is_empty());
    // the same index gives the same order again
    assert_eq!(lookup(root.path(), "犬", Some("ja"), None, None), first);
}

#[test]
fn adr0256_i2_route_a_word_not_in_the_bundled_dictionary_is_not_found() {
    let root = registry_dir();
    let found = lookup(root.path(), "猫", Some("ja"), None, None);
    assert!(
        matches!(&found, Lookup::NotFound { dictionary } if dictionary.id == "wordnet-ja"),
        "{found:?}"
    );
}

// ADR 0256: the manual choice, the selection's language and the document's, in that order
#[test]
fn the_first_language_given_chooses_the_dictionary() {
    let root = registry_dir();
    let (registry, _) = read_registry(root.path());
    let id = |r: Resolution| match r {
        Resolution::Use { index } => registry[index].id.clone(),
        other => format!("{other:?}"),
    };
    assert_eq!(
        id(resolve(&registry, Some("en"), Some("ja"), Some("ja"))),
        "wordnet-en"
    );
    assert_eq!(
        id(resolve(&registry, None, Some("ja"), Some("en"))),
        "wordnet-ja"
    );
    assert_eq!(id(resolve(&registry, None, None, Some("en"))), "wordnet-en");
    assert_eq!(
        id(resolve(&registry, Some(" "), None, Some("ja"))),
        "wordnet-ja"
    );
    // the exact tag first, then the primary language
    assert_eq!(
        id(resolve(&registry, Some("en-US"), None, None)),
        "wordnet-en"
    );
    assert_eq!(id(resolve(&registry, Some("JA"), None, None)), "wordnet-ja");
    assert_eq!(
        resolve(&registry, None, None, None),
        Resolution::Ask {
            languages: vec!["en".into(), "ja".into(), "xx".into()]
        }
    );
    assert_eq!(
        resolve(&registry, Some("de-AT"), None, None),
        Resolution::Unsupported {
            language: "de-AT".into(),
            languages: vec!["en".into(), "ja".into(), "xx".into()]
        }
    );
}

// ADR 0256: a homograph is looked up in the chosen language's index only, and
// concept numbers are not compared across dictionaries
#[test]
fn each_language_has_its_own_index() {
    let root = registry_dir();
    let senses =
        |language: &str, word: &str| match lookup(root.path(), word, Some(language), None, None) {
            Lookup::Found { dictionary, senses } => senses
                .into_iter()
                .map(|s| format!("{}:{}:{}", dictionary.id, s.synset, s.gloss))
                .collect(),
            other => vec![format!("{other:?}")],
        };
    assert_eq!(senses("ja", "pan"), ["wordnet-ja:07679356-n:パンのこと"]);
    assert_eq!(
        senses("en", "pan"),
        ["wordnet-en:03880531-n:cooking utensil"]
    );
    assert_eq!(senses("xx", "犬"), ["test-xx:02084071-n:other gloss"]);
    assert_eq!(senses("ja", "犬")[0], "wordnet-ja:02084071-n:イヌ属の動物");
    // the English rule folds ASCII case, the Japanese one does not
    assert_eq!(senses("en", "DOG").len(), 2);
    assert!(matches!(
        lookup(root.path(), "PAN", Some("ja"), None, None),
        Lookup::NotFound { .. }
    ));
}

// ADR 0256
#[test]
fn a_selection_is_trimmed_and_one_line() {
    assert_eq!(selected_word("  犬\u{3000}"), Some("犬"));
    assert_eq!(selected_word("a b"), Some("a b"));
    assert_eq!(selected_word(" \t "), None);
    assert_eq!(selected_word("犬\n猫"), None);
    assert!(
        is_language_tag("en-US")
            && is_language_tag("ja")
            && !is_language_tag("e")
            && !is_language_tag("en_US")
    );
}

#[derive(Default)]
struct Fake {
    monokakido: Option<String>,
    system: Option<String>,
    opened: Vec<(String, String)>,
    shown: Vec<(String, usize, Point)>,
}

impl Outside for Fake {
    fn monokakido(&self) -> Option<String> {
        self.monokakido.clone()
    }
    fn open_with(&mut self, app: &str, url: &str) -> Result<(), String> {
        self.opened.push((app.to_owned(), url.to_owned()));
        Ok(())
    }
    fn system_unavailable(&self) -> Option<String> {
        self.system.clone()
    }
    fn show_definition(&mut self, word: &str, utf16_len: usize, at: Point) -> Result<(), String> {
        self.shown.push((word.to_owned(), utf16_len, at));
        Ok(())
    }
}

/// The `text` items of a search URL, decoded.
fn decoded_items(url: &str) -> Vec<String> {
    let query = url.strip_prefix("mkdictionaries:///?").expect(url);
    query
        .split('&')
        .map(|item| {
            let value = item.strip_prefix("text=").expect(item);
            let mut bytes = Vec::new();
            let mut rest = value.as_bytes();
            while let Some((&b, tail)) = rest.split_first() {
                if b == b'%' {
                    bytes.push(
                        u8::from_str_radix(std::str::from_utf8(&tail[..2]).unwrap(), 16).unwrap(),
                    );
                    rest = &tail[2..];
                } else {
                    bytes.push(b);
                    rest = tail;
                }
            }
            String::from_utf8(bytes).unwrap()
        })
        .collect()
}

const AT: Point = Point { x: 12.0, y: 34.5 };

#[test]
fn adr0256_i2_route_hands_only_the_word_to_monokakido() {
    let app = "/Applications/Dictionaries.app";
    for (selected, word) in [
        ("a&b#字%", "a&b#字%"),
        ("𠮷野家", "𠮷野家"),
        ("か\u{3099}", "か\u{3099}"),
        ("  ice cream\u{3000}", "ice cream"),
        ("?text=x&y=z/:", "?text=x&y=z/:"),
        ("A-z_0.9~", "A-z_0.9~"),
    ] {
        let mut fake = Fake {
            monokakido: Some(app.into()),
            ..Fake::default()
        };
        open_external(&mut fake, External::Monokakido, selected, AT).unwrap();
        assert_eq!(fake.opened.len(), 1, "{selected}");
        let (target, url) = &fake.opened[0];
        assert_eq!(target, app);
        assert_eq!(decoded_items(url), [word], "{url}");
        assert!(fake.shown.is_empty());
    }
    assert_eq!(
        monokakido_url("a&b#字%"),
        "mkdictionaries:///?text=a%26b%23%E5%AD%97%25"
    );
    assert_eq!(
        monokakido_url("A-z_0.9~"),
        "mkdictionaries:///?text=A-z_0.9~"
    );
}

#[test]
fn adr0256_i2_route_does_not_call_monokakido_when_it_is_not_installed() {
    let mut fake = Fake::default();
    assert_eq!(
        open_external(&mut fake, External::Monokakido, "犬", AT),
        Err(NO_MONOKAKIDO.to_owned())
    );
    assert!(fake.opened.is_empty() && fake.shown.is_empty());
    assert_eq!(
        availability(&fake, External::Monokakido),
        Availability {
            available: false,
            reason: Some(NO_MONOKAKIDO.to_owned())
        }
    );
}

#[test]
fn adr0256_i2_route_hands_the_whole_word_to_the_system_dictionary() {
    let mut fake = Fake {
        monokakido: Some("/Applications/Dictionaries.app".into()),
        ..Fake::default()
    };
    open_external(&mut fake, External::System, " 𠮷か\u{3099} ", AT).unwrap();
    assert_eq!(fake.shown, [("𠮷か\u{3099}".to_owned(), 4, AT)]);
    assert!(fake.opened.is_empty());
    let mut off = Fake {
        system: Some("この環境では OS の辞書を呼べません".into()),
        ..Fake::default()
    };
    assert!(open_external(&mut off, External::System, "犬", AT).is_err());
    assert!(off.shown.is_empty());
    assert!(!availability(&off, External::System).available);
}

#[test]
fn adr0256_i2_route_refuses_an_empty_or_multiline_selection() {
    let mut fake = Fake {
        monokakido: Some("/Applications/Dictionaries.app".into()),
        ..Fake::default()
    };
    for selected in ["", "  ", "犬\n猫"] {
        assert!(open_external(&mut fake, External::Monokakido, selected, AT).is_err());
        assert!(open_external(&mut fake, External::System, selected, AT).is_err());
    }
    assert!(fake.opened.is_empty() && fake.shown.is_empty());
}

#[test]
fn adr0189_i2_a_launch_that_failed_puts_the_lower_text_after_alephs() {
    assert_eq!(
        launch_failed("-10814"),
        "error[A13021]: 辞書 by 物書堂を起動できませんでした（-10814）"
    );
}
