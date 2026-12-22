use super::*;
use serde_json::{json, Value};
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewWindowBuilder};

/// The origin of the app's own pages.
const PAGE: &str = if cfg!(windows) {
    "http://tauri.localhost"
} else {
    "tauri://localhost"
};

fn call(app: &App<MockRuntime>, label: &str) -> Result<Value, String> {
    let window = WebviewWindowBuilder::new(app, label, Default::default())
        .build()
        .unwrap();
    get_ipc_response(
        &window,
        InvokeRequest {
            cmd: "plot_timeline".into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: PAGE.parse().unwrap(),
            body: InvokeBody::Json(json!({
                "rows": [
                    {"start": "冬至", "end": "春", "subplots": ["本筋", "手紙"]},
                    {"start": "初雪", "end": "冬至", "subplots": ["本筋"]},
                    {"start": "夏", "end": "", "subplots": ["本筋"]},
                    {"start": "初雪", "end": "冬至", "subplots": ["本筋"]},
                    {"start": "春", "end": "冬至", "subplots": ["手紙"]},
                ],
                "calendar": ["初雪", "冬至", "春"],
                "visible": [0, 1, 3, 4],
                "subplots": ["本筋", "手紙"],
            })),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.into(),
        },
    )
    .map(|body| body.deserialize().unwrap())
    .map_err(|error| error.to_string())
}

#[test]
fn adr0266_i1_i2_the_timeline_is_identical_in_plot_windows_and_denied_in_other_tabs() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![plot_timeline])
        .build(tauri::generate_context!(test = true))
        .unwrap();
    let expected = json!({
        "calendar": ["初雪", "冬至", "春", "夏"],
        "hasBars": true,
        "lanes": [
            {"name": "本筋", "height": 3, "bars": [
                {"index": 0, "start": 1, "end": 3, "row": 2},
                {"index": 1, "start": 0, "end": 2, "row": 0},
                {"index": 3, "start": 0, "end": 2, "row": 1},
            ]},
            {"name": "手紙", "height": 2, "bars": [
                {"index": 0, "start": 1, "end": 3, "row": 0},
                {"index": 4, "start": 2, "end": 3, "row": 1},
            ]},
        ],
    });
    for label in ["main", "plot-1", "tab-plot-1"] {
        assert_eq!(call(&app, label), Ok(expected.clone()), "{label}");
    }
    for label in ["sheet-1", "tab-diff-1", "tab-font-1", "plain-1"] {
        let error = call(&app, label).expect_err(label);
        assert!(error.contains("not allowed"), "{label}: {error}");
    }
}

#[test]
fn adr0266_i2_calendar_keeps_explicit_dates_numbers_and_story_labels_in_their_order() {
    let labels = |pairs: &[(&str, &str)], saved: &[&str]| {
        let rows: Vec<_> = pairs
            .iter()
            .map(|&(start, end)| TimelineRow {
                start: start.into(),
                end: end.into(),
                subplots: vec![],
            })
            .collect();
        layout(
            &rows,
            saved.iter().map(|&label| label.into()).collect(),
            &[],
            &[],
        )
        .calendar
    };
    assert_eq!(
        labels(&[("10", "2"), ("-1", "3")], &[]),
        ["-1", "2", "3", "10"]
    );
    assert_eq!(
        labels(
            &[
                ("2026-03", "2025"),
                ("2026-01-15", "2026-02-30"),
                ("2026-03-02", "")
            ],
            &[]
        ),
        ["2025", "2026-01-15", "2026-03", "2026-02-30", "2026-03-02"]
    );
    assert_eq!(
        labels(&[("帝国暦302年・春", "2025"), ("冬", "5")], &[]),
        ["帝国暦302年・春", "2025", "冬", "5"]
    );
    assert_eq!(
        labels(&[("冬至", "春"), ("初雪", "")], &["初雪", "冬至", "冬至"]),
        ["初雪", "冬至", "冬至", "春"]
    );
}

#[test]
fn adr0266_i2_rows_without_an_end_take_one_step_and_hidden_rows_have_no_bar() {
    let rows = [
        TimelineRow {
            start: "初雪".into(),
            end: "".into(),
            subplots: vec![],
        },
        TimelineRow {
            start: "".into(),
            end: "冬至".into(),
            subplots: vec![],
        },
        TimelineRow {
            start: "春".into(),
            end: "".into(),
            subplots: vec![],
        },
    ];
    let result = layout(&rows, vec![], &[0, 1], &[]);
    assert_eq!(result.calendar, ["初雪", "冬至", "春"]);
    assert!(result.has_bars);
    assert_eq!(
        result.lanes[0].bars,
        [Bar {
            index: 0,
            start: 0,
            end: 1,
            row: 0
        }]
    );
}
