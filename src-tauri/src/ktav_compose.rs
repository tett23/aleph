//! ktav composite fonts in the shared library (ADR 0155).
use crate::ktav_library::{unmade_in_library, unopened_library};
use crate::messages::{internal, internal_with_cause, with_cause};
use crate::project_init::relative;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use std::io::{self, BufReader, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

fn hundred() -> f64 {
    100.0
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
pub(super) struct Adjustment {
    pub font: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub characters: Option<String>,
    #[serde(default = "hundred")]
    pub size: f64,
    #[serde(default)]
    pub baseline: f64,
    #[serde(default = "hundred")]
    pub vertical_scale: f64,
    #[serde(default = "hundred")]
    pub horizontal_scale: f64,
    #[serde(default)]
    pub scale_from_center: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
pub(super) struct Recipe {
    pub family: String,
    pub kanji: Adjustment,
    pub kana: Adjustment,
    pub fullwidth_punctuation: Adjustment,
    pub fullwidth_symbols: Adjustment,
    pub halfwidth_latin: Adjustment,
    pub halfwidth_digits: Adjustment,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emoji: Option<Adjustment>,
    #[serde(default)]
    pub special: Vec<Adjustment>,
}

const COMPOSITES: &str = "composites";

static STAGE: AtomicU64 = AtomicU64::new(0);

/// The text of a file ktav made in the stage that cannot be read.
fn unread_output(path: &Path, error: impl std::fmt::Display) -> String {
    with_cause(
        &format!(
            "ktav が作った {} を読めませんでした。もう一度「共有ライブラリに作成」を押してください",
            path.display()
        ),
        error,
    )
}

/// The text of a path that ktav cannot take as an argument (the same as ktav_library.rs).
fn not_utf8(path: &Path) -> String {
    format!(
        "{} は UTF-8 でない文字を含むため、ktav に渡せません。ファイルかフォルダの名前を変えてから、もう一度操作してください",
        path.display()
    )
}

/// The text of a saved composite that cannot be read for its recipe.
fn unread_composite(path: &Path, error: impl std::fmt::Display) -> String {
    with_cause(&format!("合成フォント {} を読めませんでした。フォルダがあるかを確かめてから、レシピを開きなおしてください", path.display()), error)
}

fn unread_composition(path: &Path, error: impl std::fmt::Display) -> String {
    with_cause(
        &format!(
            "合成フォントの出典情報 {} を読めませんでした。合成フォントを作りなおしてください",
            path.display()
        ),
        error,
    )
}

fn validate_adjustment(
    adjustment: &Adjustment,
    special: bool,
    center_allowed: bool,
) -> Result<(), String> {
    if adjustment.font.trim().is_empty() || adjustment.font.chars().any(char::is_control) {
        return Err("合成設定に、フォントが選ばれていない行があります。すべての文字種の行でフォントを選んでください".into());
    }
    if [
        adjustment.size,
        adjustment.vertical_scale,
        adjustment.horizontal_scale,
    ]
    .iter()
    .any(|value| !value.is_finite() || *value <= 0.0)
        || !adjustment.baseline.is_finite()
    {
        return Err("合成設定のサイズか比率が正の数値ではないか、ベースラインが数値ではありません。サイズと比率には正の数値を、ベースラインには数値を入力してください".into());
    }
    if adjustment.scale_from_center && (!center_allowed || adjustment.baseline != 0.0) {
        return Err("合成設定に「中央を基準に伸縮」を使えない行があります。中央を基準に伸縮できるのは、かなと特例文字でベースラインが 0 のときだけです。ベースラインを 0 にするか、「中央を基準に伸縮」を外してください".into());
    }
    if special {
        if adjustment.characters.as_deref().is_none_or(str::is_empty) {
            return Err(
                "合成設定に、対象文字が空の特例文字があります。特例文字の「対象文字」を入力してください".into(),
            );
        }
    } else if adjustment.characters.is_some() {
        return Err(internal("合成設定の文字種の行に特例文字が入っています"));
    }
    Ok(())
}

fn folder(recipe: &Recipe) -> Result<&str, String> {
    let family = recipe.family.trim();
    let path = Path::new(family);
    if family.is_empty()
        || family.starts_with('.')
        || family.chars().any(char::is_control)
        || family.contains('/')
        || family.contains('\\')
        || path.components().count() != 1
        || !matches!(path.components().next(), Some(Component::Normal(_)))
    {
        return Err("ファミリー名が空か、ピリオドで始まるか、スラッシュ、バックスラッシュ、制御文字を含むため、合成フォントのフォルダを作れません。ほかのファミリー名を入力してください".into());
    }
    for (adjustment, center_allowed) in [
        (&recipe.kanji, false),
        (&recipe.kana, true),
        (&recipe.fullwidth_punctuation, false),
        (&recipe.fullwidth_symbols, false),
        (&recipe.halfwidth_latin, false),
        (&recipe.halfwidth_digits, false),
    ] {
        validate_adjustment(adjustment, false, center_allowed)?;
    }
    if let Some(emoji) = &recipe.emoji {
        validate_adjustment(emoji, false, false)?;
    }
    for adjustment in &recipe.special {
        validate_adjustment(adjustment, true, true)?;
    }
    Ok(family)
}

struct Temporary {
    path: PathBuf,
    directory: bool,
}

impl Drop for Temporary {
    fn drop(&mut self) {
        if self.directory {
            let _ = fs::remove_dir_all(&self.path);
        } else {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn output(stage: &Path, result: &Value, recipe: &Recipe) -> Result<PathBuf, String> {
    let directory = relative::directory(stage).map_err(|error| unread_output(stage, error))?;
    let font = result
        .get("font")
        .and_then(Value::as_str)
        .map(Path::new)
        .ok_or("ktav の結果にフォントのパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    if font != stage.join("font.ttf") && font != stage.join("font.otf") {
        return Err("ktav が合成フォントを、指定した生成先の外に置きました。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    }
    let composition = result
        .get("composition")
        .and_then(Value::as_str)
        .map(Path::new)
        .ok_or("ktav の結果に出典情報のパスがありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    if composition != stage.join("composition.json") {
        return Err("ktav が出典情報を、指定した生成先の外に置きました。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    }
    for name in [font.file_name().unwrap(), OsStr::new("composition.json")] {
        let file = relative::open_entry(&directory, name)
            .map_err(|error| unread_output(&stage.join(name), error))?;
        if !file
            .metadata()
            .map_err(|error| unread_output(&stage.join(name), error))?
            .is_file()
        {
            return Err(format!(
                "ktav が作った {} が通常のファイルではありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
                stage.join(name).display()
            ));
        }
    }
    let notices = relative::open_dir(&directory, OsStr::new("notices"))
        .map_err(|error| unread_output(&stage.join("notices"), error))?;
    let mut count = 0;
    let mut valid = true;
    relative::names(&notices, |name| {
        count += 1;
        valid = relative::open_entry(&notices, name)
            .is_ok_and(|file| file.metadata().is_ok_and(|meta| meta.is_file()));
        valid
    })
    .map_err(|error| unread_output(&stage.join("notices"), error))?;
    if count == 0 || !valid {
        return Err("ktav が作ったライセンス文書のフォルダが空か、通常のファイルでない項目を含んでいます。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    }
    let saved: Value = serde_json::from_reader(
        relative::open_entry(&directory, OsStr::new("composition.json"))
            .map_err(|error| unread_output(&stage.join("composition.json"), error))?,
    )
    .map_err(|error| {
        with_cause(
            &format!(
                "ktav の出典情報 {} を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
                stage.join("composition.json").display()
            ),
            error,
        )
    })?;
    if saved.get("recipe")
        != Some(
            &serde_json::to_value(recipe).map_err(|error| {
                internal_with_cause("合成設定を JSON にできませんでした", error)
            })?,
        )
        || saved
            .get("preflight")
            .and_then(|value| value.get("fonts"))
            .and_then(Value::as_array)
            .is_none()
    {
        return Err("ktav の出典情報が、渡した合成設定と違います。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    }
    let documented = saved
        .get("notices")
        .and_then(Value::as_object)
        .ok_or("ktav の出典情報にライセンス文書がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    if documented.is_empty() {
        return Err("ktav の出典情報にライセンス文書がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    }
    for path in documented.values() {
        let path = path
            .as_str()
            .ok_or("ktav の出典情報のライセンス文書のパスを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
        let relative_path = Path::new(path);
        if relative_path.parent() != Some(Path::new("notices")) {
            return Err("ktav の出典情報のライセンス文書のパスを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
        }
        let name = relative_path
            .file_name()
            .ok_or("ktav の出典情報のライセンス文書のパスを読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
        if !relative::open_entry(&notices, name)
            .is_ok_and(|file| file.metadata().is_ok_and(|meta| meta.is_file()))
        {
            return Err(format!(
                "ktav の出典情報が挙げたライセンス文書 {} がありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください",
                stage.join(path).display()
            ));
        }
    }
    Ok(PathBuf::from(font.file_name().unwrap()))
}

fn compose_with(
    shared: &Path,
    recipe: &Recipe,
    run: impl FnOnce(&Path, &Path) -> Result<Value, String>,
) -> Result<PathBuf, String> {
    let name = folder(recipe)?;
    let fonts = crate::ktav_library::fonts_root(shared)?;
    let font_directory =
        relative::directory(&fonts).map_err(|error| unopened_library(&fonts, error))?;
    let category = OsStr::new(COMPOSITES);
    match relative::new_dir(&font_directory, category, 0o777) {
        Ok(()) => (),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(unmade_in_library(&fonts.join(category), error)),
    }
    let parent = relative::open_dir(&font_directory, category)
        .map_err(|error| unmade_in_library(&fonts.join(category), error))?;
    let root = fonts.join(category);
    let destination = root.join(name);
    if relative::entry_kind(&parent, OsStr::new(name)).is_ok() {
        return Err(format!(
            "共有ライブラリに同じ名前の合成フォント {} があります。ファミリー名を変えてから、もう一度「共有ライブラリに作成」を押してください",
            destination.display()
        ));
    }
    let state = crate::ktav_library::state_root(shared)?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| {
            with_cause(
                "Mac の時計の時刻を読めませんでした。システム設定で日付と時刻を確かめてから、もう一度「共有ライブラリに作成」を押してください",
                error,
            )
        })?
        .as_nanos();
    let serial = STAGE.fetch_add(1, Ordering::Relaxed);
    let stem = format!(".aleph-compose-{}-{nonce}-{serial}", std::process::id());
    let stage = state.join(&stem);
    if fs::symlink_metadata(&stage).is_ok() {
        return Err(format!(
            "ktav の作業フォルダ {} がすでにあります。その項目を消してから、もう一度「共有ライブラリに作成」を押してください",
            stage.display()
        ));
    }
    let recipe_path = state.join(format!("{stem}.toml"));
    let unwritten = |error: io::Error| {
        with_cause(&format!("合成設定のファイル {} を書けませんでした。共有ライブラリのフォルダに書く権限と空き容量を確かめてから、もう一度「共有ライブラリに作成」を押してください", recipe_path.display()), error)
    };
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&recipe_path)
        .map_err(unwritten)?;
    let _recipe_cleanup = Temporary {
        path: recipe_path.clone(),
        directory: false,
    };
    file.write_all(
        toml::to_string(recipe)
            .map_err(|error| internal_with_cause("合成設定を TOML にできませんでした", error))?
            .as_bytes(),
    )
    .map_err(unwritten)?;
    drop(file);
    let _stage_cleanup = Temporary {
        path: stage.clone(),
        directory: true,
    };
    let result = run(&recipe_path, &stage)?;
    let leaf = output(&stage, &result, recipe)?;
    crate::fsops::rename_without_replacing(&stage, &destination)
        .map_err(|error| {
            with_cause(&format!("合成フォントを {} に置けませんでした。共有ライブラリのフォルダに書く権限を確かめてから、もう一度「共有ライブラリに作成」を押してください", destination.display()), error)
        })?;
    Ok(destination.join(leaf))
}

/// Candidates for monochrome composition and for local-only Core Text preview.
fn emoji_candidates(face: &Value) -> (bool, bool) {
    let emoji = &face["emoji"];
    let compose = emoji["mapped"].as_u64().is_some_and(|count| count > 0)
        && emoji["outline"].as_u64().is_some_and(|count| count > 0)
        && emoji["color"].as_u64() == Some(0)
        // A color table can supply a color ligature even without a mapped color glyph.
        && face["color"].as_array().is_some_and(Vec::is_empty)
        && emoji["composable"]["accepted"].as_bool() == Some(true);
    let preview = emoji["local_preview_backend"].as_str() == Some("core-text");
    (compose, preview)
}

fn emoji_face(shared: &Path, ktav: &Path, id: &str) -> Result<Value, String> {
    let result = crate::ktav_library::run(
        shared,
        ktav,
        &["font".into(), "inspect".into(), "--".into(), id.into()],
    )?;
    if result["source"].as_str() != Some(id)
        || result["faces"]
            .as_array()
            .is_none_or(|faces| faces.len() != 1)
    {
        return Err("ktav の検査結果が、選んだ書体の一つのフェイスではありません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    }
    let face = &result["faces"][0];
    if face.get("emoji").is_none() {
        return Err("設定した ktav は絵文字の書体を検査できません。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください".into());
    }
    Ok(face.clone())
}

pub(super) fn emoji_search(
    shared: &Path,
    ktav: &Path,
    query: &str,
    source: crate::ktav_library::Source,
    preview: bool,
) -> Result<Vec<Value>, String> {
    if query.trim().is_empty() || (preview && !cfg!(target_os = "macos")) {
        return Ok(Vec::new());
    }
    let result = crate::ktav_library::search(shared, ktav, query.into(), source)?;
    let fonts = result["fonts"]
        .as_array()
        .ok_or("ktav の絵文字の検索結果を読み取れませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください")?;
    let mut candidates = Vec::new();
    let mut first_error = None;
    let mut inspected = false;
    for font in fonts {
        let Some(id) = font["id"].as_str() else {
            continue;
        };
        match emoji_face(shared, ktav, id) {
            Ok(face) => {
                inspected = true;
                let (compose, core_text) = emoji_candidates(&face);
                if if preview { core_text } else { compose } {
                    candidates.push(font.clone());
                }
            }
            Err(error) => {
                first_error.get_or_insert(error);
            }
        }
    }
    if let Some(error) = first_error.filter(|_| !inspected) {
        return Err(error);
    }
    Ok(candidates)
}

pub(super) fn render_emoji_preview(
    shared: &Path,
    ktav: &Path,
    id: &str,
    text: &str,
) -> Result<Vec<u8>, String> {
    if !cfg!(target_os = "macos") || !emoji_candidates(&emoji_face(shared, ktav, id)?).1 {
        return Err("この書体の絵文字の見本は、この Mac では描けません。「書体」でほかの書体を選んでください".into());
    }
    let scratch = tempfile::Builder::new()
        .prefix("aleph-emoji-preview-")
        .tempdir()
        .map_err(|error| {
            with_cause(
                "絵文字の見本を描く一時フォルダを作れませんでした。ディスクの空き容量を確かめてから、もう一度「描画」を押してください",
                error,
            )
        })?;
    let png = scratch.path().join("preview.png");
    let output = png.to_str().ok_or_else(|| {
        internal(&format!(
            "絵文字の見本を描く一時ファイル {} のパスが UTF-8 ではありません",
            png.display()
        ))
    })?;
    crate::ktav_library::run(
        shared,
        ktav,
        &[
            "font".into(),
            "render".into(),
            "--backend".into(),
            "core-text".into(),
            "--ppem".into(),
            "64".into(),
            format!("--text={text}"),
            "--output".into(),
            output.into(),
            "--".into(),
            id.into(),
        ],
    )?;
    fs::read(&png).map_err(|error| {
        with_cause(&format!("ktav が描いた絵文字の見本 {} を読めませんでした。設定の「Golem・shem・ktav・Sofel」で、ktav を新しい版にしてください", png.display()), error)
    })
}

pub(super) fn compose(shared: &Path, ktav: &Path, recipe: Recipe) -> Result<PathBuf, String> {
    if let Some(emoji) = &recipe.emoji {
        if !emoji_candidates(&emoji_face(shared, ktav, &emoji.font)?).0 {
            return Err(
                "選んだ絵文字の書体は、単色のアウトラインを持たないか、ktav が合成を許していないため、合成に使えません。「絵文字」の「合成用の単色書体」で、ほかの書体を選んでください".into(),
            );
        }
    }
    // ktav compose runs its license and source preflight before exporting.
    compose_with(shared, &recipe, |recipe_path, stage| {
        let recipe_path = recipe_path.to_str().ok_or_else(|| not_utf8(recipe_path))?;
        let stage = stage.to_str().ok_or_else(|| not_utf8(stage))?;
        crate::ktav_library::run(
            shared,
            ktav,
            &[
                "compose".into(),
                recipe_path.into(),
                "--to".into(),
                stage.into(),
            ],
        )
    })
}

/// Reads the saved recipe through the selected font's containing directory.
pub(super) fn inspect_recipe(shared: &Path, source: &Path) -> Result<Recipe, String> {
    let not_composite = || {
        internal(&format!(
            "共有ライブラリの合成フォントでない {} のレシピを読もうとしました",
            source.display()
        ))
    };
    let path = source.strip_prefix(shared).map_err(|_| not_composite())?;
    let parts: Vec<_> = path.components().collect();
    let [Component::Normal(fonts), Component::Normal(category), Component::Normal(family), Component::Normal(font)] =
        parts.as_slice()
    else {
        return Err(not_composite());
    };
    if *fonts != OsStr::new("fonts")
        || *category != OsStr::new(COMPOSITES)
        || (*font != OsStr::new("font.ttf") && *font != OsStr::new("font.otf"))
    {
        return Err(not_composite());
    }
    let unread = |error: io::Error| unread_composite(source, error);
    let shared = relative::directory(shared).map_err(unread)?;
    let fonts = relative::open_dir(&shared, fonts).map_err(unread)?;
    let category = relative::open_dir(&fonts, category).map_err(unread)?;
    let family = relative::open_dir(&category, family).map_err(unread)?;
    if relative::entry_kind(&family, font).map_err(unread)? != libc::S_IFREG {
        return Err(format!(
            "合成フォント {} が通常のファイルではありません。合成フォントを作りなおしてください",
            source.display()
        ));
    }

    let name = OsStr::new("composition.json");
    let composition = source.with_file_name(name);
    if relative::entry_kind(&family, name)
        .map_err(|error| unread_composition(&composition, error))?
        != libc::S_IFREG
    {
        return Err(irregular_composition(&composition));
    }
    let file = relative::open_entry(&family, name)
        .map_err(|error| unread_composition(&composition, error))?;
    if !file
        .metadata()
        .map_err(|error| unread_composition(&composition, error))?
        .is_file()
    {
        return Err(irregular_composition(&composition));
    }
    #[derive(Deserialize)]
    struct SavedComposition {
        recipe: Recipe,
    }
    serde_json::from_reader::<_, SavedComposition>(BufReader::new(file))
        .map(|saved| saved.recipe)
        .map_err(|error| {
            with_cause(&format!("合成フォントの出典情報 {} からレシピを読み取れませんでした。合成フォントを作りなおしてください", composition.display()), error)
        })
}

fn irregular_composition(path: &Path) -> String {
    format!(
        "合成フォントの出典情報 {} が通常のファイルではありません。合成フォントを作りなおしてください",
        path.display()
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    fn recipe() -> Recipe {
        serde_json::from_value(serde_json::json!({
            "family": "Example Composite", "kanji": {"font": "catalog:edition-a"},
            "kana": {"font": "catalog:edition-a", "size": 95, "scale-from-center": true},
            "fullwidth-punctuation": {"font": "catalog:edition-a"},
            "fullwidth-symbols": {"font": "catalog:edition-a"},
            "halfwidth-latin": {"font": "catalog:edition-a", "baseline": 2},
            "halfwidth-digits": {"font": "catalog:edition-a"},
            "special": [{"characters": "「」", "font": "catalog:edition-a", "horizontal-scale": 95}]
        }))
        .unwrap()
    }

    #[test]
    fn adr0155_i1_typed_recipe_uses_ktav_names_and_explicit_values() {
        let text = toml::to_string(&recipe()).unwrap();
        let parsed: toml::Table = toml::from_str(&text).unwrap();
        assert_eq!(parsed["kana"]["scale-from-center"].as_bool(), Some(true));
        assert_eq!(parsed["halfwidth-latin"]["baseline"].as_float(), Some(2.0));
        assert_eq!(parsed["special"][0]["characters"].as_str(), Some("「」"));
        assert_eq!(parsed["kanji"]["font"].as_str(), Some("catalog:edition-a"));
    }

    #[test]
    fn adr0155_i1_i2_adr0158_i1_publishes_into_composites_and_refuses_a_collision() {
        let shared = testdir::fresh("ktav-compose-output");
        let recipe = recipe();
        let target = compose_with(&shared, &recipe, |recipe_path, stage| {
            let text = fs::read_to_string(recipe_path).unwrap();
            let sent: toml::Table = toml::from_str(&text).unwrap();
            assert_eq!(sent["kana"]["size"].as_float(), Some(95.0));
            fs::create_dir(stage).unwrap();
            fs::create_dir(stage.join("notices")).unwrap();
            fs::write(stage.join("font.ttf"), b"font").unwrap();
            fs::write(stage.join("notices/LICENSE.txt"), b"license").unwrap();
            fs::write(stage.join("composition.json"), serde_json::to_vec(&serde_json::json!({
                "recipe": recipe, "preflight": {"fonts": [{"id": "catalog:edition-a"}]},
                "notices": {"digest": "notices/LICENSE.txt"}
            })).unwrap()).unwrap();
            Ok(serde_json::json!({ "font": stage.join("font.ttf"), "composition": stage.join("composition.json") }))
        }).unwrap();
        assert_eq!(
            target,
            shared.join("fonts/composites/Example Composite/font.ttf")
        );
        assert_eq!(fs::read(&target).unwrap(), b"font");
        assert_eq!(
            fs::read(target.parent().unwrap().join("notices/LICENSE.txt")).unwrap(),
            b"license"
        );
        assert!(compose_with(&shared, &recipe, |_, _| panic!(
            "existing folder must not be replaced"
        ))
        .is_err());
        assert!(fs::read(target.parent().unwrap().join("composition.json")).is_ok());
    }

    #[test]
    fn adr0155_i2_i3_rejects_escape_links_and_refused_output_without_publishing() {
        let shared = testdir::fresh("ktav-compose-invalid");
        let mut recipe = recipe();
        recipe.family = "../escape".into();
        assert!(compose_with(&shared, &recipe, |_, _| panic!("invalid family")).is_err());
        recipe.family = "Refused Composite".into();
        let failure = compose_with(&shared, &recipe, |_, stage| {
            fs::create_dir(stage).unwrap();
            fs::write(stage.join("partial.ttf"), b"partial").unwrap();
            Err("license refused".into())
        })
        .unwrap_err();
        assert!(failure.contains("license refused"));
        assert!(!shared.join("fonts/composites/Refused Composite").exists());
        assert!(fs::read_dir(shared.join(".ktav")).unwrap().next().is_none());
        #[cfg(unix)]
        {
            let outside = testdir::fresh("ktav-compose-outside");
            fs::remove_dir(shared.join("fonts/composites")).unwrap();
            std::os::unix::fs::symlink(&outside, shared.join("fonts/composites")).unwrap();
            assert!(compose_with(&shared, &recipe, |_, _| panic!("linked category")).is_err());
            assert!(fs::read_dir(&outside).unwrap().next().is_none());
        }
    }
    #[test]
    fn adr0158_i2_reads_only_the_recipe_for_the_selected_font() {
        let shared = testdir::fresh("ktav-read-recipe");
        let saved = recipe();
        let family = shared.join("fonts/composites/Saved Folder");
        fs::create_dir_all(&family).unwrap();
        let font = family.join("font.otf");
        fs::write(&font, b"font").unwrap();
        fs::write(family.join("other.otf"), b"another font").unwrap();
        fs::write(
            family.join("composition.json"),
            serde_json::to_vec(&serde_json::json!({ "recipe": saved, "notices": ["private"] }))
                .unwrap(),
        )
        .unwrap();
        let read = serde_json::to_value(inspect_recipe(&shared, &font).unwrap()).unwrap();
        assert_eq!(read, serde_json::to_value(&saved).unwrap());
        assert!(inspect_recipe(&shared, &family.join("other.otf")).is_err());
        assert!(inspect_recipe(&shared, &family.join("font.ttf")).is_err());
        assert!(inspect_recipe(&shared, &family.join("extra/font.otf")).is_err());
        fs::write(family.join("composition.json"), b"{}").unwrap();
        assert!(inspect_recipe(&shared, &font).is_err());
    }

    #[test]
    fn adr0158_i2_rejects_recipes_outside_composites_even_when_files_are_present() {
        let shared = testdir::fresh("ktav-outside-composites");
        for category in ["合成フォント", "regular"] {
            let family = shared.join("fonts").join(category).join("Example");
            fs::create_dir_all(&family).unwrap();
            let font = family.join("font.ttf");
            fs::write(&font, b"font").unwrap();
            fs::write(
                family.join("composition.json"),
                serde_json::to_vec(&serde_json::json!({ "recipe": recipe() })).unwrap(),
            )
            .unwrap();
            assert!(inspect_recipe(&shared, &font).is_err(), "{category}");
        }
    }

    #[test]
    fn adr0158_i2_does_not_open_symlinked_folders_or_recipe_files() {
        let shared = testdir::fresh("ktav-recipe-link");
        let outside = testdir::fresh("ktav-recipe-outside");
        let family = shared.join("fonts/composites/Name");
        fs::create_dir_all(&family).unwrap();
        let font = family.join("font.ttf");
        fs::write(&font, b"font").unwrap();
        fs::write(outside.join("font.ttf"), b"outside font").unwrap();
        let composition = outside.join("composition.json");
        fs::write(
            &composition,
            serde_json::to_vec(&serde_json::json!({ "recipe": recipe() })).unwrap(),
        )
        .unwrap();
        std::os::unix::fs::symlink(&composition, family.join("composition.json")).unwrap();
        std::os::unix::fs::symlink(&outside, shared.join("fonts/composites/Linked")).unwrap();
        assert!(inspect_recipe(&shared, &font).is_err());
        assert!(inspect_recipe(&shared, &shared.join("fonts/composites/Linked/font.ttf")).is_err());
        assert!(inspect_recipe(&shared, &outside.join("font.ttf")).is_err());
    }

    #[test]
    fn adr0189_i1_a_family_name_that_cannot_name_a_folder_says_what_to_enter() {
        let shared = testdir::fresh("adr0189-compose-family");
        let mut recipe = recipe();
        recipe.family = "../escape".into();
        let error = compose_with(&shared, &recipe, |_, _| panic!("invalid family")).unwrap_err();
        assert!(error.starts_with("ファミリー名が空か、"), "{error}");
        assert!(error.ends_with("ファミリー名を入力してください"), "{error}");
    }

    #[test]
    fn adr0189_i1_a_composite_of_the_same_name_says_to_change_the_family_name() {
        let shared = testdir::fresh("adr0189-compose-collision");
        fs::create_dir_all(shared.join("fonts/composites/Example Composite")).unwrap();
        let error = compose_with(&shared, &recipe(), |_, _| panic!("collision")).unwrap_err();
        assert!(error.contains("ファミリー名を変えてから"), "{error}");
        assert!(error.contains("「共有ライブラリに作成」"), "{error}");
    }

    #[test]
    fn adr0189_i1_ktav_output_outside_the_stage_says_to_update_ktav() {
        let shared = testdir::fresh("adr0189-compose-outside");
        let error = compose_with(&shared, &recipe(), |_, stage| {
            fs::create_dir(stage).unwrap();
            Ok(serde_json::json!({ "font": "/elsewhere/font.ttf", "composition": stage.join("composition.json") }))
        })
        .unwrap_err();
        assert!(error.contains("「Golem・shem・ktav・Sofel」"), "{error}");
        assert!(error.ends_with("ktav を新しい版にしてください"), "{error}");
    }

    #[test]
    fn adr0189_i2_an_unreadable_saved_recipe_puts_the_parse_error_after_alephs() {
        let shared = testdir::fresh("adr0189-compose-recipe");
        let family = shared.join("fonts/composites/Saved");
        fs::create_dir_all(&family).unwrap();
        let font = family.join("font.otf");
        fs::write(&font, b"font").unwrap();
        fs::write(family.join("composition.json"), b"{}").unwrap();
        let error = inspect_recipe(&shared, &font).unwrap_err();
        assert!(error.starts_with("合成フォントの出典情報 "), "{error}");
        assert!(
            error.contains("合成フォントを作りなおしてください（") && error.ends_with('）'),
            "{error}"
        );
    }

    #[test]
    fn adr0189_i3_a_recipe_asked_of_a_font_that_is_not_a_composite_asks_for_a_report() {
        let shared = testdir::fresh("adr0189-compose-not-composite");
        let error = inspect_recipe(&shared, &shared.join("fonts/regular/x/font.ttf")).unwrap_err();
        assert!(error.contains(crate::messages::INTERNAL_REPORT), "{error}");
    }
}

#[cfg(test)]
mod emoji_tests {
    use super::*;

    fn face(
        mapped: u32,
        outline: Option<u32>,
        color: Option<u32>,
        accepted: bool,
        preview: Option<&str>,
    ) -> Value {
        serde_json::json!({"color": [], "emoji": {
            "mapped": mapped, "outline": outline, "color": color,
            "composable": {"accepted": accepted}, "local_preview_backend": preview,
        }})
    }

    #[test]
    fn adr0268_i2_i3_keeps_color_preview_out_of_composition() {
        let apple = face(2, Some(0), Some(2), false, Some("core-text"));
        let mono = face(1, Some(1), Some(0), true, None);
        let color = face(1, Some(1), Some(1), true, None);
        let unmapped = face(0, Some(0), Some(0), true, None);
        let unknown = face(1, Some(1), None, true, None);
        let mut colored_ligatures = mono.clone();
        colored_ligatures["color"] = serde_json::json!(["COLR"]);
        let refused = face(1, Some(1), Some(0), false, None);
        assert_eq!(emoji_candidates(&apple), (false, true));
        assert_eq!(emoji_candidates(&mono), (true, false));
        for excluded in [
            &color,
            &unmapped,
            &unknown,
            &colored_ligatures,
            &refused,
            &Value::Null,
        ] {
            assert_eq!(emoji_candidates(excluded), (false, false));
        }
    }
}
