use serde::Serialize;
use std::io;
use std::path::Path;

#[derive(Serialize)]
pub struct Inventory {
    language: Option<String>,
    files: Vec<String>,
}

/// The project whose specimens could not be listed; `cause` is the OS's text.
pub fn unreadable(root: &Path, cause: io::Error) -> String {
    crate::messages::with_cause(
        &format!(
            "{} のフォントの見本の一覧を読めませんでした。プロジェクトの manifest.toml があるかを確かめてから、フォントのパネルを開きなおしてください",
            root.display()
        ),
        cause,
    )
}

pub fn inventory(root: &Path) -> io::Result<Inventory> {
    let manifest = root.join("manifest.toml");
    if !std::fs::symlink_metadata(&manifest)?.file_type().is_file() {
        return Err(io::Error::other("expected a project manifest"));
    }
    let language = std::fs::read_to_string(manifest)
        .ok()
        .and_then(|source| source.parse::<toml::Table>().ok())
        .and_then(|doc| {
            doc.get("metadata")?
                .get("language")?
                .as_str()
                .map(str::to_owned)
        });
    let mut files = Vec::new();
    let mut directories = vec![root.to_path_buf()];
    while let Some(dir) = directories.pop() {
        for item in std::fs::read_dir(&dir)? {
            let item = item?;
            let kind = item.file_type()?;
            let name = item.file_name();
            if kind.is_dir() && name != ".git" && !(dir == root && name == "build") {
                directories.push(item.path());
            } else if kind.is_file() {
                let path = item.path();
                let extension = path.extension().and_then(|ext| ext.to_str());
                if extension.is_some_and(|ext| {
                    ["otf", "ttf", "woff", "woff2"]
                        .iter()
                        .any(|kind| ext.eq_ignore_ascii_case(kind))
                }) {
                    if let Some(relative) = path
                        .strip_prefix(root)
                        .ok()
                        .filter(|path| path.to_str().is_some())
                        .and_then(crate::web_path::web_path)
                    {
                        files.push(relative);
                    }
                }
            }
        }
    }
    files.sort();
    Ok(Inventory { language, files })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::testdir;

    #[test]
    fn adr0125_i1_a1_a2_lists_local_fonts_and_reads_language() {
        let root = testdir::fresh("font-specimens");
        std::fs::write(
            root.join("manifest.toml"),
            "[metadata]\nlanguage = 'en-US'\n",
        )
        .unwrap();
        for file in [
            "a/Demo.OTF",
            "b/Demo.OTF",
            ".git/no.ttf",
            "build/no.woff2",
            "readme.md",
        ] {
            let path = root.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, []).unwrap();
        }
        // windows-pending: ADR 0336 links in tests wait for the second stage
        #[cfg(unix)]
        crate::platform::testkit::symlink("/outside.ttf", root.join("link.ttf"));
        let result = inventory(&root).unwrap();
        assert_eq!(result.language.as_deref(), Some("en-US"));
        assert_eq!(result.files, ["a/Demo.OTF", "b/Demo.OTF"]);
        std::fs::write(root.join("manifest.toml"), "[metadata]\n").unwrap();
        assert_eq!(inventory(&root).unwrap().language, None);
    }
}
