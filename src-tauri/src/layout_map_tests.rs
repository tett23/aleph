use super::*;
use crate::fsops::testdir;
use crate::platform::testkit;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

/// The table and the answers that app/preview/layout-map-fixture.ts builds; `node --test` keeps the file equal to them.
fn shared() -> Value {
    serde_json::from_str(include_str!("../../app/preview/layout-map-fixture.json")).unwrap()
}

fn parsed(table: &Value) -> Option<(LayoutIndex, Table)> {
    parse(&table.to_string(), false)
}

fn value(of: impl Serialize) -> Value {
    serde_json::to_value(of).unwrap()
}

/// The runs of the table that `take` accepts, as the screen gets them.
fn plainly(table: &Value, take: impl Fn(&Value) -> bool) -> Value {
    let runs = table["runs"].as_array().unwrap().iter();
    let without_line = |run: &Value| {
        let mut run = run.clone();
        run.as_object_mut().unwrap().remove("lineId");
        run
    };
    Value::Array(runs.filter(|run| take(run)).map(without_line).collect())
}

fn sources(run: &Value) -> &Vec<Value> {
    run["sources"].as_array().unwrap()
}

#[test]
fn adr0352_i1_the_index_and_the_columns_are_those_of_the_whole_table() {
    let shared = shared();
    let (index, table) = parsed(&shared["table"]).unwrap();
    let mut expected = shared["index"].clone();
    expected["id"] = json!(0);
    assert_eq!(value(index), expected);
    for (file, columns) in shared["columns"].as_object().unwrap() {
        assert_eq!(&value(table.columns(file)), columns, "{file}");
    }
}

#[test]
fn adr0352_i1_the_runs_of_every_page_and_range_are_those_picked_from_the_whole_table() {
    let shared = shared();
    let (_, table) = parsed(&shared["table"]).unwrap();
    for page in 0..=4 {
        let expected = plainly(&shared["table"], |run| run["page"] == json!(page));
        assert_eq!(value(table.page(page)), expected, "page {page}");
    }
    for file in ["a.gm", "part/b.gm"] {
        for (start, end) in (0..24).flat_map(|start| (start..24).map(move |end| (start, end))) {
            let touches = |source: &Value| {
                source["file"] == json!(file)
                    && source["start"]["byte"].as_u64().unwrap() <= u64::from(end)
                    && u64::from(start) <= source["end"]["byte"].as_u64().unwrap()
            };
            let expected = plainly(&shared["table"], |run| sources(run).iter().any(touches));
            let found = value(table.touching(file, start, end));
            assert_eq!(found, expected, "{file} {start}..{end}");
        }
    }
    // both ends that meet count, and what lies past them does not
    assert_eq!(table.touching("a.gm", 3, 3).len(), 4);
    assert!(table.touching("a.gm", 24, 30).is_empty());
}

#[test]
fn adr0352_i1_i2_a_table_without_runs_opens() {
    let mut table = shared()["table"].clone();
    table["runs"] = json!([]);
    table["pages"] = json!([table["pages"][1]]);
    let (index, table) = parsed(&table).unwrap();
    let index = value(index);
    assert_eq!(index["firstRun"], Value::Null);
    assert_eq!(index["firstBodyRuns"], json!([]));
    assert_eq!(index["pages"][0]["firstFileByColumn"], json!([null, null]));
    assert!(table.page(1).is_empty() && table.columns("a.gm").is_empty());
}

#[test]
fn adr0352_i2_ten_times_the_runs_leave_the_index_as_it_was() {
    let mut table = shared()["table"].clone();
    let (before, _) = parsed(&table).unwrap();
    let runs = table["runs"].as_array().unwrap().clone();
    let many = (0..runs.len() * 10).map(|id| {
        let mut run = runs[id % runs.len()].clone();
        run["id"] = json!(id);
        run
    });
    table["runs"] = many.collect();
    let (after, kept) = parsed(&table).unwrap();
    assert_eq!(kept.runs.len(), runs.len() * 10);
    assert_eq!(value(after).to_string(), value(before).to_string());
}

// docs/adr/0352, 型とデータ構造: about 24 MB for the 407,180 runs of the manual
#[test]
fn a_run_takes_32_bytes_and_a_source_28() {
    assert_eq!(size_of::<PackedRun>(), 32);
    assert_eq!(size_of::<PackedSource>(), 28);
}

#[test]
fn adr0352_i3_a_table_that_breaks_one_rule_is_none() {
    let table = shared()["table"].clone();
    assert!(parsed(&table).is_some());
    let hex = |letter: &str| json!(letter.repeat(64));
    let broken = [
        ("/version", json!(2)),
        ("/version", json!("1")),
        ("/pdfSha256", json!("d".repeat(63))),
        ("/pdfSha256", hex("D")),
        ("/pdfSha256", json!(1)),
        ("/mode", json!("draft")),
        ("/mode", json!({ "final": null })),
        ("/inputs", json!({})),
        ("/inputs/0", json!(["a", "1".repeat(64)])),
        ("/inputs/0/name", json!(1)),
        ("/inputs/0/sha256", hex("g")),
        ("/pages", json!([])),
        ("/pages", Value::Null),
        ("/pages/0", Value::Null),
        ("/pages/0/mediaBox", json!([0, 0, 1])),
        ("/pages/0/mediaBox", json!([0, 0, 1, 1, 1])),
        ("/pages/0/mediaBox", json!([2, 0, 1, 1])),
        ("/pages/0/trimBox", json!([0, 2, 1, 1])),
        ("/pages/0/trimBox/0", json!("0")),
        ("/pages/0/trimBox/0", json!(0.5)),
        ("/pages/0/writingMode", json!("diagonal")),
        ("/pages/0/columnRects", json!([])),
        ("/pages/0/columnRects/0", json!([1, 0, 0, 0])),
        ("/pages/0/firstRunByColumn", json!([2])),
        ("/pages/0/firstRunByColumn/0", json!(-1)),
        // a run of another column, of another page, and none
        ("/pages/0/firstRunByColumn/0", json!(5)),
        ("/pages/0/firstRunByColumn/0", json!(8)),
        ("/pages/0/firstRunByColumn/0", json!(99)),
        ("/pages/0/starts", json!([null])),
        ("/pages/0/starts/0", json!({ "file": "a.gm" })),
        ("/pages/0/starts/0/file", json!(1)),
        ("/pages/0/starts/0/position", json!([0, 0, 0])),
        ("/pages/0/starts/0/position/byte", json!(-1)),
        ("/pages/0/pageStart", json!("a.gm")),
        ("/runs", Value::Null),
        ("/runs/3", json!([])),
        ("/runs/3/id", json!(4)),
        ("/runs/3/page", json!(0)),
        ("/runs/3/page", json!(4)),
        ("/runs/3/column", json!(0)),
        ("/runs/3/column", json!("1")),
        ("/runs/3/lineId", json!(-1)),
        ("/runs/3/lineId", json!("1")),
        ("/runs/3/rect", json!([1, 0, 0, 0])),
        ("/runs/3/sources", Value::Null),
        ("/runs/3/sources/0", json!("a.gm")),
        ("/runs/3/sources/0/file", Value::Null),
        ("/runs/3/sources/0/start/byte", json!(99)),
        ("/runs/3/sources/0/start/line", json!(-1)),
        ("/runs/3/sources/0/end/column", Value::Null),
        ("/runs/3/role", json!("head")),
        ("/runs/3/role", json!({ "body": null })),
    ];
    for (place, wrong) in broken {
        let mut table = table.clone();
        *table.pointer_mut(place).expect(place) = wrong.clone();
        assert!(parsed(&table).is_none(), "{place} = {wrong}");
    }
}

#[test]
fn adr0352_i3_a_table_without_one_of_its_fields_is_none() {
    let table = shared()["table"].clone();
    let places = [
        "",
        "/inputs/0",
        "/pages/0",
        "/pages/0/starts/0",
        "/pages/0/starts/0/position",
        "/runs/3",
        "/runs/3/sources/0",
        "/runs/3/sources/0/end",
    ];
    for place in places {
        let fields = table.pointer(place).unwrap().as_object().unwrap().keys();
        for field in fields {
            let mut table = table.clone();
            let object = table.pointer_mut(place).unwrap().as_object_mut().unwrap();
            object.remove(field);
            assert!(parsed(&table).is_none(), "{place} without {field}");
        }
    }
}

#[test]
fn adr0356_i4_folds_left_out_or_of_another_shape_are_none_and_the_rest_stays() {
    let table = shared()["table"].clone();
    let opened = |folds: Option<Value>| {
        let mut table = table.clone();
        let page = table["pages"][1].as_object_mut().unwrap();
        match folds {
            Some(folds) => page.insert("folds".into(), folds),
            None => page.remove("folds"),
        };
        let (index, kept) = parsed(&table).unwrap();
        assert_eq!(kept, parsed(&shared()["table"]).unwrap().1);
        value(index)
    };
    let with = |folds: Value| {
        let mut index = shared()["index"].clone();
        index["id"] = json!(0);
        index["pages"][1]["folds"] = folds;
        index
    };
    let none = with(json!({ "x": [], "y": [] }));
    assert_eq!(opened(None), none);
    for wrong in [
        Value::Null,
        json!(1),
        json!("80mm"),
        json!([]),
        json!([[1], [2]]),
        json!({}),
        json!({ "x": [1] }),
        json!({ "y": [1] }),
        json!({ "x": [1], "y": null }),
        json!({ "x": 1, "y": [] }),
        json!({ "x": ["1"], "y": [] }),
        json!({ "x": [1, "2"], "y": [3] }),
        json!({ "x": [1.5], "y": [] }),
        json!({ "x": [1], "y": [null] }),
        json!({ "x": { "0": 1 }, "y": [] }),
    ] {
        assert_eq!(opened(Some(wrong.clone())), none, "{wrong}");
    }
    for folds in [
        json!({ "x": [], "y": [] }),
        json!({ "x": [17834048, 41427008], "y": [] }),
        json!({ "x": [-655360], "y": [36411182, 1] }),
    ] {
        assert_eq!(opened(Some(folds.clone())), with(folds));
    }
}

// docs/adr/0334: as `toolFiles` of app/path.ts
#[test]
fn the_files_of_a_table_are_the_screens_on_windows() {
    let json = shared()["table"].to_string();
    let windows = json.replace("part/b.gm", r"part\\b.gm");
    assert_ne!(json, windows);
    let (expected, table) = parse(&json, false).unwrap();
    let (index, kept) = parse(&windows, true).unwrap();
    assert_eq!(value(index), value(expected));
    assert_eq!(kept, table);
    let (untouched, _) = parse(&windows, false).unwrap();
    assert!(value(untouched).to_string().contains(r"part\\b.gm"));
    // the two ways to write a file become one
    let mixed = json.replacen("part/b.gm", r"part\\b.gm", 3);
    let (_, kept) = parse(&mixed, true).unwrap();
    assert_eq!(kept, table);
}

// ---- the files and the tables open ----

struct Book {
    root: PathBuf,
    reach: Reach,
}

impl Book {
    fn new(name: &str) -> Book {
        let root = testdir::fresh(name).canonicalize().unwrap();
        fs::create_dir_all(root.join("w")).unwrap();
        let config = json!({ "workspaces": [root.join("w")] });
        let reach = Reach::new(&config, &root.join("cfg"), &root.join("cache"), &[]);
        Book { root, reach }
    }

    /// A PDF with its table in the folder `at`.
    fn built(&self, at: &str) -> PathBuf {
        let dir = self.root.join(at);
        fs::create_dir_all(&dir).unwrap();
        let pdf = dir.join("book.pdf");
        fs::write(&pdf, at).unwrap();
        let mut table = shared()["table"].clone();
        table["pdfSha256"] = json!(sha256::hex(at.as_bytes()));
        fs::write(dir.join(LAYOUT_MAP), table.to_string()).unwrap();
        pdf
    }

    fn open(&self, tables: &Tables, window: &str, pdf: &Path) -> Option<u64> {
        let generation = tables.generation(window);
        let index = tables.open(window, generation, &self.reach, pdf).unwrap();
        index.map(|index| index.id)
    }
}

fn count(tables: &Tables) -> usize {
    tables.state().open.len()
}

#[test]
fn adr0352_i3_a_table_that_is_absent_cut_short_or_of_another_pdf_gets_no_number() {
    let book = Book::new("layout-map-i3");
    let tables = Tables::default();
    let pdf = book.built("w/pdf");
    let map = pdf.with_file_name(LAYOUT_MAP);
    let whole = fs::read_to_string(&map).unwrap();
    assert!(book.open(&tables, "main", &pdf).is_some());
    assert_eq!(count(&tables), 1);
    // the PDF alone is new
    fs::write(&pdf, "another build").unwrap();
    assert_eq!(book.open(&tables, "main", &pdf), None);
    fs::write(&pdf, "w/pdf").unwrap();
    fs::write(&map, &whole[..whole.len() - 1]).unwrap();
    assert_eq!(book.open(&tables, "main", &pdf), None);
    fs::write(&map, [whole.as_bytes(), b"\xff"].concat()).unwrap();
    assert_eq!(book.open(&tables, "main", &pdf), None);
    fs::remove_file(&map).unwrap();
    assert_eq!(book.open(&tables, "main", &pdf), None);
    fs::write(&map, &whole).unwrap();
    fs::remove_file(&pdf).unwrap();
    assert_eq!(book.open(&tables, "main", &pdf), None);
    assert_eq!(count(&tables), 1);
}

#[test]
fn adr0352_i5_a_table_is_kept_until_its_window_closes_it() {
    let book = Book::new("layout-map-i5");
    let tables = Tables::default();
    let pdf = book.built("w/pdf");
    let shown = book.open(&tables, "main", &pdf).unwrap();
    // three builds that did not draw
    for _ in 0..3 {
        let unused = book.open(&tables, "main", &pdf).unwrap();
        assert_ne!(unused, shown);
        assert_eq!(count(&tables), 2);
        tables.close("main", Some(unused));
        assert_eq!(count(&tables), 1);
    }
    let next = book.open(&tables, "main", &pdf).unwrap();
    tables.close("main", Some(shown));
    assert!(tables.get("main", shown).is_none());
    assert!(tables.get("main", next).is_some());
    // closing it again does nothing
    tables.close("main", Some(shown));
    assert_eq!(count(&tables), 1);
}

#[test]
fn adr0352_i5_i6_a_page_loaded_again_leaves_no_table_not_even_one_being_read() {
    let book = Book::new("layout-map-reload");
    let tables = Tables::default();
    let pdf = book.built("w/pdf");
    let before = book.open(&tables, "main", &pdf).unwrap();
    let other = book.open(&tables, "other", &pdf).unwrap();
    let generation = tables.generation("main");
    tables.close("main", None);
    assert!(tables.get("main", before).is_none());
    // the reading that began before the load ends after it
    let late = tables.open("main", generation, &book.reach, &pdf).unwrap();
    assert!(late.is_none());
    assert_eq!(count(&tables), 1);
    assert!(tables.get("other", other).is_some());
    assert!(book.open(&tables, "main", &pdf).is_some());
}

#[test]
fn adr0352_i6_a_number_is_only_for_the_window_that_opened_it() {
    let book = Book::new("layout-map-windows");
    let tables = Tables::default();
    let pdf = book.built("w/pdf");
    let id = book.open(&tables, "main", &pdf).unwrap();
    assert!(tables.get("pages-1", id).is_none());
    assert!(tables.get("main", id + 1).is_none());
    tables.close("pages-1", Some(id));
    tables.close("pages-1", None);
    assert!(tables.get("main", id).is_some());
}

#[test]
fn adr0352_i6_a_pdf_or_a_table_out_of_reach_is_refused() {
    let book = Book::new("layout-map-reach");
    let tables = Tables::default();
    let outside = book.built("outside");
    assert!(tables.open("main", 0, &book.reach, &outside).is_err());
    let up = book.root.join("w/../outside/book.pdf");
    assert!(tables.open("main", 0, &book.reach, &up).is_err());
    // a table that is a link to one outside
    let inside = book.built("w/pdf");
    let map = inside.with_file_name(LAYOUT_MAP);
    fs::remove_file(&map).unwrap();
    testkit::symlink(outside.with_file_name(LAYOUT_MAP), &map);
    assert!(tables.open("main", 0, &book.reach, &inside).is_err());
    assert_eq!(count(&tables), 0);
}

#[test]
fn adr0352_i6_a_page_a_byte_or_a_file_outside_the_table_gives_nothing() {
    let (_, table) = parsed(&shared()["table"]).unwrap();
    for page in [0, 4, u32::MAX] {
        assert!(table.page(page).is_empty(), "{page}");
    }
    assert!(table.touching("a.gm", u32::MAX, u32::MAX).is_empty());
    for file in ["missing.gm", "", "../a.gm", "/a.gm"] {
        assert!(table.touching(file, 0, u32::MAX).is_empty(), "{file}");
        assert!(table.columns(file).is_empty(), "{file}");
    }
}
