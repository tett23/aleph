use super::*;
use crate::fsops::testdir;

#[test]
fn adr0105_a1_i1_i3_repository_lifecycle_requires_identity_before_staging() {
    let dir = testdir::fresh("libgit-lifecycle").canonicalize().unwrap();
    let repo = initialize(&dir).unwrap();
    std::fs::write(dir.join("章.gm"), "最初\n").unwrap();
    assert_eq!(
        head_text(&repo, Path::new("章.gm")).unwrap(),
        HeadText::Unborn
    );
    let empty = git2::Config::new().unwrap();
    let error = commit(&repo, &dir, &empty, "First", None).unwrap_err();
    assert_eq!(error.kind, ErrorKind::IdentityRequired);
    assert!(repo.index().unwrap().is_empty());
    let identity = git2::Config::open(&repo.path().join("test-identity")).unwrap();
    let mut identity = identity;
    identity.set_str("user.name", "Tester").unwrap();
    identity
        .set_str("user.email", "tester@example.test")
        .unwrap();
    let first = commit(&repo, &dir, &identity, "First", None)
        .unwrap()
        .commit
        .unwrap();
    assert!(!first.id.is_empty());
    assert_eq!(
        head_text(&repo, Path::new("章.gm")).unwrap(),
        HeadText::Text {
            text: "最初\n".into()
        }
    );
    assert_eq!(
        head_text(&repo, Path::new("missing.gm")).unwrap(),
        HeadText::Missing
    );
    assert!(statuses(&repo, &dir, None).unwrap().is_empty());
}

#[test]
fn adr0105_i2_subdirectory_status_does_not_write_index_or_cross_workspace() {
    let dir = testdir::fresh("libgit-status").canonicalize().unwrap();
    let repo = initialize(&dir).unwrap();
    let workspace = dir.join("right");
    std::fs::create_dir(&workspace).unwrap();
    std::fs::write(workspace.join("a.gm"), "a").unwrap();
    std::fs::write(dir.join("outside.gm"), "b").unwrap();
    let before = std::fs::read(repo.path().join("index")).ok();
    let list = statuses(&repo, &workspace, None).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].path, "a.gm");
    assert_eq!(std::fs::read(repo.path().join("index")).ok(), before);
    assert!(repo.head().is_err());
    assert!(literal_path(&workspace, "../outside.gm").is_err());
}

#[test]
fn adr0105_i5_diff_preserves_unicode_and_final_newline() {
    let dir = testdir::fresh("libgit-diff").canonicalize().unwrap();
    let repo = initialize(&dir).unwrap();
    let path = dir.join("a.gm");
    std::fs::write(path, "猫\n𠮷").unwrap();
    let result = diff(&repo, Some(Path::new("a.gm")), None).unwrap();
    assert_eq!(result.body, DiffBody::Lines);
    assert_eq!(result.added, 2);
    let restored = result
        .hunks
        .iter()
        .flat_map(|h| &h.lines)
        .map(|line| line.text.as_str())
        .collect::<String>();
    assert_eq!(restored, "猫\n𠮷");
}

#[test]
fn adr0105_i1_i3_i4_isolated_git_lifecycle() {
    use crate::platform::testkit::{fake_tool, quoted};
    use std::process::Command;
    let key = "ALEPH_ADR0105_TEST_ROOT";
    let Ok(dir) = std::env::var(key) else {
        let dir = testdir::fresh("embedded-git-no-cli")
            .canonicalize()
            .unwrap();
        let bin = dir.join("bin");
        let started = dir.join("git-started");
        let script = format!("printf started > {}\nexit 1\n", quoted(&started));
        fake_tool(&bin, "git", &script);
        for (index, path) in [
            PathBuf::new(),
            bin,
            std::env::var_os("PATH")
                .map(PathBuf::from)
                .unwrap_or_default(),
        ]
        .into_iter()
        .enumerate()
        {
            let run = dir.join(index.to_string());
            std::fs::create_dir(&run).unwrap();
            let output = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "git::tests::adr0105_i1_i3_i4_isolated_git_lifecycle",
                ])
                .env(key, &run)
                .env("HOME", &run)
                .env("XDG_CONFIG_HOME", run.join("xdg"))
                // the other homes that libgit2 looks in on Windows
                .env("USERPROFILE", &run)
                .env_remove("HOMEDRIVE")
                .env_remove("HOMEPATH")
                .env("PATH", path)
                .env("GIT_AUTHOR_NAME", "wrong author")
                .env("GIT_AUTHOR_EMAIL", "wrong@example.test")
                .env("GIT_COMMITTER_NAME", "wrong committer")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            assert!(!started.exists());
        }
        return;
    };
    let dir = PathBuf::from(dir);
    let workspace = dir.join("work");
    std::fs::create_dir(&workspace).unwrap();
    let reach = guard::Reach {
        roots: vec![workspace.clone()],
        ..Default::default()
    };
    let run = |op| operate(&reach, &workspace, op);
    assert!(matches!(
        run(Operation::Repository).unwrap(),
        Response::Repository(None)
    ));
    assert!(matches!(
        run(Operation::Head {
            path: "a.gm".into()
        })
        .unwrap(),
        Response::Head(HeadText::NotRepository)
    ));
    assert!(matches!(
        run(Operation::Initialize).unwrap(),
        Response::Repository(Some(_))
    ));
    let config = workspace.join(".git/config");
    let repo = Repository::open(&workspace).unwrap();
    let mut settings = repo.config().unwrap();
    let marker = dir.join("hostile-started");
    let script = fake_tool(
        &workspace.join(".git/hooks"),
        "pre-commit",
        &format!("printf started > {}\n", quoted(&marker)),
    );
    for key in [
        "core.fsmonitor",
        "diff.external",
        "core.sshCommand",
        "credential.helper",
    ] {
        settings.set_str(key, script.to_str().unwrap()).unwrap();
    }
    std::fs::write(workspace.join("a.gm"), "𠮷\n").unwrap();
    assert!(matches!(
        run(Operation::Commit {
            message: "blocked".into(),
            scope: Scope::Automatic {
                exclude: Vec::new(),
            },
            decided: Vec::new(),
        }),
        Err(Error {
            kind: ErrorKind::IdentityRequired,
            ..
        })
    ));
    assert!(!workspace.join(".git/index").exists());

    let target = dir.join(".gitconfig");
    let global = serde_json::to_value(global_identity().unwrap()).unwrap();
    assert_eq!(
        global["target"],
        crate::web_path::web_path(&target).unwrap()
    );
    assert_eq!(global["exists"], false);
    assert!(save_global_identity(
        target.clone(),
        "Created".into(),
        "created@example.test".into()
    )
    .is_ok());
    assert!(target.is_file());

    std::fs::write(
        dir.join("included.gitconfig"),
        "[user]\n\tname = Included\n\temail = included@example.test\n",
    )
    .unwrap();
    std::fs::write(
        &target,
        "[include]\n\tpath = included.gitconfig\n[core]\n\teditor = keep-me\n",
    )
    .unwrap();
    let before = std::fs::read(dir.join("included.gitconfig")).unwrap();
    let saved = serde_json::to_value(
        save_global_identity(
            target.clone(),
            "Author".into(),
            "author@example.test".into(),
        )
        .unwrap(),
    )
    .unwrap();
    let source = Path::new(saved["effective"]["name"]["source"].as_str().unwrap());
    assert_eq!(
        crate::web_path::web_path(source),
        crate::web_path::web_path(&target)
    );
    assert_eq!(saved["effective"]["name"]["value"], "Author");
    assert_eq!(
        std::fs::read(dir.join("included.gitconfig")).unwrap(),
        before
    );
    assert_eq!(
        git2::Config::open(&target)
            .unwrap()
            .get_string("core.editor")
            .unwrap(),
        "keep-me"
    );

    let local = || match run(Operation::Identity).unwrap() {
        Response::Identity(Some(identity)) => serde_json::to_value(identity).unwrap(),
        _ => panic!("expected repository identity"),
    };
    assert_eq!(local()["local"]["name"], serde_json::Value::Null);
    assert_eq!(local()["inherited"]["name"]["value"], "Author");
    let save = |name: &str, email: &str| {
        run(Operation::SaveIdentity {
            target: config.clone(),
            name: name.into(),
            email: email.into(),
        })
    };
    std::fs::write(dir.join("xdg-identity"), "[user]\n\tname = Only a name\n").unwrap();
    let prior_global = std::fs::read(&target).unwrap();
    std::fs::write(&target, std::fs::read(dir.join("xdg-identity")).unwrap()).unwrap();
    assert!(save("", "partial@example.test").is_ok());
    assert_eq!(local()["effective"]["name"]["value"], "Only a name");
    assert_eq!(
        local()["effective"]["email"]["value"],
        "partial@example.test"
    );
    std::fs::write(&target, prior_global).unwrap();
    assert!(save("bad\nname", "local@example.test").is_err());
    assert!(save("", "local@example.test").is_ok());
    assert_eq!(local()["effective"]["email"]["value"], "local@example.test");
    assert_eq!(local()["local"]["name"], serde_json::Value::Null);
    let mut lock = config.clone();
    lock.set_extension("lock");
    std::fs::write(&lock, "held").unwrap();
    let prior = std::fs::read(&config).unwrap();
    assert!(save("locked", "locked@example.test").is_err());
    assert_eq!(std::fs::read(&config).unwrap(), prior);
    assert_eq!(std::fs::read_to_string(&lock).unwrap(), "held");
    std::fs::remove_file(lock).unwrap();
    assert!(save("", "").is_ok());
    assert_eq!(
        local()["effective"]["email"]["value"],
        "author@example.test"
    );
    assert_eq!(local()["local"]["email"], serde_json::Value::Null);

    std::fs::write(workspace.join(".gitattributes"), "*.gm filter=external\n").unwrap();
    settings
        .set_str("filter.external.clean", script.to_str().unwrap())
        .unwrap();
    assert!(matches!(
        run(Operation::Commit {
            message: "filter".into(),
            scope: Scope::Workspace,
            decided: Vec::new(),
        }),
        Err(Error {
            kind: ErrorKind::UnsupportedFilter,
            ..
        })
    ));
    assert!(!workspace.join(".git/index").exists());
    std::fs::remove_file(workspace.join(".gitattributes")).unwrap();
    assert!(matches!(
        run(Operation::Commit {
            message: "manual".into(),
            scope: Scope::Workspace,
            decided: Vec::new(),
        })
        .unwrap(),
        Response::Commit(CommitOutcome {
            commit: Some(_),
            ..
        })
    ));
    let first = repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(first.author().name().unwrap(), "Author");
    assert_eq!(first.committer().email().unwrap(), "author@example.test");
    std::fs::write(workspace.join("a.gm"), "猫\n").unwrap();
    assert!(matches!(
        run(Operation::Commit {
            message: "Autosave 2026-11-22".into(),
            scope: Scope::Automatic {
                exclude: Vec::new(),
            },
            decided: Vec::new(),
        })
        .unwrap(),
        Response::Commit(CommitOutcome {
            commit: Some(_),
            ..
        })
    ));
    assert!(
        matches!(run(Operation::History).unwrap(), Response::History(entries) if entries.len() == 2)
    );
    assert!(
        matches!(run(Operation::Status { exclude: None }).unwrap(), Response::Status(entries) if entries.is_empty())
    );
    assert!(matches!(
        run(Operation::Head { path: "a.gm".into() }).unwrap(),
        Response::Head(HeadText::Text { text }) if text == "猫\n"
    ));
    assert!(!marker.exists());
}

#[test]
fn adr0105_i2_i4_linked_worktree_shares_identity_and_dropped_paths_are_read_only() {
    let dir = testdir::fresh("embedded-git-linked")
        .canonicalize()
        .unwrap();
    let main = dir.join("main");
    let linked = dir.join("linked");
    std::fs::create_dir(&main).unwrap();
    let repo = initialize(&main).unwrap();
    let identity = repo.config().unwrap();
    let mut identity = identity;
    identity.set_str("user.name", "Worktree").unwrap();
    identity
        .set_str("user.email", "linked@example.test")
        .unwrap();
    std::fs::write(main.join("a.gm"), "text\n").unwrap();
    commit(&repo, &main, &identity, "Base", None).unwrap();
    repo.worktree("linked", &linked, None).unwrap();
    let reach = guard::Reach {
        dropped: vec![linked.clone()],
        ..Default::default()
    };
    let linked_repo = Repository::open(&linked).unwrap();
    let target = repo.path().canonicalize().unwrap().join("config");
    assert!(
        matches!(operate(&reach, &linked, Operation::Repository).unwrap(), Response::Repository(Some(info)) if info.linked)
    );
    assert!(matches!(
        operate(
            &reach,
            &linked,
            Operation::SaveIdentity {
                target: target.clone(),
                name: "Changed".into(),
                email: "linked@example.test".into()
            }
        ),
        Err(Error {
            kind: ErrorKind::Invalid,
            ..
        })
    ));
    let view = repository_info(&linked_repo).unwrap();
    assert_eq!(view.root.as_os_str(), linked.as_os_str());
    assert_eq!(
        view.git_dir.as_os_str(),
        linked_repo.path().canonicalize().unwrap().as_os_str()
    );
    let info = serde_json::to_value(identity::local(&linked_repo).unwrap()).unwrap();
    assert_eq!(info["target"], crate::web_path::web_path(&target).unwrap());
    assert_eq!(info["effective"]["name"]["value"], "Worktree");
}

#[test]
fn adr0105_i5_named_binary_deleted_and_renamed_files_keep_their_kind() {
    let dir = testdir::fresh("embedded-git-diff-kinds")
        .canonicalize()
        .unwrap();
    let repo = initialize(&dir).unwrap();
    let mut identity = repo.config().unwrap();
    identity.set_str("user.name", "Diff").unwrap();
    identity.set_str("user.email", "diff@example.test").unwrap();
    std::fs::write(dir.join("旧.gm"), "原稿\n").unwrap();
    std::fs::write(dir.join("削除.gm"), "削除\n").unwrap();
    commit(&repo, &dir, &identity, "Base", None).unwrap();
    std::fs::rename(dir.join("旧.gm"), dir.join("新.gm")).unwrap();
    let mut index = repo.index().unwrap();
    index.remove_path(Path::new("旧.gm")).unwrap();
    index.add_path(Path::new("新.gm")).unwrap();
    index.write().unwrap();
    std::fs::remove_file(dir.join("削除.gm")).unwrap();
    std::fs::write(dir.join("binary.bin"), [0, 0xff, 0xbb, 0]).unwrap();
    let entries = statuses(&repo, &dir, None).unwrap();
    let renamed = entries.iter().find(|entry| entry.path == "新.gm").unwrap();
    assert_eq!(renamed.xy, "R ");
    assert_eq!(renamed.from.as_deref(), Some("旧.gm"));
    let deleted = diff(&repo, Some(Path::new("削除.gm")), None).unwrap();
    assert_eq!(deleted.removed, 1);
    assert_eq!(deleted.hunks[0].lines[0].text, "削除\n");
    let rename = diff(&repo, Some(Path::new("新.gm")), Some(Path::new("旧.gm"))).unwrap();
    assert_eq!(rename.body, DiffBody::Empty);
    let binary = diff(&repo, Some(Path::new("binary.bin")), None).unwrap();
    assert_eq!(binary.body, DiffBody::Binary);
}

#[test]
fn adr0105_i2_staged_changes_outside_the_registered_workspace_are_refused() {
    let dir = testdir::fresh("embedded-git-staged")
        .canonicalize()
        .unwrap();
    let repo = initialize(&dir).unwrap();
    let workspace = dir.join("allowed");
    std::fs::create_dir(&workspace).unwrap();
    std::fs::write(dir.join("elsewhere.gm"), "elsewhere\n").unwrap();
    let mut index = repo.index().unwrap();
    index.add_path(Path::new("elsewhere.gm")).unwrap();
    index.write().unwrap();
    let reach = guard::Reach {
        roots: vec![workspace.clone()],
        ..Default::default()
    };
    let before = std::fs::read(repo.path().join("index")).unwrap();
    assert!(matches!(
        operate(
            &reach,
            &workspace,
            Operation::Commit {
                message: "outside".into(),
                scope: Scope::Repository,
                decided: Vec::new(),
            }
        ),
        Err(Error {
            kind: ErrorKind::Invalid,
            ..
        })
    ));
    assert_eq!(std::fs::read(repo.path().join("index")).unwrap(), before);
    assert!(repo.head().is_err());
}

#[test]
fn adr0104_i1_head_text_has_the_same_meaning_from_the_root_and_a_subdirectory() {
    let root = testdir::fresh("gutter-head").canonicalize().unwrap();
    let subdirectory = root.join("sub");
    std::fs::create_dir(&subdirectory).unwrap();
    let reach = guard::Reach {
        roots: vec![root.clone()],
        ..Default::default()
    };
    let read_head = |cwd: &Path, path: &str| {
        operate(&reach, cwd, Operation::Head { path: path.into() }).map(|response| {
            let Response::Head(head) = response else {
                panic!("expected a HEAD response");
            };
            head
        })
    };
    assert_eq!(
        read_head(&subdirectory, "章.md").unwrap(),
        HeadText::NotRepository
    );
    let repo = initialize(&root).unwrap();
    assert_eq!(read_head(&subdirectory, "章.md").unwrap(), HeadText::Unborn);
    std::fs::write(subdirectory.join("章.md"), "𠮷の最初の版\n").unwrap();
    std::fs::write(subdirectory.join("非UTF8.md"), [0xff, 0xfe]).unwrap();
    let mut identity = git2::Config::open(&repo.path().join("test-identity")).unwrap();
    identity.set_str("user.name", "Tester").unwrap();
    identity
        .set_str("user.email", "tester@example.test")
        .unwrap();
    assert!(commit(&repo, &root, &identity, "Baseline", None)
        .unwrap()
        .commit
        .is_some());
    std::fs::write(subdirectory.join("章.md"), "作業ツリーの版").unwrap();

    let expected = HeadText::Text {
        text: "𠮷の最初の版\n".into(),
    };
    assert_eq!(read_head(&root, "sub/章.md").unwrap(), expected);
    assert_eq!(read_head(&subdirectory, "章.md").unwrap(), expected);
    assert_eq!(
        read_head(&subdirectory, "未追跡.md").unwrap(),
        HeadText::Missing
    );
    let error = read_head(&subdirectory, "非UTF8.md").unwrap_err();
    assert_eq!(error.kind, ErrorKind::Read);
    assert!(error.message.contains("UTF-8"));
}

#[test]
fn adr0105_i2_two_workspaces_of_one_repository_serialize_commits() {
    let root = testdir::fresh("embedded-git-concurrent")
        .canonicalize()
        .unwrap();
    let nested = root.join("nested");
    std::fs::create_dir(&nested).unwrap();
    let repo = initialize(&root).unwrap();
    let mut config = repo.config().unwrap();
    config.set_str("user.name", "Fixture").unwrap();
    config
        .set_str("user.email", "fixture@example.test")
        .unwrap();
    std::fs::write(nested.join("a.gm"), "変更\n").unwrap();
    let reach = guard::Reach {
        roots: vec![root.clone(), nested.clone()],
        ..Default::default()
    };
    let start = std::sync::Barrier::new(2);
    let run = |workspace| {
        start.wait();
        operate(
            &reach,
            workspace,
            Operation::Commit {
                message: "Save current change".into(),
                scope: Scope::Repository,
                decided: Vec::new(),
            },
        )
        .unwrap()
    };
    let (first, second) = std::thread::scope(|thread| {
        let first = thread.spawn(|| run(&root));
        let second = thread.spawn(|| run(&nested));
        (first.join().unwrap(), second.join().unwrap())
    });
    assert!(matches!(
        (first, second),
        (
            Response::Commit(CommitOutcome {
                commit: Some(_),
                ..
            }),
            Response::Commit(CommitOutcome { commit: None, .. })
        ) | (
            Response::Commit(CommitOutcome { commit: None, .. }),
            Response::Commit(CommitOutcome {
                commit: Some(_),
                ..
            })
        )
    ));
    assert_eq!(history(&repo).unwrap().len(), 1);
}

#[test]
fn adr0105_a4_i5_file_modified_after_commit_yields_typed_lines() {
    let root = testdir::fresh("embedded-git-tracked-diff")
        .canonicalize()
        .unwrap();
    let repo = initialize(&root).unwrap();
    let mut config = repo.config().unwrap();
    config.set_str("user.name", "Fixture").unwrap();
    config
        .set_str("user.email", "fixture@example.test")
        .unwrap();
    std::fs::write(root.join("chapter.gm"), "初稿\n").unwrap();
    commit(&repo, &root, &config, "Base", None).unwrap();
    std::fs::write(root.join("chapter.gm"), "アシスタントの改稿\n").unwrap();
    let reach = guard::Reach {
        roots: vec![root.clone()],
        ..Default::default()
    };
    assert!(
        matches!(operate(&reach, &root, Operation::Status { exclude: None }).unwrap(), Response::Status(files) if files.len() == 1 && files[0].path == "chapter.gm")
    );
    let response = operate(
        &reach,
        &root,
        Operation::Diff {
            path: "chapter.gm".into(),
            from: None,
        },
    )
    .unwrap();
    let response = serde_json::to_value(response).unwrap();
    assert_eq!(response["body"], "lines");
    assert_eq!(response["hunks"][0]["lines"][0]["text"], "初稿\n");
    assert_eq!(
        response["hunks"][0]["lines"][1]["text"],
        "アシスタントの改稿\n"
    );
}

#[test]
fn adr0189_i2_a_libgit2_or_os_failure_keeps_its_text_after_alephs() {
    let from_git: Error = git2::Error::from_str("object not found").into();
    let from_os: Error =
        std::io::Error::new(std::io::ErrorKind::PermissionDenied, "permission denied").into();
    for (error, cause) in [
        (from_git, "object not found"),
        (from_os, "permission denied"),
    ] {
        let (aleph, rest) = error.message.split_once('（').unwrap();
        assert!(aleph.ends_with("ください"), "{}", error.message);
        assert_eq!(rest, format!("{cause}）"));
    }
}

#[test]
fn adr0189_i3_a_stopped_git_task_carries_the_url_to_report() {
    let error = Error::stopped("task panicked");
    assert!(
        error
            .message
            .contains("https://github.com/tett23/aleph/issues"),
        "{}",
        error.message
    );
    assert!(
        error.message.ends_with("（task panicked）"),
        "{}",
        error.message
    );
}

fn adr0185_repository(name: &str) -> (PathBuf, Repository, git2::Config) {
    let dir = testdir::fresh(name).canonicalize().unwrap();
    let repo = initialize(&dir).unwrap();
    let mut config = repo.config().unwrap();
    config.set_str("user.name", "Fixture").unwrap();
    config
        .set_str("user.email", "fixture@example.test")
        .unwrap();
    (dir, repo, config)
}

fn adr0185_index_paths(repo: &Repository) -> Vec<String> {
    let mut paths: Vec<String> = repo
        .index()
        .unwrap()
        .iter()
        .map(|entry| String::from_utf8(entry.path).unwrap())
        .collect();
    paths.sort();
    paths
}

fn adr0185_nested(dir: &Path, name: &str) {
    std::fs::create_dir(dir.join(name)).unwrap();
    Repository::init(dir.join(name)).unwrap();
    std::fs::write(dir.join(name).join("inner.gm"), "中\n").unwrap();
}

#[test]
fn adr0185_i1_i2_i5_nested_repositories_are_skipped_and_the_rest_staged() {
    let (dir, repo, config) = adr0185_repository("adr0185-nested");
    adr0185_nested(&dir, "v-is-for-virtual");
    std::fs::create_dir(dir.join("empty")).unwrap();
    std::fs::write(dir.join(".gitignore"), "ignored/\n").unwrap();
    adr0185_nested(&dir, "ignored");
    std::fs::create_dir(dir.join("plain")).unwrap();
    std::fs::write(dir.join("plain/a.gm"), "a\n").unwrap();
    std::fs::write(dir.join("章.gm"), "本文\n").unwrap();

    let outcome = commit(&repo, &dir, &config, "With nested", None).unwrap();
    assert!(outcome.commit.is_some());
    assert_eq!(outcome.skipped, vec!["v-is-for-virtual/".to_owned()]);
    let paths = adr0185_index_paths(&repo);
    assert_eq!(paths, vec![".gitignore", "plain/a.gm", "章.gm"]);
    assert!(paths.iter().all(|path| !path.ends_with('/')));
}

#[test]
fn adr0185_i1_i2_two_nested_repositories_are_both_reported() {
    let (dir, repo, config) = adr0185_repository("adr0185-two");
    adr0185_nested(&dir, "a-nested");
    adr0185_nested(&dir, "b-nested");
    std::fs::write(dir.join("章.gm"), "本文\n").unwrap();

    let outcome = commit(&repo, &dir, &config, "Two nested", None).unwrap();
    assert!(outcome.commit.is_some());
    let mut skipped = outcome.skipped;
    skipped.sort();
    assert_eq!(skipped, vec!["a-nested/", "b-nested/"]);
    assert_eq!(adr0185_index_paths(&repo), vec!["章.gm"]);
}

#[test]
fn adr0185_i1_only_nested_repository_makes_no_commit_but_reports_it() {
    let (dir, repo, config) = adr0185_repository("adr0185-only");
    std::fs::write(dir.join("章.gm"), "本文\n").unwrap();
    commit(&repo, &dir, &config, "Base", None).unwrap();
    adr0185_nested(&dir, "v-is-for-virtual");

    let outcome = commit(&repo, &dir, &config, "Only nested", None).unwrap();
    assert!(outcome.commit.is_none());
    assert_eq!(outcome.skipped, vec!["v-is-for-virtual/".to_owned()]);
    assert_eq!(history(&repo).unwrap().len(), 1);
    assert_eq!(adr0185_index_paths(&repo), vec!["章.gm"]);
}

#[test]
fn adr0185_i2_automatic_commit_skips_nested_repository() {
    let (dir, repo, config) = adr0185_repository("adr0185-automatic");
    adr0185_nested(&dir, "v-is-for-virtual");
    std::fs::write(dir.join("章.gm"), "本文\n").unwrap();

    let range = Range::new(&dir, &dir, &dir, &[]).unwrap();
    let outcome = commit(&repo, &dir, &config, "Autosave 2026-12-07", Some(&range)).unwrap();
    assert!(outcome.commit.is_some());
    assert_eq!(outcome.skipped, vec!["v-is-for-virtual/".to_owned()]);
    assert_eq!(adr0185_index_paths(&repo), vec!["章.gm"]);
}

#[test]
fn adr0185_i2_without_nested_repositories_nothing_is_skipped() {
    let (dir, repo, config) = adr0185_repository("adr0185-none");
    std::fs::write(dir.join("章.gm"), "本文\n").unwrap();
    let outcome = commit(&repo, &dir, &config, "Plain", None).unwrap();
    assert!(outcome.commit.is_some());
    assert!(outcome.skipped.is_empty());
}

#[test]
fn adr0185_i1_operation_reports_skipped_paths_relative_to_the_workspace() {
    let (dir, _repo, _config) = adr0185_repository("adr0185-operation");
    let workspace = dir.join("book");
    std::fs::create_dir(&workspace).unwrap();
    adr0185_nested(&workspace, "v-is-for-virtual");
    std::fs::write(workspace.join("章.gm"), "本文\n").unwrap();
    let reach = guard::Reach {
        roots: vec![workspace.clone()],
        ..Default::default()
    };
    let response = operate(
        &reach,
        &workspace,
        Operation::Commit {
            message: "Scoped".into(),
            scope: Scope::Workspace,
            decided: Vec::new(),
        },
    )
    .unwrap();
    let response = serde_json::to_value(response).unwrap();
    assert!(response["commit"]["id"].is_string());
    assert_eq!(
        response["skipped"],
        serde_json::json!(["v-is-for-virtual/"])
    );
}

#[test]
fn adr0204_i5_stopping_the_confirmation_leaves_the_global_file() {
    let dir = testdir::fresh("adr0204-i5").canonicalize().unwrap();
    let target = dir.join(".gitconfig");
    std::fs::write(&target, "[user]\n\tname = Before\n").unwrap();
    let saved = save_global_identity_answered(
        false,
        target.clone(),
        "After".into(),
        "after@example.test".into(),
    )
    .unwrap();
    assert!(saved.is_none());
    assert_eq!(
        std::fs::read_to_string(&target).unwrap(),
        "[user]\n\tname = Before\n"
    );
    assert!(!dir.join(".gitconfig.lock").exists());
}

// ADR 0204
#[test]
fn the_global_identity_question_names_the_values_and_the_target() {
    let target = Path::new("/home/w/.gitconfig");
    assert_eq!(
        global_identity_question(target, "書き手", "w@example.test"),
        "すべてのリポジトリの既定の名前とメールアドレスを 書き手 <w@example.test> にしますか。保存先：/home/w/.gitconfig"
    );
    assert_eq!(
        global_identity_question(target, " ", ""),
        "すべてのリポジトリの既定の名前とメールアドレスを (空) <(空)> にしますか。保存先：/home/w/.gitconfig"
    );
}

// The global target is a temporary directory: the test runs itself again with
// HOME and XDG_CONFIG_HOME there, so the writer's own Git settings are never read or written.
#[test]
fn adr0204_i6_agreeing_writes_the_same_values_and_returns_them() {
    use std::process::Command;
    let key = "ALEPH_ADR0204_TEST_ROOT";
    let Ok(dir) = std::env::var(key) else {
        let run = testdir::fresh("adr0204-i6").canonicalize().unwrap();
        let output = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "git::tests::adr0204_i6_agreeing_writes_the_same_values_and_returns_them",
            ])
            .env(key, &run)
            .env("HOME", &run)
            .env("XDG_CONFIG_HOME", run.join("xdg"))
            .env_remove("GIT_CONFIG_GLOBAL")
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success(),
            "{stdout}\n{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(stdout.contains("1 passed"), "{stdout}");
        return;
    };
    let dir = PathBuf::from(dir);
    let target = dir.join(".gitconfig");
    std::fs::write(&target, "[core]\n\teditor = keep-me\n").unwrap();
    let global = serde_json::to_value(global_identity().unwrap()).unwrap();
    assert_eq!(
        global["target"],
        crate::web_path::web_path(&target).unwrap()
    );

    let before = std::fs::read(&target).unwrap();
    assert!(save_global_identity_answered(
        false,
        target.clone(),
        "Stopped".into(),
        "stopped@example.test".into()
    )
    .unwrap()
    .is_none());
    assert_eq!(std::fs::read(&target).unwrap(), before);

    let saved = save_global_identity_answered(
        true,
        target.clone(),
        "Author".into(),
        "author@example.test".into(),
    )
    .unwrap()
    .map(|identity| serde_json::to_value(identity).unwrap())
    .unwrap();
    assert_eq!(saved["effective"]["name"]["value"], "Author");
    assert_eq!(saved["effective"]["email"]["value"], "author@example.test");
    let config = git2::Config::open(&target).unwrap();
    assert_eq!(config.get_string("user.name").unwrap(), "Author");
    assert_eq!(
        config.get_string("user.email").unwrap(),
        "author@example.test"
    );
    assert_eq!(config.get_string("core.editor").unwrap(), "keep-me");
}

#[test]
fn adr0246_a2_git_redline_history_distinguishes_uncommitted_and_committed_files() {
    let dir = testdir::fresh("libgit-redline-history")
        .canonicalize()
        .unwrap();
    assert!(discover(&dir).unwrap().is_none());

    let repo = initialize(&dir).unwrap();
    std::fs::write(dir.join("ch01.gm"), "本文\n").unwrap();
    let uncommitted = redline_history(&repo, Path::new("ch01.gm")).unwrap();
    assert_eq!(uncommitted.status, "uncommitted");

    let mut identity = git2::Config::open(&repo.path().join("test-identity")).unwrap();
    identity.set_str("user.name", "GitAuthor").unwrap();
    identity.set_str("user.email", "git@example.test").unwrap();
    commit(&repo, &dir, &identity, "Initial", None).unwrap();

    let committed = redline_history(&repo, Path::new("ch01.gm")).unwrap();
    assert_eq!(committed.status, "ok");
    assert!(committed.commit_id.is_some());
    assert_eq!(
        committed.author.as_deref(),
        Some("GitAuthor <git@example.test>")
    );
    assert!(committed
        .blame
        .as_deref()
        .unwrap_or("")
        .contains("GitAuthor"));
}

struct Adr0328 {
    root: PathBuf,
    repo: Repository,
    reach: guard::Reach,
}

/// A repository with one commit of `files`, every folder of it writable.
fn adr0328_repository(name: &str, files: &[&str]) -> Adr0328 {
    let (root, repo, config) = adr0185_repository(name);
    files
        .iter()
        .for_each(|file| adr0328_write(&root, file, "初稿\n"));
    commit(&repo, &root, &config, "Base", None).unwrap();
    let reach = guard::Reach {
        roots: vec![root.clone()],
        ..Default::default()
    };
    Adr0328 { root, repo, reach }
}

fn adr0328_write(root: &Path, file: &str, text: &str) {
    let path = root.join(file);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn adr0328_stage(repo: &Repository, file: &str) {
    let mut index = repo.index().unwrap();
    index.add_path(Path::new(file)).unwrap();
    index.write().unwrap();
}

impl Adr0328 {
    fn commit(&self, workspace: &Path, exclude: &[PathBuf]) -> Result<CommitOutcome> {
        operate(
            &self.reach,
            workspace,
            Operation::Commit {
                message: "Autosave 2026-12-22".into(),
                scope: Scope::Automatic {
                    exclude: exclude.to_vec(),
                },
                decided: Vec::new(),
            },
        )
        .map(|response| match response {
            Response::Commit(outcome) => outcome,
            _ => panic!("expected a commit response"),
        })
    }

    fn changes(&self, workspace: &Path, exclude: &[PathBuf]) -> Result<Vec<String>> {
        operate(
            &self.reach,
            workspace,
            Operation::Status {
                exclude: Some(exclude.to_vec()),
            },
        )
        .map(|response| match response {
            Response::Status(entries) => entries.into_iter().map(|entry| entry.path).collect(),
            _ => panic!("expected a status response"),
        })
    }

    /// The paths that differ between HEAD and its parent, a rename as both of its paths.
    fn committed(&self) -> Vec<String> {
        let head = self.repo.head().unwrap().peel_to_commit().unwrap();
        let parent = head.parent(0).unwrap();
        let diff = self
            .repo
            .diff_tree_to_tree(
                Some(&parent.tree().unwrap()),
                Some(&head.tree().unwrap()),
                None,
            )
            .unwrap();
        diff.deltas()
            .map(|delta| {
                delta
                    .new_file()
                    .path()
                    .unwrap()
                    .to_str()
                    .unwrap()
                    .to_owned()
            })
            .collect()
    }

    /// What I6 keeps: the bytes of the index and HEAD.
    fn kept(&self) -> (Vec<u8>, git2::Oid) {
        (
            std::fs::read(self.repo.path().join("index")).unwrap(),
            self.repo.head().unwrap().target().unwrap(),
        )
    }

    fn assert_refused(&self, workspace: &Path, exclude: &[PathBuf], message: &str) {
        let before = self.kept();
        let error = self.commit(workspace, exclude).unwrap_err();
        assert_eq!(error.kind, ErrorKind::StagedOutside);
        assert_eq!(error.message, message);
        assert!(self.kept() == before);
    }
}

#[test]
fn adr0328_i5_a_subfolder_commits_its_changes_alone_though_the_root_is_writable() {
    let at = adr0328_repository(
        "adr0328-sub",
        &["book/a.gm", "book/gone.gm", "outside.gm", "book-2/a.gm"],
    );
    adr0328_write(&at.root, "book/a.gm", "改稿\n");
    adr0328_write(&at.root, "book/new.gm", "追加\n");
    std::fs::remove_file(at.root.join("book/gone.gm")).unwrap();
    adr0328_write(&at.root, "outside.gm", "改稿\n");
    adr0328_write(&at.root, "book-2/a.gm", "改稿\n");
    adr0328_write(&at.root, "untracked.gm", "追加\n");
    let outcome = at.commit(&at.root.join("book"), &[]).unwrap();
    assert!(outcome.commit.is_some());
    assert_eq!(at.committed(), ["book/a.gm", "book/gone.gm", "book/new.gm"]);
}

#[test]
fn adr0328_i4_i5_the_root_commits_an_inner_folder_that_is_not_excluded() {
    let at = adr0328_repository("adr0328-root", &["a.gm", "book/a.gm"]);
    adr0328_write(&at.root, "a.gm", "改稿\n");
    adr0328_write(&at.root, "book/a.gm", "改稿\n");
    at.commit(&at.root, &[]).unwrap();
    assert_eq!(at.committed(), ["a.gm", "book/a.gm"]);
}

#[test]
fn adr0328_i5_an_excluded_inner_folder_stays_out_and_a_like_named_one_goes_in() {
    let at = adr0328_repository(
        "adr0328-excluded",
        &["book/a.gm", "book/gone.gm", "book-2/a.gm"],
    );
    let book = at.root.join("book");
    adr0328_write(&at.root, "book/a.gm", "改稿\n");
    adr0328_write(&at.root, "book/new.gm", "追加\n");
    std::fs::remove_file(book.join("gone.gm")).unwrap();
    adr0328_write(&at.root, "book-2/a.gm", "改稿\n");
    let exclude = [book.clone()];
    assert_eq!(at.changes(&at.root, &exclude).unwrap(), ["book-2/a.gm"]);
    at.commit(&at.root, &exclude).unwrap();
    assert_eq!(at.committed(), ["book-2/a.gm"]);
    // a folder excluded elsewhere does not narrow the workspace inside it
    at.commit(
        &at.root.join("book"),
        &[at.root.join("book-2"), at.root.clone()],
    )
    .unwrap();
    assert_eq!(at.committed(), ["book/a.gm", "book/gone.gm", "book/new.gm"]);
}

#[test]
fn adr0328_i5_a_rename_across_the_range_records_its_own_side_alone() {
    let at = adr0328_repository("adr0328-rename", &["a.gm", "book/b.gm", "book/c.gm"]);
    let exclude = [at.root.join("book")];
    adr0328_write(&at.root, "a.gm", "同じ長い本文\n同じ長い本文\n");
    adr0328_write(&at.root, "book/b.gm", "別の長い原稿\n別の長い原稿\n");
    let config = at.repo.config().unwrap();
    commit(&at.repo, &at.root, &config, "Texts", None).unwrap();
    std::fs::rename(at.root.join("a.gm"), at.root.join("book/a.gm")).unwrap();
    assert_eq!(at.changes(&at.root, &exclude).unwrap(), ["a.gm"]);
    at.commit(&at.root, &exclude).unwrap();
    assert_eq!(at.committed(), ["a.gm"]);
    std::fs::rename(at.root.join("book/b.gm"), at.root.join("b.gm")).unwrap();
    assert_eq!(at.changes(&at.root, &exclude).unwrap(), ["b.gm"]);
    at.commit(&at.root, &exclude).unwrap();
    assert_eq!(at.committed(), ["b.gm"]);
    // from the side of the inner folder
    at.commit(&at.root.join("book"), &[]).unwrap();
    assert_eq!(at.committed(), ["book/a.gm", "book/b.gm"]);
}

#[test]
fn adr0328_i5_a_symlink_to_an_inner_folder_excludes_it() {
    let at = adr0328_repository("adr0328-link", &["a.gm", "book/a.gm", "book/b.gm"]);
    let link = testdir::fresh("adr0328-link-side").join("link");
    crate::platform::testkit::symlink(at.root.join("book"), &link);
    adr0328_write(&at.root, "a.gm", "改稿\n");
    adr0328_write(&at.root, "book/a.gm", "改稿\n");
    at.commit(&at.root, std::slice::from_ref(&link)).unwrap();
    assert_eq!(at.committed(), ["a.gm"]);
    // the link stays and the folder it points to is gone
    std::fs::remove_dir_all(at.root.join("book")).unwrap();
    adr0328_write(&at.root, "a.gm", "三稿\n");
    at.commit(&at.root, &[link]).unwrap();
    assert_eq!(at.committed(), ["a.gm"]);
}

#[test]
fn adr0328_i5_a_folder_that_is_gone_is_still_excluded() {
    let at = adr0328_repository("adr0328-gone", &["a.gm", "part/book/a.gm"]);
    std::fs::remove_dir_all(at.root.join("part")).unwrap();
    adr0328_write(&at.root, "a.gm", "改稿\n");
    let exclude = [at.root.join("part/book")];
    at.commit(&at.root, &exclude).unwrap();
    assert_eq!(at.committed(), ["a.gm"]);
    // a file in the place of the folder's parent would take the folder out of the index
    adr0328_write(&at.root, "part", "ファイル\n");
    adr0328_write(&at.root, "a.gm", "三稿\n");
    at.commit(&at.root, &exclude).unwrap();
    assert_eq!(at.committed(), ["a.gm"]);
}

#[test]
fn adr0328_i5_a_decomposed_name_is_excluded() {
    let decomposed = "か\u{3099}くふ";
    let at = adr0328_repository("adr0328-nfd", &["a.gm"]);
    adr0328_write(&at.root, "a.gm", "改稿\n");
    adr0328_write(&at.root, &format!("{decomposed}/a.gm"), "追加\n");
    let exclude = [at.root.join(decomposed)];
    assert_eq!(at.changes(&at.root, &exclude).unwrap(), ["a.gm"]);
    at.commit(&at.root, &exclude).unwrap();
    assert_eq!(at.committed(), ["a.gm"]);
}

#[test]
fn adr0328_i5_a_workspace_inside_an_excluded_folder_commits_its_own_changes() {
    let at = adr0328_repository("adr0328-three", &["a.gm", "mid/a.gm", "mid/in/a.gm"]);
    for file in ["a.gm", "mid/a.gm", "mid/in/a.gm"] {
        adr0328_write(&at.root, file, "改稿\n");
    }
    let exclude = [at.root.join("mid")];
    at.commit(&at.root, &exclude).unwrap();
    assert_eq!(at.committed(), ["a.gm"]);
    at.commit(&at.root.join("mid/in"), &exclude).unwrap();
    assert_eq!(at.committed(), ["mid/in/a.gm"]);
}

#[test]
fn adr0328_i5_i10_the_same_folder_excluded_by_another_path_has_no_changes() {
    let at = adr0328_repository("adr0328-same", &["a.gm"]);
    let link = testdir::fresh("adr0328-same-side").join("link");
    crate::platform::testkit::symlink(&at.root, &link);
    adr0328_write(&at.root, "a.gm", "改稿\n");
    let before = at.kept();
    assert!(at
        .changes(&at.root, std::slice::from_ref(&link))
        .unwrap()
        .is_empty());
    assert!(at.commit(&at.root, &[link]).unwrap().commit.is_none());
    assert!(at.kept() == before);
}

#[test]
fn adr0328_i6_a_staged_change_outside_the_range_refuses_the_commit() {
    let at = adr0328_repository("adr0328-staged", &["a.gm", "book/a.gm", "outside.gm"]);
    let book = at.root.join("book");
    let name = at.root.file_name().unwrap().to_str().unwrap().to_owned();
    let refusal = |workspace: &str, path: &str| {
        format!("error[A02025]: {workspace} を自動ではコミットしませんでした。自動コミットの範囲の外の変更（{path} など）がステージにあります。その変更をコミットするか、ステージから外してください")
    };
    adr0328_write(&at.root, "outside.gm", "ステージ\n");
    adr0328_stage(&at.repo, "outside.gm");
    // without a change inside the range, then with one
    at.assert_refused(&book, &[], &refusal("book", "outside.gm"));
    adr0328_write(&at.root, "book/a.gm", "改稿\n");
    at.assert_refused(&book, &[], &refusal("book", "outside.gm"));

    // the excluded folder's staged change is outside the root's range
    at.commit(&at.root, &[]).unwrap();
    adr0328_write(&at.root, "a.gm", "改稿\n");
    adr0328_write(&at.root, "book/a.gm", "三稿\n");
    adr0328_stage(&at.repo, "book/a.gm");
    at.assert_refused(
        &at.root,
        std::slice::from_ref(&book),
        &refusal(&name, "book/a.gm"),
    );
}

#[test]
fn adr0328_i6_a_staged_rename_out_of_the_range_refuses_the_commit() {
    let at = adr0328_repository("adr0328-staged-rename", &["book/a.gm"]);
    std::fs::rename(at.root.join("book/a.gm"), at.root.join("a.gm")).unwrap();
    let mut index = at.repo.index().unwrap();
    index.remove_path(Path::new("book/a.gm")).unwrap();
    index.add_path(Path::new("a.gm")).unwrap();
    index.write().unwrap();
    let before = at.kept();
    let error = at.commit(&at.root.join("book"), &[]).unwrap_err();
    assert_eq!(error.kind, ErrorKind::StagedOutside);
    assert!(at.kept() == before);
}

// windows-pending: ADR 0336 the test takes a permission away with the mode
#[cfg(unix)]
#[test]
fn adr0328_i5_an_excluded_folder_that_cannot_be_checked_refuses_the_commit() {
    let at = adr0328_repository("adr0328-unresolved", &["a.gm", "book/a.gm"]);
    adr0328_write(&at.root, "a.gm", "改稿\n");
    let locked = testdir::fresh("adr0328-locked");
    let link = locked.join("link");
    crate::platform::testkit::symlink(at.root.join("book"), &link);
    let before = at.kept();
    let refused = |path: &Path| {
        let exclude = [path.to_path_buf()];
        for error in [
            at.changes(&at.root, &exclude).unwrap_err(),
            at.commit(&at.root, &exclude).unwrap_err(),
        ] {
            assert_eq!(error.kind, ErrorKind::ExcludeUnresolved);
            assert_eq!(error.message, format!("error[A02026]: 自動コミットから除くフォルダ {} を確かめられないため、自動ではコミットしませんでした。フォルダの権限を確かめてください", path.display()));
        }
    };
    refused(Path::new("relative/book"));
    let permissions = |mode| crate::platform::testkit::set_mode(&locked, mode);
    permissions(0o000);
    // root reads a folder without permissions
    if std::fs::read_dir(&locked).is_err() {
        refused(&link);
    }
    permissions(0o755);
    assert!(at.kept() == before);
}

// ADR 0328: the operations as the screen sends them
#[test]
fn the_scope_of_a_commit_and_the_exclusion_of_a_status_are_read_from_json() {
    let read = |value| serde_json::from_value::<Operation>(value);
    assert!(matches!(
        read(serde_json::json!({ "kind": "commit", "message": "m", "scope": { "kind": "automatic", "exclude": ["/w/book"] } })),
        Ok(Operation::Commit { scope: Scope::Automatic { exclude }, .. }) if exclude == [PathBuf::from("/w/book")]
    ));
    assert!(matches!(
        read(
            serde_json::json!({ "kind": "commit", "message": "m", "scope": { "kind": "workspace" } })
        ),
        Ok(Operation::Commit {
            scope: Scope::Workspace,
            ..
        })
    ));
    assert!(matches!(
        read(serde_json::json!({ "kind": "status" })),
        Ok(Operation::Status { exclude: None })
    ));
    // an automatic commit always says what it leaves out
    assert!(read(
        serde_json::json!({ "kind": "commit", "message": "m", "scope": { "kind": "automatic" } })
    )
    .is_err());
    assert_eq!(
        serde_json::to_value([ErrorKind::StagedOutside, ErrorKind::ExcludeUnresolved]).unwrap(),
        serde_json::json!(["stagedOutside", "excludeUnresolved"])
    );
}

/// A repository in the middle of a merge of two branches that changed the same files.
struct Adr0366 {
    root: PathBuf,
    repo: Repository,
    reach: guard::Reach,
}

/// A file as the common commit, our side and their side have it; none where it is not.
type Adr0366File<'a> = (
    &'a str,
    Option<&'a [u8]>,
    Option<&'a [u8]>,
    Option<&'a [u8]>,
);

/// The files of a working tree with their bytes.
type Adr0366Kept = Vec<(PathBuf, Vec<u8>)>;

const ADR0366_BASE: &str = "最初の段落。\n";
const ADR0366_OURS: &str = "編集者の段落。\n";
const ADR0366_THEIRS: &str = "著者の段落。\n";
const ADR0366_EXAMPLE: &str = "<<<<<<< HEAD\n晴れ\n=======\n雨\n>>>>>>> feature\n";

/// The same paragraph changed on both sides.
fn adr0366_text(path: &str) -> Adr0366File<'_> {
    (
        path,
        Some(ADR0366_BASE.as_bytes()),
        Some(ADR0366_OURS.as_bytes()),
        Some(ADR0366_THEIRS.as_bytes()),
    )
}

/// An image changed on both sides.
fn adr0366_image(path: &str) -> Adr0366File<'_> {
    (path, Some(b"\0base"), Some(b"\0ours"), Some(b"\0theirs"))
}

fn adr0366_merge(name: &str, files: &[Adr0366File<'_>]) -> Adr0366 {
    let (root, repo, mut config) = adr0185_repository(name);
    // whatever the settings of the machine say
    config.set_str("merge.conflictStyle", "merge").unwrap();
    let put = |path: &str, bytes: Option<&[u8]>| {
        let path = root.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        match bytes {
            Some(bytes) => std::fs::write(path, bytes).unwrap(),
            None => std::fs::remove_file(path).unwrap_or_default(),
        }
    };
    let commit_now = |message: &str| {
        commit(&repo, &root, &config, message, None).unwrap();
        repo.head().unwrap().peel_to_commit().unwrap().id()
    };
    put("always.gm", Some(b"base"));
    files.iter().for_each(|(path, base, ..)| put(path, *base));
    let base = commit_now("Base");
    put("always.gm", Some(b"theirs"));
    files.iter().for_each(|(path, _, _, side)| put(path, *side));
    let theirs = commit_now("Theirs");
    let base = repo.find_object(base, None).unwrap();
    repo.reset(&base, git2::ResetType::Hard, None).unwrap();
    drop(base);
    put("ours.gm", Some(b"ours"));
    files.iter().for_each(|(path, _, side, _)| put(path, *side));
    commit_now("Ours");
    let incoming = repo.find_annotated_commit(theirs).unwrap();
    repo.merge(&[&incoming], None, None).unwrap();
    drop(incoming);
    let reach = guard::Reach {
        roots: vec![root.clone()],
        ..Default::default()
    };
    Adr0366 { root, repo, reach }
}

impl Adr0366 {
    /// An operation as the screen sends it, and its answer or its error as the screen reads it.
    fn send(
        &self,
        workspace: &Path,
        operation: serde_json::Value,
    ) -> std::result::Result<serde_json::Value, serde_json::Value> {
        let operation = serde_json::from_value(operation).unwrap();
        operate(&self.reach, workspace, operation)
            .map(|response| serde_json::to_value(response).unwrap())
            .map_err(|error| serde_json::to_value(error).unwrap())
    }

    fn conflicts(&self) -> serde_json::Value {
        self.send(&self.root, serde_json::json!({ "kind": "conflicts" }))
            .unwrap()
    }

    fn commit(
        &self,
        decided: &[&str],
    ) -> std::result::Result<serde_json::Value, serde_json::Value> {
        let mut operation = serde_json::json!({
            "kind": "commit", "message": "合わせる", "scope": { "kind": "repository" },
        });
        if !decided.is_empty() {
            operation["decided"] = serde_json::json!(decided);
        }
        self.send(&self.root, operation)
    }

    fn write(&self, path: &str, text: &str) {
        std::fs::write(self.root.join(path), text).unwrap();
    }

    /// What I3 keeps: HEAD, the bytes of the index and those of the files.
    fn kept(&self) -> (git2::Oid, Vec<u8>, Adr0366Kept) {
        fn files(folder: &Path) -> Adr0366Kept {
            let mut found: Vec<_> = std::fs::read_dir(folder)
                .unwrap()
                .map(|entry| entry.unwrap().path())
                .filter(|path| !path.ends_with(".git"))
                .flat_map(|path| match path.is_dir() {
                    true => files(&path),
                    false => vec![(path.clone(), std::fs::read(path).unwrap())],
                })
                .collect();
            found.sort();
            found
        }
        (
            self.repo.head().unwrap().target().unwrap(),
            std::fs::read(self.repo.path().join("index")).unwrap(),
            files(&self.root),
        )
    }

    /// A commit by hand is refused with this list, which the panel shows too, and changes nothing.
    fn assert_stopped(&self, decided: &[&str], unsettled: serde_json::Value) {
        let before = self.kept();
        let error = self.commit(decided).unwrap_err();
        assert_eq!(error["kind"], "conflict");
        assert_eq!(error["unsettled"], unsettled);
        assert!(self.kept() == before);
        if decided.is_empty() {
            assert_eq!(self.conflicts(), unsettled);
            assert!(self.kept() == before);
        }
    }

    /// A commit by hand ends the merge with a commit of two parents.
    fn assert_merged(&self, decided: &[&str]) {
        let answer = self.commit(decided).unwrap();
        assert_eq!(answer["commit"]["summary"], "合わせる");
        let head = self.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.parent_count(), 2);
        let after = Repository::open(&self.root).unwrap();
        assert_eq!(after.state(), RepositoryState::Clean);
        assert!(!after.index().unwrap().has_conflicts());
        assert_eq!(self.conflicts(), serde_json::json!([]));
    }

    /// The bytes of a file in HEAD.
    fn head(&self, path: &str) -> Option<Vec<u8>> {
        let tree = self.repo.head().unwrap().peel_to_tree().unwrap();
        let entry = tree.get_path(Path::new(path)).ok()?;
        Some(self.repo.find_blob(entry.id()).unwrap().content().to_vec())
    }
}

fn adr0366_marks(path: &str, places: &[(usize, usize)]) -> serde_json::Value {
    let places: Vec<_> = places
        .iter()
        .map(|(start, end)| serde_json::json!({ "start": start, "end": end }))
        .collect();
    serde_json::json!({ "kind": "marks", "path": path, "places": places })
}

fn adr0366_choice(path: &str, reason: &str) -> serde_json::Value {
    serde_json::json!({ "kind": "choice", "path": path, "reason": reason })
}

#[test]
fn adr0366_a1_a3_i1_i3_i4_i5_a_merge_is_committed_only_after_its_marks_are_gone() {
    let at = adr0366_merge("adr0366-one", &[adr0366_text("a.gm")]);
    let text = std::fs::read_to_string(at.root.join("a.gm")).unwrap();
    assert!(text.starts_with("<<<<<<<"), "{text}");
    at.assert_stopped(&[], serde_json::json!([adr0366_marks("a.gm", &[(1, 5)])]));
    at.assert_stopped(
        &["a.gm"],
        serde_json::json!([adr0366_marks("a.gm", &[(1, 5)])]),
    );
    at.write("a.gm", "二人の段落。\n");
    assert_eq!(at.conflicts(), serde_json::json!([]));
    at.assert_merged(&[]);
    assert_eq!(at.head("a.gm").unwrap(), "二人の段落。\n".as_bytes());
    assert_eq!(at.head("always.gm").unwrap(), b"theirs");
}

#[test]
fn adr0366_i1_i3_i5_the_list_holds_every_file_and_place_left_in_order() {
    let at = adr0366_merge(
        "adr0366-many",
        &[
            adr0366_text("b/第二章.gm"),
            adr0366_text("a.gm"),
            adr0366_text("c.gm"),
            adr0366_image("b/cover.png"),
        ],
    );
    let mark = "<<<<<<< HEAD\n一\n=======\n二\n>>>>>>> theirs\n";
    at.write("c.gm", &format!("前\n{mark}間\n{mark}"));
    let chapter = adr0366_marks("b/第二章.gm", &[(1, 5)]);
    let last = adr0366_marks("c.gm", &[(2, 6), (8, 12)]);
    let image = adr0366_choice("b/cover.png", "binary");
    at.assert_stopped(
        &[],
        serde_json::json!([adr0366_marks("a.gm", &[(1, 5)]), image, chapter, last]),
    );
    // one of them corrected: the others are left
    at.write("a.gm", "二人の段落。\n");
    at.assert_stopped(&[], serde_json::json!([image, chapter, last]));
    at.assert_stopped(&["b/cover.png"], serde_json::json!([chapter, last]));

    // a commit of a folder alone counts the files of that folder
    let error = at
        .send(
            &at.root.join("b"),
            serde_json::json!({ "kind": "commit", "message": "章だけ", "scope": { "kind": "workspace" } }),
        )
        .unwrap_err();
    assert_eq!(error["unsettled"], serde_json::json!([image, chapter]));
}

#[test]
fn adr0366_i1_i4_marks_have_the_form_of_golem_adr_0853() {
    let at = adr0366_merge("adr0366-form", &[adr0366_text("a.gm")]);
    let diff3 = include_str!("../../tests/fixtures/git-conflicts/diff3.txt");
    let cases: &[(&str, &[(usize, usize)])] = &[
        ("", &[]),
        ("=======\n", &[]),
        ("<<<<<<<\n", &[]),
        ("<<<<<<<\n=======\n>>>>>>>\n", &[(1, 3)]),
        ("<<<<<<< HEAD\n一\n=======\n二\n", &[]),
        ("<<<<<<< HEAD\n一\n=======\n二\n>>>>>>> t", &[(1, 5)]),
        (diff3, &[(3, 9)]),
        (
            "前\r\n<<<<<<< HEAD\r\n一\r\n=======\r\n二\r\n>>>>>>> t\r\n",
            &[(2, 6)],
        ),
        ("<<<<<< HEAD\n一\n======\n二\n>>>>>> t\n", &[]),
        ("<<<<<<<< HEAD\n一\n========\n二\n>>>>>>>> t\n", &[]),
        ("<<<<<<<HEAD\n一\n=======\n二\n>>>>>>> t\n", &[]),
        ("<<<<<<< HEAD\n一\n======= x\n二\n>>>>>>> t\n", &[]),
        (" <<<<<<< HEAD\n 一\n =======\n 二\n >>>>>>> t\n", &[]),
        (
            "<<<<<<< HEAD\n一\n=======\n二\n=======\n三\n>>>>>>> t\n",
            &[(1, 7)],
        ),
        (
            "<<<<<<< HEAD\n<<<<<<< HEAD\n一\n=======\n二\n>>>>>>> t\n",
            &[(2, 6)],
        ),
        (
            "<<<<<<< a\n=======\n>>>>>>> b\n<<<<<<< a\n=======\n>>>>>>> b\n",
            &[(1, 3), (4, 6)],
        ),
        // the closing line alone starts over
        ("<<<<<<< a\n>>>>>>> b\n=======\n>>>>>>> b\n", &[]),
    ];
    for (text, places) in cases {
        at.write("a.gm", text);
        let expected = match places {
            [] => serde_json::json!([]),
            places => serde_json::json!([adr0366_marks("a.gm", places)]),
        };
        assert_eq!(at.conflicts(), expected, "{text}");
    }
    at.write("a.gm", diff3);
    at.assert_stopped(&[], serde_json::json!([adr0366_marks("a.gm", &[(3, 9)])]));
    at.write("a.gm", "見出し\n=======\n");
    at.assert_merged(&[]);
}

#[test]
fn adr0366_i1_the_attribute_adds_a_length_of_marks() {
    let attributes = "*.gm conflict-marker-size=10\n".as_bytes();
    let at = adr0366_merge(
        "adr0366-size",
        &[
            (
                ".gitattributes",
                Some(attributes),
                Some(attributes),
                Some(attributes),
            ),
            adr0366_text("a.gm"),
        ],
    );
    let ten = include_str!("../../tests/fixtures/git-conflicts/marker-size-10.txt");
    // the marks of Aleph's pull have seven characters whatever the attribute says
    let seven = "<<<<<<< HEAD\n一\n=======\n二\n>>>>>>> t\n";
    at.write("a.gm", &format!("{ten}{seven}"));
    at.assert_stopped(
        &[],
        serde_json::json!([adr0366_marks("a.gm", &[(3, 7), (10, 14)])]),
    );
    at.write("a.gm", ten);
    at.assert_stopped(&[], serde_json::json!([adr0366_marks("a.gm", &[(3, 7)])]));
}

#[test]
fn adr0366_i4_i6_an_example_that_a_side_had_does_not_stop_the_commit() {
    let side = |text: &str| format!("{ADR0366_EXAMPLE}間の段落。\n{text}");
    let (base, ours, theirs) = (side(ADR0366_BASE), side(ADR0366_OURS), side(ADR0366_THEIRS));
    let at = adr0366_merge(
        "adr0366-example",
        &[(
            "a.gm",
            Some(base.as_bytes()),
            Some(ours.as_bytes()),
            Some(theirs.as_bytes()),
        )],
    );
    at.assert_stopped(&[], serde_json::json!([adr0366_marks("a.gm", &[(7, 11)])]));
    // a mark around the example is found though the example is not one
    at.write(
        "a.gm",
        &format!("<<<<<<< HEAD\n{ADR0366_EXAMPLE}=======\n二\n>>>>>>> t\n"),
    );
    at.assert_stopped(&[], serde_json::json!([adr0366_marks("a.gm", &[(1, 9)])]));
    // an example written during the merge is taken for a mark
    at.write("a.gm", &ours.replace("晴れ", "曇り"));
    at.assert_stopped(&[], serde_json::json!([adr0366_marks("a.gm", &[(1, 5)])]));
    at.write("a.gm", &ours.replace('\n', "\r\n"));
    at.assert_merged(&[]);
}

#[test]
fn adr0366_i1_i2_i4_files_that_are_not_merged_as_text_need_a_decision() {
    let attributes = "*.csv -merge\n*.dat merge=binary\n".as_bytes();
    let at = adr0366_merge(
        "adr0366-attribute",
        &[
            (
                ".gitattributes",
                Some(attributes),
                Some(attributes),
                Some(attributes),
            ),
            adr0366_text("a.csv"),
            adr0366_text("b.dat"),
        ],
    );
    at.write("a.csv", ADR0366_EXAMPLE);
    at.write("b.dat", ADR0366_OURS);
    let marked = adr0366_marks("a.csv", &[(1, 5)]);
    let other = adr0366_choice("b.dat", "notMerged");
    at.assert_stopped(&[], serde_json::json!([marked, other]));
    at.assert_stopped(&["a.csv", "b.dat"], serde_json::json!([marked]));
    at.write("a.csv", ADR0366_THEIRS);
    at.assert_stopped(
        &["b.dat"],
        serde_json::json!([adr0366_choice("a.csv", "notMerged")]),
    );
    at.assert_merged(&["a.csv", "b.dat"]);
    assert_eq!(at.head("a.csv").unwrap(), ADR0366_THEIRS.as_bytes());
}

#[test]
fn adr0366_a4_i2_i3_i4_an_image_changed_on_both_sides_needs_a_decision() {
    let at = adr0366_merge("adr0366-image", &[adr0366_image("images/cover.png")]);
    let image = serde_json::json!([adr0366_choice("images/cover.png", "binary")]);
    at.assert_stopped(&[], image.clone());
    at.assert_stopped(&["cover.png"], image);
    at.assert_merged(&["images/cover.png"]);
    assert_eq!(at.head("images/cover.png").unwrap(), b"\0ours");
}

#[test]
fn adr0366_i2_i4_a_file_removed_on_one_side_needs_a_decision() {
    let (base, ours, theirs) = (
        Some(ADR0366_BASE.as_bytes()),
        Some(ADR0366_OURS.as_bytes()),
        Some(ADR0366_THEIRS.as_bytes()),
    );
    let at = adr0366_merge(
        "adr0366-one-side",
        &[("a.gm", base, None, theirs), ("b.gm", base, ours, None)],
    );
    let list = [
        adr0366_choice("a.gm", "oneSide"),
        adr0366_choice("b.gm", "oneSide"),
    ];
    at.assert_stopped(&[], serde_json::json!(list));
    std::fs::remove_file(at.root.join("b.gm")).unwrap();
    at.assert_stopped(&[], serde_json::json!(list));
    at.assert_stopped(&["a.gm"], serde_json::json!([list[1]]));
    at.assert_merged(&["a.gm", "b.gm"]);
    assert_eq!(at.head("a.gm").unwrap(), ADR0366_THEIRS.as_bytes());
    assert_eq!(at.head("b.gm"), None);
}

#[test]
fn adr0366_i4_files_removed_from_the_working_tree_or_both_sides_are_settled() {
    let long = "同じ長い段落が続く。\n".repeat(40);
    let long = Some(long.as_bytes());
    // both sides renamed `old.gm`, each to a name of its own: neither has it any more
    let at = adr0366_merge(
        "adr0366-gone",
        &[
            adr0366_text("a.gm"),
            ("old.gm", long, None, None),
            ("ours-name.gm", None, long, None),
            ("theirs-name.gm", None, None, long),
        ],
    );
    let index = at.repo.index().unwrap();
    assert!(index.conflicts().unwrap().any(|conflict| {
        let conflict = conflict.unwrap();
        conflict.our.is_none() && conflict.their.is_none()
    }));
    std::fs::remove_file(at.root.join("a.gm")).unwrap();
    at.assert_stopped(
        &[],
        serde_json::json!([
            adr0366_choice("ours-name.gm", "oneSide"),
            adr0366_choice("theirs-name.gm", "oneSide"),
        ]),
    );
    at.assert_merged(&["ours-name.gm", "theirs-name.gm"]);
    assert_eq!(at.head("a.gm"), None);
    assert_eq!(at.head("old.gm"), None);
    assert!(at.head("ours-name.gm").is_some() && at.head("theirs-name.gm").is_some());
}

#[test]
fn adr0366_i1_i7_a_conflict_outside_a_merge_stops_both_commits() {
    let at = adr0366_merge("adr0366-stash", &[adr0366_text("a.gm")]);
    let automatic = || {
        let before = at.kept();
        let error = at
            .send(
                &at.root,
                serde_json::json!({ "kind": "commit", "message": "Autosave", "scope": { "kind": "automatic", "exclude": [] } }),
            )
            .unwrap_err();
        assert_eq!(error["kind"], "conflict");
        assert!(error.get("unsettled").is_none());
        assert!(at.kept() == before);
        error["message"].as_str().unwrap().to_owned()
    };
    automatic();
    // `git stash pop` leaves conflicts in the index without a merge under way
    at.repo.cleanup_state().unwrap();
    assert_eq!(at.repo.state(), RepositoryState::Clean);
    let left = "error[A02024]: Git の競合が残っているため、自動ではコミットしませんでした。競合を解消してから、Git のパネルの「コミット」でコミットしてください";
    assert_eq!(automatic(), left);
    at.assert_stopped(&[], serde_json::json!([adr0366_marks("a.gm", &[(1, 5)])]));
    // the marks are gone, but the writer has not settled the conflict
    at.write("a.gm", "二人の段落。\n");
    assert_eq!(automatic(), left);
    at.commit(&[]).unwrap();
    let head = at.repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(head.parent_count(), 1);
    assert_eq!(at.head("a.gm").unwrap(), "二人の段落。\n".as_bytes());
}

#[test]
fn adr0366_i8_without_a_conflict_a_text_like_marks_is_committed() {
    let (root, repo, _) = adr0185_repository("adr0366-none");
    let reach = guard::Reach {
        roots: vec![root.clone()],
        ..Default::default()
    };
    let at = Adr0366 { root, repo, reach };
    at.write("a.gm", ADR0366_EXAMPLE);
    at.commit(&[]).unwrap();
    assert_eq!(at.head("a.gm").unwrap(), ADR0366_EXAMPLE.as_bytes());
    // nothing changed: no commit, as before
    assert_eq!(at.commit(&[]).unwrap()["commit"], serde_json::Value::Null);
}
