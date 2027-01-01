//! Output artifact inspection for Aleph (docs/adr/0259).
//! Reads output bytes once, computes SHA-256, and inspects PDF standard
//! declarations, outlines, and structure tags without guessing reading order.

use crate::sha256;
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PdfInspection {
    pub sha256: String,
    pub pdf_version: Option<String>,
    pub declared_standards: Vec<String>,
    pub has_output_intent: bool,
    pub has_struct_tree: bool,
    pub is_marked: bool,
    pub bookmarks: Vec<String>,
    pub structure_error: Option<String>,
}

// ADR 0189: no error texts of the screen in this item
pub fn inspect_pdf_bytes(bytes: &[u8]) -> PdfInspection {
    let sha = sha256::hex(bytes);
    let text = String::from_utf8_lossy(bytes);

    let pdf_version = text
        .lines()
        .next()
        .and_then(|line| line.strip_prefix("%PDF-"))
        .map(|v| v.trim().to_string());

    let mut declared_standards = Vec::new();
    if text.contains("GTS_PDFXVersion") && text.contains("PDF/X-4") {
        declared_standards.push("PDF/X-4".to_string());
    }
    if text.contains("pdfaid:part") && text.contains("2") {
        declared_standards.push("PDF/A-2a".to_string());
    }
    if text.contains("pdfuaid:part") && text.contains("1") {
        declared_standards.push("PDF/UA-1".to_string());
    }
    if pdf_version.as_deref() == Some("1.7") {
        declared_standards.push("PDF 1.7".to_string());
    }

    let has_output_intent = text.contains("/OutputIntents");
    let has_struct_tree = text.contains("/StructTreeRoot");
    let is_marked = text.contains("/Marked true");

    let mut bookmarks = Vec::new();
    let mut rest = text.as_ref();
    while let Some(pos) = rest.find("/Title (") {
        let after = &rest[pos + "/Title (".len()..];
        if let Some(end) = after.find(')') {
            let title = after[..end].trim();
            if !title.is_empty() {
                bookmarks.push(title.to_string());
            }
            rest = &after[end + 1..];
        } else {
            break;
        }
    }

    let structure_error = if !has_struct_tree {
        Some(
            "StructTreeRoot がないため、タグの読み順を取得できません（画面座標からは推定しません）"
                .to_string(),
        )
    } else {
        None
    };

    PdfInspection {
        sha256: sha,
        pdf_version,
        declared_standards,
        has_output_intent,
        has_struct_tree,
        is_marked,
        bookmarks,
        structure_error,
    }
}

// ADR 0189: no error texts of the screen in this item
pub fn inspect_pdf_file(path: &Path) -> Result<PdfInspection, String> {
    let bytes = std::fs::read(path)
        .map_err(|e| format!("PDF を読めませんでした ({}): {e}", path.display()))?;
    Ok(inspect_pdf_bytes(&bytes))
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResourceDigest {
    pub path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactDigest {
    pub sha256: String,
    pub resources: Vec<ResourceDigest>,
}

// ADR 0189: no error texts of the screen in this item
pub fn inspect_artifact_files(
    main_path: &Path,
    resource_paths: &[String],
) -> Result<ArtifactDigest, String> {
    let main_bytes = std::fs::read(main_path).map_err(|e| {
        format!(
            "出力ファイルを読めませんでした ({}): {e}",
            main_path.display()
        )
    })?;
    let mut resources = Vec::with_capacity(resource_paths.len());
    for p in resource_paths {
        let b =
            std::fs::read(p).map_err(|e| format!("関連ファイルを読めませんでした ({p}): {e}"))?;
        resources.push(ResourceDigest {
            path: p.clone(),
            sha256: sha256::hex(&b),
        });
    }
    resources.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(ArtifactDigest {
        sha256: sha256::hex(&main_bytes),
        resources,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adr0259_i2_reads_multiple_declarations_and_never_guesses_missing_tags() {
        let pdf = b"%PDF-1.7\n/OutputIntents [] /GTS_PDFXVersion (PDF/X-4) <pdfaid:part>2</pdfaid:part> <pdfuaid:part>1</pdfuaid:part>\n/Title (Chapter 1)\n";
        let info = inspect_pdf_bytes(pdf);
        assert_eq!(info.sha256, sha256::hex(pdf));
        assert_eq!(info.pdf_version.as_deref(), Some("1.7"));
        assert!(info.declared_standards.contains(&"PDF/X-4".to_string()));
        assert!(info.declared_standards.contains(&"PDF/A-2a".to_string()));
        assert!(info.declared_standards.contains(&"PDF/UA-1".to_string()));
        assert!(info.declared_standards.contains(&"PDF 1.7".to_string()));
        assert!(info.has_output_intent);
        assert!(!info.has_struct_tree);
        assert!(info.structure_error.is_some());
        assert_eq!(info.bookmarks, vec!["Chapter 1"]);
    }
}
