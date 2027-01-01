use super::*;
use crate::fsops::testdir;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, Ordering};

/// A preflight that passed with PDF/X-4 checked.
const PASSED: Preflight = Preflight::Passed {
    pdf_x_checked: true,
};

struct MockTrialRunner {
    fixed_first_run: AtomicBool,
}

impl TrialRunner for MockTrialRunner {
    fn run_build(&self, project_dir: &Path) -> Result<Vec<String>, String> {
        let manifest = std::fs::read_to_string(project_dir.join("manifest.toml"))
            .map_err(|e| e.to_string())?;
        if manifest.is_empty() {
            return Err("empty manifest".into());
        }
        Ok(vec!["page-1.png".into(), "page-2.png".into()])
    }

    fn run_panini(&self, project_dir: &Path) -> Result<Vec<TrialDiagnostic>, String> {
        let chapter = std::fs::read_to_string(project_dir.join("chapters/01.gm"))
            .map_err(|e| e.to_string())?;
        if !self.fixed_first_run.load(Ordering::SeqCst) && chapter.contains("コンピューター")
        {
            return Ok(vec![TrialDiagnostic {
                file: "chapters/01.gm".into(),
                line: 3,
                code: "P02001".into(),
                message: "表記揺れ: コンピュータ / コンピューター".into(),
                severity: "warning".into(),
                resolved: false,
            }]);
        }
        Ok(Vec::new())
    }

    fn run_preflight(&self, _project_dir: &Path) -> Result<Preflight, String> {
        Ok(PASSED)
    }
}

/// The bundled `resources/sample-books/` in the source tree.
fn samples_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/sample-books")
}

#[test]
fn adr0247_a2_first_run() {
    let catalog = bundled_catalog();
    assert_eq!(
        catalog.len(),
        11,
        "expected 11 bundled sample books across 6 purposes"
    );

    let purposes: BTreeSet<&str> = catalog.iter().map(|b| b.purpose.as_str()).collect();
    for expected in ["縦組み文芸", "技術書", "新書", "学術書", "論文", "図録"] {
        assert!(purposes.contains(expected), "missing purpose {expected}");
    }

    let english = catalog
        .iter()
        .find(|b| b.id == "paper-english-acl-ieee")
        .expect("english paper sample");
    assert!(
        english
            .disclaimer
            .as_deref()
            .is_some_and(|d| d.contains("見本")),
        "english paper must explicitly state it is a sample, not an official template"
    );

    let root = testdir::fresh("adr0247_a2_first_run");
    let runner = MockTrialRunner {
        fixed_first_run: AtomicBool::new(false),
    };

    for bundle in &catalog {
        let dest = root.join(&bundle.id);
        let result = run_one_click_trial(&bundle.id, &dest, &samples_dir(), &runner)
            .expect("trial succeeds");
        assert!(result.build_ok);
        assert_eq!(result.preflight, PASSED);
        assert!(dest.join("publication.lock.json").exists());
        assert!(dest.join("suite.lock.toml").exists());
    }

    // Check diagnostics before and after fix + recheck on first book
    let first_dest = root.join(&catalog[0].id);
    let before = run_one_click_trial(
        &catalog[0].id,
        &root.join("recheck-book"),
        &samples_dir(),
        &runner,
    )
    .expect("initial run");
    assert_eq!(before.status, TrialStatus::PassedWithDiagnostics);
    assert_eq!(before.diagnostics.len(), 1);

    runner.fixed_first_run.store(true, Ordering::SeqCst);
    let after = recheck_trial(&root.join("recheck-book"), &before, &runner).expect("recheck");
    assert_eq!(after.status, TrialStatus::PassedZero);
    assert_eq!(after.preflight, PASSED);
    assert!(after.diagnostics.iter().all(|d| d.resolved));

    // CI export: missing distribution image blocks export without breaking trial
    let missing_img = plan_ci_export(&first_dest, None, &[]);
    assert!(missing_img.is_err());

    // CI export with distribution image and existing workflow protection (ADR 0677)
    let image = DistributionImage {
        repository: "ghcr.io/tett23/golem-publication".into(),
        tag: "v1.0.0".into(),
        digest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".into(),
        suite_sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".into(),
        samples: "11".into(),
    };
    let wf_dir = first_dest.join(".github/workflows");
    std::fs::create_dir_all(&wf_dir).unwrap();
    std::fs::write(wf_dir.join("publication.yml"), "existing: true\n").unwrap();

    let plan = plan_ci_export(&first_dest, Some(&image), &[]).expect("ci export plan");
    assert!(plan.workflow_exists);
    assert!(plan.docker_sh.contains("--network none --read-only"));
    assert!(plan.docker_sh.contains(&image.digest));
    assert!(plan.workflow_yaml.contains("contents: read"));

    let blocked_overwrite = write_ci_export(
        &first_dest,
        &plan,
        &[".github/workflows/publication.yml".into()],
        false,
    );
    assert!(blocked_overwrite.is_err());
    assert_eq!(
        std::fs::read_to_string(wf_dir.join("publication.yml")).unwrap(),
        "existing: true\n"
    );
}

#[test]
fn adr0247_i3_recipes() {
    let recipes = bundled_recipes();
    assert!(!recipes.is_empty());
    let bundled_one = recipes
        .iter()
        .find(|r| r.availability == RecipeAvailability::Bundled)
        .expect("at least one bundled recipe");
    assert!(!bundled_one.files.is_empty());
    assert!(!bundled_one.license.is_empty());

    let unavailable = recipes
        .iter()
        .find(|r| r.availability == RecipeAvailability::Unavailable)
        .expect("at least one unavailable recipe");
    assert!(unavailable.unavailable_reason.is_some());

    let root = testdir::fresh("adr0247_i3_recipes");
    let res_unavail = fetch_recipe(&recipes, &unavailable.id, |_| Ok(BTreeMap::new()), &root);
    assert!(res_unavail.is_err());

    // Simulated available recipe with hash mismatch and network failure
    let good_bytes = b"// emet helper\nfn id(x) { x }\n".to_vec();
    let good_hash = crate::sha256::hex(&good_bytes);
    let mut files = BTreeMap::new();
    files.insert("extensions/helper.emet".into(), good_hash);
    let sim = vec![EmetRecipe {
        id: "sim-helper".into(),
        purpose: "技術書".into(),
        version: "1.0.0".into(),
        source: "extensions/helper.emet".into(),
        requires: vec![],
        license: "MIT".into(),
        permissions: vec![],
        files,
        availability: RecipeAvailability::Available,
        unavailable_reason: None,
    }];

    // Network failure preserves destination
    let net_err = fetch_recipe(&sim, "sim-helper", |_| Err("offline".into()), &root);
    assert!(net_err.is_err());
    assert!(!root.join("extensions/helper.emet").exists());

    // Tampered dependency / hash mismatch preserves destination
    let bad_err = fetch_recipe(
        &sim,
        "sim-helper",
        |_| {
            let mut m = BTreeMap::new();
            m.insert("extensions/helper.emet".into(), b"tampered".to_vec());
            Ok(m)
        },
        &root,
    );
    assert!(bad_err.is_err());
    assert!(!root.join("extensions/helper.emet").exists());

    // Valid fetch writes verified file
    let ok = fetch_recipe(
        &sim,
        "sim-helper",
        |_| {
            let mut m = BTreeMap::new();
            m.insert("extensions/helper.emet".into(), good_bytes.clone());
            Ok(m)
        },
        &root,
    );
    assert!(ok.is_ok());
    assert_eq!(
        std::fs::read(root.join("extensions/helper.emet")).unwrap(),
        good_bytes
    );
}

#[test]
fn adr0247_i1_cancel() {
    let root = testdir::fresh("adr0247_i1_cancel");
    let catalog = bundled_catalog();
    let first = &catalog[0];
    let files = bundled_sample_files(&first.id, &samples_dir()).expect("sample files");

    // First stage a valid active version
    let active = stage_and_switch_bundle(&root, first, &files, &first.permissions, true)
        .expect("initial stage succeeds");
    assert_eq!(active_bundle(&root), Some(active.clone()));

    // Denied permission keeps current active reference intact (I1)
    let mut updated = first.clone();
    updated.version = "2.0.0".into();
    updated.permissions = vec!["golem.exec".into()];
    let denied = stage_and_switch_bundle(&root, &updated, &files, &[], true);
    assert!(denied.is_err());
    assert_eq!(active_bundle(&root), Some(active.clone()));

    // Unconfirmed license keeps current active reference intact (I1)
    let mut unconfirmed = first.clone();
    unconfirmed.version = "2.1.0".into();
    unconfirmed.license_source = String::new();
    let held =
        stage_and_switch_bundle(&root, &unconfirmed, &files, &unconfirmed.permissions, false);
    assert!(held.is_err());
    assert_eq!(active_bundle(&root), Some(active.clone()));

    // Corrupted file during staging keeps current active reference intact (I1)
    let mut bad_files = files.clone();
    if let Some((_k, v)) = bad_files.iter_mut().next() {
        *v = b"corrupted".to_vec();
    }
    let failed = stage_and_switch_bundle(&root, &updated, &bad_files, &updated.permissions, true);
    assert!(failed.is_err());
    assert_eq!(active_bundle(&root), Some(active));
}

#[test]
fn adr0247_i2_diff() {
    let mut profiles = BTreeMap::new();
    profiles.insert(
        "label-a".into(),
        ProfileConfig {
            kind: ProfileLayer::Label,
            locked: vec!["trim".into()],
            trim: Some(["105mm".into(), "173mm".into()]),
            style: Some("style-label.toml".into()),
            fonts: Some(BTreeMap::from([("body".into(), "Noto Serif JP".into())])),
            preflight: Some("preflight-label.toml".into()),
            lint: Some(Lint::Select {
                id: "ja-default".into(),
                version: "1.0.0".into(),
            }),
            extensions: Some(vec!["numbers.emet".into()]),
            regex: Some(BTreeMap::from([("body".into(), vec!["r1".into()])])),
        },
    );
    profiles.insert(
        "book-1".into(),
        ProfileConfig {
            kind: ProfileLayer::Book,
            locked: vec![],
            trim: None,
            style: Some("style-book.toml".into()),
            fonts: None,
            preflight: None,
            lint: None,
            extensions: None,
            regex: None,
        },
    );
    profiles.insert(
        "role-editor".into(),
        ProfileConfig {
            kind: ProfileLayer::Role,
            locked: vec![],
            trim: None,
            style: None,
            fonts: None,
            preflight: Some("preflight-editor.toml".into()),
            lint: None,
            extensions: None,
            regex: None,
        },
    );
    profiles.insert(
        "role-proofreader".into(),
        ProfileConfig {
            kind: ProfileLayer::Role,
            locked: vec![],
            trim: None,
            style: None,
            fonts: None,
            preflight: Some("preflight-proof.toml".into()),
            lint: Some(Lint::Select {
                id: "ja-strict".into(),
                version: "1.0.0".into(),
            }),
            extensions: None,
            regex: None,
        },
    );
    profiles.insert(
        "author-x".into(),
        ProfileConfig {
            kind: ProfileLayer::Author,
            locked: vec![],
            trim: None,
            style: None,
            fonts: None,
            preflight: None,
            lint: Some(Lint::Select {
                id: "ja-author".into(),
                version: "1.0.0".into(),
            }),
            extensions: None,
            regex: None,
        },
    );

    // Omitting series inherits from label; author overrides lint even when role switches
    let sel_editor = Selection {
        label: Some("label-a".into()),
        series: None,
        book: Some("book-1".into()),
        role: Some("role-editor".into()),
        author: Some("author-x".into()),
    };
    let res1 = resolve_profile(
        &profiles,
        &sel_editor,
        None,
        &["Noto Serif JP".into()],
        &["numbers.emet".into()],
    )
    .expect("resolve editor");
    assert_eq!(res1.trim.origin, vec!["label:label-a"]);
    assert!(res1.trim.locked);
    assert_eq!(res1.style.value, "style-book.toml");
    assert_eq!(res1.preflight.value, "preflight-editor.toml");
    assert_eq!(
        res1.lint.value,
        Lint::Select {
            id: "ja-author".into(),
            version: "1.0.0".into()
        }
    );

    // Switch role while keeping author: preflight changes, author's lint stays
    let sel_proof = Selection {
        role: Some("role-proofreader".into()),
        ..sel_editor
    };
    let res2 = resolve_profile(
        &profiles,
        &sel_proof,
        Some(&res1),
        &["Noto Serif JP".into()],
        &["numbers.emet".into()],
    )
    .expect("resolve proofreader");
    assert_eq!(res2.preflight.value, "preflight-proof.toml");
    assert_eq!(res2.lint.value, res1.lint.value);
    assert!(res2.diff_from_previous.iter().any(|d| d.key == "preflight"
        && d.before == "preflight-editor.toml"
        && d.after == "preflight-proof.toml"));

    // Locked field conflict is rejected
    profiles.insert(
        "book-conflict".into(),
        ProfileConfig {
            kind: ProfileLayer::Book,
            locked: vec![],
            trim: Some(["148mm".into(), "210mm".into()]),
            style: None,
            fonts: None,
            preflight: None,
            lint: None,
            extensions: None,
            regex: None,
        },
    );
    let sel_conflict = Selection {
        label: Some("label-a".into()),
        series: None,
        book: Some("book-conflict".into()),
        role: None,
        author: None,
    };
    assert!(resolve_profile(&profiles, &sel_conflict, None, &[], &[]).is_err());

    // Incompatible panini version is rejected for lint profile
    let bad_lint = apply_lint_profile(
        &mut profiles,
        "book-1",
        Lint::Select {
            id: "ja-strict".into(),
            version: "1.0.0".into(),
        },
        "0.1.0",
        &["0.2.0"],
    );
    assert!(bad_lint.is_err());
}

#[test]
fn adr0247_a1_restore() {
    let root = testdir::fresh("adr0247_a1_restore");
    let catalog = bundled_catalog();
    let v1 = catalog[0].clone();
    let files_v1 = bundled_sample_files(&v1.id, &samples_dir()).expect("sample files");
    let ref1 = stage_and_switch_bundle(&root, &v1, &files_v1, &v1.permissions, true).expect("v1");

    let mut v2 = v1.clone();
    v2.version = "2.0.0".into();
    let ref2 = stage_and_switch_bundle(&root, &v2, &files_v1, &v2.permissions, true).expect("v2");
    assert_ne!(ref1.version, ref2.version);
    assert_eq!(active_bundle(&root), Some(ref2));

    let restored = restore_bundle_version(&root, &v1.id, &v1.version).expect("restore v1");
    assert_eq!(restored.version, ref1.version);
    assert_eq!(restored.lock_sha256, ref1.lock_sha256);
    assert_eq!(active_bundle(&root), Some(ref1));
}

#[test]
fn adr0247_a2_academic_three_samples() {
    let catalog = bundled_catalog();
    for (id, needle) in [
        ("paper-proceedings-2col", "段抜き"),
        ("paper-bulletin-vertical", "史料"),
        ("paper-english-acl-ieee", "Abstract"),
    ] {
        let bundle = catalog.iter().find(|b| b.id == id).expect(id);
        let files = bundled_sample_files(&bundle.id, &samples_dir()).expect("sample files");
        let chapter = std::str::from_utf8(files.get("chapters/01.gm").expect("01.gm")).unwrap();
        assert!(
            chapter.contains(needle),
            "{id} sample chapter should contain {needle}"
        );
        assert!(files.contains_key("panini-lint.toml"));
    }
}

#[test]
fn adr0247_i1_trial_dir_helpers_validate_and_isolate() {
    let dir = create_unique_trial_dir("novel-bunko").expect("unique trial dir");
    assert!(dir.is_dir());
    let validated = validate_trial_dir(&dir).expect("trial dir should validate");
    assert_eq!(validated, dir.canonicalize().unwrap());

    assert!(validate_trial_dir(&trial_root_dir()).is_err());
    let outside = testdir::fresh("adr0247_i1_trial_dir_outside");
    assert!(validate_trial_dir(&outside).is_err());
    assert!(create_unique_trial_dir("../escape").is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn adr0247_a2_utf16_offset_to_line_maps_panini_positions() {
    let text = "一行目\n二行目😀\n三行目";
    assert_eq!(utf16_offset_to_line(text, 0), 1);
    assert_eq!(utf16_offset_to_line(text, 4), 2);
    // "一行目\n"(4) + "二行目"(3) + "😀"(2 in UTF-16) + "\n"(1) = 10
    assert_eq!(utf16_offset_to_line(text, 10), 3);
}

#[test]
fn adr0247_a1_a2_sample_files_use_golem_schema_and_build() {
    let golem = [
        PathBuf::from("/Users/tett23/.local/bin/golem"),
        PathBuf::from("golem"),
    ]
    .into_iter()
    .find(|candidate| {
        std::process::Command::new(candidate)
            .arg("--version")
            .output()
            .is_ok_and(|out| out.status.success())
    });
    let root = testdir::fresh("adr0247_a1_a2_golem_build");
    for bundle in bundled_catalog() {
        let files = bundled_sample_files(&bundle.id, &samples_dir()).expect("sample files");
        let manifest = std::str::from_utf8(files.get("manifest.toml").unwrap()).unwrap();
        let style = std::str::from_utf8(files.get("style.toml").unwrap()).unwrap();
        assert!(
            manifest.contains("[metadata]"),
            "{} manifest missing [metadata]",
            bundle.id
        );
        assert!(
            !style.contains("trim_width")
                && !style.contains("trim_height")
                && !style.contains("writing_mode"),
            "{} style still uses legacy top-level keys:\n{style}",
            bundle.id
        );
        assert!(style.contains("[page]"));
        assert!(style.contains("[page.grid]"));
        if style.contains("columns = 2") {
            assert!(
                style.contains("column-gap ="),
                "{} 2-col style missing column-gap",
                bundle.id
            );
        }
        let dir = root.join(&bundle.id);
        open_sample_book(&bundle.id, &dir, &samples_dir()).expect("write sample book");
        if let Some(ref bin) = golem {
            let out = crate::process::run(
                bin,
                &dir,
                &[
                    "build".into(),
                    "--target".into(),
                    "text".into(),
                    "--format".into(),
                    "json".into(),
                ],
            )
            .expect("run golem build");
            assert_eq!(
                out.code, 0,
                "{} golem build failed (exit {}):\nstdout={}\nstderr={}",
                bundle.id, out.code, out.stdout, out.stderr
            );
        }
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn adr0326_i1_every_sample_book_carries_its_body_font_and_the_license() {
    let root = testdir::fresh("adr0326_i1_fonts");
    let catalog = bundled_catalog();
    assert_eq!(catalog.len(), 11);
    for bundle in catalog {
        let dir = root.join(&bundle.id);
        open_sample_book(&bundle.id, &dir, &samples_dir()).expect("write sample book");
        let style = std::fs::read_to_string(dir.join("style.toml")).unwrap();
        assert!(
            style.contains("[fonts.body]\nja = \"fonts/NotoSerifJP-Regular.otf\"\n"),
            "{} style has no body font:\n{style}",
            bundle.id
        );
        for (rel, hash) in &bundle.files {
            assert_eq!(&sha256::file_hex(&dir.join(rel)).unwrap(), hash, "{rel}");
        }
        assert!(bundle.files.contains_key(BODY_FONT));
        let license = std::fs::read_to_string(dir.join(BODY_FONT_LICENSE)).unwrap();
        assert!(license.contains("SIL OPEN FONT LICENSE Version 1.1"));
    }
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn adr0326_i1_a_missing_or_changed_font_writes_no_sample_book() {
    let root = testdir::fresh("adr0326_i1_bad_font");
    let samples = root.join("samples");
    let dest = root.join("book");
    let missing = open_sample_book("tech-book", &dest, &samples).unwrap_err();
    assert!(missing.contains("入れ直してください"), "{missing}");
    std::fs::create_dir_all(samples.join("fonts")).unwrap();
    std::fs::write(samples.join(BODY_FONT), "not the font").unwrap();
    let changed = open_sample_book("tech-book", &dest, &samples).unwrap_err();
    assert!(changed.contains("入れ直してください"), "{changed}");
    assert!(!dest.exists());
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
#[ignore = "ALEPH_TEST_GOLEM must name the bundled Golem executable"]
fn adr0326_i1_bundled_golem_builds_every_sample_book() {
    let golem = PathBuf::from(std::env::var_os("ALEPH_TEST_GOLEM").unwrap());
    let root = testdir::fresh("adr0326_i1_golem_build");
    let failed: Vec<String> = bundled_catalog()
        .iter()
        .filter_map(|bundle| {
            let dir = root.join(&bundle.id);
            open_sample_book(&bundle.id, &dir, &samples_dir()).expect("write sample book");
            let out = crate::process::run(&golem, &dir, &["build".into()]).expect("run golem");
            (out.code != 0).then(|| format!("{}: exit {}\n{}", bundle.id, out.code, out.stderr))
        })
        .collect();
    assert!(failed.is_empty(), "{}", failed.join("\n"));
    std::fs::remove_dir_all(&root).unwrap();
}

/// The `preflight.toml` of a sample book, parsed.
fn sample_preflight(id: &str) -> toml::Table {
    let files = bundled_sample_files(id, &samples_dir()).expect("sample files");
    toml::from_str(std::str::from_utf8(&files["preflight.toml"]).unwrap()).expect("preflight.toml")
}

// ADR 0331
#[test]
fn sample_preflight_is_based_on_print_except_for_papers() {
    let bundles = bundled_catalog();
    assert_eq!(bundles.iter().filter(|b| b.purpose == "論文").count(), 6);
    for bundle in bundles {
        let expected = if bundle.purpose == "論文" {
            "basic"
        } else {
            "print"
        };
        let preflight = sample_preflight(&bundle.id);
        assert_eq!(
            preflight["based-on"].as_str(),
            Some(expected),
            "{}",
            bundle.id
        );
        assert_eq!(
            preflight["overfull-lines"]["severity"].as_str(),
            Some("error"),
            "{}",
            bundle.id
        );
    }
}

#[test]
fn adr0331_i3_sample_preflight_turns_off_only_pdf_x() {
    let bundles = bundled_catalog();
    assert_eq!(bundles.len(), 11);
    for bundle in bundles {
        let off: Vec<String> = sample_preflight(&bundle.id)
            .into_iter()
            .filter(|(_, rule)| rule.get("severity").and_then(toml::Value::as_str) == Some("off"))
            .map(|(name, _)| name)
            .collect();
        assert_eq!(off, ["pdf-x"], "{}", bundle.id);
    }
}

#[test]
#[ignore = "ALEPH_TEST_GOLEM must name the bundled Golem executable"]
fn adr0331_i1_bundled_golem_preflight_passes_every_sample_book() {
    let golem = PathBuf::from(std::env::var_os("ALEPH_TEST_GOLEM").unwrap());
    let root = testdir::fresh("adr0331_i1_golem_preflight");
    let bundles = bundled_catalog();
    assert_eq!(bundles.len(), 11);
    let failed: Vec<String> = bundles
        .iter()
        .filter_map(|bundle| {
            let dir = root.join(&bundle.id);
            open_sample_book(&bundle.id, &dir, &samples_dir()).expect("write sample book");
            let out = crate::process::run(&golem, &dir, &["preflight".into()]).expect("run golem");
            println!("{}: exit {}", bundle.id, out.code);
            (out.code != 0).then(|| format!("{}: exit {}\n{}", bundle.id, out.code, out.stderr))
        })
        .collect();
    assert!(failed.is_empty(), "{}", failed.join("\n"));
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
#[ignore = "ALEPH_TEST_GOLEM must name the bundled Golem executable"]
fn adr0331_i2_bundled_golem_preflight_rejects_an_overfull_line() {
    let golem = PathBuf::from(std::env::var_os("ALEPH_TEST_GOLEM").unwrap());
    let root = testdir::fresh("adr0331_i2_golem_preflight");
    // One sample based on `print` and one based on `basic`.
    for id in ["tategumi-bungei", "paper-humanities"] {
        let dir = root.join(id);
        open_sample_book(id, &dir, &samples_dir()).expect("write sample book");
        let chapter = dir.join("chapters/01.gm");
        let body = std::fs::read_to_string(&chapter).unwrap();
        std::fs::write(&chapter, format!("{body}{}\n", "W".repeat(200))).unwrap();
        let out = crate::process::run(&golem, &dir, &["preflight".into()]).expect("run golem");
        assert_eq!(out.code, 1, "{id}: {}", out.stderr);
        assert!(out.stderr.contains("error[G09013]"), "{id}: {}", out.stderr);
    }
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn adr0335_i3_no_sample_book_as_written_has_pdf_x_checked() {
    let root = testdir::fresh("adr0335_i3_samples");
    let bundles = bundled_catalog();
    assert_eq!(bundles.len(), 11);
    for bundle in bundles {
        let dir = root.join(&bundle.id);
        open_sample_book(&bundle.id, &dir, &samples_dir()).expect("write sample book");
        assert!(!pdf_x_checked(&dir), "{}", bundle.id);
    }
    std::fs::remove_dir_all(&root).unwrap();
}

/// A `preflight.toml` that Golem accepts, none for no file, and whether `pdf-x` runs with it.
const PDF_X_CASES: [(Option<&str>, bool); 12] = [
    (None, true),
    (Some(""), true),
    (Some("based-on = \"print\"\n"), true),
    (Some("based-on = \"basic\"\n"), true),
    (Some("based-on = \"none\"\n"), false),
    (Some("[pdf-x]\nseverity = \"off\"\n"), false),
    (Some("based-on = \"print\"\n[pdf-x]\n"), true),
    (
        Some("based-on = \"print\"\n[pdf-x]\nseverity = \"off\"\n"),
        false,
    ),
    (
        Some("based-on = \"basic\"\n[pdf-x]\nseverity = \"off\"\n"),
        false,
    ),
    (
        Some("based-on = \"print\"\n[pdf-x]\nseverity = \"warning\"\n"),
        true,
    ),
    (
        Some("based-on = \"none\"\n[pdf-x]\nseverity = \"error\"\n"),
        true,
    ),
    (
        Some("based-on = \"none\"\n[overfull-lines]\nseverity = \"error\"\n"),
        false,
    ),
];

/// Writes the `preflight.toml` of `dir`, or removes it for none.
fn set_preflight(dir: &Path, text: Option<&str>) {
    let path = dir.join("preflight.toml");
    match text {
        Some(text) => std::fs::write(path, text).unwrap(),
        None if path.exists() => std::fs::remove_file(path).unwrap(),
        None => {}
    }
}

// The cases share one folder, so each one is read anew, as 「再検査」 does.
#[test]
fn adr0335_i3_pdf_x_checked_follows_severity_then_based_on() {
    let dir = testdir::fresh("adr0335_i3_rules");
    for (text, checked) in PDF_X_CASES {
        set_preflight(&dir, text);
        assert_eq!(pdf_x_checked(&dir), checked, "{text:?}");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
#[ignore = "ALEPH_TEST_GOLEM must name the bundled Golem executable"]
fn adr0335_i3_bundled_golem_reports_g09014_exactly_when_pdf_x_is_checked() {
    let golem = PathBuf::from(std::env::var_os("ALEPH_TEST_GOLEM").unwrap());
    let root = testdir::fresh("adr0335_i3_golem_preflight");
    let id = "academic-book";
    let dir = root.join(id);
    open_sample_book(id, &dir, &samples_dir()).expect("write sample book");
    let as_written = std::fs::read_to_string(dir.join("preflight.toml")).unwrap();
    for (text, checked) in [(Some(as_written.as_str()), false)]
        .into_iter()
        .chain(PDF_X_CASES)
    {
        set_preflight(&dir, text);
        let out = crate::process::run(&golem, &dir, &["preflight".into()]).expect("run golem");
        let reported = out.stderr.contains("[G09014]");
        println!("{text:?}: exit {}, G09014 {reported}", out.code);
        assert!(matches!(out.code, 0 | 1), "{text:?}: {}", out.stderr);
        assert!(!out.stderr.contains("G09001"), "{text:?}: {}", out.stderr);
        assert_eq!(reported, checked, "{text:?}: {}", out.stderr);
        assert_eq!(pdf_x_checked(&dir), checked, "{text:?}");
    }
    std::fs::remove_dir_all(&root).unwrap();
}

// ADR 0335: settings Aleph does not know or cannot read are not shown as checked
#[test]
fn unknown_or_unreadable_preflight_settings_leave_pdf_x_unchecked() {
    let dir = testdir::fresh("adr0335_unreadable");
    let path = dir.join("preflight.toml");
    for bytes in [
        b"based-on = \"screen\"\n".as_slice(),
        b"based-on = 1\n",
        b"based-on = \n",
        b"# \xff\n",
    ] {
        std::fs::write(&path, bytes).unwrap();
        assert!(!pdf_x_checked(&dir), "{}", String::from_utf8_lossy(bytes));
    }
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    assert!(!pdf_x_checked(&dir), "a directory");
    std::fs::remove_dir_all(&dir).unwrap();
}

// ADR 0335
#[test]
fn a_passed_preflight_carries_whether_pdf_x_was_checked() {
    let out = crate::process::Out {
        code: 0,
        stdout: String::new(),
        stderr: String::new(),
    };
    for checked in [true, false] {
        assert_eq!(
            serde_json::to_value(preflight_outcome(&out, checked)).unwrap(),
            serde_json::json!({ "status": "passed", "pdf_x_checked": checked })
        );
    }
}

/// A runner whose stages answer what the test gives them.
struct FixedRunner {
    build: Result<Vec<String>, String>,
    panini: Result<Vec<TrialDiagnostic>, String>,
    preflight: Result<Preflight, String>,
}

impl TrialRunner for FixedRunner {
    fn run_build(&self, _: &Path) -> Result<Vec<String>, String> {
        self.build.clone()
    }
    fn run_panini(&self, _: &Path) -> Result<Vec<TrialDiagnostic>, String> {
        self.panini.clone()
    }
    fn run_preflight(&self, _: &Path) -> Result<Preflight, String> {
        self.preflight.clone()
    }
}

const G08007: &str = "golem build に失敗しました: style.toml:1:1: error[G08007]: style.toml に本文のフォントがありません。[fonts.body] を書いてください";

#[test]
fn adr0326_i2_a_failed_trial_names_each_failed_stage_with_its_text() {
    let failure = |stage, message: &str| TrialFailure {
        stage,
        message: message.into(),
    };
    let build_failed = || Err(G08007.to_owned());
    let panini_failed = || Err("panini が見つかりません。".to_owned());
    for (build, panini, want) in [
        (
            build_failed(),
            Ok(vec![]),
            vec![failure(TrialStage::Build, G08007)],
        ),
        (
            Ok(vec!["build/pdf".to_owned()]),
            panini_failed(),
            vec![failure(TrialStage::Panini, "panini が見つかりません。")],
        ),
        (
            build_failed(),
            panini_failed(),
            vec![
                failure(TrialStage::Build, G08007),
                failure(TrialStage::Panini, "panini が見つかりません。"),
            ],
        ),
        (Ok(vec![]), Ok(vec![]), vec![]),
    ] {
        let runner = FixedRunner {
            build,
            panini,
            preflight: Ok(PASSED),
        };
        let result = execute_trial(Path::new("trial"), None, &runner).unwrap();
        assert_eq!(result.failures, want);
        assert_eq!(result.status == TrialStatus::Failed, !want.is_empty());
    }
}

#[test]
fn adr0326_i3_a_trial_that_was_not_typeset_leaves_the_preflight_unrun() {
    let runner = FixedRunner {
        build: Err(G08007.into()),
        panini: Ok(vec![]),
        preflight: Ok(PASSED),
    };
    let result = execute_trial(Path::new("trial"), None, &runner).unwrap();
    assert_eq!(result.preflight, Preflight::Unrun { message: None });
    let again = execute_trial(Path::new("trial"), Some(&result), &runner).unwrap();
    assert_eq!(again.preflight, Preflight::Unrun { message: None });
}

// ADR 0326: the preflight of a typeset book is what golem answered, not the presence of a file
#[test]
fn preflight_follows_the_exit_code_of_golem() {
    let out = |code, stderr: &str| crate::process::Out {
        code,
        stdout: String::new(),
        stderr: stderr.into(),
    };
    assert_eq!(preflight_outcome(&out(0, ""), true), PASSED);
    assert_eq!(
        preflight_outcome(&out(1, "error[G09014]\n"), true),
        Preflight::Failed {
            message: "error[G09014]".into()
        }
    );
    for code in [2, -1] {
        assert_eq!(
            preflight_outcome(&out(code, ""), true),
            Preflight::Unrun {
                message: Some(format!(
                    "error[A21014]: golem preflight が終了コード {code} で終わりました"
                ))
            }
        );
    }
    let not_started = FixedRunner {
        build: Ok(vec![]),
        panini: Err("panini".into()),
        preflight: Err("golem を動かせませんでした".into()),
    };
    assert_eq!(
        execute_trial(Path::new("trial"), None, &not_started)
            .unwrap()
            .preflight,
        Preflight::Unrun {
            message: Some("golem を動かせませんでした".into())
        }
    );
}
