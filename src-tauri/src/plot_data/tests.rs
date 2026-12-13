use super::*;

fn input(rows: &[(&str, Option<f64>)]) -> Vec<TargetRow> {
    rows.iter()
        .map(|&(file, target)| TargetRow {
            file: file.into(),
            target,
        })
        .collect()
}

#[test]
fn adr0116_i2_planned_characters_use_only_positive_finite_numbers_for_the_same_file() {
    let rows = input(&[
        ("chapters/01.gm", Some(900.0)),
        ("chapters/01.gm", Some(400.0)),
        ("chapters/01.gm", None),
        ("chapters/01.gm", Some(-12.0)),
        ("chapters/01.gm", Some(f64::INFINITY)),
        ("chapters/01.gm", Some(f64::NAN)),
        ("chapters/02.gm", Some(0.0)),
        ("chapters/03.gm", Some(8.0)),
        ("chapters/03.gm", Some(3.0)),
        ("chapters/03.gm", Some(5.0)),
        ("", Some(50.0)),
    ]);
    assert_eq!(
        targets(&rows),
        BTreeMap::from([
            ("chapters/01.gm".into(), PlotNumber::Finite(1300.0)),
            ("chapters/03.gm".into(), PlotNumber::Finite(16.0)),
        ])
    );
}

#[test]
fn adr0116_i2_an_overflowed_sum_serializes_to_infinity_for_the_frontend() {
    let rows = input(&[
        ("chapters/04.gm", Some(1e308)),
        ("chapters/04.gm", Some(1e308)),
    ]);
    let totals = serde_json::to_value(targets(&rows)).unwrap();
    assert_eq!(totals, serde_json::json!({"chapters/04.gm": "Infinity"}));
}
