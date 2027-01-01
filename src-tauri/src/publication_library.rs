#![allow(dead_code)]
//! Publication library: 6 purposes / 11 bundled sample books, Emet recipes
//! (Golem root ADR 0669), one-click typesetting & panini proofreading,
//! official CI export (Golem root ADR 0677), publication profile resolution
//! (Golem root ADR 0664), and verified atomic resource switching (ADR 0247).

use crate::{messages, sha256};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

#[cfg(test)]
mod tests;

const PANINI_VERSION: &str = "0.2.0";
const GOLEM_VERSION: &str = "0.9.0";
const KTAV_VERSION: &str = "0.5.0";
const EMET_VERSION: &str = "0.4.0";

/// The body font of the sample books: Noto Serif JP Regular, under the SIL Open Font
/// License 1.1 (docs/adr/0326). The paths are the same under `resources/sample-books/`
/// and in the project a sample book is copied to.
const BODY_FONT: &str = "fonts/NotoSerifJP-Regular.otf";
const BODY_FONT_SHA256: &str = "2c9a12dbd4f2408c4610c7ee84a108b62d7236c3775baed618c64d9cb44b2f04";
const BODY_FONT_LICENSE: &str = "fonts/LICENSE-NotoSerifJP.txt";
const BODY_FONT_LICENSE_TEXT: &[u8] =
    include_bytes!("../resources/sample-books/fonts/LICENSE-NotoSerifJP.txt");

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FeatureKind {
    EmetFunction,
    EmetFilter,
    WasmPlugin,
    RegexPreset,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BundleFeature {
    pub kind: FeatureKind,
    pub id: String,
    pub name: String,
    pub description: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bundle {
    pub id: String,
    pub version: String,
    pub purpose: String,
    pub title: String,
    pub subtitle: String,
    pub description: String,
    pub disclaimer: Option<String>,
    pub tools: BTreeMap<String, String>,
    pub abi: BTreeMap<String, u64>,
    pub files: BTreeMap<String, String>,
    pub license: String,
    pub license_source: String,
    pub permissions: Vec<String>,
    pub features: Vec<BundleFeature>,
    pub sample_highlights: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecipeAvailability {
    Bundled,
    Available,
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EmetRecipe {
    pub id: String,
    pub purpose: String,
    pub version: String,
    pub source: String,
    pub requires: Vec<String>,
    pub license: String,
    pub permissions: Vec<String>,
    pub files: BTreeMap<String, String>,
    pub availability: RecipeAvailability,
    pub unavailable_reason: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Selection {
    pub label: Option<String>,
    pub series: Option<String>,
    pub book: Option<String>,
    pub role: Option<String>,
    pub author: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Lint {
    Inherit,
    Select { id: String, version: String },
    Off,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProfileLayer {
    Label,
    Series,
    Book,
    Role,
    Author,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProfileConfig {
    pub kind: ProfileLayer,
    pub locked: Vec<String>,
    pub trim: Option<[String; 2]>,
    pub style: Option<String>,
    pub fonts: Option<BTreeMap<String, String>>,
    pub preflight: Option<String>,
    pub lint: Option<Lint>,
    pub extensions: Option<Vec<String>>,
    pub regex: Option<BTreeMap<String, Vec<String>>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedField<T> {
    pub value: T,
    pub origin: Vec<String>,
    pub locked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FieldDiff {
    pub key: String,
    pub before: String,
    pub after: String,
    pub origin: Vec<String>,
    pub locked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedProfile {
    pub selection: Selection,
    pub trim: ResolvedField<[String; 2]>,
    pub style: ResolvedField<String>,
    pub fonts: ResolvedField<BTreeMap<String, String>>,
    pub preflight: ResolvedField<String>,
    pub lint: ResolvedField<Lint>,
    pub extensions: ResolvedField<Vec<String>>,
    pub regex: ResolvedField<BTreeMap<String, Vec<String>>>,
    pub missing_fonts: Vec<String>,
    pub unrunnable_extensions: Vec<String>,
    pub diff_from_previous: Vec<FieldDiff>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DistributionImage {
    pub repository: String,
    pub tag: String,
    pub digest: String,
    pub suite_sha256: String,
    pub samples: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CiExportPlan {
    pub docker_sh: String,
    pub docker_powershell: String,
    pub workflow_yaml: String,
    pub workflow_exists: bool,
    pub bundled_resources: Vec<String>,
    pub license: String,
    pub lock_files: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrialStatus {
    Unrun,
    Failed,
    PassedZero,
    PassedWithDiagnostics,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrialDiagnostic {
    pub file: String,
    pub line: usize,
    pub code: String,
    pub message: String,
    pub severity: String,
    pub resolved: bool,
}

/// The stage of a trial that failed (docs/adr/0326).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrialStage {
    Build,
    Panini,
}

/// A failed stage with the text of the tool that failed (docs/adr/0326).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrialFailure {
    pub stage: TrialStage,
    pub message: String,
}

/// What `golem preflight` found (docs/adr/0326). `Unrun` has a message when the preflight
/// was tried and gave no result, and none when there was no typeset book to check.
/// `Passed` says whether PDF/X-4 was checked (docs/adr/0335).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Preflight {
    Unrun { message: Option<String> },
    Passed { pdf_x_checked: bool },
    Failed { message: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrialResult {
    #[serde(serialize_with = "crate::web_path::one")]
    pub target_dir: PathBuf,
    pub build_ok: bool,
    pub preflight: Preflight,
    pub failures: Vec<TrialFailure>,
    pub status: TrialStatus,
    pub diagnostics: Vec<TrialDiagnostic>,
    pub spread_pages: Vec<String>,
    pub cleared_previous: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActiveBundleRef {
    pub id: String,
    pub version: String,
    pub lock_sha256: String,
    pub version_dir: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PublicationLock {
    version: u32,
    selection: BTreeMap<String, String>,
    origins: BTreeMap<String, Vec<String>>,
    files: BTreeMap<String, String>,
    suite_sha256: String,
    tools: BTreeMap<String, String>,
    abi: BTreeMap<String, u64>,
    extensions: Vec<String>,
}

pub trait TrialRunner {
    fn run_build(&self, project_dir: &Path) -> Result<Vec<String>, String>;
    fn run_panini(&self, project_dir: &Path) -> Result<Vec<TrialDiagnostic>, String>;
    fn run_preflight(&self, project_dir: &Path) -> Result<Preflight, String>;
}

struct SampleSpec {
    id: &'static str,
    purpose: &'static str,
    title: &'static str,
    subtitle: &'static str,
    description: &'static str,
    disclaimer: Option<&'static str>,
    trim: [&'static str; 2],
    writing_mode: &'static str,
    highlights: &'static [&'static str],
    chapter_body: &'static str,
}

// ADR 0189: no error texts of the screen in this item
const SAMPLES: &[SampleSpec] = &[
    SampleSpec {
        id: "tategumi-bungei",
        purpose: "縦組み文芸",
        title: "縦組み文芸",
        subtitle: "倍ダーシと縦中横",
        description: "四六判・縦組みの小説見本。倍ダーシと二桁数字の縦中横を含む。",
        disclaimer: None,
        trim: ["127mm", "188mm"],
        writing_mode: "vertical",
        highlights: &["倍ダーシ", "縦中横"],
        chapter_body: "# 第一章\n\n「それは――本当にそうなのか」と彼は言った。12年ぶりの再会だった。\nコンピューターの画面に光が灯る。\n",
    },
    SampleSpec {
        id: "tech-book",
        purpose: "技術書",
        title: "技術書",
        subtitle: "コードと表",
        description: "B5判・横組みの技術書見本。構文強調付きコードブロックと表を含む。",
        disclaimer: None,
        trim: ["182mm", "257mm"],
        writing_mode: "horizontal",
        highlights: &["コード", "表"],
        chapter_body: "# 第1章 環境構築\n\n```rust\nfn main() { println!(\"hello\"); }\n```\n\nコンピューター上で表とコードを確認する。\n",
    },
    SampleSpec {
        id: "shinsho",
        purpose: "新書",
        title: "新書",
        subtitle: "章扉と柱",
        description: "新書判・縦組みの見本。章扉と柱の設計を含む。",
        disclaimer: None,
        trim: ["103mm", "182mm"],
        writing_mode: "vertical",
        highlights: &["章扉", "柱"],
        chapter_body: "# 序章\n\n章扉と柱の配置を確かめる。\nコンピューターの普及と読書文化。\n",
    },
    SampleSpec {
        id: "academic-book",
        purpose: "学術書",
        title: "学術書",
        subtitle: "参照と索引",
        description: "A5判の学術書見本。相互参照と索引項目を含む。",
        disclaimer: None,
        trim: ["148mm", "210mm"],
        writing_mode: "horizontal",
        highlights: &["参照", "索引"],
        chapter_body: "# 第1章 理論的枠組み\n\n参照と索引の組版を確かめる。\nコンピューターによる解析手法。\n",
    },
    SampleSpec {
        id: "paper-humanities",
        purpose: "論文",
        title: "論文（人文系）",
        subtitle: "数式と文献",
        description: "人文系論文の見本。注記、数式と文献参照を含む。",
        disclaimer: None,
        trim: ["210mm", "297mm"],
        writing_mode: "horizontal",
        highlights: &["数式", "文献"],
        chapter_body: "# 序論\n\n数式 $E = mc^2$ と文献参照を確かめる。\nコンピューター支援研究の動向。\n",
    },
    SampleSpec {
        id: "paper-science-2col",
        purpose: "論文",
        title: "論文（理工系二段組）",
        subtitle: "数式と文献",
        description: "理工系二段組論文の見本。数式と文献参照を含む。",
        disclaimer: None,
        trim: ["210mm", "297mm"],
        writing_mode: "horizontal-2col",
        highlights: &["数式", "文献", "二段組"],
        chapter_body: "# 1. Introduction\n\n二段組と数式 $\\sum_{i=1}^n x_i$ と文献。\nコンピューター実験の結果を示す。\n",
    },
    SampleSpec {
        id: "paper-thesis",
        purpose: "論文",
        title: "論文（学位論文）",
        subtitle: "数式と文献",
        description: "学位論文の見本。長文構成、数式と文献一覧を含む。",
        disclaimer: None,
        trim: ["210mm", "297mm"],
        writing_mode: "horizontal",
        highlights: &["数式", "文献", "学位論文"],
        chapter_body: "# 第1章 研究背景\n\n数式と文献を備えた学位論文の見本。\nコンピューター処理の評価を行う。\n",
    },
    SampleSpec {
        id: "paper-proceedings-2col",
        purpose: "論文",
        title: "学会予稿（2段組）",
        subtitle: "段抜きの表題",
        description: "2段組の学会予稿見本。段抜きの表題と要旨を含む。",
        disclaimer: None,
        trim: ["210mm", "297mm"],
        writing_mode: "horizontal-2col",
        highlights: &["段抜きの表題", "2段組"],
        chapter_body: "# 段抜きの表題\n\n学会予稿の2段組レイアウトで段抜きの表題を試す。\nコンピューターの性能評価。\n",
    },
    SampleSpec {
        id: "paper-bulletin-vertical",
        purpose: "論文",
        title: "人文学・日本史紀要（縦組み）",
        subtitle: "縦組みの史料引用と注",
        description: "縦組みの人文学・日本史紀要見本。史料引用と割注・脚注を含む。",
        disclaimer: None,
        trim: ["182mm", "257mm"],
        writing_mode: "vertical",
        highlights: &["縦組みの史料引用", "注"],
        chapter_body: "# 史料の検討\n\n縦組みの史料引用と注の配置を確かめる。\nコンピューター目録との対照。\n",
    },
    SampleSpec {
        id: "paper-english-acl-ieee",
        purpose: "論文",
        title: "英語論文（ACL/IEEE風）",
        subtitle: "英文要旨と文献参照",
        description: "ACL/IEEE 風の英語二段組論文見本。英文要旨と文献参照を試せる。",
        disclaimer: Some("この見本は ACL/IEEE 風の組版・校正プロファイルの見本です。公式の投稿テンプレートではありません。"),
        trim: ["210mm", "297mm"],
        writing_mode: "horizontal-2col",
        highlights: &["Abstract", "英文要旨", "文献参照"],
        chapter_body: "# Abstract\n\nThis sample demonstrates an English two-column layout with citations.\nコンピューターの表記揺れ確認用の一文。\n",
    },
    SampleSpec {
        id: "exhibition-catalog",
        purpose: "図録",
        title: "図録",
        subtitle: "図版とキャプション",
        description: "展覧会図録の見本。図版配置とキャプション組版を含む。",
        disclaimer: None,
        trim: ["210mm", "280mm"],
        writing_mode: "horizontal",
        highlights: &["図版", "キャプション"],
        chapter_body: "# 作品解説\n\n図版とキャプションの組版を確かめる。\nコンピューターグラフィックスの黎明。\n",
    },
];

fn tools_map() -> BTreeMap<String, String> {
    BTreeMap::from([
        ("golem".into(), GOLEM_VERSION.into()),
        ("panini".into(), PANINI_VERSION.into()),
        ("ktav".into(), KTAV_VERSION.into()),
        ("emet".into(), EMET_VERSION.into()),
    ])
}

fn abi_map() -> BTreeMap<String, u64> {
    BTreeMap::from([("emet".into(), 1), ("golem_plugin".into(), 1)])
}

fn toml_string(value: &str) -> String {
    serde_json::to_string(value).expect("a Rust string serializes as a TOML basic string")
}

/// The files of a sample book but its font. Its preflight leaves PDF/X-4 out, because the
/// sample has no ICC profile of a real press (docs/adr/0331).
// ADR 0189: no error texts of the screen in this item
fn build_sample_files(spec: &SampleSpec) -> BTreeMap<String, Vec<u8>> {
    let language = if spec.id == "paper-english-acl-ieee" {
        "en"
    } else {
        "ja"
    };
    let manifest = format!(
        "chapters = [\"chapters/01.gm\"]\n\n[metadata]\nid = \"urn:aleph:sample:{}\"\ntitle = {}\nlanguage = \"{language}\"\ndate = 2026-01-01\n\n[targets.html]\n\n[targets.text]\nvariants = [\"horizontal\"]\n\n[source]\nparagraph-separator = \"line\"\n",
        spec.id,
        toml_string(spec.title),
    );
    let (binding, writing_mode, grid) = match spec.writing_mode {
        "vertical" => (
            "right",
            "vertical",
            "font-size = \"12.5Q\"\ncharacters = 38\nlines = 16\nline-pitch = \"20H\"\ncolumns = 1\nposition = { top = \"14mm\", gutter = \"14mm\" }",
        ),
        "horizontal-2col" => (
            "left",
            "horizontal",
            "font-size = \"10pt\"\ncharacters = 24\nlines = 36\nline-pitch = \"16pt\"\ncolumns = 2\ncolumn-gap = \"6mm\"\nposition = { top = \"20mm\", gutter = \"18mm\" }",
        ),
        _ => (
            "left",
            "horizontal",
            "font-size = \"10pt\"\ncharacters = 32\nlines = 28\nline-pitch = \"16pt\"\ncolumns = 1\nposition = { top = \"18mm\", gutter = \"16mm\" }",
        ),
    };
    let style = format!(
        "[page]\nsize = {{ width = \"{}\", height = \"{}\" }}\nbinding = \"{binding}\"\nwriting-mode = \"{writing_mode}\"\nbleed = \"3mm\"\n\n[page.grid]\n{grid}\n\n[masters.body]\nfolio = {{ position = \"bottom-outside\", format = \"{{n}}\" }}\n\n[fonts.body]\nja = \"{BODY_FONT}\"\n",
        spec.trim[0], spec.trim[1],
    );
    let preflight_base = if spec.purpose == "論文" {
        "basic"
    } else {
        "print"
    };
    let preflight = format!(
        "# PDF/X-4 で入稿する本では、style.toml の [color] に intent（印刷所が指定する\n# ICC プロファイル）を書き、based-on を \"print\" にして、[pdf-x] の表を消す。\nbased-on = \"{preflight_base}\"\n\n[pdf-x]\nseverity = \"off\"\n\n[overfull-lines]\nseverity = \"error\"\n"
    );
    let panini_lint = "lang = \"ja\"\nprofile = \"publication-default\"\n".to_owned();
    let publication = format!(
        "version = 1\n[selection]\nbook = \"{}\"\n[profiles.\"{}\"]\nkind = \"book\"\nstyle = \"style.toml\"\npreflight = \"preflight.toml\"\n",
        spec.id, spec.id
    );
    let suite_lock = format!(
        "version = 1\n[tools]\ngolem = \"{GOLEM_VERSION}\"\npanini = \"{PANINI_VERSION}\"\nktav = \"{KTAV_VERSION}\"\nemet = \"{EMET_VERSION}\"\n"
    );
    let ktav_recipe = "family = \"AlephSampleSerif\"\nweights = [400, 700]\n".to_owned();

    BTreeMap::from([
        ("manifest.toml".into(), manifest.into_bytes()),
        ("style.toml".into(), style.into_bytes()),
        ("preflight.toml".into(), preflight.into_bytes()),
        ("panini-lint.toml".into(), panini_lint.into_bytes()),
        ("publication.toml".into(), publication.into_bytes()),
        ("suite.lock.toml".into(), suite_lock.into_bytes()),
        (
            "recipes/ktav-composite.toml".into(),
            ktav_recipe.into_bytes(),
        ),
        (
            "chapters/01.gm".into(),
            spec.chapter_body.as_bytes().to_vec(),
        ),
        (BODY_FONT_LICENSE.into(), BODY_FONT_LICENSE_TEXT.to_vec()),
    ])
}

// ADR 0189: no error texts of the screen in this item
fn default_features(spec: &SampleSpec) -> Vec<BundleFeature> {
    vec![
        BundleFeature {
            kind: FeatureKind::EmetFunction,
            id: "numbers".into(),
            name: "numbers.emet".into(),
            description: format!("{} 向けの数値・漢数字整形関数", spec.purpose),
            enabled: true,
        },
        BundleFeature {
            kind: FeatureKind::EmetFilter,
            id: "sugar-filter".into(),
            name: "糖衣構文フィルタ".into(),
            description: ".gm の糖衣構文を正規の要素へ展開する Emet フィルタ".into(),
            enabled: true,
        },
        BundleFeature {
            kind: FeatureKind::WasmPlugin,
            id: "layout-helper".into(),
            name: "組版補助 Wasm".into(),
            description: "用途別の見出し・注記レイアウト補助".into(),
            enabled: false,
        },
        BundleFeature {
            kind: FeatureKind::RegexPreset,
            id: "punctuation-preset".into(),
            name: "約物・表記プリセット".into(),
            description: "段落スタイルごとの約物・表記正規表現プリセット".into(),
            enabled: true,
        },
    ]
}

fn bundle_from_spec(spec: &SampleSpec) -> Bundle {
    let raw_files = build_sample_files(spec);
    let files = raw_files
        .into_iter()
        .map(|(k, v)| (k, sha256::hex(&v)))
        .chain([(BODY_FONT.to_owned(), BODY_FONT_SHA256.to_owned())])
        .collect();
    Bundle {
        id: spec.id.into(),
        version: "1.0.0".into(),
        purpose: spec.purpose.into(),
        title: spec.title.into(),
        subtitle: spec.subtitle.into(),
        description: spec.description.into(),
        disclaimer: spec.disclaimer.map(str::to_owned),
        tools: tools_map(),
        abi: abi_map(),
        files,
        license: "MIT".into(),
        license_source: "maintainer-verified-2026".into(),
        permissions: Vec::new(),
        features: default_features(spec),
        sample_highlights: spec.highlights.iter().map(|s| (*s).to_owned()).collect(),
    }
}

pub fn bundled_catalog() -> Vec<Bundle> {
    SAMPLES.iter().map(bundle_from_spec).collect()
}

/// A sample of the catalog that the catalog of the same build does not have.
fn unknown_sample(bundle_id: &str) -> String {
    messages::internal(&format!(
        "error[A21001]: 見本「{bundle_id}」が、同梱の見本にありません"
    ))
}

/// The bundled body font, checked against its SHA-256.
fn read_body_font(samples_dir: &Path) -> Result<Vec<u8>, String> {
    let broken = |cause: String| {
        messages::with_cause(
            "error[A21002]: 見本の本に使う同梱のフォントを読めませんでした。Aleph を入れ直してください",
            cause,
        )
    };
    let path = samples_dir.join(BODY_FONT);
    let bytes = fs::read(&path).map_err(|e| broken(format!("{}: {e}", path.display())))?;
    if sha256::hex(&bytes) == BODY_FONT_SHA256 {
        Ok(bytes)
    } else {
        Err(broken(format!(
            "error[A21003]: {} の SHA-256 が一致しません",
            path.display()
        )))
    }
}

/// The files of a sample book. `samples_dir` is the bundled `resources/sample-books/`,
/// which the body font is read from.
pub fn bundled_sample_files(
    bundle_id: &str,
    samples_dir: &Path,
) -> Result<BTreeMap<String, Vec<u8>>, String> {
    let spec = SAMPLES
        .iter()
        .find(|s| s.id == bundle_id)
        .ok_or_else(|| unknown_sample(bundle_id))?;
    let mut files = build_sample_files(spec);
    files.insert(BODY_FONT.into(), read_body_font(samples_dir)?);
    Ok(files)
}

// ADR 0189: no error texts of the screen in this item
pub fn bundled_recipes() -> Vec<EmetRecipe> {
    let numbers_bytes = b"fn format_kanji(n) { n }\n";
    let dates_bytes = b"fn format_wareki(y) { y }\n";
    let sugar_bytes = b"fn sugar_filter(node) { node }\n";
    vec![
        EmetRecipe {
            id: "numbers".into(),
            purpose: "縦組み文芸・技術書".into(),
            version: "1.0.0".into(),
            source: "extensions/numbers.emet".into(),
            requires: vec![],
            license: "MIT".into(),
            permissions: vec![],
            files: BTreeMap::from([("extensions/numbers.emet".into(), sha256::hex(numbers_bytes))]),
            availability: RecipeAvailability::Bundled,
            unavailable_reason: None,
        },
        EmetRecipe {
            id: "dates".into(),
            purpose: "新書・学術書".into(),
            version: "1.0.0".into(),
            source: "extensions/dates.emet".into(),
            requires: vec!["numbers".into()],
            license: "MIT".into(),
            permissions: vec![],
            files: BTreeMap::from([("extensions/dates.emet".into(), sha256::hex(dates_bytes))]),
            availability: RecipeAvailability::Bundled,
            unavailable_reason: None,
        },
        EmetRecipe {
            id: "sugar-units".into(),
            purpose: "論文・図録".into(),
            version: "1.0.0".into(),
            source: "extensions/sugar-units.emet".into(),
            requires: vec![],
            license: "MIT".into(),
            permissions: vec![],
            files: BTreeMap::from([(
                "extensions/sugar-units.emet".into(),
                sha256::hex(sugar_bytes),
            )]),
            availability: RecipeAvailability::Bundled,
            unavailable_reason: None,
        },
        EmetRecipe {
            id: "experimental-furigana".into(),
            purpose: "縦組み文芸".into(),
            version: "0.1.0".into(),
            source: "extensions/experimental-furigana.emet".into(),
            requires: vec![],
            license: "MIT".into(),
            permissions: vec!["emet.pure".into()],
            files: BTreeMap::new(),
            availability: RecipeAvailability::Unavailable,
            unavailable_reason: Some("追加配布の開始前は取得不可です。".into()),
        },
    ]
}

fn safe_relative_path(rel: &str) -> Result<PathBuf, String> {
    let path = Path::new(rel);
    if path.is_absolute() || rel.is_empty() {
        return Err(messages::internal(&format!(
            "error[A21004]: 見本の中のパスが正しくありません：{rel}"
        )));
    }
    for comp in path.components() {
        if !matches!(comp, Component::Normal(_)) {
            return Err(messages::internal(&format!(
                "error[A21005]: 見本の中のパスが、見本のフォルダの外を指しています：{rel}"
            )));
        }
    }
    Ok(path.to_path_buf())
}

// ADR 0189: no error texts of the screen in this item
fn collect_recipe_closure<'a>(
    catalog: &'a [EmetRecipe],
    id: &str,
    visiting: &mut BTreeSet<String>,
    visited: &mut BTreeSet<String>,
    order: &mut Vec<&'a EmetRecipe>,
) -> Result<(), String> {
    if visited.contains(id) {
        return Ok(());
    }
    if !visiting.insert(id.to_owned()) {
        return Err(format!("Emet レシピの依存が循環しています: {id}"));
    }
    let recipe = catalog
        .iter()
        .find(|r| r.id == id)
        .ok_or_else(|| format!("Emet レシピ「{id}」が目録にありません。"))?;
    if recipe.availability == RecipeAvailability::Unavailable {
        let reason = recipe
            .unavailable_reason
            .as_deref()
            .unwrap_or("未同梱のため取得不可です。");
        return Err(format!("{} は取得不可です: {reason}", recipe.id));
    }
    for dep in &recipe.requires {
        collect_recipe_closure(catalog, dep, visiting, visited, order)?;
    }
    visiting.remove(id);
    visited.insert(id.to_owned());
    order.push(recipe);
    Ok(())
}

// ADR 0189: no error texts of the screen in this item
pub fn fetch_recipe<F>(
    catalog: &[EmetRecipe],
    id: &str,
    fetcher: F,
    dest: &Path,
) -> Result<Vec<PathBuf>, String>
where
    F: Fn(&str) -> Result<BTreeMap<String, Vec<u8>>, String>,
{
    let mut visiting = BTreeSet::new();
    let mut visited = BTreeSet::new();
    let mut order = Vec::new();
    collect_recipe_closure(catalog, id, &mut visiting, &mut visited, &mut order)?;

    let mut verified_files: BTreeMap<PathBuf, Vec<u8>> = BTreeMap::new();
    for recipe in order {
        let downloaded = fetcher(&recipe.id)?;
        for (rel, expected_hex) in &recipe.files {
            let safe_rel = safe_relative_path(rel)?;
            let bytes = downloaded
                .get(rel)
                .ok_or_else(|| format!("取得結果に {rel} が含まれていません。"))?;
            let actual_hex = sha256::hex(bytes);
            if &actual_hex != expected_hex {
                return Err(format!(
                    "{rel} の SHA-256 が一致しません (期待: {expected_hex}, 実際: {actual_hex})。"
                ));
            }
            verified_files.insert(safe_rel, bytes.clone());
        }
    }

    let mut written = Vec::new();
    for (rel, bytes) in verified_files {
        let target = dest.join(&rel);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&target, &bytes).map_err(|e| e.to_string())?;
        written.push(target);
    }
    Ok(written)
}

/// A folder or a file of a sample that the disk did not take.
fn not_written(cause: impl std::fmt::Display) -> String {
    messages::with_cause("error[A21007]: 見本の本のファイルを書けませんでした。保存先に書けるかと空き容量を確かめてから、もう一度操作してください", cause)
}

fn write_verified_files(
    dest_dir: &Path,
    files: &BTreeMap<String, Vec<u8>>,
) -> Result<(Vec<PathBuf>, BTreeMap<String, String>), String> {
    let mut paths = Vec::new();
    let mut hashes = BTreeMap::new();
    for (rel, bytes) in files {
        let safe_rel = safe_relative_path(rel)?;
        let target = dest_dir.join(&safe_rel);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(not_written)?;
        }
        fs::write(&target, bytes).map_err(not_written)?;
        hashes.insert(rel.clone(), sha256::hex(bytes));
        paths.push(target);
    }
    Ok((paths, hashes))
}

fn build_publication_lock(
    bundle: &Bundle,
    file_hashes: BTreeMap<String, String>,
) -> PublicationLock {
    let suite_src = format!(
        "golem={};panini={};ktav={};emet={}",
        GOLEM_VERSION, PANINI_VERSION, KTAV_VERSION, EMET_VERSION
    );
    PublicationLock {
        version: 1,
        selection: BTreeMap::from([("book".into(), bundle.id.clone())]),
        origins: BTreeMap::from([
            ("style".into(), vec![format!("book:{}", bundle.id)]),
            ("preflight".into(), vec![format!("book:{}", bundle.id)]),
        ]),
        files: file_hashes,
        suite_sha256: sha256::hex(suite_src.as_bytes()),
        tools: bundle.tools.clone(),
        abi: bundle.abi.clone(),
        extensions: bundle
            .features
            .iter()
            .filter(|f| f.enabled)
            .map(|f| f.id.clone())
            .collect(),
    }
}

pub fn open_sample_book(
    bundle_id: &str,
    dest_dir: &Path,
    samples_dir: &Path,
) -> Result<Vec<PathBuf>, String> {
    let bundle = bundled_catalog()
        .into_iter()
        .find(|b| b.id == bundle_id)
        .ok_or_else(|| unknown_sample(bundle_id))?;
    let files = bundled_sample_files(bundle_id, samples_dir)?;
    let (mut paths, hashes) = write_verified_files(dest_dir, &files)?;
    let lock = build_publication_lock(&bundle, hashes);
    let lock_path = dest_dir.join("publication.lock.json");
    let json = serde_json::to_string_pretty(&lock).map_err(not_written)?;
    fs::write(&lock_path, json).map_err(not_written)?;
    paths.push(lock_path);
    Ok(paths)
}

pub fn run_one_click_trial(
    bundle_id: &str,
    dest_dir: &Path,
    samples_dir: &Path,
    runner: &dyn TrialRunner,
) -> Result<TrialResult, String> {
    open_sample_book(bundle_id, dest_dir, samples_dir)?;
    execute_trial(dest_dir, None, runner)
}

pub fn recheck_trial(
    dest_dir: &Path,
    previous: &TrialResult,
    runner: &dyn TrialRunner,
) -> Result<TrialResult, String> {
    execute_trial(dest_dir, Some(previous), runner)
}

fn execute_trial(
    dest_dir: &Path,
    previous: Option<&TrialResult>,
    runner: &dyn TrialRunner,
) -> Result<TrialResult, String> {
    let build_res = runner.run_build(dest_dir);
    let panini_res = runner.run_panini(dest_dir);
    let build_ok = build_res.is_ok();
    let preflight = if build_ok {
        runner
            .run_preflight(dest_dir)
            .unwrap_or_else(|message| Preflight::Unrun {
                message: Some(message),
            })
    } else {
        Preflight::Unrun { message: None }
    };

    let failures: Vec<TrialFailure> = [
        (TrialStage::Build, build_res.as_ref().err()),
        (TrialStage::Panini, panini_res.as_ref().err()),
    ]
    .into_iter()
    .filter_map(|(stage, message)| {
        message
            .cloned()
            .map(|message| TrialFailure { stage, message })
    })
    .collect();
    let spread_pages = build_res.unwrap_or_default();
    let current_diags = panini_res.unwrap_or_default();

    if !failures.is_empty() {
        return Ok(TrialResult {
            target_dir: dest_dir.to_path_buf(),
            build_ok,
            preflight,
            failures,
            status: TrialStatus::Failed,
            diagnostics: current_diags,
            spread_pages,
            cleared_previous: previous.is_some(),
        });
    }

    let mut diagnostics = current_diags.clone();
    if let Some(prev) = previous {
        for old in &prev.diagnostics {
            let still_present = current_diags
                .iter()
                .any(|d| d.file == old.file && d.line == old.line && d.code == old.code);
            if !still_present {
                let mut resolved = old.clone();
                resolved.resolved = true;
                diagnostics.push(resolved);
            }
        }
    }

    let status = if current_diags.is_empty() {
        TrialStatus::PassedZero
    } else {
        TrialStatus::PassedWithDiagnostics
    };

    Ok(TrialResult {
        target_dir: dest_dir.to_path_buf(),
        build_ok,
        preflight,
        failures: Vec::new(),
        status,
        diagnostics,
        spread_pages,
        cleared_previous: previous.is_some(),
    })
}

fn layer_prefix(layer: ProfileLayer, id: &str) -> String {
    let name = match layer {
        ProfileLayer::Label => "label",
        ProfileLayer::Series => "series",
        ProfileLayer::Book => "book",
        ProfileLayer::Role => "role",
        ProfileLayer::Author => "author",
    };
    format!("{name}:{id}")
}

// ADR 0189: no error texts of the screen in this item
fn apply_layer_field<T: PartialEq + Clone>(
    field: &mut ResolvedField<T>,
    next: Option<T>,
    key: &str,
    origin_label: &str,
    layer_locked: &[String],
) -> Result<(), String> {
    if let Some(val) = next {
        if field.locked && val != field.value {
            return Err(format!(
                "上位層で固定された項目「{key}」を {origin_label} で変更できません。"
            ));
        }
        field.value = val;
        field.origin = vec![origin_label.to_owned()];
    }
    if layer_locked.iter().any(|k| k == key) {
        field.locked = true;
    }
    Ok(())
}

// ADR 0189: no error texts of the screen in this item
pub fn resolve_profile(
    profiles: &BTreeMap<String, ProfileConfig>,
    selection: &Selection,
    previous: Option<&ResolvedProfile>,
    available_fonts: &[String],
    runnable_extensions: &[String],
) -> Result<ResolvedProfile, String> {
    let mut trim = ResolvedField {
        value: ["148mm".into(), "210mm".into()],
        origin: vec!["default".into()],
        locked: false,
    };
    let mut style = ResolvedField {
        value: "style.toml".into(),
        origin: vec!["default".into()],
        locked: false,
    };
    let mut fonts = ResolvedField {
        value: BTreeMap::new(),
        origin: vec!["default".into()],
        locked: false,
    };
    let mut preflight = ResolvedField {
        value: "preflight.toml".into(),
        origin: vec!["default".into()],
        locked: false,
    };
    let mut lint = ResolvedField {
        value: Lint::Inherit,
        origin: vec!["default".into()],
        locked: false,
    };
    let mut extensions = ResolvedField {
        value: Vec::new(),
        origin: vec!["default".into()],
        locked: false,
    };
    let mut regex = ResolvedField {
        value: BTreeMap::new(),
        origin: vec!["default".into()],
        locked: false,
    };

    let ordered_layers = [
        (ProfileLayer::Label, &selection.label),
        (ProfileLayer::Series, &selection.series),
        (ProfileLayer::Book, &selection.book),
        (ProfileLayer::Role, &selection.role),
        (ProfileLayer::Author, &selection.author),
    ];

    for (expected_kind, maybe_id) in ordered_layers {
        let Some(id) = maybe_id else {
            continue;
        };
        let cfg = profiles
            .get(id)
            .ok_or_else(|| format!("未定義のプロファイル「{id}」が指定されました。"))?;
        if cfg.kind != expected_kind {
            return Err(format!("プロファイル「{id}」の層が一致しません。"));
        }
        let origin = layer_prefix(expected_kind, id);
        apply_layer_field(&mut trim, cfg.trim.clone(), "trim", &origin, &cfg.locked)?;
        apply_layer_field(&mut style, cfg.style.clone(), "style", &origin, &cfg.locked)?;
        apply_layer_field(&mut fonts, cfg.fonts.clone(), "fonts", &origin, &cfg.locked)?;
        apply_layer_field(
            &mut preflight,
            cfg.preflight.clone(),
            "preflight",
            &origin,
            &cfg.locked,
        )?;
        apply_layer_field(&mut lint, cfg.lint.clone(), "lint", &origin, &cfg.locked)?;
        apply_layer_field(
            &mut extensions,
            cfg.extensions.clone(),
            "extensions",
            &origin,
            &cfg.locked,
        )?;
        apply_layer_field(&mut regex, cfg.regex.clone(), "regex", &origin, &cfg.locked)?;
    }

    let missing_fonts: Vec<String> = fonts
        .value
        .values()
        .filter(|font| !available_fonts.contains(font))
        .cloned()
        .collect();
    let unrunnable_extensions: Vec<String> = extensions
        .value
        .iter()
        .filter(|ext| !runnable_extensions.contains(ext))
        .cloned()
        .collect();

    let mut diff_from_previous = Vec::new();
    if let Some(prev) = previous {
        let mut push_diff =
            |key: &str, before: String, after: String, origin: &[String], locked: bool| {
                if before != after {
                    diff_from_previous.push(FieldDiff {
                        key: key.to_owned(),
                        before,
                        after,
                        origin: origin.to_vec(),
                        locked,
                    });
                }
            };
        push_diff(
            "trim",
            format!("{}x{}", prev.trim.value[0], prev.trim.value[1]),
            format!("{}x{}", trim.value[0], trim.value[1]),
            &trim.origin,
            trim.locked,
        );
        push_diff(
            "style",
            prev.style.value.clone(),
            style.value.clone(),
            &style.origin,
            style.locked,
        );
        push_diff(
            "preflight",
            prev.preflight.value.clone(),
            preflight.value.clone(),
            &preflight.origin,
            preflight.locked,
        );
        push_diff(
            "lint",
            format!("{:?}", prev.lint.value),
            format!("{:?}", lint.value),
            &lint.origin,
            lint.locked,
        );
    }

    Ok(ResolvedProfile {
        selection: selection.clone(),
        trim,
        style,
        fonts,
        preflight,
        lint,
        extensions,
        regex,
        missing_fonts,
        unrunnable_extensions,
        diff_from_previous,
    })
}

// ADR 0189: no error texts of the screen in this item
pub fn apply_lint_profile(
    profiles: &mut BTreeMap<String, ProfileConfig>,
    layer_id: &str,
    lint: Lint,
    panini_version: &str,
    supported_versions: &[&str],
) -> Result<(), String> {
    if !supported_versions.contains(&panini_version) {
        return Err(format!(
            "panini {panini_version} は選択した校正プロファイルを扱えないため適用を止めました。"
        ));
    }
    let target_kind = profiles
        .get(layer_id)
        .ok_or_else(|| format!("層「{layer_id}」が見つかりません。"))?
        .kind;
    let upper_locked = profiles
        .values()
        .any(|p| p.kind < target_kind && p.locked.iter().any(|k| k == "lint"));
    if upper_locked {
        return Err("上位層で固定された校正設定と競合するため保存できません。".into());
    }
    if let Some(cfg) = profiles.get_mut(layer_id) {
        cfg.lint = Some(lint);
    }
    Ok(())
}

fn active_ref_path(project_dir: &Path) -> PathBuf {
    project_dir.join(".aleph/publication/active.json")
}

fn atomic_write_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn active_bundle(project_dir: &Path) -> Option<ActiveBundleRef> {
    let raw = fs::read_to_string(active_ref_path(project_dir)).ok()?;
    serde_json::from_str(&raw).ok()
}

// ADR 0189: no error texts of the screen in this item
pub fn stage_and_switch_bundle(
    project_dir: &Path,
    bundle: &Bundle,
    files: &BTreeMap<String, Vec<u8>>,
    approved_golem_perms: &[String],
    confirm_license: bool,
) -> Result<ActiveBundleRef, String> {
    if bundle.license_source.trim().is_empty() || !confirm_license {
        return Err(format!(
            "利用条件の確認が必要です (対象: {}, 条件原文: {})。確認が終わるまで適用を保留します。",
            bundle.id, bundle.license
        ));
    }
    for perm in &bundle.permissions {
        if !approved_golem_perms.contains(perm) {
            return Err(format!(
                "Golem 拡張の実行許可「{perm}」が得られていないため適用を止めました。"
            ));
        }
    }

    let version_dir = project_dir
        .join(".aleph/publication/versions")
        .join(&bundle.id)
        .join(&bundle.version);
    let stage_dir = project_dir
        .join(".aleph/publication/staging")
        .join(format!("{}-{}", bundle.id, bundle.version));
    if stage_dir.exists() {
        let _ = fs::remove_dir_all(&stage_dir);
    }

    let mut verified_hashes = BTreeMap::new();
    for (rel, expected_hex) in &bundle.files {
        let safe_rel = safe_relative_path(rel)?;
        let bytes = files
            .get(rel)
            .ok_or_else(|| format!("必要なファイル {rel} がありません。"))?;
        let actual_hex = sha256::hex(bytes);
        if &actual_hex != expected_hex {
            let _ = fs::remove_dir_all(&stage_dir);
            return Err(format!("{rel} の SHA-256 検証に失敗しました。"));
        }
        let dst = stage_dir.join(&safe_rel);
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&dst, bytes).map_err(|e| e.to_string())?;
        verified_hashes.insert(rel.clone(), actual_hex);
    }

    let lock = build_publication_lock(bundle, verified_hashes);
    let lock_json = serde_json::to_string_pretty(&lock).map_err(|e| e.to_string())?;
    let lock_sha256 = sha256::hex(lock_json.as_bytes());
    fs::write(stage_dir.join("publication.lock.json"), &lock_json).map_err(|e| e.to_string())?;

    if version_dir.exists() {
        fs::remove_dir_all(&version_dir).map_err(|e| e.to_string())?;
    }
    if let Some(parent) = version_dir.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(&stage_dir, &version_dir).map_err(|e| e.to_string())?;

    let active_ref = ActiveBundleRef {
        id: bundle.id.clone(),
        version: bundle.version.clone(),
        lock_sha256,
        version_dir,
    };
    atomic_write_json(&active_ref_path(project_dir), &active_ref)?;
    Ok(active_ref)
}

// ADR 0189: no error texts of the screen in this item
pub fn restore_bundle_version(
    project_dir: &Path,
    bundle_id: &str,
    version: &str,
) -> Result<ActiveBundleRef, String> {
    let version_dir = project_dir
        .join(".aleph/publication/versions")
        .join(bundle_id)
        .join(version);
    let lock_path = version_dir.join("publication.lock.json");
    if !lock_path.exists() {
        return Err(format!(
            "版 {bundle_id}@{version} の固定結果が見つかりません。"
        ));
    }
    let lock_raw = fs::read_to_string(&lock_path).map_err(|e| e.to_string())?;
    let lock: PublicationLock = serde_json::from_str(&lock_raw).map_err(|e| e.to_string())?;
    for (rel, expected_hex) in &lock.files {
        let safe_rel = safe_relative_path(rel)?;
        let actual = sha256::file_hex(&version_dir.join(safe_rel)).map_err(|e| e.to_string())?;
        if &actual != expected_hex {
            return Err(format!("復元対象の {rel} の SHA-256 が一致しません。"));
        }
    }
    let lock_sha256 = sha256::hex(lock_raw.as_bytes());
    let active_ref = ActiveBundleRef {
        id: bundle_id.to_owned(),
        version: version.to_owned(),
        lock_sha256,
        version_dir,
    };
    atomic_write_json(&active_ref_path(project_dir), &active_ref)?;
    Ok(active_ref)
}

pub fn plan_ci_export(
    project_dir: &Path,
    image: Option<&DistributionImage>,
    _selected_files: &[String],
) -> Result<CiExportPlan, String> {
    let img = image.ok_or_else(|| {
        "error[A21008]: 配布目録（公式 Docker イメージ）が未設定のため CI への書き出しを止めました。組版と校正はそのまま続けられます。"
            .to_owned()
    })?;
    let full_image = format!("{}@{}", img.repository, img.digest);
    let docker_sh = format!(
        "docker run --rm --network none --read-only --tmpfs /tmp \\\n  --user \"$(id -u):$(id -g)\" \\\n  --mount \"type=bind,src=$INPUT,dst=/book,readonly\" \\\n  --mount \"type=bind,src=$OUTPUT,dst=/out\" \"{full_image}\""
    );
    let docker_powershell = format!(
        "docker run --rm --network none --read-only --tmpfs /tmp `\n  --mount \"type=bind,src=$BookDir,dst=/book,readonly\" `\n  --mount \"type=bind,src=$OutputDir,dst=/out\" \"{full_image}\""
    );
    let workflow_yaml = format!(
        "name: publication\non:\n  push:\n  pull_request:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n  publication:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683\n        with:\n          persist-credentials: false\n      - name: Run publication suite\n        run: |\n          mkdir -p \"$RUNNER_TEMP/out\"\n          docker run --rm --network none --read-only --tmpfs /tmp \\\n            --user \"$(id -u):$(id -g)\" \\\n            --mount \"type=bind,src=$GITHUB_WORKSPACE,dst=/book,readonly\" \\\n            --mount \"type=bind,src=$RUNNER_TEMP/out,dst=/out\" \"{full_image}\"\n"
    );

    let mut lock_files = Vec::new();
    for name in ["publication.lock.json", "suite.lock.toml", "plugins.lock"] {
        if project_dir.join(name).exists() {
            lock_files.push(name.to_owned());
        }
    }
    let workflow_exists = project_dir
        .join(".github/workflows/publication.yml")
        .exists();

    Ok(CiExportPlan {
        docker_sh,
        docker_powershell,
        workflow_yaml,
        workflow_exists,
        bundled_resources: vec![
            "style.toml".into(),
            "preflight.toml".into(),
            "panini-lint.toml".into(),
        ],
        license: "MIT".into(),
        lock_files,
    })
}

// ADR 0189: no error texts of the screen in this item
pub fn write_ci_export(
    project_dir: &Path,
    plan: &CiExportPlan,
    selected_files: &[String],
    allow_overwrite_workflow: bool,
) -> Result<Vec<PathBuf>, String> {
    let mut written = Vec::new();
    for rel in selected_files {
        let safe_rel = safe_relative_path(rel)?;
        let target = project_dir.join(&safe_rel);
        if rel == ".github/workflows/publication.yml" {
            if target.exists() && !allow_overwrite_workflow {
                return Err(
                    "既存の .github/workflows/publication.yml があるため上書きを止めました。"
                        .into(),
                );
            }
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            fs::write(&target, &plan.workflow_yaml).map_err(|e| e.to_string())?;
            written.push(target);
        } else if rel == "publication-docker.sh" {
            fs::write(&target, format!("#!/bin/sh\n{}\n", plan.docker_sh))
                .map_err(|e| e.to_string())?;
            written.push(target);
        } else if rel == "publication-docker.ps1" {
            fs::write(&target, format!("{}\n", plan.docker_powershell))
                .map_err(|e| e.to_string())?;
            written.push(target);
        }
    }
    Ok(written)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SampleOpenResult {
    #[serde(serialize_with = "crate::web_path::one")]
    pub dest_dir: PathBuf,
    #[serde(serialize_with = "crate::web_path::many")]
    pub files: Vec<PathBuf>,
}

pub fn trial_root_dir() -> PathBuf {
    std::env::temp_dir().join("aleph-publication-trials")
}

pub fn create_unique_trial_dir(bundle_id: &str) -> Result<PathBuf, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    let safe_id = safe_relative_path(bundle_id)?;
    if safe_id.components().count() != 1 {
        return Err(messages::internal(&format!(
            "error[A21006]: 見本の ID が正しくありません：{bundle_id}"
        )));
    }
    let root = trial_root_dir();
    fs::create_dir_all(&root).map_err(not_written)?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = root.join(format!(
        "{}-{}-{nanos}-{seq}",
        bundle_id,
        std::process::id()
    ));
    fs::create_dir_all(&dir).map_err(not_written)?;
    Ok(dir)
}

pub fn validate_trial_dir(target_dir: &Path) -> Result<PathBuf, String> {
    let root = trial_root_dir();
    let canonical_root = root.canonicalize().map_err(|_| {
        "error[A21009]: 試行フォルダのルートが見つかりません。もう一度「組版と panini 校正を試す」を実行してください。"
            .to_owned()
    })?;
    let canonical_target = target_dir.canonicalize().map_err(|_| {
        "error[A21010]: 試行フォルダが見つかりません。もう一度「組版と panini 校正を試す」を実行してください。"
            .to_owned()
    })?;
    if canonical_target == canonical_root || !canonical_target.starts_with(&canonical_root) {
        return Err("error[A21011]: 試行フォルダの外にあるため、検査できません。もう一度「組版と panini 校正を試す」を実行してください。".to_owned());
    }
    Ok(canonical_target)
}

pub fn utf16_offset_to_line(text: &str, utf16_offset: usize) -> usize {
    let mut line = 1usize;
    let mut pos = 0usize;
    for ch in text.chars() {
        if pos >= utf16_offset {
            break;
        }
        if ch == '\n' {
            line += 1;
        }
        pos += ch.len_utf16();
    }
    line
}

pub fn ensure_bundled_sample(bundle_id: &str) -> Result<(), String> {
    if bundled_catalog().iter().any(|b| b.id == bundle_id) {
        Ok(())
    } else {
        Err(unknown_sample(bundle_id))
    }
}

/// What golem wrote, from its standard error if it has any.
fn golem_text(out: &crate::process::Out) -> &str {
    match out.stderr.trim() {
        "" => out.stdout.trim(),
        text => text,
    }
}

pub fn format_golem_build_error(out: &crate::process::Out) -> String {
    match golem_text(out) {
        "" => format!(
            "error[A21012]: golem build が終了コード {} で失敗しました。",
            out.code
        ),
        detail => format!("error[A21013]: golem build に失敗しました: {detail}"),
    }
}

/// Whether `golem preflight` checks PDF/X-4 with the `preflight.toml` of `project_dir`: the
/// severity of `pdf-x`, or else the default of `based-on`. Settings that Aleph does not know or
/// cannot read count as not checked (docs/adr/0335).
pub fn pdf_x_checked(project_dir: &Path) -> bool {
    let text = match std::fs::read_to_string(project_dir.join("preflight.toml")) {
        Ok(text) => text,
        Err(e) => return e.kind() == std::io::ErrorKind::NotFound,
    };
    let Ok(rules) = text.parse::<toml::Table>() else {
        return false;
    };
    match rules.get("pdf-x").and_then(|rule| rule.get("severity")) {
        Some(severity) => severity.as_str() != Some("off"),
        None => rules
            .get("based-on")
            .is_none_or(|base| matches!(base.as_str(), Some("print" | "basic"))),
    }
}

/// The result of `golem preflight` from its exit code: 0 passed, 1 found errors, and any other
/// code gave no result (docs/adr/0326).
pub fn preflight_outcome(out: &crate::process::Out, pdf_x_checked: bool) -> Preflight {
    let message = match golem_text(out) {
        "" => format!(
            "error[A21014]: golem preflight が終了コード {} で終わりました",
            out.code
        ),
        text => text.to_owned(),
    };
    match out.code {
        0 => Preflight::Passed { pdf_x_checked },
        1 => Preflight::Failed { message },
        _ => Preflight::Unrun {
            message: Some(message),
        },
    }
}
