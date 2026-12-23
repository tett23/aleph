use super::*;
use std::{fs, process::Command};

#[derive(Deserialize)]
struct Fixture {
    name: String,
    markdown: String,
    blocks: Vec<Block>,
    separator: Separator,
    expected: String,
}

#[test]
fn adr0116_i2_paragraph_slots_keep_current_golem_escaping() {
    let blocks: Vec<Block> = serde_json::from_str(
        r#"[{"t":"para","lines":[{"hard":true,"c":[{"t":"strong","c":[{"t":"text","v":"a]b|c"}]}]},{"hard":false,"c":[{"t":"text","v":"番号は ##1 と 50%%"}]}]}]"#,
    )
    .unwrap();
    assert_eq!(
        to_gm(&blocks, Separator::Line).unwrap(),
        "[strong: a\\]b\\|c]\\\n番号は \\##1 と 50\\%%\n"
    );
}

#[test]
fn adr0116_i2_body_keeps_chapter_order_fences_and_task_marks() {
    let blocks: Vec<Block> = serde_json::from_str(
        r#"[{"t":"heading","level":2,"c":[{"t":"text","v":"灯台"}]},{"t":"hr"},{"t":"list","items":[{"depth":1,"ordered":false,"checked":true,"c":[{"t":"text","v":"書く"}]}]},{"t":"code","lang":"gm","text":"%% raw"},{"t":"embed","target":"img/A.PNG","heading":null}]"#,
    )
    .unwrap();
    assert_eq!(
        to_gm(&blocks, Separator::BlankLine).unwrap(),
        "## 灯台\n\n  - ☑ 書く\n\n```gm\n%% raw\n```\n\n@figure img/A.PNG\n"
    );
}

#[test]
fn adr0116_i2_agrees_with_existing_markdown_conversion_cases() {
    let cases: Vec<Fixture> = serde_json::from_str(include_str!("parity.json")).unwrap();
    for case in cases {
        assert_eq!(
            to_gm(&case.blocks, case.separator).unwrap(),
            case.expected,
            "{}: {:?}",
            case.name,
            case.markdown
        );
    }
}

#[test]
fn adr0116_i1_parser_matches_existing_markdown_ast() {
    let cases: Vec<Fixture> = serde_json::from_str(include_str!("parity.json")).unwrap();
    assert_eq!(cases.len(), 32);
    for case in cases {
        assert_eq!(
            serde_json::to_value(parse_blocks(&case.markdown, false)).unwrap(),
            serde_json::to_value(&case.blocks).unwrap(),
            "{}",
            case.name
        );
        assert_eq!(
            to_gm(&parse_blocks(&case.markdown, false), case.separator).unwrap(),
            case.expected
        );
    }
}

#[test]
fn adr0116_i1_parser_keeps_links_and_inline_markup_for_preview() {
    let blocks = parse_blocks(
        "[灯台 **守**](https://x.test/a) ![図](images/a.png) [[人物#家族|父]]",
        false,
    );
    let actual = serde_json::to_value(blocks).unwrap();
    let expected = serde_json::json!([{"t":"para","lines":[{"hard":false,"c":[
        {"t":"link","href":"https://x.test/a","c":[{"t":"text","v":"灯台 "},{"t":"strong","c":[{"t":"text","v":"守"}]}]},
        {"t":"text","v":" "},{"t":"image","src":"images/a.png","alt":"図"},
        {"t":"text","v":" "},{"t":"wikilink","target":"人物","heading":"家族","text":"父"}
    ]}]}]);
    assert_eq!(actual, expected);
}

#[test]
fn adr0116_i1_parser_preserves_blocks_used_by_preview() {
    let cases = [
        (
            "## 見出し ##\n\n一行目  \n二行目\n",
            serde_json::json!([
                {"t":"heading","level":2,"c":[{"t":"text","v":"見出し"}]},
                {"t":"para","lines":[{"c":[{"t":"text","v":"一行目"}],"hard":true},{"c":[{"t":"text","v":"二行目"}],"hard":false}]}
            ]),
        ),
        (
            "- a\n  - b\n    - c\n- d\n1. e\n2) f\n",
            serde_json::json!([
                {"t":"list","items":[
                    {"depth":0,"ordered":false,"c":[{"t":"text","v":"a"}]},
                    {"depth":1,"ordered":false,"c":[{"t":"text","v":"b"}]},
                    {"depth":2,"ordered":false,"c":[{"t":"text","v":"c"}]},
                    {"depth":0,"ordered":false,"c":[{"t":"text","v":"d"}]},
                    {"depth":0,"ordered":true,"c":[{"t":"text","v":"e"}]},
                    {"depth":0,"ordered":true,"c":[{"t":"text","v":"f"}]}
                ]}
            ]),
        ),
        (
            "| a | b |\n|---|:-:|\n| 1 | 2 |\n",
            serde_json::json!([
                {"t":"table","rows":["| a | b |","|---|:-:|","| 1 | 2 |"]}
            ]),
        ),
        (
            "> 引用\n> 続き\n\n---\n",
            serde_json::json!([
                {"t":"quote","lines":[{"c":[{"t":"text","v":"引用"}],"hard":false},{"c":[{"t":"text","v":"続き"}],"hard":false}]},
                {"t":"hr"}
            ]),
        ),
        (
            "![灯台](images/l.png)\n\n文 ![x](y.png)\n",
            serde_json::json!([
                {"t":"image","alt":"灯台","src":"images/l.png"},
                {"t":"para","lines":[{"c":[{"t":"text","v":"文 "},{"t":"image","src":"y.png","alt":"x"}],"hard":false}]}
            ]),
        ),
    ];
    for (source, expected) in cases {
        assert_eq!(
            serde_json::to_value(parse_blocks(source, false)).unwrap(),
            expected,
            "{source:?}"
        );
    }
}

#[test]
fn adr0116_i1_inline_urls_and_unclosed_markup_match_current_rules() {
    let cases = [
        ("**open", serde_json::json!([{"t":"text","v":"**open"}])),
        (
            "snake_case_name",
            serde_json::json!([{"t":"text","v":"snake_case_name"}]),
        ),
        (
            "見てhttps://example.com/x。",
            serde_json::json!([
                {"t":"text","v":"見て"},
                {"t":"link","href":"https://example.com/x","c":[{"t":"text","v":"https://example.com/x"}]},
                {"t":"text","v":"。"}
            ]),
        ),
        (
            "(see www.example.com).",
            serde_json::json!([
                {"t":"text","v":"(see "},
                {"t":"link","href":"http://www.example.com","c":[{"t":"text","v":"www.example.com"}]},
                {"t":"text","v":")."}
            ]),
        ),
        (
            "~~消す~~と~一つ~と\x60~~c~~\x60",
            serde_json::json!([
                {"t":"del","c":[{"t":"text","v":"消す"}]},
                {"t":"text","v":"と~一つ~と"},
                {"t":"code","v":"~~c~~"}
            ]),
        ),
    ];
    for (source, expected) in cases {
        assert_eq!(
            serde_json::to_value(parse_inlines(source, false)).unwrap(),
            expected,
            "{source:?}"
        );
    }
}

#[test]
fn adr0116_i1_count_paragraphs_are_computed_by_rust() {
    let got = tauri::async_runtime::block_on(count_markdown(
        "# 題\n\n**強く** `code` と [リンク](x)\n\n- 項目\n".into(),
    ));
    assert_eq!(got, ["題", "強く code と リンク", "項目"]);
    let got = tauri::async_runtime::block_on(count_markdown(
        "父は[[人物|あの人]]と[[場所#灯台]]へ".into(),
    ));
    assert_eq!(got, ["父はあの人と場所 > 灯台へ"]);
}

#[test]
fn adr0116_i1_table_cells_and_alignment_are_parsed_in_rust() {
    let got = tauri::async_runtime::block_on(parse_markdown_table(
        vec![
            "| a | `\\|` |".into(),
            "|:--|--:|".into(),
            "| 1 | **二** |".into(),
        ],
        false,
    ));
    assert_eq!(
        serde_json::to_value(got).unwrap(),
        serde_json::json!({
            "head": [[{"t":"text","v":"a"}], [{"t":"code","v":"|"}]],
            "body": [[[{"t":"text","v":"1"}], [{"t":"strong","c":[{"t":"text","v":"二"}]}]]],
            "aligns": ["left", "right"]
        })
    );
}

#[test]
fn adr0116_i2_golem_accepts_converted_chapter_when_available() {
    let golem = || Command::new("golem");
    if !golem()
        .arg("--version")
        .output()
        .is_ok_and(|out| out.status.success())
    {
        return;
    }
    let case: Fixture = serde_json::from_str(include_str!("golem.json")).unwrap();
    let gm = to_gm(&case.blocks, case.separator).unwrap();
    assert_eq!(gm, case.expected);
    let dir = crate::fsops::testdir::fresh("mdgm");
    let project = dir.join("p");
    assert!(golem()
        .args(["new", "p", "--no-fonts"])
        .current_dir(&dir)
        .output()
        .unwrap()
        .status
        .success());
    fs::write(project.join("chapters/01.gm"), gm).unwrap();
    let result = golem()
        .args(["check", "--format", "json"])
        .current_dir(project)
        .output()
        .unwrap();
    fs::remove_dir_all(dir).unwrap();
    let diagnostics: Vec<serde_json::Value> = if result.stderr.is_empty() {
        Vec::new()
    } else {
        serde_json::from_slice(&result.stderr).unwrap()
    };
    let errors: Vec<_> = diagnostics
        .iter()
        .filter(|d| d["severity"] == "error" && d["span"]["file"] == "chapters/01.gm")
        .collect();
    assert!(errors.is_empty(), "converted chapter errors: {errors:?}");
}

fn output_blocks(source: &str) -> serde_json::Value {
    serde_json::to_value(parse_blocks(source, true)).unwrap()
}

fn output_inlines(source: &str) -> serde_json::Value {
    serde_json::to_value(parse_inlines(source, true)).unwrap()
}

#[test]
fn adr0347_i1_a_sheet_keeps_tags_notes_references_and_escapes_as_before() {
    let text = |v: &str| serde_json::json!([{"t":"text","v":v}]);
    for source in [
        "<ruby>睡蓮<rt>すいれん</rt></ruby>",
        "字[^1]と&amp;と&#32;",
        "![図](<a b.png>)",
    ] {
        assert_eq!(
            serde_json::to_value(parse_inlines(source, false)).unwrap(),
            text(source),
            "{source:?}"
        );
    }
    assert_eq!(
        serde_json::to_value(parse_blocks("[^1]: 注\n\n    続き", false)).unwrap(),
        serde_json::json!([
            {"t":"para","lines":[{"c":text("[^1]: 注"),"hard":false}]},
            {"t":"para","lines":[{"c":text("続き"),"hard":false}]}
        ])
    );
    assert_eq!(
        serde_json::to_value(parse_inlines(r"[a](x\(y) ![a\]b](z.png)", false)).unwrap(),
        serde_json::json!([
            {"t":"link","href":r"x\(y","c":text("a")},
            {"t":"text","v":" "},
            {"t":"image","src":"z.png","alt":r"a\]b"}
        ])
    );
}

#[test]
fn adr0347_i1_a_table_of_a_sheet_keeps_its_tags_as_text() {
    let rows = || vec!["| <ruby>字 |".into(), "| --- |".into()];
    let head = |output| {
        let table = tauri::async_runtime::block_on(parse_markdown_table(rows(), output));
        serde_json::to_value(table).unwrap()["head"].clone()
    };
    assert_eq!(
        head(false),
        serde_json::json!([[{"t":"text","v":"<ruby>字"}]])
    );
    assert_eq!(
        head(true),
        serde_json::json!([[{"t":"html","v":"<ruby>"},{"t":"text","v":"字"}]])
    );
}

#[test]
fn adr0347_i4_escapes_code_other_tags_and_wikilinks_of_an_output_stay_text() {
    for (source, shown) in [
        (r"\<ruby\>字\<\/ruby\>", "<ruby>字</ruby>"),
        ("&lt;ruby&gt;", "<ruby>"),
        (r"字\[^1\]", "字[^1]"),
        ("<script>x</script>", "<script>x</script>"),
        ("<ruby onclick=x>", "<ruby onclick=x>"),
        ("[[人物]]", "[[人物]]"),
        ("![[人物]]", "![[人物]]"),
    ] {
        let text = serde_json::json!([{"t":"text","v":shown}]);
        assert_eq!(output_inlines(source), text, "{source:?}");
        assert_eq!(
            output_blocks(source),
            serde_json::json!([{"t":"para","lines":[{"c":text,"hard":false}]}]),
            "{source:?}"
        );
    }
    assert_eq!(
        output_inlines("`<ruby>[^1]&amp;`"),
        serde_json::json!([{"t":"code","v":"<ruby>[^1]&amp;"}])
    );
}

#[test]
fn adr0347_i4_an_escaped_backslash_at_the_end_of_a_line_is_not_a_break() {
    let lines = |source| output_blocks(source)[0]["lines"].clone();
    assert_eq!(
        lines("C:\\\\\n次"),
        serde_json::json!([
            {"c":[{"t":"text","v":"C:\\"}],"hard":false},
            {"c":[{"t":"text","v":"次"}],"hard":false}
        ])
    );
    assert_eq!(
        lines("一\\\n次"),
        serde_json::json!([
            {"c":[{"t":"text","v":"一"}],"hard":true},
            {"c":[{"t":"text","v":"次"}],"hard":false}
        ])
    );
}

// ADR 0347: what only an output has
#[test]
fn an_output_reads_tags_references_and_destinations() {
    for (source, expected) in [
        (
            r#"池の<ruby>睡蓮<rt>すいれん</rt></ruby><span class="kenten">点</span><br>"#,
            serde_json::json!([
                {"t":"text","v":"池の"},{"t":"html","v":"<ruby>"},{"t":"text","v":"睡蓮"},
                {"t":"html","v":"<rt>"},{"t":"text","v":"すいれん"},{"t":"html","v":"</rt>"},
                {"t":"html","v":"</ruby>"},{"t":"html","v":"<span class=\"kenten\">"},
                {"t":"text","v":"点"},{"t":"html","v":"</span>"},{"t":"html","v":"<br>"}
            ]),
        ),
        (
            "&#32;a &amp; b&#x41; &quot;&#0;",
            serde_json::json!([{"t":"text","v":" a & b&#x41; \"\u{fffd}"}]),
        ),
        (
            r"![池\]](<../a \<b\>.png>)[外](x\(1\)\\)",
            serde_json::json!([
                {"t":"image","src":"../a <b>.png","alt":"池]"},
                {"t":"link","href":r"x(1)\","c":[{"t":"text","v":"外"}]}
            ]),
        ),
        (
            "字[^s1]。",
            serde_json::json!([
                {"t":"text","v":"字"},{"t":"noteref","label":"s1"},{"t":"text","v":"。"}
            ]),
        ),
    ] {
        assert_eq!(output_inlines(source), expected, "{source:?}");
    }
}

// ADR 0347: the paragraphs of a note after the first are indented by four spaces
#[test]
fn an_output_reads_notes_with_their_paragraphs() {
    let line = |v: &str| serde_json::json!({"c":[{"t":"text","v":v}],"hard":false});
    assert_eq!(
        output_blocks("[^1]: 一\n\n    二\n\n[^e1]: 三\n\n後"),
        serde_json::json!([
            {"t":"note","label":"1","paragraphs":[line("一"), line("二")]},
            {"t":"note","label":"e1","paragraphs":[line("三")]},
            {"t":"para","lines":[line("後")]}
        ])
    );
    assert_eq!(output_blocks(""), serde_json::json!([]));
}
