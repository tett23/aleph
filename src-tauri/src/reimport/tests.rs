// The merge of a reimported manuscript (docs/adr/0368).
use super::marks::{take_off, written};
use super::similar::Likeness;
use super::*;

mod history;

fn strings(text: &str) -> Vec<String> {
    text.split('\n').map(str::to_owned).collect()
}

/// The text with every place settled by one pick.
fn all(base: &str, current: &str, author: &str, pick: Pick) -> Settled {
    let merged = Merged::of(base, current, author);
    let picks = vec![Some(pick); merged.places().len()];
    merged.settle(&picks)
}

/// The merged text when nothing is to be settled.
fn merged(base: &str, current: &str, author: &str) -> Settled {
    let m = Merged::of(base, current, author);
    assert_eq!(m.places().len(), 0, "places to settle: {:?}", m.places());
    m.settle(&[])
}

/// The lines without the marks that `current` has and `base` does not.
fn plain(text: &str, base: &str) -> Vec<String> {
    take_off(&strings(text), &written(&strings(base))).0
}

/// Every sequence of the given lines up to a length.
fn sequences(lines: &[&str], length: usize) -> Vec<String> {
    let mut out: Vec<Vec<&str>> = vec![vec![]];
    let mut last = out.clone();
    for _ in 0..length {
        last = last
            .iter()
            .flat_map(|s| lines.iter().map(move |l| [s.as_slice(), &[l]].concat()))
            .collect();
        out.extend(last.iter().cloned());
    }
    out.into_iter().map(|s| s.join("\n")).collect()
}

const PICKS: [Pick; 4] = [Pick::Author, Pick::Current, Pick::Both, Pick::Combined];
const KINDS: [&str; 3] = ["段落。", "| 甲 |", ""];

/// Runs a check on every three texts of up to four lines, on as many threads as there are. Texts of up to
/// three lines are settled in every way, and the others in one way each, taken in turn, for the time it takes.
fn every_three(check: impl Fn(&str, &str, &str, &[Pick]) + Sync) {
    let texts = sequences(&KINDS, 4);
    let threads = std::thread::available_parallelism().map_or(4, usize::from);
    std::thread::scope(|scope| {
        for part in texts.chunks(texts.len().div_ceil(threads)) {
            let (texts, check) = (&texts, &check);
            scope.spawn(move || {
                for base in part {
                    for (n, current) in texts.iter().enumerate() {
                        for (m, author) in texts.iter().enumerate() {
                            let short = [base, current, author]
                                .iter()
                                .all(|t| t.matches('\n').count() < 3);
                            let turn = (n + m) % PICKS.len();
                            let picks = if short {
                                &PICKS[..]
                            } else {
                                &PICKS[turn..=turn]
                            };
                            check(base, current, author, picks);
                        }
                    }
                }
            });
        }
    });
}

#[test]
fn adr0368_i1_i2_i3_i7_i8_every_three_short_texts() {
    every_three(|base, current, author, picks| {
        let m = Merged::of(base, current, author);
        // I3: with nothing to take off, the merge is the one of docs/adr/0063
        let lines = merge3(base, current, author);
        assert_eq!(m.places().len(), lines.conflicts);
        let open = m.settle(&[]);
        assert_eq!(open.text, lines.text, "I3: {base:?} {current:?} {author:?}");
        if base == author {
            assert!(m.places().is_empty());
            assert_eq!(open.text, current, "I1: {base:?} {current:?}");
        }
        if base == current {
            assert!(m.places().is_empty());
            assert_eq!(open.text, author, "I2: {base:?} {author:?}");
        }
        for &pick in picks {
            let places = m.places();
            if places.is_empty() && pick != picks[0] {
                continue;
            }
            if pick == Pick::Combined && places.iter().any(|p| p.combined.is_none()) {
                continue;
            }
            let settled = if places.is_empty() {
                open.clone()
            } else {
                m.settle(&vec![Some(pick); places.len()])
            };
            let (b, c, a, r) = (
                strings(base),
                strings(current),
                strings(author),
                strings(&settled.text),
            );
            // I8: no line comes from elsewhere
            let combined: Vec<String> = places
                .iter()
                .flat_map(|p| p.combined.clone().unwrap_or_default())
                .collect();
            assert!(
                r.iter().all(|l| c.contains(l)
                    || a.contains(l)
                    || (pick == Pick::Combined && combined.contains(l))
                    || (pick == Pick::Both && l.is_empty())
                    || (r.len() == 1 && l.is_empty())),
                "I8: {base:?} {current:?} {author:?} {:?}",
                settled.text
            );
            if places.is_empty() {
                // I7: the straight count of the lines
                let expected: Vec<&str> = KINDS
                    .into_iter()
                    .filter(|line| {
                        let n = |t: &[String]| t.iter().filter(|l| l == line).count();
                        let (b, c, a, r) = (n(&b), n(&c), n(&a), n(&r));
                        !line.is_empty()
                            && r > 0
                            && (r > b.max(c).max(a) || (c.min(a) < b && r >= b))
                    })
                    .collect();
                let mut got: Vec<&str> = settled
                    .report
                    .checks
                    .iter()
                    .map(|c| c.text.as_str())
                    .collect();
                got.sort_unstable();
                let mut expected = expected;
                expected.sort_unstable();
                assert_eq!(got, expected, "I7: {base:?} {current:?} {author:?}");
            }
        }
    });
}

#[test]
fn adr0368_i9_a_manuscript_with_crlf_merges_as_one_with_lf() {
    let texts = sequences(&KINDS, 3);
    let crlf = |t: &str| t.replace('\n', "\r\n");
    for base in &texts {
        for current in &texts {
            for author in &texts {
                let lf = all(base, current, author, Pick::Both);
                let cr = all(base, &crlf(current), author, Pick::Both);
                if current.contains('\n') {
                    assert_eq!(cr.text, crlf(&lf.text), "{base:?} {current:?} {author:?}");
                }
            }
        }
    }
}

#[test]
fn adr0368_i1_mixed_line_ends_and_no_last_line_end_stay() {
    let base = "一。\n\n二。\n\n三。\n";
    for current in [
        "一。\r\n\n二と。\n\r\n三。\r\n",
        "一。\n\n二と。\n\n三。",
        "一。\n\n@label x",
        "@label x\n",
        "@label x",
        "",
        "\n\n",
    ] {
        assert_eq!(merged(base, current, base).text, current);
    }
}

#[test]
fn adr0368_i9_the_authors_lines_take_the_line_end_of_the_manuscript() {
    let settled = merged(
        "一。\n\n二。\n",
        "一。\r\n\r\n二。\r\n",
        "一。\n\n二と。\n\n三。\n",
    );
    assert_eq!(settled.text, "一。\r\n\r\n二と。\r\n\r\n三。\r\n");
}

/// A manuscript with a mark at every place one can be, each with a name of its own.
fn marked(lines: &[&str], which: usize) -> (String, Vec<String>) {
    let mut out = Vec::new();
    let mut marks = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let on = |bit: usize| which >> ((i * 2 + bit) % 8) & 1 == 1;
        let mut line = line.to_string();
        if line.starts_with('#') || line.starts_with('|') || line.starts_with("```j") {
            if on(0) {
                marks.push(format!("@label x{i}"));
                out.push(format!("@label x{i}"));
            }
            if on(1) && line.starts_with('|') {
                marks.push(format!("@caption 表{i}"));
                out.push(format!("@caption 表{i}"));
            }
            if on(1) && line.starts_with("```j") {
                marks.push(format!("caption=\"例{i}\""));
                line = format!("{line} caption=\"例{i}\"");
            }
        } else if let Some(at) = line.find("寿命").filter(|_| on(0)) {
            let mark = format!("[index reading=よみ{i}: 寿命]");
            let at = if on(1) { at + "寿命".len() } else { at };
            line.insert_str(at, &mark);
            marks.push(mark);
        }
        out.push(line);
    }
    (out.join("\n"), marks)
}

const BLOCKS: [&str; 7] = [
    "# 見出しの一",
    "この寿命の決めかたを述べる。",
    "",
    "| 方式 | 速さ |",
    "```js",
    "let x = 1;",
    "```",
];

/// Base, and the texts the author may have made of it by dropping, changing, moving or adding a line.
fn authors() -> Vec<Vec<&'static str>> {
    let blocks = BLOCKS.to_vec();
    let mut out = vec![blocks.clone()];
    for i in 0..4 {
        let mut dropped = blocks.clone();
        let line = dropped.remove(i);
        out.push(dropped.clone());
        dropped.push("");
        dropped.push(line);
        out.push(dropped);
        for with in [
            "# 見出しの二",
            "この寿命の長さを、先に述べる。",
            "まったく違う。",
            "| 方式 | 速度 |",
        ] {
            let mut changed = blocks.clone();
            changed[i] = with;
            out.push(changed.clone());
            changed.insert(i, blocks[i]);
            out.push(changed);
        }
    }
    let mut code = blocks.clone();
    code[5] = "let x = 2;";
    out.push(code.clone());
    code[5] = "print(\"まったく違うプログラム\")";
    out.push(code);
    out
}

#[test]
fn adr0368_i11_i12_i13_i14_i15_a_mark_goes_back_once_or_is_listed() {
    let base = BLOCKS.join("\n");
    let picks = [Pick::Author, Pick::Current, Pick::Both];
    let bare: Vec<(String, Pick, String)> = authors()
        .iter()
        .map(|author| author.join("\n"))
        .flat_map(|author| picks.map(|pick| (author.clone(), pick)))
        .map(|(author, pick)| {
            let text = all(&base, &base, &author, pick).text;
            (author, pick, text)
        })
        .collect();
    // each bit of `which` turns marks on or off; every pair of them meets in these
    for which in (0..256).filter(|w| w % 5 == 0) {
        let (current, marks) = marked(&BLOCKS, which);
        for (author, pick, bare) in &bare {
            let (author, pick) = (author.as_str(), *pick);
            let settled = all(&base, &current, author, pick);
            let why = format!("{current}\n--\n{author}\n--\n{}", settled.text);
            for mark in &marks {
                let back = settled.text.matches(mark.as_str()).count();
                let lost = settled
                    .report
                    .lost
                    .iter()
                    .filter(|m| m.source == *mark)
                    .count();
                assert_eq!(back + lost, 1, "I11: {mark}\n{why}");
            }
            assert_eq!(
                settled.report.lost.len()
                    + marks.iter().filter(|m| settled.text.contains(*m)).count(),
                marks.len(),
                "I11\n{why}"
            );
            let body = plain(&settled.text, &base);
            assert_eq!(&body.join("\n"), bare, "I12\n{why}");
            on_the_same_line(&settled, &current, &why);
        }
    }
}

/// I13, I14 and I15, read from the text that came out.
fn on_the_same_line(settled: &Settled, current: &str, why: &str) {
    let none = Default::default();
    let (from, before) = take_off(&strings(current), &none);
    let (to, after) = take_off(&strings(&settled.text), &none);
    for mark in &after {
        let was = before.iter().find(|m| m.source == mark.source).unwrap();
        let (old, new) = (&from[was.line], &to[mark.line]);
        let code = |lines: &[String], at: usize| lines[at..].join("\n");
        let same = old == new
            && (!old.starts_with("```")
                || code(&from, was.line).lines().nth(1) == code(&to, mark.line).lines().nth(1));
        if same {
            assert_eq!(was.at, mark.at, "I13: {}\n{why}", mark.source);
        } else {
            assert!(
                settled
                    .report
                    .moved
                    .iter()
                    .any(|m| m.mark.source == mark.source.trim()),
                "I14: {}\n{why}",
                mark.source
            );
        }
    }
    for (i, a) in after.iter().enumerate() {
        for b in after[i + 1..].iter().filter(|b| b.line == a.line) {
            if a.kind == MarkKind::Label && b.kind == MarkKind::Label {
                panic!("I15: two labels on {}\n{why}", to[a.line]);
            }
        }
    }
}

#[test]
fn adr0368_i1_i12_marks_go_back_where_they_were() {
    let base = "---\ntitle: x\n---\n\n# 一\n\n[strong: 寿命]の[code: a]と寿命。\n\n@math\n```tex\na\n```\n\n- 寿命\n  続き\n\n@style wide\n| 甲 |\n| --- |\n\n@figure a.png alt=\"寿命\"\n";
    let lines = strings(base);
    for (i, line) in lines.iter().enumerate() {
        let chars: Vec<char> = line.chars().collect();
        for at in 0..=chars.len() {
            let current = [
                &lines[..i],
                &[format!(
                    "{}[index reading=じゅみょう: 寿命]{}",
                    chars[..at].iter().collect::<String>(),
                    chars[at..].iter().collect::<String>()
                )],
                &lines[i + 1..],
            ]
            .concat()
            .join("\n");
            assert_eq!(merged(base, &current, base).text, current);
        }
        for mark in [
            "@label a",
            "@caption b",
            "@label a\n@caption b",
            "@caption b\n\n@label c",
        ] {
            let current = [&lines[..i], &[mark.to_owned()], &lines[i..]]
                .concat()
                .join("\n");
            assert_eq!(merged(base, &current, base).text, current);
        }
    }
    let captions = base.replace("```tex", "```tex caption=\"式\" lines");
    assert_eq!(merged(base, &captions, base).text, captions);
}

#[test]
fn adr0368_i3_i11_index_entries_do_not_make_a_place_to_settle() {
    let base = "一つめの寿命を述べる。\n\n二つめの寿命を述べる。\n";
    let current = base.replace("寿命", "[index reading=じゅみょう: 寿命]寿命");
    let author = base.replace("述べる", "説く");
    let settled = merged(base, &current, &author);
    assert_eq!(settled.text, current.replace("述べる", "説く"));
    assert!(settled.report.lost.is_empty());
    assert_eq!(settled.report.moved.len(), 2);
}

#[test]
fn adr0368_i11_i14_a_label_follows_a_heading() {
    let base = "# 章\n\n## 表と一覧\n\n段落。\n\n## 注のある節\n\n終わり。\n";
    let current = base.replace("## 表と一覧", "@label sec-list\n## 表と一覧");
    // the title changed
    let author = base.replace("表と一覧", "表と箇条書きの一覧");
    let settled = merged(base, &current, &author);
    assert!(settled
        .text
        .contains("@label sec-list\n## 表と箇条書きの一覧\n"));
    let moved = &settled.report.moved[0];
    assert_eq!(moved.mark.kind, MarkKind::Label);
    assert_eq!(moved.mark.on, "## 表と一覧");
    assert_eq!(moved.to.as_deref(), Some("## 表と箇条書きの一覧"));
    assert_eq!(moved.line, Some(4));
    // the heading went
    let settled = merged(
        base,
        &format!("{current}\n[ref sec-list]を見る。\n"),
        &base.replace("## 表と一覧\n\n", ""),
    );
    assert!(!settled.text.contains("@label"));
    assert_eq!(settled.report.lost[0].source, "@label sec-list");
    assert_eq!(settled.report.lost[0].refs, 1);
    // the heading moved
    let author = "# 章\n\n段落。\n\n## 注のある節\n\n終わり。\n\n## 表と一覧\n";
    let settled = merged(base, &current, author);
    assert!(settled
        .text
        .ends_with("終わり。\n\n@label sec-list\n## 表と一覧\n"));
}

#[test]
fn adr0368_i15_two_labels_do_not_meet_on_one_heading() {
    let base = "## まとめ\n\n甲の話。\n\n## まとめ\n\n乙の話。\n";
    let current = "@label a\n## まとめ\n\n甲の話。\n\n@label b\n## まとめ\n\n乙の話。\n";
    for author in [
        "甲の話。\n\n## まとめ\n\n乙の話。\n",
        "## まとめ\n\n甲の話。\n\n乙の話。\n",
        "## まとめ\n",
    ] {
        let settled = merged(base, current, author);
        assert_eq!(
            settled.text.matches("@label").count(),
            1,
            "{}",
            settled.text
        );
        assert_eq!(settled.report.lost.len(), 1);
    }
}

#[test]
fn adr0368_i15_a_caption_of_the_author_is_not_joined_by_another() {
    let base = "```js\nlet x = 1;\n```\n";
    let current = "```js caption=\"例\"\nlet x = 1;\n```\n";
    let author = "@caption app.js\n```js\nlet x = 1;\n```\n";
    let settled = merged(base, current, author);
    assert_eq!(settled.text, author);
    assert_eq!(settled.report.lost.len(), 1);
}

#[test]
fn adr0368_i11_an_index_entry_whose_word_went_is_listed() {
    let base = "古い項目の寿命を、先に述べる。\n";
    let current = "古い項目の[index reading=じゅみょう: 寿命]寿命を、先に述べる。\n";
    let settled = merged(base, current, "古い項目の期限を、先に述べる。\n");
    assert_eq!(settled.text, "古い項目の期限を、先に述べる。\n");
    assert_eq!(settled.report.lost[0].on, "古い項目の寿命を、先に述べる。");
}

#[test]
fn adr0368_i11_i12_an_index_entry_stays_out_of_a_command() {
    let base = "この変数のuserIdを使って、名前を取りだす。\n";
    let current = "この変数の[index: userId]userIdを使って、名前を取りだす。\n";
    let author = "この変数の[code: userId]を使って、名前を取りだす。\n";
    assert_eq!(
        merged(base, current, author).text,
        "この変数の[index: userId][code: userId]を使って、名前を取りだす。\n"
    );
}

#[test]
fn adr0368_i11_both_ends_of_a_range_are_listed_when_one_goes() {
    let base = "組版を始める。\n\n間の段落。\n\n組版を終える。\n";
    let current = "[index reading=くみはん range=begin: 組版]組版を始める。\n\n間の段落。\n\n[index reading=くみはん range=end: 組版]組版を終える。\n";
    let settled = merged(base, current, "組版を始める。\n\n間の段落。\n");
    assert_eq!(settled.text, "組版を始める。\n\n間の段落。\n");
    assert_eq!(settled.report.lost.len(), 2);
}

#[test]
fn adr0368_i12_marks_in_code_and_in_the_authors_text_stay() {
    let base = "[code: [index a: b]] と [math: [index a: b]]\n\n```\n[index a: b]\n@label x\n```\n\n@caption app.js\n```js\nq\n```\n";
    let (body, marks) = take_off(&strings(base), &written(&strings(base)));
    assert_eq!(body.join("\n"), base);
    assert!(marks.is_empty());
    let (_, all) = take_off(&strings(base), &Default::default());
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].source, "@caption app.js");
}

#[test]
fn adr0368_i14_exactly_enough_likeness_is_taken_and_less_is_not() {
    // ten characters, of which six and five are in a row in both
    assert!(Likeness::of("あいうえおかきくけこ", "あいうえおかサシスセ").enough());
    assert!(!Likeness::of("あいうえおかきくけこ", "あいうえおサシスセソ").enough());
    let base = "# あいうえおかきくけこ\n";
    let current = "@label x\n# あいうえおかきくけこ\n";
    let settled = merged(base, current, "# あいうえおかサシスセ\n");
    assert_eq!(settled.text, "@label x\n# あいうえおかサシスセ\n");
    assert_eq!(settled.report.moved.len(), 1);
    let settled = merged(base, current, "# あいうえおサシスセソ\n");
    assert_eq!(settled.report.lost.len(), 1);
}

#[test]
fn adr0368_i14_the_name_after_a_title_does_not_make_titles_alike() {
    let base = "### 可変長引数 {#variable-arguments}\n";
    let current = "@label x\n### 可変長引数 {#variable-arguments}\n";
    let settled = merged(base, current, "## 関数の引数 {#function-arguments}\n");
    assert_eq!(settled.report.lost.len(), 1);
}

#[test]
fn adr0368_i3_quotation_marks_do_not_make_a_place_to_settle() {
    let base = "It's one.\n\nIt's two.\n\nIt's three.\n";
    let current = "It's one.\n\nIt's the second.\n\nIt's three.\n";
    let author = base.replace('\'', "\u{2019}");
    let settled = merged(base, current, &author);
    assert_eq!(
        settled.text,
        "It\u{2019}s one.\n\nIt's the second.\n\nIt\u{2019}s three.\n"
    );
    assert_eq!(settled.report.quotes, ["It\u{2019}s two."]);
    // the other way round: the editor changed the quotation marks
    let settled = merged(base, &author, current);
    assert_eq!(
        settled.text,
        "It\u{2019}s one.\n\nIt's the second.\n\nIt\u{2019}s three.\n"
    );
    assert_eq!(settled.report.quotes, ["It\u{2019}s two."]);
}

#[test]
fn adr0368_i16_quotation_marks_in_code_and_mathematics_count() {
    for (base, author) in [
        ("a [code: 'x'] b\n", "a [code: \u{2018}x\u{2019}] b\n"),
        ("a [math: x'] b\n", "a [math: x\u{2019}] b\n"),
        ("```\n'x'\n```\n", "```\n\u{2018}x\u{2019}\n```\n"),
    ] {
        assert_eq!(merged(base, base, author).text, author);
        let current = base.replace('x', "y");
        assert_eq!(Merged::of(base, &current, author).places().len(), 1);
    }
}

#[test]
fn adr0368_i7_the_ways_to_be_wrong_in_silence_are_told() {
    let base = "一の段落。\n\n二の段落。\n\n三の段落。\n\n四の段落。\n";
    // both moved the same paragraph, to different places
    let settled = merged(
        base,
        "二の段落。\n\n三の段落。\n\n一の段落。\n\n四の段落。\n",
        "二の段落。\n\n三の段落。\n\n四の段落。\n\n一の段落。\n",
    );
    assert_eq!(settled.report.checks.len(), 1);
    assert_eq!(settled.report.checks[0].doubt, Doubt::Twice);
    // the editor moved what the author dropped
    let settled = merged(
        base,
        "二の段落。\n\n三の段落。\n\n一の段落。\n\n四の段落。\n",
        "二の段落。\n\n三の段落。\n\n四の段落。\n",
    );
    assert_eq!(settled.report.checks.len(), 1);
    assert_eq!(settled.report.checks[0].doubt, Doubt::LeftOver);
    // the same line twice from the beginning
    let twice = format!("{base}\n一の段落。\n");
    assert!(merged(
        &twice,
        &twice.replace("二の", "二つめの"),
        &twice.replace("四の", "四つめの")
    )
    .report
    .checks
    .is_empty());
}

#[test]
fn adr0368_i8_both_keeps_a_label_on_its_heading_and_parts_paragraphs() {
    let base = "前。\n\n## 節\n";
    let current = "前。\n\n@style wide\n## 節\n";
    let author = "前。\n\n足した段落。\n\n## 節\n";
    let settled = all(base, current, author, Pick::Both);
    assert_eq!(settled.text, "前。\n\n足した段落。\n\n@style wide\n## 節\n");
    let settled = all("一。\n", "二。\n", "三。\n", Pick::Both);
    assert_eq!(settled.text, "三。\n\n二。\n");
}

#[test]
fn adr0368_i4_places_not_settled_are_counted() {
    let m = Merged::of(
        "一。\n\n二。\n\n三。\n",
        "甲。\n\n二。\n\n乙。\n",
        "子。\n\n二。\n\n丑。\n",
    );
    assert_eq!(m.places().len(), 2);
    assert_eq!(m.settle(&[]).open, 2);
    assert_eq!(m.settle(&[Some(Pick::Author)]).open, 1);
    assert_eq!(m.settle(&[Some(Pick::Author), Some(Pick::Current)]).open, 0);
    // a text both changes fit in is not there to be picked
    assert_eq!(
        m.settle(&[Some(Pick::Combined), Some(Pick::Current)]).open,
        1
    );
}

#[test]
fn adr0368_i8_the_text_both_changes_fit_in() {
    let m = Merged::of(
        "第一段落は、役割を述べる。\n",
        "はじめの段落は、役割を述べる。\n",
        "第一段落は、役目を述べる。\n",
    );
    assert_eq!(
        m.places()[0].combined,
        Some(vec!["はじめの段落は、役目を述べる。".to_owned()])
    );
}

#[test]
fn adr0368_i3_the_changes_taken_are_shown_before_and_after() {
    let settled = merged(
        "一。\n\n二。\n",
        "一。\n\n二。\n\n注。\n",
        "一と。\n\n二。\n",
    );
    let taken = &settled.report.taken;
    assert_eq!(taken.len(), 1);
    assert_eq!(
        (taken[0].line, &taken[0].before[..], &taken[0].after[..]),
        (1, &["一。".to_owned()][..], &["一と。".to_owned()][..])
    );
}

#[derive(serde::Deserialize)]
struct Tried {
    base: String,
    cases: Vec<Case>,
}

#[derive(serde::Deserialize)]
struct Case {
    name: String,
    #[serde(default)]
    base: String,
    current: String,
    author: String,
    #[serde(default)]
    checks: Option<usize>,
    #[serde(default)]
    moved: Option<String>,
    #[serde(default)]
    lost: Option<usize>,
}

#[test]
fn adr0368_a1_the_tried_changes_are_told_when_they_go_wrong_in_silence() {
    let Tried { base, cases } = serde_json::from_str(include_str!("tried.json")).unwrap();
    assert_eq!(cases.len(), 43);
    for case in &cases {
        let m = Merged::of(&base, &case.current, &case.author);
        if let Some(n) = case.checks {
            assert!(m.places().is_empty(), "{}", case.name);
            assert_eq!(m.settle(&[]).report.checks.len(), n, "{}", case.name);
        }
    }
    assert_eq!(cases.iter().filter(|c| c.checks == Some(1)).count(), 3);
}

#[test]
fn adr0368_a7_kept_cases_of_marks_that_moved_or_went() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("marks.json")).unwrap();
    for case in &cases {
        let settled = all(&case.base, &case.current, &case.author, Pick::Current);
        if let Some(to) = &case.moved {
            assert!(
                settled
                    .report
                    .moved
                    .iter()
                    .any(|m| m.to.as_ref() == Some(to)),
                "{}: {:?}",
                case.name,
                settled.report.moved
            );
        }
        if let Some(n) = case.lost {
            let lost = &settled.report.lost;
            assert_eq!(lost.len(), n, "{}: {lost:?}", case.name);
        }
    }
    assert!(cases.len() > 20);
}
