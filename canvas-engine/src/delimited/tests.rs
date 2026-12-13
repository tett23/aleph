use super::*;

#[test]
fn adr0264_i1_csv_preserves_quoted_cells_and_mixed_record_endings() {
    assert_eq!(
        parse(
            "a,\"b,c\",\"d \"\"e\"\"\",\"f\ng\"\n1,2,3,4\n",
            Separator::Csv
        ),
        [
            vec!["a", "b,c", "d \"e\"", "f\ng"],
            vec!["1", "2", "3", "4"]
        ]
    );
    assert_eq!(
        parse("a,,c\r\n\r\nx,y", Separator::Csv),
        [vec!["a", "", "c"], vec![""], vec!["x", "y"]]
    );
    assert_eq!(parse("\"a\rb\r\nc\"", Separator::Csv), [vec!["a\rb\r\nc"]]);
    assert_eq!(
        parse("x,\n,\r", Separator::Csv),
        [vec!["x", ""], vec!["", ""]]
    );
    assert!(parse("", Separator::Csv).is_empty());
    assert!(parse("\"\"", Separator::Csv).is_empty());
    assert_eq!(
        parse("\"unterminated", Separator::Csv),
        [vec!["unterminated"]]
    );
}

#[test]
fn adr0264_i1_tsv_reads_literal_quotes_and_keeps_the_trailing_cell() {
    assert_eq!(
        parse("a\t\"b\"\tc\n霧笛\t\n", Separator::Tsv),
        [vec!["a", "\"b\"", "c"], vec!["霧笛", ""]]
    );
    let rows = [
        vec!["吾輩🦀".into(), "".into()],
        vec!["甲\t乙\n丙\r丁".into(), "\"字\"".into()],
    ];
    assert_eq!(
        write(&rows, Separator::Tsv).as_bytes(),
        "吾輩🦀\t\n甲 乙 丙 丁\t\"字\"\n".as_bytes()
    );
}

#[test]
fn adr0264_i1_csv_output_matches_the_existing_bytes_and_round_trips() {
    let rows = [
        vec!["scene".into(), "must".into()],
        vec!["霧笛".into(), "父が油を量る;\n母の不在".into()],
        vec!["引用\"".into(), "a,b".into()],
    ];
    let text = write(&rows, Separator::Csv);
    assert_eq!(
        text.as_bytes(),
        "scene,must\n霧笛,\"父が油を量る;\n母の不在\"\n\"引用\"\"\",\"a,b\"\n".as_bytes()
    );
    assert_eq!(parse(&text, Separator::Csv), rows);
    assert_eq!(write(&[], Separator::Csv), "\n");
}
