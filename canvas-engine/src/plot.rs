use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::delimited::{self, Separator};

pub(crate) const PLOT_COLUMNS: [&str; 13] = [
    "scene",
    "file",
    "subplots",
    "pov",
    "characters",
    "place",
    "must",
    "flavor",
    "target",
    "memo",
    "fragments",
    "start",
    "end",
];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Plot {
    pub(crate) rows: Vec<HashMap<String, String>>,
    pub(crate) extras: Vec<String>,
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
pub(crate) enum PlotCellKind {
    Names,
    Lines,
}

fn is_ecma_whitespace(c: char) -> bool {
    matches!(
        c,
        '\u{0009}'..='\u{000D}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}

fn ecma_trim(s: &str) -> &str {
    s.trim_matches(is_ecma_whitespace)
}

pub(crate) fn parse(text: &str) -> Plot {
    let mut table = delimited::parse(text, Separator::Csv).into_iter();
    let Some(head) = table.next() else {
        return Plot {
            rows: Vec::new(),
            extras: Vec::new(),
        };
    };
    let names: Vec<String> = head.iter().map(|h| ecma_trim(h).to_string()).collect();
    let extras: Vec<String> = names
        .iter()
        .filter(|h| !h.is_empty() && !PLOT_COLUMNS.contains(&h.as_str()))
        .cloned()
        .collect();
    let all_keys: Vec<&str> = PLOT_COLUMNS
        .iter()
        .copied()
        .chain(extras.iter().map(String::as_str))
        .collect();
    let rows = table
        .filter(|row| row.iter().any(|cell| !ecma_trim(cell).is_empty()))
        .map(|row| {
            let mut map = HashMap::with_capacity(all_keys.len());
            for (i, name) in names.iter().enumerate() {
                if !name.is_empty() {
                    map.insert(name.clone(), row.get(i).cloned().unwrap_or_default());
                }
            }
            for &key in &all_keys {
                if !map.contains_key(key) {
                    map.insert(key.to_string(), String::new());
                }
            }
            map
        })
        .collect();
    Plot { rows, extras }
}

pub(crate) fn write(rows: &[HashMap<String, String>], extras: &[String]) -> String {
    let keys: Vec<&str> = PLOT_COLUMNS
        .iter()
        .copied()
        .chain(extras.iter().map(String::as_str))
        .collect();
    let mut text = String::with_capacity(rows.len() * 64 + 128);
    for (c, key) in keys.iter().enumerate() {
        if c > 0 {
            text.push(',');
        }
        delimited::write_cell(&mut text, key, Separator::Csv);
    }
    for row in rows {
        text.push('\n');
        for (c, key) in keys.iter().enumerate() {
            if c > 0 {
                text.push(',');
            }
            if let Some(cell) = row.get(*key) {
                delimited::write_cell(&mut text, cell, Separator::Csv);
            }
        }
    }
    text.push('\n');
    text
}

pub(crate) fn split_cell(text: &str, kind: PlotCellKind) -> Vec<String> {
    let is_sep = |c: char| match kind {
        PlotCellKind::Names => matches!(c, '\n' | ';' | '；' | '、' | ','),
        PlotCellKind::Lines => matches!(c, '\n' | ';' | '；'),
    };
    text.split(is_sep)
        .map(ecma_trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

pub(crate) fn split_cells(texts: &[String], kind: PlotCellKind) -> Vec<Vec<String>> {
    texts.iter().map(|text| split_cell(text, kind)).collect()
}

#[cfg(test)]
mod tests;
