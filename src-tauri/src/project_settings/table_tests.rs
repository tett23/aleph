// Chapters written as `[[chapters]]` tables and in the other forms of TOML that Golem takes.
use super::*;

const TABLES: &str = "bibliography = [\"r.json\"]\n\n[[chapters]]\nfile = \"cover.gm\"\nmaster = \"cover\"\n\n# the body\n[[chapters]]\nfile = \"chapters/01.gm\"\nparagraph-separator = \"line\"\npage-numbering = { style = \"arabic\", start = 1 }\n\n[[chapters]]\nmaster = \"body\"\nfile = \"chapters/02.gm\"\n\n[metadata]\ntitle = \"x\"\n";

fn owned(xs: &[&str]) -> Vec<String> {
    xs.iter().map(|x| x.to_string()).collect()
}

#[test]
fn chapter_tables_are_read_in_order_with_their_separators() {
    let s = settings(TABLES);
    assert_eq!(
        s.chapters,
        owned(&["cover.gm", "chapters/01.gm", "chapters/02.gm"])
    );
    assert_eq!(
        s.separators,
        [ChapterSeparator {
            file: "chapters/01.gm".into(),
            separator: Separator::Line
        }]
    );
    assert_eq!(s.chapters_problem, None);
}

#[test]
fn every_form_of_toml_that_golem_takes_is_read() {
    for manifest in [
        "\"chapters\" = [\"a.gm\", \"b.gm\"]\n",
        "'chapters' = ['a.gm', 'b.gm']\n",
        "chapters = [\n  [\"a.gm\", [{ \"file\" = \"b.gm\" }]],\n]\n",
        "chapters = [{ file = \"\\u0061.gm\", page-numbering = { style = \"arabic\" } }, \"b.gm\"]\n",
        "[[\"chapters\"]]\nfile = \"a.gm\"\n[[ chapters ]] # two\nfile = '''b.gm'''\n",
        "[[chapters]]\nfile = \"a.gm\"\n[chapters.page-numbering]\nstyle = \"arabic\"\n[[chapters]]\n\"file\" = \"b.gm\"\n",
        "[[chapters]]\r\nfile = \"a.gm\"\r\n\r\n[[chapters]]\r\nfile = \"b.gm\"\r\n",
    ] {
        assert_eq!(chapters(manifest), owned(&["a.gm", "b.gm"]), "{manifest}");
        assert_eq!(chapters_problem(manifest), None, "{manifest}");
    }
    // only the top-level key is the chapters
    assert_eq!(
        chapters("[[chapters]]\nfile = \"a.gm\"\n[other]\nchapters = [\"x.gm\"]\n"),
        owned(&["a.gm"])
    );
}

#[test]
fn the_manifests_of_golem_samples_with_chapter_tables_are_read() {
    for (manifest, count, first, last) in [
        (
            include_str!("golem-samples/chemistry.toml"),
            37,
            "cover.gm",
            "back.gm",
        ),
        (
            include_str!("golem-samples/emet-book.toml"),
            42,
            "front/title.gm",
            "back/back.gm",
        ),
        (
            include_str!("golem-samples/green-inks.toml"),
            4,
            "cover.gm",
            "back.gm",
        ),
        (
            include_str!("golem-samples/law-philosophy.toml"),
            26,
            "cover.gm",
            "back/back.gm",
        ),
        (
            include_str!("golem-samples/regex-engine.toml"),
            28,
            "cover.gm",
            "back.gm",
        ),
    ] {
        let s = settings(manifest);
        assert_eq!(s.chapters_problem, None);
        assert_eq!(s.chapters.len(), count, "{first}");
        assert_eq!(s.chapters.first().unwrap(), first);
        assert_eq!(s.chapters.last().unwrap(), last);
        // the blocks found in the text are the chapters that TOML gives
        let blocks: Vec<String> = tables::blocks(manifest)
            .into_iter()
            .filter_map(|b| b.file)
            .collect();
        assert_eq!(blocks, s.chapters);
        // each goes out and comes back with the text as it was
        for file in &s.chapters {
            let r = remove_chapters(manifest, std::slice::from_ref(file));
            assert!(!chapters(&r.src).contains(file));
            assert_eq!(chapters(&r.src).len(), count - 1);
            assert_eq!(restore_chapters(&r.src, &r.removed, None), manifest);
        }
    }
}

#[test]
fn a_manifest_being_written_still_gives_its_chapter_tables() {
    let broken = format!("{TABLES}date = \n");
    assert_eq!(
        chapters(&broken),
        owned(&["cover.gm", "chapters/01.gm", "chapters/02.gm"])
    );
    assert!(chapters_problem(&broken).is_some());
}

#[test]
fn chapters_that_cannot_be_read_are_told() {
    for (manifest, told) in [
        ("chapters = [\"a.gm\"", "TOML として読めない"),
        ("[metadata]\ntitle = \"x\"\n", "chapters がない"),
        ("chapters = \"a.gm\"\n", "配列でない"),
        ("[chapters]\nfile = \"a.gm\"\n", "配列でない"),
        ("chapters = [\"a.gm\", 1]\n", "読めない項目"),
        ("[[chapters]]\nmaster = \"body\"\n", "読めない項目"),
    ] {
        let problem = chapters_problem(manifest).unwrap_or_default();
        assert!(problem.contains(told), "{manifest}: {problem}");
    }
    assert_eq!(chapters_problem("chapters = []\n"), None);
}

#[test]
fn several_chapter_tables_go_and_come_back_with_their_comments() {
    let r = remove_chapters(TABLES, &owned(&["cover.gm", "chapters/01.gm"]));
    assert_eq!(chapters(&r.src), owned(&["chapters/02.gm"]));
    assert!(!r.src.contains("# the body"));
    assert_eq!(restore_chapters(&r.src, &r.removed, None), TABLES);
    let moved = Rename {
        from: "chapters/".into(),
        to: "body/".into(),
    };
    assert_eq!(
        chapters(&restore_chapters(&r.src, &r.removed, Some(&moved))),
        owned(&["cover.gm", "body/01.gm", "chapters/02.gm"])
    );
}

#[test]
fn a_chapter_comes_back_to_a_manifest_rewritten_in_the_other_form() {
    let array = "chapters = [\"a.gm\", { file = \"b.gm\", master = \"body\" }, \"c.gm\"]\n";
    let table = "[[chapters]]\nfile = \"a.gm\"\n\n[[chapters]]\nfile = \"b.gm\"\nmaster = \"body\"\n\n[[chapters]]\nfile = \"c.gm\"\n";
    let b = owned(&["b.gm"]);
    for (from, to) in [(array, table), (table, array)] {
        let taken = remove_chapters(from, &b).removed;
        let back = restore_chapters(&remove_chapters(to, &b).src, &taken, None);
        let read = |s: &str| toml::from_str::<toml::Table>(s).unwrap();
        assert_eq!(read(&back), read(to), "{back}");
    }
}

#[test]
fn the_only_chapter_table_comes_back_to_the_end() {
    let only = "[metadata]\ntitle = \"x\"\n\n[[chapters]]\nfile = \"a.gm\"\n";
    let r = remove_chapters(only, &owned(&["a.gm"]));
    assert_eq!(r.src, "[metadata]\ntitle = \"x\"\n\n");
    assert_eq!(restore_chapters(&r.src, &r.removed, None), only);
}

#[test]
fn a_chapter_table_is_matched_by_its_decoded_file() {
    let src = "[[chapters]]\nfile = \"\\u0061.gm\"\n\n[[chapters]]\nfile = \"b.gm\"\n";
    assert_eq!(chapters(src), owned(&["a.gm", "b.gm"]));
    let r = remove_chapters(src, &owned(&["a.gm"]));
    assert_eq!(chapters(&r.src), owned(&["b.gm"]));
    assert_eq!(restore_chapters(&r.src, &r.removed, None), src);
}
