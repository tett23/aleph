// The three-way merge moved from app/merge3.ts (docs/adr/0063, docs/adr/0116).
// ts-cases.json holds the inputs and the outputs of app/merge3.ts before it was
// removed, so the Rust merge is compared with the TypeScript one it replaced.
use super::*;
use serde::Deserialize;

fn lines(xs: &[&str]) -> String {
    xs.join("\n")
}

fn merged(base: &str, ours: &str, theirs: &str) -> Option<String> {
    let m = merge3(base, ours, theirs);
    (m.conflicts == 0).then_some(m.text)
}

fn owned(xs: &[&str]) -> Vec<String> {
    xs.iter().map(|x| x.to_string()).collect()
}

#[test]
fn adr0116_i2_a_change_on_one_side_is_taken_and_the_same_change_once() {
    let base = lines(&["a", "b", "c", "d", "e"]);
    assert_eq!(
        merged(
            &base,
            &lines(&["A", "b", "c", "d", "e"]),
            &lines(&["a", "b", "c", "d", "E"])
        ),
        Some(lines(&["A", "b", "c", "d", "E"]))
    );
    assert_eq!(
        merged(
            &base,
            &lines(&["a", "B", "c", "d", "e"]),
            &lines(&["a", "B", "c", "d", "e"])
        ),
        Some(lines(&["a", "B", "c", "d", "e"]))
    );
    assert_eq!(
        merged(&base, &base, &lines(&["a", "x", "e"])),
        Some(lines(&["a", "x", "e"]))
    );
    assert_eq!(
        merged(&base, &lines(&["a", "x", "e"]), &base),
        Some(lines(&["a", "x", "e"]))
    );
}

#[test]
fn adr0116_i2_different_changes_in_one_place_are_a_conflict_with_base_ours_and_theirs() {
    let m = merge3(
        &lines(&["a", "b", "c"]),
        &lines(&["a", "ours", "c"]),
        &lines(&["a", "theirs", "c"]),
    );
    assert_eq!(m.conflicts, 1);
    assert_eq!(
        m.chunks,
        vec![
            Chunk::Ok {
                lines: owned(&["a"])
            },
            Chunk::Conflict {
                base: owned(&["b"]),
                ours: owned(&["ours"]),
                theirs: owned(&["theirs"])
            },
            Chunk::Ok {
                lines: owned(&["c"])
            },
        ]
    );
}

#[test]
fn adr0116_i2_additions_removals_adjacent_changes_and_the_first_and_last_lines() {
    let base = lines(&["a", "b", "c", "d"]);
    assert_eq!(
        merged(
            &base,
            &lines(&["a", "b", "new", "c", "d"]),
            &lines(&["b", "c", "d"])
        ),
        Some(lines(&["b", "new", "c", "d"]))
    );
    assert_eq!(
        merged(
            &base,
            &lines(&["A", "b", "c", "d"]),
            &lines(&["a", "b", "c", "D"])
        ),
        Some(lines(&["A", "b", "c", "D"]))
    );
    // changes on neighbouring lines with no line between them meet in one place
    let adj = merge3(
        &base,
        &lines(&["a", "B", "c", "d"]),
        &lines(&["a", "b", "C", "d"]),
    );
    assert_eq!(adj.conflicts, 1);
}

#[test]
fn adr0116_i2_empty_files_and_the_final_newline() {
    assert_eq!(merged("", "", "x").as_deref(), Some("x"));
    assert_eq!(merged("", "y", "").as_deref(), Some("y"));
    assert_eq!(merged("a\n", "a\nb\n", "a\n").as_deref(), Some("a\nb\n"));
    assert_eq!(merged("a\nb\n", "a\nb\n", "a\nb").as_deref(), Some("a\nb"));
    assert_eq!(merge3("", "x", "y").conflicts, 1);
}

#[test]
fn adr0116_i2_each_conflict_takes_theirs_ours_or_both_with_ours_first() {
    let m = merge3(
        &lines(&["a", "b", "c", "d"]),
        &lines(&["a", "B1", "c", "D1"]),
        &lines(&["a", "B2", "c", "D2"]),
    );
    assert_eq!(m.conflicts, 2);
    assert_eq!(
        resolve(&m.chunks, &[Choice::Ours, Choice::Theirs]),
        lines(&["a", "B1", "c", "D2"])
    );
    assert_eq!(
        resolve(&m.chunks, &[Choice::Theirs, Choice::Both]),
        lines(&["a", "B2", "c", "D1", "D2"])
    );
    // a choice not given is ours
    assert_eq!(resolve(&m.chunks, &[]), lines(&["a", "B1", "c", "D1"]));
}

#[test]
fn adr0116_i2_match_lines_is_a_longest_common_subsequence_in_order() {
    let m = match_lines(
        &owned(&["a", "b", "c", "d"]),
        &owned(&["x", "a", "c", "y", "d"]),
    );
    assert_eq!(m, vec![1, -1, 2, 4]);
    assert_eq!(match_lines(&[], &owned(&["a"])), Vec::<i64>::new());
    assert_eq!(match_lines(&owned(&["a"]), &[]), vec![-1]);
}

#[test]
fn adr0116_i2_the_frontend_reads_chunks_tagged_by_t() {
    let m = merge3("a\nb", "a\nB", "a\nC");
    let json = serde_json::to_value(&m).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "chunks": [
                { "t": "ok", "lines": ["a"] },
                { "t": "conflict", "base": ["b"], "ours": ["B"], "theirs": ["C"] }
            ],
            "conflicts": 1,
            "text": "a\nB"
        })
    );
    let back: Vec<Chunk> = serde_json::from_value(json["chunks"].clone()).unwrap();
    let choices: Vec<Choice> = serde_json::from_str(r#"["both"]"#).unwrap();
    assert_eq!(resolve(&back, &choices), "a\nB\nC");
}

#[derive(Deserialize)]
struct Resolved {
    ours: String,
    theirs: String,
    both: String,
    none: String,
}

#[derive(Deserialize)]
struct TsCase {
    base: String,
    ours: String,
    theirs: String,
    match_ours: Vec<i64>,
    chunks: Vec<Chunk>,
    conflicts: usize,
    resolved: Resolved,
}

#[test]
fn adr0116_i2_rust_merge_agrees_with_the_removed_typescript_merge() {
    let cases: Vec<TsCase> = serde_json::from_str(include_str!("ts-cases.json")).unwrap();
    assert!(cases.len() >= 200);
    assert!(cases.iter().any(|c| c.conflicts > 0));
    for c in &cases {
        let input = format!("{:?}", (&c.base, &c.ours, &c.theirs));
        let split = |s: &str| s.split('\n').map(str::to_owned).collect::<Vec<_>>();
        assert_eq!(
            match_lines(&split(&c.base), &split(&c.ours)),
            c.match_ours,
            "{input}"
        );
        let m = merge3(&c.base, &c.ours, &c.theirs);
        assert_eq!(m.chunks, c.chunks, "{input}");
        assert_eq!(m.conflicts, c.conflicts, "{input}");
        let all = |choice| vec![choice; m.chunks.len()];
        assert_eq!(
            resolve(&m.chunks, &all(Choice::Ours)),
            c.resolved.ours,
            "{input}"
        );
        assert_eq!(
            resolve(&m.chunks, &all(Choice::Theirs)),
            c.resolved.theirs,
            "{input}"
        );
        assert_eq!(
            resolve(&m.chunks, &all(Choice::Both)),
            c.resolved.both,
            "{input}"
        );
        assert_eq!(resolve(&m.chunks, &[]), c.resolved.none, "{input}");
        assert_eq!(m.text, c.resolved.none, "{input}");
    }
}

/// A seeded pseudo-random generator (mulberry32), the one the TypeScript test used.
fn rng(mut seed: i32) -> impl FnMut() -> f64 {
    move || {
        seed = seed.wrapping_add(0x6d2b79f5);
        let s = seed as u32;
        let mut t = (s ^ (s >> 15)).wrapping_mul(1 | s);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
}

#[test]
fn adr0116_i2_random_triples_keep_every_one_sided_line_and_equal_sides_give_the_other() {
    let mut r = rng(63);
    for n in 0..10_000 {
        let len = (r() * 8.0) as usize;
        let base: Vec<String> = (0..len).map(|i| format!("l{i}")).collect();
        let mut edit = |tag: &str| {
            let mut out = base.clone();
            let k = (r() * 3.0) as usize;
            for j in 0..k {
                let at = (r() * (out.len() + 1) as f64) as usize;
                let op = ["add", "del", "chg"][(r() * 3.0) as usize];
                let line = format!("{tag}{n}-{j}");
                match op {
                    "add" => out.insert(at, line),
                    "del" if at < out.len() => {
                        out.remove(at);
                    }
                    _ if op != "del" && at < out.len() => out[at] = line,
                    _ => {}
                }
            }
            out
        };
        let ours = edit("o");
        let theirs = edit("t");
        let (b, o, t) = (base.join("\n"), ours.join("\n"), theirs.join("\n"));
        assert_eq!(resolve(&merge3(&b, &b, &t).chunks, &[]), t);
        assert_eq!(resolve(&merge3(&b, &o, &b).chunks, &[]), o);
        let m = merge3(&b, &o, &t);
        if m.conflicts == 0 {
            let out = resolve(&m.chunks, &[]);
            let out: Vec<&str> = out.split('\n').collect();
            for l in ours.iter().chain(&theirs).filter(|l| !base.contains(l)) {
                assert!(out.contains(&l.as_str()), "{l} lost: {:?}", (&b, &o, &t));
            }
        }
    }
}
