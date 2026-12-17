// The project settings moved from app/manifest.ts
// (docs/adr/0004, docs/adr/0033, docs/adr/0116). ts-cases.json holds generated
// inputs and the outputs of the TypeScript functions before they were removed,
// so the Rust functions are compared with the ones they replaced.
use super::*;
use serde::Deserialize;

fn owned(xs: &[&str]) -> Vec<String> {
    xs.iter().map(|x| x.to_string()).collect()
}

fn removed(index: &[usize], text: &str) -> RemovedChapter {
    RemovedChapter {
        index: index.to_vec(),
        text: text.into(),
    }
}

fn separator(manifest: &str, rel: &str) -> Separator {
    chapter_separator(manifest, rel)
        .or_else(|| source_separator(manifest))
        .unwrap_or(Separator::BlankLine)
}

#[test]
fn adr0116_i2_chapters_in_one_line_and_empty_arrays() {
    let m = "chapters = [\"chapters/01.gm\", \"chapters/02.gm\"]\n\n[metadata]\ntitle = \"x\"\n";
    assert_eq!(chapters(m), owned(&["chapters/01.gm", "chapters/02.gm"]));
    assert_eq!(chapters("chapters = []\n"), Vec::<String>::new());
    assert_eq!(chapters("[metadata]\n"), Vec::<String>::new());
}

#[test]
fn adr0116_i2_inline_tables_give_their_file_and_nested_arrays_each_file() {
    let m = "chapters = [\n  \"chapters/01.gm\",\n  { file = \"chapters/02-en.gm\", paragraph-separator = \"blank-line\" },\n]\n";
    assert_eq!(chapters(m), owned(&["chapters/01.gm", "chapters/02-en.gm"]));
    let m = "chapters = [\"a.gm\", [\"b1.gm\", \"b2.gm\"], \"c.gm\"]\n";
    assert_eq!(chapters(m), owned(&["a.gm", "b1.gm", "b2.gm", "c.gm"]));
}

#[test]
fn adr0116_i2_brackets_and_quotes_in_strings_and_comments_do_not_confuse_it() {
    let m = "# chapters = [\"x.gm\"]\nchapters = [\"a]b.gm\", # a comment ]\n  \"c.gm\"]\n[source]\nparagraph-separator = \"line\"\n";
    assert_eq!(chapters(m), owned(&["a]b.gm", "c.gm"]));
}

#[test]
fn adr0116_i2_the_separator_is_the_chapters_item_then_source_then_blank_line() {
    let m = "chapters = [\n  \"chapters/01.gm\",\n  { file = \"chapters/02.gm\", paragraph-separator = \"blank-line\" },\n]\n\n[source]\nparagraph-separator = \"line\"\n";
    assert_eq!(separator(m, "chapters/01.gm"), Separator::Line);
    assert_eq!(separator(m, "chapters/02.gm"), Separator::BlankLine);
    assert_eq!(
        separator("chapters = [\"a.gm\"]\n", "a.gm"),
        Separator::BlankLine
    );
    assert_eq!(
        separator(
            "chapters = [\"a.gm\"]\n[other]\nparagraph-separator = \"line\"\n",
            "a.gm"
        ),
        Separator::BlankLine
    );
    let s = settings(m);
    assert_eq!(s.fallback, Separator::Line);
    assert_eq!(
        s.separators,
        vec![ChapterSeparator {
            file: "chapters/02.gm".into(),
            separator: Separator::BlankLine
        }]
    );
}

#[test]
fn adr0116_i2_a_chapter_is_taken_out_of_a_one_line_array_and_put_back() {
    let src = "chapters = [\"a.gm\", \"b.gm\", \"c.gm\"]\n";
    let r = remove_chapters(src, &owned(&["b.gm"]));
    assert_eq!(r.src, "chapters = [\"a.gm\", \"c.gm\"]\n");
    assert_eq!(r.removed, vec![removed(&[1], "\"b.gm\"")]);
    assert_eq!(restore_chapters(&r.src, &r.removed, None), src);
    assert_eq!(
        remove_chapters(src, &owned(&["c.gm"])).src,
        "chapters = [\"a.gm\", \"b.gm\"]\n"
    );
    assert_eq!(
        remove_chapters("chapters = [\"a.gm\"]\n", &owned(&["a.gm"])).src,
        "chapters = []\n"
    );
    assert_eq!(
        restore_chapters("chapters = []\n", &[removed(&[0], "\"a.gm\"")], None),
        "chapters = [\"a.gm\"]\n"
    );
}

#[test]
fn adr0116_i2_one_item_per_line_with_tables_and_a_nested_array() {
    let src = "chapters = [\n  \"a.gm\",\n  { file = \"b.gm\", paragraph-separator = \"line\" },\n  [\"c1.gm\", \"c2.gm\"],\n  \"d.gm\",\n]\n";
    let r = remove_chapters(src, &owned(&["b.gm", "c2.gm"]));
    assert_eq!(
        r.src,
        "chapters = [\n  \"a.gm\",\n  [\"c1.gm\"],\n  \"d.gm\",\n]\n"
    );
    assert_eq!(restore_chapters(&r.src, &r.removed, None), src);
    assert_eq!(
        remove_chapters(src, &owned(&["c1.gm", "c2.gm"])).src,
        "chapters = [\n  \"a.gm\",\n  { file = \"b.gm\", paragraph-separator = \"line\" },\n  \"d.gm\",\n]\n"
    );
}

#[test]
fn adr0116_i2_put_back_at_the_end_or_under_the_moved_path() {
    let r = [removed(&[5], "\"x.gm\"")];
    assert_eq!(
        restore_chapters("chapters = [\"a.gm\"]\n", &r, None),
        "chapters = [\"a.gm\", \"x.gm\"]\n"
    );
    let moved = Rename {
        from: "x.gm".into(),
        to: "x-2.gm".into(),
    };
    assert_eq!(
        restore_chapters("chapters = [\"a.gm\"]\n", &r, Some(&moved)),
        "chapters = [\"a.gm\", \"x-2.gm\"]\n"
    );
    // a moved folder: each chapter under it gets its new path
    let r = [removed(&[0], "\"part1/a.gm\"")];
    let moved = Rename {
        from: "part1".into(),
        to: "part1-2".into(),
    };
    assert_eq!(
        restore_chapters("chapters = []\n", &r, Some(&moved)),
        "chapters = [\"part1-2/a.gm\"]\n"
    );
}

#[test]
fn adr0116_i2_several_chapters_of_one_folder_go_and_come_back_together() {
    let src = "chapters = [\"part1/a.gm\", \"x.gm\", \"part1/b.gm\"]\n";
    let r = remove_chapters(src, &owned(&["part1/a.gm", "part1/b.gm"]));
    assert_eq!(r.src, "chapters = [\"x.gm\"]\n");
    assert_eq!(restore_chapters(&r.src, &r.removed, None), src);
}

#[test]
fn adr0116_i2_adr0066_i1_a_temporary_project_keeps_gm_contents_and_the_adjacent_chapter() {
    let dir = std::env::temp_dir().join(format!("aleph-0066-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let gm = dir.join("chapter.gm");
    let manifest = dir.join("manifest.toml");
    std::fs::write(&gm, "# Original\n").unwrap();
    std::fs::write(
        &manifest,
        "chapters = [\"chapter.gm\", { file = \"other.gm\", paragraph-separator = \"line\" }]\n",
    )
    .unwrap();
    let src = std::fs::read_to_string(&manifest).unwrap();
    std::fs::write(
        &manifest,
        remove_chapters(&src, &owned(&["chapter.gm"])).src,
    )
    .unwrap();
    let after = std::fs::read_to_string(&manifest).unwrap();
    let gm_after = std::fs::read_to_string(&gm).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    assert_eq!(chapters(&after), owned(&["other.gm"]));
    assert!(after.contains("paragraph-separator = \"line\""));
    assert_eq!(gm_after, "# Original\n");
}

#[test]
fn adr0116_i2_adr0066_i1_removal_keeps_neighbours_and_their_separators() {
    let src = "chapters = [\n  \"a.gm\",\n  [\"x.gm\", { file = \"x.gm\", paragraph-separator = \"line\" }],\n  { file = \"b.gm\", paragraph-separator = \"line\" },\n]\n";
    let after = remove_chapters(src, &owned(&["x.gm"])).src;
    assert_eq!(chapters(&after), owned(&["a.gm", "b.gm"]));
    assert!(after.contains("{ file = \"b.gm\", paragraph-separator = \"line\" }"));
    let src = "chapters = [\n  \"a.gm\", \"b.gm\", # both on the same line\n  { file = \"c.gm\", paragraph-separator = \"line\" },\n]\n";
    let after = remove_chapters(src, &owned(&["a.gm"])).src;
    assert_eq!(chapters(&after), owned(&["b.gm", "c.gm"]));
    assert!(after.contains("paragraph-separator = \"line\""));
    assert_eq!(
        remove_chapters("chapters = [\"a.gm\",]\n", &owned(&["a.gm"])).src,
        "chapters = []\n"
    );
}

#[test]
fn adr0116_i2_multibyte_paths_and_crlf_lines_keep_their_places() {
    let src = "chapters = [\r\n  \"😀/一.gm\",\r\n  \"章　二.gm\",\r\n]\r\n";
    assert_eq!(chapters(src), owned(&["😀/一.gm", "章　二.gm"]));
    let r = remove_chapters(src, &owned(&["😀/一.gm"]));
    assert_eq!(r.src, "chapters = [\r\n  \"章　二.gm\",\r\n]\r\n");
    // the line put back ends with "\n", as app/manifest.ts put it
    assert_eq!(
        restore_chapters(&r.src, &r.removed, None),
        "chapters = [\r\n  \"😀/一.gm\",\n  \"章　二.gm\",\r\n]\r\n"
    );
}

#[derive(Deserialize)]
struct Removal0 {
    src: String,
    removed: Vec<RemovedChapter>,
}

#[derive(Deserialize)]
struct Case {
    manifest: String,
    chapters: Vec<String>,
    separators: Vec<Separator>,
    rels: Vec<String>,
    removal: Removal0,
    restored: String,
    rename: Rename,
    renamed: String,
}

#[derive(Deserialize)]
struct Recorded {
    cases: Vec<Case>,
}

const FILES: [&str; 8] = [
    "a.gm",
    "b.gm",
    "c.gm",
    "part1/a.gm",
    "part1/b.gm",
    "章/一.gm",
    "x]y.gm",
    "q\"z.gm",
];

fn recorded() -> Recorded {
    serde_json::from_str(include_str!("ts-cases.json")).unwrap()
}

#[test]
fn adr0116_i2_chapters_and_separators_match_the_removed_typescript() {
    let cases = recorded().cases;
    assert!(cases.len() > 200);
    for c in &cases {
        assert_eq!(chapters(&c.manifest), c.chapters, "{:?}", c.manifest);
        let got: Vec<Separator> = FILES.iter().map(|f| separator(&c.manifest, f)).collect();
        assert_eq!(got, c.separators, "{:?}", c.manifest);
        // the settings the screen keeps give the same separator for every file
        let s = settings(&c.manifest);
        let looked: Vec<Separator> = FILES
            .iter()
            .map(|f| {
                s.separators
                    .iter()
                    .find(|x| x.file == *f)
                    .map_or(s.fallback, |x| x.separator)
            })
            .collect();
        assert_eq!(looked, c.separators, "{:?}", c.manifest);
    }
}

#[test]
fn adr0116_i2_removal_and_restoration_match_the_removed_typescript() {
    for c in recorded().cases {
        let r = remove_chapters(&c.manifest, &c.rels);
        assert_eq!(r.src, c.removal.src, "{:?} {:?}", c.manifest, c.rels);
        assert_eq!(r.removed, c.removal.removed, "{:?}", c.manifest);
        assert_eq!(
            restore_chapters(&r.src, &r.removed, None),
            c.restored,
            "{:?}",
            c.manifest
        );
        assert_eq!(
            restore_chapters(&r.src, &r.removed, Some(&c.rename)),
            c.renamed,
            "{:?}",
            c.manifest
        );
    }
}

#[test]
fn adr0287_i3_manifest_pdf_outputs_are_listed_only_when_valid() {
    let without = settings("chapters = [\"a.gm\"]\n");
    assert!(without.pdf_outputs.is_empty());
    let with = settings(
        r#"
chapters = ["a.gm"]
[pdf-outputs.bunko]
size = "A6"
[pdf-outputs.con]
size = "A6"
[pdf-outputs."../evil"]
size = "A6"
[pdf-outputs.shinsho]
size = "B6"
"#,
    );
    assert_eq!(with.pdf_outputs, vec!["bunko", "shinsho"]);
}
