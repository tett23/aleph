use super::*;

#[derive(Deserialize)]
struct Baseline {
    #[serde(rename = "parseCases")]
    parse_cases: Vec<ParseCase>,
    #[serde(rename = "extraDuplicateWrite")]
    extra_duplicate_write: ExtraDuplicateWrite,
    #[serde(rename = "cellCases")]
    cell_cases: Vec<CellCase>,
}

#[derive(Deserialize)]
struct ParseCase {
    csv: String,
    plot: Plot,
    written: String,
}

#[derive(Deserialize)]
struct ExtraDuplicateWrite {
    rows: Vec<HashMap<String, String>>,
    extras: Vec<String>,
    written: String,
}

#[derive(Deserialize)]
struct CellCase {
    text: String,
    names: Vec<String>,
    lines: Vec<String>,
}

fn baseline() -> Baseline {
    serde_json::from_str(include_str!("../adr0280-plot-data.json")).unwrap()
}

#[test]
fn adr0280_i1_parse_plot_matches_baseline_json() {
    for case in baseline().parse_cases {
        assert_eq!(parse(&case.csv), case.plot, "csv: {:?}", case.csv);
    }
}

#[test]
fn adr0280_i2_write_plot_matches_baseline_json() {
    let data = baseline();
    for case in data.parse_cases {
        let rows: Vec<HashMap<String, String>> = case
            .plot
            .rows
            .into_iter()
            .map(|r| r.into_iter().collect())
            .collect();
        assert_eq!(
            write(&rows, &case.plot.extras),
            case.written,
            "csv: {:?}",
            case.csv
        );
    }
    let dup = data.extra_duplicate_write;
    assert_eq!(write(&dup.rows, &dup.extras), dup.written);
}

#[test]
fn adr0280_i3_split_plot_cell_matches_baseline_json() {
    for case in baseline().cell_cases {
        assert_eq!(
            split_cell(&case.text, PlotCellKind::Names),
            case.names,
            "names: {:?}",
            case.text
        );
        assert_eq!(
            split_cell(&case.text, PlotCellKind::Lines),
            case.lines,
            "lines: {:?}",
            case.text
        );
    }
}

#[test]
fn adr0280_i4_write_then_parse_round_trips_for_valid_plots() {
    for case in baseline().parse_cases {
        if case.plot.rows.is_empty() && case.plot.extras.is_empty() {
            continue;
        }
        let has_unique_extras = {
            let mut seen = std::collections::HashSet::new();
            case.plot
                .extras
                .iter()
                .all(|e| !e.is_empty() && !PLOT_COLUMNS.contains(&e.as_str()) && seen.insert(e))
        };
        if has_unique_extras {
            let rows: Vec<HashMap<String, String>> = case
                .plot
                .rows
                .iter()
                .map(|r| r.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
                .collect();
            let written = write(&rows, &case.plot.extras);
            assert_eq!(parse(&written), case.plot);
        }
    }

    let extras = vec!["天気".to_string(), "季節".to_string()];
    let samples = [
        ("霧笛", "a,b\n\"c\"", "晴", "冬"),
        ("灯台", "1;2；3\r\n4", "霧\n雨", "春"),
        ("港", " ", "", "夏"),
    ];
    let rows: Vec<HashMap<String, String>> = samples
        .iter()
        .map(|(scene, must, weather, season)| {
            let mut row: HashMap<String, String> = PLOT_COLUMNS
                .iter()
                .map(|&k| (k.to_string(), String::new()))
                .chain(extras.iter().map(|k| (k.clone(), String::new())))
                .collect();
            row.insert("scene".into(), (*scene).into());
            row.insert("must".into(), (*must).into());
            row.insert("天気".into(), (*weather).into());
            row.insert("季節".into(), (*season).into());
            row
        })
        .collect();
    let expected = Plot {
        rows: rows.clone(),
        extras: extras.clone(),
    };
    assert_eq!(parse(&write(&rows, &extras)), expected);
}

fn dispatch_req(editor: &mut crate::Editor, req: &[u8]) -> serde_json::Value {
    let mut res = Vec::new();
    crate::wasm::dispatch_json(editor, req, &mut res);
    serde_json::from_slice(&res).unwrap_or_else(|e| {
        panic!(
            "invalid JSON response: {e}; raw={}",
            String::from_utf8_lossy(&res)
        )
    })
}

#[test]
fn adr0294_i1_parse_plot_wasm_boundary_escaping_and_duplicates() {
    let mut editor = crate::Editor::new(String::new());

    // Empty CSV
    let req = serde_json::to_vec(&serde_json::json!({ "op": "parse_plot", "text": "" })).unwrap();
    let val = dispatch_req(&mut editor, &req);
    let parsed: Plot = serde_json::from_value(val).unwrap();
    assert_eq!(
        parsed,
        Plot {
            rows: vec![],
            extras: vec![]
        }
    );

    // Duplicate columns + control chars, quotes, backslashes, newlines, tabs, Japanese, emoji
    let special = "a\"b\\c\nd\re\tf\x00\x1f日本語🌊";
    let extra_name = "メモ\"\\1\t";
    let csv = format!(
        "scene,memo,scene,{0},{0}\n\"first\",\"m\",\"second\",\"v1\",\"v2\"\n\"s2\",\"{1}\",\"s2b\",\"x\",\"y\"\n",
        extra_name.replace('"', "\"\""),
        special.replace('"', "\"\""),
    );
    // Use delimited::write to build valid CSV for exact comparison
    let csv_rows = vec![
        vec![
            "scene".to_string(),
            "memo".to_string(),
            "scene".to_string(),
            extra_name.to_string(),
            extra_name.to_string(),
        ],
        vec![
            "first".to_string(),
            "m".to_string(),
            "second".to_string(),
            "v1".to_string(),
            "v2".to_string(),
        ],
        vec![
            "s2".to_string(),
            special.to_string(),
            "s2b".to_string(),
            "x".to_string(),
            "y".to_string(),
        ],
    ];
    let csv_text = crate::delimited::write(&csv_rows, Separator::Csv);
    let _ = csv;
    let req =
        serde_json::to_vec(&serde_json::json!({ "op": "parse_plot", "text": csv_text })).unwrap();
    let val = dispatch_req(&mut editor, &req);
    let parsed: Plot = serde_json::from_value(val).unwrap();
    assert_eq!(parsed.extras, vec![extra_name.trim(), extra_name.trim()]);
    assert_eq!(parsed.rows.len(), 2);
    assert_eq!(parsed.rows[0].get("scene").unwrap(), "second");
    assert_eq!(parsed.rows[0].get(extra_name.trim()).unwrap(), "v2");
    assert_eq!(parsed.rows[1].get("memo").unwrap(), special);
}

#[test]
fn adr0294_i2_write_plot_wasm_boundary_key_and_extras_order() {
    let mut editor = crate::Editor::new(String::new());

    // Shuffled keys, extras before rows, op at end, surrogate pair escape
    let req_extras_first = br#"{
        "extras": ["\u5929\u6c17", "\u6ce8\u8a18"],
        "rows": [
            {"\u6ce8\u8a18": "a\"b\\c\nd\te\u001b\uD83C\uDF0A", "end": "e1", "scene": "s1", "ignored": "x"}
        ],
        "op": "write_plot"
    }"#;
    let csv_a = dispatch_req(&mut editor, req_extras_first);
    let csv_a_str = csv_a.as_str().unwrap().to_string();

    // Same data with extras after rows and different key order
    let req_rows_first = br#"{
        "op": "write_plot",
        "rows": [
            {"scene": "s1", "end": "e1", "\u6ce8\u8a18": "a\"b\\c\nd\te\u001b\uD83C\uDF0A"}
        ],
        "extras": ["\u5929\u6c17", "\u6ce8\u8a18"]
    }"#;
    let csv_b = dispatch_req(&mut editor, req_rows_first);
    assert_eq!(csv_a_str, csv_b.as_str().unwrap());

    // Round-trip through parse_plot
    let parse_req =
        serde_json::to_vec(&serde_json::json!({ "op": "parse_plot", "text": csv_a_str })).unwrap();
    let parsed: Plot = serde_json::from_value(dispatch_req(&mut editor, &parse_req)).unwrap();
    assert_eq!(parsed.extras, vec!["天気", "注記"]);
    assert_eq!(parsed.rows[0].get("scene").unwrap(), "s1");
    assert_eq!(parsed.rows[0].get("end").unwrap(), "e1");
    assert_eq!(
        parsed.rows[0].get("注記").unwrap(),
        "a\"b\\c\nd\te\x1b🌊"
    );
}

#[test]
fn adr0294_i3_split_plot_cells_wasm_boundary() {
    let mut editor = crate::Editor::new(String::new());

    let req_empty =
        serde_json::to_vec(&serde_json::json!({ "op": "split_plot_cells", "texts": [], "kind": "Names" }))
            .unwrap();
    assert_eq!(dispatch_req(&mut editor, &req_empty), serde_json::json!([]));

    // kind before texts, whitespace-only, quotes/backslashes/Japanese
    let req_kind_first = r#"{"op":"split_plot_cells","kind":"Names","texts":[""," \t\u3000 ","\"a\"、\\b\\、c\nd"]}"#.as_bytes();
    let val = dispatch_req(&mut editor, req_kind_first);
    assert_eq!(
        val,
        serde_json::json!([[], [], ["\"a\"", "\\b\\", "c", "d"]])
    );

    let req_cols = br#"{"op":"plot_columns"}"#;
    let cols: Vec<String> = serde_json::from_value(dispatch_req(&mut editor, req_cols)).unwrap();
    assert_eq!(cols.len(), 13);
    assert_eq!(cols[0], "scene");
    assert_eq!(cols[12], "end");
}

#[test]
fn adr0294_i3_delimited_editor_and_error_wasm_boundary() {
    let mut editor = crate::Editor::new(String::new());

    // Delimited round-trip
    let write_csv = serde_json::to_vec(&serde_json::json!({
        "op": "write_delimited",
        "rows": [["a,b", "c\"d"], ["e", "f"]],
        "separator": ","
    }))
    .unwrap();
    let csv_str = dispatch_req(&mut editor, &write_csv);
    let parse_csv = serde_json::to_vec(&serde_json::json!({
        "op": "parse_delimited",
        "text": csv_str.as_str().unwrap(),
        "separator": ","
    }))
    .unwrap();
    assert_eq!(
        dispatch_req(&mut editor, &parse_csv),
        serde_json::json!([["a,b", "c\"d"], ["e", "f"]])
    );

    // Editor operations + Frame output
    let state = dispatch_req(
        &mut editor,
        br#"{"op":"open","text":"Hello\nWorld"}"#,
    );
    assert_eq!(state["revision"], 0);
    let frame = dispatch_req(
        &mut editor,
        br#"{"op":"view","x":0,"y":0,"width":400,"height":300,"affinity":null,"from_right":null}"#,
    );
    assert!(frame["totalLines"].as_u64().unwrap() >= 1);
    assert!(frame["lines"].is_array());
    assert!(frame["selectionRects"].is_array());

    // Error handling
    let err_missing_op = dispatch_req(&mut editor, br#"{"text":"x"}"#);
    assert!(err_missing_op["error"].is_string());
    let err_bad_json = dispatch_req(&mut editor, br#"{"op":"open","text":"\uD800"}"#);
    assert!(err_bad_json["error"].is_string());
    let err_unknown_op = dispatch_req(&mut editor, br#"{"op":"no_such_op"}"#);
    assert!(err_unknown_op["error"].is_string());
}
