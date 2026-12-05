use super::build;
use serde_json::json;
use std::{fs, os::unix::fs::PermissionsExt, path::Path, path::PathBuf};

const FONT: &str = "fonts/Body.ttf";
const FONT_ID: &str = "catalog:body";
const LICENSE: &str = "fonts/OFL.txt";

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
        let golem = dir.path().join("golem");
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
        let done = json!({
            "type": "build-complete", "version": 1, "planId": "plan-1",
            "files": [output],
        });
        fs::write(
            &self.golem,
            format!(
                r#"#!/bin/sh
stage=
while [ "$#" -gt 0 ]; do
    if [ "$1" = --staging-dir ]; then
        shift
        stage=$1
    fi
    shift
done
if [ -z "$stage" ]; then
    mkdir -p "$(dirname '{output}')"
    printf 'new output' > '{output}'
    exit 0
fi
printf '%s\n' '{plan}'
IFS= read -r decision || exit 1
case "$decision" in
    *'"approved":true'*) ;;
    *) exit 1 ;;
esac
printf 'approved' > '{stamp}'
{mutate}
mkdir -p "$(dirname "$stage/{output}")"
printf 'new output' > "$stage/{output}"
printf '%s\n' '{done}'
"#,
                stamp = self.dir.path().join("approved").display(),
            ),
        )
        .unwrap();
        fs::set_permissions(&self.golem, fs::Permissions::from_mode(0o700)).unwrap();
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
        build(&self.golem, &self.root, &args, &mut license)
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
                assert_eq!(
                    args,
                    if whole {
                        vec![
                            "license",
                            "check",
                            "--format",
                            format,
                            "--font-use",
                            use_,
                            "--whole-font",
                            "--",
                            FONT_ID,
                        ]
                    } else {
                        vec![
                            "license",
                            "check",
                            "--format",
                            format,
                            "--font-use",
                            use_,
                            "--",
                            FONT_ID,
                        ]
                    }
                );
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
            panic!("the license of an unselected edition is irrelevant")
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
    f.set_golem(
        &f.plan(&[("pdf", "pdf-subset")], false),
        output,
        r#"mkdir -p "$stage/build/pdf"; ln -s "../../../outside.pdf" "$stage/build/pdf/unlisted.pdf""#,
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
    let error = build(&f.golem, &f.root, &args, &mut |_| {
        Err("ktav が使えません".into())
    })
    .unwrap_err();
    assert!(error.contains("pdf") && error.contains(FONT) && error.contains("ktav"));
    assert!(!f.approved());
    assert!(!f.root.join("build").exists());
}

#[test]
fn adr0178_i2_old_golem_explains_why_protected_builds_need_an_update() {
    let f = Fixture::new();
    fs::write(
        &f.golem,
        "#!/bin/sh\nprintf '%s\\n' 'Invalid option --font-approval' >&2\nexit 1\n",
    )
    .unwrap();
    fs::set_permissions(&f.golem, fs::Permissions::from_mode(0o700)).unwrap();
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
    let review = super::review(&f.golem, &f.root, &args, catalog).unwrap();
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
    assert!(super::remember(&f.golem, &f.root, &args, vec![choice.clone()], lookup).is_err());
    assert!(!record.exists());
    choice.id = FONT_ID.into();
    super::remember(&f.golem, &f.root, &args, vec![choice], lookup).unwrap();
    assert_eq!(
        super::review(&f.golem, &f.root, &args, catalog).unwrap()[0]
            .selected
            .as_deref(),
        Some(FONT_ID)
    );
    assert!(!f.approved());
}
