//! 「既定の PDF アプリで開く」 for a PDF of the tree that shem cannot draw (docs/adr/0129).
//! The error texts say what to do next (docs/adr/0189).

use crate::messages::{internal, with_cause};
use std::path::Path;
use std::process::Command;

/// Refuses a path that is not an absolute path of a PDF file, before `open` runs.
pub fn check(path: &Path) -> Result<(), String> {
    if !path.is_absolute() {
        Err(internal(&format!(
            "絶対パスでない PDF を開こうとしました：{}",
            path.display()
        )))
    } else if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
    {
        Err(internal(&format!(
            "拡張子が pdf でないファイルを PDF として開こうとしました：{}",
            path.display()
        )))
    } else if !path.is_file() {
        Err(format!(
            "{} が無いか通常のファイルでないため、既定の PDF アプリで開けません。ファイルツリーで PDF を選びなおしてから、もう一度「既定の PDF アプリで開く」を押してください",
            path.display()
        ))
    } else {
        Ok(())
    }
}

/// The text of a PDF that `/usr/bin/open` refused, with what it printed after it.
pub fn refused(path: &Path, output: &str) -> String {
    with_cause(
        &format!(
            "既定の PDF アプリで {} を開けませんでした。Finder でこの PDF を開けるかを確かめてください",
            path.display()
        ),
        output,
    )
}

/// Opens the PDF in the app macOS chooses for it.
pub fn open(path: &Path) -> Result<(), String> {
    check(path)?;
    let output = Command::new("/usr/bin/open")
        .arg(path)
        .output()
        .map_err(|e| {
            with_cause(
                "PDF を開く /usr/bin/open を起動できませんでした。もう一度「既定の PDF アプリで開く」を押してください",
                e,
            )
        })?;
    if output.status.success() {
        Ok(())
    } else {
        Err(refused(path, &String::from_utf8_lossy(&output.stderr)))
    }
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
                "{} が無いか通常のファイルでないため、既定の PDF アプリで開けません。ファイルツリーで PDF を選びなおしてから、もう一度「既定の PDF アプリで開く」を押してください",
                path.display()
            )
        );
        std::fs::write(&path, b"%PDF-1.7").unwrap();
        assert!(check(&path).is_ok());
    }

    #[test]
    fn adr0189_i1_i2_a_refused_open_puts_what_open_printed_after_it() {
        assert_eq!(
            refused(Path::new("/book/a.pdf"), "LSOpenURLsWithRole() failed\n"),
            "既定の PDF アプリで /book/a.pdf を開けませんでした。Finder でこの PDF を開けるかを確かめてください（LSOpenURLsWithRole() failed）"
        );
    }
}
