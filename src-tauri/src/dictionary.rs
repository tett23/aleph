//! Looking up the selected word (docs/adr/0256): the bundled dictionaries
//! (indexes built by scripts/dictionary-index.sh from Japanese WordNet and
//! Princeton WordNet), and the two external ones, 辞書 by 物書堂 and the
//! dictionary of the OS, which are handed the selected word only.

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

/// A bundled dictionary as its dictionary.toml registers it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dictionary {
    pub id: String,
    pub version: String,
    pub language: String,
    pub index_hash: String,
    pub match_rule: MatchRule,
    /// The full text of the copyright notice, the conditions and the disclaimer.
    pub license: String,
    pub source: String,
    pub attribution: String,
    #[serde(skip)]
    pub index: PathBuf,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum MatchRule {
    /// The lemma as it is.
    Exact,
    /// The lemma with the ASCII letters in lower case.
    AsciiCaseInsensitive,
}

impl MatchRule {
    fn parse(text: &str) -> Option<MatchRule> {
        match text {
            "exact" => Some(MatchRule::Exact),
            "ascii-case-insensitive" => Some(MatchRule::AsciiCaseInsensitive),
            _ => None,
        }
    }

    fn key(self, word: &str) -> String {
        match self {
            MatchRule::Exact => word.to_owned(),
            MatchRule::AsciiCaseInsensitive => word.to_ascii_lowercase(),
        }
    }
}

/// One sense of a lemma: a line of an index.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sense {
    pub lemma: String,
    pub part_of_speech: String,
    /// Compared only within the dictionary and the version it came from.
    pub synset: String,
    pub gloss: String,
    pub synonyms: Vec<String>,
}

/// The fields of dictionary.toml that are read.
fn field<'a>(table: &'a toml::Table, name: &str) -> Result<&'a str, String> {
    table
        .get(name)
        .and_then(|v| v.as_str())
        .filter(|v| !v.is_empty())
        .ok_or_else(|| format!("error[A13003]: dictionary.toml に {name} がありません"))
}

/// Whether `tag` looks like a BCP 47 language tag: subtags of letters and
/// digits, the first of two to eight letters.
pub fn is_language_tag(tag: &str) -> bool {
    let mut subtags = tag.split('-');
    let first = subtags.next().unwrap_or("");
    (2..=8).contains(&first.len())
        && first.bytes().all(|b| b.is_ascii_alphabetic())
        && subtags
            .all(|s| (1..=8).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric()))
}

/// Reads one dictionary directory; a dictionary without its license text, or
/// whose index is not the one its dictionary.toml names, is refused (I3).
pub fn read_dictionary(dir: &Path) -> Result<Dictionary, String> {
    let name = dir.display();
    let manifest = std::fs::read_to_string(dir.join("dictionary.toml"))
        .map_err(|e| format!("error[A13004]: {name}: dictionary.toml を読めません: {e}"))?;
    let table: toml::Table = manifest
        .parse()
        .map_err(|e| format!("error[A13004]: {name}: dictionary.toml を読めません: {e}"))?;
    let at = |field_name: &str| field(&table, field_name).map_err(|e| format!("{name}: {e}"));
    let language = at("language")?;
    if !is_language_tag(language) {
        return Err(format!(
            "error[A13005]: {name}: 言語タグ {language} は BCP 47 の形ではありません"
        ));
    }
    let match_rule = MatchRule::parse(at("match_rule")?).ok_or_else(|| {
        format!(
            "error[A13006]: {name}: 照合規則 {} を扱えません",
            at("match_rule").unwrap_or("")
        )
    })?;
    let license_name = at("license")?;
    if license_name.contains('/') || license_name.contains("..") {
        return Err(format!(
            "error[A13007]: {name}: ライセンスのファイル名 {license_name} は使えません"
        ));
    }
    let license = std::fs::read_to_string(dir.join(license_name)).unwrap_or_default();
    if license.trim().is_empty() {
        return Err(format!(
            "error[A13008]: {name}: ライセンスの全文がないので、この辞書は使いません"
        ));
    }
    let index = dir.join("index.tsv");
    let index_hash = at("index_sha256")?.to_ascii_lowercase();
    let actual = crate::sha256::file_hex(&index)
        .map_err(|e| format!("error[A13009]: {name}: 索引を読めません: {e}"))?;
    if actual != index_hash {
        return Err(format!(
            "error[A13010]: {name}: 索引の SHA-256 が dictionary.toml と違います"
        ));
    }
    Ok(Dictionary {
        id: at("id")?.to_owned(),
        version: at("version")?.to_owned(),
        language: language.to_owned(),
        index_hash,
        match_rule,
        license,
        source: at("source")?.to_owned(),
        attribution: at("attribution")?.to_owned(),
        index,
    })
}

/// The dictionaries under `root` (resources/dictionaries), ordered by
/// language tag and id, and the reasons the others were refused.
pub fn read_registry(root: &Path) -> (Vec<Dictionary>, Vec<String>) {
    let mut dirs: Vec<PathBuf> = std::fs::read_dir(root)
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default();
    dirs.sort();
    let (ok, refused): (Vec<_>, Vec<_>) = dirs
        .iter()
        .map(|d| read_dictionary(d))
        .partition(|r| r.is_ok());
    let mut dictionaries: Vec<Dictionary> = ok.into_iter().filter_map(|r| r.ok()).collect();
    dictionaries.sort_by(|a, b| (&a.language, &a.id).cmp(&(&b.language, &b.id)));
    (
        dictionaries,
        refused.into_iter().filter_map(|r| r.err()).collect(),
    )
}

fn primary(tag: &str) -> String {
    tag.split('-').next().unwrap_or("").to_ascii_lowercase()
}

/// Which dictionary a lookup uses.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Resolution {
    /// The index of `registry[index]`.
    Use { index: usize },
    /// No language was given: the person picks one of the registered languages.
    Ask { languages: Vec<String> },
    /// No dictionary of `language`: the person picks another.
    Unsupported {
        language: String,
        languages: Vec<String>,
    },
}

/// The first language given of the manual choice, the selection's and the
/// document's, then the dictionary of that exact tag, then of its primary
/// language subtag.
pub fn resolve(
    registry: &[Dictionary],
    manual: Option<&str>,
    selection: Option<&str>,
    document: Option<&str>,
) -> Resolution {
    let languages: Vec<String> = registry.iter().map(|d| d.language.clone()).collect();
    let Some(wanted) = [manual, selection, document]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|l| !l.is_empty())
    else {
        return Resolution::Ask { languages };
    };
    let exact = registry
        .iter()
        .position(|d| d.language.eq_ignore_ascii_case(wanted));
    let close = || {
        registry
            .iter()
            .position(|d| primary(&d.language) == primary(wanted))
    };
    match exact.or_else(close) {
        Some(index) => Resolution::Use { index },
        None => Resolution::Unsupported {
            language: wanted.to_owned(),
            languages,
        },
    }
}

/// A loaded index: its senses in the order of the file, and where each key's are.
#[derive(Debug)]
pub struct Index {
    senses: Vec<Sense>,
    keys: HashMap<String, Vec<usize>>,
}

/// Parses an index; lines that are not five fields are an error.
pub fn parse_index(text: &str, rule: MatchRule) -> Result<Index, String> {
    let mut senses = Vec::new();
    let mut keys: HashMap<String, Vec<usize>> = HashMap::new();
    for (n, line) in text
        .lines()
        .enumerate()
        .filter(|(_, l)| !l.is_empty() && !l.starts_with('#'))
    {
        let fields: Vec<&str> = line.split('\t').collect();
        let [lemma, pos, synset, gloss, synonyms] = fields[..] else {
            return Err(format!("error[A13011]: 索引の {} 行目を読めません", n + 1));
        };
        keys.entry(rule.key(lemma)).or_default().push(senses.len());
        senses.push(Sense {
            lemma: lemma.to_owned(),
            part_of_speech: pos.to_owned(),
            synset: synset.to_owned(),
            gloss: gloss.to_owned(),
            synonyms: synonyms
                .split("; ")
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect(),
        });
    }
    Ok(Index { senses, keys })
}

/// The senses of `word` by the dictionary's rule, in the order of the index.
pub fn find(index: &Index, rule: MatchRule, word: &str) -> Vec<Sense> {
    index
        .keys
        .get(&rule.key(word))
        .map(|at| at.iter().map(|&i| index.senses[i].clone()).collect())
        .unwrap_or_default()
}

/// The result of a lookup in a bundled dictionary.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Lookup {
    Found {
        dictionary: Dictionary,
        senses: Vec<Sense>,
    },
    NotFound {
        dictionary: Dictionary,
    },
    /// The dictionary could not be read; not the same as no entry.
    LoadFailed {
        reason: String,
    },
    Ask {
        languages: Vec<String>,
    },
    Unsupported {
        language: String,
        languages: Vec<String>,
    },
}

/// The loaded indexes, by their file and SHA-256.
type Cache = Mutex<HashMap<(PathBuf, String), Arc<Index>>>;

fn loaded(dictionary: &Dictionary) -> Result<Arc<Index>, String> {
    static CACHE: OnceLock<Cache> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let key = (dictionary.index.clone(), dictionary.index_hash.clone());
    if let Some(index) = cache.lock().map_err(|e| e.to_string())?.get(&key) {
        return Ok(index.clone());
    }
    let text = std::fs::read_to_string(&dictionary.index)
        .map_err(|e| format!("error[A13012]: 辞書の索引を読めません: {e}"))?;
    let index = Arc::new(parse_index(&text, dictionary.match_rule)?);
    cache
        .lock()
        .map_err(|e| e.to_string())?
        .insert(key, index.clone());
    Ok(index)
}

/// The word a selection looks up: the selection without the white space
/// around it; none for an empty selection or one that spans lines.
pub fn selected_word(text: &str) -> Option<&str> {
    let word = text.trim();
    (!word.is_empty() && !word.contains(['\n', '\r', '\u{2028}', '\u{2029}'])).then_some(word)
}

/// Looks `word` up in the bundled dictionary that the languages resolve to,
/// without any call outside the app (I2).
pub fn lookup(
    root: &Path,
    word: &str,
    manual: Option<&str>,
    selection: Option<&str>,
    document: Option<&str>,
) -> Lookup {
    let Some(word) = selected_word(word) else {
        return Lookup::LoadFailed {
            reason: "error[A13013]: 引く語がありません".to_owned(),
        };
    };
    let (registry, refused) = read_registry(root);
    if registry.is_empty() {
        let reason = refused
            .first()
            .cloned()
            .unwrap_or_else(|| "error[A13014]: 同梱辞書が見つかりません".to_owned());
        return Lookup::LoadFailed { reason };
    }
    match resolve(&registry, manual, selection, document) {
        Resolution::Ask { languages } => Lookup::Ask { languages },
        Resolution::Unsupported {
            language,
            languages,
        } => Lookup::Unsupported {
            language,
            languages,
        },
        Resolution::Use { index } => {
            let dictionary = registry[index].clone();
            match loaded(&dictionary) {
                Err(reason) => Lookup::LoadFailed { reason },
                Ok(loaded) => match find(&loaded, dictionary.match_rule, word) {
                    senses if senses.is_empty() => Lookup::NotFound { dictionary },
                    senses => Lookup::Found { dictionary, senses },
                },
            }
        }
    }
}

/// The bundle identifier of 辞書 by 物書堂 on macOS.
#[cfg_attr(
    not(target_os = "macos"),
    allow(dead_code, reason = "the app is for macOS alone (docs/adr/0256)")
)]
pub const MONOKAKIDO_BUNDLE: &str = "jp.monokakido.Dictionaries";

/// Percent-encodes every byte of the UTF-8 of `word` but the unreserved
/// characters of RFC 3986, once.
pub fn percent_encode(word: &str) -> String {
    word.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// The search URL of 辞書 by 物書堂 for `word`: one `text` item and nothing else.
pub fn monokakido_url(word: &str) -> String {
    format!("mkdictionaries:///?text={}", percent_encode(word))
}

/// The external dictionaries.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum External {
    Monokakido,
    System,
}

/// Where the dictionary of the OS shows a definition: the baseline of the
/// selection's start, in CSS pixels from the top left of the webview.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize, Serialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/// Whether an external dictionary can be called, and why not.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Availability {
    pub available: bool,
    pub reason: Option<String>,
}

/// The calls out of the app; replaced in tests (I2).
pub trait Outside {
    /// Where 辞書 by 物書堂 is installed, if it is.
    fn monokakido(&self) -> Option<String>;
    /// Opens `url` with the application at `app`.
    fn open_with(&mut self, app: &str, url: &str) -> Result<(), String>;
    /// Why the dictionary of the OS cannot be called, if it cannot.
    fn system_unavailable(&self) -> Option<String>;
    /// Shows the definition of `word`, the whole of its `utf16_len` UTF-16 units, at `at`.
    fn show_definition(&mut self, word: &str, utf16_len: usize, at: Point) -> Result<(), String>;
}

pub const NO_MONOKAKIDO: &str = "error[A13015]: 辞書 by 物書堂が見つからないので渡せません";

/// Why the dictionary of the OS cannot be called off macOS.
#[cfg(not(target_os = "macos"))]
pub const NO_SYSTEM: &str = "error[A13016]: この OS では標準の辞書を呼べません";

/// 辞書 by 物書堂 did not say in time whether it started.
pub fn launch_unknown() -> String {
    "error[A13020]: 辞書 by 物書堂が起動したかを確かめられませんでした".to_owned()
}

/// 辞書 by 物書堂 could not be started; `cause` is what macOS said.
pub fn launch_failed(cause: impl std::fmt::Display) -> String {
    crate::messages::with_cause("error[A13021]: 辞書 by 物書堂を起動できませんでした", cause)
}

pub fn availability(outside: &impl Outside, external: External) -> Availability {
    let reason = match external {
        External::Monokakido => outside
            .monokakido()
            .is_none()
            .then(|| NO_MONOKAKIDO.to_owned()),
        External::System => outside.system_unavailable(),
    };
    Availability {
        available: reason.is_none(),
        reason,
    }
}

/// Hands the selected word, and only it, to the one external dictionary
/// chosen; nothing is called when that dictionary is not there (I2).
pub fn open_external(
    outside: &mut impl Outside,
    external: External,
    word: &str,
    at: Point,
) -> Result<(), String> {
    let word = selected_word(word).ok_or_else(|| "error[A13013]: 引く語がありません".to_owned())?;
    match external {
        External::Monokakido => {
            let app = outside
                .monokakido()
                .ok_or_else(|| NO_MONOKAKIDO.to_owned())?;
            outside.open_with(&app, &monokakido_url(word))
        }
        External::System => {
            if let Some(reason) = outside.system_unavailable() {
                return Err(reason);
            }
            outside.show_definition(word, word.encode_utf16().count(), at)
        }
    }
}

#[cfg(target_os = "macos")]
pub mod mac {
    //! The external dictionaries on macOS: NSWorkspace opens 辞書 by 物書堂, and
    //! NSView's showDefinition shows the dictionary of the OS.
    use super::{Outside, Point, MONOKAKIDO_BUNDLE};
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2_app_kit::{
        NSRunningApplication, NSView, NSWindow, NSWorkspace, NSWorkspaceOpenConfiguration,
    };
    use objc2_foundation::{
        NSArray, NSAttributedString, NSError, NSPoint, NSRange, NSString, NSURL,
    };
    use std::sync::mpsc;

    pub struct Mac {
        /// The window's NSWindow; null where no window shows the definition.
        pub ns_window: *mut std::ffi::c_void,
        /// Receives whether 辞書 by 物書堂 launched.
        pub launched: Option<mpsc::Receiver<Result<(), String>>>,
    }

    impl Outside for Mac {
        fn monokakido(&self) -> Option<String> {
            let workspace = NSWorkspace::sharedWorkspace();
            workspace
                .URLForApplicationWithBundleIdentifier(&NSString::from_str(MONOKAKIDO_BUNDLE))
                .and_then(|url| url.path())
                .map(|path| path.to_string())
        }

        fn open_with(&mut self, app: &str, url: &str) -> Result<(), String> {
            let target = NSURL::URLWithString(&NSString::from_str(url))
                .ok_or_else(|| "error[A13019]: 辞書 by 物書堂の URL を作れません".to_owned())?;
            let app = NSURL::fileURLWithPath(&NSString::from_str(app));
            let (tx, rx) = mpsc::channel();
            self.launched = Some(rx);
            let done = RcBlock::new(
                move |_app: *mut NSRunningApplication, error: *mut NSError| {
                    // SAFETY: the error is null or an NSError that lives during the call
                    let failed =
                        unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string());
                    let _ = tx.send(failed.map_or(Ok(()), Err));
                },
            );
            NSWorkspace::sharedWorkspace()
                .openURLs_withApplicationAtURL_configuration_completionHandler(
                    &NSArray::from_retained_slice(&[target]),
                    &app,
                    &NSWorkspaceOpenConfiguration::configuration(),
                    Some(&done),
                );
            Ok(())
        }

        fn system_unavailable(&self) -> Option<String> {
            self.ns_window
                .is_null()
                .then(|| "error[A13017]: 辞書を表示するウィンドウがありません".to_owned())
        }

        fn show_definition(
            &mut self,
            word: &str,
            utf16_len: usize,
            at: Point,
        ) -> Result<(), String> {
            // SAFETY: Tauri's ns_window is the window's NSWindow, alive while the window is
            let window: &NSWindow = unsafe { &*(self.ns_window as *const NSWindow) };
            let view: Retained<NSView> = window.contentView().ok_or_else(|| {
                "error[A13018]: 辞書を表示するウィンドウに中身がありません".to_owned()
            })?;
            let height = view.bounds().size.height;
            // the webview fills the content view; its y runs down, the view's up unless flipped
            let origin = NSPoint::new(
                at.x,
                if view.isFlipped() {
                    at.y
                } else {
                    height - at.y
                },
            );
            let text = NSAttributedString::from_nsstring(&NSString::from_str(word));
            let provider = RcBlock::new(move |_range: NSRange| origin);
            // SAFETY: no options are passed, and the block lives during the call
            unsafe {
                view.showDefinitionForAttributedString_range_options_baselineOriginProvider(
                    Some(&text),
                    NSRange::new(0, utf16_len),
                    None,
                    Some(&provider),
                );
            }
            Ok(())
        }
    }
}

#[cfg(test)]
#[path = "dictionary_tests.rs"]
mod tests;
