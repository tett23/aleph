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
