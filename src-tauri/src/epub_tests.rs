use super::{load, Action, Readers};
use crate::platform::testkit;
use std::{fs, io::Write, path::Path};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

fn chapter(body: &str) -> String {
    format!(
        "<html xmlns='http://www.w3.org/1999/xhtml'><head><title>章</title></head><body>{body}</body></html>"
    )
}

fn write_epub(path: &Path) {
    let mut zip = ZipWriter::new(fs::File::create(path).unwrap());
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let main = chapter(
        "<p id='main'>本文<a href='note.xhtml#note'>注</a><img alt='外の図' src='https://example.invalid/image.png'/></p>",
    );
    let note = chapter("<p id='note'>注<a href='main.xhtml#main'>本文</a></p>");
    for (name, data) in [
        ("mimetype", "application/epub+zip"),
        ("META-INF/container.xml", "<container xmlns='urn:oasis:names:tc:opendocument:xmlns:container' version='1.0'><rootfiles><rootfile full-path='book.opf' media-type='application/oebps-package+xml'/></rootfiles></container>"),
        ("book.opf", "<package xmlns='http://www.idpf.org/2007/opf' version='3.0' unique-identifier='uid'><metadata xmlns:dc='http://purl.org/dc/elements/1.1/'><dc:identifier id='uid'>urn:aleph:epub-test</dc:identifier><dc:title>検査</dc:title><dc:language>ja</dc:language><meta property='dcterms:modified'>2026-12-13T00:00:00Z</meta></metadata><manifest><item id='nav' properties='nav' href='nav.xhtml' media-type='application/xhtml+xml'/><item id='main' href='main.xhtml' media-type='application/xhtml+xml'/><item id='note' href='note.xhtml' media-type='application/xhtml+xml'/></manifest><spine><itemref idref='main'/><itemref idref='note'/></spine></package>"),
        ("nav.xhtml", "<html xmlns='http://www.w3.org/1999/xhtml' xmlns:epub='http://www.idpf.org/2007/ops'><head><title>目次</title></head><body><nav epub:type='toc'><ol><li><a href='main.xhtml#main'>本文</a><ol><li><a href='note.xhtml#note'>注</a></li></ol></li></ol></nav></body></html>"),
        ("main.xhtml", &main),
        ("note.xhtml", &note),
    ] {
        zip.start_file(name, options).unwrap();
        zip.write_all(data.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
}

#[test]
fn adr0249_i1_read_keeps_the_file_unchanged_and_follows_nested_contents() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("book.epub");
    write_epub(&path);
    let bytes = fs::read(&path).unwrap();

    let readers = Readers::default();
    let first = readers
        .open("main", load(&path, |_| Ok(())).unwrap())
        .unwrap();
    let index = first.contents[0].children[0].index.unwrap();
    assert_eq!(first.chapter_index, 0);
    let note = readers
        .update("main", &first.session, Action::Contents { index })
        .unwrap();
    assert_eq!(note.chapter_index, 1);
    assert_eq!(note.element_id.as_deref(), Some("note"));
    let main = readers
        .update(
            "main",
            &first.session,
            Action::Follow {
                href: "main.xhtml#main".into(),
            },
        )
        .unwrap();
    assert_eq!(main.chapter_index, 0);
    let back = readers
        .update("main", &first.session, Action::Back)
        .unwrap();
    assert_eq!(back.chapter_index, 1);
    assert_eq!(first.sha256, back.sha256);
    assert_eq!(bytes, fs::read(path).unwrap());
}

#[test]
fn adr0249_i2_local_rejects_external_references_and_other_windows() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("book.epub");
    write_epub(&path);

    let readers = Readers::default();
    let first = readers
        .open("main", load(&path, |_| Ok(())).unwrap())
        .unwrap();
    assert!(first.chapter_html.contains("外の図"));
    assert!(!first.chapter_html.contains("example.invalid"));
    for href in [
        "https://example.invalid/",
        "/private/secret",
        "../secret.xhtml",
    ] {
        assert!(readers
            .update("main", &first.session, Action::Follow { href: href.into() })
            .is_err());
    }
    assert!(readers
        .update("tab-other", &first.session, Action::Back)
        .is_err());
    assert!(readers.close("tab-other", &first.session).is_err());
    readers.close_window("main");
    assert!(readers
        .update("main", &first.session, Action::Back)
        .is_err());
}

#[test]
fn adr0249_i2_local_authorizes_the_resolved_file() {
    let dir = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let target = outside.path().join("private.epub");
    write_epub(&target);
    let link = dir.path().join("link.epub");
    testkit::symlink(&target, &link);
    let allowed = dir.path().canonicalize().unwrap();
    let result = load(&link.canonicalize().unwrap(), |path| {
        if path.starts_with(&allowed) {
            Ok(())
        } else {
            Err("outside".into())
        }
    });
    assert!(matches!(result, Err(error) if error == "outside"));
    let result = load(&link, |path| {
        if path == link {
            Ok(())
        } else {
            Err("outside".into())
        }
    });
    assert!(matches!(result, Err(error) if error == "outside"));
}

#[test]
fn adr0189_i1_i2_an_unreadable_epub_says_what_to_do_and_puts_the_os_text_after_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("missing.epub");
    let error = load(&path, |_| Ok(())).err().unwrap();
    let head = format!(
        "error[A11010]: {} を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、ファイルツリーでもう一度開いてください（",
        path.display()
    );
    assert!(error.starts_with(&head) && error.ends_with('）'), "{error}");
}

#[test]
fn adr0189_i1_i2_a_broken_epub_says_to_make_it_again_and_puts_megillahs_text_after_it() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("broken.epub");
    fs::write(&path, b"not a zip").unwrap();
    let error = load(&path, |_| Ok(())).err().unwrap();
    let head = format!(
        "error[A11013]: {} を EPUB として読めませんでした。EPUB の形が壊れていないかを確かめ、作りなおしてから、もう一度開いてください（",
        path.display()
    );
    assert!(error.starts_with(&head) && error.ends_with('）'), "{error}");
}

#[test]
fn adr0189_i3_an_epub_without_its_extension_carries_the_url_to_report() {
    let error = load(Path::new("/book/a.zip"), |_| Ok(())).err().unwrap();
    assert!(error.contains(crate::messages::INTERNAL_REPORT), "{error}");
}

#[test]
fn adr0189_i1_a_closed_tab_says_to_open_the_epub_again() {
    let error = Readers::default()
        .update("main", "1", Action::Back)
        .err()
        .unwrap();
    assert_eq!(
        error,
        "error[A11020]: この EPUB のタブは閉じています。ファイルツリーで EPUB をもう一度開いてください"
    );
}

#[test]
fn adr0189_i3_a_wrong_direction_or_window_carries_the_url_to_report() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("book.epub");
    write_epub(&path);
    let readers = Readers::default();
    let first = readers
        .open("main", load(&path, |_| Ok(())).unwrap())
        .unwrap();
    let error = readers
        .update("main", &first.session, Action::Step { direction: 2 })
        .err()
        .unwrap();
    assert!(error.contains(crate::messages::INTERNAL_REPORT), "{error}");
    assert!(super::check_window("main").is_ok());
    let error = super::check_window("sheet-1").unwrap_err();
    assert!(error.contains(crate::messages::INTERNAL_REPORT), "{error}");
}

#[test]
fn adr0263_a2_corpus_uses_the_shared_reader_for_contents_order_and_notes() {
    #[derive(serde::Deserialize)]
    struct ExpectedItem {
        chapter: String,
        anchor: String,
        expected: String,
    }
    #[derive(serde::Deserialize)]
    struct ExpectedToc {
        label: String,
        chapter: String,
        anchor: String,
    }
    #[derive(serde::Deserialize)]
    struct ExpectedNote {
        chapter: String,
        anchor: String,
        target_chapter: String,
        target_anchor: String,
        expected: String,
    }
    #[derive(serde::Deserialize)]
    struct ExpectedBook {
        id: String,
        path: String,
        sha256: String,
        items: Vec<ExpectedItem>,
        toc: Vec<ExpectedToc>,
        note: ExpectedNote,
    }
    #[derive(serde::Deserialize)]
    struct Manifest {
        schema_version: u8,
        books: Vec<ExpectedBook>,
    }

    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/adr0263");
    let manifest: Manifest =
        serde_json::from_slice(&fs::read(directory.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest.schema_version, 1);
    assert_eq!(manifest.books.len(), 4);
    for expected in manifest.books {
        let path = directory.join(&expected.path);
        assert_eq!(path.extension().unwrap(), "epub", "{}", expected.id);
        let book = load(&path, |_| Ok(())).unwrap();
        for (index, toc) in expected.toc.iter().enumerate() {
            assert_eq!(
                book.chapter_path(index),
                Some(toc.chapter.as_str()),
                "{}",
                expected.id
            );
        }
        let readers = Readers::default();
        let first = readers.open("main", book).unwrap();
        assert_eq!(first.sha256, expected.sha256, "{}", expected.id);
        assert_eq!(first.chapter_count, 2, "{}", expected.id);
        assert_eq!(first.chapter_index, 0, "{}", expected.id);
        assert_eq!(first.contents.len(), expected.toc.len(), "{}", expected.id);

        for (index, toc) in expected.toc.iter().enumerate() {
            assert_eq!(first.contents[index].label, toc.label, "{}", expected.id);
            let target = first.contents[index].index.unwrap();
            let view = readers
                .update("main", &first.session, Action::Contents { index: target })
                .unwrap();
            assert_eq!(view.chapter_index, index, "{}", expected.id);
            assert_eq!(
                view.element_id.as_deref(),
                Some(toc.anchor.as_str()),
                "{}",
                expected.id
            );
            assert!(
                view.chapter_html.contains(&toc.label),
                "{}: {}",
                expected.id,
                toc.chapter
            );
        }

        let start = readers
            .update("main", &first.session, Action::Step { direction: -1 })
            .unwrap();
        assert_eq!(start.chapter_index, 0, "{}", expected.id);
        let next = readers
            .update("main", &first.session, Action::Step { direction: 1 })
            .unwrap();
        assert_eq!(next.chapter_index, 1, "{}", expected.id);

        for item in &expected.items {
            let chapter_index = expected
                .toc
                .iter()
                .position(|entry| entry.chapter == item.chapter)
                .unwrap();
            let view = readers
                .update(
                    "main",
                    &first.session,
                    Action::Follow {
                        href: format!("{}#{}", item.chapter, item.anchor),
                    },
                )
                .unwrap();
            assert_eq!(view.chapter_index, chapter_index, "{}", expected.id);
            assert_eq!(
                view.element_id.as_deref(),
                Some(item.anchor.as_str()),
                "{}",
                expected.id
            );
            assert!(
                view.chapter_html.contains(&item.expected),
                "{}: {}#{}",
                expected.id,
                item.chapter,
                item.anchor
            );
        }

        let source = readers
            .update(
                "main",
                &first.session,
                Action::Follow {
                    href: format!("{}#{}", expected.note.chapter, expected.note.anchor),
                },
            )
            .unwrap();
        assert_eq!(source.chapter_index, 0, "{}", expected.id);
        assert!(
            source.chapter_html.contains(&format!(
                "{}#{}",
                expected.note.target_chapter, expected.note.target_anchor
            )),
            "{}",
            expected.id
        );
        let target = readers
            .update(
                "main",
                &first.session,
                Action::Follow {
                    href: format!(
                        "{}#{}",
                        expected.note.target_chapter, expected.note.target_anchor
                    ),
                },
            )
            .unwrap();
        assert_eq!(target.chapter_index, 1, "{}", expected.id);
        assert_eq!(
            target.element_id.as_deref(),
            Some(expected.note.target_anchor.as_str()),
            "{}",
            expected.id
        );
        assert!(
            target.chapter_html.contains(&expected.note.expected),
            "{}",
            expected.id
        );
    }
}
