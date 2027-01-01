//! The builds of the previews of the pages and of the text, in the app's cache (docs/adr/0377).
use super::publish::output_dir;
use super::{build_args, build_in_cache, preview_root, BuildArgs, PreviewBuild, Result};
use crate::guard::is_named_pdf_target;
use crate::messages;
use crate::stops::Stop;
use serde::Deserialize;
use std::path::{Path, PathBuf};

/// What a preview of the pages or of the text builds. The layout map is asked for only where Golem
/// takes the option: with a galley it always writes one.
#[derive(Clone, Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum PagePreview {
    Html,
    Galley,
    Pdf { source_map: bool },
    NamedPdf { name: String, source_map: bool },
}

impl PagePreview {
    /// The name of a target of Golem; a galley is none.
    fn target(&self) -> Result<Option<String>> {
        match self {
            Self::Html => Ok(Some("html".into())),
            Self::Galley => Ok(None),
            Self::Pdf { .. } => Ok(Some("pdf".into())),
            Self::NamedPdf { name, .. } => Some(format!("pdf:{name}"))
                .filter(|target| is_named_pdf_target(target))
                .map(Some)
                .ok_or_else(|| {
                    messages::internal(&format!(
                        "error[A09110]: 名前付き PDF の名前に使えません：「{name}」"
                    ))
                }),
        }
    }

    /// The output folder, from `build/`.
    fn folder(&self) -> Result<PathBuf> {
        Ok(match self.target()? {
            Some(target) => output_dir(&target),
            None => PathBuf::from("galley"),
        })
    }

    fn args(&self) -> Result<BuildArgs> {
        let mapped = matches!(
            self,
            Self::Pdf { source_map: true }
                | Self::NamedPdf {
                    source_map: true,
                    ..
                }
        );
        let of = match self.target()? {
            Some(target) => vec!["--target".to_owned(), target],
            None => vec!["--galley".to_owned()],
        };
        let args: Vec<_> = std::iter::once("build".to_owned())
            .chain(of)
            .chain(mapped.then(|| "--source-map".to_owned()))
            .collect();
        build_args(&args)
    }

    /// The place that keeps the last preview, and the output folder from there.
    fn place(&self, cache: &Path, project: &Path) -> Result<(PathBuf, PathBuf)> {
        let folder = self.folder()?;
        let place = preview_root(cache, "page-preview", project)?.join(&folder);
        Ok((place, Path::new("build").join(folder)))
    }
}

/// The folder of the files of the preview, whether or not it was built yet.
pub(crate) fn page_preview_dir(
    cache: &Path,
    project: &Path,
    output: &PagePreview,
) -> Result<PathBuf> {
    output
        .place(cache, project)
        .map(|(place, folder)| place.join(folder))
}

/// Builds the preview. None when the stop was asked before it was being put in place.
pub(crate) fn page_preview(
    golem: &Path,
    project: &Path,
    cache: &Path,
    output: &PagePreview,
    stop: &Stop,
    license: &mut impl FnMut(&[String]) -> Result<serde_json::Value>,
    missing: &mut impl FnMut(&str) -> Option<String>,
) -> Result<Option<PreviewBuild>> {
    let (place, folder) = output.place(cache, project)?;
    build_in_cache(
        golem,
        project,
        cache,
        (&place, &folder, output.args()?),
        stop,
        license,
        missing,
    )
}
