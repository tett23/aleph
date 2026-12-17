use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
pub struct TimelineRow {
    start: String,
    end: String,
    subplots: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timeline {
    calendar: Vec<String>,
    lanes: Vec<Lane>,
    has_bars: bool,
}

#[derive(Debug, PartialEq, Serialize)]
struct Lane {
    name: String,
    bars: Vec<Bar>,
    height: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
struct Bar {
    index: usize,
    start: usize,
    end: usize,
    row: usize,
}

// Date.parse for the accepted YYYY[-MM[-DD]] forms. Days 1..31 roll over
// the end of a short month, as the existing calendar does.
fn date(value: &str) -> Option<u32> {
    let parts: Vec<_> = value.split('-').collect();
    let decimal = |v: &str, len| {
        (v.len() == len && v.bytes().all(|c| c.is_ascii_digit()))
            .then(|| v.parse::<u32>().ok())
            .flatten()
    };
    let (year, month, day) = match parts.as_slice() {
        [y] => (decimal(y, 4)?, 1, 1),
        [y, m] => (decimal(y, 4)?, decimal(m, 2)?, 1),
        [y, m, d] => (decimal(y, 4)?, decimal(m, 2)?, decimal(d, 2)?),
        _ => return None,
    };
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let lengths = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let months = lengths[..(month - 1) as usize].iter().sum::<u32>();
    // Year zero is a leap year in the proleptic Gregorian calendar.
    let years = 365 * year + year.div_ceil(4) - year.div_ceil(100) + year.div_ceil(400);
    Some(years + months + day)
}

fn decimal_label(value: &str) -> Option<f64> {
    let value_without_sign = value.strip_prefix('-').unwrap_or(value);
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|c| c.is_ascii_digit());
    let valid = value_without_sign.split_once('.').map_or_else(
        || digits(value_without_sign),
        |(whole, fraction)| digits(whole) && digits(fraction),
    );
    valid.then(|| value.parse().ok()).flatten()
}

fn calendar_of(rows: &[TimelineRow], mut saved: Vec<String>) -> Vec<String> {
    let mut seen: HashSet<String> = saved.iter().cloned().collect();
    let appended = rows
        .iter()
        .flat_map(|row| [row.start.as_str(), row.end.as_str()])
        .filter(|label| !label.is_empty() && seen.insert((*label).to_owned()));
    if !saved.is_empty() {
        saved.extend(appended.map(str::to_owned));
        return saved;
    }
    let mut labels: Vec<_> = appended.collect();
    if labels.iter().all(|label| date(label).is_some()) {
        labels.sort_by_cached_key(|label| date(label));
    } else if labels.iter().all(|label| decimal_label(label).is_some()) {
        labels.sort_by(|a, b| decimal_label(a).partial_cmp(&decimal_label(b)).unwrap());
    }
    labels.into_iter().map(str::to_owned).collect()
}

fn packed(name: &str, mut bars: Vec<Bar>) -> Lane {
    let mut order: Vec<_> = (0..bars.len()).collect();
    order.sort_by_key(|&i| (bars[i].start, bars[i].end, i));
    let mut ends = Vec::new();
    for i in order {
        let bar = &mut bars[i];
        let row = ends
            .iter()
            .position(|&end| end <= bar.start)
            .unwrap_or_else(|| {
                ends.push(0);
                ends.len() - 1
            });
        ends[row] = bar.end;
        bar.row = row;
    }
    Lane {
        name: name.to_owned(),
        bars,
        height: ends.len().max(1),
    }
}

fn layout(
    rows: &[TimelineRow],
    calendar: Vec<String>,
    visible: &[usize],
    subplots: &[String],
) -> Timeline {
    let calendar = calendar_of(rows, calendar);
    let mut indices = HashMap::new();
    for (i, label) in calendar.iter().enumerate() {
        indices.entry(label.as_str()).or_insert(i);
    }
    let bars: Vec<_> = visible
        .iter()
        .filter_map(|&index| {
            let row = rows.get(index)?;
            let start = *indices.get(row.start.as_str())?;
            let end = indices.get(row.end.as_str()).copied().unwrap_or(start);
            Some(Bar {
                index,
                start,
                end: start.max(end) + 1,
                row: 0,
            })
        })
        .collect();
    let has_bars = !bars.is_empty();
    let lanes = if subplots.is_empty() {
        vec![packed("（なし）", bars)] // ADR 0189: not an error text
    } else {
        subplots
            .iter()
            .map(|name| {
                packed(
                    name,
                    bars.iter()
                        .filter(|bar| rows[bar.index].subplots.contains(name))
                        .copied()
                        .collect(),
                )
            })
            .collect()
    };
    Timeline {
        calendar,
        lanes,
        has_bars,
    }
}

#[tauri::command]
pub async fn plot_timeline(
    rows: Vec<TimelineRow>,
    calendar: Vec<String>,
    visible: Vec<usize>,
    subplots: Vec<String>,
) -> Timeline {
    layout(&rows, calendar, &visible, &subplots)
}

#[cfg(test)]
mod tests;
