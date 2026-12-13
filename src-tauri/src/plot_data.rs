use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub struct TargetRow {
    file: String,
    target: Option<f64>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(untagged)]
pub enum PlotNumber {
    Finite(f64),
    NonFinite(&'static str),
}

pub fn targets(rows: &[TargetRow]) -> BTreeMap<String, PlotNumber> {
    let mut totals = BTreeMap::new();
    for row in rows.iter().filter(|row| !row.file.is_empty()) {
        if let Some(value) = row
            .target
            .filter(|number| number.is_finite() && *number > 0.0)
        {
            *totals.entry(row.file.as_str()).or_insert(0.0) += value;
        }
    }
    totals
        .into_iter()
        .map(|(file, total)| {
            let number = if total.is_infinite() {
                PlotNumber::NonFinite("Infinity")
            } else {
                PlotNumber::Finite(total)
            };
            (file.to_owned(), number)
        })
        .collect()
}

#[tauri::command]
pub async fn plot_targets(rows: Vec<TargetRow>) -> BTreeMap<String, PlotNumber> {
    targets(&rows)
}

#[cfg(test)]
mod tests;
