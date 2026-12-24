//! The screen and Rust give a sheet the same project (docs/adr/0355). The table is the one
//! that app/workspace.test.ts reads.
use crate::fsops::{self, testdir, write_text};
use crate::resource_library::{self, Roots};
use crate::{assistant_project, tree_move};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

#[derive(Deserialize)]
struct Table {
    files: Vec<String>,
    projects: Vec<String>,
    sheets: BTreeMap<String, Option<String>>,
}

fn table() -> Table {
    serde_json::from_str(include_str!("../../app/nested-projects-fixture.json")).unwrap()
}

fn placed(name: &str, files: &[String]) -> PathBuf {
    let root = testdir::fresh(name).canonicalize().unwrap();
    for file in files {
        write_text(&root.join(file), "").unwrap();
    }
    root
}

fn roots_of(root: &Path) -> Roots {
    Roots {
        workspaces: vec![root.to_owned()],
        shared: None,
        plugins: root.join("no-plugins"),
        disabled: vec![],
    }
}

/// The project that the assistant reads for a sheet, told by a mark in each project's folder.
fn assistants(root: &Path, sheet: &Path) -> Option<PathBuf> {
    assistant_project::Project::for_sheet(&[root.to_owned()], sheet, vec![])
        .unwrap()
        .map(|project| root.join(project.read("mark.txt", 1, 1).unwrap()))
}

#[test]
fn adr0355_i1_i2_i6_every_part_gives_the_projects_and_sheets_of_the_table() {
    let table = table();
    let root = placed("nested-projects", &table.files);
    for project in &table.projects {
        write_text(&root.join(project).join("mark.txt"), project).unwrap();
    }
    let expected: BTreeSet<PathBuf> = table.projects.iter().map(|p| root.join(p)).collect();
    for top in [root.clone(), root.join("book")] {
        let below: BTreeSet<PathBuf> = expected
            .iter()
            .filter(|p| p.starts_with(&top))
            .cloned()
            .collect();
        let moves = tree_move::inventory(&top).unwrap().projects;
        assert_eq!(moves.len(), below.len());
        assert_eq!(moves.into_iter().collect::<BTreeSet<_>>(), below);
        let library: Vec<PathBuf> = resource_library::inventory(&roots_of(&top))
            .projects
            .into_iter()
            .map(|project| project.path)
            .collect();
        assert_eq!(library, below.iter().cloned().collect::<Vec<_>>());
    }
    for (sheet, project) in &table.sheets {
        let sheet = root.join(sheet);
        let project = project.as_ref().map(|p| root.join(p));
        assert_eq!(fsops::project_of(&root, &sheet), project, "{sheet:?}");
        assert_eq!(assistants(&root, &sheet), project, "{sheet:?}");
    }
    for file in &table.files {
        let folder = root.join(file).parent().unwrap().to_owned();
        assert_eq!(
            resource_library::project_target(&roots_of(&root), &folder),
            expected.contains(&folder),
            "{folder:?}"
        );
    }
}

#[test]
fn adr0355_i6_what_the_tree_does_not_show_in_a_book_belongs_to_the_book() {
    let hidden = [".draft", "node_modules/p", "chapters/build", "target"];
    let mut files = vec!["book/manifest.toml".to_owned()];
    for folder in hidden {
        files.push(format!("book/{folder}/manifest.toml"));
        files.push(format!("book/{folder}/a.gm"));
    }
    let root = placed("nested-hidden", &files);
    let book = root.join("book");
    write_text(&book.join("mark.txt"), "book").unwrap();
    for folder in hidden {
        let sheet = book.join(folder).join("a.gm");
        assert_eq!(fsops::project_of(&root, &sheet), Some(book.clone()));
        assert_eq!(assistants(&root, &sheet), Some(book.clone()));
        let folder = book.join(folder);
        assert!(!resource_library::project_target(&roots_of(&root), &folder));
    }
    let library = resource_library::inventory(&roots_of(&root)).projects;
    assert_eq!(library.len(), 1);
}
