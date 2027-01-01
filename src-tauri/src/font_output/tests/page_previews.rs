//! The previews of the pages and of the text in the app's cache (docs/adr/0377).
use super::font_bom::{boms, enables, export, list, notice, output, plan};
use super::*;
use crate::sha256;
use serde_json::Value;

const EXPORTED: [&str; 4] = ["pdf", "pdf:bunko", "html", "epub"];

fn bunko() -> PagePreview {
    PagePreview::NamedPdf {
        name: "bunko".into(),
        source_map: true,
    }
}

/// Each output with its target in the plan, its folder from `build/`, and Golem's arguments.
fn outputs() -> [(PagePreview, &'static str, &'static str, &'static str); 4] {
    [
        (PagePreview::Html, "html", "html", "--target html"),
        (PDF, "pdf", "pdf", "--target pdf --source-map"),
        (
            bunko(),
            "pdf:bunko",
            "pdf-outputs/bunko",
            "--target pdf:bunko --source-map",
        ),
        (PagePreview::Galley, "pdf", "galley", "--galley"),
    ]
}

/// What a preview did, without its folder.
fn built(f: &Fixture, output: &PagePreview) -> PreviewBuild {
    f.page_preview(output, &Stop::NEVER, |args| enables(f, args))
        .unwrap()
        .unwrap()
}

#[test]
fn adr0375_i10_adr0377_i1_i5_each_output_is_placed_in_the_cache_as_golem_reported_it() {
    for (output, target, folder, arguments) in outputs() {
        for exported in [false, true] {
            let f = Fixture::new();
            if exported {
                f.write(&format!("build/{folder}/book"), "exported");
                f.write("build/pdf/fonts.cdx.json", "a list");
            }
            let before = snapshot(&f.root);
            let plan = plan(&f, &[target], true);
            let files = ["a", "parts/b"].map(|file| format!("build/{folder}/{file}"));
            let paths = files.each_ref().map(String::as_str);
            for boms in [None, Some(json!("broken")), Some(boms(&plan, &[target]))] {
                let mut done = json!({
                    "type": "build-complete", "version": 1, "planId": "plan-1", "files": files,
                });
                if let Some(boms) = boms {
                    done["fontBoms"] = boms;
                }
                f.set_golem_done(&plan, (&paths, "new output"), &done, "");
                let out = built(&f, &output);
                assert_eq!(out.code, 0);
                assert_eq!(
                    out.files
                        .iter()
                        .map(|file| Path::new("build").join(folder).join(file))
                        .collect::<Vec<_>>(),
                    files.each_ref().map(PathBuf::from)
                );
                assert_eq!(
                    snapshot(&out.dir).into_keys().collect::<Vec<_>>(),
                    out.files
                );
                assert_eq!(snapshot(&f.root), before);
                assert_eq!(f.root.join("build").exists(), exported);
                let given = fs::read_to_string(f.dir.path().join("arguments")).unwrap();
                assert!(
                    given.starts_with(&format!(
                        "build --format json {arguments} --font-approval --staging-dir "
                    )),
                    "{given}"
                );
            }
        }
    }
}

#[test]
fn adr0377_i5_the_folder_of_each_output_is_known_before_it_is_built() {
    let f = Fixture::new();
    let project = sha256::hex(
        f.root
            .canonicalize()
            .unwrap()
            .as_os_str()
            .as_encoded_bytes(),
    );
    for (output, target, folder, _) in outputs() {
        let place = f.page_place(&output);
        assert_eq!(
            place,
            f.cache()
                .canonicalize()
                .unwrap()
                .join("page-preview")
                .join(&project)
                .join(folder)
                .join("build")
                .join(folder)
        );
        assert!(!place.exists());
        f.set_golem(
            &plan(&f, &[target], true),
            &format!("build/{folder}/book"),
            "",
        );
        assert_eq!(built(&f, &output).dir, place);
    }
}

#[test]
fn adr0377_i1_a_preview_takes_only_its_outputs_and_the_names_of_pdfs() {
    let read = |value: Value| serde_json::from_value::<PagePreview>(value);
    for value in [
        json!("pdf"),
        json!({ "kind": "epub" }),
        json!({ "kind": "pdf" }),
        json!({ "kind": "named-pdf", "sourceMap": true }),
    ] {
        assert!(read(value.clone()).is_err(), "{value}");
    }
    for value in [
        json!({ "kind": "html" }),
        json!({ "kind": "galley" }),
        json!({ "kind": "pdf", "sourceMap": false }),
        json!({ "kind": "named-pdf", "name": "bunko", "sourceMap": true }),
    ] {
        assert!(read(value.clone()).is_ok(), "{value}");
    }

    let f = Fixture::new();
    f.set_golem(&plan(&f, &["pdf"], true), "build/pdf/book.pdf", "");
    f.write("build/pdf/book.pdf", "exported");
    let before = f.placed();
    for name in ["PDF:Bunko", "Bunko", "../x", "a/b", "con", "", "-a"] {
        let value = json!({ "kind": "named-pdf", "name": name, "sourceMap": true });
        let output = read(value).unwrap();
        let error = f
            .page_preview(&output, &Stop::NEVER, |_| panic!("no ktav starts"))
            .unwrap_err();
        assert!(error.contains(name), "{error}");
        assert!(page_preview_dir(&f.cache(), &f.root, &output).is_err());
    }
    assert!(!f.dir.path().join("runs").exists(), "Golem started");
    assert_eq!(f.placed(), before);
}

#[test]
fn adr0377_i1_i4_i5_a_refused_or_failed_preview_keeps_the_previous_one() {
    // what Golem does after the approval, and the reason shown; none for a failure of Golem
    let rows = [
        (None, "「出力フォントを確認…」"),
        (Some("printf 'different' > fonts/Body.ttf"), "SHA-256"),
        (Some("STRAY"), "stray"),
        (Some("exit 3"), ""),
    ];
    for (output, target, folder, _) in outputs() {
        for (mutate, reason) in rows {
            let f = Fixture::new();
            f.write(&format!("build/{folder}/book"), "exported");
            let plan = plan(&f, &[target], true);
            f.set_golem(&plan, &format!("build/{folder}/first"), "");
            built(&f, &output);
            fs::remove_file(f.dir.path().join("approved")).unwrap();
            let build = snapshot(&f.root.join("build"));
            let kept = snapshot(&f.page_place(&output));
            assert_eq!(kept.len(), 1);

            let stray = format!(
                "mkdir -p \"$stage/build/{folder}\"; printf x > \"$stage/build/{folder}/stray\""
            );
            let mutation = mutate.unwrap_or("").replace("STRAY", &stray);
            f.set_golem(&plan, &format!("build/{folder}/book"), &mutation);
            let second = f.page_preview(&output, &Stop::NEVER, |args| {
                let mut report = enables(&f, args)?;
                if mutate.is_none() {
                    report["status"] = json!("review");
                    report["fonts"][0]["status"] = json!("review");
                    report["fonts"][0]["selection"] =
                        json!({ "status": "disabled", "reason": "embedded_license_unverified" });
                }
                Ok(report)
            });
            if reason.is_empty() {
                let out = second.unwrap().unwrap();
                assert_eq!((out.code, out.files), (3, vec![]));
            } else {
                let error = second.unwrap_err();
                assert!(error.contains(reason), "{error}");
            }
            assert_eq!(f.approved(), mutate.is_some(), "{folder} {mutate:?}");
            assert_eq!(snapshot(&f.page_place(&output)), kept, "{mutate:?}");
            assert_eq!(snapshot(&f.root.join("build")), build, "{mutate:?}");
        }
    }
}

/// What a writer does in a sequence.
#[derive(Clone, Copy, Debug)]
enum Act {
    Export(&'static [&'static str]),
    FailedExport,
    StoppedExport,
    GalleyExport,
    /// The place of the output in `outputs`.
    Preview(usize),
    FailedPreview,
}

const ACTS: [Act; 10] = [
    Act::Export(&["pdf"]),
    Act::Export(&EXPORTED),
    Act::FailedExport,
    Act::StoppedExport,
    Act::GalleyExport,
    Act::Preview(0),
    Act::Preview(1),
    Act::Preview(2),
    Act::Preview(3),
    Act::FailedPreview,
];

/// A Golem whose outputs have the text `text`, and that tells of their lists.
fn golem_writing(f: &Fixture, targets: &[&str], text: &str) {
    let plan = plan(f, targets, true);
    let mut boms = boms(&plan, targets);
    for bom in boms.as_array_mut().unwrap() {
        if !bom["input"]["artifact"].is_null() {
            bom["input"]["artifact"]["sha256"] = json!(sha256::hex(text.as_bytes()));
        }
    }
    let outputs: Vec<_> = targets.iter().map(|target| output(target)).collect();
    let done = notice(&outputs, Some(&boms));
    f.set_golem_done(&plan, (&outputs, text), &done, "");
}

/// A list as ktav writes it: it has the SHA-256 of its output.
fn hashed(input: &str) -> Vec<u8> {
    let input: Value = serde_json::from_str(input).unwrap();
    let hash = &input["artifact"]["sha256"];
    json!({ "metadata": { "component": { "hashes": [{ "alg": "SHA-256", "content": hash }] } } })
        .to_string()
        .into_bytes()
}

/// Does one act, whose outputs have the text `text`; whether it placed an export of the site.
fn act(f: &Fixture, act: Act, text: &str) -> bool {
    let stop_at = |step: Option<Step>, run: &mut dyn FnMut(&Stop)| {
        let stops = std::rc::Rc::new(Stops::default());
        let number = stops.new_stop("page".into());
        let stopper = stops.clone();
        AT_STEP.set(Some(Box::new(move |at| {
            if at == step {
                stopper.stop(number);
            }
        })));
        stops
            .run(number, |stop| {
                run(stop);
                Ok(Some(()))
            })
            .unwrap();
        AT_STEP.set(None);
    };
    match act {
        Act::Export(targets) => {
            golem_writing(f, targets, text);
            let out = export(f, targets, &mut |_, input| Ok(hashed(input)));
            assert_eq!(out.unwrap().unwrap().code, 0);
            targets.contains(&"html")
        }
        Act::FailedExport => {
            golem_writing(f, &EXPORTED, text);
            export(f, &EXPORTED, &mut |_, _| Err("ktav failed".into())).unwrap_err();
            false
        }
        Act::StoppedExport => {
            golem_writing(f, &EXPORTED, text);
            stop_at(Some(Step::Ready), &mut |stop| {
                let args = font_bom::arguments(&EXPORTED);
                let mut ktav = |_: &[String], input: &str| Ok(hashed(input));
                let out = font_bom::run(f, &args, FontBoms::Write(&mut ktav), stop);
                assert_eq!(out, Ok(None));
            });
            false
        }
        Act::GalleyExport => {
            f.set_golem(&plan(f, &["pdf"], true), "build/galley/book.pdf", "");
            let args = ["build", "--galley"].map(str::to_owned);
            let out = font_bom::run(f, &args, FontBoms::Skip, &Stop::NEVER);
            assert_eq!(out.unwrap().unwrap().code, 0);
            false
        }
        Act::Preview(at) => {
            let (preview, target, folder, _) = &outputs()[at];
            let plan = plan(f, &[target], true);
            f.set_golem(&plan, &format!("build/{folder}/preview"), "");
            assert_eq!(built(f, preview).code, 0);
            false
        }
        Act::FailedPreview => {
            f.set_golem(&plan(f, &["pdf"], true), "build/pdf/preview", "exit 1");
            assert_eq!(built(f, &PDF).code, 1);
            false
        }
    }
}

#[test]
fn adr0377_i1_i2_i3_the_lists_match_their_outputs_after_every_two_acts() {
    for first in ACTS {
        for second in ACTS {
            let f = Fixture::new();
            let mut site = None;
            for (at, one) in [Act::Export(&EXPORTED), first, second]
                .into_iter()
                .enumerate()
            {
                let before = snapshot(&f.root.join("build"));
                if act(&f, one, &format!("output {at}")) {
                    site = Some(snapshot(&f.root.join("build/html")));
                }
                let after = snapshot(&f.root.join("build"));
                if !matches!(one, Act::Export(_) | Act::GalleyExport) {
                    assert_eq!(after, before, "{first:?} {second:?} {one:?}");
                }
                for target in EXPORTED {
                    let text = fs::read_to_string(f.root.join(list(target))).unwrap();
                    let list: Value = serde_json::from_str(&text).unwrap();
                    if target == "html" {
                        assert_eq!(Some(snapshot(&f.root.join("build/html"))), site);
                    } else {
                        let bytes = fs::read(f.root.join(output(target))).unwrap();
                        assert_eq!(
                            list["metadata"]["component"]["hashes"][0]["content"],
                            sha256::hex(&bytes),
                            "{target} after {first:?} {second:?}"
                        );
                    }
                }
            }
        }
    }
}

#[test]
fn adr0377_i1_a_galley_that_was_exported_stays_when_its_pages_are_previewed() {
    let f = Fixture::new();
    act(&f, Act::GalleyExport, "");
    let exported = snapshot(&f.root.join("build"));
    assert_eq!(exported.len(), 1);
    act(&f, Act::Preview(3), "");
    assert_eq!(snapshot(&f.root.join("build")), exported);
    assert_eq!(snapshot(&f.page_place(&PagePreview::Galley)).len(), 1);
}
