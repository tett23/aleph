//! The lists of the fonts beside the outputs (docs/adr/0375), with a Golem and a ktav that stand in.
use super::*;
use serde_json::Value;

const SECOND: &str = "fonts/Second.ttf";
const PREVIOUS: &str = "previous list";

/// What each target writes, the place of its list, and how it uses a font.
const TARGETS: [(&str, &str, &str, &str); 5] = [
    (
        "pdf",
        "build/pdf/book.pdf",
        "build/pdf/fonts.cdx.json",
        "pdf-subset",
    ),
    (
        "pdf-screen",
        "build/pdf-screen/book.pdf",
        "build/pdf-screen/fonts.cdx.json",
        "pdf-whole",
    ),
    (
        "pdf:bunko",
        "build/pdf-outputs/bunko/book.pdf",
        "build/pdf-outputs/bunko/fonts.cdx.json",
        "pdf-subset",
    ),
    (
        "html",
        "build/html/index.html",
        "build/font-bom/html/fonts.cdx.json",
        "html-bundle",
    ),
    (
        "epub",
        "build/epub/book.epub",
        "build/epub/fonts.cdx.json",
        "epub-bundle",
    ),
];

fn row(target: &str) -> (&'static str, &'static str, &'static str, &'static str) {
    *TARGETS.iter().find(|row| row.0 == target).unwrap()
}

pub(super) fn output(target: &str) -> &'static str {
    row(target).1
}

pub(super) fn list(target: &str) -> &'static str {
    row(target).2
}

/// The plan of `targets`, each with the font of the fixture when `fonts`.
pub(super) fn plan(f: &Fixture, targets: &[&str], fonts: bool) -> Value {
    let uses = targets
        .iter()
        .map(|target| (*target, row(target).3))
        .collect::<Vec<_>>();
    let mut plan = f.plan(&uses, true);
    if !fonts {
        plan["fonts"] = json!([]);
    }
    plan
}

/// What Golem tells of the list of one target of the plan.
fn bom(plan: &Value, target: &str) -> Value {
    let name = Path::new(output(target)).file_name().unwrap().to_str();
    let artifact = (target != "html")
        .then(|| json!({ "name": name, "sha256": crate::sha256::hex(b"new output") }));
    let fonts = plan["fonts"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|font| font["target"] == target)
        .collect::<Vec<_>>();
    json!({
        "path": list(target),
        "input": {
            "version": 1, "target": target,
            "generator": { "name": "golem", "version": "1.0.0" },
            "artifact": artifact,
            "fonts": fonts,
            "figureFonts": [{ "figure": "figures/図.pdf", "sha256": "0a", "names": ["ABCDEF+Helvetica"] }],
        }
    })
}

pub(super) fn boms(plan: &Value, targets: &[&str]) -> Value {
    targets.iter().map(|target| bom(plan, target)).collect()
}

/// A Golem that writes the outputs of `targets`, and tells of `boms` when there are any.
pub(super) fn set_golem(f: &Fixture, plan: &Value, targets: &[&str], boms: Option<&Value>) {
    set_golem_files(
        f,
        plan,
        &targets
            .iter()
            .map(|target| output(target))
            .collect::<Vec<_>>(),
        boms,
    );
}

fn set_golem_files(f: &Fixture, plan: &Value, outputs: &[&str], boms: Option<&Value>) {
    f.set_golem_done(plan, (outputs, "new output"), &notice(outputs, boms), "");
}

/// The notice that ends a build of `outputs`.
pub(super) fn notice(outputs: &[&str], boms: Option<&Value>) -> Value {
    let mut done = json!({
        "type": "build-complete", "version": 1, "planId": "plan-1", "files": outputs,
    });
    if let Some(boms) = boms {
        done["fontBoms"] = boms.clone();
    }
    done
}

/// A ktav that enables each font it is asked about.
pub(super) fn enables(f: &Fixture, args: &[String]) -> Result<Value, String> {
    let after = |flag: &str| &args[args.iter().position(|arg| arg == flag).unwrap() + 1];
    let mut report = f.report(
        after("--format"),
        after("--font-use"),
        "none",
        json!({ "status": "enabled" }),
        vec![],
    );
    let font = &mut report["fonts"][0];
    font["sha256"] = json!(after("--sha256"));
    match args.iter().position(|arg| arg == "--") {
        Some(at) => font["id"] = json!(args[at + 1]),
        // without an edition, by the writer's own permission
        None => {
            font["path"] = json!(after("--font-path"));
            font["manual_permission_id"] = json!("permission-1");
            font["manual_confirmation_eligible"] = json!(true);
        }
    }
    Ok(report)
}

pub(super) fn arguments(targets: &[&str]) -> Vec<String> {
    std::iter::once("build")
        .chain(targets.iter().flat_map(|target| ["--target", target]))
        .map(str::to_owned)
        .collect()
}

pub(super) type Answer<'a> = &'a mut dyn FnMut(&[String], &str) -> Result<Vec<u8>, String>;

pub(super) fn run(
    f: &Fixture,
    args: &[String],
    boms: FontBoms,
    stop: &Stop,
) -> Result<Option<Out>, String> {
    super::super::build(
        &f.golem,
        &f.root,
        &f.locks(),
        (args, boms),
        stop,
        &mut |args| enables(f, args),
        &mut |_| None,
    )
    .map(|out| out.map(|(out, _)| out))
}

/// The writer's own build.
pub(super) fn export(f: &Fixture, targets: &[&str], ktav: Answer) -> Result<Option<Out>, String> {
    run(f, &arguments(targets), FontBoms::Write(ktav), &Stop::NEVER)
}

/// The list a ktav writes for an input. Its bytes are not those that JSON would be written with
/// again.
pub(super) fn answer(input: &str) -> Vec<u8> {
    let input: Value = serde_json::from_str(input).unwrap();
    format!("{{ \"一覧\" :  {} }}\r\n\n", input["target"]).into_bytes()
}

/// An export that must succeed, with the inputs that ktav got.
fn exported(f: &Fixture, targets: &[&str]) -> Vec<Value> {
    let mut inputs = Vec::new();
    let out = export(f, targets, &mut |args, input| {
        assert_eq!(
            args,
            [
                "license",
                "bom",
                "--project",
                f.root.to_str().unwrap(),
                "--require-approved"
            ]
        );
        inputs.push(serde_json::from_str(input).unwrap());
        Ok(answer(input))
    })
    .unwrap()
    .unwrap();
    assert_eq!(out.code, 0);
    inputs
}

fn no_ktav(_: &[String], _: &str) -> Result<Vec<u8>, String> {
    panic!("ktav must not write a list")
}

fn built(f: &Fixture) -> BTreeMap<PathBuf, String> {
    snapshot(&f.root.join("build"))
}

fn read(f: &Fixture, path: &str) -> Option<Vec<u8>> {
    fs::read(f.root.join(path)).ok()
}

/// A project with an earlier output and list of each target, and of a galley.
fn project_with_lists() -> Fixture {
    let f = Fixture::new();
    for (_, output, list, _) in TARGETS {
        f.write(output, "previous output");
        f.write(list, PREVIOUS);
    }
    f.write("build/galley/book.pdf", "previous output");
    f
}

fn assert_list(f: &Fixture, target: &str) {
    let expected = format!("{{ \"一覧\" :  \"{target}\" }}\r\n\n");
    assert_eq!(
        read(f, list(target)).as_deref(),
        Some(expected.as_bytes()),
        "{target}"
    );
}

fn assert_kept(f: &Fixture, targets: &[&str]) {
    for target in targets {
        assert_eq!(
            read(f, list(target)).as_deref(),
            Some(PREVIOUS.as_bytes()),
            "{target}"
        );
    }
}

#[test]
fn adr0375_i1_i2_i7_i8_each_output_gets_the_bytes_of_ktav_beside_it() {
    let all = TARGETS.map(|row| row.0);
    let rows: [(&[&str], bool); 8] = [
        (&["pdf"], false),
        (&["pdf"], true),
        (&["pdf-screen"], true),
        (&["pdf:bunko"], true),
        (&["html"], true),
        (&["epub"], true),
        (&["html", "epub"], true),
        (&all, true),
    ];
    for (targets, fonts) in rows {
        for before in [false, true] {
            let f = if before {
                project_with_lists()
            } else {
                Fixture::new()
            };
            let plan = plan(&f, targets, fonts);
            set_golem(&f, &plan, targets, Some(&boms(&plan, targets)));
            let inputs = exported(&f, targets);
            assert_eq!(inputs.len(), targets.len());
            for (target, mut input) in targets.iter().zip(inputs) {
                assert_list(&f, target);
                if *target != "html" {
                    let placed = crate::sha256::file_hex(&f.root.join(output(target))).unwrap();
                    assert_eq!(input["artifact"]["sha256"], placed);
                }
                for font in input["fonts"].as_array_mut().unwrap() {
                    let id = font.as_object_mut().unwrap().remove("id");
                    assert_eq!(id, Some(json!(FONT_ID)));
                }
                assert_eq!(input, bom(&plan, target)["input"]);
            }
            let site = snapshot(&f.root.join("build/html"));
            assert!(!site.contains_key(Path::new("fonts.cdx.json")));
        }
    }
}

#[test]
fn adr0375_i4_i5_a_list_goes_when_the_fonts_are_no_longer_bundled() {
    for target in ["html", "epub"] {
        let f = project_with_lists();
        let plan = plan(&f, &[target], false);
        set_golem(&f, &plan, &[target], Some(&json!([])));
        let out = export(&f, &[target], &mut no_ktav).unwrap().unwrap();
        assert_eq!(out.code, 0);
        assert_eq!(read(&f, output(target)).unwrap(), b"new output");
        assert_eq!(read(&f, list(target)), None, "{target}");
        let others = TARGETS.map(|row| row.0);
        assert_kept(
            &f,
            &others
                .into_iter()
                .filter(|other| *other != target)
                .collect::<Vec<_>>(),
        );
    }
}

#[test]
fn adr0375_i5_the_lists_of_other_targets_stay() {
    let f = project_with_lists();
    let plan = plan(&f, &["pdf"], true);
    set_golem(&f, &plan, &["pdf"], Some(&boms(&plan, &["pdf"])));
    let mut expected = built(&f);
    exported(&f, &["pdf"]);
    for path in [output("pdf"), list("pdf")] {
        let inside = Path::new(path).strip_prefix("build").unwrap();
        let digest = crate::sha256::file_hex(&f.root.join(path)).unwrap();
        assert_ne!(expected.insert(inside.into(), digest.clone()), Some(digest));
    }
    assert_eq!(built(&f), expected);
}

#[test]
fn adr0375_i6_a_galley_text_and_markdown_ask_for_no_list_and_keep_every_one() {
    let galley = ["build", "--galley"].map(str::to_owned).to_vec();
    // the arguments, the plan's targets, the output, and what Golem tells of the lists
    let rows = [
        (
            galley.clone(),
            "pdf",
            "build/galley/book.pdf",
            Some(json!([])),
        ),
        (galley, "pdf", "build/galley/book.pdf", None),
        (
            arguments(&["markdown"]),
            "markdown",
            "build/markdown/a.md",
            Some(json!([])),
        ),
        (
            arguments(&["markdown"]),
            "markdown",
            "build/markdown/a.md",
            None,
        ),
        (
            arguments(&["text", "markdown"]),
            "markdown",
            "build/markdown/a.md",
            Some(json!([])),
        ),
        (arguments(&["text"]), "text", "build/text/a.txt", None),
    ];
    for (args, target, output, boms) in rows {
        let f = project_with_lists();
        let plan = if target == "pdf" {
            plan(&f, &["pdf"], true)
        } else {
            json!({ "type": "font-plan", "version": 1, "planId": "plan-1", "targets": [target], "fonts": [] })
        };
        set_golem_files(&f, &plan, &[output], boms.as_ref());
        let out = run(&f, &args, FontBoms::Write(&mut no_ktav), &Stop::NEVER)
            .unwrap()
            .unwrap();
        assert_eq!(out.code, 0, "{args:?}");
        assert_eq!(read(&f, output).unwrap(), b"new output");
        assert_kept(&f, &TARGETS.map(|row| row.0));
    }
}

#[test]
fn adr0375_i6_an_output_preview_reads_no_list_and_keeps_the_build_folder() {
    for (target, word) in [
        (PreviewTarget::Pdf, "pdf"),
        (PreviewTarget::PdfScreen, "pdf-screen"),
        (PreviewTarget::Epub, "epub"),
    ] {
        let f = project_with_lists();
        let before = built(&f);
        let plan = plan(&f, &[word], true);
        for boms in [None, Some(boms(&plan, &[word])), Some(json!("broken"))] {
            set_golem(&f, &plan, &[word], boms.as_ref());
            let out = f.preview(target, |args| enables(&f, args)).unwrap();
            assert_eq!((out.code, out.files.len()), (0, 1), "{word}");
            assert_eq!(snapshot(&out.dir).len(), 1);
            assert_eq!(built(&f), before);
        }
    }
}

/// An export that stops before ktav starts, and asks for another Golem.
fn refused_golem(f: &Fixture, targets: &[&str], plan: &Value, boms: Option<&Value>) -> String {
    set_golem(f, plan, targets, boms);
    let before = built(f);
    let error = export(f, targets, &mut no_ktav).unwrap_err();
    assert!(error.contains("Golem を対応版にしてください"), "{error}");
    assert_eq!(built(f), before, "{error}");
    error
}

#[test]
fn adr0375_i3_a_golem_without_the_lists_places_nothing() {
    for (target, fonts) in [
        ("pdf", true),
        ("pdf", false),
        ("html", false),
        ("epub", true),
    ] {
        for boms in [None, Some(Value::Null)] {
            let f = project_with_lists();
            let plan = plan(&f, &[target], fonts);
            let error = refused_golem(&f, &[target], &plan, boms.as_ref());
            assert!(
                error.contains("フォントの一覧に対応していません"),
                "{error}"
            );
        }
    }
}

#[test]
fn adr0375_i2_i3_i8_a_notice_with_one_wrong_part_places_nothing() {
    const ALL: [&str; 4] = ["pdf", "pdf:bunko", "html", "epub"];
    /// Breaks one part of a notice that fits the plan.
    type Break = fn(&mut Value);
    fn of<'a>(boms: &'a mut Value, target: &str) -> &'a mut Value {
        &mut boms[ALL.iter().position(|other| *other == target).unwrap()]
    }
    fn without(boms: &mut Value, target: &str) {
        boms.as_array_mut()
            .unwrap()
            .retain(|bom| bom["input"]["target"] != target);
    }
    // what the text names, and the break
    let rows: [(&str, Break); 29] = [
        ("expected", |boms| *boms = json!("broken")),
        ("missing field", |boms| {
            of(boms, "pdf").as_object_mut().unwrap().remove("input");
        }),
        ("missing field", |boms| {
            of(boms, "pdf")["input"]
                .as_object_mut()
                .unwrap()
                .remove("fonts");
        }),
        ("pdf: fontBoms", |boms| without(boms, "pdf")),
        ("pdf:bunko: fontBoms", |boms| without(boms, "pdf:bunko")),
        ("html: fontBoms", |boms| without(boms, "html")),
        ("epub: fontBoms", |boms| without(boms, "epub")),
        ("html: path", |boms| {
            of(boms, "html")["path"] = json!("build/html/fonts.cdx.json")
        }),
        ("pdf: path", |boms| {
            of(boms, "pdf")["path"] = json!("build/pdf/other.json")
        }),
        ("pdf: path", |boms| {
            of(boms, "pdf")["path"] = json!("build/epub/fonts.cdx.json")
        }),
        ("pdf: path", |boms| {
            of(boms, "pdf")["path"] = json!("../build/pdf/fonts.cdx.json")
        }),
        ("pdf: path", |boms| {
            of(boms, "pdf")["path"] = json!("/build/pdf/fonts.cdx.json")
        }),
        ("pdf: path", |boms| {
            let twice = of(boms, "pdf").clone();
            boms.as_array_mut().unwrap().push(twice);
        }),
        ("pdf-screen: target", |boms| {
            of(boms, "pdf")["input"]["target"] = json!("pdf-screen")
        }),
        ("markdown: target", |boms| {
            let bom = json!({ "path": "build/markdown/fonts.cdx.json", "input": { "target": "markdown", "artifact": null, "fonts": [] } });
            boms.as_array_mut().unwrap().push(bom);
        }),
        ("pdf: fonts", |boms| {
            of(boms, "pdf")["input"]["fonts"] = json!([])
        }),
        ("pdf: fonts", |boms| {
            let fonts = &mut of(boms, "pdf")["input"]["fonts"];
            let twice = fonts[0].clone();
            fonts.as_array_mut().unwrap().push(twice);
        }),
        ("pdf: fonts", |boms| {
            of(boms, "pdf")["input"]["fonts"][0]["sha256"] = json!("0")
        }),
        ("pdf: fonts", |boms| {
            of(boms, "pdf")["input"]["fonts"][0]["face"] = json!(1)
        }),
        ("pdf: fonts", |boms| {
            of(boms, "pdf")["input"]["fonts"][0]["path"] = json!(SECOND)
        }),
        ("pdf: fonts", |boms| {
            of(boms, "pdf")["input"]["fonts"][0]["use"] = json!("pdf-whole")
        }),
        ("pdf: fonts", |boms| {
            of(boms, "pdf")["input"]["fonts"][0]["target"] = json!("epub")
        }),
        ("pdf: fonts", |boms| {
            of(boms, "pdf")["input"]["fonts"][0]["documents"] = json!([])
        }),
        ("pdf: fonts", |boms| {
            of(boms, "pdf")["input"]["fonts"][0]["id"] = json!("catalog:other")
        }),
        ("pdf: artifact", |boms| {
            of(boms, "pdf")["input"]["artifact"] = Value::Null
        }),
        ("epub: artifact", |boms| {
            of(boms, "epub")["input"]["artifact"]["name"] = json!("none.epub")
        }),
        // right in the folder of the output, and not of another one
        ("pdf: artifact", |boms| {
            of(boms, "pdf")["input"]["artifact"]["name"] = json!("../epub/book.epub")
        }),
        ("pdf: artifact", |boms| {
            of(boms, "pdf")["input"]["artifact"]["sha256"] = json!(crate::sha256::hex(b"other"))
        }),
        ("epub: artifact", |boms| {
            of(boms, "epub")["input"]["artifact"]["sha256"] = json!(crate::sha256::hex(b"other"))
        }),
    ];
    for (named, break_one) in rows {
        let f = project_with_lists();
        let mut plan = plan(&f, &ALL, true);
        plan["targets"]
            .as_array_mut()
            .unwrap()
            .push("markdown".into());
        let mut given = boms(&plan, &ALL);
        break_one(&mut given);
        set_golem(&f, &plan, &ALL, Some(&given));
        let before = built(&f);
        let error = run(
            &f,
            &["build".to_owned()],
            FontBoms::Write(&mut no_ktav),
            &Stop::NEVER,
        )
        .unwrap_err();
        assert!(
            error.contains("材料が、確かめた計画と合いません") && error.contains("対応版"),
            "{named}: {error}"
        );
        assert!(error.contains(named), "{named}: {error}");
        assert_eq!(built(&f), before, "{named}");
    }
}

/// A plan of one target with the font of the fixture, whose edition is chosen, and a second one
/// with a permission alone.
fn two_fonts(f: &Fixture, target: &str) -> Value {
    fs::write(f.root.join(SECOND), b"second font").unwrap();
    let mut plan = plan(f, &[target], true);
    let mut second = plan["fonts"][0].clone();
    second["path"] = json!(SECOND);
    second["sha256"] = json!(crate::sha256::hex(b"second font"));
    plan["fonts"].as_array_mut().unwrap().insert(0, second);
    plan
}

#[test]
fn adr0375_i1_i7_only_the_fonts_with_a_chosen_edition_get_its_id() {
    for id in [FONT_ID, "system:/System/Library/Fonts/ヒラギノ明朝.ttc:0"] {
        let f = Fixture::new();
        fs::write(
            f.root.join(".aleph/font-approvals.json"),
            json!([{ "path": FONT, "face": 0, "sha256": f.digest, "id": id }]).to_string(),
        )
        .unwrap();
        let plan = two_fonts(&f, "pdf");
        let told = boms(&plan, &["pdf"]);
        set_golem(&f, &plan, &["pdf"], Some(&told));
        let inputs = exported(&f, &["pdf"]);
        let mut expected = told[0]["input"].clone();
        expected["fonts"][1]["id"] = json!(id);
        assert_eq!(inputs, [expected]);
        assert_list(&f, "pdf");
    }
}

#[test]
fn adr0375_i3_a_second_list_that_fails_places_neither() {
    let f = project_with_lists();
    let targets = ["pdf", "epub"];
    let plan = plan(&f, &targets, true);
    set_golem(&f, &plan, &targets, Some(&boms(&plan, &targets)));
    let before = built(&f);
    let mut asked = 0;
    let error = export(&f, &targets, &mut |_, input| {
        asked += 1;
        match asked {
            1 => Ok(answer(input)),
            _ => Err("the font is not approved".into()),
        }
    })
    .unwrap_err();
    assert_eq!(asked, 2);
    assert!(error.contains("the font is not approved"), "{error}");
    let named = PathBuf::from(list("epub")).display().to_string();
    assert!(error.contains(&named), "{error}");
    assert_eq!(built(&f), before);
}

#[test]
fn adr0375_i3_a_stop_during_the_lists_places_nothing_and_starts_no_other_ktav() {
    let targets = ["pdf", "html", "epub"];
    for last in 1..=targets.len() {
        let f = project_with_lists();
        let plan = plan(&f, &targets, true);
        set_golem(&f, &plan, &targets, Some(&boms(&plan, &targets)));
        let before = f.placed();
        let stops = Stops::default();
        let number = stops.new_stop("page".into());
        let mut asked = 0;
        let out = stops.run(number, |stop| {
            let mut ktav = |_: &[String], input: &str| {
                asked += 1;
                if asked == last {
                    stops.stop(number);
                }
                Ok(answer(input))
            };
            run(&f, &arguments(&targets), FontBoms::Write(&mut ktav), stop)
        });
        assert_eq!(out, Ok(None));
        assert_eq!(asked, last);
        adr0353_nothing_placed(&f, &before);
    }
}

#[test]
fn adr0375_i3_a_stop_after_the_lists_places_nothing() {
    for step in [Step::Locked, Step::Combined, Step::Ready] {
        let f = project_with_lists();
        let plan = plan(&f, &["pdf"], true);
        set_golem(&f, &plan, &["pdf"], Some(&boms(&plan, &["pdf"])));
        let before = f.placed();
        let stops = std::rc::Rc::new(Stops::default());
        let number = stops.new_stop("page".into());
        let stopper = stops.clone();
        AT_STEP.set(Some(Box::new(move |at| {
            if at == Some(step) {
                stopper.stop(number);
            }
        })));
        let out = stops.run(number, |stop| {
            let mut ktav = |_: &[String], input: &str| Ok(answer(input));
            run(&f, &arguments(&["pdf"]), FontBoms::Write(&mut ktav), stop)
        });
        AT_STEP.set(None);
        assert_eq!(out, Ok(None), "{step:?}");
        adr0353_nothing_placed(&f, &before);
    }
}

/// An export with the ktav of the script, started as the app does.
fn export_with(f: &Fixture, script: &str) -> Result<Option<Out>, String> {
    let dir = f.dir.path();
    let ktav = testkit::fake_tool(dir, "ktav", script);
    let catalog = crate::ktav_library::KtavCatalog::Custom {
        path: dir.join("catalog"),
    };
    export(f, &["pdf"], &mut |args, input| {
        crate::ktav_library::font_bom(None, &ktav, &catalog, &f.root, args, input, &Stop::NEVER)
    })
}

#[test]
fn adr0375_i1_i3_the_list_is_what_the_ktav_process_wrote_or_nothing_is_placed() {
    let answers = "case \"$*\" in *--help*) exit 0 ;; esac\n";
    let refusal = r#"{"code":"font_not_approved","message":"not approved"}"#;
    // what ktav does, and the text of the error; none for a list
    let rows = [
        ("cat\n".to_owned(), None),
        (
            format!("{answers}cat > /dev/null\nprintf '%s' '{refusal}' >&2\nexit 1\n"),
            Some("not approved"),
        ),
        (
            format!("{answers}printf '{{\"bomFormat\":'\nexit 3\n"),
            Some("終了コード 3"),
        ),
        (
            format!("{answers}cat > /dev/null\nprintf '{{\"bomFormat\":'\n"),
            Some("ktav の結果を読み取れませんでした"),
        ),
        (
            "echo \"error: unrecognized subcommand 'bom'\" >&2\nexit 2\n".to_owned(),
            Some("この ktav はフォントの一覧に対応していません"),
        ),
    ];
    for (script, refused) in rows {
        let f = project_with_lists();
        let plan = plan(&f, &["pdf"], true);
        set_golem(&f, &plan, &["pdf"], Some(&boms(&plan, &["pdf"])));
        let before = built(&f);
        let out = export_with(&f, &script);
        match refused {
            None => {
                assert_eq!(out.unwrap().unwrap().code, 0);
                let mut input = bom(&plan, "pdf")["input"].clone();
                input["fonts"][0]["id"] = json!(FONT_ID);
                assert_eq!(
                    read(&f, list("pdf")).unwrap(),
                    input.to_string().into_bytes()
                );
            }
            Some(text) => {
                let error = out.unwrap_err();
                assert!(error.contains(text), "{error}");
                assert_eq!(built(&f), before, "{error}");
            }
        }
    }
}
