//! External processes: finding the executables and running them.
//! A GUI app on macOS does not get the login shell's PATH, so the places are
//! searched in order instead of relying on it (docs/adr/0003, docs/adr/0008).

use crate::messages;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Serialize, Debug, PartialEq)]
pub struct Out {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Runs a program with its arguments as an array, without a shell.
pub fn run(program: &Path, cwd: &Path, args: &[String]) -> Result<Out, String> {
    output(Command::new(program).args(args).current_dir(cwd), program)
}

/// Runs a program with a text on its standard input (docs/adr/0254: golem's `--snapshot-stdin`).
/// The text is written from another thread, so a long input and a long output never wait on each other.
pub fn run_input(program: &Path, cwd: &Path, args: &[String], input: &str) -> Result<Out, String> {
    use std::io::Write;
    use std::process::Stdio;
    let mut child = Command::new(program)
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| not_started(program, e))?;
    let writer = child.stdin.take().map(|mut stdin| {
        let bytes = input.as_bytes().to_vec();
        // a program that exits without reading all of it closes the pipe; its answer still counts
        std::thread::spawn(move || {
            let _ = stdin.write_all(&bytes);
        })
    });
    let o = child
        .wait_with_output()
        .map_err(|e| not_started(program, e))?;
    if let Some(w) = writer {
        let _ = w.join();
    }
    Ok(Out {
        code: o.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&o.stdout).into(),
        stderr: String::from_utf8_lossy(&o.stderr).into(),
    })
}

/// A program that could not be started, with the OS's reason after Aleph's text (docs/adr/0189).
pub fn not_started(program: &Path, cause: impl std::fmt::Display) -> String {
    messages::with_cause(
        &format!(
            "{} を動かせませんでした。設定の「Golem・shem・ktav・Sofel」で、この道具の場所を確かめてください",
            program.display()
        ),
        cause,
    )
}

fn output(command: &mut Command, program: &Path) -> Result<Out, String> {
    let o = command.output().map_err(|e| not_started(program, e))?;
    Ok(Out {
        code: o.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&o.stdout).into(),
        stderr: String::from_utf8_lossy(&o.stderr).into(),
    })
}

/// A tool found neither where the settings say nor in the places searched (docs/adr/0189).
pub fn not_found(name: &str, configured: Option<&str>, searched: &[String]) -> String {
    match configured {
        Some(path) => format!(
            "{name} が設定の場所 {path} に見つかりません。設定の「Golem・shem・ktav・Sofel」で、「選択」から選びなおすか「デフォルトに戻す」を押してください"
        ),
        None => format!(
            "{name} が見つかりません。設定の「Golem・shem・ktav・Sofel」の「選択」で、{name} の場所を選んでください（探した場所：{}）",
            searched.join("、")
        ),
    }
}

/// A tool or program name the screen gives that Aleph does not have.
pub fn unknown(name: &str) -> String {
    messages::internal(&format!("Aleph の知らない道具です：{name}"))
}

/// A tool found whose own check failed: Sofel without its renderer, ktav without its version.
pub fn unchecked(name: &str, path: &Path, code: i32) -> String {
    messages::with_cause(
        &format!("{name} が使える版かを確かめられませんでした。設定の「Golem・shem・ktav・Sofel」で、{name} を新しい版にしてください"),
        format!("{}、終了コード {code}", path.display()),
    )
}

/// The roots the search uses; tests point them at temporary directories.
#[derive(Clone, Debug)]
pub struct Roots {
    pub home: Option<PathBuf>,
    pub resources: Option<PathBuf>,
    pub homebrew: PathBuf,
    pub path: Option<String>,
}

impl Roots {
    pub fn from_env(resources: Option<PathBuf>) -> Roots {
        Roots {
            home: std::env::var_os("HOME").map(PathBuf::from),
            resources,
            homebrew: PathBuf::from("/opt/homebrew"),
            path: std::env::var("PATH").ok(),
        }
    }
}

/// Where to look for a program, in order.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Place {
    /// The bundled copy in the app's resources.
    Bundled,
    /// ~/.local/bin
    LocalBin,
    /// /opt/homebrew/bin
    Homebrew,
    /// Each directory of PATH.
    Path,
}

/// golem and shem: the setting, the bundled copy, ~/.local/bin, Homebrew, PATH (docs/adr/0008).
pub const TOOL_ORDER: [Place; 4] = [
    Place::Bundled,
    Place::LocalBin,
    Place::Homebrew,
    Place::Path,
];
fn is_executable(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(p)
        .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

fn candidates(name: &str, place: Place, roots: &Roots) -> Vec<PathBuf> {
    match place {
        Place::Bundled => roots.resources.iter().map(|r| r.join(name)).collect(),
        Place::LocalBin => roots
            .home
            .iter()
            .map(|h| h.join(".local/bin").join(name))
            .collect(),
        Place::Homebrew => vec![roots.homebrew.join("bin").join(name)],
        Place::Path => roots
            .path
            .as_deref()
            .map(|p| std::env::split_paths(p).map(|d| d.join(name)).collect())
            .unwrap_or_default(),
    }
}

/// The program to run: the configured path if it exists, then the places in order.
/// Returns the path and whether it came from the setting.
pub fn find(
    name: &str,
    configured: Option<&str>,
    order: &[Place],
    roots: &Roots,
) -> Option<PathBuf> {
    if let Some(c) = configured.filter(|c| !c.is_empty()) {
        let p = PathBuf::from(c);
        return is_executable(&p).then_some(p);
    }
    order
        .iter()
        .flat_map(|pl| candidates(name, *pl, roots))
        .find(|p| is_executable(p))
}

/// Every place searched, for the message when nothing is found.
pub fn searched(name: &str, order: &[Place], roots: &Roots) -> Vec<String> {
    order
        .iter()
        .flat_map(|pl| candidates(name, *pl, roots))
        .map(|p| p.display().to_string())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    fn fake(path: &Path, version: &str) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("#!/bin/sh\necho {version}\n")).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    // ADR 0254: the style panel gives golem its unsaved files on standard input
    #[test]
    fn run_input_gives_the_text_on_standard_input() {
        let d = testdir::fresh("process-input");
        let program = d.join("cat-it");
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::write(&program, "#!/bin/sh\ncat\necho done >&2\nexit 3\n").unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        // larger than a pipe's buffer, so writing and reading must not wait on each other
        let input = format!(
            "{{\"revision\":7,\"files\":{{\"a.gm\":\"{}\"}}}}",
            "あ".repeat(100_000)
        );
        let out = run_input(&program, &d, &[], &input).unwrap();
        assert_eq!(out.stdout, input);
        assert_eq!(out.stderr, "done\n");
        assert_eq!(out.code, 3);
        assert!(run_input(&d.join("missing"), &d, &[], "").is_err());
    }

    fn roots(d: &Path) -> Roots {
        Roots {
            home: Some(d.join("home")),
            resources: Some(d.join("res")),
            homebrew: d.join("brew"),
            path: Some(format!(
                "{}:{}",
                d.join("p1").display(),
                d.join("p2").display()
            )),
        }
    }

    #[test]
    fn the_order_is_setting_bundled_localbin_homebrew_path() {
        let d = testdir::fresh("find");
        let r = roots(&d);
        let place = |p: &str| d.join(p).join("golem");
        assert_eq!(find("golem", None, &TOOL_ORDER, &r), None);
        fake(&place("p2"), "path2");
        assert_eq!(find("golem", None, &TOOL_ORDER, &r), Some(place("p2")));
        fake(&place("p1"), "path1");
        assert_eq!(find("golem", None, &TOOL_ORDER, &r), Some(place("p1")));
        fake(&d.join("brew/bin/golem"), "brew");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(d.join("brew/bin/golem"))
        );
        fake(&d.join("home/.local/bin/golem"), "local");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(d.join("home/.local/bin/golem"))
        );
        fake(&d.join("res/golem"), "bundled");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(d.join("res/golem"))
        );
        fake(&d.join("custom/golem"), "custom");
        let c = d.join("custom/golem").display().to_string();
        assert_eq!(
            find("golem", Some(&c), &TOOL_ORDER, &r),
            Some(d.join("custom/golem"))
        );
    }

    #[test]
    fn a_missing_configured_path_finds_nothing_instead_of_falling_back() {
        let d = testdir::fresh("missing");
        let r = roots(&d);
        fake(&d.join("res/golem"), "bundled");
        assert_eq!(find("golem", Some("/no/such/golem"), &TOOL_ORDER, &r), None);
        assert_eq!(
            find("golem", Some(""), &TOOL_ORDER, &r),
            Some(d.join("res/golem"))
        );
    }

    #[test]
    fn a_file_that_is_not_executable_is_skipped() {
        let d = testdir::fresh("noexec");
        let r = roots(&d);
        std::fs::create_dir_all(d.join("p1")).unwrap();
        std::fs::write(d.join("p1/golem"), "x").unwrap();
        fake(&d.join("p2/golem"), "ok");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(d.join("p2/golem"))
        );
    }

    #[test]
    fn with_an_empty_path_the_fixed_places_are_still_searched() {
        let d = testdir::fresh("emptypath");
        let r = Roots {
            path: None,
            ..roots(&d)
        };
        fake(&d.join("home/.local/bin/golem"), "local");
        assert_eq!(
            find("golem", None, &TOOL_ORDER, &r),
            Some(d.join("home/.local/bin/golem"))
        );
        assert!(searched("golem", &TOOL_ORDER, &r)
            .iter()
            .any(|s| s.ends_with("brew/bin/golem")));
    }

    #[test]
    fn run_passes_arguments_as_they_are_and_returns_the_streams_and_code() {
        let d = testdir::fresh("run");
        let prog = d.join("echoargs");
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::write(
                &prog,
                "#!/bin/sh\nfor a in \"$@\"; do echo \"[$a]\"; done\necho err >&2\nexit 3\n",
            )
            .unwrap();
            std::fs::set_permissions(&prog, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let out = run(&prog, &d, &["a b".into(), "日本語".into(), "$HOME".into()]).unwrap();
        assert_eq!(out.stdout, "[a b]\n[日本語]\n[$HOME]\n");
        assert_eq!(out.stderr, "err\n");
        assert_eq!(out.code, 3);
    }

    #[test]
    fn adr0189_i2_a_program_that_cannot_start_follows_alephs_text() {
        let e = run(Path::new("/nonexistent/golem"), Path::new("/"), &[]).unwrap_err();
        assert!(
            e.starts_with("/nonexistent/golem を動かせませんでした。"),
            "{e}"
        );
        assert!(e.ends_with('）'), "{e}");
    }

    #[test]
    fn adr0189_i1_a_missing_tool_says_where_to_choose_it() {
        let searched = not_found("golem", None, &["/a/golem".into(), "/b/golem".into()]);
        assert!(
            searched.starts_with("golem が見つかりません。"),
            "{searched}"
        );
        assert!(searched.contains("「選択」"));
        assert!(searched.ends_with("（探した場所：/a/golem、/b/golem）"));
        let set = not_found("golem", Some("/x/golem"), &[]);
        assert!(
            set.starts_with("golem が設定の場所 /x/golem に見つかりません。"),
            "{set}"
        );
    }

    #[test]
    fn adr0189_i3_an_unknown_tool_carries_the_url() {
        assert!(unknown("nope").contains(crate::messages::INTERNAL_REPORT));
    }

    #[test]
    fn run_reports_a_program_that_cannot_start() {
        let d = testdir::fresh("nostart");
        assert!(run(&d.join("none"), &d, &[]).is_err());
    }
}
