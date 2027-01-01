// Importing Markdown again (docs/adr/0368). The converter is one that gives the Markdown back.
use super::*;
use crate::mdconvert::tests::{apply_with_golem, preview_with_golem};
use std::fs;

const FAKE: &str = "input=$(cat; printf x)\ncase \"$input\" in *変換できない*) echo '読めません' >&2; exit 1;; esac\nprintf '%s' \"${input%x}\"\n";

struct Book {
    root: PathBuf,
    records: PathBuf,
    golem: PathBuf,
    reach: Reach,
}

impl Book {
    fn new() -> Self {
        let root = crate::fsops::testdir::fresh("reimport")
            .canonicalize()
            .unwrap();
        fs::write(root.join("manifest.toml"), "chapters = []\n").unwrap();
        fs::create_dir(root.join("chapters")).unwrap();
        Self {
            golem: crate::platform::testkit::fake_tool(&root, "fake-golem", FAKE),
            records: crate::fsops::testdir::fresh("reimport-journal"),
            reach: Reach {
                roots: vec![root.clone()],
                ..Reach::default()
            },
            root,
        }
    }

    fn at(&self, name: &str) -> PathBuf {
        self.root.join(name)
    }

    fn put(&self, name: &str, text: &str) {
        let path = self.at(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn text(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.at(name)).ok()
    }

    fn roots(&self) -> [PathBuf; 1] {
        [self.root.clone()]
    }

    fn plan(&self, md: &str, gm: Option<&str>) -> Result<Preparation> {
        let gm = gm.map(|gm| self.at(gm));
        prepare(
            &self.reach,
            &self.roots(),
            &self.at(md),
            None,
            ImportFormat::Gfm,
            gm.as_deref(),
        )
    }

    fn route(&self, md: &str) -> Result<Route> {
        locate(&self.plan(md, None)?, false)
    }

    /// Converts as a new manuscript, or over the whole of the one that is there.
    fn convert(&self, md: &str) {
        let shown =
            preview_with_golem(&self.golem, &self.reach, self.plan(md, None).unwrap(), None)
                .unwrap();
        apply_with_golem(
            &self.golem,
            &self.reach,
            self.plan(md, None).unwrap(),
            &self.roots(),
            &self.records,
            &shown.revision,
            shown.overwrite,
            false,
            None,
        )
        .unwrap();
    }

    fn preview(&self, md: &str, gm: &str) -> ReimportPreview {
        match preview(
            &self.golem,
            &self.reach,
            &self.plan(md, Some(gm)).unwrap(),
            None,
        )
        .unwrap()
        {
            Reimport::Ready(preview) => *preview,
            Reimport::NoBase { reason } => panic!("{reason}"),
        }
    }

    fn save(
        &self,
        md: &str,
        gm: &str,
        revision: &str,
        picks: &[Option<Pick>],
    ) -> Result<ReimportOutcome> {
        save(
            &self.golem,
            &self.reach,
            self.plan(md, Some(gm))?,
            &self.roots(),
            &self.records,
            revision,
            picks,
            true,
            None,
        )
    }

    /// The manuscript, its record and the manifest.
    fn three(&self) -> [Option<String>; 3] {
        ["chapters/01.gm", RECORD, "manifest.toml"].map(|name| self.text(name))
    }
}

const RECORD: &str = ".aleph/imports/chapters/01.gm.json";
const FIRST: &str = "# 貯める\n\n第一段落。\n\n第二段落。\n\n第三段落。\n";

/// A chapter imported once, that the editor and the author changed at different places.
fn changed() -> Book {
    let book = Book::new();
    book.put("chapters/01.md", FIRST);
    book.convert("chapters/01.md");
    book.put(
        "chapters/01.gm",
        "@label sec-save\n# 貯める\n\n第一段落を直した。\n\n第二段落。\n\n第三段落。\n",
    );
    book.put(
        "chapters/01.md",
        &FIRST.replace("第三段落。", "第三段落を足した。"),
    );
    book
}

/// The same, with one place both changed.
fn disputed() -> Book {
    let book = changed();
    book.put(
        "chapters/01.md",
        &FIRST.replace("第一段落。", "はじめの段落。"),
    );
    book
}

const AGAIN: &str =
    "@label sec-save\n# 貯める\n\n第一段落を直した。\n\n第二段落。\n\n第三段落を足した。\n";

#[test]
fn adr0368_a2_i6_both_changes_are_kept_and_the_next_import_has_none() {
    let book = changed();
    assert!(matches!(
        book.route("chapters/01.md").unwrap(),
        Route::Again { dialect: Dialect::Gfm, other: None, destination } if destination == book.at("chapters/01.gm")
    ));
    let shown = book.preview("chapters/01.md", "chapters/01.gm");
    assert!(!shown.unchanged && shown.places.is_empty());
    let out = book
        .save("chapters/01.md", "chapters/01.gm", &shown.revision, &[])
        .unwrap();
    assert_eq!(book.text("chapters/01.gm").unwrap(), AGAIN);
    assert!(out.chapter_registered);
    assert_eq!(
        book.text("manifest.toml").unwrap(),
        "chapters = [\"chapters/01.gm\"]\n"
    );
    assert!(book.preview("chapters/01.md", "chapters/01.gm").unchanged);
}

#[test]
fn adr0368_a3_the_records_go_with_the_project_to_another_place() {
    let book = changed();
    let other = Book::new();
    for name in ["chapters/01.gm", "chapters/01.md", RECORD] {
        other.put(name, &book.text(name).unwrap());
    }
    let shown = other.preview("chapters/01.md", "chapters/01.gm");
    other
        .save("chapters/01.md", "chapters/01.gm", &shown.revision, &[])
        .unwrap();
    assert_eq!(other.text("chapters/01.gm").unwrap(), AGAIN);
}

#[test]
fn adr0368_i4_nothing_is_written_while_a_place_is_open() {
    let book = disputed();
    let before = book.three();
    let shown = book.preview("chapters/01.md", "chapters/01.gm");
    assert_eq!(shown.places.len(), 1);
    for picks in [&[][..], &[None]] {
        let err = book
            .save("chapters/01.md", "chapters/01.gm", &shown.revision, picks)
            .unwrap_err();
        assert!(err.contains("1 か所"), "{err}");
        assert_eq!(book.three(), before);
    }
    book.save(
        "chapters/01.md",
        "chapters/01.gm",
        &shown.revision,
        &[Some(Pick::Author)],
    )
    .unwrap();
    assert!(book
        .text("chapters/01.gm")
        .unwrap()
        .contains("はじめの段落。"));
}

#[test]
fn adr0368_i5_a_change_made_while_choosing_stops_the_save() {
    for (name, text) in [
        ("chapters/01.gm", "外で直した。\n"),
        ("chapters/01.md", "# 別の版\n"),
        ("manifest.toml", "chapters = [ ]\n"),
    ] {
        let book = changed();
        let shown = book.preview("chapters/01.md", "chapters/01.gm");
        book.put(name, text);
        let before = book.three();
        assert!(book
            .save("chapters/01.md", "chapters/01.gm", &shown.revision, &[])
            .is_err());
        assert_eq!(book.three(), before, "{name}");
    }
    // the record: another import of the same text by another writer
    let book = changed();
    let shown = book.preview("chapters/01.md", "chapters/01.gm");
    let record =
        record::ImportRecord::new("chapters/01.md".into(), Dialect::Zenn, FIRST.into()).text();
    book.put(RECORD, &record);
    let before = book.three();
    assert!(book
        .save("chapters/01.md", "chapters/01.gm", &shown.revision, &[])
        .is_err());
    assert_eq!(book.three(), before);
}

#[test]
fn adr0368_i5_the_undo_puts_the_manuscript_and_its_record_back() {
    let book = changed();
    let before = book.three();
    let shown = book.preview("chapters/01.md", "chapters/01.gm");
    let undo = |out: ReimportOutcome| {
        let writes = out
            .undo
            .into_iter()
            .map(|u| DiskWrite {
                path: u.path,
                before: u.before,
                after: u.after,
            })
            .collect();
        let plan = WritePlan {
            workspace: out.workspace,
            documents: vec![],
            writes,
        };
        tree_move::apply_writes(&plan, &book.roots(), None)
    };
    let saved = |revision: &str| book.save("chapters/01.md", "chapters/01.gm", revision, &[]);
    let out = saved(&shown.revision).unwrap();
    assert_eq!(undo(out).unwrap().error, None);
    assert_eq!(book.three()[..2], before[..2]);

    // changed since: it stays as it is
    let shown = book.preview("chapters/01.md", "chapters/01.gm");
    let out = saved(&shown.revision).unwrap();
    book.put("chapters/01.gm", "その後に直した。\n");
    let after = book.three();
    assert!(undo(out).map_or(true, |out| out.error.is_some()));
    assert_eq!(book.three(), after);
}

#[test]
fn adr0368_i10_a_manuscript_without_a_usable_record_is_not_merged() {
    let gm = "手で書いた原稿。\n";
    let good = record::ImportRecord::new("chapters/01.md".into(), Dialect::Gfm, FIRST.into());
    let wrong = good.text().replace("第一", "第二");
    for record in [None, Some(&good.text()[..40]), Some(&wrong)] {
        let book = Book::new();
        book.put("chapters/01.md", FIRST);
        book.put("chapters/01.gm", gm);
        if let Some(text) = record {
            book.put(RECORD, text);
        }
        assert!(matches!(
            book.route("chapters/01.md").unwrap(),
            Route::NoBase { reason, .. } if reason.is_some() == record.is_some()
        ));
        assert_eq!(book.text("chapters/01.gm").unwrap(), gm);
    }
    let book = Book::new();
    let base = record::ImportRecord::new(
        "chapters/01.md".into(),
        Dialect::Gfm,
        "変換できない\n".into(),
    );
    book.put("chapters/01.md", FIRST);
    book.put("chapters/01.gm", gm);
    book.put(RECORD, &base.text());
    let plan = book.plan("chapters/01.md", Some("chapters/01.gm")).unwrap();
    assert!(matches!(
        preview(&book.golem, &book.reach, &plan, None).unwrap(),
        Reimport::NoBase { reason } if reason.contains("もう一度変換できませんでした")
    ));
}

#[test]
fn adr0368_i5_i10_a_record_of_a_newer_aleph_stops_the_import() {
    let book = Book::new();
    book.put("chapters/01.md", FIRST);
    book.put("chapters/01.gm", "原稿\n");
    book.put(RECORD, "{\"version\":2}\n");
    let before = book.three();
    assert!(book
        .route("chapters/01.md")
        .unwrap_err()
        .contains("新しい Aleph"));
    // nor is it written over by an overwrite of the whole manuscript
    let plan = || book.plan("chapters/01.md", None).unwrap();
    let shown = preview_with_golem(&book.golem, &book.reach, plan(), None).unwrap();
    assert!(apply_with_golem(
        &book.golem,
        &book.reach,
        plan(),
        &book.roots(),
        &book.records,
        &shown.revision,
        true,
        false,
        None
    )
    .is_err());
    assert_eq!(book.three(), before);
}

#[test]
fn adr0368_a5_a_recorded_markdown_is_the_base_of_the_next_import() {
    let book = Book::new();
    let gm = FIRST.replace("第一段落。", "[index reading=だんらく: 段落]第一段落。");
    book.put("chapters/01.md", FIRST);
    book.put("chapters/01.gm", &gm);
    adopt(
        &book.golem,
        &book.reach,
        &book.plan("chapters/01.md", Some("chapters/01.gm")).unwrap(),
        &book.roots(),
        &book.records,
        None,
    )
    .unwrap();
    assert_eq!(book.text("chapters/01.gm").unwrap(), gm);
    book.put("chapters/01.md", &FIRST.replace("第三", "最後の"));
    let shown = book.preview("chapters/01.md", "chapters/01.gm");
    assert!(shown.places.is_empty());
    assert_eq!(shown.settled.text, gm.replace("第三", "最後の"));
}

#[test]
fn adr0368_i5_a_file_with_an_unsettled_git_conflict_stops_the_import() {
    let book = changed();
    let repo = git2::Repository::init(&book.root).unwrap();
    let mut index = repo.index().unwrap();
    let id = repo.blob(b"x").unwrap();
    let entry = |stage: u16| git2::IndexEntry {
        ctime: git2::IndexTime::new(0, 0),
        mtime: git2::IndexTime::new(0, 0),
        dev: 0,
        ino: 0,
        mode: 0o100_644,
        uid: 0,
        gid: 0,
        file_size: 0,
        id,
        flags: stage << 12,
        flags_extended: 0,
        path: b"chapters/01.gm".to_vec(),
    };
    for stage in 1..=3 {
        index.add(&entry(stage)).unwrap();
    }
    index.write().unwrap();
    book.put(
        "chapters/01.gm",
        "<<<<<<< ours\n甲\n=======\n乙\n>>>>>>> theirs\n",
    );
    let err = book.route("chapters/01.md").unwrap_err();
    assert!(err.contains("先に競合を直して"), "{err}");
}

#[test]
fn adr0368_i10_the_record_tells_which_manuscript_a_markdown_goes_to() {
    let gone = |book: &Book, name: &str| fs::remove_file(book.at(name)).unwrap();
    // renamed in Aleph: the record names it
    let book = changed();
    fs::rename(book.at("chapters/01.gm"), book.at("chapters/一.gm")).unwrap();
    let record = book.text(RECORD).unwrap();
    book.put(".aleph/imports/chapters/一.gm.json", &record);
    gone(&book, RECORD);
    assert!(matches!(
        book.route("chapters/01.md").unwrap(),
        Route::Again { destination, .. } if destination == book.at("chapters/一.gm")
    ));
    // two records name it
    book.put("chapters/02.gm", "原稿\n");
    book.put(".aleph/imports/chapters/02.gm.json", &record);
    assert!(matches!(
        book.route("chapters/01.md").unwrap(),
        Route::Choose { manuscripts } if manuscripts.len() == 2
    ));
    // the manuscript was renamed outside
    let book = changed();
    fs::rename(book.at("chapters/01.gm"), book.at("chapters/x.gm")).unwrap();
    assert_eq!(
        book.route("chapters/01.md").unwrap(),
        Route::Missing {
            manuscript: book.at("chapters/01.gm")
        }
    );
    // the Markdown was renamed outside
    let book = changed();
    fs::rename(book.at("chapters/01.md"), book.at("chapters/intro.md")).unwrap();
    assert_eq!(
        book.route("chapters/intro.md").unwrap(),
        Route::Renamed {
            manuscripts: vec![book.at("chapters/01.gm")],
            sources: vec![book.at("chapters/01.md")]
        }
    );
    let shown = book.preview("chapters/intro.md", "chapters/01.gm");
    book.save("chapters/intro.md", "chapters/01.gm", &shown.revision, &[])
        .unwrap();
    assert!(book
        .text(RECORD)
        .unwrap()
        .contains("\"source\":\"chapters/intro.md\""));
    // the manuscript of the same name came from another Markdown
    book.put("chapters/01.md", FIRST);
    assert!(matches!(
        book.route("chapters/01.md").unwrap(),
        Route::Again { other: Some(other), .. } if other == book.at("chapters/intro.md")
    ));
    // a chapter whose Markdown is gone is listed at the next import of the project
    gone(&book, "chapters/intro.md");
    book.put("02.md", FIRST);
    let shown = preview_with_golem(
        &book.golem,
        &book.reach,
        book.plan("02.md", None).unwrap(),
        None,
    )
    .unwrap();
    assert_eq!(shown.orphans, [book.at("chapters/01.gm")]);
}

#[test]
fn adr0368_i10_an_overwrite_from_latex_takes_the_record_away() {
    let book = changed();
    book.put("chapters/01.tex", "本文\n");
    let plan = || {
        prepare(
            &book.reach,
            &book.roots(),
            &book.at("chapters/01.tex"),
            None,
            ImportFormat::Latex,
            None,
        )
        .unwrap()
    };
    let golem = crate::platform::testkit::fake_tool(
        &book.root,
        "latex-golem",
        "cat > /dev/null\ncat <<'E'\n{\"schema\":1,\"gm\":\"本文\\n\",\"style\":{\"status\":\"none\"}}\nE\n",
    );
    let shown = preview_with_golem(&golem, &book.reach, plan(), None).unwrap();
    apply_with_golem(
        &golem,
        &book.reach,
        plan(),
        &book.roots(),
        &book.records,
        &shown.revision,
        true,
        false,
        None,
    )
    .unwrap();
    assert_eq!(book.text(RECORD), None);
    assert_eq!(book.text("chapters/01.gm").unwrap(), "本文\n");
}
