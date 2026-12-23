use super::*;
use crate::fsops::testdir::fresh;

fn fixture() -> Plan {
    let workspace = fresh("tree-move");
    fs::create_dir_all(workspace.join("a/draft/children")).unwrap();
    fs::create_dir_all(workspace.join("b")).unwrap();
    fs::write(workspace.join("a/draft/children/page.gm"), "本文").unwrap();
    Plan {
        from: workspace.join("a/draft"),
        to: workspace.join("b/draft"),
        rename: false,
        workspace,
        documents: Vec::new(),
        directories: Vec::new(),
        writes: Vec::new(),
    }
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0100_i1_i3_move_preserves_names_and_descendants_without_overwrite() {
    let plan = fixture();
    let stay = plan.to.parent().unwrap().join("stay.gm");
    fs::write(&stay, "stay").unwrap();
    assert!(
        apply(&plan, std::slice::from_ref(&plan.workspace), None)
            .unwrap()
            .moved
    );
    assert!(!plan.from.exists());
    assert_eq!(
        fs::read_to_string(plan.to.join("children/page.gm")).unwrap(),
        "本文"
    );
    assert_eq!(fs::read_to_string(stay).unwrap(), "stay");
}

#[test]
fn adr0100_i2_i3_same_parent_root_nested_workspace_and_collision_are_refused() {
    let mut plan = fixture();
    let dest = plan.to.clone();
    plan.to = plan.from.clone();
    assert!(apply(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    plan.to = plan.from.join("children/draft");
    assert!(apply(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    plan.to = dest;
    assert!(apply(
        &plan,
        &[plan.workspace.clone(), plan.workspace.join("a")],
        None
    )
    .is_err());
    assert!(apply(
        &plan,
        &[plan.workspace.clone(), plan.workspace.join("b")],
        None
    )
    .is_err());
    fs::create_dir(&plan.to).unwrap();
    let other = plan.to.join("keep.gm");
    fs::write(&other, "different").unwrap();
    assert!(apply(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    assert_eq!(fs::read_to_string(other).unwrap(), "different");
    assert!(plan.from.exists());
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0100_i2_i3_project_nesting_protected_settings_and_symlinks_are_refused() {
    let mut plan = fixture();
    let project = plan.from.join("children");
    fs::write(project.join(MANIFEST), "nested").unwrap();
    fs::write(plan.workspace.join("b/manifest.toml"), "project").unwrap();
    assert!(apply(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    let alias = plan.workspace.join("link");
    platform::testkit::symlink(plan.to.parent().unwrap(), &alias);
    plan.to = alias.join("draft");
    assert!(apply(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    plan.from = project.join(MANIFEST);
    plan.to = plan.workspace.join(MANIFEST);
    assert!(apply(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
}

#[test]
fn adr0100_i2_i5_stale_directory_inventory_or_text_stops_before_moving() {
    let mut plan = fixture();
    let path = plan.from.join("children/page.gm");
    plan.documents.push(Document {
        path,
        text: "stale".into(),
    });
    assert!(apply(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    plan.documents.clear();
    plan.directories.push(Directory {
        path: plan.from.clone(),
        entries: Vec::new(),
    });
    assert!(apply(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    assert!(plan.from.exists());
    assert!(!plan.to.exists());
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0100_i2_i5_i7_failed_metadata_write_rolls_back_reference_and_path() {
    let mut plan = fixture();
    let chapter = plan.from.join("children/page.gm");
    let notes = plan.workspace.join("b/.aleph/notes.json");
    plan.writes = vec![
        DiskWrite {
            path: chapter.clone(),
            before: Some("本文".into()),
            after: "新しい参照".into(),
        },
        DiskWrite {
            path: notes.clone(),
            before: None,
            after: "{}".into(),
        },
    ];
    let outcome = stages(&plan, std::slice::from_ref(&plan.workspace), None, |p| {
        if p == notes {
            return Err("injected metadata failure".into());
        }
        Ok(())
    })
    .unwrap();
    assert!(!outcome.moved);
    assert!(outcome.error.unwrap().contains("injected metadata failure"));
    assert_eq!(fs::read_to_string(chapter).unwrap(), "本文");
    assert!(!plan.to.exists());
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0100_i3_i7_external_edits_and_failed_path_restore_are_reported_and_kept() {
    let mut plan = fixture();
    let chapter = plan.from.join("children/page.gm");
    let moved_chapter = plan.to.join("children/page.gm");
    let notes = plan.workspace.join("b/.aleph/notes.json");
    plan.writes = vec![
        DiskWrite {
            path: chapter,
            before: Some("本文".into()),
            after: "新しい参照".into(),
        },
        DiskWrite {
            path: notes.clone(),
            before: None,
            after: "{}".into(),
        },
    ];
    let outcome = stages(&plan, std::slice::from_ref(&plan.workspace), None, |p| {
        if p == notes {
            fs::write(&moved_chapter, "outside edit").unwrap();
            fs::create_dir(&plan.from).unwrap();
            return Err(at(p, "metadata failure"));
        }
        Ok(())
    })
    .unwrap();
    assert!(outcome.moved);
    let error = outcome.error.unwrap();
    for path in [&notes, &moved_chapter, &plan.from] {
        assert!(error.contains(path.to_str().unwrap()), "{error}");
    }
    assert_eq!(fs::read_to_string(moved_chapter).unwrap(), "outside edit");
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0100_i3_i7_rollback_keeps_external_text_that_happens_to_equal_the_planned_edit() {
    let mut plan = fixture();
    let chapter = plan.from.join("children/page.gm");
    let moved = plan.to.join("children/page.gm");
    plan.writes = vec![DiskWrite {
        path: chapter.clone(),
        before: Some("本文".into()),
        after: "同じ文".into(),
    }];
    let outcome = stages(&plan, std::slice::from_ref(&plan.workspace), None, |path| {
        assert_eq!(path, moved);
        fs::write(path, "同じ文").unwrap();
        Ok(())
    })
    .unwrap();
    assert!(!outcome.moved && outcome.error.is_some());
    assert_eq!(fs::read_to_string(chapter).unwrap(), "同じ文");
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0100_i4_i7_replaced_destination_is_not_reported_as_the_moved_item() {
    let mut plan = fixture();
    let elsewhere = plan.workspace.join("b/elsewhere");
    plan.writes.push(DiskWrite {
        path: plan.workspace.join("b/.aleph/notes.json"),
        before: None,
        after: "{}".into(),
    });
    let outcome = stages(&plan, std::slice::from_ref(&plan.workspace), None, |path| {
        fs::rename(&plan.to, &elsewhere).unwrap();
        fs::create_dir(&plan.to).unwrap();
        Err(at(path, "後続の編集に失敗しました"))
    })
    .unwrap();
    assert!(!outcome.moved);
    assert!(outcome.error.unwrap().contains(plan.to.to_str().unwrap()));
    assert!(elsewhere.join("children/page.gm").is_file());
    assert!(!plan.to.join("children/page.gm").exists());
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0100_i2_i5_new_reference_in_read_only_dependency_aborts_before_commit() {
    let mut plan = fixture();
    let dependency = plan.workspace.join("index.md");
    fs::write(&dependency, "no links").unwrap();
    plan.documents.push(Document {
        path: dependency.clone(),
        text: "no links".into(),
    });
    let notes = plan.workspace.join("b/.aleph/notes.json");
    plan.writes.push(DiskWrite {
        path: notes.clone(),
        before: None,
        after: "{}".into(),
    });
    let outcome = stages(&plan, std::slice::from_ref(&plan.workspace), None, |_| {
        fs::write(&dependency, "[[a/draft/children/page.gm]]").unwrap();
        Ok(())
    })
    .unwrap();
    assert!(!outcome.moved);
    assert!(outcome
        .error
        .unwrap()
        .contains(dependency.to_str().unwrap()));
    assert!(!notes.exists());
    assert!(plan.from.exists());
    assert!(!plan.to.exists());
}

// ---- the reference edits of a move made outside (docs/adr/0108) ----

fn written() -> (WritePlan, PathBuf, PathBuf) {
    let workspace = fresh("outside-move");
    fs::create_dir_all(workspace.join("ch")).unwrap();
    let a = workspace.join("ch/01.gm");
    let b = workspace.join("ch/02.gm");
    fs::write(&a, "![](img/a.png)").unwrap();
    fs::write(&b, "![](img/a.png)").unwrap();
    let plan = WritePlan {
        documents: vec![Document {
            path: a.clone(),
            text: "![](img/a.png)".into(),
        }],
        writes: vec![
            DiskWrite {
                path: a.clone(),
                before: Some("![](img/a.png)".into()),
                after: "![](sub/a.png)".into(),
            },
            DiskWrite {
                path: b.clone(),
                before: Some("![](img/a.png)".into()),
                after: "![](sub/a.png)".into(),
            },
        ],
        workspace,
    };
    (plan, a, b)
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0108_i6_the_edits_are_written_and_nothing_moves() {
    let (plan, a, b) = written();
    let outcome = apply_writes(&plan, std::slice::from_ref(&plan.workspace), None).unwrap();
    assert!(outcome.error.is_none() && !outcome.moved);
    assert_eq!(fs::read_to_string(a).unwrap(), "![](sub/a.png)");
    assert_eq!(fs::read_to_string(b).unwrap(), "![](sub/a.png)");
}

#[test]
fn adr0108_i6_a_text_changed_since_the_plan_stops_before_any_write() {
    let (plan, a, b) = written();
    fs::write(&b, "変えた").unwrap();
    assert!(apply_writes(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    assert_eq!(fs::read_to_string(a).unwrap(), "![](img/a.png)");
    let (mut plan, a, _) = written();
    plan.documents[0].text = "読んだ本文".into();
    assert!(apply_writes(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
    assert_eq!(fs::read_to_string(a).unwrap(), "![](img/a.png)");
    // a write outside the workspace is refused
    let (mut plan, _, _) = written();
    plan.writes[1].path = PathBuf::from("/tmp/elsewhere.gm");
    assert!(apply_writes(&plan, std::slice::from_ref(&plan.workspace), None).is_err());
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0108_i6_a_failed_write_puts_back_the_ones_written_in_reverse() {
    let (plan, a, b) = written();
    let outcome = write_stages(&plan, std::slice::from_ref(&plan.workspace), None, |p| {
        if p == b {
            return Err("injected failure".into());
        }
        Ok(())
    })
    .unwrap();
    assert!(outcome.error.unwrap().contains("injected failure"));
    assert!(outcome.remaining_writes.is_empty());
    assert_eq!(fs::read_to_string(a).unwrap(), "![](img/a.png)");
    assert_eq!(fs::read_to_string(b).unwrap(), "![](img/a.png)");
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0108_i6_a_write_that_cannot_go_back_is_reported() {
    let (plan, a, b) = written();
    let outcome = write_stages(&plan, std::slice::from_ref(&plan.workspace), None, |p| {
        if p == b {
            // someone edits the first file after it was written
            fs::write(&a, "ほかの変更").unwrap();
            return Err("injected failure".into());
        }
        Ok(())
    })
    .unwrap();
    assert_eq!(outcome.remaining_writes, vec![a.clone()]);
    assert_eq!(fs::read_to_string(a).unwrap(), "ほかの変更");
}

/// One chapter referenced from a manifest, two plot rows and a Markdown sheet of another folder, with the
/// edits that Golem's contract 2 returns for its rename (ADR 0071, ADR 0265).
fn renamed_chapter() -> Plan {
    let workspace = fresh("tree-rename");
    let book = workspace.join("book");
    fs::create_dir_all(book.join("chapters")).unwrap();
    fs::create_dir_all(workspace.join("notes")).unwrap();
    fs::write(book.join("chapters/old.gm"), "本文").unwrap();
    let edits = [
        (
            book.join(MANIFEST),
            "chapters = [\"chapters/old.gm\"] # 順序\n",
            "chapters = [\"chapters/new.gm\"] # 順序\n",
        ),
        (
            book.join("plot.csv"),
            "scene,file,memo\n一,chapters/old.gm,\"a, b\"\n二,chapters/old.gm,c\n",
            "scene,file,memo\n一,chapters/new.gm,\"a, b\"\n二,chapters/new.gm,c\n",
        ),
        (
            workspace.join("notes/index.md"),
            "[第一章](../book/chapters/old.gm#top)\n`chapters/old.gm`\n",
            "[第一章](../book/chapters/new.gm#top)\n`chapters/old.gm`\n",
        ),
    ];
    for (path, before, _) in &edits {
        fs::write(path, before).unwrap();
    }
    Plan {
        from: book.join("chapters/old.gm"),
        to: book.join("chapters/new.gm"),
        rename: true,
        workspace,
        documents: Vec::new(),
        directories: Vec::new(),
        writes: edits
            .into_iter()
            .map(|(path, before, after)| DiskWrite {
                path,
                before: Some(before.into()),
                after: after.into(),
            })
            .collect(),
    }
}

fn texts(plan: &Plan) -> Vec<Option<String>> {
    plan.writes
        .iter()
        .map(|w| read_optional(&w.path).unwrap())
        .collect()
}

fn befores(plan: &Plan) -> Vec<Option<String>> {
    plan.writes.iter().map(|w| w.before.clone()).collect()
}

fn afters(plan: &Plan) -> Vec<Option<String>> {
    plan.writes.iter().map(|w| Some(w.after.clone())).collect()
}

fn records_in(dir: &Path) -> usize {
    fs::read_dir(dir).map_or(0, |entries| entries.count())
}

/// Ends the rename like a terminated process after `writes` of its writes: no rollback runs.
fn interrupted(plan: &Plan, records: &Path, writes: usize) {
    let mut done = 0;
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        stages(
            plan,
            std::slice::from_ref(&plan.workspace),
            Some(records),
            |_| {
                if done == writes {
                    panic!("terminated before write {writes}");
                }
                done += 1;
                Ok(())
            },
        )
    }));
    assert!(result.is_err());
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0071_i1_a1_a_rename_writes_every_planned_reference_and_leaves_no_record() {
    let plan = renamed_chapter();
    let records = fresh("rename-records");
    let outcome = apply(&plan, std::slice::from_ref(&plan.workspace), Some(&records)).unwrap();
    assert!(outcome.moved);
    assert_eq!(outcome.error, None);
    assert!(!plan.from.exists());
    assert_eq!(fs::read_to_string(&plan.to).unwrap(), "本文");
    assert_eq!(texts(&plan), afters(&plan));
    assert_eq!(records_in(&records), 0);
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0071_i1_an_empty_folder_without_references_is_only_renamed() {
    let workspace = fresh("tree-rename-empty");
    fs::create_dir(workspace.join("empty")).unwrap();
    let plan = Plan {
        from: workspace.join("empty"),
        to: workspace.join("renamed"),
        rename: true,
        workspace,
        documents: Vec::new(),
        directories: Vec::new(),
        writes: Vec::new(),
    };
    let records = fresh("rename-records");
    assert!(
        apply(&plan, std::slice::from_ref(&plan.workspace), Some(&records))
            .unwrap()
            .moved
    );
    assert!(plan.to.is_dir());
    assert!(!plan.from.exists());
    assert_eq!(records_in(&records), 0);
}

// ADR 0071
#[test]
fn a_rename_stays_in_its_folder_and_never_replaces_an_item() {
    let mut plan = renamed_chapter();
    let new = plan.to.clone();
    let registered = [plan.workspace.clone()];
    plan.to = plan.workspace.join("notes/new.gm");
    assert!(apply(&plan, &registered, None).is_err());
    plan.to = plan.from.clone();
    assert!(apply(&plan, &registered, None).is_err());
    fs::write(&new, "別のシート").unwrap();
    plan.to = new.clone();
    assert!(apply(&plan, &registered, None).is_err());
    assert_eq!(fs::read_to_string(&new).unwrap(), "別のシート");
    let draft = plan.workspace.join("book/draft.toml");
    fs::write(&draft, "").unwrap();
    plan.from = draft;
    plan.to = plan.workspace.join("book/style.toml");
    assert!(apply(&plan, &registered, None).is_err());
    assert_eq!(texts(&plan), befores(&plan));
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0071_i3_a1_a_failed_second_write_restores_everything_and_a_retry_completes() {
    let plan = renamed_chapter();
    let records = fresh("rename-records");
    let mut calls = 0;
    let outcome = stages(
        &plan,
        std::slice::from_ref(&plan.workspace),
        Some(&records),
        |_| {
            calls += 1;
            if calls == 2 {
                return Err("injected write failure".into());
            }
            Ok(())
        },
    )
    .unwrap();
    assert!(!outcome.moved);
    assert!(outcome.error.unwrap().contains("injected write failure"));
    assert!(plan.from.exists());
    assert!(!plan.to.exists());
    assert_eq!(texts(&plan), befores(&plan));
    assert_eq!(records_in(&records), 0);
    let retry = apply(&plan, std::slice::from_ref(&plan.workspace), Some(&records)).unwrap();
    assert!(retry.moved);
    assert_eq!(texts(&plan), afters(&plan));
    assert_eq!(records_in(&records), 0);
}

// ADR 0336: a record keeps the 128 bits of an ID, and one written before reads as it was
#[test]
fn a_record_keeps_the_identity_of_the_moved_item() {
    for json in [
        r#"{"device":16777234,"inode":123456789}"#.to_owned(),
        format!(r#"{{"device":{},"inode":{}}}"#, u64::MAX, u128::MAX),
    ] {
        let identity: recovery::Identity = serde_json::from_str(&json).unwrap();
        assert_eq!(serde_json::to_string(&identity).unwrap(), json);
    }
}

#[cfg(windows)]
#[test]
fn adr0336_i2_a_move_and_a_write_refuse_before_they_leave_a_record() {
    let refusal = |error: String| assert!(error.contains("macOS の Aleph"), "{error}");
    let plan = renamed_chapter();
    let records = fresh("refused-records");
    let registered = std::slice::from_ref(&plan.workspace);
    refusal(apply(&plan, registered, Some(&records)).err().unwrap());
    assert!(plan.from.exists() && !plan.to.exists());
    assert_eq!(texts(&plan), befores(&plan));
    let (plan, a, _) = written();
    let registered = std::slice::from_ref(&plan.workspace);
    refusal(
        apply_writes(&plan, registered, Some(&records))
            .err()
            .unwrap(),
    );
    assert_eq!(fs::read_to_string(a).unwrap(), "![](img/a.png)");
    assert_eq!(records_in(&records), 0);
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0265_i2_a_rename_terminated_before_each_write_is_restored_from_the_record() {
    for writes in 0..3 {
        let plan = renamed_chapter();
        let records = fresh("rename-records");
        interrupted(&plan, &records, writes);
        assert!(plan.to.exists(), "terminated after {writes} writes");
        assert_eq!(records_in(&records), 1);
        assert!(recover(&records, &plan.workspace).unwrap());
        assert!(plan.from.exists());
        assert!(!plan.to.exists());
        assert_eq!(texts(&plan), befores(&plan));
        assert_eq!(records_in(&records), 0);
        assert!(!recover(&records, &plan.workspace).unwrap());
        let retry = apply(&plan, std::slice::from_ref(&plan.workspace), Some(&records)).unwrap();
        assert!(retry.moved);
        assert_eq!(texts(&plan), afters(&plan));
    }
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0265_i2_a_pending_record_is_restored_before_the_next_rename_starts() {
    let plan = renamed_chapter();
    let records = fresh("rename-records");
    interrupted(&plan, &records, 2);
    let retry = apply(&plan, std::slice::from_ref(&plan.workspace), Some(&records)).unwrap();
    assert!(retry.moved);
    assert_eq!(texts(&plan), afters(&plan));
    assert_eq!(records_in(&records), 0);
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0265_i2_an_outside_edit_after_the_termination_holds_the_recovery_and_keeps_the_edit() {
    let plan = renamed_chapter();
    let records = fresh("rename-records");
    interrupted(&plan, &records, 2);
    let edited = &plan.writes[1].path;
    fs::write(edited, "scene,file\n外の編集,x\n").unwrap();
    let error = recover(&records, &plan.workspace).unwrap_err();
    assert!(error.contains(edited.to_str().unwrap()), "{error}");
    let held = || {
        assert_eq!(
            fs::read_to_string(edited).unwrap(),
            "scene,file\n外の編集,x\n"
        );
        assert_eq!(
            read_optional(&plan.writes[0].path).unwrap().as_deref(),
            Some(plan.writes[0].after.as_str())
        );
        assert!(plan.to.exists());
        assert_eq!(records_in(&records), 1);
    };
    held();
    let refused = apply(&plan, std::slice::from_ref(&plan.workspace), Some(&records))
        .err()
        .unwrap();
    assert!(refused.contains(edited.to_str().unwrap()), "{refused}");
    held();
}

/// `renamed_chapter` with an edit of the chapter itself as the write at `index`.
fn self_edited_chapter(index: usize) -> Plan {
    let mut plan = renamed_chapter();
    plan.writes.insert(
        index,
        DiskWrite {
            path: plan.from.clone(),
            before: Some("本文".into()),
            after: "新しい本文".into(),
        },
    );
    plan
}

/// The texts of the plan's files at their old paths, then the text at the chapter's new path.
fn on_disk(plan: &Plan) -> Vec<Option<String>> {
    texts(plan)
        .into_iter()
        .chain([read_optional(&plan.to).unwrap()])
        .collect()
}

fn assert_put_back(plan: &Plan, records: &Path, case: &str) {
    assert!(plan.from.exists() && !plan.to.exists(), "{case}");
    assert_eq!(texts(plan), befores(plan), "{case}");
    assert_eq!(records_in(records), 0, "{case}");
}

fn assert_moved(plan: &Plan, records: &Path, case: &str) {
    assert!(!plan.from.exists(), "{case}");
    let written: Vec<_> = plan
        .writes
        .iter()
        .map(|w| read_optional(&moved(&w.path, &plan.from, &plan.to)).unwrap())
        .collect();
    assert_eq!(written, afters(plan), "{case}");
    assert_eq!(records_in(records), 0, "{case}");
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0342_i1_a_file_whose_own_text_changes_moves_and_leaves_no_record() {
    let mut alone = self_edited_chapter(0);
    alone.writes.truncate(1);
    let plans = (0..4).map(self_edited_chapter).chain([alone]);
    for (case, plan) in plans.enumerate() {
        let case = format!("plan {case}");
        let records = fresh("self-edit-records");
        let outcome = apply(&plan, std::slice::from_ref(&plan.workspace), Some(&records)).unwrap();
        assert_eq!(outcome.error, None, "{case}");
        assert!(outcome.moved, "{case}");
        assert_moved(&plan, &records, &case);
    }
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0342_i2_a_failure_before_each_write_puts_the_file_and_its_text_back() {
    for (index, failing) in (0..4).flat_map(|i| (0..4).map(move |f| (i, f))) {
        let case = format!("own write {index}, failure before write {failing}");
        let plan = self_edited_chapter(index);
        let records = fresh("self-edit-records");
        let mut calls = 0..;
        let outcome = stages(
            &plan,
            std::slice::from_ref(&plan.workspace),
            Some(&records),
            |_| match calls.next() {
                Some(call) if call == failing => Err("injected write failure".into()),
                _ => Ok(()),
            },
        )
        .unwrap();
        assert!(!outcome.moved, "{case}");
        assert_eq!(
            outcome.error.as_deref(),
            Some("injected write failure"),
            "{case}"
        );
        assert!(outcome.remaining_writes.is_empty(), "{case}");
        assert_put_back(&plan, &records, &case);
    }
}

// windows-pending: ADR 0336 the exchange of two items refuses
#[cfg(unix)]
#[test]
fn adr0342_i3_i4_recovery_puts_the_file_back_unless_an_outside_change_hides_it() {
    for (index, writes) in (0..4).flat_map(|i| (0..4).map(move |w| (i, w))) {
        let case = format!("own write {index}, terminated before write {writes}");
        let plan = self_edited_chapter(index);
        let records = fresh("self-edit-records");
        interrupted(&plan, &records, writes);
        assert!(recover(&records, &plan.workspace).unwrap(), "{case}");
        assert_put_back(&plan, &records, &case);
    }

    // The recovery itself ended after the texts went back, before or after the path did.
    for (index, path_back) in (0..3).flat_map(|i| [(i, false), (i, true)]) {
        let case = format!("own write {index}, path back: {path_back}");
        let plan = self_edited_chapter(index);
        let records = fresh("self-edit-records");
        interrupted(&plan, &records, 3);
        for write in plan.writes[..3].iter().rev() {
            write_checked(
                &moved(&write.path, &plan.from, &plan.to),
                Some(&write.after),
                write.before.as_deref().unwrap(),
                &mut None,
            )
            .unwrap();
        }
        if path_back {
            relocate(&plan.to, &plan.from).unwrap();
        }
        assert!(recover(&records, &plan.workspace).unwrap(), "{case}");
        assert_put_back(&plan, &records, &case);
    }

    // An outside edit of the moved file, or a file with the same text at its old path, holds the recovery.
    for (at_new_path, text) in [(true, "外の編集"), (false, "新しい本文")] {
        let plan = self_edited_chapter(0);
        let records = fresh("self-edit-records");
        // Kept open, so that no new file gets the identity in the record.
        let original = File::open(&plan.from).unwrap();
        interrupted(&plan, &records, 2);
        fs::write(if at_new_path { &plan.to } else { &plan.from }, text).unwrap();
        let held = on_disk(&plan);
        let error = recover(&records, &plan.workspace).unwrap_err();
        assert!(error.contains(plan.to.to_str().unwrap()), "{error}");
        assert_eq!(on_disk(&plan), held, "{text}");
        assert_eq!(records_in(&records), 1, "{text}");
        drop(original);
    }
}
