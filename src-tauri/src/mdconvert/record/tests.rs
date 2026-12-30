// The records of imports (docs/adr/0368).
use super::*;
use crate::fsops::testdir::fresh;

fn put(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn record(root: &Path, manuscript: &str, source: &str) {
    let record = ImportRecord::new(source.into(), Dialect::Gfm, "# 章\n".into());
    put(
        &root.join(IMPORTS).join(format!("{manuscript}.json")),
        &record.text(),
    );
}

/// Applies the writes at their paths after the move.
fn apply(writes: Vec<DiskWrite>, from: &Path, to: &Path) {
    for w in writes {
        let path = tree_move::moved(&w.path, from, to);
        assert_eq!(
            fs::read_to_string(&path).ok(),
            w.before,
            "{}",
            path.display()
        );
        match w.after {
            Some(text) => put(&path, &text),
            None => fs::remove_file(path).unwrap(),
        }
    }
}

fn sources(workspace: &Path, projects: &[PathBuf]) -> Vec<(String, String)> {
    every(workspace, projects)
        .into_iter()
        .map(|f| {
            let name = |p: PathBuf| slashed(p.strip_prefix(workspace).unwrap()).unwrap();
            let source = f.source().unwrap();
            (name(f.manuscript), name(source))
        })
        .collect()
}

#[test]
fn adr0368_i10_a_record_is_one_line_and_reads_back() {
    let made = ImportRecord::new("章/01.md".into(), Dialect::Zenn, "# 貯める\n\n…".into());
    let text = made.text();
    assert_eq!(text.matches('\n').count(), 1);
    assert!(text.starts_with("{\"version\":1,\"source\":\"章/01.md\",\"dialect\":\"zenn\",\"markdown\":\"# 貯める\\n\\n…\",\"sha256\":\""));
    assert_eq!(ImportRecord::read(&text), Read::Good(made));
}

#[test]
fn adr0368_i10_a_broken_or_newer_record_is_told_apart() {
    let text = ImportRecord::new("a.md".into(), Dialect::Gfm, "# 章\n".into()).text();
    let broken = |t: &str| matches!(ImportRecord::read(t), Read::Broken(_));
    assert!(broken(&text[..text.len() / 2]));
    assert!(broken(&text.replace("章", "節")));
    assert!(broken(&text.replace("gfm", "zenn")));
    assert!(broken(&text.replace("gfm", "other")));
    assert!(broken(""));
    assert!(broken("{\"version\":0}"));
    assert_eq!(
        ImportRecord::read("{\"version\":2,\"what\":[]}"),
        Read::Newer(2)
    );
}

#[test]
fn adr0368_i10_a_record_is_in_the_innermost_project_or_the_workspace() {
    let w = fresh("record-root").canonicalize().unwrap();
    put(&w.join("book/manifest.toml"), "");
    put(&w.join("book/cover/manifest.toml"), "");
    let place = |m: &str| Slot::of(&w, &w.join(m)).unwrap().path;
    assert_eq!(place("a.gm"), w.join(".aleph/imports/a.gm.json"));
    assert_eq!(
        place("book/chapters/01.gm"),
        w.join("book/.aleph/imports/chapters/01.gm.json")
    );
    assert_eq!(
        place("book/cover/a.gm"),
        w.join("book/cover/.aleph/imports/a.gm.json")
    );
}

#[test]
fn adr0368_a4_the_first_record_of_a_root_brings_the_attributes_of_git() {
    let w = fresh("record-attributes").canonicalize().unwrap();
    let slot = Slot::of(&w, &w.join("a.gm")).unwrap();
    let writes = || {
        slot.writes(&w, &w.join("a.md"), Dialect::Gfm, "# 章\n".into())
            .unwrap()
    };
    let first = writes();
    assert_eq!(first.len(), 2);
    assert_eq!(first[0].path, w.join(".aleph/imports/.gitattributes"));
    assert_eq!(first[0].after.as_deref(), Some("*.json -merge\n"));
    put(&first[0].path, "手で変えた");
    assert_eq!(writes().len(), 1);
}

#[test]
fn adr0368_i5_a_record_follows_its_manuscript_and_its_markdown() {
    // what moves, and the manuscript and the Markdown the record has after it
    for (from, to, manuscript, source) in [
        (
            "book/ch/01.gm",
            "book/ch/一.gm",
            "book/ch/一.gm",
            "book/ch/01.md",
        ),
        (
            "book/ch/01.md",
            "book/ch/一.md",
            "book/ch/01.gm",
            "book/ch/一.md",
        ),
        ("book/ch", "book/章", "book/章/01.gm", "book/章/01.md"),
        ("book/ch/01.gm", "01.gm", "01.gm", "book/ch/01.md"),
        ("book/ch/01.md", "01.md", "book/ch/01.gm", "01.md"),
        ("book/ch", "other/ch", "other/ch/01.gm", "other/ch/01.md"),
        ("book", "本", "本/ch/01.gm", "本/ch/01.md"),
        ("other", "ほか", "book/ch/01.gm", "book/ch/01.md"),
    ] {
        let w = fresh("record-moves").canonicalize().unwrap();
        put(&w.join("book/manifest.toml"), "");
        put(&w.join("other/manifest.toml"), "");
        put(&w.join("book/ch/01.gm"), "");
        put(&w.join("book/ch/01.md"), "");
        record(&w.join("book"), "ch/01.gm", "ch/01.md");
        let projects = [w.join("book"), w.join("other")];
        let (from, to) = (w.join(from), w.join(to));
        let writes = moves(&w, &projects, &from, &to).unwrap();
        fs::rename(&from, &to).unwrap();
        apply(writes, &from, &to);
        let after = projects.map(|p| tree_move::moved(&p, &from, &to));
        assert_eq!(
            sources(&w, &after),
            [(manuscript.to_owned(), source.to_owned())],
            "{} to {}",
            from.display(),
            to.display()
        );
    }
}

#[test]
fn adr0368_i5_a_record_left_at_the_new_place_is_replaced() {
    let w = fresh("record-stale").canonicalize().unwrap();
    record(&w, "a.gm", "a.md");
    record(&w, "b.gm", "old.md");
    let (from, to) = (w.join("a.gm"), w.join("b.gm"));
    apply(moves(&w, &[], &from, &to).unwrap(), &from, &to);
    assert_eq!(sources(&w, &[]), [("b.gm".into(), "a.md".into())]);
}

#[test]
fn adr0368_i5_the_records_move_or_stay_with_the_plan_of_the_tree() {
    for fails in [false, true] {
        let w = fresh("record-apply").canonicalize().unwrap();
        for name in [
            "a/manifest.toml",
            "b/manifest.toml",
            "a/ch/01.gm",
            "a/ch/01.md",
        ] {
            put(&w.join(name), name);
        }
        record(&w.join("a"), "ch/01.gm", "ch/01.md");
        let projects = [w.join("a"), w.join("b")];
        let (from, to) = (w.join("a/ch"), w.join("b/ch"));
        let mut writes = moves(&w, &projects, &from, &to).unwrap();
        if fails {
            writes.push(DiskWrite {
                path: w.join("a/manifest.toml"),
                before: Some("古い中身".into()),
                after: Some("新しい中身".into()),
            });
        }
        let plan = tree_move::Plan {
            workspace: w.clone(),
            from,
            to,
            rename: false,
            documents: vec![],
            directories: vec![],
            writes,
        };
        let out = tree_move::apply(&plan, std::slice::from_ref(&w), None);
        assert_eq!(out.is_ok_and(|o| o.error.is_none()), !fails);
        let root = if fails { "a" } else { "b" };
        assert_eq!(
            sources(&w, &projects),
            [(format!("{root}/ch/01.gm"), format!("{root}/ch/01.md"))]
        );
        assert!(w.join(root).join("ch/01.gm").is_file());
        assert_eq!(w.join("b/.aleph").exists(), !fails);
    }
}
