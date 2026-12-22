use super::{load, Action, Readers};
#[cfg(unix)]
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

// windows-pending: ADR 0336 links in tests wait for the second stage
#[cfg(unix)]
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
        "{} を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、ファイルツリーでもう一度開いてください（",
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
        "{} を EPUB として読めませんでした。EPUB の形が壊れていないかを確かめ、作りなおしてから、もう一度開いてください（",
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
        "この EPUB のタブは閉じています。ファイルツリーで EPUB をもう一度開いてください"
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
