use super::*;
use crate::mdgm::Separator;
use std::fs;

/// The functions of an import that nothing stops, with what the writer is told when there is no result.
fn told<T>(result: Halted<T>) -> Result<T> {
    result.map_err(|halt| match halt {
        Halt::Error(error) => error,
        halt => format!("{halt:?}"),
    })
}

pub(super) fn preview_with_golem(
    golem: &Path,
    reach: &Reach,
    plan: Preparation,
    live: Option<String>,
) -> Result<ConversionPreview> {
    told(super::preview_with_golem(
        golem,
        reach,
        plan,
        live,
        &Stop::NEVER,
    ))
}

#[allow(clippy::too_many_arguments)]
pub(super) fn apply_with_golem(
    golem: &Path,
    reach: &Reach,
    plan: Preparation,
    roots: &[PathBuf],
    records: &Path,
    revision: &str,
    overwrite: bool,
    register_chapter: bool,
    live: Option<String>,
) -> Result<ConversionOutcome> {
    told(super::apply_with_golem(
        golem,
        reach,
        plan,
        roots,
        records,
        revision,
        overwrite,
        register_chapter,
        live,
        &Stop::NEVER,
    ))
}

fn real_golem() -> Option<PathBuf> {
    [
        PathBuf::from("/Users/tett23/.local/bin/golem"),
        PathBuf::from("golem"),
    ]
    .into_iter()
    .find(|candidate| {
        std::process::Command::new(candidate)
            .arg("--version")
            .output()
            .is_ok_and(|out| out.status.success())
    })
}

fn make_reach(root: &Path) -> Reach {
    Reach {
        roots: vec![root.to_path_buf()],
        ..Reach::default()
    }
}

#[test]
fn adr0116_i2_adr0066_i1_registration_preserves_manifest_layout() {
    let cases = [
        ("chapters = []\n", "chapters = [\"章.gm\"]\n"),
        ("chapters = [\n]\n", "chapters = [\n  \"章.gm\"\n]\n"),
        (
            "chapters = [\"a.gm\", \"b.gm\",]\n[metadata]\n",
            "chapters = [\"a.gm\", \"b.gm\", \"章.gm\"]\n[metadata]\n",
        ),
        (
            "chapters = [\n  \"a.gm\" # keep\n]\n",
            "chapters = [\n  \"a.gm\", # keep\n  \"章.gm\"\n]\n",
        ),
        (
            "chapters = [\n  \"a.gm\"]\n",
            "chapters = [\n  \"a.gm\", \"章.gm\"]\n",
        ),
        (
            "chapters = [\n  { file = \"a.gm\", paragraph-separator = \"line\" },\n]\n",
            "chapters = [\n  { file = \"a.gm\", paragraph-separator = \"line\" },\n  \"章.gm\"\n]\n",
        ),
        ("[metadata]\n", "chapters = [\"章.gm\"]\n[metadata]\n"),
        (
            "chapters = [\"a.gm\", [\"b1.gm\", \"b2.gm\"], \"c.gm\"]\n",
            "chapters = [\"a.gm\", [\"b1.gm\", \"b2.gm\"], \"c.gm\", \"章.gm\"]\n",
        ),
    ];
    for (source, expected) in cases {
        let (text, registered) = manifest::update(source, "章.gm", ChapterMode::Add).unwrap();
        assert_eq!(text, expected);
        assert!(registered);
        assert_eq!(
            manifest::update(&text, "章.gm", ChapterMode::Add)
                .unwrap()
                .0,
            expected
        );
    }
    assert_eq!(
        manifest::update("chapters = []", "a\"b.gm", ChapterMode::Add)
            .unwrap()
            .0,
        "chapters = [\"a\\\"b.gm\"]"
    );
}

#[test]
fn adr0116_i2_toggle_removes_nested_duplicates_and_preserves_other_items() {
    let source = "chapters = [\n  \"a.gm\",\n  [\"x.gm\", { file = \"x.gm\", paragraph-separator = \"line\" }],\n  { file = \"b.gm\", paragraph-separator = \"line\" },\n]\n";
    let (text, registered) = manifest::update(source, "x.gm", ChapterMode::Toggle).unwrap();
    assert_eq!(
        text,
        "chapters = [\n  \"a.gm\",\n  { file = \"b.gm\", paragraph-separator = \"line\" },\n]\n"
    );
    assert!(!registered);
    assert_eq!(
        manifest::update("chapters = [\"x.gm\",]\n", "x.gm", ChapterMode::Toggle)
            .unwrap()
            .0,
        "chapters = []\n"
    );
}

#[test]
fn adr0116_i2_separator_checks_the_chapter_before_source_defaults() {
    let manifest = "chapters = [\"a.gm\", [{ file = \"b.gm\", paragraph-separator = \"blank-line\" }]]\n[source]\nparagraph-separator = \"line\"\n";
    assert!(matches!(
        super::manifest::separator(manifest, "a.gm").unwrap(),
        Separator::Line
    ));
    assert!(matches!(
        super::manifest::separator(manifest, "b.gm").unwrap(),
        Separator::BlankLine
    ));
}

#[test]
fn adr0203_i1_guard_allows_only_exact_golem_import_forms() {
    let root = crate::fsops::testdir::fresh("adr0203_import_guard")
        .canonicalize()
        .unwrap();
    let reach = make_reach(&root);
    let source = root.join("a.tex");
    for format in [
        ImportFormat::Gfm,
        ImportFormat::Zenn,
        ImportFormat::Latex,
        ImportFormat::Tikz,
    ] {
        guard::allowed("golem", &format.args(&source, None), &root, &reach)
            .expect("exact import args allowed");
    }
    let rejected: [&[&str]; 5] = [
        &["import", "markdown", "/etc/passwd", "--output", "-"],
        &[
            "import",
            "markdown",
            "--dialect",
            "other",
            "-",
            "--output",
            "-",
        ],
        &["import", "latex", "-", "--output", "out.gm"],
        &["import", "tikz", "-", "--output", "-", "--figure-alt", "a"],
        &["import", "aozora", "-", "--output", "-"],
    ];
    for raw in rejected {
        let args: Vec<String> = raw.iter().map(|s| (*s).to_owned()).collect();
        assert!(
            guard::allowed("golem", &args, &root, &reach).is_err(),
            "expected guard rejection for {args:?}"
        );
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0061_i1_cli_output_matches_golem_import_byte_for_byte() {
    let Some(golem) = real_golem() else {
        return;
    };
    let root = crate::fsops::testdir::fresh("adr0061_i1_cli")
        .canonicalize()
        .unwrap();
    let reach = make_reach(&root);
    let roots = [root.clone()];

    let long_line = "![a".repeat(200);
    let cases: [(&str, ImportFormat, &str); 8] = [
        ("empty.md", ImportFormat::Gfm, ""),
        (
            "chapter.md",
            ImportFormat::Gfm,
            "# 見出し\n\n> 引用\n\n一段目\n二段目\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```rust\nfn main() {}\n```\n\n![alt](img.png)\n",
        ),
        (
            "ctrl.md",
            ImportFormat::Gfm,
            "前\u{0007}後\n",
        ),
        (
            "fence.md",
            ImportFormat::Gfm,
            "```rust\nfn open() {}\n",
        ),
        ("long.md", ImportFormat::Gfm, &long_line),
        (
            "zenn.md",
            ImportFormat::Zenn,
            "# Zenn\n\n:::message\n注意\n:::\n",
        ),
        (
            "chart.tex",
            ImportFormat::Tikz,
            "\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\\end{tikzpicture}\n",
        ),
        (
            "crlf.md",
            ImportFormat::Gfm,
            "# CRLF\r\n\r\n一行\r\n二行\r\n",
        ),
    ];

    for (name, format, input) in cases {
        let source = root.join(name);
        fs::write(&source, input).unwrap();
        let cli = process::run_input(&golem, &root, &format.args(&source, None), input).unwrap();
        assert_eq!(cli.code, 0, "{name} cli stderr={}", cli.stderr);
        let plan = prepare(&reach, &roots, &source, None, format, None).unwrap();
        let preview = preview_with_golem(&golem, &reach, plan, None).unwrap();
        assert_eq!(
            preview.gm.as_bytes(),
            cli.stdout.as_bytes(),
            "{name} output mismatch"
        );
        assert_eq!(preview.raw_stderr, cli.stderr, "{name} stderr mismatch");
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0061_i2_raw_preserves_unknown_spans_and_preamble_without_writing() {
    let Some(golem) = latex_golem() else {
        return;
    };
    let root = crate::fsops::testdir::fresh("adr0061_i2_raw")
        .canonicalize()
        .unwrap();
    let reach = make_reach(&root);
    let roots = [root.clone()];
    let manifest = root.join("manifest.toml");
    let source = root.join("paper.tex");
    let destination = root.join("paper.gm");
    let tex = "\\documentclass{article}\n\\begin{myenv}\nbar\n\\end{myenv}\n\\begin{document}\n同じ語\n\n\\unknowncmd{foo}\n\n同じ語\n\n\\unknowncmd{foo}\n\n同じ語\n\\end{document}\n";
    fs::write(&manifest, "chapters = []\n").unwrap();
    fs::write(&source, tex).unwrap();

    let plan = prepare(
        &reach,
        &roots,
        &source,
        Some(&root),
        ImportFormat::Latex,
        None,
    )
    .unwrap();
    let preview = preview_with_golem(&golem, &reach, plan, None).unwrap();

    assert!(!destination.exists(), "preview must not write .gm");
    assert_eq!(fs::read_to_string(&manifest).unwrap(), "chapters = []\n");
    // Golem reports the class instead of keeping its line (Golem root ADR 0835)
    assert!(preview
        .diagnostics
        .iter()
        .any(|d| d.snippet.as_deref() == Some("\\documentclass{article}")));
    assert!(preview.gm.contains("\\begin{myenv}\nbar\n\\end{myenv}"));
    assert!(preview.gm.contains("\\unknowncmd{foo}"));
    assert!(preview.diagnostics.iter().any(|d| d.is_preamble));
    assert!(preview
        .diagnostics
        .iter()
        .any(|d| d.is_unsupported && d.code == "G10100"));

    let unknown_outputs: Vec<usize> = preview
        .diagnostics
        .iter()
        .filter(|d| d.snippet.as_deref() == Some("\\unknowncmd{foo}"))
        .filter_map(|d| d.output_line)
        .collect();
    assert_eq!(unknown_outputs.len(), 2);
    assert!(
        unknown_outputs[0] < unknown_outputs[1],
        "duplicate unknown commands must map to distinct ordered output lines: {unknown_outputs:?}"
    );
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0061_i3_cancel_rejects_stale_plan_overwrite_and_missing_import_without_fallback() {
    let root = crate::fsops::testdir::fresh("adr0061_i3_cancel")
        .canonicalize()
        .unwrap();
    let reach = make_reach(&root);
    let roots = [root.clone()];
    let records = crate::fsops::testdir::fresh("conversion-records");
    let source = root.join("source.md");
    let destination = root.join("source.gm");
    let manifest = root.join("manifest.toml");
    fs::write(&source, "# ディスク\n").unwrap();
    fs::write(&manifest, "[source]\nparagraph-separator = \"line\"\n").unwrap();

    let fake_golem = crate::platform::testkit::fake_tool(&root, "fake-golem", "cat\n");
    let old_golem = crate::platform::testkit::fake_tool(
        &root,
        "old-golem",
        "echo '未知のコマンド: import' >&2\nexit 2\n",
    );

    // Old golem without `import` fails explicitly and does NOT write anything
    let plan = prepare(
        &reach,
        &roots,
        &source,
        Some(&root),
        ImportFormat::Gfm,
        None,
    )
    .unwrap();
    let err = preview_with_golem(&old_golem, &reach, plan, None).unwrap_err();
    assert!(err.contains("以前の変換器には切り替えません"), "{err}");
    assert!(!destination.exists());
    assert_eq!(
        fs::read_to_string(&manifest).unwrap(),
        "[source]\nparagraph-separator = \"line\"\n"
    );

    // Unsaved live text is previewed and bound into revision
    let plan = prepare(
        &reach,
        &roots,
        &source,
        Some(&root),
        ImportFormat::Gfm,
        None,
    )
    .unwrap();
    let preview = preview_with_golem(&fake_golem, &reach, plan, Some("# 編集中\n".into())).unwrap();
    assert_eq!(preview.gm, "# 編集中\n");

    // External change to destination invalidates revision
    fs::write(&destination, "# 他のエディタ\n").unwrap();
    let current = prepare(
        &reach,
        &roots,
        &source,
        Some(&root),
        ImportFormat::Gfm,
        None,
    )
    .unwrap();
    assert!(apply_with_golem(
        &fake_golem,
        &reach,
        current,
        &roots,
        &records,
        &preview.revision,
        true,
        true,
        Some("# 編集中\n".into()),
    )
    .is_err());
    assert_eq!(
        fs::read_to_string(&destination).unwrap(),
        "# 他のエディタ\n"
    );
    assert_eq!(
        fs::read_to_string(&manifest).unwrap(),
        "[source]\nparagraph-separator = \"line\"\n"
    );

    // Existing destination requires overwrite = true
    let plan = prepare(
        &reach,
        &roots,
        &source,
        Some(&root),
        ImportFormat::Gfm,
        None,
    )
    .unwrap();
    let preview = preview_with_golem(&fake_golem, &reach, plan, Some("# 編集中\n".into())).unwrap();
    let plan = prepare(
        &reach,
        &roots,
        &source,
        Some(&root),
        ImportFormat::Gfm,
        None,
    )
    .unwrap();
    assert!(apply_with_golem(
        &fake_golem,
        &reach,
        plan,
        &roots,
        &records,
        &preview.revision,
        false,
        false,
        Some("# 編集中\n".into()),
    )
    .is_err());

    // Live edit change after preview invalidates revision
    let plan = prepare(
        &reach,
        &roots,
        &source,
        Some(&root),
        ImportFormat::Gfm,
        None,
    )
    .unwrap();
    assert!(apply_with_golem(
        &fake_golem,
        &reach,
        plan,
        &roots,
        &records,
        &preview.revision,
        true,
        false,
        Some("# 変わった\n".into()),
    )
    .is_err());

    // External manifest change invalidates revision
    fs::write(
        &manifest,
        "[source]\nparagraph-separator = \"blank-line\"\n",
    )
    .unwrap();
    let plan = prepare(
        &reach,
        &roots,
        &source,
        Some(&root),
        ImportFormat::Gfm,
        None,
    )
    .unwrap();
    assert!(apply_with_golem(
        &fake_golem,
        &reach,
        plan,
        &roots,
        &records,
        &preview.revision,
        true,
        false,
        Some("# 編集中\n".into()),
    )
    .is_err());

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0339_i6_a_conversion_waits_for_no_other_aleph_and_leaves_no_record() {
    let root = crate::fsops::testdir::fresh("adr0339_i6_conversion")
        .canonicalize()
        .unwrap();
    let records = crate::fsops::testdir::fresh("conversion-records");
    let reach = make_reach(&root);
    let roots = [root.clone()];
    let source = root.join("source.md");
    let destination = root.join("source.gm");
    fs::write(&source, "# 新\n").unwrap();
    fs::write(&destination, "# 旧\n").unwrap();
    let golem = crate::platform::testkit::fake_tool(&root, "fake-golem", "cat\n");
    let prepared = || prepare(&reach, &roots, &source, None, ImportFormat::Gfm, None).unwrap();
    let revision = preview_with_golem(&golem, &reach, prepared(), None)
        .unwrap()
        .revision;
    let convert = || {
        apply_with_golem(
            &golem,
            &reach,
            prepared(),
            &roots,
            &records,
            &revision,
            true,
            false,
            None,
        )
    };

    let other = tree_move::lock_as_another(&records, &root);
    let error = convert().err().unwrap();
    assert!(
        error.contains("ワークスペースで移動を実行中です"),
        "{error}"
    );
    assert_eq!(fs::read_to_string(&destination).unwrap(), "# 旧\n");
    other.unlock().unwrap();

    convert().unwrap();
    assert_eq!(fs::read_to_string(&destination).unwrap(), "# 新\n");
    assert!(fs::read_dir(&records).unwrap().all(|entry| entry
        .unwrap()
        .path()
        .extension()
        .unwrap()
        == "lock"));
}

#[test]
fn adr0061_a1_project_separates_save_from_chapter_registration_for_all_formats() {
    let Some(golem) = real_golem() else {
        return;
    };
    let root = crate::fsops::testdir::fresh("adr0061_a1_project")
        .canonicalize()
        .unwrap();
    let reach = make_reach(&root);
    let roots = [root.clone()];
    let records = crate::fsops::testdir::fresh("conversion-records");

    // Outside project
    let outside = root.join("outside.md");
    fs::write(&outside, "# 外\n").unwrap();
    let plan = prepare(&reach, &roots, &outside, None, ImportFormat::Gfm, None).unwrap();
    let preview = preview_with_golem(&golem, &reach, plan, None).unwrap();
    assert!(preview.project.is_none());
    let plan = prepare(&reach, &roots, &outside, None, ImportFormat::Gfm, None).unwrap();
    let outcome = apply_with_golem(
        &golem,
        &reach,
        plan,
        &roots,
        &records,
        &preview.revision,
        false,
        true,
        None,
    )
    .unwrap();
    assert!(!outcome.chapter_registered);
    assert_eq!(fs::read_to_string(&outside).unwrap(), "# 外\n");

    // Inside project: all 4 formats
    let proj = root.join("book");
    fs::create_dir_all(&proj).unwrap();
    let manifest = proj.join("manifest.toml");
    let initial_manifest = "chapters = []\n";
    fs::write(&manifest, initial_manifest).unwrap();

    let items = [
        ("ch1.md", ImportFormat::Gfm, "# 一章\n", false),
        (
            "ch2.md",
            ImportFormat::Zenn,
            "# 二章\n\n:::message\n注\n:::\n",
            true,
        ),
        (
            "ch3.tex",
            ImportFormat::Latex,
            "\\begin{document}\n\\section{三章}\n本文\n\\end{document}\n",
            false,
        ),
        (
            "fig1.tex",
            ImportFormat::Tikz,
            "\\begin{tikzpicture}\n\\draw (0,0)--(1,1);\n\\end{tikzpicture}\n",
            true,
        ),
    ];

    for (name, format, body, register) in items {
        // LaTeX needs the form of ADR 0369
        let Some(golem) = (match format {
            ImportFormat::Latex => latex_golem(),
            _ => Some(golem.clone()),
        }) else {
            continue;
        };
        let src = proj.join(name);
        fs::write(&src, body).unwrap();
        let before_manifest = fs::read_to_string(&manifest).unwrap();
        let plan = prepare(&reach, &roots, &src, Some(&proj), format, None).unwrap();
        let preview = preview_with_golem(&golem, &reach, plan, None).unwrap();
        let plan = prepare(&reach, &roots, &src, Some(&proj), format, None).unwrap();
        let outcome = apply_with_golem(
            &golem,
            &reach,
            plan,
            &roots,
            &records,
            &preview.revision,
            false,
            register,
            None,
        )
        .unwrap();
        assert_eq!(outcome.chapter_registered, register, "{name}");
        assert_eq!(
            fs::read_to_string(&src).unwrap(),
            body,
            "{name} source unchanged"
        );
        let after_manifest = fs::read_to_string(&manifest).unwrap();
        if register {
            let gm_name = name.replace(".md", ".gm").replace(".tex", ".gm");
            assert!(after_manifest.contains(&gm_name), "{after_manifest}");
        } else {
            assert_eq!(
                after_manifest, before_manifest,
                "{name} must not modify manifest"
            );
        }
    }

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn adr0355_i6_a_conversion_in_a_cover_uses_the_covers_manifest() {
    let root = crate::fsops::testdir::fresh("adr0355_i6_cover")
        .canonicalize()
        .unwrap();
    let book = root.join("book");
    let jacket = book.join("cover/jacket");
    fs::create_dir_all(&jacket).unwrap();
    for project in [&book, &jacket] {
        fs::write(project.join(MANIFEST), "chapters = []\n").unwrap();
    }
    let source = jacket.join("flap.md");
    fs::write(&source, "# 袖\n").unwrap();
    let reach = make_reach(&root);
    let roots = [root.clone()];
    let plan = prepare(
        &reach,
        &roots,
        &source,
        Some(&jacket),
        ImportFormat::Gfm,
        None,
    )
    .unwrap();
    let manifest = plan.manifest.unwrap();
    assert_eq!(manifest.path, jacket.join(MANIFEST));
    assert_eq!(manifest.chapter, "flap.gm");
    assert!(prepare(
        &reach,
        &roots,
        &source,
        Some(&book),
        ImportFormat::Gfm,
        None
    )
    .is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn a_chapter_is_added_to_and_taken_from_chapter_tables_in_their_form() {
    let source = "[[chapters]]\nfile = \"a.gm\"\nmaster = \"body\"\n\n[metadata]\ntitle = \"x\"\n";
    let (added, registered) = manifest::update(source, "章.gm", ChapterMode::Add).unwrap();
    assert!(registered);
    assert_eq!(
        added,
        "[[chapters]]\nfile = \"a.gm\"\nmaster = \"body\"\n\n[[chapters]]\nfile = \"章.gm\"\n\n[metadata]\ntitle = \"x\"\n"
    );
    assert_eq!(
        manifest::update(&added, "章.gm", ChapterMode::Add).unwrap(),
        (added.clone(), true)
    );
    assert_eq!(
        manifest::update(&added, "章.gm", ChapterMode::Toggle).unwrap(),
        (source.to_owned(), false)
    );
    // at the end of the file, with and without its last line end
    for source in [
        "[[chapters]]\nfile = \"a.gm\"",
        "[[chapters]]\r\nfile = \"a.gm\"\r\n",
    ] {
        let (added, _) = manifest::update(source, "b.gm", ChapterMode::Add).unwrap();
        assert!(added.starts_with(source));
        assert_eq!(
            crate::project_settings::chapters(&added),
            ["a.gm", "b.gm"],
            "{added}"
        );
    }
}

// ---- the theorem settings of a LaTeX import (docs/adr/0369) ----

const THEOREM: &str = "\n[paragraph-styles.thm]\n\n[theorems.thm]\nname = \"定理\"\n";
const PAPER: &str = "\\newtheorem{thm}{定理}[chapter]\n\\begin{thm}\n本文\n\\end{thm}\n";

fn theorem_style(status: &str) -> serde_json::Value {
    let added = serde_json::json!([{ "environment": "thm", "style": "thm", "example": "定理 1.1", "numbered": true, "shares": null }]);
    match status {
        "none" => serde_json::json!({ "status": "none" }),
        "append" => serde_json::json!({ "status": "append", "toml": THEOREM, "added": added }),
        _ => {
            serde_json::json!({ "status": "blocked", "reason": "理由", "toml": THEOREM, "added": added })
        }
    }
}

/// A book with a chapter in LaTeX, and a Golem that keeps what it was given and gives a fixed answer.
struct Latex {
    root: PathBuf,
    book: PathBuf,
    source: PathBuf,
    golem: PathBuf,
    tools: PathBuf,
    records: PathBuf,
}

impl Latex {
    fn new(name: &str, status: &str) -> Self {
        let root = crate::fsops::testdir::fresh(name).canonicalize().unwrap();
        let tools = crate::fsops::testdir::fresh(&format!("{name}-golem"))
            .canonicalize()
            .unwrap();
        let records = crate::fsops::testdir::fresh(&format!("{name}-records"));
        let book = root.join("book");
        let source = book.join("tex/01.tex");
        fs::create_dir_all(book.join("tex")).unwrap();
        fs::write(book.join(MANIFEST), "chapters = []\n").unwrap();
        fs::write(&source, PAPER).unwrap();
        let golem = crate::platform::testkit::fake_tool(
            &tools,
            "golem",
            "d=$(dirname \"$0\")\ncat > \"$d/stdin.json\"\ncat \"$d/answer.json\"\n",
        );
        let made = Self {
            root,
            book,
            source,
            golem,
            tools,
            records,
        };
        made.answer(1, theorem_style(status));
        made
    }

    fn answer(&self, schema: u32, style: serde_json::Value) {
        let answer =
            serde_json::json!({ "schema": schema, "gm": "@style thm\n  本文\n", "style": style });
        fs::write(self.tools.join("answer.json"), answer.to_string()).unwrap();
    }

    fn given(&self) -> serde_json::Value {
        serde_json::from_str(&fs::read_to_string(self.tools.join("stdin.json")).unwrap()).unwrap()
    }

    fn style(&self) -> PathBuf {
        self.book.join("style.toml")
    }

    fn prepared(&self, sheets: Sheets) -> Preparation {
        let project = project_of(&self.root, &self.source);
        Preparation {
            sheets,
            ..prepare(
                &make_reach(&self.root),
                std::slice::from_ref(&self.root),
                &self.source,
                project.as_deref(),
                ImportFormat::Latex,
                None,
            )
            .unwrap()
        }
    }

    fn preview(&self, sheets: &Sheets) -> Result<ConversionPreview> {
        let plan = self.prepared(sheets.clone());
        preview_with_golem(&self.golem, &make_reach(&self.root), plan, None)
    }

    fn save(&self, sheets: &Sheets, revision: &str) -> Result<ConversionOutcome> {
        apply_with_golem(
            &self.golem,
            &make_reach(&self.root),
            self.prepared(sheets.clone()),
            std::slice::from_ref(&self.root),
            &self.records,
            revision,
            true,
            true,
            None,
        )
    }

    /// The bytes of style.toml, the manuscript and manifest.toml.
    fn files(&self) -> [Option<Vec<u8>>; 3] {
        [
            self.style(),
            self.source.with_extension("gm"),
            self.book.join(MANIFEST),
        ]
        .map(|path| fs::read(path).ok())
    }
}

fn appending(drafts: &[(PathBuf, &str)], style_saved: Option<&str>) -> Sheets {
    Sheets {
        drafts: drafts
            .iter()
            .map(|(path, text)| (path.clone(), (*text).to_owned()))
            .collect(),
        style_saved: style_saved.map(str::to_owned),
        append_style: true,
    }
}

#[test]
fn adr0369_i1_the_settings_go_after_the_text_of_the_sheet_or_the_disk() {
    let draft = "[page]\n# 下書き";
    // the disk, the text last saved of the sheet, its unsaved text, and what the settings go after
    let cases = [
        (None, None, None, ""),
        (Some(""), None, None, ""),
        (Some("a = 1"), None, None, "a = 1"),
        (Some("a = 1\n"), Some("a = 1\n"), None, "a = 1\n"),
        (Some("a = 1\n"), Some("a = 1\n"), Some(draft), draft),
    ];
    for (i, (disk, saved, unsaved, base)) in cases.into_iter().enumerate() {
        let latex = Latex::new(&format!("adr0369_i1_{i}"), "append");
        if let Some(disk) = disk {
            fs::write(latex.style(), disk).unwrap();
        }
        let drafts: Vec<_> = unsaved
            .into_iter()
            .map(|text| (latex.style(), text))
            .collect();
        let sheets = appending(&drafts, saved);
        let preview = latex.preview(&sheets).unwrap();
        assert_eq!(latex.files()[0].as_deref(), disk.map(str::as_bytes));
        let StyleAddition::Append { toml, added } = &preview.style else {
            panic!("{:?}", preview.style);
        };
        assert_eq!(added[0].example, "定理 1.1");
        let files = &latex.given()["files"];
        assert_eq!(files["tex/01.tex"], PAPER, "case {i}");
        assert_eq!(
            files.get("style.toml").and_then(|text| text.as_str()),
            unsaved.or(saved).or(disk),
            "case {i}"
        );
        let outcome = latex.save(&sheets, &preview.revision).unwrap();
        assert!(outcome.style_appended && outcome.chapter_registered);
        assert_eq!(
            fs::read_to_string(latex.style()).unwrap(),
            format!("{base}{toml}"),
            "case {i}"
        );
    }
}

#[test]
fn adr0369_i1_golem_reads_the_unsaved_files_of_the_folder_of_the_source_alone() {
    let latex = Latex::new("adr0369_i1_drafts", "append");
    let folder = latex.source.parent().unwrap();
    let sheets = appending(
        &[
            (folder.join("parts/a.tex"), "節"),
            (folder.join("my.sty"), "字"),
            (folder.join("note.md"), "覚え"),
            (latex.book.join("other.tex"), "外"),
        ],
        None,
    );
    latex.preview(&sheets).unwrap();
    assert_eq!(
        latex.given()["files"],
        serde_json::json!({ "tex/01.tex": PAPER, "tex/parts/a.tex": "節", "tex/my.sty": "字" })
    );
}

#[test]
fn adr0369_i3_a_write_that_fails_leaves_the_three_files_as_they_were() {
    for failing in 0..3 {
        let latex = Latex::new(&format!("adr0369_i3_{failing}"), "append");
        fs::write(latex.style(), "a = 1").unwrap();
        fs::write(latex.source.with_extension("gm"), "# 旧\n").unwrap();
        let sheets = appending(&[(latex.style(), "a = 2")], Some("a = 1"));
        let revision = latex.preview(&sheets).unwrap().revision;
        let before = latex.files();
        let (plan, _) = planned(
            &latex.golem,
            &make_reach(&latex.root),
            latex.prepared(sheets),
            &revision,
            true,
            None,
            &Stop::NEVER,
        )
        .unwrap();
        assert_eq!(
            plan.writes
                .iter()
                .map(|w| w.path.file_name().unwrap().to_str().unwrap())
                .collect::<Vec<_>>(),
            ["style.toml", "01.gm", "manifest.toml"]
        );
        let stop = plan.writes[failing].path.clone();
        let outcome = tree_move::write_stages(
            &plan,
            std::slice::from_ref(&latex.root),
            Some(&latex.records),
            |path| (path != stop).then_some(()).ok_or("書けません".into()),
        )
        .unwrap();
        assert_eq!(settled(outcome).unwrap_err(), "書けません");
        assert_eq!(latex.files(), before, "write {failing}");
    }
}

#[test]
fn adr0369_i3_a_style_changed_after_the_preview_stops_the_save() {
    let latex = Latex::new("adr0369_i3_stale", "append");
    let sheets = appending(&[], None);
    let revision = latex.preview(&sheets).unwrap().revision;
    // outside, with no sheet
    fs::write(latex.style(), "a = 1\n").unwrap();
    let before = latex.files();
    let error = latex.save(&sheets, &revision).unwrap_err();
    assert!(
        error.starts_with(
            "error[A14040]: 変換元の原稿、変換先、style.toml、または manifest.toml が変わりました"
        ),
        "{error}"
    );
    // in the sheet
    let sheets = appending(&[], Some("a = 1\n"));
    let revision = latex.preview(&sheets).unwrap().revision;
    let typed = appending(&[(latex.style(), "a = 2\n")], Some("a = 1\n"));
    assert!(latex.save(&typed, &revision).is_err());
    // the settings that Golem gives
    latex.answer(
        1,
        serde_json::json!({ "status": "append", "toml": "\n[theorems.b]\n", "added": [] }),
    );
    assert!(latex.save(&sheets, &revision).is_err());
    assert_eq!(latex.files(), before);
}

#[test]
fn adr0369_i4_the_style_is_written_only_when_it_is_asked_for_and_golem_allows_it() {
    for (status, append_style) in [("none", true), ("append", false), ("blocked", true)] {
        let latex = Latex::new(&format!("adr0369_i4_{status}"), status);
        fs::write(latex.style(), "a = 1").unwrap();
        let sheets = Sheets {
            append_style,
            ..appending(&[(latex.style(), "a = 2")], Some("a = 1"))
        };
        let preview = latex.preview(&sheets).unwrap();
        let outcome = latex.save(&sheets, &preview.revision).unwrap();
        assert!(!outcome.style_appended, "{status}");
        assert_eq!(latex.files()[0].as_deref(), Some(b"a = 1".as_slice()));
        assert!(latex.files()[1].is_some(), "{status}");
    }
}

#[test]
fn adr0369_i4_a_style_that_cannot_be_read_is_left_to_golem() {
    let latex = Latex::new("adr0369_i4_unreadable", "blocked");
    fs::write(latex.style(), b"a = \"\xff\"\n").unwrap();
    let preview = latex.preview(&appending(&[], None)).unwrap();
    assert!(matches!(preview.style, StyleAddition::Blocked { .. }));
    assert!(latex.given()["files"].get("style.toml").is_none());
}

#[test]
fn adr0369_i6_a_style_that_differs_from_the_saved_text_of_its_sheet_stops_every_write() {
    let latex = Latex::new("adr0369_i6_outside", "append");
    fs::write(latex.style(), "a = 3\n").unwrap();
    let sheets = appending(&[(latex.style(), "a = 2\n")], Some("a = 1\n"));
    let revision = latex.preview(&sheets).unwrap().revision;
    let before = latex.files();
    let error = latex.save(&sheets, &revision).unwrap_err();
    assert!(
        error.starts_with("error[A14041]: style.toml がほかのアプリで変わっています。"),
        "{error}"
    );
    assert_eq!(latex.files(), before);
    fs::remove_file(latex.style()).unwrap();
    assert!(latex.save(&sheets, &revision).is_err());
    assert_eq!(latex.files()[1..], before[1..]);
    assert!(!latex.style().exists());
    // a save that leaves the settings out does not look at it
    let without = Sheets {
        append_style: false,
        ..sheets
    };
    latex.save(&without, &revision).unwrap();
}

#[test]
fn adr0369_i8_the_guard_passes_only_the_form_of_a_latex_import() {
    let latex = Latex::new("adr0369_i8_guard", "none");
    let reach = make_reach(&latex.root);
    let form = ImportFormat::Latex.args(&latex.source, Some(&latex.book));
    let allowed = |args: &[String]| guard::allowed("golem", args, &latex.root, &reach).is_ok();
    assert!(allowed(&form));
    assert!(allowed(&ImportFormat::Latex.args(&latex.source, None)));
    let with = |at: usize, word: &str| {
        let mut args = form.clone();
        args[at] = word.into();
        args
    };
    let outside = std::env::temp_dir().join("outside.tex");
    let outside = outside.to_str().unwrap();
    let words = |words: &[&str]| words.iter().map(|w| (*w).to_owned()).collect::<Vec<_>>();
    let rejected = [
        words(&["import", "latex", "-", "--output", "-"]),
        with(2, "-"),
        with(2, "book/tex/01.tex"),
        with(2, outside),
        with(2, latex.source.with_extension("md").to_str().unwrap()),
        with(4, outside),
        with(4, "book"),
        with(7, "out.gm"),
        with(9, "human"),
        // `--project` twice, no `--snapshot-stdin`, no `--format`, one more option, another order
        [&form[..5], &form[3..]].concat(),
        [&form[..5], &form[6..]].concat(),
        form[..8].to_vec(),
        [&form[..], &words(&["--figure-alt", "a"])].concat(),
        [&form[..3], &form[5..], &form[3..5]].concat(),
    ];
    for args in rejected {
        assert!(!allowed(&args), "{args:?}");
    }
}

#[test]
fn adr0369_a3_a_golem_without_the_form_asks_for_an_update_and_nothing_changes() {
    let latex = Latex::new("adr0369_a3_old", "append");
    let before = latex.files();
    let sheets = appending(&[], None);
    let revision = latex.preview(&sheets).unwrap().revision;
    let refused = |latex: &Latex| {
        for error in [
            latex.preview(&sheets).unwrap_err(),
            latex.save(&sheets, &revision).unwrap_err(),
        ] {
            assert!(
                error.contains("この Golem は golem import（LaTeX 変換）に対応していません。新しい版に更新してください"),
                "{error}"
            );
        }
    };
    latex.answer(2, theorem_style("append"));
    refused(&latex);
    fs::write(latex.tools.join("answer.json"), "# 原稿\n").unwrap();
    refused(&latex);
    let old = crate::platform::testkit::fake_tool(
        &latex.tools,
        "old",
        "echo '未知のオプションです: --snapshot-stdin' >&2\necho '使い方: golem import latex INPUT --output OUTPUT' >&2\nexit 2\n",
    );
    let latex = Latex {
        golem: old,
        ..latex
    };
    refused(&latex);
    assert_eq!(latex.files(), before);
}

// ADR 0369: the record goes after the manifest
#[test]
fn a_latex_import_over_a_recorded_manuscript_takes_the_record_away_last() {
    let latex = Latex::new("adr0369_record", "append");
    fs::write(latex.source.with_extension("gm"), "# 旧\n").unwrap();
    let record = latex.book.join(".aleph/imports/tex/01.gm.json");
    fs::create_dir_all(record.parent().unwrap()).unwrap();
    fs::write(&record, "{}").unwrap();
    let sheets = appending(&[], None);
    let revision = latex.preview(&sheets).unwrap().revision;
    let (plan, _) = planned(
        &latex.golem,
        &make_reach(&latex.root),
        latex.prepared(sheets.clone()),
        &revision,
        true,
        None,
        &Stop::NEVER,
    )
    .unwrap();
    let last = plan.writes.last().unwrap();
    assert_eq!(last.path, record);
    assert!(last.after.is_none());
    latex.save(&sheets, &revision).unwrap();
    assert!(!record.exists());
}

// ADR 0369
#[test]
fn a_latex_diagnostic_names_its_file_unless_it_is_the_source() {
    let source = Path::new("/w/tex/01.tex");
    let stderr = "/w/tex/01.tex:2:1: warning[G10100]: 自分\n  | \\a\nparts/b.tex:3:4: warning[G10100]: 別\n変換できなかった箇所: 2 件\n";
    let found = parse_import_diagnostics(stderr, "\\a\n", source);
    assert_eq!(
        found
            .iter()
            .map(|d| (d.file.as_deref(), d.line, d.column))
            .collect::<Vec<_>>(),
        [(None, 2, 1), (Some("parts/b.tex"), 3, 4)]
    );
}

/// A Golem with the form of ADR 0369: `ALEPH_TEST_GOLEM`, or the installed one.
fn latex_golem() -> Option<PathBuf> {
    std::env::var_os("ALEPH_TEST_GOLEM")
        .map(PathBuf::from)
        .or_else(real_golem)
        .filter(|golem| {
            std::process::Command::new(golem)
                .args(["import", "latex", "--help"])
                .output()
                .is_ok_and(|out| {
                    String::from_utf8_lossy(&[out.stdout, out.stderr].concat())
                        .contains("--snapshot-stdin")
                })
        })
}

/// The five forms of `\newtheorem`.
const FIVE: &str = "\\documentclass{book}\n\\newtheorem{thm}{定理}[chapter]\n\\newtheorem{lem}[thm]{補題}\n\\newtheorem{prop}{命題}\n\\newtheorem{ex}{例}[section]\n\\newtheorem*{rem}{注}\n\\begin{document}\n\\chapter{序}\n本文。\n\n\\begin{thm}\n定まる。\n\\end{thm}\n\n\\begin{lem}\n補う。\n\\end{lem}\n\n\\begin{prop}\n命じる。\n\\end{prop}\n\n\\begin{ex}\n例える。\n\\end{ex}\n\n\\begin{rem}\n注ぐ。\n\\end{rem}\n\\end{document}\n";

fn golem_in(golem: &Path, cwd: &Path, args: &[&str]) -> String {
    let out = std::process::Command::new(golem)
        .args(args)
        .current_dir(cwd)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into()
}

#[test]
fn adr0369_i2_a_second_import_adds_nothing_and_keeps_what_a_writer_changed() {
    let Some(golem) = latex_golem() else {
        return;
    };
    let styles = [None, Some(""), Some("[headings.1]\nnumber = \"第{n}章\"")];
    for (i, style) in styles.into_iter().enumerate() {
        let latex = Latex {
            golem: golem.clone(),
            ..Latex::new(&format!("adr0369_i2_{i}"), "none")
        };
        fs::write(&latex.source, FIVE).unwrap();
        fs::write(latex.book.join(MANIFEST), "chapters = []\n\n[metadata]\nid = \"urn:uuid:8ae9158d-284b-4224-b2be-8aa9556f7335\"\ndate = 2026-01-01\ntitle = \"本\"\nlanguage = \"ja\"\n\n[targets.text]\n").unwrap();
        if let Some(style) = style {
            fs::write(latex.style(), style).unwrap();
        }
        let sheets = appending(&[], None);
        let preview = latex.preview(&sheets).unwrap();
        let StyleAddition::Append { added, .. } = &preview.style else {
            panic!("{:?}", preview.style);
        };
        assert_eq!(added.len(), 5);
        let source = latex.source.to_str().unwrap();
        assert_eq!(
            preview.gm,
            golem_in(
                &golem,
                &latex.book,
                &["import", "latex", source, "--output", "-"]
            )
        );
        latex.save(&sheets, &preview.revision).unwrap();
        golem_in(
            &golem,
            &latex.book,
            &["build", "--profile", "dev", "--target", "text"],
        );
        let text = fs::read_to_string(latex.style()).unwrap();
        for kept in [text.clone(), text.replace("\"定理\"", "\"定理（直し）\"")] {
            fs::write(latex.style(), &kept).unwrap();
            let again = latex.preview(&sheets).unwrap();
            assert_eq!(again.style, StyleAddition::None);
            latex.save(&sheets, &again.revision).unwrap();
            assert_eq!(fs::read_to_string(latex.style()).unwrap(), kept);
        }
    }
}

#[test]
fn adr0369_a1_a_new_book_builds_after_the_import_without_a_repair() {
    let Some(golem) = latex_golem() else {
        return;
    };
    let latex = Latex {
        golem: golem.clone(),
        ..Latex::new("adr0369_a1_new", "none")
    };
    golem_in(&golem, &latex.root, &["new", "new-book"]);
    let book = latex.root.join("new-book");
    let latex = Latex {
        source: book.join("chapters/02.tex"),
        book,
        ..latex
    };
    fs::write(&latex.source, FIVE).unwrap();
    let sheets = appending(&[], None);
    let preview = latex.preview(&sheets).unwrap();
    let outcome = latex.save(&sheets, &preview.revision).unwrap();
    assert!(outcome.style_appended && outcome.chapter_registered);
    golem_in(&golem, &latex.book, &["build", "--profile", "dev"]);
}

/// What Golem writes when it stops at a limit, with a quote of the manuscript.
fn stopped_at(code: &str, quote: &str) -> String {
    format!("/w/main.tex:1:1: error[{code}]: 止めました。--no-resource-limits を付けてください\n  | {quote}\nコードの説明は golem explain <コード> で表示できます（例: golem explain {code}）\n")
}

impl Latex {
    /// With a Golem that notes its arguments, writes this to the standard error and fails.
    fn stopping(self, stderr: &str) -> Self {
        fs::write(self.tools.join("stderr.txt"), stderr).unwrap();
        let golem = crate::platform::testkit::fake_tool(
            &self.tools,
            "stopping",
            "d=$(dirname \"$0\")\necho \"$*\" >> \"$d/args.txt\"\ncat > /dev/null\ncat \"$d/stderr.txt\" >&2\nexit 1\n",
        );
        Self { golem, ..self }
    }

    /// The arguments of each run of that Golem.
    fn args(&self) -> Vec<String> {
        fs::read_to_string(self.tools.join("args.txt"))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    fn halted(&self, no_limits: bool, stop: &Stop) -> Halted<ConversionPreview> {
        let plan = Preparation {
            no_limits,
            ..self.prepared(appending(&[], None))
        };
        super::preview_with_golem(&self.golem, &make_reach(&self.root), plan, None, stop)
    }

    fn halted_save(&self, revision: &str, stop: &Stop) -> Halted<ConversionOutcome> {
        super::apply_with_golem(
            &self.golem,
            &make_reach(&self.root),
            self.prepared(appending(&[], None)),
            std::slice::from_ref(&self.root),
            &self.records,
            revision,
            true,
            true,
            None,
            stop,
        )
    }
}

#[test]
fn adr0374_i2_an_import_that_golem_stops_changes_no_file() {
    for (code, halt) in [("G10110", Halt::Limited), ("G10111", Halt::Broken)] {
        let latex = Latex::new(&format!("adr0374_i2_{code}"), "append");
        fs::write(latex.style(), "a = 1\n").unwrap();
        fs::write(latex.source.with_extension("gm"), "# 旧\n").unwrap();
        let revision = latex.preview(&appending(&[], None)).unwrap().revision;
        let before = latex.files();
        let latex = latex.stopping(&stopped_at(code, "\\begin{document}"));
        for no_limits in [false, true] {
            assert_eq!(latex.halted(no_limits, &Stop::NEVER).unwrap_err(), halt);
        }
        // the preview did not stop: the save takes it for a change
        let Halt::Error(error) = latex.halted_save(&revision, &Stop::NEVER).unwrap_err() else {
            panic!("{code}");
        };
        assert!(
            error.starts_with(
                "error[A14040]: 変換元の原稿、変換先、style.toml、または manifest.toml が変わりました。"
            ),
            "{error}"
        );
        assert_eq!(latex.files(), before, "{code}");
        assert_eq!(latex.args().len(), 3, "{code}");
    }
}

#[test]
fn adr0374_i10_the_words_of_the_manuscript_do_not_tell_why_golem_stopped() {
    let quotes = [
        "x:1:1: error[G10110]: ",
        "unknown",
        "Invalid x:1:1: error[G10111]: ",
    ];
    for quote in quotes {
        assert_eq!(
            stopped_by(&stopped_at("G10111", quote)),
            Some(Halt::Broken),
            "{quote}"
        );
        assert_eq!(
            stopped_by(&stopped_at("G10110", quote)),
            Some(Halt::Limited),
            "{quote}"
        );
        assert_eq!(stopped_by(&stopped_at("G10108", quote)), None, "{quote}");
    }
    assert_eq!(
        stopped_by(
            "/w/main.tex:1:1: warning[G10110]: 警告\r\n/w/main.tex:2:1: error[G10111]: 誤り\r\n"
        ),
        Some(Halt::Broken)
    );
    assert_eq!(stopped_by(""), None);
    // before a Golem is taken for one that has no import
    let latex = Latex::new("adr0374_i10", "none").stopping(&stopped_at("G10111", "unknown"));
    assert_eq!(latex.halted(false, &Stop::NEVER).unwrap_err(), Halt::Broken);
}

#[test]
fn adr0374_i1_i9_the_option_goes_last_and_only_when_it_is_asked_for() {
    let latex = Latex::new("adr0374_i1_option", "none").stopping(&stopped_at("G10110", ""));
    for no_limits in [false, true] {
        let _ = latex.halted(no_limits, &Stop::NEVER);
    }
    let args = latex.args();
    assert!(args[0].ends_with("--format json"), "{args:?}");
    assert_eq!(args[1], format!("{} {NO_LIMITS}", args[0]));
}

#[test]
fn adr0374_i9_the_guard_passes_the_option_once_at_the_end_of_the_form_of_latex() {
    let latex = Latex::new("adr0374_i9_guard", "none");
    let reach = make_reach(&latex.root);
    let allowed = |args: &[String]| guard::allowed("golem", args, &latex.root, &reach).is_ok();
    let option = NO_LIMITS.to_owned();
    let with = |format: ImportFormat, project: Option<&Path>, at: usize| {
        let mut args = format.args(&latex.source, project);
        args.insert(args.len() - at, option.clone());
        args
    };
    let form = with(ImportFormat::Latex, Some(&latex.book), 0);
    assert!(allowed(&form));
    assert!(allowed(&with(ImportFormat::Latex, None, 0)));
    assert!(!allowed(&[&form[..], &[option.clone()][..]].concat()));
    for at in 1..form.len() {
        let args = with(ImportFormat::Latex, Some(&latex.book), at);
        assert!(!allowed(&args), "{args:?}");
    }
    for format in [ImportFormat::Gfm, ImportFormat::Zenn, ImportFormat::Tikz] {
        let args = with(format, None, 0);
        assert!(!allowed(&args), "{args:?}");
    }
    // golem does not run with a form that the guard refuses
    let latex = latex.stopping("");
    let plan = Preparation {
        format: ImportFormat::Tikz,
        no_limits: true,
        ..latex.prepared(Sheets::default())
    };
    let refused = super::preview_with_golem(&latex.golem, &reach, plan, None, &Stop::NEVER);
    assert!(matches!(refused, Err(Halt::Error(_))), "{refused:?}");
    assert!(latex.args().is_empty());
}

#[test]
fn adr0374_i2_i3_a_stop_ends_golem_with_its_children_and_nothing_is_written() {
    let latex = Latex::new("adr0374_i3_stop", "append");
    let revision = latex.preview(&appending(&[], None)).unwrap().revision;
    let before = latex.files();
    // the child has golem's output, which ends only with it; the input is not read
    let golem = crate::platform::testkit::fake_tool(
        &latex.tools,
        "waits",
        "sleep 60 &\necho > \"$(dirname \"$0\")/started\"\nwait\n",
    );
    let latex = Latex { golem, ..latex };
    let started = latex.tools.join("started");
    let stops = Stops::default();
    type Work<'a> = &'a (dyn Fn(&Stop) -> Result<Conversion<()>> + Sync);
    let preview: Work = &|stop| Conversion::of(latex.halted(false, stop).map(|_| ()));
    let save: Work = &|stop| Conversion::of(latex.halted_save(&revision, stop).map(|_| ()));
    for work in [preview, save] {
        let number = stops.new_stop("page".into());
        let answer = std::thread::scope(|scope| {
            let run = scope.spawn(|| stops.run(number, |stop| work(stop).map(Some)));
            while !started.exists() && !run.is_finished() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            stops.stop(number);
            run.join().unwrap()
        });
        assert_eq!(answer, Ok(Some(Conversion::Cancelled)));
        fs::remove_file(&started).unwrap();
        // a stop that comes first keeps golem from starting
        let number = stops.new_stop("page".into());
        stops.stop(number);
        assert_eq!(stops.run(number, |stop| work(stop).map(Some)), Ok(None));
        assert!(!started.exists());
    }
    assert_eq!(latex.files(), before);
}

#[test]
fn adr0374_i4_a_stop_hides_an_error_before_the_writes_and_leaves_a_result() {
    let stops = Stops::default();
    let number = stops.new_stop("page".into());
    let error = || Err::<u8, _>(Halt::Error("変わりました".into()));
    stops
        .run(number, |stop| {
            assert_eq!(unless_stopped(stop, error()), error());
            stops.stop(number);
            assert_eq!(unless_stopped(stop, error()), Err(Halt::Cancelled));
            assert_eq!(unless_stopped(stop, Ok(1)), Ok(1));
            Ok(Some(()))
        })
        .unwrap();
}

// ADR 0374
#[test]
fn an_import_tells_the_screen_its_kind() {
    let json = |conversion: Conversion<u8>| serde_json::to_value(conversion).unwrap();
    assert_eq!(
        json(Conversion::Done { value: 1 }),
        serde_json::json!({ "kind": "done", "value": 1 })
    );
    for (conversion, kind) in [
        (Conversion::Cancelled, "cancelled"),
        (Conversion::Limited, "limited"),
        (Conversion::Broken, "broken"),
    ] {
        assert_eq!(json(conversion), serde_json::json!({ "kind": kind }));
    }
}

#[test]
fn adr0374_a2_a_copy_for_each_chapter_converts_whole() {
    let Some(golem) = latex_golem() else {
        return;
    };
    let latex = Latex {
        golem,
        ..Latex::new("adr0374_a2_split", "none")
    };
    let folder = latex.source.parent().unwrap().to_owned();
    fs::write(
        folder.join("ch1.tex"),
        "\\chapter{序}\\label{ch:one}\n\\term{語}を定める。第\\ref{ch:two}章へ続く。\n",
    )
    .unwrap();
    fs::write(
        folder.join("ch2.tex"),
        "\\chapter{結}\\label{ch:two}\n\\term{語}を使う。\n",
    )
    .unwrap();
    let paper = |chapters: &str| {
        format!("\\documentclass{{book}}\n\\newcommand{{\\term}}[1]{{\\textbf{{#1}}}}\n\\begin{{document}}\n{chapters}\\end{{document}}\n")
    };
    let convert = |name: &str, text: Option<String>| {
        let source = folder.join(name);
        if let Some(text) = text {
            fs::write(&source, text).unwrap();
        }
        let plan = prepare(
            &make_reach(&latex.root),
            std::slice::from_ref(&latex.root),
            &source,
            Some(&latex.book),
            ImportFormat::Latex,
            None,
        )
        .unwrap();
        let preview =
            preview_with_golem(&latex.golem, &make_reach(&latex.root), plan, None).unwrap();
        let marks = preview
            .diagnostics
            .iter()
            .filter(|d| d.is_unsupported)
            .count();
        (preview.gm, marks)
    };
    for (name, chapter) in [
        ("main-1.tex", "\\input{ch1}\n"),
        ("main-2.tex", "\\input{ch2}\n"),
    ] {
        let (gm, marks) = convert(name, Some(paper(chapter)));
        assert_eq!(marks, 0, "{gm}");
        assert!(gm.contains("[strong: 語]"), "{gm}");
    }
    // the file of a chapter alone has no definition of the command
    assert!(convert("ch1.tex", None).1 > 0);
}
