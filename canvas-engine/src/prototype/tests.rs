// The invariants of the prototype engine (docs/adr/0194-evaluate-a-rust-wasm-editor-engine.md).

use std::collections::HashMap;

use super::{Engine, Highlighter, Language, Metrics, Viewport};

fn metrics() -> Metrics {
    let advances: HashMap<char, f64> = (' '..='~').map(|c| (c, 8.0)).collect();
    Metrics {
        advances,
        default_advance: 16.0,
        line_pitch: 28.0,
    }
}

fn viewport() -> Viewport {
    Viewport {
        block: 600.0,
        inline: 400.0,
    }
}

const PROSE: &str = "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。";

/// Japanese prose of `chars` characters, in paragraphs of different lengths.
fn prose(chars: usize) -> String {
    let source: Vec<char> = PROSE.chars().collect();
    let mut text = String::with_capacity(chars * 3);
    let (mut count, mut paragraph, mut seed) = (0, 0, 7usize);
    while count < chars {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345) % 2_147_483_648;
        let length = 20 + seed % 400;
        for _ in 0..length.min(chars - count) {
            text.push(source[count % source.len()]);
            count += 1;
        }
        if count < chars {
            text.push('\n');
            count += 1;
        }
        paragraph += 1;
    }
    let _ = paragraph;
    text
}

fn open(text: &str) -> Engine {
    Engine::open(text, Language::Markdown, metrics(), viewport())
}

fn in_render_range(engine: &Engine, line: usize) -> bool {
    let (low, high) = engine.render_range();
    let start = engine.line_start(line);
    start < high && start + engine.line_size(line) > low
}

#[test]
fn adr0194_i1_one_character_text_draws_one_line() {
    let mut engine = open("あ");
    let frame = engine.frame();
    assert_eq!(frame.lines.len(), 1);
    assert_eq!(frame.lines[0].index, 0);
    assert_eq!(frame.lines[0].rows.len(), 1);
}

#[test]
fn adr0194_i1_million_characters_draws_only_the_first_screens() {
    let text = prose(1_000_000);
    assert_eq!(text.chars().count(), 1_000_000);
    let mut engine = open(&text);
    let frame = engine.frame();
    assert!(!frame.lines.is_empty());
    assert!(
        frame
            .lines
            .iter()
            .all(|line| in_render_range(&engine, line.index))
    );
    let drawn: f64 = frame.lines.iter().map(|line| line.size).sum();
    assert!(drawn <= 3.0 * viewport().block + 2.0 * engine.line_size(frame.last));
    assert!(frame.last < engine.line_count() / 10);
}

#[test]
fn adr0194_i1_scrolled_frames_draw_inside_the_render_range() {
    let text = prose(1_000_000);
    let mut engine = open(&text);
    engine.frame();
    for step in 1..40 {
        let to = engine.total() * step as f64 / 40.0;
        engine.user_scroll(to);
        let frame = engine.frame();
        assert!(
            frame
                .lines
                .iter()
                .all(|line| in_render_range(&engine, line.index))
        );
    }
}

#[test]
fn adr0194_i2_i3_replacing_above_with_unmeasured_lines_between_keeps_everything() {
    let text = prose(1_000_000);
    let mut engine = open(&text);
    engine.frame();
    engine.user_scroll(engine.total() / 2.0);
    engine.frame();
    let (total, scroll) = (engine.total(), engine.scroll());
    let anchor = engine.line_at(scroll);
    let anchor_screen = engine.line_start(anchor) - scroll;
    let above = anchor - 50;
    assert!(!engine.is_measured(above) && !engine.is_measured(above + 1));
    let estimate = engine.line_size(above);
    engine.replace_estimate(above, 28.0);
    assert!(engine.line_size(above) < estimate);
    assert_eq!(engine.total(), total);
    assert_eq!(engine.scroll(), scroll);
    assert_eq!(engine.line_start(anchor) - engine.scroll(), anchor_screen);
}

#[test]
fn adr0194_i2_i3_replacing_above_without_unmeasured_lines_between_waits_for_the_next_scroll() {
    let text = prose(1_000_000);
    let mut engine = open(&text);
    engine.frame();
    // a scroll that has not been drawn yet: the lines around it are unmeasured
    engine.user_scroll(engine.total() / 2.0);
    let (total, scroll) = (engine.total(), engine.scroll());
    let anchor = engine.line_at(scroll);
    let anchor_screen = engine.line_start(anchor) - scroll;
    let above = anchor - 1;
    let estimate = engine.line_size(above);
    engine.replace_estimate(above, 28.0);
    assert_eq!(engine.line_size(above), estimate, "the replacement waits");
    assert_eq!(engine.total(), total);
    assert_eq!(engine.scroll(), scroll);
    assert_eq!(engine.line_start(anchor) - engine.scroll(), anchor_screen);
    // the next scroll applies it, and the first visible line moves by the scroll only
    engine.user_scroll(scroll + 10.0);
    assert_eq!(engine.line_size(above), 28.0);
    assert_eq!(engine.total(), total);
    assert_eq!(
        engine.line_start(anchor) - engine.scroll(),
        anchor_screen - 10.0
    );
}

#[test]
fn adr0194_i2_frames_without_scrolling_keep_the_total_and_the_scroll() {
    let text = prose(1_000_000);
    let mut engine = open(&text);
    let total = engine.total();
    engine.frame();
    assert_eq!(engine.total(), total);
    assert_eq!(engine.scroll(), 0.0);
    engine.user_scroll(total / 3.0);
    let (total, scroll) = (engine.total(), engine.scroll());
    for _ in 0..5 {
        engine.frame();
        assert_eq!(engine.total(), total);
        assert_eq!(engine.scroll(), scroll);
    }
}

#[test]
fn adr0194_i2_scrolling_to_the_end_fits_the_total_and_puts_the_end_at_the_bottom() {
    let text = prose(1_000_000);
    let mut engine = open(&text);
    engine.frame();
    engine.user_scroll(engine.total());
    engine.frame();
    let last = engine.line_count() - 1;
    let end = engine.line_start(last) + engine.line_size(last);
    assert_eq!(engine.total(), end);
    assert_eq!(engine.scroll() + viewport().block, end);
    assert!(engine.is_measured(last));
}

#[test]
fn adr0194_i3_scrolling_through_a_million_characters_keeps_the_first_visible_line() {
    let text = prose(1_000_000);
    let mut engine = open(&text);
    engine.frame();
    let mut steps = 0;
    while engine.scroll() + viewport().block < engine.total() && steps < 100_000 {
        let to = engine.scroll() + 450.0;
        engine.user_scroll(to);
        let (total, scroll) = (engine.total(), engine.scroll());
        let anchor = engine.line_at(scroll);
        let before = engine.line_start(anchor) - scroll;
        let frame = engine.frame();
        let end_in_range = frame.last == engine.line_count() - 1;
        if !end_in_range {
            assert_eq!(engine.total(), total);
            assert_eq!(engine.scroll(), scroll);
        }
        assert_eq!(engine.line_start(anchor) - engine.scroll(), before);
        steps += 1;
    }
    assert!(engine.scroll() + viewport().block >= engine.total());
}

fn highlight_equal(engine: &Engine, language: Language) {
    let fresh = Highlighter::full(language, engine.lines());
    assert_eq!(engine.highlighter().spans_all(), fresh.spans_all());
    assert_eq!(engine.highlighter().states(), fresh.states());
}

const MARKDOWN: &str = "# 見出し\n\n本文の**強い**ところと*斜め*と`code`。\n\n```rust\nfn main() {}\n\n```\n\n- 一つめ\n- [リンク](https://example.com)\n> 引用\n";

const GOLEM: &str = "# 見出し\n\n@label intro\n本文の[ruby 漢字: かんじ]と%%注釈\nの続き%%と\\[。\n\n```gm\n[ruby 字: じ]\n```\n- 一つめ ##12##\n= 項目\n| a | b |\n";

#[test]
fn adr0194_i4_typing_inside_a_block_matches_a_full_parse() {
    for (language, source) in [(Language::Markdown, MARKDOWN), (Language::Golem, GOLEM)] {
        let length = source.chars().count();
        for at in 0..=length {
            let mut engine = Engine::open(source, language, metrics(), viewport());
            engine.replace(at, at, "字");
            highlight_equal(&engine, language);
        }
    }
}

#[test]
fn adr0194_i4_a_newline_that_splits_a_block_matches_a_full_parse() {
    for (language, source) in [(Language::Markdown, MARKDOWN), (Language::Golem, GOLEM)] {
        let length = source.chars().count();
        for at in 0..=length {
            for inserted in ["\n", "\n\n", "```\n", "%%"] {
                let mut engine = Engine::open(source, language, metrics(), viewport());
                engine.replace(at, at, inserted);
                highlight_equal(&engine, language);
            }
        }
    }
}

#[test]
fn adr0194_i4_random_edits_match_a_full_parse() {
    let pieces = [
        "a", "\n", "`", "```", "*", "**", "[", "]", "%%", "#", " ", "字", "@x ", "- ", "\\",
    ];
    for (language, source) in [(Language::Markdown, MARKDOWN), (Language::Golem, GOLEM)] {
        let mut engine = Engine::open(source, language, metrics(), viewport());
        let mut seed = 11usize;
        for _ in 0..400 {
            seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345) % 2_147_483_648;
            let length = engine.char_count();
            let from = seed % (length + 1);
            let to = (from + (seed / 7) % 3).min(length);
            let piece = pieces[(seed / 13) % pieces.len()];
            engine.replace(from, to, piece);
            highlight_equal(&engine, language);
        }
    }
}

#[test]
fn adr0194_i4_highlight_classes_follow_highlights_scm() {
    let engine = Engine::open(GOLEM, Language::Golem, metrics(), viewport());
    let classes: Vec<&str> = engine
        .highlighter()
        .spans_all()
        .iter()
        .flatten()
        .map(|span| span.class)
        .collect();
    for class in [
        "keyword",
        "module",
        "attribute",
        "function",
        "comment",
        "string.escape",
        "number",
        "operator",
        "type",
    ] {
        assert!(classes.contains(&class), "{class} in {classes:?}");
    }
    let engine = Engine::open(MARKDOWN, Language::Markdown, metrics(), viewport());
    let classes: Vec<&str> = engine
        .highlighter()
        .spans_all()
        .iter()
        .flatten()
        .map(|span| span.class)
        .collect();
    for class in [
        "markup.heading",
        "markup.strong",
        "markup.italic",
        "markup.raw",
        "markup.raw.block",
        "markup.list",
        "markup.link.url",
    ] {
        assert!(classes.contains(&class), "{class} in {classes:?}");
    }
}

// ADR 0194
#[test]
fn editing_keeps_the_caret_row_on_the_same_screen_position() {
    let text = prose(1_000_000);
    let mut engine = open(&text);
    engine.frame();
    engine.user_scroll(engine.total() / 2.0);
    engine.frame();
    let at = engine.hit(engine.scroll() + 200.0, 100.0);
    engine.select(at, at);
    let before = engine.caret().block - engine.scroll();
    for _ in 0..60 {
        engine.insert("字");
        engine.frame();
        assert_eq!(engine.caret().block - engine.scroll(), before);
    }
    engine.insert("\n");
    assert_eq!(engine.caret().block - engine.scroll(), before);
}
