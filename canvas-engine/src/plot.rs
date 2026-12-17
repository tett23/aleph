use std::borrow::Cow;
#[cfg(test)]
use std::collections::HashMap;

#[cfg(test)]
use serde::{Deserialize, Serialize};

use crate::delimited::{self, Separator};
use crate::json::{self, JsonError};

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

#[cfg(test)]
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Plot {
    pub(crate) rows: Vec<HashMap<String, String>>,
    pub(crate) extras: Vec<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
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

fn fixed_column_index(key: &str) -> Option<usize> {
    match key {
        "scene" => Some(0),
        "file" => Some(1),
        "subplots" => Some(2),
        "pov" => Some(3),
        "characters" => Some(4),
        "place" => Some(5),
        "must" => Some(6),
        "flavor" => Some(7),
        "target" => Some(8),
        "memo" => Some(9),
        "fragments" => Some(10),
        "start" => Some(11),
        "end" => Some(12),
        _ => None,
    }
}

pub(crate) fn parse_to_json(text: &str, out: &mut Vec<u8>) {
    let mut table = delimited::parse(text, Separator::Csv).into_iter();
    let Some(head) = table.next() else {
        out.extend_from_slice(br#"{"rows":[],"extras":[]}"#);
        return;
    };
    let names: Vec<&str> = head.iter().map(|h| ecma_trim(h)).collect();
    let extras: Vec<&str> = names
        .iter()
        .copied()
        .filter(|h| !h.is_empty() && !PLOT_COLUMNS.contains(h))
        .collect();

    let mut fixed_cols: [Option<usize>; 13] = [None; 13];
    for (c, &col) in PLOT_COLUMNS.iter().enumerate() {
        fixed_cols[c] = names.iter().rposition(|&n| n == col);
    }

    let mut unique_extras: Vec<(&str, usize)> = Vec::with_capacity(extras.len());
    for &extra in &extras {
        if !unique_extras.iter().any(|&(k, _)| k == extra)
            && let Some(idx) = names.iter().rposition(|&n| n == extra)
        {
            unique_extras.push((extra, idx));
        }
    }

    out.extend_from_slice(br#"{"rows":["#);
    let mut first_row = true;
    for row in table {
        if !row.iter().any(|cell| !ecma_trim(cell).is_empty()) {
            continue;
        }
        if !first_row {
            out.push(b',');
        }
        first_row = false;
        out.push(b'{');
        for (c, &key) in PLOT_COLUMNS.iter().enumerate() {
            if c > 0 {
                out.push(b',');
            }
            out.push(b'"');
            out.extend_from_slice(key.as_bytes());
            out.extend_from_slice(br#"":"#);
            let cell = fixed_cols[c]
                .and_then(|i| row.get(i))
                .map_or("", String::as_str);
            json::write_json_escaped_str(out, cell);
        }
        for &(key, idx) in &unique_extras {
            out.push(b',');
            json::write_json_escaped_str(out, key);
            out.push(b':');
            let cell = row.get(idx).map_or("", String::as_str);
            json::write_json_escaped_str(out, cell);
        }
        out.push(b'}');
    }
    out.extend_from_slice(br#"],"extras":["#);
    for (i, &extra) in extras.iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        json::write_json_escaped_str(out, extra);
    }
    out.extend_from_slice(b"]}");
}

pub(crate) fn write_from_json_rows(
    rows_slice: &[u8],
    extras: &[Cow<'_, str>],
    out: &mut Vec<u8>,
) -> Result<(), JsonError> {
    let mut csv = String::with_capacity(rows_slice.len().min(65536) + 128);
    for (c, key) in PLOT_COLUMNS.iter().enumerate() {
        if c > 0 {
            csv.push(',');
        }
        delimited::write_cell(&mut csv, key, Separator::Csv);
    }
    for extra in extras {
        csv.push(',');
        delimited::write_cell(&mut csv, extra, Separator::Csv);
    }

    let mut reader = json::Reader::new(rows_slice);
    let mut fixed_vals: [Option<Cow<'_, str>>; 13] = Default::default();
    let mut extra_vals: Vec<Option<Cow<'_, str>>> = vec![None; extras.len()];

    reader.for_each_array_elem(|r| {
        for slot in &mut fixed_vals {
            *slot = None;
        }
        extra_vals.fill(None);

        r.for_each_object_entry(|r, key| {
            let val = r.read_str()?;
            if let Some(idx) = fixed_column_index(&key) {
                fixed_vals[idx] = Some(val.clone());
            }
            for (j, extra) in extras.iter().enumerate() {
                if extra.as_ref() == key.as_ref() {
                    extra_vals[j] = Some(val.clone());
                }
            }
            Ok(())
        })?;

        csv.push('\n');
        for (c, slot) in fixed_vals.iter().enumerate() {
            if c > 0 {
                csv.push(',');
            }
            if let Some(cell) = slot {
                delimited::write_cell(&mut csv, cell, Separator::Csv);
            }
        }
        for slot in &extra_vals {
            csv.push(',');
            if let Some(cell) = slot {
                delimited::write_cell(&mut csv, cell, Separator::Csv);
            }
        }
        Ok(())
    })?;
    reader.finish()?;

    csv.push('\n');
    json::write_json_escaped_str(out, &csv);
    Ok(())
}

pub(crate) fn write_split_cell_json(text: &str, kind: PlotCellKind, out: &mut Vec<u8>) {
    let is_sep = |c: char| match kind {
        PlotCellKind::Names => matches!(c, '\n' | ';' | '；' | '、' | ','),
        PlotCellKind::Lines => matches!(c, '\n' | ';' | '；'),
    };
    out.push(b'[');
    let mut first = true;
    for part in text.split(is_sep).map(ecma_trim).filter(|s| !s.is_empty()) {
        if !first {
            out.push(b',');
        }
        first = false;
        json::write_json_escaped_str(out, part);
    }
    out.push(b']');
}

#[cfg(test)]
pub(crate) fn parse(text: &str) -> Plot {
    let mut out = Vec::new();
    parse_to_json(text, &mut out);
    serde_json::from_slice(&out).unwrap()
}

#[cfg(test)]
pub(crate) fn write(rows: &[HashMap<String, String>], extras: &[String]) -> String {
    let rows_json = serde_json::to_vec(rows).unwrap();
    let extra_cows: Vec<Cow<'_, str>> = extras.iter().map(|s| Cow::Borrowed(s.as_str())).collect();
    let mut out = Vec::new();
    write_from_json_rows(&rows_json, &extra_cows, &mut out).unwrap();
    serde_json::from_slice(&out).unwrap()
}

#[cfg(test)]
pub(crate) fn split_cell(text: &str, kind: PlotCellKind) -> Vec<String> {
    let mut out = Vec::new();
    write_split_cell_json(text, kind, &mut out);
    serde_json::from_slice(&out).unwrap()
}

#[cfg(test)]
mod tests;
