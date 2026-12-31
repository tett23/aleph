//! docs/adr/0373
use super::grammars::{apply, bundle, names, plan};
use super::*;
use crate::fsops::testdir;
use std::cell::Cell;

const NIM: &[u8] = b"# Nim\r\n%module Nim\nToks <- .*";
const LINE: &str = "nim = \"grammars/nim.hpeg\"\n";

struct Book {
    bundle: PathBuf,
    project: PathBuf,
    roots: Roots,
}

fn put(root: &Path, rel: &str, bytes: impl AsRef<[u8]>) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

/// A project with `style`, beside the bundled grammars of nim and zig.
fn book(name: &str, style: &str) -> Book {
    let temp = testdir::fresh(&format!("grammars-{name}"));
    let bundle = temp.join("resources/golem-grammars");
    put(&bundle, "nim.hpeg", NIM);
    put(&bundle, "zig.hpeg", "%module Zig\n");
    put(&bundle, "LICENSE", "MIT License of golem\n");
    put(&temp, "resources/x.hpeg", "outside the grammars");
    let project = temp.join("workspace/book");
    put(&project, "manifest.toml", "chapters = [\"a.gm\"]\n");
    put(&project, "a.gm", "text\n");
    put(&project, "style.toml", style);
    Book {
        bundle,
        project,
        roots: Roots {
            workspaces: vec![temp.join("workspace")],
            shared: None,
            plugins: temp.join("plugins"),
            disabled: vec![],
        },
    }
}

impl Book {
    fn add(&self, name: &str) -> Result<()> {
        let plan = plan(Some(&self.bundle), &self.roots, &self.project, name)?;
        self.confirmed(name, &plan.revision)
    }

    fn confirmed(&self, name: &str, revision: &str) -> Result<()> {
        apply(
            Some(&self.bundle),
            &self.roots,
            &self.project,
            name,
            revision,
            |_| Ok(()),
        )
    }

    fn style(&self) -> String {
        fs::read_to_string(self.project.join("style.toml")).unwrap()
    }

    /// Every entry of the project; a directory has no bytes.
    fn entries(&self) -> BTreeMap<PathBuf, Option<Vec<u8>>> {
        fn walk(dir: &Path, found: &mut BTreeMap<PathBuf, Option<Vec<u8>>>) {
            for entry in fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(&path, found);
                    found.insert(path, None);
                } else {
                    let bytes = fs::read(&path).unwrap();
                    found.insert(path, Some(bytes));
                }
            }
        }
        let mut found = BTreeMap::new();
        walk(&self.project, &mut found);
        found
    }

    /// Asserts that adding `name` fails with `reason` and leaves the project as it was.
    fn refuses(&self, name: &str, reason: &str) {
        let before = self.entries();
        let error = self.add(name).unwrap_err();
        assert!(error.contains(reason), "{error}");
        assert_eq!(self.entries(), before);
    }
}

#[test]
fn adr0373_i1_i4_a_style_without_the_table_gets_the_table_and_one_line() {
    let old = "[code.colors]\nkeyword = \"#123456\" # 藍";
    for (style, after) in [
        (old.to_owned(), format!("{old}\n\n[code.grammars]\n{LINE}")),
        (
            format!("{old}\n"),
            format!("{old}\n\n[code.grammars]\n{LINE}"),
        ),
        (String::new(), format!("[code.grammars]\n{LINE}")),
        (
            "[code]\r\nsize = 8\r\n".to_owned(),
            "[code]\r\nsize = 8\r\n\r\n[code.grammars]\r\nnim = \"grammars/nim.hpeg\"\r\n"
                .to_owned(),
        ),
    ] {
        let book = book("no-table", &style);
        let mut expected = book.entries();
        book.add("nim").unwrap();
        // nothing but the three files is written, and the grammar byte for byte
        let grammars = book.project.join("grammars");
        expected.insert(grammars.clone(), None);
        expected.insert(grammars.join("nim.hpeg"), Some(NIM.to_vec()));
        expected.insert(
            grammars.join("LICENSE-golem"),
            Some(b"MIT License of golem\n".to_vec()),
        );
        expected.insert(book.project.join("style.toml"), Some(after.into_bytes()));
        assert_eq!(book.entries(), expected);
    }
}

#[test]
fn adr0373_i1_a_table_with_another_language_gets_one_line() {
    for (style, after) in [
        (
            "[code.grammars]\nada = \"g/ada.hpeg\"\n\n# headings\n[headings]\nsize = 1\n",
            format!(
                "[code.grammars]\nada = \"g/ada.hpeg\"\n{LINE}\n# headings\n[headings]\nsize = 1\n"
            ),
        ),
        (
            "[ code . grammars ] # mine\nada = \"g/ada.hpeg\"",
            format!("[ code . grammars ] # mine\nada = \"g/ada.hpeg\"\n{LINE}"),
        ),
        ("[code.grammars]\n", format!("[code.grammars]\n{LINE}")),
    ] {
        let book = book("another", style);
        book.add("nim").unwrap();
        assert_eq!(book.style(), after);
    }
}

#[test]
fn adr0373_i1_a_second_language_keeps_the_first_and_the_license() {
    let book = book("second", "");
    book.add("nim").unwrap();
    book.add("zig").unwrap();
    assert_eq!(
        book.style(),
        format!("[code.grammars]\n{LINE}zig = \"grammars/zig.hpeg\"\n")
    );
    assert_eq!(
        fs::read(book.project.join("grammars/nim.hpeg")).unwrap(),
        NIM
    );
}

#[test]
fn adr0373_i1_i4_a_key_whose_file_is_gone_gets_the_file_and_no_line() {
    for key in ["nim", "Nim", "\"nim\""] {
        let style = format!("[code.grammars]\n{key} = 'grammars/nim.hpeg'\n");
        let book = book("gone", &style);
        book.add("nim").unwrap();
        assert_eq!(book.style(), style);
        assert_eq!(
            fs::read(book.project.join("grammars/nim.hpeg")).unwrap(),
            NIM
        );
        // once more there is nothing to write
        let before = book.entries();
        book.add("nim").unwrap();
        assert_eq!(book.entries(), before);
    }
}

#[test]
fn adr0373_i2_a_style_that_takes_no_line_is_kept_and_the_line_is_shown() {
    for style in [
        "code = { size = 8 }\n",
        "code = { grammars = { ada = \"g/ada.hpeg\" } }\n",
        "[code]\ngrammars = { ada = \"g/ada.hpeg\" }\n",
        "[code]\ngrammars.ada = \"g/ada.hpeg\"\n",
        // the header is a line of a string
        "note = \"\"\"\n[code.grammars]\n\"\"\"\n",
    ] {
        book("inline", style).refuses("nim", LINE.trim_end());
    }
}

#[test]
fn adr0373_i2_a_style_that_cannot_be_read_is_kept() {
    book("broken", "[code\n").refuses("nim", "書式が正しくない");
    let none = book("none", "");
    fs::remove_file(none.project.join("style.toml")).unwrap();
    none.refuses("nim", "style.toml がありません");
}

#[test]
fn adr0373_i2_a_key_of_another_file_is_kept() {
    book("other-key", "[code.grammars]\nnim = \"g/nim.hpeg\"\n").refuses("nim", "g/nim.hpeg");
}

#[test]
fn adr0373_i2_a_grammar_of_other_contents_is_not_overwritten() {
    for file in ["grammars/nim.hpeg", "grammars/LICENSE-golem"] {
        let book = book("different", "");
        put(&book.project, file, "my own");
        book.refuses("nim", "中身の違うファイル");
    }
}

#[test]
fn adr0373_i2_a_change_during_the_confirmation_stops_the_copy() {
    let book = book("changed", "");
    let plan = plan(Some(&book.bundle), &book.roots, &book.project, "nim").unwrap();
    put(&book.project, "style.toml", "[page]\n");
    let before = book.entries();
    let error = book.confirmed("nim", &plan.revision).unwrap_err();
    assert!(error.contains("確認の後に"), "{error}");
    assert_eq!(book.entries(), before);
}

#[test]
fn adr0373_i2_a_plan_writes_nothing_and_a_failed_write_is_put_back() {
    let book = book("failed", "[page]\n");
    let before = book.entries();
    let plan = plan(Some(&book.bundle), &book.roots, &book.project, "nim").unwrap();
    assert_eq!(book.entries(), before);
    // style.toml may be written when asked first, and no longer when its turn comes
    let asked = Cell::new(0);
    let error = apply(
        Some(&book.bundle),
        &book.roots,
        &book.project,
        "nim",
        &plan.revision,
        |path| {
            if !path.ends_with("style.toml") {
                return Ok(());
            }
            asked.set(asked.get() + 1);
            if asked.get() > 1 {
                Err("write failed".to_owned())
            } else {
                Ok(())
            }
        },
    )
    .unwrap_err();
    assert_eq!(error, "write failed");
    assert_eq!(asked.get(), 2);
    assert_eq!(book.entries(), before);
}

#[test]
fn adr0373_i2_i3_a_name_that_is_not_bundled_is_refused() {
    let book = book("names", "");
    for name in ["../x", "x", "ada", "", "Nim", "nim.hpeg", "LICENSE", "/nim"] {
        book.refuses(name, "同梱していません");
    }
    let outside = book.bundle.clone();
    assert!(plan(Some(&book.bundle), &book.roots, &outside, "nim").is_err());
}

#[test]
fn adr0373_i2_i3_another_golem_has_no_grammars() {
    let book = book("golem", "");
    let resources = book.bundle.parent().unwrap();
    let golem = |dir: &Path| dir.join(format!("golem{}", std::env::consts::EXE_SUFFIX));
    assert_eq!(
        bundle(&golem(resources), Some(resources)),
        Some(book.bundle.clone())
    );
    assert_eq!(bundle(&golem(&book.project), Some(resources)), None);
    assert_eq!(bundle(&golem(resources), None), None);
    let before = book.entries();
    assert!(plan(None, &book.roots, &book.project, "nim").is_err());
    assert_eq!(book.entries(), before);
}

#[test]
fn adr0373_i3_the_names_are_those_of_the_bundled_grammars() {
    let book = book("list", "");
    assert_eq!(names(&book.bundle), ["nim", "zig"]);
    // a golem without grammars is bundled with an empty directory, or none
    assert!(names(&book.project).is_empty());
    assert!(names(&book.project.join("none")).is_empty());
}
