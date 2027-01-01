//! Examine font bundles before handing their files to ktav (ADR 0168).

use crate::{messages, platform};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};

type Result<T> = std::result::Result<T, String>;
// Adobe's Source Serif 4.005R Desktop ZIP has 152 entries, 17,634,695 ZIP bytes,
// and 34,322,743 declared uncompressed bytes.
const MAX_ARCHIVE_ENTRIES: usize = 2048;
const MAX_BYTES: u64 = 512 * 1024 * 1024;

/// A file to import that could not be read: Aleph's text, then the OS's (docs/adr/0189).
fn unreadable(cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A09079]: ファイルを読めませんでした。ファイルがあり、読む権限があるかを確かめてから、もう一度取り込んでください",
        cause,
    )
}

/// A ZIP the reader cannot follow.
fn broken_zip(cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A09080]: ZIP が壊れているため、取り込めません。ZIP を作りなおすか、ダウンロードしなおしてから取り込んでください",
        cause,
    )
}

/// A file that could not be staged in a temporary folder.
fn unstaged(cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        "error[A09083]: フォントを一時フォルダに書き出せませんでした。ディスクの空き容量を確かめてから、もう一度取り込んでください",
        cause,
    )
}

fn not_a_font() -> String {
    "error[A09084]: フォントファイルか ZIP ではないため、取り込めません。拡張子が ttf、otf、ttc、otc、zip の通常のファイルを選んでください".into()
}

#[derive(Default, Serialize)]
pub(crate) struct Report {
    pub(crate) imported: usize,
    pub(crate) errors: Vec<String>,
}

impl Report {
    pub(crate) fn reject(&mut self, path: &Path, error: impl std::fmt::Display) {
        self.errors.push(format!("{}：{error}", display_name(path)));
    }
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned()
}

fn has_extension(path: &Path, extensions: &[&str]) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extensions
                .iter()
                .any(|known| extension.eq_ignore_ascii_case(known))
        })
}

fn is_font(path: &Path) -> bool {
    has_extension(path, &["ttf", "otf", "ttc", "otc"])
}

fn is_zip(path: &Path) -> bool {
    has_extension(path, &["zip"])
}

pub(crate) fn authorize(path: &Path, approved: &[PathBuf]) -> Result<PathBuf> {
    if !approved.iter().any(|approved| approved == path) {
        return Err(
            "error[A09085]: ドロップするか「フォントや ZIP を選ぶ…」で選んだファイルではないため、取り込めません。ファイルをもう一度ドロップしてください".into(),
        );
    }
    if !path.is_absolute()
        || !(is_font(path) || is_zip(path))
        || !fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_file())
    {
        return Err(not_a_font());
    }
    path.canonicalize().map_err(unreadable)
}

fn open_input(path: &Path) -> Result<File> {
    let file = platform::open_nofollow(path).map_err(unreadable)?;
    if !file.metadata().map_err(unreadable)?.is_file() {
        return Err(not_a_font());
    }
    Ok(file)
}

enum Document {
    License,
    Notice,
}

fn document_kind(path: &Path) -> Option<Document> {
    if path.extension().is_some() && !has_extension(path, &["txt", "md", "markdown"]) {
        return None;
    }
    let stem = path.file_stem()?.to_str()?.to_ascii_lowercase();
    let name = stem.split(['-', '_', '.', ' ']).next()?;
    match name {
        "ofl" | "license" | "licence" | "copying" => Some(Document::License),
        "notice" | "copyright" => Some(Document::Notice),
        _ => None,
    }
}

#[derive(Default)]
struct Documents {
    licenses: Vec<PathBuf>,
    notices: Vec<PathBuf>,
}

struct Font {
    path: PathBuf,
    parent: PathBuf,
}

struct Prepared {
    _directory: tempfile::TempDir,
    fonts: Vec<Font>,
    documents: HashMap<PathBuf, Documents>,
}

fn invalid_entry_name() -> String {
    "error[A09086]: ZIP の中に使えない名前の項目があるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください".to_owned()
}

fn checked_entry_name(entry: &zip::read::ZipFileEntry<'_>) -> Result<PathBuf> {
    let name = entry.enclosed_name().ok_or_else(invalid_entry_name)?;
    if entry
        .name_raw()
        .iter()
        .any(|byte| matches!(*byte, b'\\' | b':' | 0))
        || entry
            .name_raw()
            .split(|byte| *byte == b'/')
            .any(|part| matches!(part, b"." | b".."))
        || !name
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
        || name.file_name().is_none()
    {
        return Err(invalid_entry_name());
    }
    let allowed_kind = if entry.is_dir() { 0o040000 } else { 0o100000 };
    if entry.unix_mode().is_some_and(|mode| {
        let kind = mode & 0o170000;
        kind != 0 && kind != allowed_kind
    }) {
        return Err("error[A09087]: ZIP の中に、通常のファイルでもフォルダでもない項目があるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください".to_owned());
    }
    Ok(name)
}

fn stage_entry(
    directory: &Path,
    index: usize,
    name: &Path,
    mut input: impl Read,
    remaining: u64,
) -> Result<(PathBuf, u64)> {
    let part = directory.join(index.to_string());
    fs::create_dir(&part).map_err(unstaged)?;
    let name = name
        .file_name()
        .ok_or_else(|| messages::internal("error[A09088]: 取り込むファイルの名前がありません"))?;
    let path = part.join(name);
    let mut output = File::create_new(&path).map_err(unstaged)?;
    let read = io::copy(&mut input.by_ref().take(remaining + 1), &mut output).map_err(unstaged)?;
    if read > remaining {
        return Err(
            "error[A09089]: 容量が上限の 512 MB を超えるため、取り込めません。512 MB 以下のフォントファイルか ZIP を選んでください".into(),
        );
    }
    Ok((path, read))
}

fn check_archive_entry_count(file: &mut File, size: u64, max_entries: usize) -> Result<()> {
    const FOOTER_SIZE: usize = 22;
    const ZIP64_LOCATOR_SIZE: usize = 20;
    const FOOTER_SIGNATURE: &[u8] = b"PK\x05\x06";
    const ZIP64_LOCATOR_SIGNATURE: &[u8] = b"PK\x06\x07";
    let tail_size = size.min((FOOTER_SIZE + u16::MAX as usize + ZIP64_LOCATOR_SIZE) as u64);
    file.seek(SeekFrom::Start(size - tail_size))
        .map_err(unreadable)?;
    let mut tail = vec![0; tail_size as usize];
    file.read_exact(&mut tail).map_err(unreadable)?;
    let Some(last_offset) = tail.len().checked_sub(FOOTER_SIZE) else {
        return Err(broken_zip(
            "error[A09081]: 中央ディレクトリの終端がありません",
        ));
    };

    // Match the ZIP reader's backward footer search, including signatures in comments.
    let search_start = last_offset.saturating_sub(u16::MAX as usize);
    let footer = (search_start..=last_offset)
        .rev()
        .find(|&offset| tail[offset..].starts_with(FOOTER_SIGNATURE))
        .ok_or_else(|| broken_zip("error[A09081]: 中央ディレクトリの終端がありません"))?;
    let field = |offset| u16::from_le_bytes([tail[footer + offset], tail[footer + offset + 1]]);
    if tail.len() != footer + FOOTER_SIZE + usize::from(field(20)) {
        return Err(broken_zip(
            "error[A09082]: 中央ディレクトリの終端の長さが合いません",
        ));
    }
    let entries_here = field(8);
    let entries_total = field(10);
    let has_zip64_locator = footer
        .checked_sub(ZIP64_LOCATOR_SIZE)
        .is_some_and(|offset| tail[offset..].starts_with(ZIP64_LOCATOR_SIGNATURE));
    if has_zip64_locator || entries_here == u16::MAX || entries_total == u16::MAX {
        return Err(
            "error[A09090]: ZIP64 の ZIP は取り込めません。ZIP を展開して、フォントファイルを取り込んでください"
                .to_owned(),
        );
    }
    if usize::from(entries_here.max(entries_total)) > max_entries {
        return Err(too_many_entries());
    }
    Ok(())
}

fn too_many_entries() -> String {
    "error[A09091]: ZIP の項目数が上限を超えるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください".to_owned()
}

fn too_large_zip() -> String {
    "error[A09092]: ZIP の容量が上限の 512 MB を超えるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください".to_owned()
}

fn unpack(path: &Path, max_entries: usize, max_bytes: u64) -> Result<Prepared> {
    let file = open_input(path)?;
    if file.metadata().map_err(unreadable)?.len() > MAX_BYTES {
        return Err(too_large_zip());
    }
    // The bounds check and ZIP reader must see the same bytes even if the source changes.
    let mut snapshot = tempfile::tempfile().map_err(unstaged)?;
    let size = io::copy(&mut file.take(MAX_BYTES + 1), &mut snapshot).map_err(unstaged)?;
    if size > MAX_BYTES {
        return Err(too_large_zip());
    }
    check_archive_entry_count(&mut snapshot, size, max_entries)?;
    let mut zip = zip::unstable::read::ZipIterable::try_new(snapshot, Default::default())
        .map_err(broken_zip)?
        .enforce_header_consistency(true);
    if zip.len() > max_entries {
        return Err(too_many_entries());
    }
    let entries = zip.files().map_err(broken_zip)?;

    let directory = tempfile::tempdir().map_err(unstaged)?;
    let mut names = HashSet::new();
    let mut declared_bytes = 0;
    let mut extracted_bytes = 0;
    let mut fonts = Vec::new();
    let mut documents = HashMap::<PathBuf, Documents>::new();
    let mut index = 0;
    while let Some(entry) = entries.next() {
        let entry = entry.map_err(broken_zip)?;
        if entry.encrypted() {
            return Err("error[A09093]: 暗号化された ZIP は取り込めません。ZIP を展開して、フォントファイルを取り込んでください".to_owned());
        }
        let name = checked_entry_name(&entry)?;
        if !names.insert(name.clone()) {
            return Err(format!(
                "error[A09094]: ZIP の中に同じ名前の項目 {} が二つ以上あるため、取り込めません。ZIP を展開して、フォントファイルを取り込んでください",
                name.display()
            ));
        }
        if entry.is_dir() {
            continue;
        }
        if is_zip(&name) {
            return Err(
                "error[A09095]: ZIP の中の ZIP は取り込めません。外の ZIP を展開して、中の ZIP を取り込んでください".into(),
            );
        }

        let declared = entry.size();
        if declared > max_bytes - declared_bytes {
            return Err("error[A09096]: ZIP を展開したときの容量が上限の 512 MB を超えるため、取り込めません。ZIP を展開して、要るフォントファイルだけを取り込んでください".to_owned());
        }
        declared_bytes += declared;
        // Finder adds AppleDouble metadata entries alongside the actual files.
        if name.starts_with("__MACOSX") || display_name(&name).starts_with("._") {
            continue;
        }
        let font = is_font(&name);
        let document_kind = document_kind(&name);
        if !font && document_kind.is_none() {
            continue;
        }

        let contents = entry
            .with_reader(entries.reader_mut(), zip::ZipReadOptions::new())
            .map_err(|error| format!("{}：{}", name.display(), broken_zip(error)))?;
        let (staged, read) = stage_entry(
            directory.path(),
            index,
            &name,
            contents,
            max_bytes - extracted_bytes,
        )
        .map_err(|error| format!("{}：{error}", name.display()))?;
        if read != declared {
            return Err(format!(
                "error[A09097]: ZIP の中の {} の大きさが、ZIP の記録と合いません。ZIP を作りなおすか、ダウンロードしなおしてから取り込んでください",
                name.display()
            ));
        }
        index += 1;
        extracted_bytes += read;
        let parent = name.parent().unwrap_or(Path::new("")).to_path_buf();
        match document_kind {
            Some(Document::License) => documents.entry(parent).or_default().licenses.push(staged),
            Some(Document::Notice) => documents.entry(parent).or_default().notices.push(staged),
            None => fonts.push(Font {
                path: staged,
                parent,
            }),
        }
    }
    if fonts.is_empty() {
        return Err(
            "error[A09098]: ZIP に取り込めるフォントがありません。拡張子が ttf、otf、ttc、otc のフォントファイルを含む ZIP を選んでください".into(),
        );
    }
    Ok(Prepared {
        _directory: directory,
        fonts,
        documents,
    })
}

pub(crate) fn run_batch(
    paths: impl IntoIterator<Item = PathBuf>,
    mut import: impl FnMut(&Path, &[PathBuf], &[PathBuf]) -> Result<()>,
) -> Report {
    let mut report = Report::default();
    for path in paths {
        if !is_zip(&path) {
            let result = (|| {
                let directory = tempfile::tempdir().map_err(unstaged)?;
                let source = open_input(&path)?;
                let (staged, _) = stage_entry(directory.path(), 0, &path, source, MAX_BYTES)?;
                import(&staged, &[], &[])
            })();
            match result {
                Ok(()) => report.imported += 1,
                Err(error) => report.reject(&path, error),
            }
            continue;
        }
        match unpack(&path, MAX_ARCHIVE_ENTRIES, MAX_BYTES) {
            Ok(prepared) => {
                for font in &prepared.fonts {
                    let (licenses, notices) = prepared
                        .documents
                        .get(&font.parent)
                        .map(|docs| (docs.licenses.as_slice(), docs.notices.as_slice()))
                        .unwrap_or_default();
                    match import(&font.path, licenses, notices) {
                        Ok(()) => report.imported += 1,
                        Err(error) => {
                            report.reject(&path, format!("{}：{error}", display_name(&font.path)))
                        }
                    }
                }
            }
            Err(error) => report.reject(&path, error),
        }
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::platform::testkit;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn fixture(entries: &[(&str, &[u8])]) -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("fonts.zip");
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        for (name, bytes) in entries {
            zip.start_file(
                *name,
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
            )
            .unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
        (tmp, path)
    }

    #[test]
    fn adr0168_i1_accepts_only_regular_authorized_fonts_and_zip() {
        let (tmp, zip) = fixture(&[]);
        let font = tmp.path().join("Example.OTC");
        fs::write(&font, b"font").unwrap();
        assert!(authorize(&zip, &[]).is_err());
        assert!(authorize(&zip, &[tmp.path().to_path_buf()]).is_err());
        assert_eq!(
            authorize(&zip, std::slice::from_ref(&zip)).unwrap(),
            zip.canonicalize().unwrap()
        );
        assert!(authorize(&font, std::slice::from_ref(&font)).is_ok());
    }

    #[test]
    fn adr0168_i1_refuses_a_link_to_a_font() {
        let tmp = tempfile::tempdir().unwrap();
        let font = tmp.path().join("Example.OTC");
        fs::write(&font, b"font").unwrap();
        let symlink = tmp.path().join("linked.otf");
        testkit::symlink(&font, &symlink);
        assert!(authorize(&symlink, std::slice::from_ref(&symlink)).is_err());
    }

    #[test]
    fn adr0168_i1_counts_entries_and_bytes_and_rejects_non_regular_names() {
        let (_tmp, valid) = fixture(&[("Font.ttf", b"1234"), ("readme.txt", b"56")]);
        assert!(unpack(&valid, 2, 6).is_ok());
        assert!(unpack(&valid, 1, 6).is_err());
        assert!(unpack(&valid, 2, 5).is_err());
        for name in [
            "../ignored.txt",
            "folder/../Font.ttf",
            "C:/Font.ttf",
            "inner.ZIP",
        ] {
            let (_tmp, invalid) = fixture(&[(name, b"abc")]);
            assert!(unpack(&invalid, 2, 8).is_err(), "{name}");
        }
    }

    #[test]
    fn adr0168_i1_rejects_oversized_central_directory_before_opening_archive() {
        let (_tmp, archive) = fixture(&[("Font.ttf", b"font")]);
        let mut bytes = fs::read(&archive).unwrap();
        let footer = bytes.len() - 22;
        let count = (MAX_ARCHIVE_ENTRIES as u16 + 1).to_le_bytes();
        bytes[footer + 8..footer + 10].copy_from_slice(&count);
        bytes[footer + 10..footer + 12].copy_from_slice(&count);
        fs::write(&archive, bytes).unwrap();
        assert!(matches!(
            unpack(&archive, MAX_ARCHIVE_ENTRIES, MAX_BYTES),
            Err(error) if error == too_many_entries()
        ));
    }

    #[test]
    fn adr0168_i1_rejects_zip64_locator_before_opening_archive() {
        let (_tmp, archive) = fixture(&[("Font.ttf", b"font")]);
        let mut bytes = fs::read(&archive).unwrap();
        let footer = bytes.split_off(bytes.len() - 22);
        let mut locator = [0; 20];
        locator[..4].copy_from_slice(b"PK\x06\x07");
        bytes.extend_from_slice(&locator);
        bytes.extend_from_slice(&footer);
        fs::write(&archive, bytes).unwrap();
        assert!(matches!(
            unpack(&archive, MAX_ARCHIVE_ENTRIES, MAX_BYTES),
            Err(error) if error == "error[A09090]: ZIP64 の ZIP は取り込めません。ZIP を展開して、フォントファイルを取り込んでください"
        ));
    }

    #[test]
    fn adr0168_i2_keeps_names_and_only_associates_documents_in_the_same_folder() {
        let (_tmp, archive) = fixture(&[
            ("one/Shared.ttf", b"one"),
            ("one/OFL.txt", b"license one"),
            ("one/NOTICE.txt", b"notice one"),
            ("two/Shared.ttf", b"two"),
            ("outer/OFL.txt", b"not for either"),
            ("__MACOSX/one/._Shared.ttf", b"Finder metadata"),
        ]);
        let prepared = unpack(&archive, 12, 1024).unwrap();
        let first = &prepared.fonts[0];
        let second = &prepared.fonts[1];
        assert_eq!(prepared.fonts.len(), 2);
        assert_ne!(first.path, second.path);
        assert_eq!(first.path.file_name(), second.path.file_name());
        assert_eq!(fs::read(&first.path).unwrap(), b"one");
        assert_eq!(fs::read(&second.path).unwrap(), b"two");
        let docs = &prepared.documents[&first.parent];
        assert_eq!(fs::read(&docs.licenses[0]).unwrap(), b"license one");
        assert_eq!(fs::read(&docs.notices[0]).unwrap(), b"notice one");
        assert!(!prepared.documents.contains_key(&second.parent));
    }

    #[test]
    fn adr0168_i3_reports_partial_success_across_inputs_and_fonts() {
        let (tmp, archive) = fixture(&[("OK.otf", b"good"), ("Failure.ttf", b"bad")]);
        let invalid = tmp.path().join("Broken.zip");
        let plain = tmp.path().join("Another.otc");
        fs::write(&invalid, b"not a zip").unwrap();
        fs::write(&plain, b"other").unwrap();
        let report = run_batch([archive, invalid, plain], |font, _, _| {
            if fs::read(font).unwrap() == b"bad" {
                return Err("cannot read font".to_owned());
            }
            Ok(())
        });
        assert_eq!(report.imported, 2);
        assert_eq!(report.errors.len(), 2);
        assert!(report.errors[0].contains("Failure.ttf"));
        assert!(report.errors[1].contains("Broken.zip"));
    }

    #[test]
    fn adr0189_i2_a_font_that_cannot_be_read_puts_the_os_text_after_alephs() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = tmp.path().join("Missing.otf");
        let report = run_batch([missing], |_, _, _| Ok(()));
        assert_eq!(report.imported, 0);
        let [error] = report.errors.as_slice() else {
            panic!("{:?}", report.errors);
        };
        assert!(
            error.starts_with("Missing.otf：error[A09079]: ファイルを読めませんでした。ファイルがあり、読む権限があるかを確かめてから、もう一度取り込んでください（"),
            "{error}"
        );
        assert!(error.ends_with('）'), "{error}");
    }

    #[test]
    fn adr0189_i1_a_zip_without_fonts_says_what_to_choose() {
        let (_tmp, archive) = fixture(&[("readme.txt", b"no fonts")]);
        let error = unpack(&archive, MAX_ARCHIVE_ENTRIES, MAX_BYTES)
            .err()
            .unwrap();
        assert!(
            error.starts_with("error[A09098]: ZIP に取り込めるフォントがありません。"),
            "{error}"
        );
    }
}
