//! Bounded, stoppable extraction of one direct PDF page (root ADR 0358).
use crate::process::{self, Running};
use crate::stops::{Stop, Stops};
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{mpsc, Mutex};

const TEXT_LIMIT: usize = 1024 * 1024;
const ERROR_LIMIT: usize = 64 * 1024;

#[derive(Default)]
pub struct Runs {
    pub stops: Stops,
    /// A separate process slot for PDF text, shared by all direct PDF tabs.
    pub running: Mutex<()>,
}

#[derive(Debug, Serialize)]
pub struct Reply {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

impl Reply {
    fn text(text: String) -> Self {
        Self {
            text: Some(text),
            reason: None,
        }
    }

    fn reason(reason: &'static str) -> Self {
        Self {
            text: None,
            reason: Some(reason),
        }
    }
}

// ADR 0189: no error texts of the screen in this item
pub fn valid_page(page: u32, max_page: u32) -> Result<(), String> {
    if page == 0 || max_page == 0 || page > max_page {
        Err("本文を読むページ番号が、表示できるページの範囲外です".into())
    } else {
        Ok(())
    }
}

enum PipeResult {
    Bytes(Vec<u8>),
    Limit,
    Failed,
}

fn read_bounded(mut pipe: impl Read, limit: usize) -> PipeResult {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        match pipe.read(&mut chunk) {
            Ok(0) => return PipeResult::Bytes(bytes),
            Ok(n) if n > limit - bytes.len() => return PipeResult::Limit,
            Ok(n) => bytes.extend_from_slice(&chunk[..n]),
            Err(_) => return PipeResult::Failed,
        }
    }
}

/// Fixed shem arguments; no caller-supplied tool option or output location.
// ADR 0189: no error texts of the screen in this item
pub fn extract(
    program: &Path,
    pdf: &Path,
    page: u32,
    stop: &Stop,
) -> Result<Option<Reply>, String> {
    if stop.asked() {
        return Ok(None);
    }
    let page_range = format!("{page}-{page}");
    let mut command = Command::new(program);
    command
        .arg("text")
        .arg(pdf)
        .arg("--pages")
        .arg(page_range)
        .arg("--format")
        .arg("text")
        .current_dir(pdf.parent().ok_or("PDF の親フォルダーがありません")?)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut running =
        Running::start(&mut command, stop).map_err(|e| process::not_started(program, e))?;
    let (send, receive) = mpsc::channel();
    let stdout = running
        .child()
        .stdout
        .take()
        .map(|pipe| Box::new(pipe) as Box<dyn Read + Send>);
    let stderr = running
        .child()
        .stderr
        .take()
        .map(|pipe| Box::new(pipe) as Box<dyn Read + Send>);
    for (kind, pipe, limit) in [(0, stdout, TEXT_LIMIT), (1, stderr, ERROR_LIMIT)] {
        let Some(pipe) = pipe else {
            running.end();
            return Ok(Some(Reply::reason("failed")));
        };
        let send = send.clone();
        std::thread::spawn(move || {
            let _ = send.send((kind, read_bounded(pipe, limit)));
        });
    }
    drop(send);
    let mut output: [Option<Vec<u8>>; 2] = [None, None];
    let complete = running.during(|| {
        for _ in 0..2 {
            match receive.recv() {
                Ok((kind, PipeResult::Bytes(bytes))) => output[kind] = Some(bytes),
                Ok((_, PipeResult::Limit)) => return Some("limit"),
                _ => return Some("failed"),
            }
        }
        None
    });
    if let Some(reason) = complete {
        running.end();
        return Ok((!stop.asked()).then(|| Reply::reason(reason)));
    }
    let status = running
        .wait()
        .map_err(|e| process::not_started(program, e))?;
    if stop.asked() {
        return Ok(None);
    }
    if !status.success() {
        return Ok(Some(Reply::reason("failed")));
    }
    let Some(stdout) = output[0].take() else {
        return Ok(Some(Reply::reason("failed")));
    };
    // stderr is diagnostic output. A valid UTF-8 stream is required even on success.
    if output[1]
        .as_ref()
        .is_none_or(|bytes| std::str::from_utf8(bytes).is_err())
    {
        return Ok(Some(Reply::reason("failed")));
    }
    match String::from_utf8(stdout) {
        Ok(text) if text.is_empty() => Ok(Some(Reply::reason("empty"))),
        Ok(text) => Ok(Some(Reply::text(text))),
        Err(_) => Ok(Some(Reply::reason("failed"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;
    use crate::platform::testkit;
    use crate::stops::Stop;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    #[test]
    fn adr0358_i1_i4_empty_exact_limit_and_one_byte_over() {
        let dir = testdir::fresh("pdf-text-limits");
        let pdf = dir.join("book.pdf");
        std::fs::write(&pdf, b"%PDF-test").unwrap();
        for (name, script, expected) in [
            ("empty", "true", "empty"),
            ("exact", "head -c 1048576 /dev/zero | tr '\\0' a", "exact"),
            ("over", "head -c 1048577 /dev/zero | tr '\\0' a", "limit"),
        ] {
            let program = testkit::fake_tool(&dir, name, script);
            let result = extract(&program, &pdf, 1, &Stop::NEVER).unwrap().unwrap();
            match expected {
                "exact" => assert_eq!(result.text.unwrap().len(), 1024 * 1024),
                reason => assert_eq!(result.reason, Some(reason)),
            }
        }
    }

    #[test]
    fn adr0358_i4_non_utf8_bad_exit_and_stderr_limit_fail() {
        let dir = testdir::fresh("pdf-text-failures");
        let pdf = dir.join("book.pdf");
        std::fs::write(&pdf, b"%PDF-test").unwrap();
        for (name, script, reason) in [
            ("utf8", "printf '\\377'", "failed"),
            ("exit", "echo text; exit 7", "failed"),
            (
                "stderr",
                "head -c 65537 /dev/zero | tr '\\0' a >&2",
                "limit",
            ),
        ] {
            let program = testkit::fake_tool(&dir, name, script);
            let result = extract(&program, &pdf, 1, &Stop::NEVER).unwrap().unwrap();
            assert_eq!(result.reason, Some(reason));
        }
    }

    #[test]
    fn adr0358_i1_page_and_arguments_are_fixed() {
        assert!(valid_page(1, 4).is_ok());
        for (page, max) in [(0, 4), (5, 4), (1, 0)] {
            assert!(valid_page(page, max).is_err());
        }
        let dir = testdir::fresh("pdf-text-args");
        let pdf = dir.join("book.pdf");
        std::fs::write(&pdf, b"%PDF-test").unwrap();
        let program = testkit::fake_tool(&dir, "arguments", "printf '%s\\n' \"$@\"");
        let result = extract(&program, &pdf, 2, &Stop::NEVER).unwrap().unwrap();
        assert_eq!(
            result.text.as_deref(),
            Some(format!("text\n{}\n--pages\n2-2\n--format\ntext\n", pdf.display()).as_str())
        );
    }

    #[test]
    fn adr0358_i1_stopping_the_old_page_waits_for_its_process() {
        let dir = testdir::fresh("pdf-text-stop");
        let pdf = dir.join("book.pdf");
        std::fs::write(&pdf, b"%PDF-test").unwrap();
        let started = dir.join("started");
        let script = format!("echo > {}\nsleep 60\n", testkit::quoted(&started));
        let program = testkit::fake_tool(&dir, "waits", &script);
        let runs = Arc::new(Runs::default());
        let number = runs.stops.new_stop("pdf-text".into());
        let (send, receive) = std::sync::mpsc::channel();
        std::thread::spawn({
            let (runs, pdf) = (Arc::clone(&runs), pdf.clone());
            move || {
                let _slot = runs.running.lock().unwrap();
                let answer = runs
                    .stops
                    .run(number, |stop| extract(&program, &pdf, 1, stop));
                let _ = send.send(answer);
            }
        });
        let start = Instant::now();
        while !started.exists() {
            assert!(start.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(5));
        }
        runs.stops.stop(number);
        assert!(receive
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap()
            .is_none());
    }

    #[test]
    fn adr0358_i4_only_a_regular_pdf_is_accepted() {
        let dir = testdir::fresh("pdf-text-path");
        let wrong = dir.join("book.txt");
        std::fs::write(&wrong, b"%PDF-test").unwrap();
        assert!(crate::pdf_open::check(&wrong).is_err());
        let pdf = dir.join("book.pdf");
        std::fs::write(&pdf, b"%PDF-test").unwrap();
        assert!(crate::pdf_open::check(&pdf).is_ok());
    }
}
