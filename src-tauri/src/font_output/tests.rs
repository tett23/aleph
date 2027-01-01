mod changes;
mod font_bom;
mod page_previews;

use super::{
    page_preview, page_preview_dir, preview, FontBoms, PagePreview, PreviewBuild, PreviewProfile,
    PreviewTarget, Step,
};
use crate::platform::testkit;
use crate::process::Out;
use crate::stops::{Stop, Stops};
use serde_json::json;
use std::collections::BTreeMap;
use std::{fs, path::Path, path::PathBuf};

const FONT: &str = "fonts/Body.ttf";
const FONT_ID: &str = "catalog:body";
const LICENSE: &str = "fonts/OFL.txt";
const PDF: PagePreview = PagePreview::Pdf { source_map: true };

/// A build without the lists of the fonts that nothing can stop.
fn build(
    golem: &Path,
    project: &Path,
    cache: &Path,
    args: &[String],
    license: &mut impl FnMut(&[String]) -> Result<serde_json::Value, String>,
    missing: &mut impl FnMut(&str) -> Option<String>,
) -> Result<Out, String> {
    super::build(
        golem,
        project,
        cache,
        (args, FontBoms::Skip),
        &Stop::NEVER,
        license,
        missing,
    )
    .map(|out| out.expect("nothing stops this build").0)
}

type AtStep = Box<dyn FnMut(Option<Step>)>;
thread_local! {
    /// What a test does at each step of the builds on its thread.
    static AT_STEP: std::cell::RefCell<Option<AtStep>> = const { std::cell::RefCell::new(None) };
}

/// Called by a build once the check of a step is done, before it looks for a stop; without a step
/// when the outputs are in place.
pub(super) fn reached(step: Option<Step>) {
    AT_STEP.with_borrow_mut(|at| {
        if let Some(at) = at {
            at(step);
        }
    });
}

struct Fixture {
    dir: tempfile::TempDir,
    root: PathBuf,
    golem: PathBuf,
    digest: String,
    license_digest: String,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        fs::create_dir_all(root.join("fonts")).unwrap();
        fs::create_dir_all(root.join(".aleph")).unwrap();
        fs::write(root.join(FONT), b"first font edition").unwrap();
        fs::write(root.join(LICENSE), b"font license").unwrap();
        fs::write(root.join("manifest.toml"), b"[targets.pdf]\n").unwrap();
        fs::write(root.join("style.toml"), b"[fonts.body]\n").unwrap();
        let digest = crate::sha256::file_hex(&root.join(FONT)).unwrap();
        let license_digest = crate::sha256::file_hex(&root.join(LICENSE)).unwrap();
        fs::write(
            root.join(".aleph/font-approvals.json"),
            json!([{ "path": FONT, "face": 0, "sha256": digest, "id": FONT_ID }]).to_string(),
        )
        .unwrap();
        let golem = testkit::fake_tool_path(dir.path(), "golem");
        Self {
            dir,
            root,
            golem,
            digest,
            license_digest,
        }
    }

    fn plan(&self, targets: &[(&str, &str)], documents: bool) -> serde_json::Value {
        let documents = if documents {
            vec![json!({ "path": LICENSE, "sha256": self.license_digest })]
        } else {
            Vec::new()
        };
        json!({
            "type": "font-plan", "version": 1, "planId": "plan-1",
            "targets": targets.iter().map(|(target, _)| target).collect::<Vec<_>>(),
            "fonts": targets.iter().map(|(target, purpose)| json!({
                "target": target, "role": "body", "path": FONT, "face": 0,
                "sha256": self.digest, "use": purpose, "documents": documents
            })).collect::<Vec<_>>()
        })
    }

    fn set_golem(&self, plan: &serde_json::Value, output: &str, mutate: &str) {
        self.set_golem_files(plan, &[output], mutate);
    }

    /// A Golem that writes and reports every one of `outputs`.
    fn set_golem_files(&self, plan: &serde_json::Value, outputs: &[&str], mutate: &str) {
        self.set_golem_writing(plan, outputs, "new output", mutate);
    }

    /// A Golem whose every output has the text `text`.
    fn set_golem_writing(
        &self,
        plan: &serde_json::Value,
        outputs: &[&str],
        text: &str,
        mutate: &str,
    ) {
        let done = json!({
            "type": "build-complete", "version": 1, "planId": "plan-1",
            "files": outputs,
        });
        self.set_golem_done(plan, (outputs, text), &done, mutate);
    }

    /// A Golem that writes `outputs`, each with the text `text`, and ends with the notice `done`.
    fn set_golem_done(
        &self,
        plan: &serde_json::Value,
        (outputs, text): (&[&str], &str),
        done: &serde_json::Value,
        mutate: &str,
    ) {
        let write = |stage: &str| {
            outputs
                .iter()
                .map(|output| {
                    format!(
                        "mkdir -p \"$(dirname \"{stage}{output}\")\"\nprintf '{text}' > \"{stage}{output}\"\n"
                    )
                })
                .collect::<String>()
        };
        testkit::fake_tool(
            self.dir.path(),
            "golem",
            &format!(
                r#"printf '%s ' "$@" > {arguments}
printf x >> {runs}
stage=
while [ "$#" -gt 0 ]; do
    if [ "$1" = --staging-dir ]; then
        shift
        stage=$1
    fi
    shift
done
if [ -z "$stage" ]; then
    {unchecked}
    exit 0
fi
printf '%s\n' '{plan}'
IFS= read -r decision || exit 1
case "$decision" in
    *'"approved":true'*) ;;
    *) exit 1 ;;
esac
printf 'approved' > {stamp}
{mutate}
{staged}
printf '%s\n' '{done}'
"#,
                unchecked = write(""),
                staged = write("$stage/"),
                arguments = testkit::quoted(&self.dir.path().join("arguments")),
                runs = testkit::quoted(&self.dir.path().join("runs")),
                stamp = testkit::quoted(&self.dir.path().join("approved")),
            ),
        );
    }

    fn report(
        &self,
        target: &str,
        use_: &str,
        status: &str,
        selection: serde_json::Value,
        documents: Vec<serde_json::Value>,
    ) -> serde_json::Value {
        json!({
            "format": target, "usage": use_, "status": status,
            "fonts": [{
                "id": FONT_ID, "face": 0, "sha256": self.digest, "status": status,
                "selection": selection, "documents": documents, "body_credit_required": false
            }],
            "documents": documents,
        })
    }

    fn write(&self, path: &str, text: &str) {
        let path = self.root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// Builds `targets` in one command, with a ktav that enables every font.
    fn build_enabled(&self, targets: &[&str]) -> Result<crate::process::Out, String> {
        let args = std::iter::once("build")
            .chain(targets.iter().flat_map(|target| ["--target", target]))
            .map(str::to_owned)
            .collect::<Vec<_>>();
        build(
            &self.golem,
            &self.root,
            &self.locks(),
            &args,
            &mut |_| Ok(self.enabled_pdf()),
            &mut |_| None,
        )
    }

    /// The cache where Windows keeps the lock of a build.
    fn locks(&self) -> PathBuf {
        self.dir.path().join("cache")
    }

    /// The previews in the cache.
    fn previews(&self) -> BTreeMap<PathBuf, String> {
        snapshot(&self.cache().join("publication-preview"))
    }

    fn cache(&self) -> PathBuf {
        let cache = self.dir.path().join("cache");
        fs::create_dir_all(&cache).unwrap();
        cache
    }

    fn preview(
        &self,
        target: PreviewTarget,
        mut license: impl FnMut(&[String]) -> Result<serde_json::Value, String>,
    ) -> Result<PreviewBuild, String> {
        preview(
            &self.golem,
            &self.root,
            &self.cache(),
            (target, PreviewProfile::Dev),
            &mut license,
            &mut |_| None,
        )
    }

    /// Builds a preview of the pages or of the text.
    fn page_preview(
        &self,
        output: &PagePreview,
        stop: &Stop,
        mut license: impl FnMut(&[String]) -> Result<serde_json::Value, String>,
    ) -> Result<Option<PreviewBuild>, String> {
        page_preview(
            &self.golem,
            &self.root,
            &self.cache(),
            output,
            stop,
            &mut license,
            &mut |_| None,
        )
    }

    fn page_place(&self, output: &PagePreview) -> PathBuf {
        page_preview_dir(&self.cache(), &self.root, output).unwrap()
    }

    /// The files of the project and of the previews of its pages and text.
    fn placed(&self) -> BTreeMap<PathBuf, String> {
        let mut files = snapshot(&self.root);
        files.extend(snapshot(&self.cache().join("page-preview")));
        files
    }

    fn enabled_pdf(&self) -> serde_json::Value {
        self.report(
            "pdf",
            "embedded",
            "none",
            json!({ "status": "enabled" }),
            vec![],
        )
    }

    fn approved(&self) -> bool {
        self.dir.path().join("approved").exists()
    }

    fn build(
        &self,
        target: Option<&str>,
        mut license: impl FnMut(&[String]) -> Result<serde_json::Value, String>,
    ) -> Result<crate::process::Out, String> {
        let mut args = vec!["build".to_owned(), "--format".into(), "json".into()];
        if let Some(target) = target {
            args.extend(["--target".into(), target.into()]);
        }
        build(
            &self.golem,
            &self.root,
            &self.locks(),
            &args,
            &mut license,
            &mut |_| None,
        )
    }
}

#[test]
fn adr0178_i1_i3_a1_pdf_html_and_epub_are_approved_for_the_exact_output_use() {
    for (target, purpose, format, use_, output, whole) in [
        (
            "pdf",
            "pdf-subset",
            "pdf",
            "embedded",
            "build/pdf/book.pdf",
            false,
        ),
        (
            "pdf-screen",
            "pdf-whole",
            "pdf",
            "embedded",
            "build/pdf-screen/book.pdf",
            true,
        ),
        (
            "html",
            "html-bundle",
            "html",
            "bundled",
            "build/html/index.html",
            false,
        ),
        (
            "epub",
            "epub-bundle",
            "epub",
            "bundled",
            "build/epub/book.epub",
            false,
        ),
    ] {
        let f = Fixture::new();
        f.set_golem(&f.plan(&[(target, purpose)], true), output, "");
        fs::create_dir_all(f.root.join("build").join("text")).unwrap();
        fs::write(f.root.join("build/text/old.txt"), "keep").unwrap();
        let result = f
            .build(Some(target), |args| {
                let args = args.iter().map(String::as_str).collect::<Vec<_>>();
                let mut expected = vec![
                    "license",
                    "check",
                    "--format",
                    format,
                    "--font-use",
                    use_,
                    "--project",
                    f.root.to_str().unwrap(),
                    "--font-path",
                    FONT,
                    "--face",
                    "0",
                    "--sha256",
                    &f.digest,
                ];
                if whole {
                    expected.push("--whole-font");
                }
                expected.extend(["--", FONT_ID]);
                assert_eq!(args, expected);
                let documents = vec![json!({
                    "path":"OFL.txt", "sha256": f.license_digest, "required": true
                })];
                Ok(f.report(
                    format,
                    use_,
                    "required",
                    json!({ "status":"enabled" }),
                    documents,
                ))
            })
            .unwrap();
        assert_eq!(result.code, 0);
        assert_eq!(
            fs::read_to_string(f.root.join(output)).unwrap(),
            "new output"
        );
        assert_eq!(
            fs::read_to_string(f.root.join("build/text/old.txt")).unwrap(),
            "keep"
        );
    }
}

#[test]
fn adr0178_i2_i4_i5_a2_one_disabled_font_blocks_all_targets_and_preserves_output() {
    let f = Fixture::new();
    let output = "build/pdf/book.pdf";
    f.set_golem(
        &f.plan(
            &[
                ("pdf", "pdf-subset"),
                ("html", "html-bundle"),
                ("epub", "epub-bundle"),
            ],
            false,
        ),
        output,
        "",
    );
    let old = f.root.join(output);
    fs::create_dir_all(old.parent().unwrap()).unwrap();
    fs::write(&old, "previous output").unwrap();
    let error = f
        .build(None, |args| {
            let target = args
                .iter()
                .find(|s| ["pdf", "html", "epub"].contains(&s.as_str()))
                .unwrap();
            Ok(if target == "epub" {
                f.report(
                    target,
                    "bundled",
                    "review",
                    json!({
                        "status":"disabled", "reason":"embedded_license_unverified"
                    }),
                    vec![],
                )
            } else {
                f.report(
                    target,
                    if target == "pdf" {
                        "embedded"
                    } else {
                        "bundled"
                    },
                    "none",
                    json!({
                        "status":"enabled"
                    }),
                    vec![],
                )
            })
        })
        .unwrap_err();
    assert!(error.contains("epub"));
    assert!(error.contains("body"));
    assert!(error.contains(FONT));
    assert!(error.contains("embedded_license_unverified"));
    assert!(!f.approved());
    assert_eq!(fs::read_to_string(old).unwrap(), "previous output");
}

#[test]
fn adr0178_i2_i5_a2_unknown_result_and_missing_document_block_the_writer() {
    for malformed in [true, false] {
        let f = Fixture::new();
        let output = "build/html/index.html";
        f.set_golem(&f.plan(&[("html", "html-bundle")], false), output, "");
        let result = f.build(Some("html"), |_| {
            Ok(if malformed {
                json!({ "status":"none" })
            } else {
                f.report(
                    "html",
                    "bundled",
                    "required",
                    json!({"status":"enabled"}),
                    vec![json!({
                        "path": "missing.txt", "sha256": f.license_digest,
                        "required": true,
                    })],
                )
            })
        });
        assert!(result.is_err());
        assert!(!f.approved());
        assert!(!f.root.join(output).exists());
    }
}

#[test]
fn adr0178_i3_a3_a_different_font_at_the_same_path_is_not_approved() {
    for (target, purpose, output) in [
        ("pdf", "pdf-subset", "build/pdf/book.pdf"),
        ("html", "html-bundle", "build/html/index.html"),
        ("epub", "epub-bundle", "build/epub/book.epub"),
    ] {
        let mut f = Fixture::new();
        fs::write(f.root.join(FONT), "a different edition").unwrap();
        f.digest = crate::sha256::file_hex(&f.root.join(FONT)).unwrap();
        f.set_golem(&f.plan(&[(target, purpose)], false), output, "");
        let err = f
            .build(Some(target), |_| {
                panic!("changed font must not fetch permission")
            })
            .unwrap_err();
        assert!(err.contains("SHA-256"));
        assert!(!f.approved());
        assert!(!f.root.join(output).exists());
    }
}

#[test]
fn adr0178_i4_a3_change_after_approval_leaves_the_previous_artifact() {
    for mutate in [
        "printf 'different' > fonts/Body.ttf",
        "printf 'different' > fonts/OFL.txt",
        "printf 'different' > style.toml",
        "printf 'different' > manifest.toml",
    ] {
        let f = Fixture::new();
        let output = Path::new("build/pdf/book.pdf");
        f.set_golem(
            &f.plan(&[("pdf", "pdf-subset")], true),
            output.to_str().unwrap(),
            mutate,
        );
        let old = f.root.join(output);
        fs::create_dir_all(old.parent().unwrap()).unwrap();
        fs::write(&old, "previous output").unwrap();
        let old_digest = crate::sha256::file_hex(&old).unwrap();
        let err = f
            .build(Some("pdf"), |_| {
                Ok(f.report(
                    "pdf",
                    "embedded",
                    "none",
                    json!({
                        "status":"enabled"
                    }),
                    vec![],
                ))
            })
            .unwrap_err();
        assert!(err.contains("変更") || err.contains("SHA-256"), "{err}");
        assert!(f.approved());
        assert_eq!(crate::sha256::file_hex(&old).unwrap(), old_digest);
    }
}

#[test]
fn adr0178_i1_generic_output_does_not_query_ktav() {
    let f = Fixture::new();
    let output = "build/html/index.html";
    let plan = json!({ "type":"font-plan", "version":1, "planId":"plan-1", "targets":["html"], "fonts":[] });
    fs::remove_file(f.root.join(".aleph/font-approvals.json")).unwrap();
    f.set_golem(&plan, output, "");
    assert_eq!(
        f.build(Some("html"), |_| panic!("generic output has no fonts"))
            .unwrap()
            .code,
        0
    );
    assert!(f.root.join(output).is_file());
}

#[test]
fn adr0178_i2_i3_a3_a_project_without_an_explicit_selection_cannot_build() {
    let f = Fixture::new();
    let output = "build/pdf/book.pdf";
    fs::remove_file(f.root.join(".aleph/font-approvals.json")).unwrap();
    f.set_golem(&f.plan(&[("pdf", "pdf-subset")], false), output, "");
    let err = f
        .build(Some("pdf"), |_| {
            Ok(f.report(
                "pdf",
                "embedded",
                "none",
                json!({"status": "enabled"}),
                vec![],
            ))
        })
        .unwrap_err();
    assert!(err.contains(FONT) && err.contains("確認"));
    assert!(!f.approved());
    assert!(!f.root.join(output).exists());
}

#[test]
fn adr0178_i2_i3_a3_the_required_document_must_be_the_document_planned_by_golem() {
    let f = Fixture::new();
    let output = "build/epub/book.epub";
    f.set_golem(&f.plan(&[("epub", "epub-bundle")], true), output, "");
    let result =
        f.build(Some("epub"), |_| {
            Ok(f.report("epub", "bundled", "required", json!({"status":"enabled"}), vec![json!({
            "path": "OFL.txt", "sha256": crate::sha256::hex(b"other license"), "required": true,
        })]))
        });
    assert!(result.is_err());
    assert!(!f.approved());
    assert!(!f.root.join(output).exists());
}

#[test]
fn adr0178_i3_i4_the_current_build_only_publishes_listed_regular_files() {
    let f = Fixture::new();
    let output = "build/pdf/book.pdf";
    // moved and not made by the script: the ln of Git for Windows copies the target
    let link = f.dir.path().join("link");
    testkit::symlink("../../../outside.pdf", &link);
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        output,
        &format!(
            r#"mkdir -p "$stage/build/pdf"; mv {} "$stage/build/pdf/unlisted.pdf""#,
            testkit::quoted(&link)
        ),
    );
    let err = f
        .build(Some("pdf"), |_| {
            Ok(f.report(
                "pdf",
                "embedded",
                "none",
                json!({"status":"enabled"}),
                vec![],
            ))
        })
        .unwrap_err();
    assert!(!link.is_symlink(), "the script did not move the link");
    assert!(err.contains("unlisted.pdf"), "{err}");
    assert!(!f.root.join(output).exists());
}

#[test]
fn adr0178_i1_a_text_target_cannot_bypass_a_mixed_build() {
    let f = Fixture::new();
    let mut plan = f.plan(&[("pdf", "pdf-subset")], false);
    plan["targets"] = json!(["text", "pdf"]);
    f.set_golem(&plan, "build/pdf/book.pdf", "");
    let args = ["build", "--target=text", "--target", "pdf"].map(str::to_owned);
    let error = build(
        &f.golem,
        &f.root,
        &f.locks(),
        &args,
        &mut |_| Err("ktav が使えません".into()),
        &mut |_| None,
    )
    .unwrap_err();
    assert!(error.contains("pdf") && error.contains(FONT) && error.contains("ktav"));
    assert!(!f.approved());
    assert!(!f.root.join("build").exists());
}

#[test]
fn adr0178_i2_old_golem_explains_why_protected_builds_need_an_update() {
    let f = Fixture::new();
    testkit::fake_tool(
        f.dir.path(),
        "golem",
        "printf '%s\\n' 'Invalid option --font-approval' >&2\nexit 1\n",
    );
    let error = f.build(Some("pdf"), |_| unreachable!()).unwrap_err();
    assert!(error.contains("対応版") && error.contains("--font-approval"));
    assert!(!f.root.join("build").exists());
}

#[test]
fn adr0178_i3_the_user_selects_an_exact_ktav_review_candidate() {
    let f = Fixture::new();
    let output = "build/pdf/book.pdf";
    f.set_golem(&f.plan(&[("pdf", "pdf-subset")], false), output, "");
    let record = f.root.join(".aleph/font-approvals.json");
    fs::remove_file(&record).unwrap();
    let catalog = || {
        Ok(json!([
            { "id": FONT_ID, "family": "Example", "style": "Regular", "source": "Catalog", "face": 0,
              "sha256": f.digest, "available": true, "license_kind": "OFL-1.1", "licenses": [] },
            { "id": "wrong-face", "family": "Example", "style": "Regular", "source": "Catalog", "face": 1,
              "sha256": f.digest, "available": true, "license_kind": "OFL-1.1", "licenses": [] },
            { "id": "wrong-digest", "family": "Example", "style": "Regular", "source": "Catalog", "face": 0,
              "sha256": "replacement", "available": true, "license_kind": "OFL-1.1", "licenses": [] }
        ]))
    };
    let args = ["build", "--target", "pdf"].map(str::to_owned);
    let ktav = |args: &[String]| match args[0].as_str() {
        "search" => catalog(),
        "license" if args[1] == "permission" => Ok(json!([])),
        "license" => Ok(f.report(
            "pdf",
            "embedded",
            "none",
            json!({"status": "enabled"}),
            vec![],
        )),
        _ => unreachable!(),
    };
    let review = super::review(&f.golem, &f.root, &args, false, ktav, || false).unwrap();
    let [review] = review.as_slice() else {
        panic!("expected the one reviewed font")
    };
    let [candidate] = review.candidates.as_slice() else {
        panic!("expected the one matching candidate")
    };
    assert_eq!(candidate.id, FONT_ID);
    assert_eq!(review.selected, None);
    assert!(!record.exists());
    assert!(!f.approved());

    let mut choice = super::Choice {
        path: FONT.into(),
        face: 0,
        sha256: f.digest.clone(),
        id: "wrong-face".into(),
    };
    let lookup = |id: &str| {
        Ok(catalog()?
            .as_array()
            .unwrap()
            .iter()
            .find(|candidate| candidate["id"] == id)
            .unwrap()
            .clone())
    };
    assert!(super::remember(
        &f.golem,
        &f.root,
        &f.locks(),
        &args,
        vec![choice.clone()],
        lookup
    )
    .is_err());
    assert!(!record.exists());
    choice.id = FONT_ID.into();
    super::remember(&f.golem, &f.root, &f.locks(), &args, vec![choice], lookup).unwrap();
    assert_eq!(
        super::review(&f.golem, &f.root, &args, false, ktav, || false).unwrap()[0]
            .selected
            .as_deref(),
        Some(FONT_ID)
    );
    assert!(!f.approved());
}

#[test]
fn adr0179_i1_a3_portable_permission_needs_no_locally_resolvable_edition() {
    let f = Fixture::new();
    fs::remove_file(f.root.join(".aleph/font-approvals.json")).unwrap();
    let output = "build/pdf/book.pdf";
    f.set_golem(&f.plan(&[("pdf", "pdf-subset")], false), output, "");
    let mut checked = 0;
    let result = f
        .build(Some("pdf"), |args| {
            checked += 1;
            for (name, value) in [
                ("--project", f.root.to_str().unwrap()),
                ("--font-path", FONT),
                ("--face", "0"),
                ("--sha256", &f.digest),
            ] {
                assert!(args
                    .windows(2)
                    .any(|pair| pair[0] == name && pair[1] == value));
            }
            assert!(!args.iter().any(|arg| arg == FONT_ID));
            Ok(manual_report(
                &f,
                "pdf",
                "embedded",
                Some("permission-original"),
                &[],
            ))
        })
        .unwrap();
    assert_eq!(checked, 2);
    assert_eq!(result.code, 0);
    assert!(result.stdout.contains("pdf-subset"));
    assert!(f.root.join(output).is_file());
}

#[test]
fn adr0179_i2_i3_a4_revocation_or_document_mismatch_preserves_previous_output() {
    for revoke in [false, true] {
        let f = Fixture::new();
        let output = "build/html/index.html";
        f.set_golem(&f.plan(&[("html", "html-bundle")], true), output, "");
        let old = f.root.join(output);
        fs::create_dir_all(old.parent().unwrap()).unwrap();
        fs::write(&old, "previous output").unwrap();
        let mut checked = 0;
        let error = f
            .build(Some("html"), |_| {
                checked += 1;
                let path = if revoke {
                    LICENSE
                } else {
                    "fonts/wrong/OFL.txt"
                };
                let docs = [json!({"path": path, "sha256": f.license_digest, "required": true})];
                Ok(manual_report(
                    &f,
                    "html",
                    "bundled",
                    (checked == 1).then_some("portable-permission"),
                    &docs,
                ))
            })
            .unwrap_err();
        assert!(
            error.contains(if revoke { "許可" } else { "文書" }),
            "{error}"
        );
        assert_eq!(f.approved(), revoke);
        assert_eq!(fs::read_to_string(old).unwrap(), "previous output");
    }
}

fn manual_report(
    f: &Fixture,
    format: &str,
    usage: &str,
    grant: Option<&str>,
    documents: &[serde_json::Value],
) -> serde_json::Value {
    let (status, selection) = match grant {
        None => (
            "review",
            json!({"status": "disabled", "reason": "embedded_license_unverified"}),
        ),
        Some(_) => (
            if documents.is_empty() {
                "none"
            } else {
                "required"
            },
            json!({"status": "enabled"}),
        ),
    };
    let mut result = f.report(format, usage, status, selection, documents.to_vec());
    result["fonts"][0]["id"] = json!("project:portable");
    result["fonts"][0]["path"] = json!(FONT);
    result["fonts"][0]["manual_permission_id"] = json!(grant);
    result["fonts"][0]["manual_confirmation_eligible"] = json!(true);
    result
}

#[test]
fn adr0179_i4_native_add_requires_the_current_plan_and_a_nonblank_basis() {
    let f = Fixture::new();
    let args = ["build", "--target", "pdf"].map(str::to_owned);
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], true),
        "build/pdf/book.pdf",
        "",
    );
    let input = |basis: &str| permission_input(&f, "pdf-subset", basis, None);
    let add = |basis: &str, ktav: &mut dyn FnMut(&[String]) -> Added| {
        super::add_permissions(
            &f.golem,
            &f.root,
            &f.locks(),
            &args,
            vec![super::PermissionInput {
                documents: vec![LICENSE.into()],
                ..input(basis)
            }],
            ktav,
        )
    };
    assert!(add("  ", &mut |_| panic!("empty basis must not reach ktav")).is_err());
    add("- published conditions", &mut |request| {
        assert_eq!(&request[..3], ["license", "permission", "add"]);
        assert!(request
            .iter()
            .any(|arg| arg == "--basis=- published conditions"));
        assert!(request
            .windows(2)
            .any(|pair| pair[0] == "--document" && pair[1] == LICENSE));
        assert!(request
            .windows(2)
            .any(|pair| pair[0] == "--purpose" && pair[1] == "pdf-subset"));
        Ok(json!({}))
    })
    .unwrap();
    fs::write(f.root.join(FONT), "changed after review").unwrap();
    assert!(add("confirmed", &mut |_| panic!(
        "changed font must not reach ktav"
    ))
    .is_err());
}

#[test]
fn adr0179_i4_portable_review_can_open_without_enumerating_system_fonts() {
    let f = Fixture::new();
    let args = ["build", "--target", "pdf"].map(str::to_owned);
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/pdf/book.pdf",
        "",
    );
    let review = super::review(
        &f.golem,
        &f.root,
        &args,
        false,
        |request| match request.get(..2) {
            Some([one, two]) if one == "license" && two == "permission" => Ok(json!([])),
            Some([one, two]) if one == "license" && two == "check" => {
                Ok(manual_report(&f, "pdf", "embedded", None, &[]))
            }
            _ => panic!("portable permission should be offered before requesting system fonts"),
        },
        || false,
    )
    .unwrap();
    assert_eq!(review[0].selected.as_deref(), Some(FONT_ID));
    assert_eq!(review[0].uses[0].state, super::UseState::Eligible);
}

#[test]
fn adr0179_i4_an_explicit_edition_search_is_still_available_with_portable_permissions() {
    let f = Fixture::new();
    let args = ["build", "--target", "pdf"].map(str::to_owned);
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/pdf/book.pdf",
        "",
    );
    let mut searched = false;
    let review = super::review(
        &f.golem,
        &f.root,
        &args,
        true,
        |request| match request.get(..2) {
            Some([one, two]) if one == "license" && two == "permission" => Ok(json!([])),
            Some([one, two]) if one == "license" && two == "check" => {
                Ok(manual_report(&f, "pdf", "embedded", None, &[]))
            }
            _ if request == ["search"] => {
                searched = true;
                Ok(json!([]))
            }
            _ => panic!("unexpected operation {request:?}"),
        },
        || false,
    )
    .unwrap();
    assert!(searched);
    assert_eq!(review[0].selected.as_deref(), Some(FONT_ID));
}

fn adr0275_rows(f: &Fixture) -> serde_json::Value {
    json!([
        { "id": "local:null", "family": "Example", "style": "Regular", "source": null, "face": 0,
          "sha256": f.digest, "available": true, "license_kind": null, "licenses": [] },
        { "id": "local:missing", "family": "Example", "style": "Regular", "face": 0,
          "sha256": f.digest, "available": true, "license_kind": null, "licenses": [] },
        { "id": "local:unavailable", "family": "Example", "style": "Regular", "source": null, "face": 0,
          "sha256": f.digest, "available": false, "license_kind": null, "licenses": [] },
        { "id": "local:other", "family": "Example", "style": "Regular", "source": null, "face": 0,
          "sha256": "replacement", "available": true, "license_kind": null, "licenses": [] }
    ])
}

fn adr0275_ktav(
    f: &Fixture,
    rows: serde_json::Value,
) -> impl FnMut(&[String]) -> Result<serde_json::Value, String> + '_ {
    move |args: &[String]| match args[0].as_str() {
        "search" => Ok(rows.clone()),
        "license" if args[1] == "permission" => Ok(json!([])),
        "license" => Ok(f.report(
            "pdf",
            "embedded",
            "none",
            json!({"status": "enabled"}),
            vec![],
        )),
        _ => unreachable!(),
    }
}

#[test]
fn adr0275_i1_a_candidate_without_a_source_is_listed() {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/pdf/book.pdf",
        "",
    );
    fs::remove_file(f.root.join(".aleph/font-approvals.json")).unwrap();
    let args = ["build", "--target", "pdf"].map(str::to_owned);

    let empty = super::review(
        &f.golem,
        &f.root,
        &args,
        true,
        adr0275_ktav(&f, json!([])),
        || false,
    )
    .unwrap();
    assert!(empty[0].candidates.is_empty());

    let review = super::review(
        &f.golem,
        &f.root,
        &args,
        true,
        adr0275_ktav(&f, adr0275_rows(&f)),
        || false,
    )
    .unwrap();
    let ids: Vec<_> = review[0]
        .candidates
        .iter()
        .map(|candidate| candidate.id.as_str())
        .collect();
    assert_eq!(ids, ["local:null", "local:missing"]);
}

#[test]
fn adr0275_i2_a_candidate_without_a_source_can_be_remembered() {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/pdf/book.pdf",
        "",
    );
    let record = f.root.join(".aleph/font-approvals.json");
    fs::remove_file(&record).unwrap();
    let args = ["build", "--target", "pdf"].map(str::to_owned);
    let choice = super::Choice {
        path: FONT.into(),
        face: 0,
        sha256: f.digest.clone(),
        id: "local:null".into(),
    };
    let lookup = |id: &str| {
        Ok(adr0275_rows(&f)
            .as_array()
            .unwrap()
            .iter()
            .find(|candidate| candidate["id"] == id)
            .unwrap()
            .clone())
    };
    super::remember(&f.golem, &f.root, &f.locks(), &args, vec![choice], lookup).unwrap();
    assert_eq!(
        super::review(
            &f.golem,
            &f.root,
            &args,
            false,
            adr0275_ktav(&f, json!([])),
            || false
        )
        .unwrap()[0]
            .selected
            .as_deref(),
        Some("local:null")
    );
}

#[test]
fn adr0189_i3_an_empty_permission_id_asks_for_a_report() {
    let error = super::revoke_permission(Path::new("/"), "", |_| unreachable!()).unwrap_err();
    assert!(error.contains(crate::messages::INTERNAL_REPORT), "{error}");
}

#[test]
fn adr0189_i2_a_project_that_cannot_be_opened_puts_the_os_text_after_alephs() {
    let error = super::review(
        Path::new("/nonexistent/golem"),
        Path::new("/nonexistent/project"),
        &["build".to_owned()],
        false,
        |_| unreachable!(),
        || false,
    )
    .err()
    .unwrap();
    assert!(
        error.starts_with("error[A09005]: プロジェクト /nonexistent/project を開けませんでした。"),
        "{error}"
    );
    assert!(error.ends_with('）'), "{error}");
}

// ADR 0238, ADR 0242: the layout map of Golem root ADR 0663 is asked for as given, and takes no value
#[test]
fn the_source_map_option_goes_to_golem() {
    let args = ["build", "--target", "pdf", "--source-map"].map(str::to_owned);
    assert_eq!(
        super::build_args(&args).unwrap().args,
        [
            "build",
            "--format",
            "json",
            "--target",
            "pdf",
            "--source-map"
        ]
    );
    let valued = ["build", "--source-map=yes"].map(str::to_owned);
    assert!(super::build_args(&valued).is_err());
}

#[test]
fn adr0245_i2_galley_options_go_to_golem() {
    let plain = ["build", "--target", "pdf", "--galley"].map(str::to_owned);
    assert_eq!(
        super::build_args(&plain).unwrap().args,
        ["build", "--format", "json", "--target", "pdf", "--galley"]
    );
    let with_redlines = [
        "build",
        "--target",
        "pdf",
        "--galley",
        "--show-redlines",
        "--galley-redlines",
        "/tmp/redlines.json",
    ]
    .map(str::to_owned);
    assert_eq!(
        super::build_args(&with_redlines).unwrap().args,
        [
            "build",
            "--format",
            "json",
            "--target",
            "pdf",
            "--galley",
            "--show-redlines",
            "--galley-redlines",
            "/tmp/redlines.json",
        ]
    );
    let bad_galley = ["build", "--galley=yes"].map(str::to_owned);
    assert!(super::build_args(&bad_galley).is_err());
    let missing_file = ["build", "--galley", "--galley-redlines"].map(str::to_owned);
    assert!(super::build_args(&missing_file).is_err());
}

#[test]
fn adr0296_i4_spdx_licenses_and_document_free_cc0_pass() {
    let f = Fixture::new();
    let html_out = "build/html/index.html";
    f.set_golem(&f.plan(&[("html", "html-bundle")], false), html_out, "");
    f.build(Some("html"), |args| {
        assert!(
            args.windows(2).any(|w| w == ["--font-use", "bundled"]),
            "{args:?}"
        );
        Ok(f.report(
            "html",
            "bundled",
            "none",
            json!({
                "status": "enabled",
                "license_kind": "CC0-1.0",
            }),
            vec![],
        ))
    })
    .unwrap();
    assert!(f.approved());
    assert!(f.root.join(html_out).exists());

    let f_pdf = Fixture::new();
    let pdf_out = "build/pdf/book.pdf";
    f_pdf.set_golem(&f_pdf.plan(&[("pdf", "pdf-subset")], true), pdf_out, "");
    f_pdf
        .build(Some("pdf"), |args| {
            assert!(
                args.windows(2).any(|w| w == ["--font-use", "embedded"]),
                "{args:?}"
            );
            Ok(f_pdf.report(
                "pdf",
                "embedded",
                "required",
                json!({
                    "status": "enabled",
                    "license_kind": "CC-BY-ND-4.0",
                }),
                vec![json!({
                    "path": LICENSE,
                    "sha256": f_pdf.license_digest,
                    "required": true,
                })],
            ))
        })
        .unwrap();
    assert!(f_pdf.approved());
    assert!(f_pdf.root.join(pdf_out).exists());
}

#[test]
fn missing_plan_summarizes_json_diagnostics_instead_of_dumping_raw_json() {
    let out = crate::process::Out {
        code: 0,
        stdout: String::new(),
        stderr: json!([
            { "code": "G07167", "severity": "warning", "message": "overfull 1" },
            { "code": "G07167", "severity": "warning", "message": "overfull 2" },
            { "code": "G08802", "severity": "warning", "message": "math overflow" }
        ])
        .to_string(),
    };
    let message = super::missing_plan(&out);
    assert!(message.contains("診断 3 件"), "{message}");
    assert!(message.contains("G07167, G08802"), "{message}");
    assert!(!message.contains("overfull 1"), "{message}");
}

fn refused(message: &str) -> crate::process::Out {
    crate::process::Out {
        code: 1,
        stdout: String::new(),
        stderr: json!([
            { "code": "G08004", "severity": "error", "message": message },
            { "code": "G03120", "severity": "notice", "message": "段落の区切り方" }
        ])
        .to_string(),
    }
}

/// docs/adr/0365 A4: Golem stops at such a font before its plan.
#[test]
fn a_font_that_forbids_embedding_gives_its_reason_and_the_next_step() {
    for (bits, why) in [
        (
            "0x0002",
            "error[A09021]: フォントの設定が、この出力への埋め込みか同梱を禁じています",
        ),
        (
            "0x0100",
            "error[A09022]: フォントの設定が、使う文字だけの埋め込みを禁じています",
        ),
        (
            "0x0200",
            "error[A09023]: フォントの設定が、輪郭の埋め込みを禁じています",
        ),
        (
            "0x0102",
            "error[A09021]: フォントの設定が、この出力への埋め込みか同梱を禁じています",
        ),
        (
            "0x0108",
            "error[A09022]: フォントの設定が、使う文字だけの埋め込みを禁じています",
        ),
    ] {
        let out = refused(&format!(
            "ライセンスが埋め込みを禁じているフォントです（fsType {bits}）: fonts/A: b.otf"
        ));
        let expected = format!(
            "error[A09039]: フォント「fonts/A: b.otf」: {why}。別の書体に替えるか、この出力に使える版を配布元に求めてください（G08004: fsType {bits}）"
        );
        assert_eq!(super::missing_plan(&out), expected);
        let shown: Vec<serde_json::Value> =
            serde_json::from_str(&super::explain_refusals(out).stderr).unwrap();
        assert_eq!(shown[0]["message"], expected);
        assert_eq!(shown[1]["message"], "段落の区切り方");
    }
    let web = refused("ライセンスが埋め込みを禁じているフォントです: fonts/a.woff2");
    assert!(super::missing_plan(&web).ends_with("求めてください（G08004）"));
}

#[test]
fn an_error_before_the_plan_does_not_ask_for_another_golem() {
    let out = crate::process::Out {
        code: 1,
        stdout: String::new(),
        stderr: json!([{ "code": "G01001", "severity": "error", "message": "x" }]).to_string(),
    };
    let message = super::missing_plan(&out);
    assert!(
        message.contains("「問題」のエラーを直してから"),
        "{message}"
    );
    assert!(!message.contains("対応版"), "{message}");
}

#[test]
fn galley_build_allows_galley_output_under_pdf_target_only_with_galley_flag() {
    let f = Fixture::new();
    let galley_out = "build/galley/book.pdf";
    f.set_golem(&f.plan(&[("pdf", "pdf-subset")], true), galley_out, "");
    let args = vec![
        "build".to_owned(),
        "--galley".to_owned(),
        "--profile".to_owned(),
        "dev".to_owned(),
    ];
    let mut license = |_: &[String]| {
        Ok(f.report(
            "pdf",
            "embedded",
            "none",
            json!({ "status": "enabled", "license_kind": "OFL-1.1" }),
            vec![],
        ))
    };
    build(
        &f.golem,
        &f.root,
        &f.locks(),
        &args,
        &mut license,
        &mut |_| None,
    )
    .unwrap();
    assert!(f.approved());
    assert!(f.root.join(galley_out).exists());

    let f_plain = Fixture::new();
    f_plain.set_golem(
        &f_plain.plan(&[("pdf", "pdf-subset")], true),
        galley_out,
        "",
    );
    let err = f_plain
        .build(Some("pdf"), |_| {
            Ok(f_plain.report(
                "pdf",
                "embedded",
                "none",
                json!({ "status": "enabled", "license_kind": "OFL-1.1" }),
                vec![],
            ))
        })
        .unwrap_err();
    assert!(err.contains(galley_out), "{err}");
    assert!(!f_plain.root.join(galley_out).exists());
}

const EVIDENCE: &str = "fonts/LICENSE-project.txt";

fn adr0320_fixture(mutate: &str) -> (Fixture, String) {
    let f = Fixture::new();
    let output = "build/pdf/book.pdf";
    fs::write(f.root.join(EVIDENCE), b"project license").unwrap();
    f.set_golem(&f.plan(&[("pdf", "pdf-subset")], false), output, mutate);
    fs::remove_file(f.root.join(".aleph/font-approvals.json")).unwrap();
    let old = f.root.join(output);
    fs::create_dir_all(old.parent().unwrap()).unwrap();
    fs::write(&old, "previous output").unwrap();
    let evidence = crate::sha256::file_hex(&f.root.join(EVIDENCE)).unwrap();
    (f, evidence)
}

fn adr0320_report(
    f: &Fixture,
    id: &str,
    evidence: serde_json::Value,
    grant: Option<&str>,
) -> serde_json::Value {
    let mut result = f.report(
        "pdf",
        "embedded",
        "none",
        json!({"status": "enabled"}),
        vec![],
    );
    let font = &mut result["fonts"][0];
    font["id"] = json!(id);
    font["path"] = json!(FONT);
    font["selection_basis"] = json!("project_document");
    font["evidence_documents"] = evidence;
    if let Some(grant) = grant {
        font["manual_permission_id"] = json!(grant);
        font["manual_confirmation_eligible"] = json!(true);
    }
    result
}

fn adr0320_unselected(err: &str) {
    assert!(
        err.contains("版が決まっていません") && err.contains("出力フォントを確認"),
        "{err}"
    );
}

#[test]
fn adr0320_i1_a_project_document_verdict_builds_without_a_selection() {
    let (f, digest) = adr0320_fixture("");
    let evidence = json!([{ "path": EVIDENCE, "sha256": digest, "role": "license" }]);
    let result = f
        .build(Some("pdf"), |_| {
            Ok(adr0320_report(&f, "project:a", evidence.clone(), None))
        })
        .unwrap();
    assert_eq!(result.code, 0);
    assert!(f.approved());
    assert_eq!(
        fs::read_to_string(f.root.join("build/pdf/book.pdf")).unwrap(),
        "new output"
    );
}

#[test]
fn adr0320_i1_a_verdict_without_usable_evidence_needs_a_selection() {
    for evidence in [
        json!([]),
        json!([{ "path": EVIDENCE, "sha256": "", "role": "license" }]),
        json!([{ "path": "../LICENSE-project.txt", "sha256": "0".repeat(64), "role": "license" }]),
        json!([{ "path": "/etc/LICENSE-project.txt", "sha256": "0".repeat(64), "role": "license" }]),
    ] {
        let (f, _) = adr0320_fixture("");
        let err = f
            .build(Some("pdf"), |_| {
                Ok(adr0320_report(&f, "project:a", evidence.clone(), None))
            })
            .unwrap_err();
        adr0320_unselected(&err);
        assert!(!f.approved());
        assert_eq!(
            fs::read_to_string(f.root.join("build/pdf/book.pdf")).unwrap(),
            "previous output"
        );
    }
}

#[test]
fn adr0320_i1_a_verdict_for_another_path_needs_a_selection() {
    let (f, digest) = adr0320_fixture("");
    let evidence = json!([{ "path": EVIDENCE, "sha256": digest, "role": "license" }]);
    let err = f
        .build(Some("pdf"), |_| {
            let mut report = adr0320_report(&f, "project:a", evidence.clone(), None);
            report["fonts"][0]["path"] = json!("fonts/Other.ttf");
            Ok(report)
        })
        .unwrap_err();
    adr0320_unselected(&err);
    assert!(!f.approved());
}

#[test]
fn adr0320_i1_i3_a_non_project_id_needs_a_selection() {
    let (f, digest) = adr0320_fixture("");
    let evidence = json!([{ "path": EVIDENCE, "sha256": digest, "role": "license" }]);
    let err = f
        .build(Some("pdf"), |_| {
            Ok(adr0320_report(&f, "system:a", evidence.clone(), None))
        })
        .unwrap_err();
    adr0320_unselected(&err);
    assert!(!f.approved());
}

#[test]
fn adr0320_i2_evidence_changed_before_approval_blocks_the_build() {
    let (f, _) = adr0320_fixture("");
    let evidence = json!([{ "path": EVIDENCE, "sha256": "0".repeat(64), "role": "license" }]);
    let err = f
        .build(Some("pdf"), |_| {
            Ok(adr0320_report(&f, "project:a", evidence.clone(), None))
        })
        .unwrap_err();
    assert!(err.contains(EVIDENCE) && err.contains("SHA-256"), "{err}");
    assert!(!f.approved());
    assert_eq!(
        fs::read_to_string(f.root.join("build/pdf/book.pdf")).unwrap(),
        "previous output"
    );
}

#[test]
fn adr0320_i2_evidence_changed_before_publication_keeps_the_previous_output() {
    let (f, digest) = adr0320_fixture(&format!("printf 'tampered' > {EVIDENCE}"));
    let evidence = json!([{ "path": EVIDENCE, "sha256": digest, "role": "license" }]);
    let err = f
        .build(Some("pdf"), |_| {
            Ok(adr0320_report(&f, "project:a", evidence.clone(), None))
        })
        .unwrap_err();
    assert!(err.contains(EVIDENCE) && err.contains("SHA-256"), "{err}");
    assert!(f.approved());
    assert_eq!(
        fs::read_to_string(f.root.join("build/pdf/book.pdf")).unwrap(),
        "previous output"
    );
}

#[test]
fn adr0320_i3_a_manual_permission_is_checked_as_a_manual_permission() {
    let (f, digest) = adr0320_fixture("");
    let evidence = json!([{ "path": EVIDENCE, "sha256": digest, "role": "license" }]);
    let result = f
        .build(Some("pdf"), |_| {
            Ok(adr0320_report(
                &f,
                "project:a",
                evidence.clone(),
                Some("portable-permission"),
            ))
        })
        .unwrap();
    assert!(result.stdout.contains("個別許可"), "{}", result.stdout);
    let (f, digest) = adr0320_fixture("");
    let evidence = json!([{ "path": EVIDENCE, "sha256": digest, "role": "license" }]);
    let err = f
        .build(Some("pdf"), |_| {
            Ok(adr0320_report(&f, "project:a", evidence.clone(), Some("")))
        })
        .unwrap_err();
    assert!(err.contains("個別許可"), "{err}");
    assert!(!f.approved());
}

const SHARED_FONT: &str = "import-7777:0";

/// The configurations of a shared library that cannot be used, with their folders.
fn adr0329_unusable(dir: &Path) -> [(&'static str, serde_json::Value); 3] {
    let file = dir.join("library-file");
    fs::write(&file, "not a directory").unwrap();
    [
        ("unset", json!({})),
        (
            "missing",
            json!({ "libraryDir": dir.join("no-such-library") }),
        ),
        ("file", json!({ "libraryDir": file })),
    ]
}

/// The ktav call of `output_font_ktav` for `config`, with a fake ktav.
fn adr0329_ktav(
    f: &Fixture,
    config: &serde_json::Value,
    args: &[String],
) -> Result<serde_json::Value, String> {
    let dir = f.dir.path();
    let reach =
        crate::guard::Reach::new(config, &dir.join("config"), &dir.join("project/cache"), &[]);
    let shared = crate::shared_for_output(config, &reach)?;
    let catalog = crate::ktav_library::KtavCatalog::Custom {
        path: dir.join("catalog"),
    };
    crate::ktav_library::run_for_output(
        shared,
        &testkit::fake_tool_path(dir, "ktav"),
        &catalog,
        &f.root,
        args,
    )
}

/// A ktav that answers `license check` with `report` and knows no font of a shared library.
fn adr0329_set_ktav(f: &Fixture, report: &serde_json::Value) {
    testkit::fake_tool(
        f.dir.path(),
        "ktav",
        &format!(
            r#"printf '%s\n' "$*" >> {log}
case "$*" in
    *' show '*)
        printf '%s' '{{"code":"unknown_font","message":"Unknown imported font: {SHARED_FONT}"}}' >&2
        exit 1 ;;
esac
printf '%s\n' '{report}'
"#,
            log = testkit::quoted(&f.dir.path().join("ktav.log")),
        ),
    );
}

#[test]
fn adr0329_i1_an_unusable_shared_library_builds_like_an_unset_one() {
    let outcomes = [0, 1, 2].map(|case| {
        let (f, digest) = adr0320_fixture("");
        let evidence = json!([{ "path": EVIDENCE, "sha256": digest, "role": "license" }]);
        adr0329_set_ktav(&f, &adr0320_report(&f, "project:a", evidence, None));
        let (name, config) = &adr0329_unusable(f.dir.path())[case];
        let built = f
            .build(Some("pdf"), |args| adr0329_ktav(&f, config, args))
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        let calls = fs::read_to_string(f.dir.path().join("ktav.log")).unwrap();
        (
            built.code,
            built.stdout,
            fs::read_to_string(f.root.join("build/pdf/book.pdf")).unwrap(),
            calls.replace(f.dir.path().to_str().unwrap(), ""),
        )
    });
    assert_eq!(outcomes[0].0, 0);
    assert_eq!(outcomes[0].2, "new output");
    assert!(!outcomes[0].3.contains("--state-dir"), "{}", outcomes[0].3);
    assert_eq!(outcomes[1], outcomes[0], "missing");
    assert_eq!(outcomes[2], outcomes[0], "file");
}

#[test]
fn adr0329_i2_an_approved_shared_font_points_to_the_library_and_not_to_workspaces() {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/pdf/book.pdf",
        "",
    );
    fs::write(
        f.root.join(".aleph/font-approvals.json"),
        json!([{ "path": FONT, "face": 0, "sha256": f.digest, "id": SHARED_FONT }]).to_string(),
    )
    .unwrap();
    adr0329_set_ktav(
        &f,
        &f.report(
            "pdf",
            "embedded",
            "unknown",
            json!({ "status": "disabled", "reason": "license_unknown" }),
            vec![],
        ),
    );
    let args = ["build", "--format", "json", "--target", "pdf"].map(str::to_owned);
    let [unset, missing, file] = adr0329_unusable(f.dir.path());
    let error_of = |config: &serde_json::Value| {
        build(
            &f.golem,
            &f.root,
            &f.locks(),
            &args,
            &mut |args| adr0329_ktav(&f, config, args),
            &mut |id| {
                super::missing_shared_font(crate::guard::shared_library(config), id, |args| {
                    adr0329_ktav(&f, config, args)
                })
            },
        )
        .unwrap_err()
    };
    for (name, config) in [missing, file] {
        let error = error_of(&config);
        assert!(!error.contains("ワークスペース"), "{name}: {error}");
        assert!(
            error.contains("ライブラリの「管理」でフォルダを選びなおしてください"),
            "{name}: {error}"
        );
        assert!(
            error.contains(FONT) && error.contains(config["libraryDir"].as_str().unwrap()),
            "{name}: {error}"
        );
    }
    assert!(!error_of(&unset.1).contains("管理"));
    assert!(!f.approved());
    assert!(!f.root.join("build").exists());
}

// ADR 0329
#[test]
fn only_a_font_of_an_unusable_shared_library_is_reported_as_missing() {
    let tmp = tempfile::tempdir().unwrap();
    let gone = tmp.path().join("gone");
    let unknown = |id: &str| Err(format!("ktav（Unknown imported font: {id}）"));
    let ask = |shared: Option<&Path>, id: &str| {
        super::missing_shared_font(shared, id, |args| {
            assert_eq!(args, ["show", "--", id]);
            unknown(id)
        })
    };
    assert!(ask(Some(&gone), SHARED_FONT).is_some());
    assert!(ask(Some(tmp.path()), SHARED_FONT).is_none());
    assert!(ask(None, SHARED_FONT).is_none());
    assert!(ask(Some(&gone), "catalog:body").is_none());
    let found = super::missing_shared_font(Some(&gone), SHARED_FONT, |_| Ok(json!({})));
    assert!(found.is_none());
    let broken = super::missing_shared_font(Some(&gone), SHARED_FONT, |_| Err("broken".into()));
    assert!(broken.is_none());
}

/// A Golem that notes its arguments, then runs `answer`; and the arguments it was given.
fn adr0324_list(f: &Fixture, answer: &str) -> (crate::process::Out, String) {
    let noted = f.dir.path().join("args");
    testkit::fake_tool(
        f.dir.path(),
        "golem",
        &format!(
            "printf '%s\\n' \"$*\" > {}\n{answer}\n",
            testkit::quoted(&noted)
        ),
    );
    let args = ["build", "--list-targets", "--format", "json"].map(str::to_owned);
    let out = build(
        &f.golem,
        &f.root,
        &f.locks(),
        &args,
        &mut |_| panic!("the list needs no license"),
        &mut |_| panic!("the list has no missing font"),
    )
    .unwrap();
    (out, fs::read_to_string(noted).unwrap())
}

#[test]
fn adr0324_i2_the_target_list_comes_back_without_the_font_check() {
    let list = r#"{"version":1,"targets":[{"name":"pdf","default":"always"}]}"#;
    let (out, args) = adr0324_list(&Fixture::new(), &format!("printf '%s\\n' '{list}'"));
    assert_eq!((out.code, out.stdout.trim()), (0, list));
    assert_eq!(args, "build --list-targets --format json\n");
}

#[test]
fn adr0324_i3_a_golem_without_the_list_answers_with_its_code_and_text() {
    let (out, _) = adr0324_list(
        &Fixture::new(),
        "echo '未知のオプションです: --list-targets' >&2\nexit 2",
    );
    assert_eq!((out.code, out.stdout.as_str()), (2, ""));
    assert!(out.stderr.contains("--list-targets"));
}

/// Every file under `dir`, by its path from `dir`, with its SHA-256; a link with where it points.
fn snapshot(dir: &Path) -> BTreeMap<PathBuf, String> {
    fn walk(root: &Path, dir: &Path) -> Vec<(PathBuf, String)> {
        let Ok(entries) = fs::read_dir(dir) else {
            return Vec::new();
        };
        entries
            .flat_map(|entry| {
                let path = entry.unwrap().path();
                let name = path.strip_prefix(root).unwrap().to_owned();
                let kind = fs::symlink_metadata(&path).unwrap().file_type();
                if kind.is_symlink() {
                    vec![(
                        name,
                        format!("-> {}", fs::read_link(&path).unwrap().display()),
                    )]
                } else if kind.is_dir() {
                    walk(root, &path)
                } else {
                    vec![(name, crate::sha256::file_hex(&path).unwrap())]
                }
            })
            .collect()
    }
    walk(dir, dir).into_iter().collect()
}

#[test]
fn adr0332_i1_only_the_output_folders_of_the_planned_targets_are_replaced() {
    const PDF: (&str, &str) = ("pdf", "pdf-subset");
    const BUNKO: (&str, &str) = ("pdf:bunko", "pdf-subset");
    let new = crate::sha256::hex(b"new output");
    // the plan, what Golem writes, the files before, and those of them that stay
    type Row<'a> = (
        &'a [(&'a str, &'a str)],
        &'a [&'a str],
        &'a [&'a str],
        &'a [&'a str],
    );
    let rows: [Row; 5] = [
        (&[BUNKO], &["pdf-outputs/bunko/book.pdf"], &[], &[]),
        (
            &[BUNKO],
            &["pdf-outputs/bunko/book.pdf", "pdf-outputs/bunko/pages.json"],
            &["pdf/book.pdf", "pdf-outputs/shinsho/book.pdf"],
            &["pdf/book.pdf", "pdf-outputs/shinsho/book.pdf"],
        ),
        (
            &[BUNKO],
            &["pdf-outputs/bunko/book.pdf"],
            &["pdf-outputs/bunko/old/a.pdf", "pdf-outputs/bunko/old.pdf"],
            &[],
        ),
        (
            &[PDF, BUNKO],
            &["pdf/book.pdf", "pdf-outputs/bunko/book.pdf"],
            &[
                "pdf/old.pdf",
                "pdf-outputs/bunko/old.pdf",
                "pdf-outputs/shinsho/book.pdf",
            ],
            &["pdf-outputs/shinsho/book.pdf"],
        ),
        (
            &[PDF],
            &["pdf/book.pdf"],
            &["pdf/book.pdf", "pdf-outputs/bunko/book.pdf"],
            &["pdf-outputs/bunko/book.pdf"],
        ),
    ];
    for (targets, written, before, kept) in rows {
        let f = Fixture::new();
        let outputs = written
            .iter()
            .map(|path| format!("build/{path}"))
            .collect::<Vec<_>>();
        f.set_golem_files(
            &f.plan(targets, false),
            &outputs.iter().map(String::as_str).collect::<Vec<_>>(),
            "",
        );
        for path in before {
            f.write(&format!("build/{path}"), path);
        }
        let old = snapshot(&f.root.join("build"));
        let names = targets
            .iter()
            .map(|(target, _)| *target)
            .collect::<Vec<_>>();
        f.build_enabled(&names)
            .unwrap_or_else(|error| panic!("{written:?}: {error}"));
        let expected = kept
            .iter()
            .map(|path| (PathBuf::from(path), old[Path::new(path)].clone()))
            .chain(written.iter().map(|path| (path.into(), new.clone())))
            .collect::<BTreeMap<_, _>>();
        assert_eq!(snapshot(&f.root.join("build")), expected, "{written:?}");
    }
}

#[test]
fn adr0332_i1_a_galley_replaces_only_its_own_folder() {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/galley/book.pdf",
        "",
    );
    for path in [
        "pdf/book.pdf",
        "pdf-outputs/bunko/book.pdf",
        "galley/old.pdf",
    ] {
        f.write(&format!("build/{path}"), path);
    }
    let mut expected = snapshot(&f.root.join("build"));
    expected.remove(Path::new("galley/old.pdf"));
    expected.insert("galley/book.pdf".into(), crate::sha256::hex(b"new output"));
    let args = ["build", "--galley"].map(str::to_owned);
    build(
        &f.golem,
        &f.root,
        &f.locks(),
        &args,
        &mut |_| Ok(f.enabled_pdf()),
        &mut |_| None,
    )
    .unwrap();
    assert_eq!(snapshot(&f.root.join("build")), expected);
}

#[test]
fn adr0332_i2_a_file_outside_the_planned_output_folders_is_refused() {
    let reported = |path| {
        (
            vec!["build/pdf-outputs/bunko/book.pdf", path],
            String::new(),
        )
    };
    let unreported = |path: &str| {
        (
            vec!["build/pdf-outputs/bunko/book.pdf"],
            format!(
                "mkdir -p \"$(dirname \"$stage/{path}\")\"; printf 'stray' > \"$stage/{path}\""
            ),
        )
    };
    for path in [
        "build/pdf-outputs/shinsho/book.pdf",
        "build/pdf-outputs/book.pdf",
        "build/pdf:bunko/book.pdf",
        "build/pdf/book.pdf",
        "build/book.pdf",
    ] {
        // a folder of Windows has no name with a colon, so Golem can only report one there
        let cases = if cfg!(windows) && path.contains(':') {
            vec![reported(path)]
        } else {
            vec![reported(path), unreported(path)]
        };
        for (outputs, mutate) in cases {
            let f = Fixture::new();
            f.set_golem_files(
                &f.plan(&[("pdf:bunko", "pdf-subset")], false),
                &outputs,
                &mutate,
            );
            f.write("build/pdf-outputs/bunko/book.pdf", "previous");
            f.write("build/pdf-outputs/shinsho/book.pdf", "previous");
            let old = snapshot(&f.root.join("build"));
            let error = f.build_enabled(&["pdf:bunko"]).unwrap_err();
            assert!(
                error.contains("確かめた出力の形式と合いません"),
                "{path}: {error}"
            );
            assert_eq!(snapshot(&f.root.join("build")), old, "{path}");
        }
    }
}

#[test]
fn adr0332_i3_a_plan_without_the_requested_named_pdf_is_not_approved() {
    // the requested targets, and the planned ones
    type Row<'a> = (&'a [&'a str], &'a [(&'a str, &'a str)]);
    let rows: [Row; 2] = [
        (&["pdf:bunko"], &[]),
        (&["pdf", "pdf:bunko"], &[("pdf", "pdf-subset")]),
    ];
    for (requested, planned) in rows {
        let f = Fixture::new();
        f.set_golem(
            &f.plan(planned, false),
            "build/pdf-outputs/bunko/book.pdf",
            "",
        );
        f.write("build/pdf-outputs/bunko/book.pdf", "previous");
        let old = snapshot(&f.root.join("build"));
        let error = f.build_enabled(requested).unwrap_err();
        assert!(
            error.contains("pdf:bunko") && error.contains("対応版"),
            "{error}"
        );
        assert!(!f.approved());
        assert_eq!(snapshot(&f.root.join("build")), old);

        let args = std::iter::once("build")
            .chain(requested.iter().flat_map(|target| ["--target", target]))
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let Err(error) = super::review(
            &f.golem,
            &f.root,
            &args,
            false,
            |_| panic!("no font to ask about"),
            || false,
        ) else {
            panic!("the review must stop");
        };
        assert!(error.contains("pdf:bunko"), "{error}");
        assert!(!f.approved());
    }
}

#[test]
fn adr0332_i4_a_named_pdf_with_a_disabled_font_is_not_approved() {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf:bunko", "pdf-subset")], false),
        "build/pdf-outputs/bunko/book.pdf",
        "",
    );
    f.write("build/pdf-outputs/bunko/book.pdf", "previous");
    let old = snapshot(&f.root.join("build"));
    let error = f
        .build(Some("pdf:bunko"), |_| {
            Ok(f.report(
                "pdf",
                "embedded",
                "review",
                json!({ "status": "disabled", "reason": "embedded_license_unverified" }),
                vec![],
            ))
        })
        .unwrap_err();
    assert!(
        error.contains("pdf:bunko") && error.contains("embedded_license_unverified"),
        "{error}"
    );
    assert!(!f.approved());
    assert_eq!(snapshot(&f.root.join("build")), old);
}

#[test]
fn adr0332_i5_a_pdf_outputs_that_is_not_a_folder_is_refused() {
    for link in [false, true] {
        let f = Fixture::new();
        f.set_golem(
            &f.plan(&[("pdf:bunko", "pdf-subset")], false),
            "build/pdf-outputs/bunko/book.pdf",
            "",
        );
        f.write("build/pdf/book.pdf", "previous");
        let place = f.root.join("build/pdf-outputs");
        if link {
            let elsewhere = f.dir.path().join("elsewhere");
            fs::create_dir(&elsewhere).unwrap();
            testkit::symlink(&elsewhere, &place);
        } else {
            fs::write(&place, "a file").unwrap();
        }
        let old = snapshot(&f.root.join("build"));
        let error = f.build_enabled(&["pdf:bunko"]).unwrap_err();
        let named = Path::new("build").join("pdf-outputs");
        assert!(
            error.contains(named.to_str().unwrap()) && error.contains("フォルダでない"),
            "{error}"
        );
        assert_eq!(snapshot(&f.root.join("build")), old);
        assert_eq!(snapshot(&f.dir.path().join("elsewhere")), BTreeMap::new());
    }
}

#[test]
fn adr0330_i1_i5_a_preview_leaves_the_build_folder_and_returns_the_reported_files() {
    for built in [false, true] {
        let f = Fixture::new();
        f.set_golem_files(
            &f.plan(&[("pdf", "pdf-subset")], false),
            &["build/pdf/book.pdf", "build/pdf/parts/a.pdf"],
            "",
        );
        if built {
            f.write("build/pdf/book.pdf", "made with prod");
        }
        let before = snapshot(&f.root);
        let out = f
            .preview(PreviewTarget::Pdf, |_| Ok(f.enabled_pdf()))
            .unwrap();
        assert_eq!(out.code, 0);
        assert_eq!(snapshot(&f.root), before);
        assert_eq!(f.root.join("build").exists(), built);
        assert!(out.dir.is_absolute() && out.dir.starts_with(f.cache().canonicalize().unwrap()));
        assert!(out.dir.ends_with("pdf/build/pdf"), "{:?}", out.dir);
        assert_eq!(
            out.files,
            [PathBuf::from("book.pdf"), PathBuf::from("parts/a.pdf")]
        );
        assert_eq!(
            snapshot(&out.dir).into_keys().collect::<Vec<_>>(),
            out.files
        );
    }
}

#[test]
fn adr0330_i2_a_preview_takes_only_its_four_targets_and_two_profiles() {
    let target = |word: &str| serde_json::from_value::<PreviewTarget>(json!(word));
    let profile = |word: &str| serde_json::from_value::<PreviewProfile>(json!(word));
    for word in ["html", "text", "pdf:bunko", "PDF", "../pdf", ""] {
        assert!(target(word).is_err(), "{word}");
    }
    for word in ["release", "Dev", ""] {
        assert!(profile(word).is_err(), "{word}");
    }
    for word in ["pdf", "pdf-screen", "epub", "markdown"] {
        for level in ["dev", "prod"] {
            let f = Fixture::new();
            f.set_golem(
                &json!({ "type": "font-plan", "version": 1, "planId": "plan-1", "targets": [word], "fonts": [] }),
                &format!("build/{word}/book"),
                "",
            );
            preview(
                &f.golem,
                &f.root,
                &f.cache(),
                (target(word).unwrap(), profile(level).unwrap()),
                &mut |_| panic!("no font to ask about"),
                &mut |_| None,
            )
            .unwrap();
            let arguments = fs::read_to_string(f.dir.path().join("arguments")).unwrap();
            assert!(
                arguments.starts_with(&format!(
                    "build --format json --no-notices --profile {level} --target {word} --font-approval --staging-dir "
                )),
                "{arguments}"
            );
        }
    }
}

#[test]
fn adr0330_i5_a_plan_without_fonts_makes_a_preview_without_ktav() {
    let f = Fixture::new();
    fs::remove_file(f.root.join(".aleph/font-approvals.json")).unwrap();
    f.set_golem_files(
        &json!({ "type": "font-plan", "version": 1, "planId": "plan-1", "targets": ["markdown"], "fonts": [] }),
        &["build/markdown/a.md", "build/markdown/img/a.png"],
        "",
    );
    let out = f
        .preview(PreviewTarget::Markdown, |_| panic!("no font to ask about"))
        .unwrap();
    assert_eq!(
        out.files,
        [PathBuf::from("a.md"), PathBuf::from("img/a.png")]
    );
}

#[test]
fn adr0330_i1_i3_i5_a_refused_or_failed_preview_keeps_the_previous_one() {
    let disabled = |f: &Fixture| {
        f.report(
            "pdf",
            "embedded",
            "review",
            json!({ "status": "disabled", "reason": "embedded_license_unverified" }),
            vec![],
        )
    };
    // what Golem does after the approval, whether ktav enables the font, and the reason shown
    let rows = [
        ("", false, "「出力フォントを確認…」"),
        ("printf 'different' > fonts/Body.ttf", true, "SHA-256"),
        (
            r#"mkdir -p "$stage/build/pdf"; printf 'stray' > "$stage/build/pdf/stray.pdf""#,
            true,
            "stray.pdf",
        ),
        ("exit 3", true, ""),
    ];
    for (mutate, enabled, reason) in rows {
        let f = Fixture::new();
        let plan = f.plan(&[("pdf", "pdf-subset")], false);
        let answer = |enabled| {
            Ok(if enabled {
                f.enabled_pdf()
            } else {
                disabled(&f)
            })
        };
        f.write("build/pdf/book.pdf", "made with prod");
        let built = snapshot(&f.root.join("build"));
        f.set_golem(&plan, "build/pdf/first.pdf", "");
        f.preview(PreviewTarget::Pdf, |_| answer(true)).unwrap();
        let kept = f.previews();
        assert_eq!(kept.len(), 1);

        f.set_golem(&plan, "build/pdf/book.pdf", mutate);
        let second = f.preview(PreviewTarget::Pdf, |_| answer(enabled));
        if reason.is_empty() {
            let out = second.unwrap();
            assert_eq!((out.code, out.files), (3, vec![]));
        } else {
            // an ordinary build of the same input is refused for the same reason
            let error = second.unwrap_err();
            assert!(error.contains(reason), "{error}");
            fs::write(f.root.join(FONT), b"first font edition").unwrap();
            let ordinary = f.build(Some("pdf"), |_| answer(enabled)).unwrap_err();
            assert_eq!(ordinary, error);
        }
        assert_eq!(f.previews(), kept, "{mutate}");
        assert_eq!(snapshot(&f.root.join("build")), built, "{mutate}");
    }
}

#[test]
fn adr0330_i5_projects_and_targets_have_places_of_their_own() {
    let (a, b) = (Fixture::new(), Fixture::new());
    let cache = a.cache();
    let place = |f: &Fixture, target, word: &str| {
        f.set_golem(
            &json!({ "type": "font-plan", "version": 1, "planId": "plan-1", "targets": [word], "fonts": [] }),
            &format!("build/{word}/book"),
            "",
        );
        preview(
            &f.golem,
            &f.root,
            &cache,
            (target, PreviewProfile::Prod),
            &mut |_| unreachable!(),
            &mut |_| None,
        )
        .unwrap()
        .dir
    };
    let places = [
        place(&a, PreviewTarget::Pdf, "pdf"),
        place(&a, PreviewTarget::PdfScreen, "pdf-screen"),
        place(&b, PreviewTarget::Pdf, "pdf"),
    ];
    for dir in &places {
        assert!(dir.join("book").is_file(), "{dir:?}");
        assert_eq!(places.iter().filter(|other| *other == dir).count(), 1);
    }
    let project = crate::sha256::hex(
        a.root
            .canonicalize()
            .unwrap()
            .as_os_str()
            .as_encoded_bytes(),
    );
    assert_eq!(
        places[0],
        cache
            .canonicalize()
            .unwrap()
            .join("publication-preview")
            .join(project)
            .join("pdf/build/pdf")
    );
}

#[test]
fn adr0330_i7_a_build_of_every_target_accepts_markdown_in_the_plan() {
    let f = Fixture::new();
    let mut plan = f.plan(&[("pdf", "pdf-subset")], false);
    plan["targets"] = json!(["pdf", "markdown"]);
    f.set_golem_files(&plan, &["build/pdf/book.pdf", "build/markdown/a.md"], "");
    let out = f.build(None, |_| Ok(f.enabled_pdf())).unwrap();
    assert_eq!(out.code, 0);
    assert_eq!(
        snapshot(&f.root.join("build"))
            .into_keys()
            .collect::<Vec<_>>(),
        [
            PathBuf::from("markdown/a.md"),
            PathBuf::from("pdf/book.pdf")
        ]
    );
}

// macOS replaces the folder in one step, so it never sets one aside
#[cfg(windows)]
#[test]
fn adr0336_i7_a_build_starts_from_the_outputs_that_a_stopped_one_set_aside() {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/pdf/book.pdf",
        "",
    );
    f.write(".aleph-previous-build/html/index.html", "kept");
    f.build_enabled(&["pdf"]).unwrap();
    assert_eq!(
        snapshot(&f.root.join("build")),
        BTreeMap::from([
            ("html/index.html".into(), crate::sha256::hex(b"kept")),
            ("pdf/book.pdf".into(), crate::sha256::hex(b"new output")),
        ])
    );
    assert!(!f.root.join(".aleph-previous-build").exists());
}

// ADR 0334
#[test]
fn a_preview_names_its_folder_as_the_screen_does() {
    let f = Fixture::new();
    f.set_golem_files(
        &f.plan(&[("pdf", "pdf-subset")], false),
        &["build/pdf/parts/a.pdf"],
        "",
    );
    let out = f
        .preview(PreviewTarget::Pdf, |_| Ok(f.enabled_pdf()))
        .unwrap();
    let answer = serde_json::to_value(&out).unwrap();
    assert_eq!(answer["dir"], crate::web_path::shown(&out.dir).unwrap());
    assert_eq!(answer["files"], json!(["parts/a.pdf"]));
}

#[test]
fn adr0333_i2_an_ordinary_build_never_takes_the_options_of_the_trial() {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/pdf/book.pdf",
        "",
    );
    for target in ["pdf", "text"] {
        for option in ["--snapshot-stdin", "--no-output"] {
            let args = ["build", "--target", target, option].map(str::to_owned);
            let error = build(
                &f.golem,
                &f.root,
                &f.locks(),
                &args,
                &mut |_| panic!("Golem must not start"),
                &mut |_| None,
            )
            .unwrap_err();
            assert!(error.contains(option), "{error}");
            assert!(!f.root.join("build").exists());
        }
    }
}

const ADR0353_PDF: &str = "build/pdf/book.pdf";

/// A project with an earlier page preview and other outputs, and Golem's plan of one PDF.
fn adr0353_fixture() -> (Fixture, serde_json::Value, BTreeMap<PathBuf, String>) {
    let f = Fixture::new();
    f.write(ADR0353_PDF, "exported output");
    f.write("build/text/old.txt", "keep");
    let plan = f.plan(&[("pdf", "pdf-subset")], false);
    f.set_golem(&plan, ADR0353_PDF, "");
    f.page_preview(&PDF, &Stop::NEVER, |_| Ok(f.enabled_pdf()))
        .unwrap();
    fs::write(f.page_place(&PDF).join("book.pdf"), "previous output").unwrap();
    fs::remove_file(f.dir.path().join("approved")).unwrap();
    let before = f.placed();
    (f, plan, before)
}

/// Builds the page preview. `license` and `beside`, which runs on another thread, get what stops
/// the build.
fn adr0353_build(
    f: &Fixture,
    mut license: impl FnMut(&dyn Fn()) -> Result<serde_json::Value, String>,
    beside: impl FnOnce(&dyn Fn()) + Send,
) -> Result<Option<PreviewBuild>, String> {
    let stops = Stops::default();
    let number = stops.new_stop("page".into());
    std::thread::scope(|scope| {
        let stop = || stops.stop(number);
        scope.spawn(move || beside(&stop));
        stops.run(number, |asked| {
            f.page_preview(&PDF, asked, |_| license(&stop))
        })
    })
}

fn adr0353_wait_for(path: &Path) {
    let start = std::time::Instant::now();
    while !path.exists() {
        assert!(
            start.elapsed().as_secs() < 50,
            "{} was not made",
            path.display()
        );
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// The project and the previews are as before, and neither golem's folder nor the one next to
/// `build` is left.
fn adr0353_nothing_placed(f: &Fixture, before: &BTreeMap<PathBuf, String>) {
    assert_eq!(&f.placed(), before);
    adr0353_no_folder_left(f);
}

fn adr0353_no_folder_left(f: &Fixture) {
    let arguments = fs::read_to_string(f.dir.path().join("arguments")).unwrap();
    let stage = arguments.split("--staging-dir ").nth(1).unwrap().trim();
    assert!(!Path::new(stage).exists(), "{stage} is left");
    let place = f.page_place(&PDF).ancestors().nth(2).unwrap().to_owned();
    let left: Vec<_> = [&f.root, &place]
        .into_iter()
        .filter_map(|dir| fs::read_dir(dir).ok())
        .flatten()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.starts_with(".aleph-output-"))
        .collect();
    assert!(left.is_empty(), "{left:?}");
}

#[test]
fn adr0353_i1_i4_a_golem_stopped_before_its_plan_places_nothing() {
    let (f, _, before) = adr0353_fixture();
    let started = f.dir.path().join("started");
    testkit::fake_tool(
        f.dir.path(),
        "golem",
        &format!(
            "printf '%s ' \"$@\" > {}\nsleep 60 &\necho > {}\nwait\n",
            testkit::quoted(&f.dir.path().join("arguments")),
            testkit::quoted(&started),
        ),
    );
    let out = adr0353_build(
        &f,
        |_| panic!("no plan was given"),
        |stop| {
            adr0353_wait_for(&started);
            stop();
        },
    );
    assert!(matches!(out, Ok(None)));
    adr0353_nothing_placed(&f, &before);
}

#[test]
fn adr0353_i1_i2_i4_a_stop_while_ktav_runs_ends_golem_at_once_and_starts_no_other_ktav() {
    let (f, _, before) = adr0353_fixture();
    let beat = f.dir.path().join("beat");
    // two fonts to ask ktav about, from a Golem whose child writes as long as it runs
    let plan = f.plan(&[("pdf", "pdf-subset"), ("pdf", "pdf-whole")], false);
    testkit::fake_tool(
        f.dir.path(),
        "golem",
        &format!(
            "printf '%s ' \"$@\" > {}\n(i=0; while [ $i -lt 600 ]; do echo >> {}; sleep 0.1; i=$((i+1)); done) &\nprintf '%s\\n' '{plan}'\nwait\n",
            testkit::quoted(&f.dir.path().join("arguments")),
            testkit::quoted(&beat),
        ),
    );
    let mut asked = 0;
    let out = adr0353_build(
        &f,
        |stop| {
            asked += 1;
            adr0353_wait_for(&beat);
            stop();
            let size = || fs::metadata(&beat).unwrap().len();
            let start = std::time::Instant::now();
            loop {
                let last = size();
                std::thread::sleep(std::time::Duration::from_secs(1));
                if size() == last {
                    break;
                }
                assert!(start.elapsed().as_secs() < 40, "golem still runs");
            }
            Ok(f.enabled_pdf())
        },
        |_| (),
    );
    assert!(matches!(out, Ok(None)));
    assert_eq!(asked, 1);
    assert!(!f.approved());
    adr0353_nothing_placed(&f, &before);
}

#[test]
fn adr0353_i4_i5_the_previous_pdf_stays_after_a_stopped_golem_and_a_failed_one() {
    let (f, plan, before) = adr0353_fixture();
    let written = f.dir.path().join("written");
    let writes = format!(
        "mkdir -p \"$stage/build/pdf\"\nprintf partial > \"$stage/{ADR0353_PDF}\"\nsleep 60 &\necho > {}\nwait\n",
        testkit::quoted(&written)
    );
    f.set_golem(&plan, ADR0353_PDF, &writes);
    let out = adr0353_build(
        &f,
        |_| Ok(f.enabled_pdf()),
        |stop| {
            adr0353_wait_for(&written);
            stop();
        },
    );
    assert!(matches!(out, Ok(None)));
    assert!(f.approved());
    adr0353_nothing_placed(&f, &before);

    f.set_golem(&plan, ADR0353_PDF, "exit 1");
    let out = adr0353_build(&f, |_| Ok(f.enabled_pdf()), |_| ());
    assert_eq!(out.unwrap().unwrap().code, 1);
    adr0353_nothing_placed(&f, &before);
}

#[test]
fn adr0353_i4_a_stop_at_any_step_before_the_first_rename_places_nothing() {
    for step in [Step::Locked, Step::Combined, Step::Ready] {
        let (f, _, before) = adr0353_fixture();
        let out = adr0353_stopped_at(&f, Some(step));
        assert!(matches!(out, Ok(None)), "{step:?}");
        adr0353_nothing_placed(&f, &before);
    }
}

#[test]
fn adr0353_i4_a_stop_after_the_first_rename_leaves_the_new_outputs_and_succeeds() {
    let (f, _, _) = adr0353_fixture();
    let out = adr0353_stopped_at(&f, None).unwrap().unwrap();
    assert_eq!(out.code, 0);
    let read = |path: PathBuf| fs::read_to_string(path).unwrap();
    assert_eq!(read(out.dir.join("book.pdf")), "new output");
    assert_eq!(read(f.root.join(ADR0353_PDF)), "exported output");
    assert_eq!(read(f.root.join("build/text/old.txt")), "keep");
    adr0353_no_folder_left(&f);
}

/// Builds the page preview and stops it as it reaches the step, or once its outputs are in place.
fn adr0353_stopped_at(f: &Fixture, step: Option<Step>) -> Result<Option<PreviewBuild>, String> {
    let stops = std::rc::Rc::new(Stops::default());
    let number = stops.new_stop("page".into());
    let stopper = stops.clone();
    AT_STEP.set(Some(Box::new(move |at| {
        if at == step {
            stopper.stop(number);
        }
    })));
    let out = stops.run(number, |stop| {
        f.page_preview(&PDF, stop, |_| Ok(f.enabled_pdf()))
    });
    AT_STEP.set(None);
    out
}

type Added = Result<serde_json::Value, crate::ktav_library::Refusal>;

fn permission_input(
    f: &Fixture,
    purpose: &str,
    basis: &str,
    reviewed_terms: Option<&str>,
) -> super::PermissionInput {
    super::PermissionInput {
        path: FONT.into(),
        face: 0,
        sha256: f.digest.clone(),
        purpose: purpose.into(),
        basis: basis.into(),
        documents: vec![],
        reviewed_terms: reviewed_terms.map(str::to_owned),
    }
}

/// Every code ktav 2027bc7 can give for a font in an output.
const KTAV_CODES: [&str; 23] = [
    "collection_bundling_unverified",
    "embedded_license_incomplete",
    "embedded_license_unreadable",
    "embedded_license_unverified",
    "embedding_bitmaps_only",
    "embedding_no_subsetting",
    "embedding_restricted",
    "embedding_unverified",
    "font_changed",
    "font_edition_unverified",
    "font_license_unverified",
    "font_unavailable",
    "invalid_font",
    "license_conflict",
    "license_document_not_specific",
    "license_document_unverified",
    "license_review_required",
    "license_unconfirmed",
    "macos_font_bundling_restricted",
    "macos_pdf_subset_required",
    "modification_prohibited",
    "permission_terms_changed",
    "reserved_font_names_unverified",
];

const PDF_ARGS: [&str; 3] = ["build", "--target", "pdf"];

fn refused_report(f: &Fixture, code: &str, eligible: bool) -> serde_json::Value {
    let mut report = f.report(
        "pdf",
        "embedded",
        "review",
        json!({"status": "disabled", "reason": code}),
        vec![],
    );
    report["fonts"][0]["reason"] = json!("the text of ktav");
    report["fonts"][0]["manual_confirmation_eligible"] = json!(eligible);
    report
}

/// The list, with `report` as every judgement of ktav.
fn listed(
    f: &Fixture,
    report: &Result<serde_json::Value, String>,
    permits: &serde_json::Value,
    reads_terms: bool,
) -> serde_json::Value {
    let review = super::review(
        &f.golem,
        &f.root,
        &PDF_ARGS.map(str::to_owned),
        false,
        |request| match (request[0].as_str(), request.get(1).map(String::as_str)) {
            ("search", _) => Ok(json!([])),
            (_, Some("permission")) => Ok(permits.clone()),
            _ => report.clone(),
        },
        || reads_terms,
    )
    .unwrap();
    serde_json::to_value(review).unwrap()
}

fn pdf_fixture() -> Fixture {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        "build/pdf/book.pdf",
        "",
    );
    f
}

#[test]
fn adr0365_i5_the_list_says_usable_exactly_when_the_build_passes() {
    let f = pdf_fixture();
    let record = f.root.join(".aleph/font-approvals.json");
    let current = fs::read_to_string(&record).unwrap();
    let stale = current.replace(&f.digest, &"0".repeat(64));
    let mut reports = vec![
        Ok(f.enabled_pdf()),
        Ok(manual_report(&f, "pdf", "embedded", Some("grant"), &[])),
        Err("ktav stopped".to_owned()),
    ];
    for code in KTAV_CODES {
        reports.extend([false, true].map(|eligible| Ok(refused_report(&f, code, eligible))));
    }
    let mut usable = 0;
    for choice in [Some(&current), Some(&stale), None] {
        match choice {
            Some(text) => fs::write(&record, text).unwrap(),
            None => fs::remove_file(&record).unwrap(),
        }
        for report in &reports {
            let built = f.build(Some("pdf"), |_| report.clone());
            let list = listed(&f, report, &json!([]), true);
            let state = &list[0]["uses"][0]["state"];
            assert_eq!(
                state == "usable",
                built.is_ok(),
                "{state} {report:?} {choice:?} {built:?}"
            );
            usable += usize::from(built.is_ok());
        }
    }
    assert!(usable > 0);
}

#[test]
fn adr0365_i5_an_enabled_font_without_a_chosen_edition_is_listed_as_such() {
    let f = pdf_fixture();
    fs::remove_file(f.root.join(".aleph/font-approvals.json")).unwrap();
    let list = listed(&f, &Ok(f.enabled_pdf()), &json!([]), true);
    assert_eq!(list[0]["uses"][0]["state"], "edition-missing");
}

#[test]
fn adr0365_i6_every_code_of_ktav_has_a_reason_and_a_next_step() {
    let f = pdf_fixture();
    for code in KTAV_CODES.into_iter().chain(["a_code_of_a_later_ktav"]) {
        for eligible in [false, true] {
            let report = Ok(refused_report(&f, code, eligible));
            let list = listed(&f, &report, &json!([]), true);
            let row = &list[0]["uses"][0];
            let expected = match (eligible, code) {
                (true, "permission_terms_changed") => "terms-changed",
                (true, _) => "eligible",
                (false, _) => "denied",
            };
            assert_eq!(row["state"], expected, "{code}");
            assert_eq!(row["detail"], format!("{code}: the text of ktav"));
            let error = f.build(Some("pdf"), |_| report.clone()).unwrap_err();
            for part in ["why", "next", "detail"] {
                let text = row[part].as_str().unwrap();
                assert!(!text.is_empty(), "{code}");
                assert!(error.contains(text), "{error}");
            }
            assert!(error.contains("出力フォントを確認…"), "{error}");
        }
    }
}

#[test]
fn adr0365_i6_a_replaced_font_lists_the_permission_of_its_earlier_file() {
    let f = pdf_fixture();
    let permit = |id: &str, face: u32, sha256: &str, purpose: &str| {
        json!({"id": id, "path": FONT, "face": face, "sha256": sha256, "purpose": purpose,
               "basis": "read", "documents": []})
    };
    let permits = json!([
        permit("earlier", 0, &"0".repeat(64), "pdf-subset"),
        permit("earlier-face", 1, &"0".repeat(64), "html-bundle"),
        permit("other-face", 1, &f.digest, "pdf-subset"),
        permit("other-use", 0, &f.digest, "html-bundle"),
        permit("current", 0, &f.digest, "pdf-subset"),
    ]);
    let list = listed(
        &f,
        &Ok(refused_report(&f, "font_changed", false)),
        &permits,
        true,
    );
    let ids: Vec<_> = list[0]["uses"][0]["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|permit| permit["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["earlier", "earlier-face", "current"]);
}

#[test]
fn adr0365_i6_i10_only_a_ktav_without_reviewed_terms_is_called_too_old() {
    let f = pdf_fixture();
    let terms = json!({"digest": "d", "items": []});
    for code in KTAV_CODES {
        for (eligible, with_terms, reads) in [
            (false, false, false),
            (false, false, true),
            (false, true, false),
            (true, false, false),
        ] {
            let mut report = refused_report(&f, code, eligible);
            if with_terms {
                report["fonts"][0]["terms"] = terms.clone();
            }
            let list = listed(&f, &Ok(report), &json!([]), reads);
            let too_old = matches!(
                code,
                "embedded_license_incomplete" | "embedded_license_unverified"
            ) && !eligible
                && !with_terms
                && !reads;
            assert_eq!(
                list[0]["uses"][0]["state"] == "ktav-too-old",
                too_old,
                "{code} {eligible} {with_terms} {reads}"
            );
        }
    }
}

#[test]
fn adr0365_i2_the_list_carries_the_terms_and_the_bytes_ktav_did_not_decode() {
    let f = pdf_fixture();
    let sjis = [0x8b, 0x4b, 0x96, 0xf1];
    fs::write(f.root.join("fonts/LICENSE.txt"), sjis).unwrap();
    f.write("fonts/利用規約.TXT", "商用利用できます");
    f.write("fonts/manual.pdf", "not shown");
    let mut large = vec![b'a'; 1_048_576];
    fs::write(f.root.join("fonts/limit.md"), &large).unwrap();
    large.push(b'a');
    fs::write(f.root.join("fonts/large.txt"), &large).unwrap();
    let sha256 = crate::sha256::file_hex(&f.root.join("fonts/LICENSE.txt")).unwrap();
    let report = |sha256: &str| {
        let mut report = refused_report(&f, "embedded_license_incomplete", true);
        report["fonts"][0]["terms"] = json!({"digest": "d", "items": [
            {"source": "embedded", "name_id": 13, "language_id": 1041, "text": "説明"},
            {"source": "document", "path": "fonts/LICENSE.txt", "sha256": sha256,
             "applied": false, "text": null},
            {"source": "document", "path": LICENSE, "sha256": f.license_digest,
             "applied": true, "text": "font license"}
        ]});
        report["fonts"][0]["nearby_documents"] = json!([
            "fonts/利用規約.TXT",
            "fonts/manual.pdf",
            "fonts/limit.md",
            "fonts/large.txt",
            "fonts/missing.txt"
        ]);
        report
    };
    let list = listed(&f, &Ok(report(&sha256)), &json!([]), true);
    let row = &list[0]["uses"][0];
    assert_eq!(row["terms"], report(&sha256)["fonts"][0]["terms"]);
    assert_eq!(row["nearby_documents"].as_array().unwrap().len(), 5);
    let texts = list[0]["texts"].as_array().unwrap();
    let paths: Vec<_> = texts
        .iter()
        .map(|text| text["path"].as_str().unwrap())
        .collect();
    assert_eq!(
        paths,
        ["fonts/LICENSE.txt", "fonts/利用規約.TXT", "fonts/limit.md"]
    );
    assert_eq!(texts[0]["bytes"], json!(sjis));
    assert_eq!(texts[0]["sha256"], sha256);

    let error = super::review(
        &f.golem,
        &f.root,
        &PDF_ARGS.map(str::to_owned),
        false,
        |request| match request[1].as_str() {
            "permission" => Ok(json!([])),
            _ => Ok(report(&"0".repeat(64))),
        },
        || true,
    )
    .err()
    .unwrap();
    assert!(error.contains("fonts/LICENSE.txt"), "{error}");
}

#[test]
fn adr0365_i2_a_document_that_changes_between_two_uses_stops_the_list() {
    let f = two_uses();
    let path = f.root.join("fonts/LICENSE.txt");
    let mut checks = 0;
    let error = super::review(
        &f.golem,
        &f.root,
        &["build", "--target", "pdf", "--target", "html"].map(str::to_owned),
        false,
        |request| {
            if request[1] == "permission" {
                return Ok(json!([]));
            }
            checks += 1;
            fs::write(&path, [0x8b, 0x4b, 0x96, 0xf0 + checks]).unwrap();
            let html = request.iter().any(|arg| arg == "html");
            let mut report = refused_report(&f, "embedded_license_incomplete", true);
            report["format"] = json!(if html { "html" } else { "pdf" });
            report["usage"] = json!(if html { "bundled" } else { "embedded" });
            report["fonts"][0]["terms"] = json!({"digest": "d", "items": [
                {"source": "document", "path": "fonts/LICENSE.txt", "applied": false, "text": null,
                 "sha256": crate::sha256::file_hex(&path).unwrap()}
            ]});
            Ok(report)
        },
        || true,
    )
    .err()
    .unwrap();
    assert_eq!(checks, 2);
    assert!(error.contains("fonts/LICENSE.txt"), "{error}");
}

/// Saves `inputs` with the answers of `ktav`; gives the outcome, the requests and Golem's runs.
fn added(
    f: &Fixture,
    inputs: Vec<super::PermissionInput>,
    mut ktav: impl FnMut(usize) -> Added,
) -> (Result<super::AddOutcome, String>, Vec<Vec<String>>) {
    let mut requests = Vec::new();
    let outcome = super::add_permissions(
        &f.golem,
        &f.root,
        &f.locks(),
        &["build", "--target", "pdf", "--target", "html"].map(str::to_owned),
        inputs,
        |request| {
            requests.push(request.to_vec());
            ktav(requests.len())
        },
    );
    (outcome, requests)
}

fn two_uses() -> Fixture {
    let f = Fixture::new();
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset"), ("html", "html-bundle")], false),
        "build/pdf/book.pdf",
        "",
    );
    f
}

#[test]
fn adr0365_i1_i9_i10_each_permission_carries_its_own_digest_and_golem_plans_once() {
    let f = two_uses();
    let (outcome, requests) = added(
        &f,
        vec![
            permission_input(&f, "pdf-subset", "read", Some("digest-1")),
            permission_input(&f, "html-bundle", "read", None),
            permission_input(&f, "pdf-subset", "read", Some("digest-2")),
            permission_input(&f, "html-bundle", "read", Some("digest-3")),
        ],
        |_| Ok(json!({})),
    );
    assert_eq!(outcome.unwrap(), super::AddOutcome::Saved);
    let digests: Vec<_> = requests
        .iter()
        .map(|request| {
            let at = request.iter().position(|arg| arg == "--reviewed-terms");
            at.map(|at| request[at + 1].as_str())
        })
        .collect();
    assert_eq!(
        digests,
        [Some("digest-1"), None, Some("digest-2"), Some("digest-3")]
    );
    assert_eq!(fs::read_to_string(f.dir.path().join("runs")).unwrap(), "x");
}

#[test]
fn adr0365_i8_a_refusal_stops_the_save_and_keeps_the_earlier_ones() {
    for (code, reason) in [
        (Some("terms_not_reviewed"), super::StopReason::TermsChanged),
        (
            Some("invalid_basis"),
            super::StopReason::Refused("the terms".into()),
        ),
        (None, super::StopReason::Refused("the terms".into())),
    ] {
        let f = two_uses();
        let input = |purpose| permission_input(&f, purpose, "read", Some("d"));
        let (outcome, requests) = added(
            &f,
            vec![
                input("pdf-subset"),
                input("html-bundle"),
                input("pdf-subset"),
            ],
            |call| match call {
                1 => Ok(json!({})),
                _ => Err(crate::ktav_library::Refusal {
                    code: code.map(str::to_owned),
                    text: "the terms".into(),
                }),
            },
        );
        assert_eq!(
            outcome.unwrap(),
            super::AddOutcome::Stopped { saved: 1, reason }
        );
        assert_eq!(requests.len(), 2);
    }
}

#[test]
fn adr0365_i9_one_unusable_input_saves_nothing() {
    let f = two_uses();
    let (outcome, requests) = added(
        &f,
        vec![
            permission_input(&f, "pdf-subset", "read", None),
            permission_input(&f, "html-bundle", " ", None),
        ],
        |_| panic!("nothing may reach ktav"),
    );
    assert!(outcome.is_err());
    assert!(requests.is_empty());
}

#[test]
fn adr0365_i5_a_permission_for_a_replaced_font_drops_the_edition_chosen_for_the_old_file() {
    let f = two_uses();
    let record = f.root.join(".aleph/font-approvals.json");
    let other = json!({"path": "fonts/Other.ttf", "face": 0, "sha256": "x", "id": "catalog:x"});
    fs::write(
        &record,
        json!([
            {"path": FONT, "face": 0, "sha256": "0".repeat(64), "id": FONT_ID},
            other
        ])
        .to_string(),
    )
    .unwrap();
    let inputs = || vec![permission_input(&f, "pdf-subset", "read", None)];
    let before = fs::read(&record).unwrap();
    let refused = |_| {
        Err(crate::ktav_library::Refusal {
            code: None,
            text: "no".into(),
        })
    };
    added(&f, inputs(), refused).0.unwrap();
    assert_eq!(fs::read(&record).unwrap(), before);
    added(&f, inputs(), |_| Ok(json!({}))).0.unwrap();
    let kept: serde_json::Value = serde_json::from_slice(&fs::read(&record).unwrap()).unwrap();
    assert_eq!(kept, json!([other]));
}

/// The fonts that Golem names for a sheet, as in its plan.
fn adr0361_fonts(f: &Fixture) -> Vec<super::Font> {
    serde_json::from_value(f.plan(&[("pdf", "pdf-subset")], true)["fonts"].clone()).unwrap()
}

fn adr0361_shas(fonts: &[super::ApprovedFont]) -> serde_json::Value {
    serde_json::to_value(fonts).unwrap()
}

#[test]
fn adr0361_i7_a_sheets_font_is_approved_once_by_the_check_of_a_whole_build() {
    let f = Fixture::new();
    let sheets = super::SheetFonts::default();
    assert_eq!(adr0361_shas(&sheets.approved(&f.root).unwrap()), json!([]));
    let mut asked = Vec::new();
    let approved = sheets
        .approve(
            &f.root,
            &adr0361_fonts(&f),
            &mut |args| {
                asked.push(args.join(" "));
                Ok(f.enabled_pdf())
            },
            &mut |_| None,
        )
        .unwrap();
    let expected = json!([{ "sha256": f.digest, "face": 0 }]);
    assert_eq!(adr0361_shas(&approved), expected);
    assert_eq!(asked.len(), 1);
    assert!(asked[0].contains("--font-use embedded"), "{asked:?}");
    assert_eq!(adr0361_shas(&sheets.approved(&f.root).unwrap()), expected);
}

#[test]
fn adr0361_i7_a_sheets_font_that_ktav_refuses_or_that_differs_is_not_approved() {
    let f = Fixture::new();
    let sheets = super::SheetFonts::default();
    let refused = f.report(
        "pdf",
        "embedded",
        "none",
        json!({ "status": "disabled", "reason": "embedding_restricted" }),
        vec![],
    );
    let err = sheets
        .approve(
            &f.root,
            &adr0361_fonts(&f),
            &mut |_| Ok(refused.clone()),
            &mut |_| None,
        )
        .unwrap_err();
    assert!(err.contains("埋め込みか同梱を禁じています"), "{err}");
    let fonts = adr0361_fonts(&f);
    f.write(FONT, "a different edition");
    let err = sheets
        .approve(
            &f.root,
            &fonts,
            &mut |_| panic!("the bytes are not those of the plan"),
            &mut |_| None,
        )
        .unwrap_err();
    assert!(err.contains("SHA-256"), "{err}");
    assert_eq!(adr0361_shas(&sheets.approved(&f.root).unwrap()), json!([]));
}

#[test]
fn adr0361_i7_the_approvals_go_when_a_file_they_came_from_changes() {
    for (path, text) in [
        (".aleph/font-approvals.json", "[]"),
        (".ktav/font-permissions.json", "{}"),
        (LICENSE, "another license"),
        (FONT, "another font of another length"),
    ] {
        let f = Fixture::new();
        let sheets = super::SheetFonts::default();
        sheets
            .approve(
                &f.root,
                &adr0361_fonts(&f),
                &mut |_| Ok(f.enabled_pdf()),
                &mut |_| None,
            )
            .unwrap();
        f.write("chapters/01.gm", "a manuscript is not one of them");
        assert_eq!(sheets.approved(&f.root).unwrap().len(), 1, "{path}");
        f.write(path, text);
        assert_eq!(sheets.approved(&f.root).unwrap().len(), 0, "{path}");
    }
}

#[test]
fn adr0361_i7_a_change_during_the_check_approves_nothing() {
    let f = Fixture::new();
    let sheets = super::SheetFonts::default();
    let err = sheets
        .approve(
            &f.root,
            &adr0361_fonts(&f),
            &mut |_| {
                f.write(LICENSE, "another license");
                Ok(f.enabled_pdf())
            },
            &mut |_| None,
        )
        .unwrap_err();
    assert!(err.contains("変更されました"), "{err}");
    assert!(sheets.approved(&f.root).unwrap().is_empty());
}
