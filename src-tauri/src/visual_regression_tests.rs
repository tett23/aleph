use super::*;
use std::fs;

fn png(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR".to_vec();
    bytes.extend(width.to_be_bytes());
    bytes.extend(height.to_be_bytes());
    bytes
}

// windows-pending: ADR 0336 relative refuses until its second stage
#[cfg(unix)]
#[test]
fn adr0253_i2_missing_is_distinct_from_an_added_or_removed_page() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("visual-diff");
    let snapshot = temp.path().join("snapshot");
    fs::create_dir_all(source.join("after/book")).unwrap();
    fs::create_dir_all(source.join("before/book")).unwrap();
    fs::create_dir(&snapshot).unwrap();
    fs::write(source.join("after/book/page-0001.png"), png(3, 4)).unwrap();
    fs::write(source.join("after/book/page-0002.png"), png(3, 4)).unwrap();
    fs::write(source.join("before/book/page-0003.png"), png(3, 4)).unwrap();
    fs::write(source.join("after/book/page-0004.png"), png(3, 4)).unwrap();
    fs::write(
        source.join("summary.md"),
        concat!(
            "| 入力 | ページ | 種類 | 違う画素の数 | 違う画素を囲む矩形 |\n",
            "| --- | --- | --- | --- | --- |\n",
            "| book | page-0001 | `changed` | 前の画像なし | |\n",
            "| book | page-0002 | `added` | | |\n",
            "| book | page-0003 | `removed` | | |\n",
            "| book | page-0005 | `added` | | |\n",
        ),
    )
    .unwrap();
    let result = import(&source, &snapshot).unwrap();
    assert_eq!(
        result
            .pages
            .iter()
            .map(|p| (p.page, p.verdict, p.ci_verdict))
            .collect::<Vec<_>>(),
        [
            (1, Verdict::Uncompared, Some(Verdict::Changed)),
            (2, Verdict::Added, Some(Verdict::Added)),
            (3, Verdict::Removed, Some(Verdict::Removed)),
            (4, Verdict::Uncompared, None),
            (5, Verdict::Uncompared, Some(Verdict::Added)),
        ],
    );
}

// windows-pending: ADR 0336 relative refuses until its second stage
#[cfg(unix)]
#[test]
fn adr0253_i2_result_never_follows_an_image_symlink() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("visual-diff");
    let snapshot = temp.path().join("snapshot");
    fs::create_dir_all(source.join("after/book")).unwrap();
    fs::create_dir(&snapshot).unwrap();
    let outside = temp.path().join("outside.png");
    fs::write(&outside, png(3, 4)).unwrap();
    crate::platform::testkit::symlink(outside, source.join("after/book/page-0001.png"));
    fs::write(
        source.join("summary.md"),
        "| book | page-0001 | `added` | | |\n",
    )
    .unwrap();
    assert_eq!(
        import(&source, &snapshot).unwrap().pages[0].verdict,
        Verdict::Uncompared
    );
}

#[test]
fn adr0253_a1_navigate_places_the_differences_from_the_72_dpi_report_in_the_150_dpi_view() {
    assert_eq!(region_at_dpi([1, 2, 9, 15], 72, 150), [2, 4, 19, 31]);
    assert_eq!(
        bounds("differ: page-0001.png: 1 pixels in 2 3 2 3"),
        Some([2, 3, 2, 3])
    );
}

// windows-pending: ADR 0336 relative and the fake tools wait for the second stage
#[cfg(unix)]
#[test]
fn adr0253_a1_navigate_compares_the_two_renders_at_one_resolution_and_preserves_input_hashes() {
    let temp = tempfile::tempdir().unwrap();
    let cache = temp.path().join("snapshot");
    let before_pdf = temp.path().join("before.pdf");
    let after_pdf = temp.path().join("after.pdf");
    let shem = temp.path().join("shem");
    fs::create_dir(&cache).unwrap();
    fs::write(&before_pdf, "BEFORE bytes").unwrap();
    fs::write(&after_pdf, "AFTER bytes").unwrap();
    fs::write(cache.join("fixture-before.png"), png(65, 90)).unwrap();
    fs::write(cache.join("fixture-after.png"), png(72, 70)).unwrap();
    fs::write(
        &shem,
        r#"#!/bin/sh
set -eu
case "$1" in
  --version) echo 'shem stub-1' ;;
  render)
    [ "$2 $3 $4 $5" = "--dpi 150 --format png" ] || exit 64
    mkdir "$7"
    case "$6" in
      */before.pdf) cp fixture-before.png "$7/page-00001.png" ;;
      */after.pdf)
        cp fixture-after.png "$7/page-0001.png"
        cp fixture-after.png "$7/page-0002.png" ;;
      *) exit 64 ;;
    esac ;;
  diff)
    [ "$2 $3 $4" = "before after diff-render" ] || exit 64
    [ -f "$2/page-00000001.png" ] && [ -f "$3/page-00000001.png" ] || exit 64
    mkdir "$4"
    cp fixture-after.png "$4/page-00000001.png"
    echo 'differ: page-00000001.png: 1 pixels in 25 30 25 30'
    echo 'added: page-00000002.png'
    exit 1 ;;
esac
"#,
    )
    .unwrap();
    crate::platform::testkit::set_mode(&shem, 0o700);
    let result = compare(&shem, &cache, &before_pdf, &after_pdf).unwrap();
    assert_eq!(result.condition.shem_version.as_deref(), Some("stub-1"));
    assert_eq!(result.condition.page_box, Some("media"));
    assert_eq!(result.condition.dpi, Some(150));
    assert_eq!(result.condition.comparison_dpi, Some(150));
    assert_eq!(result.condition.color, Some("RGB"));
    assert_eq!(result.before_hash, Some(sha256::hex(b"BEFORE bytes")));
    assert_eq!(result.after_hash, Some(sha256::hex(b"AFTER bytes")));
    assert_eq!(result.pages[0].verdict, Verdict::Changed);
    assert_eq!(result.pages[0].region, Some([25, 30, 25, 30]));
    assert_eq!(result.pages[1].verdict, Verdict::Added);
    assert_eq!(fs::read(&before_pdf).unwrap(), b"BEFORE bytes");
    assert_eq!(fs::read(&after_pdf).unwrap(), b"AFTER bytes");
}

#[test]
fn adr0253_i2_shem_difference_without_a_readable_report_is_not_unchanged() {
    assert!(parse_diff(1, "").is_err());
    assert!(parse_diff(1, "page 1 differs").is_err());
    assert!(parse_diff(1, "differ: page-00000001.png: 1 pixels in nonsense").is_err());
    assert!(parse_diff(1, "added: page-00000001.png\nunknown output").is_err());
    assert!(parse_diff(0, "added: page-00000001.png").is_err());
    assert!(parse_diff(0, "").unwrap().is_empty());
    assert_eq!(
        parse_diff(1, "added: page-00000001.png").unwrap()[&1].0,
        Verdict::Added
    );
    assert_eq!(
        pdf_verdict(
            Rendered::Available,
            Rendered::Available,
            Some(Verdict::Changed),
            false
        ),
        Verdict::Uncompared
    );
    assert_eq!(
        pdf_verdict(Rendered::Available, Rendered::Available, None, false),
        Verdict::Unchanged
    );
}

#[test]
fn adr0253_a1_navigate_reads_images_through_the_existing_cache_grant() {
    use crate::guard::{Access, Reach};
    let temp = tempfile::tempdir().unwrap();
    let config = temp.path().join("config");
    let cache = temp.path().join("cache");
    let input = temp.path().join("outside.png");
    fs::create_dir(&config).unwrap();
    fs::create_dir(&cache).unwrap();
    let snapshot = tempfile::tempdir_in(&cache).unwrap();
    let image = snapshot.path().join("before.png");
    let bytes = png(3, 4);
    fs::write(&input, &bytes).unwrap();
    fs::write(&image, &bytes).unwrap();
    let reach = Reach::new(&serde_json::json!({}), &config, &cache, &[]);
    assert!(reach.check(&input, Access::Read).is_err());
    reach.check(&image, Access::Read).unwrap();
    assert_eq!(fs::read(&image).unwrap(), bytes);
}

// windows-pending: ADR 0336 relative refuses until its second stage
#[cfg(unix)]
#[test]
fn adr0261_i1_i2_legacy_report_preserves_missing_metadata_and_ambiguous_images() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("visual-diff");
    let snapshot = temp.path().join("snapshot");
    fs::create_dir_all(source.join("after/book")).unwrap();
    fs::create_dir_all(source.join("before/book")).unwrap();
    fs::create_dir_all(source.join("pages")).unwrap();
    fs::create_dir(&snapshot).unwrap();
    fs::write(
        source.join("summary.md"),
        concat!(
            "| book | page-0001 | `changed` | 前の画像なし | |\n",
            "| book | page-0002 | `changed` | 1 | 2 3 2 3 |\n",
        ),
    )
    .unwrap();
    let digest = "a".repeat(64);
    fs::write(
        source.join("pages/book.txt"),
        format!("{digest}  page-0001\n"),
    )
    .unwrap();
    for file in [
        "after/book/page-0001.png",
        "after/book/page-0002.png",
        "before/book/page-0002.png",
        "before/book/page-02.png",
    ] {
        fs::write(source.join(file), png(3, 4)).unwrap();
    }

    let result = import(&source, &snapshot).unwrap();
    let metadata = serde_json::to_value(&result).unwrap();
    assert!(metadata["beforeHash"].is_null());
    assert!(metadata["afterHash"].is_null());
    for entry in ["shemVersion", "pageBox", "dpi", "comparisonDpi", "color"] {
        assert!(
            metadata["condition"].get(entry).unwrap().is_null(),
            "{entry}"
        );
    }
    assert_eq!(result.pages[0].after_hash.as_deref(), Some(digest.as_str()));
    for page in result.pages {
        assert_eq!(page.ci_verdict, Some(Verdict::Changed));
        assert_eq!(page.verdict, Verdict::Uncompared);
        assert!(page.before.is_none());
    }
}

#[test]
fn adr0189_i1_the_comparison_outside_the_main_window_says_where_to_open_it() {
    assert_eq!(
        main_only(),
        "見た目の回帰は、メインのウィンドウでだけ開けます。メインのウィンドウのコマンドパレットで、もう一度「見た目の回帰」を選んでください"
    );
}
