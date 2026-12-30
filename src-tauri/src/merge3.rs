//! Three-way merge by lines (docs/adr/0063), owned by Rust (docs/adr/0116).
//!
//! The diff3 procedure: the lines both sides keep from the base split the text
//! into stable parts and the parts between; a part changed on one side takes
//! that side, the same change on both sides is taken once, and different
//! changes on both sides are a conflict for the writer to settle. `base` is the
//! content last read or written, `ours` the editor's, `theirs` the disk's.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// A stretch of the merged text: lines both sides agree on, or a conflict.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Chunk {
    Ok {
        lines: Vec<String>,
    },
    Conflict {
        base: Vec<String>,
        ours: Vec<String>,
        theirs: Vec<String>,
    },
}

/// How a conflict is settled: the disk's lines, the editor's, or both (the editor's first).
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Choice {
    Ours,
    Theirs,
    Both,
}

/// The chunks of a merge, how many are conflicts, and the text with every conflict taken as ours
/// (the merged text when there is no conflict), so that a merge without conflicts needs no second call.
#[derive(Debug, PartialEq, Serialize)]
pub struct Merge {
    pub chunks: Vec<Chunk>,
    pub conflicts: usize,
    pub text: String,
}

/// Past this many edits, the middle is taken as all changed (Myers' trace would grow too large).
const MAX_EDITS: i64 = 4000;

/// Lines as numbers, equal lines the same number.
fn ids<'a>(a: &'a [String], b: &'a [String]) -> (Vec<usize>, Vec<usize>) {
    let mut table: HashMap<&'a str, usize> = HashMap::new();
    let mut id = |l: &'a String| {
        let next = table.len();
        *table.entry(l.as_str()).or_insert(next)
    };
    let x = a.iter().map(&mut id).collect();
    let y = b.iter().map(&mut id).collect();
    (x, y)
}

/// For each line of `a`, the index of the line of `b` it is matched with in a
/// longest common subsequence, or -1 (Myers' O((N+M)D) algorithm, after the
/// common head and tail are taken off).
pub fn match_lines(a: &[String], b: &[String]) -> Vec<i64> {
    let mut out = vec![-1i64; a.len()];
    let (x, y) = ids(a, b);
    let head = x.iter().zip(&y).take_while(|(p, q)| p == q).count();
    (0..head).for_each(|k| out[k] = k as i64);
    let tail = x[head..]
        .iter()
        .rev()
        .zip(y[head..].iter().rev())
        .take_while(|(p, q)| p == q)
        .count();
    (0..tail).for_each(|t| out[x.len() - 1 - t] = (y.len() - 1 - t) as i64);
    let big_a = &x[head..x.len() - tail];
    let big_b = &y[head..y.len() - tail];
    let n = big_a.len() as i64;
    let m = big_b.len() as i64;
    if n == 0 || m == 0 {
        return out;
    }
    let max = n + m;
    let off = max + 1;
    let at = |k: i64| (k + off) as usize;
    let mut v = vec![0i64; (2 * max + 3) as usize];
    let mut trace: Vec<Vec<i64>> = Vec::new();
    let mut found = -1i64;
    let mut d = 0i64;
    while d <= max.min(MAX_EDITS) && found < 0 {
        // only the diagonals that this step reads, so that long texts do not fill the memory
        trace.push(v[at(-d - 1)..=at(d + 1)].to_vec());
        let mut k = -d;
        while k <= d {
            let mut i = if k == -d || (k != d && v[at(k - 1)] < v[at(k + 1)]) {
                v[at(k + 1)]
            } else {
                v[at(k - 1)] + 1
            };
            let mut j = i - k;
            while i < n && j < m && big_a[i as usize] == big_b[j as usize] {
                i += 1;
                j += 1;
            }
            v[at(k)] = i;
            if i >= n && j >= m {
                found = d;
                break;
            }
            k += 2;
        }
        d += 1;
    }
    if found < 0 {
        return out;
    }
    // back through the trace: the diagonal runs are the matches
    let head = head as i64;
    let mut i = n;
    let mut j = m;
    for d in (1..=found).rev() {
        let tv = &trace[d as usize];
        let at = |k: i64| (k + d + 1) as usize;
        let k = i - j;
        let pk = if k == -d || (k != d && tv[at(k - 1)] < tv[at(k + 1)]) {
            k + 1
        } else {
            k - 1
        };
        let pi = tv[at(pk)];
        let pj = pi - pk;
        while i > pi && j > pj {
            out[(head + i - 1) as usize] = head + j - 1;
            i -= 1;
            j -= 1;
        }
        i = pi;
        j = pj;
    }
    while i > 0 && j > 0 {
        out[(head + i - 1) as usize] = head + j - 1;
        i -= 1;
        j -= 1;
    }
    out
}

fn split(text: &str) -> Vec<String> {
    text.split('\n').map(str::to_owned).collect()
}

/// The merged chunks, and how many of them are conflicts.
pub fn merge3(base: &str, ours: &str, theirs: &str) -> Merge {
    let (b, o, t) = (split(base), split(ours), split(theirs));
    let mo = match_lines(&b, &o);
    let mt = match_lines(&b, &t);
    let mut chunks: Vec<Chunk> = Vec::new();
    let ok = |chunks: &mut Vec<Chunk>, ls: &[String]| {
        if ls.is_empty() {
            return;
        }
        match chunks.last_mut() {
            Some(Chunk::Ok { lines }) => lines.extend_from_slice(ls),
            _ => chunks.push(Chunk::Ok { lines: ls.to_vec() }),
        }
    };
    // the part between two stable lines
    let between = |chunks: &mut Vec<Chunk>, pb: &[String], po: &[String], pt: &[String]| {
        if po == pb {
            ok(chunks, pt);
        } else if pt == pb || po == pt {
            ok(chunks, po);
        } else {
            chunks.push(Chunk::Conflict {
                base: pb.to_vec(),
                ours: po.to_vec(),
                theirs: pt.to_vec(),
            });
        }
    };
    let (mut i, mut a, mut c) = (0usize, 0usize, 0usize);
    for k in 0..b.len() {
        // a stable line: kept by both sides, in order
        if mo[k] < a as i64 || mt[k] < c as i64 {
            continue;
        }
        let (ok_o, ok_t) = (mo[k] as usize, mt[k] as usize);
        between(&mut chunks, &b[i..k], &o[a..ok_o], &t[c..ok_t]);
        ok(&mut chunks, &b[k..=k]);
        i = k + 1;
        a = ok_o + 1;
        c = ok_t + 1;
    }
    between(&mut chunks, &b[i..], &o[a..], &t[c..]);
    let conflicts = chunks
        .iter()
        .filter(|ch| matches!(ch, Chunk::Conflict { .. }))
        .count();
    let text = resolve(&chunks, &[]);
    Merge {
        chunks,
        conflicts,
        text,
    }
}

/// The text with each conflict settled by its choice (ours when none is given).
pub fn resolve(chunks: &[Chunk], choices: &[Choice]) -> String {
    let mut n = 0;
    chunks
        .iter()
        .flat_map(|ch| match ch {
            Chunk::Ok { lines } => lines.clone(),
            Chunk::Conflict { ours, theirs, .. } => {
                let choice = choices.get(n).copied().unwrap_or(Choice::Ours);
                n += 1;
                match choice {
                    Choice::Ours => ours.clone(),
                    Choice::Theirs => theirs.clone(),
                    Choice::Both => [ours.as_slice(), theirs.as_slice()].concat(),
                }
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Merges an open sheet's text with its file's text, against the text last read or written.
#[tauri::command]
pub async fn merge_three_way(base: String, ours: String, theirs: String) -> Merge {
    merge3(&base, &ours, &theirs)
}

/// The settled text of a merge, by the writer's choice for each conflict.
#[tauri::command]
pub async fn resolve_merge(chunks: Vec<Chunk>, choices: Vec<Choice>) -> String {
    resolve(&chunks, &choices)
}

#[cfg(test)]
mod tests;
