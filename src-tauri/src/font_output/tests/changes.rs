//! What changed since an export (docs/adr/0378).
use super::super::{export_states, FontBoms, Recording};
use super::font_bom::{self, answer, boms, enables, list, notice, output};
use super::*;
use crate::platform::testkit::{set_modified, symlink};
use serde_json::{json, Value};

fn plan(f: &Fixture, targets: &[&str]) -> Value {
    font_bom::plan(f, targets, true)
}

impl Fixture {
    /// Exports `targets` and gives what is left to record.
    fn exporting(&self, args: &[&str]) -> Option<Recording> {
        self.exporting_with(args, FontBoms::Skip)
    }

    fn exporting_with(&self, args: &[&str], boms: FontBoms) -> Option<Recording> {
        let args: Vec<_> = args.iter().map(|arg| arg.to_string()).collect();
        let license = &mut |args: &[String]| enables(self, args);
        super::super::build(
            &self.golem,
            &self.root,
            &self.cache(),
            (&args, boms),
            &Stop::NEVER,
            license,
            &mut |_| None,
        )
        .unwrap()
        .expect("nothing stops this build")
        .1
    }

    fn export_writing(&self, targets: &[&str], text: &str, mutate: &str) -> Option<Recording> {
        let outputs: Vec<_> = targets.iter().map(|target| output(target)).collect();
        self.set_golem_writing(&plan(self, targets), &outputs, text, mutate);
        let mut args = vec!["build", "--profile", "prod", "--marks", "japanese"];
        args.extend(targets.iter().flat_map(|target| ["--target", target]));
        self.exporting(&args)
    }

    fn export(&self, targets: &[&str]) {
        self.export_writing(targets, "new output", "")
            .expect("the outputs were replaced")
            .write();
    }

    /// Exports `targets` with the lists of their fonts, as the writer's own build does.
    fn export_with_lists(&self, targets: &[&str]) {
        let plan = plan(self, targets);
        let outputs: Vec<_> = targets.iter().map(|target| output(target)).collect();
        let done = notice(&outputs, Some(&boms(&plan, targets)));
        self.set_golem_done(&plan, (&outputs, "new output"), &done, "");
        let mut args = vec!["build"];
        args.extend(targets.iter().flat_map(|target| ["--target", target]));
        let ktav = &mut |_: &[String], input: &str| Ok(answer(input));
        self.exporting_with(&args, FontBoms::Write(ktav))
            .expect("the outputs were replaced")
            .write();
        for target in targets {
            assert!(self.root.join(list(target)).is_file(), "{target}");
        }
    }

    fn states(&self, unsaved: &[&str]) -> Value {
        let unsaved: Vec<_> = unsaved.iter().map(|path| path.to_string()).collect();
        let states = export_states(&self.root, &self.cache(), Some(&self.golem), &unsaved);
        serde_json::to_value(states.unwrap()).unwrap()
    }

    /// The state of each output.
    fn said(&self, unsaved: &[&str]) -> Vec<(String, Value)> {
        let Value::Array(states) = self.states(unsaved) else {
            unreachable!()
        };
        states
            .into_iter()
            .map(|row| (row["target"].as_str().unwrap().into(), row["state"].clone()))
            .collect()
    }

    /// A project with the files of a book, whose PDF was exported.
    fn exported() -> Self {
        let f = Self::new();
        for file in [
            "03.gm",
            "04.gm",
            "figures/map.png",
            "plugins/a.wasm",
            "notes.txt",
            ".golem/redlines/rl-1.json",
        ] {
            f.write(file, "before");
        }
        f.export(&["pdf"]);
        assert_eq!(f.said(&[]), [pdf(same())]);
        f
    }

    fn record(&self) -> PathBuf {
        let records = self.cache().join("build-records");
        let project = fs::read_dir(records).unwrap().next().unwrap().unwrap();
        project.path().join("pdf.json")
    }
}

fn pdf(state: Value) -> (String, Value) {
    ("pdf".into(), state)
}

fn same() -> Value {
    json!({ "kind": "same" })
}

fn files(kind: &str, names: &[&str]) -> Value {
    json!({ "kind": kind, "count": names.len(), "names": names })
}

#[test]
fn adr0378_i1_i5_right_after_an_export_no_file_changed() {
    let f = Fixture::new();
    f.export(&["pdf", "pdf:bunko", "html", "epub"]);
    let states = f.states(&[]);
    let targets: Vec<_> = states.as_array().unwrap().iter().collect();
    assert_eq!(targets.len(), 4);
    for (row, target) in targets.iter().zip(["epub", "html", "pdf", "pdf:bunko"]) {
        assert_eq!(row["target"], target);
        assert_eq!(row["profile"], "prod");
        assert_eq!(row["marks"], "japanese");
        assert!(row["startedAt"].as_u64().unwrap() > 1_700_000_000);
        assert_eq!(row["state"], same());
    }
}

#[test]
fn adr0378_i1_a_galley_is_recorded_as_an_output_of_its_own() {
    let f = Fixture::new();
    f.write(".golem/redlines/rl-1.json", "before");
    f.set_golem(&plan(&f, &["pdf"]), "build/galley/book.pdf", "");
    f.exporting(&["build", "--galley"]).unwrap().write();
    let states = f.states(&[]);
    assert_eq!(states[0]["target"], "galley");
    assert_eq!(states[0]["profile"], "dev");
    assert_eq!(states[0]["marks"], Value::Null);
    assert_eq!(states[0]["state"], same());
    f.write(".golem/redlines/rl-1.json", "after");
    assert_eq!(
        f.said(&[])[0].1,
        files("changed", &[".golem/redlines/rl-1.json"])
    );
}

#[test]
fn adr0378_i1_a_file_with_other_bytes_is_named() {
    for file in [
        "03.gm",
        "figures/map.png",
        FONT,
        "plugins/a.wasm",
        "notes.txt",
    ] {
        let f = Fixture::exported();
        f.write(file, "after!");
        assert_eq!(f.said(&[]), [pdf(files("changed", &[file]))]);
    }
}

#[test]
fn adr0378_i1_a_file_that_came_or_went_is_named() {
    let f = Fixture::exported();
    f.write("figures/new/a.png", "new");
    fs::remove_file(f.root.join("04.gm")).unwrap();
    assert_eq!(
        f.said(&[]),
        [pdf(files("changed", &["04.gm", "figures/new/a.png"]))]
    );
}

#[test]
fn adr0378_i1_a_link_with_another_target_is_named() {
    let f = Fixture::new();
    f.write("v/a.gm", "a");
    f.write("v/b.gm", "a");
    symlink("v/a.gm", f.root.join("01.gm"));
    f.export(&["pdf"]);
    assert_eq!(f.said(&[]), [pdf(same())]);
    testkit::remove_link(&f.root.join("01.gm"));
    symlink("v/b.gm", f.root.join("01.gm"));
    assert_eq!(f.said(&[]), [pdf(files("changed", &["01.gm"]))]);
}

#[test]
fn adr0378_i1_a_file_replaced_at_the_same_size_and_time_is_named() {
    let f = Fixture::exported();
    let path = f.root.join("figures/map.png");
    let time = fs::metadata(&path).unwrap().modified().unwrap();
    fs::write(&path, "BEFORE").unwrap();
    set_modified(&path, time);
    assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), time);
    assert_eq!(f.said(&[]), [pdf(files("changed", &["figures/map.png"]))]);
}

#[test]
fn adr0378_i5_the_same_bytes_are_no_change() {
    let f = Fixture::exported();
    let hour = std::time::Duration::from_secs(3600);
    set_modified(&f.root.join("03.gm"), std::time::SystemTime::now() + hour);
    f.write("04.gm", "after!");
    assert_eq!(f.said(&[]), [pdf(files("changed", &["04.gm"]))]);
    f.write("04.gm", "before");
    assert_eq!(f.said(&[]), [pdf(same())]);
}

#[test]
fn adr0378_i1_five_names_are_given_and_the_rest_are_counted() {
    let f = Fixture::exported();
    for n in 1..=7 {
        f.write(&format!("new-{n}.gm"), "new");
    }
    let names: Vec<_> = (1..=5).map(|n| format!("new-{n}.gm")).collect();
    let state = json!({ "kind": "changed", "count": 7, "names": names });
    assert_eq!(f.said(&[]), [pdf(state)]);
}

#[test]
fn adr0378_i1_an_edit_that_is_not_saved_is_named() {
    let f = Fixture::exported();
    assert_eq!(
        f.said(&["03.gm", "build/html/index.html", ".aleph/a.json"]),
        [pdf(files("changed", &["03.gm"]))]
    );
    f.write("04.gm", "after!");
    assert_eq!(
        f.said(&["04.gm", "03.gm"]),
        [pdf(files("changed", &["03.gm", "04.gm"]))]
    );
}

#[test]
fn adr0378_i1_i5_an_output_left_alone_keeps_its_own_record() {
    let f = Fixture::new();
    f.write("03.gm", "before");
    f.export(&["pdf", "epub"]);
    f.write("03.gm", "after!");
    f.export(&["epub"]);
    assert_eq!(
        f.said(&[]),
        [("epub".into(), same()), pdf(files("changed", &["03.gm"]))]
    );
}

#[test]
fn adr0378_i2_a_file_changed_during_the_export_leaves_it_unknown() {
    let f = Fixture::new();
    f.write("03.gm", "before");
    f.write("04.gm", "before");
    f.write("gone.gm", "before");
    let during = "printf after > 03.gm\nprintf new > 05.gm\nrm gone.gm";
    f.export_writing(&["pdf"], "new output", during)
        .unwrap()
        .write();
    let unsettled = files("unsettled", &["03.gm", "05.gm", "gone.gm"]);
    assert_eq!(f.said(&[]), [pdf(unsettled)]);
    f.write("04.gm", "after!");
    assert_eq!(f.said(&[]), [pdf(files("changed", &["04.gm"]))]);
}

#[test]
fn adr0378_i1_i2_outputs_that_aleph_did_not_put_there_are_unknown() {
    let unknown = json!({ "kind": "outputs-changed" });
    let f = Fixture::exported();
    f.write("build/pdf/book.pdf", "NEW OUTPUT");
    assert_eq!(f.said(&[]), [pdf(unknown.clone())]);

    let f = Fixture::new();
    f.export(&["html"]);
    f.write("build/html/images/more.png", "more");
    assert_eq!(f.said(&[]), [("html".into(), unknown.clone())]);
    fs::remove_dir_all(f.root.join("build/html/images")).unwrap();
    assert_eq!(f.said(&[]), [("html".into(), same())]);
    fs::remove_file(f.root.join("build/html/index.html")).unwrap();
    assert_eq!(f.said(&[]), [("html".into(), unknown)]);
}

#[test]
fn adr0378_i2_an_output_without_a_record_it_can_read_is_unknown() {
    let unknown = json!({ "kind": "no-record" });
    let f = Fixture::exported();
    f.write("build/cover/cover.pdf", "cover");
    f.write("build/pdf-outputs/a b/book.pdf", "pdf");
    let states = f.states(&[]);
    assert_eq!(
        states[0],
        json!({ "target": "cover", "profile": null, "marks": null, "startedAt": null, "state": unknown })
    );
    fs::remove_dir_all(f.root.join("build/cover")).unwrap();
    fs::remove_dir_all(f.root.join("build/pdf-outputs")).unwrap();

    let record = f.record();
    let text = fs::read_to_string(&record).unwrap();
    let other = text.replacen("\"version\":1", "\"version\":2", 1);
    assert_ne!(text, other);
    for broken in ["", "{}", &text[..text.len() / 2], &other] {
        fs::write(&record, broken).unwrap();
        assert_eq!(f.said(&[]), [pdf(unknown.clone())], "{broken}");
    }
    fs::write(&record, text).unwrap();
    assert_eq!(f.said(&[]), [pdf(same())]);
    fs::remove_file(&record).unwrap();
    assert_eq!(f.said(&[]), [pdf(unknown)]);
}

#[cfg(unix)]
#[test]
fn adr0378_i2_what_cannot_be_read_is_unknown_and_not_changed() {
    use testkit::set_mode;
    let f = Fixture::exported();
    for (path, mode) in [("03.gm", 0o644), ("figures", 0o755)] {
        set_mode(f.root.join(path), 0);
        let said = f.said(&[]);
        set_mode(f.root.join(path), mode);
        assert_eq!(said, [pdf(files("unreadable", &[path]))]);
    }
    let output = f.root.join("build/pdf/book.pdf");
    set_mode(&output, 0);
    let said = f.said(&[]);
    set_mode(&output, 0o644);
    assert_eq!(said, [pdf(files("unreadable", &["build/pdf/book.pdf"]))]);
}

#[cfg(unix)]
#[test]
fn adr0378_i2_a_file_unreadable_during_the_export_leaves_it_unknown() {
    let f = Fixture::new();
    f.write("03.gm", "before");
    testkit::set_mode(f.root.join("03.gm"), 0);
    f.export(&["pdf"]);
    testkit::set_mode(f.root.join("03.gm"), 0o644);
    assert_eq!(f.said(&[]), [pdf(files("unsettled", &["03.gm"]))]);
}

#[test]
fn adr0378_i1_i2_another_golem_leaves_the_outputs_unknown() {
    let f = Fixture::exported();
    f.set_golem(&plan(&f, &["pdf"]), "build/pdf/book.pdf", "true");
    assert_eq!(f.said(&[]), [pdf(json!({ "kind": "golem-replaced" }))]);
    let states = export_states(&f.root, &f.cache(), None, &[]).unwrap();
    assert_eq!(
        serde_json::to_value(states).unwrap()[0]["state"],
        json!({ "kind": "golem-replaced" })
    );
    f.write("03.gm", "after!");
    assert_eq!(f.said(&[]), [pdf(files("changed", &["03.gm"]))]);
}

#[test]
fn adr0378_i2_i3_an_export_without_a_place_for_its_record_succeeds() {
    let f = Fixture::new();
    fs::write(f.cache().join("build-records"), "a file").unwrap();
    f.export(&["pdf"]);
    assert_eq!(
        fs::read_to_string(f.root.join("build/pdf/book.pdf")).unwrap(),
        "new output"
    );
    assert_eq!(f.said(&[]), [pdf(json!({ "kind": "no-record" }))]);
}

#[test]
fn adr0378_i6_an_output_that_is_not_in_build_is_not_given() {
    let f = Fixture::new();
    assert_eq!(f.said(&[]), []);
    f.export(&["pdf", "epub"]);
    fs::remove_dir_all(f.root.join("build/epub")).unwrap();
    assert_eq!(f.said(&[]), [pdf(same())]);
    fs::remove_dir_all(f.root.join("build")).unwrap();
    assert_eq!(f.said(&[]), []);
}

#[test]
fn adr0378_i5_what_the_finder_git_golem_and_aleph_keep_is_no_change() {
    let f = Fixture::exported();
    for file in [
        "build/.DS_Store",
        "build/pdf/.DS_Store",
        "build/a.txt",
        ".DS_Store",
        "figures/.DS_Store",
        ".git/index",
        "sub/.git/index",
        ".golem/cache/galley/a",
        ".golem/kept-pdf/a.pdf",
        ".aleph/notes.json",
        ".aleph-output-1/build/a",
    ] {
        f.write(file, "kept");
    }
    assert_eq!(f.said(&[]), [pdf(same())]);
    f.write("sub/build/a.gm", "a");
    f.write("sub/.aleph/a.json", "a");
    assert_eq!(
        f.said(&[]),
        [pdf(files(
            "changed",
            &["sub/.aleph/a.json", "sub/build/a.gm"]
        ))]
    );
}

#[test]
fn adr0378_i3_recording_and_looking_change_no_file_of_the_project() {
    let f = Fixture::new();
    f.write("03.gm", "before");
    let recording = f.export_writing(&["pdf"], "new output", "").unwrap();
    let placed = snapshot(&f.root);
    recording.write();
    f.states(&["03.gm"]);
    assert_eq!(snapshot(&f.root), placed);
}

#[test]
fn adr0378_i2_a_text_that_golem_writes_by_itself_has_no_record() {
    let f = Fixture::new();
    let mut plan = plan(&f, &[]);
    plan["targets"] = json!(["text", "markdown"]);
    f.set_golem_files(&plan, &["build/text/book.txt"], "");
    f.exporting(&["build", "--target", "text", "--target", "markdown"])
        .unwrap()
        .write();
    assert_eq!(f.said(&[]), [("text".into(), same())]);
    assert!(f.exporting(&["build", "--target", "text"]).is_none());
    assert_eq!(
        f.said(&[]),
        [("text".into(), json!({ "kind": "no-record" }))]
    );
}

#[test]
fn adr0378_i1_the_last_export_is_the_one_recorded() {
    let f = Fixture::new();
    f.write("03.gm", "before");
    let first = f.export_writing(&["pdf"], "first", "").unwrap();
    f.write("03.gm", "after!");
    let second = f.export_writing(&["pdf"], "second", "").unwrap();
    second.write();
    first.write();
    assert_eq!(f.said(&[]), [pdf(same())]);
}

#[test]
fn adr0378_i2_a_look_waits_for_the_record_of_an_export_that_ended() {
    let f = Fixture::new();
    f.export(&["pdf"]);
    let recording = f.export_writing(&["pdf"], "second", "").unwrap();
    assert!(!f.record().exists(), "the record of the output that went");
    std::thread::scope(|scope| {
        let look = scope.spawn(|| export_states(&f.root, &f.cache(), Some(&f.golem), &[]).unwrap());
        std::thread::sleep(std::time::Duration::from_millis(200));
        assert!(!look.is_finished());
        recording.write();
        let states = serde_json::to_value(look.join().unwrap()).unwrap();
        assert_eq!(states[0]["state"], same());
    });
}

#[test]
fn adr0378_i3_a_failed_export_keeps_the_record_of_the_outputs_it_left() {
    let f = Fixture::exported();
    f.set_golem(&plan(&f, &["pdf"]), "build/pdf/book.pdf", "exit 3");
    let args = ["build", "--target", "pdf"];
    assert!(f.exporting(&args).is_none());
    assert_eq!(f.said(&[]), [pdf(json!({ "kind": "golem-replaced" }))]);
}

#[test]
fn adr0378_i1_i6_the_list_of_the_fonts_is_a_part_of_its_output() {
    let targets = ["epub", "html", "pdf", "pdf:bunko"];
    let same = targets.map(|target| (target.to_owned(), same()));
    for replaced in targets {
        for mutate in [
            |path: &Path| fs::write(path, "another list"),
            |path: &Path| fs::remove_file(path),
        ] {
            let f = Fixture::new();
            f.export_with_lists(&targets);
            assert_eq!(f.said(&[]), same);
            mutate(&f.root.join(list(replaced))).unwrap();
            let mut expected = same.clone();
            let row = expected.iter_mut().find(|row| row.0 == replaced).unwrap();
            row.1 = json!({ "kind": "outputs-changed" });
            assert_eq!(f.said(&[]), expected, "{replaced}");
        }
    }
}

#[test]
fn adr0378_i1_i6_the_list_of_html_has_no_row_without_html() {
    let f = Fixture::new();
    f.export_with_lists(&["html", "epub"]);
    fs::remove_dir_all(f.root.join("build/html")).unwrap();
    assert_eq!(f.said(&[]), [("epub".to_owned(), same())]);
    // html without bundled fonts leaves no list, and one that comes later is not of that export
    f.export(&["html"]);
    assert_eq!(f.said(&[])[1], ("html".to_owned(), same()));
    f.write(list("html"), "a list");
    assert_eq!(f.said(&[])[1].1, json!({ "kind": "outputs-changed" }));
    // where the list would be cannot be looked into
    fs::remove_dir_all(f.root.join("build/font-bom")).unwrap();
    f.write("build/font-bom/html", "a file");
    let unread = files("unreadable", &["build/font-bom/html"]);
    assert_eq!(f.said(&[])[1].1, unread);
}
