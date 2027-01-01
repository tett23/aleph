use super::*;
use crate::mdgm::Separator;
use std::fs;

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
    for args in [
        ImportFormat::Gfm.args(),
        ImportFormat::Zenn.args(),
        ImportFormat::Latex.args(),
        ImportFormat::Tikz.args(),
    ] {
        guard::allowed("golem", &args, &root, &reach).expect("exact import args allowed");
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
    let cases: [(&str, ImportFormat, &str); 9] = [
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
            "paper.tex",
            ImportFormat::Latex,
            "\\documentclass{article}\n\\begin{document}\n\\section{序論}\n本文\n\\end{document}\n",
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
        let cli = process::run_input(&golem, &root, &format.args(), input).unwrap();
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
    let Some(golem) = real_golem() else {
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
    let tex = "\\documentclass{article}\n\\begin{myenv}\nbar\n\\end{myenv}\n\\begin{document}\n同じ語\n\\unknowncmd{foo}\n同じ語\n\\unknowncmd{foo}\n同じ語\n\\end{document}\n";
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
    assert!(preview.gm.contains("\\documentclass{article}"));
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
