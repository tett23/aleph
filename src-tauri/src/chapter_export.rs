//! 「選択した原稿を書き出す」 (docs/adr/0066). The error texts say what to do next (docs/adr/0189).

use crate::messages::{internal, with_cause};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub struct Part {
    pub path: PathBuf,
    pub live: Option<String>,
}

/// Refuses an export of no sheet, before the save panel opens.
pub fn check_parts<T>(parts: &[T]) -> Result<(), String> {
    if parts.is_empty() {
        Err("error[A10001]: 書き出す原稿が選ばれていません。ツリーで gm の原稿を選んでから、「選択した原稿を書き出す」を選んでください".into())
    } else {
        Ok(())
    }
}

fn unreadable(path: &Path, error: std::io::Error) -> String {
    with_cause(
        &format!(
            "error[A10008]: {} を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、もう一度「選択した原稿を書き出す」を選んでください",
            path.display()
        ),
        error,
    )
}

fn unwritable(path: &Path, error: std::io::Error) -> String {
    with_cause(
        &format!(
            "error[A10010]: {} に書けませんでした。保存先の書く権限と空き容量を確かめてから、もう一度「選択した原稿を書き出す」を選んでください",
            path.display()
        ),
        error,
    )
}

/// Reads every input before touching the destination. A chosen output is replaced atomically.
pub fn write_selection(destination: Option<&Path>, parts: &[Part]) -> Result<(), String> {
    let Some(destination) = destination else {
        return Ok(());
    };
    check_parts(parts)?;
    if destination.extension().is_none_or(|ext| ext != "gm") {
        return Err(format!(
            "error[A10002]: 保存先 {} の名前が .gm で終わっていないため、書き出せません。名前の末尾に .gm を付けて、もう一度「選択した原稿を書き出す」を選んでください",
            destination.display()
        ));
    }
    let parent = destination.parent().ok_or_else(|| {
        internal(&format!(
            "error[A10003]: 書き出しの保存先にフォルダがありません：{}",
            destination.display()
        ))
    })?;
    let folder = parent.canonicalize().map_err(|e| {
        with_cause(
            &format!(
                "error[A10004]: 保存先のフォルダ {} を開けませんでした。フォルダがあるかを確かめてから、もう一度「選択した原稿を書き出す」を選んでください",
                parent.display()
            ),
            e,
        )
    })?;
    let destination = folder.join(destination.file_name().ok_or_else(|| {
        internal(&format!(
            "error[A10005]: 書き出しの保存先にファイルの名前がありません：{}",
            destination.display()
        ))
    })?);
    if fs::symlink_metadata(&destination).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(format!(
            "error[A10006]: 保存先 {} はシンボリックリンクのため、書き出せません。ほかの名前を付けて、もう一度「選択した原稿を書き出す」を選んでください",
            destination.display()
        ));
    }
    let existing = destination.canonicalize().ok();
    let mut texts = Vec::with_capacity(parts.len());
    for part in parts {
        if part.path.extension().is_none_or(|ext| ext != "gm") {
            return Err(format!(
                "error[A10007]: {} は gm の原稿ではないため、書き出せません。gm の原稿だけを選んでから、もう一度「選択した原稿を書き出す」を選んでください",
                part.path.display()
            ));
        }
        let input = part
            .path
            .canonicalize()
            .map_err(|e| unreadable(&part.path, e))?;
        if input == destination || existing.as_deref() == Some(input.as_path()) {
            return Err(format!(
                "error[A10009]: 保存先 {} は書き出す原稿の一つのため、上書きできません。ほかの名前を付けて、もう一度「選択した原稿を書き出す」を選んでください",
                destination.display()
            ));
        }
        texts.push(match &part.live {
            Some(text) => text.clone(),
            None => fs::read_to_string(input).map_err(|e| unreadable(&part.path, e))?,
        });
    }
    let content = texts.join("\n\n");
    let temporary = folder.join(format!(
        ".aleph-export-{}-{}",
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|e| unwritable(&destination, e))?;
    let result = (|| {
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        fs::rename(&temporary, &destination)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map_err(|e| unwritable(&destination, e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fresh() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "aleph-export-{}-{}",
            std::process::id(),
            SEQUENCE.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        dir
    }

    #[test]
    fn adr0066_i2_writes_in_requested_order_with_two_lfs_between_texts() {
        let d = fresh();
        fs::write(d.join("a.gm"), "A").unwrap();
        fs::write(d.join("b.gm"), "B").unwrap();
        fs::write(d.join("out.gm"), "previous").unwrap();
        let parts = vec![
            Part {
                path: d.join("b.gm"),
                live: None,
            },
            Part {
                path: d.join("a.gm"),
                live: Some("edited A".into()),
            },
        ];
        write_selection(Some(&d.join("out.gm")), &parts).unwrap();
        assert_eq!(
            fs::read_to_string(d.join("out.gm")).unwrap(),
            "B\n\nedited A"
        );
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0066_i3_cancel_read_failure_and_input_destination_preserve_files() {
        let d = fresh();
        fs::write(d.join("a.gm"), "A").unwrap();
        fs::write(d.join("out.gm"), "previous").unwrap();
        assert!(write_selection(None, &[]).is_ok());
        assert!(write_selection(
            Some(&d.join("out.gm")),
            &[Part {
                path: d.join("missing.gm"),
                live: None
            }]
        )
        .is_err());
        assert!(write_selection(
            Some(&d.join("a.gm")),
            &[Part {
                path: d.join("a.gm"),
                live: Some("new".into())
            }]
        )
        .is_err());
        assert_eq!(fs::read_to_string(d.join("out.gm")).unwrap(), "previous");
        assert_eq!(fs::read_to_string(d.join("a.gm")).unwrap(), "A");
        fs::remove_dir_all(d).unwrap();
    }

    const AGAIN: &str = "もう一度「選択した原稿を書き出す」を選んでください";

    fn part(path: PathBuf) -> Part {
        Part { path, live: None }
    }

    #[test]
    fn adr0189_i1_no_chosen_sheet_says_to_choose_gm_sheets_in_the_tree() {
        let d = fresh();
        let expected = "error[A10001]: 書き出す原稿が選ばれていません。ツリーで gm の原稿を選んでから、「選択した原稿を書き出す」を選んでください";
        assert_eq!(check_parts::<Part>(&[]).unwrap_err(), expected);
        assert_eq!(
            write_selection(Some(&d.join("out.gm")), &[]).unwrap_err(),
            expected
        );
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0189_i1_a_destination_not_ending_in_gm_says_to_add_the_extension() {
        let d = fresh();
        fs::write(d.join("a.gm"), "A").unwrap();
        let out = d.join("out.txt");
        assert_eq!(
            write_selection(Some(&out), &[part(d.join("a.gm"))]).unwrap_err(),
            format!(
                "error[A10002]: 保存先 {} の名前が .gm で終わっていないため、書き出せません。名前の末尾に .gm を付けて、{AGAIN}",
                out.display()
            )
        );
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0189_i1_a_symlink_destination_says_to_give_another_name() {
        let d = fresh();
        fs::write(d.join("a.gm"), "A").unwrap();
        crate::platform::testkit::symlink(d.join("a.gm"), d.join("out.gm"));
        let out = d.canonicalize().unwrap().join("out.gm");
        assert_eq!(
            write_selection(Some(&d.join("out.gm")), &[part(d.join("a.gm"))]).unwrap_err(),
            format!(
                "error[A10006]: 保存先 {} はシンボリックリンクのため、書き出せません。ほかの名前を付けて、{AGAIN}",
                out.display()
            )
        );
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0189_i1_a_sheet_that_is_not_gm_says_to_choose_only_gm_sheets() {
        let d = fresh();
        fs::write(d.join("a.md"), "A").unwrap();
        assert_eq!(
            write_selection(Some(&d.join("out.gm")), &[part(d.join("a.md"))]).unwrap_err(),
            format!(
                "error[A10007]: {} は gm の原稿ではないため、書き出せません。gm の原稿だけを選んでから、{AGAIN}",
                d.join("a.md").display()
            )
        );
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0189_i1_a_destination_among_the_sheets_says_to_give_another_name() {
        let d = fresh();
        fs::write(d.join("a.gm"), "A").unwrap();
        let out = d.canonicalize().unwrap().join("a.gm");
        assert_eq!(
            write_selection(Some(&d.join("a.gm")), &[part(d.join("a.gm"))]).unwrap_err(),
            format!(
                "error[A10009]: 保存先 {} は書き出す原稿の一つのため、上書きできません。ほかの名前を付けて、{AGAIN}",
                out.display()
            )
        );
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0189_i1_i2_an_unreadable_sheet_puts_the_os_text_after_alephs() {
        let d = fresh();
        let missing = d.join("missing.gm");
        let error = write_selection(Some(&d.join("out.gm")), &[part(missing.clone())]).unwrap_err();
        let head = format!(
            "error[A10008]: {} を読めませんでした。ファイルがあり、読む権限があるかを確かめてから、{AGAIN}（",
            missing.display()
        );
        assert!(
            error.starts_with(&head) && error.ends_with('）') && error.len() > head.len() + 3,
            "{error}"
        );
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn adr0189_i1_i2_a_missing_destination_folder_puts_the_os_text_after_alephs() {
        let d = fresh();
        fs::write(d.join("a.gm"), "A").unwrap();
        let folder = d.join("gone");
        let error =
            write_selection(Some(&folder.join("out.gm")), &[part(d.join("a.gm"))]).unwrap_err();
        let head = format!(
            "error[A10004]: 保存先のフォルダ {} を開けませんでした。フォルダがあるかを確かめてから、{AGAIN}（",
            folder.display()
        );
        assert!(error.starts_with(&head) && error.ends_with('）'), "{error}");
        fs::remove_dir_all(d).unwrap();
    }

    // windows-pending: ADR 0336 the test takes a permission away with the mode
    #[cfg(unix)]
    #[test]
    fn adr0189_i1_i2_an_unwritable_destination_puts_the_os_text_after_alephs() {
        use crate::platform::testkit::set_mode;
        let d = fresh();
        fs::write(d.join("a.gm"), "A").unwrap();
        let locked = d.join("locked");
        fs::create_dir(&locked).unwrap();
        set_mode(&locked, 0o555);
        let error =
            write_selection(Some(&locked.join("out.gm")), &[part(d.join("a.gm"))]).unwrap_err();
        set_mode(&locked, 0o755);
        let out = locked.canonicalize().unwrap().join("out.gm");
        let head = format!(
            "error[A10010]: {} に書けませんでした。保存先の書く権限と空き容量を確かめてから、{AGAIN}（",
            out.display()
        );
        assert!(error.starts_with(&head) && error.ends_with('）'), "{error}");
        fs::remove_dir_all(d).unwrap();
    }
}
