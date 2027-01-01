//! 「既定の PDF アプリで開く」 for a PDF of the tree that shem cannot draw (docs/adr/0129).
//! The error texts say what to do next (docs/adr/0189).

use crate::messages::{internal, with_cause};
use crate::platform::{self, NotOpened};
use std::ffi::OsStr;
use std::path::Path;

/// Refuses a path that is not an absolute path of a PDF file, before the system is asked to open it.
pub fn check(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        Err(internal(&format!(
            "error[A11002]: 絶対パスでない PDF を開こうとしました：{}",
            path.display()
        )))
    } else if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        Err(internal(&format!(
            "error[A11003]: 拡張子が pdf でないファイルを PDF として開こうとしました：{}",
            path.display()
        )))
    } else if !path.is_file() {
        Err(format!(
            "error[A11001]: {} が無いか通常のファイルでないため、既定の PDF アプリで開けません。ファイルツリーで PDF を選びなおしてから、もう一度「既定の PDF アプリで開く」を押してください",
            path.display()
        ))
    } else {
        Ok(())
    }
}

/// The text of a PDF that the system refused to open, with its reason after it.
pub fn refused(path: &Path, output: &str) -> String {
    with_cause(
        &format!(
            "error[A11004]: 既定の PDF アプリで {} を開けませんでした。Finder でこの PDF を開けるかを確かめてください",
            path.display()
        ),
        output,
    )
}

/// Opens the PDF in the app the system chooses for it (docs/adr/0341).
pub fn open(path: &Path) -> Result<(), String> {
    open_with(path, platform::open_item)
}

fn open_with(
    path: &Path,
    open: impl FnOnce(&OsStr) -> Result<(), NotOpened>,
) -> Result<(), String> {
    check(path)?;
    open(path.as_os_str()).map_err(|e| match e {
        NotOpened::NotStarted(e) => with_cause(
            "error[A11005]: PDF を開く /usr/bin/open を起動できませんでした。もう一度「既定の PDF アプリで開く」を押してください",
            e,
        ),
        NotOpened::Refused(reason) => refused(path, &reason),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messages::INTERNAL_REPORT;

    #[test]
    fn adr0189_i3_a_relative_or_other_path_carries_the_url_to_report() {
        for path in ["book.pdf", "/book/a.txt"] {
            let error = check(Path::new(path)).unwrap_err();
            assert!(error.contains(INTERNAL_REPORT), "{error}");
        }
    }

    #[test]
    fn adr0189_i1_a_missing_pdf_says_to_choose_it_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("gone.pdf");
        assert_eq!(
            check(&path).unwrap_err(),
            format!(
                "error[A11001]: {} が無いか通常のファイルでないため、既定の PDF アプリで開けません。ファイルツリーで PDF を選びなおしてから、もう一度「既定の PDF アプリで開く」を押してください",
                path.display()
            )
        );
        std::fs::write(&path, b"%PDF-1.7").unwrap();
        assert!(check(&path).is_ok());
    }

    #[test]
    fn adr0341_i2_only_a_regular_pdf_file_is_opened() {
        let dir = tempfile::tempdir().unwrap();
        let named = |name: &str| dir.path().join(name);
        std::fs::write(named("a.pdf.exe"), b"MZ").unwrap();
        std::fs::create_dir(named("a.pdf")).unwrap();
        for name in ["a.pdf.exe", "a.pdf", "gone.pdf"] {
            let result = open_with(&named(name), |file| panic!("opened {file:?}"));
            assert!(result.is_err(), "{name}");
        }
        let pdf = named("b.PDF");
        std::fs::write(&pdf, b"%PDF-1.7").unwrap();
        let result = open_with(&pdf, |file| {
            assert_eq!(file, pdf);
            Ok(())
        });
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn adr0341_i4_a_pdf_that_does_not_open_says_why() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("a.pdf");
        std::fs::write(&pdf, b"%PDF-1.7").unwrap();
        assert_eq!(
            open_with(&pdf, |_| Err(NotOpened::Refused("no app".into()))),
            Err(refused(&pdf, "no app"))
        );
        let error = open_with(&pdf, |_| {
            Err(NotOpened::NotStarted(std::io::Error::other("no open")))
        })
        .unwrap_err();
        assert!(
            error.contains("/usr/bin/open") && error.ends_with("（no open）"),
            "{error}"
        );
    }

    #[test]
    fn adr0189_i1_i2_a_refused_open_puts_what_open_printed_after_it() {
        assert_eq!(
            refused(Path::new("/book/a.pdf"), "LSOpenURLsWithRole() failed\n"),
            "error[A11004]: 既定の PDF アプリで /book/a.pdf を開けませんでした。Finder でこの PDF を開けるかを確かめてください（LSOpenURLsWithRole() failed）"
        );
    }
}
