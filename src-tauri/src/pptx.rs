//! Read-only PPTX inspection for Aleph (docs/adr/0259).
//! Enforces archive limits, rejects path traversal / duplicates / external refs,
//! reads slide order & dimensions from presentation.xml, and computes SHA-256
//! from the exact bytes read.

use crate::sha256;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read};
use std::path::Path;

pub const MAX_INPUT_BYTES: usize = 1024 * 1024 * 1024; // 1 GiB
pub const MAX_ENTRIES: usize = 16_384;
pub const MAX_ENTRY_BYTES: u64 = 256 * 1024 * 1024; // 256 MiB
pub const MAX_TOTAL_UNCOMPRESSED_BYTES: u64 = 2 * 1024 * 1024 * 1024; // 2 GiB

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PptxSlide {
    pub index: usize, // 1-based
    pub path: String,
    pub texts: Vec<String>,
    pub image_count: usize,
    pub shape_count: usize,
    pub table_count: usize,
    pub approximate: bool,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PptxDocument {
    pub sha256: String,
    pub width_emu: u64,
    pub height_emu: u64,
    pub slides: Vec<PptxSlide>,
    pub has_macros: bool,
}

fn normalize_archive_path(raw: &str) -> Result<String, String> {
    if raw.is_empty() || raw.contains('\0') || raw.contains('\\') || raw.starts_with('/') {
        return Err(format!(
            "error[A20001]: 不正なアーカイブパスを拒否しました: {raw}"
        ));
    }
    if raw.len() >= 2 && raw.as_bytes()[1] == b':' && raw.as_bytes()[0].is_ascii_alphabetic() {
        return Err(format!(
            "error[A20001]: 不正なアーカイブパスを拒否しました: {raw}"
        ));
    }
    let mut parts = Vec::new();
    for part in raw.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return Err(format!(
                "error[A20003]: 出力の範囲外を指す参照を拒否しました: {raw}"
            ));
        }
        parts.push(part);
    }
    if parts.is_empty() {
        return Err(format!(
            "error[A20004]: 空のアーカイブパスを拒否しました: {raw}"
        ));
    }
    Ok(parts.join("/"))
}

fn resolve_rel_target(base_dir: &str, target: &str) -> Result<String, String> {
    if target.contains("://") || target.starts_with("//") {
        return Err(format!(
            "error[A20005]: 外部資源への参照を拒否しました: {target}"
        ));
    }
    let joined = if let Some(stripped) = target.strip_prefix('/') {
        stripped.to_string()
    } else if base_dir.is_empty() {
        target.to_string()
    } else {
        format!("{base_dir}/{target}")
    };
    let mut stack: Vec<&str> = Vec::new();
    for part in joined.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            if stack.pop().is_none() {
                return Err(format!(
                    "error[A20003]: 出力の範囲外を指す参照を拒否しました: {target}"
                ));
            }
        } else {
            stack.push(part);
        }
    }
    Ok(stack.join("/"))
}

fn attr_value(tag: &str, name: &str) -> Option<String> {
    for quote in ['"', '\''] {
        let needle = format!("{name}={quote}");
        if let Some(start) = tag.find(&needle) {
            let rest = &tag[start + needle.len()..];
            if let Some(end) = rest.find(quote) {
                return Some(rest[..end].to_string());
            }
        }
    }
    None
}

fn parse_rels(xml: &str) -> HashMap<String, (String, bool)> {
    let mut map = HashMap::new();
    let mut rest = xml;
    while let Some(pos) = rest.find("<Relationship") {
        let after = &rest[pos..];
        let Some(end) = after.find('>') else { break };
        let tag = &after[..=end];
        if let (Some(id), Some(target)) = (attr_value(tag, "Id"), attr_value(tag, "Target")) {
            let external = attr_value(tag, "TargetMode")
                .is_some_and(|m| m.eq_ignore_ascii_case("External"))
                || target.contains("://");
            map.insert(id, (target, external));
        }
        rest = &after[end + 1..];
    }
    map
}

fn parse_presentation(xml: &str) -> (u64, u64, Vec<String>) {
    let mut width_emu = 9_144_000u64; // default 10 in
    let mut height_emu = 6_858_000u64; // default 7.5 in
    if let Some(pos) = xml.find("<p:sldSz") {
        if let Some(end) = xml[pos..].find('>') {
            let tag = &xml[pos..pos + end];
            if let Some(cx) = attr_value(tag, "cx").and_then(|v| v.parse::<u64>().ok()) {
                width_emu = cx;
            }
            if let Some(cy) = attr_value(tag, "cy").and_then(|v| v.parse::<u64>().ok()) {
                height_emu = cy;
            }
        }
    }
    let mut r_ids = Vec::new();
    if let Some(list_start) = xml.find("<p:sldIdLst") {
        let list_slice = &xml[list_start..];
        let list_end = list_slice.find("</p:sldIdLst>").unwrap_or(list_slice.len());
        let mut rest = &list_slice[..list_end];
        while let Some(pos) = rest.find("<p:sldId") {
            let after = &rest[pos..];
            let Some(end) = after.find('>') else { break };
            let tag = &after[..=end];
            if let Some(rid) = attr_value(tag, "r:id") {
                r_ids.push(rid);
            }
            rest = &after[end + 1..];
        }
    }
    (width_emu, height_emu, r_ids)
}

fn extract_tag_texts(xml: &str, open_prefix: &str, close_tag: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(pos) = rest.find(open_prefix) {
        let after = &rest[pos + open_prefix.len()..];
        let Some(gt) = after.find('>') else { break };
        if after[..gt].ends_with('/') {
            rest = &after[gt + 1..];
            continue;
        }
        let inner = &after[gt + 1..];
        let Some(end) = inner.find(close_tag) else {
            break;
        };
        let text = inner[..end]
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'");
        if !text.is_empty() {
            out.push(text);
        }
        rest = &inner[end + close_tag.len()..];
    }
    out
}

pub fn load_pptx_bytes(bytes: &[u8]) -> Result<PptxDocument, String> {
    if bytes.len() > MAX_INPUT_BYTES {
        return Err("error[A20006]: PPTX が上限（1 GiB）を超えています".to_string());
    }
    let sha = sha256::hex(bytes);
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("error[A20007]: PPTX アーカイブを開けませんでした: {e}"))?;
    if archive.len() > MAX_ENTRIES {
        return Err("error[A20008]: PPTX の項目数が上限（16,384）を超えています".to_string());
    }

    let mut seen = HashSet::new();
    let mut total_uncompressed: u64 = 0;
    let mut entries: HashMap<String, Vec<u8>> = HashMap::new();
    let mut has_macros = false;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("error[A20009]: PPTX 項目の読み取りに失敗しました: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let raw_name = entry
            .name()
            .map_err(|e| format!("error[A20002]: 不正なアーカイブパスを拒否しました: {e}"))?;
        let norm = normalize_archive_path(&raw_name)?;
        if !seen.insert(norm.clone()) {
            return Err(format!(
                "error[A20010]: 正規化後に重複する項目があります: {norm}"
            ));
        }
        if entry.size() > MAX_ENTRY_BYTES {
            return Err(format!(
                "error[A20011]: 項目が上限（256 MiB）を超えています: {norm}"
            ));
        }
        let mut buf = Vec::new();
        let read_len = (&mut entry)
            .take(MAX_ENTRY_BYTES + 1)
            .read_to_end(&mut buf)
            .map_err(|e| format!("error[A20012]: 項目の展開に失敗しました ({norm}): {e}"))?;
        if read_len as u64 > MAX_ENTRY_BYTES {
            return Err(format!(
                "error[A20013]: 展開後の項目が上限（256 MiB）を超えています: {norm}"
            ));
        }
        total_uncompressed = total_uncompressed
            .checked_add(read_len as u64)
            .ok_or_else(|| "error[A20014]: 展開合計が上限（2 GiB）を超えています".to_string())?;
        if total_uncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES {
            return Err("error[A20014]: 展開合計が上限（2 GiB）を超えています".to_string());
        }
        if norm.ends_with("vbaProject.bin") {
            has_macros = true;
            continue; // never execute or keep macro binary
        }
        entries.insert(norm, buf);
    }

    let pres_bytes = entries
        .get("ppt/presentation.xml")
        .ok_or_else(|| "error[A20015]: ppt/presentation.xml が見つかりません".to_string())?;
    let pres_xml = std::str::from_utf8(pres_bytes)
        .map_err(|_| "error[A20016]: ppt/presentation.xml が UTF-8 ではありません".to_string())?;
    let (width_emu, height_emu, slide_rids) = parse_presentation(pres_xml);

    let pres_rels_xml = entries
        .get("ppt/_rels/presentation.xml.rels")
        .and_then(|b| std::str::from_utf8(b).ok())
        .unwrap_or("");
    let pres_rels = parse_rels(pres_rels_xml);

    let mut slides = Vec::with_capacity(slide_rids.len());
    for (idx, rid) in slide_rids.into_iter().enumerate() {
        let Some((target, external)) = pres_rels.get(&rid) else {
            return Err(format!(
                "error[A20017]: スライドの関連付け {rid} が見つかりません"
            ));
        };
        if *external {
            return Err(format!(
                "error[A20018]: 外部スライド参照を拒否しました: {target}"
            ));
        }
        let slide_path = resolve_rel_target("ppt", target)?;
        let slide_bytes = entries
            .get(&slide_path)
            .ok_or_else(|| format!("error[A20019]: スライドが見つかりません: {slide_path}"))?;
        let slide_xml = std::str::from_utf8(slide_bytes)
            .map_err(|_| format!("error[A20020]: スライドが UTF-8 ではありません: {slide_path}"))?;
        let texts = extract_tag_texts(slide_xml, "<a:t", "</a:t>");
        let image_count = slide_xml.matches("<p:pic").count();
        let shape_count = slide_xml.matches("<p:sp").count();
        let table_count = slide_xml.matches("<a:tbl").count();
        let mut reasons = Vec::new();
        if slide_xml.contains("<p:oleObj") || slide_xml.contains("<mc:AlternateContent") {
            // ADR 0189: not an error text
            reasons.push("埋め込みオブジェクトまたは代替要素は近似表示です".to_string());
        }
        if has_macros {
            reasons.push("マクロは実行せず省略しています".to_string()); // ADR 0189: not an error text
        }
        slides.push(PptxSlide {
            index: idx + 1,
            path: slide_path,
            texts,
            image_count,
            shape_count,
            table_count,
            approximate: !reasons.is_empty(),
            reasons,
        });
    }

    Ok(PptxDocument {
        sha256: sha,
        width_emu,
        height_emu,
        slides,
        has_macros,
    })
}

pub fn load_pptx_file(path: &Path) -> Result<PptxDocument, String> {
    let bytes = std::fs::read(path).map_err(|e| {
        format!(
            "error[A20021]: PPTX を開けませんでした ({}): {e}",
            path.display()
        )
    })?;
    load_pptx_bytes(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn build_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cur = Cursor::new(Vec::new());
        {
            let mut zw = ZipWriter::new(&mut cur);
            for (name, data) in files {
                zw.start_file(*name, SimpleFileOptions::default()).unwrap();
                zw.write_all(data).unwrap();
            }
            zw.finish().unwrap();
        }
        cur.into_inner()
    }

    #[test]
    fn adr0259_i1_slide_order_follows_presentation_definition_not_lexicographical() {
        let pres = br#"<p:presentation><p:sldSz cx="12192000" cy="6858000"/><p:sldIdLst><p:sldId id="256" r:id="rId10"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>"#;
        let rels = br#"<Relationships><Relationship Id="rId2" Target="slides/slide2.xml"/><Relationship Id="rId10" Target="slides/slide10.xml"/></Relationships>"#;
        let s2 = br#"<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#;
        let s10 = br#"<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>First</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>"#;
        let bytes = build_zip(&[
            ("ppt/presentation.xml", pres),
            ("ppt/_rels/presentation.xml.rels", rels),
            ("ppt/slides/slide2.xml", s2),
            ("ppt/slides/slide10.xml", s10),
        ]);
        let doc = load_pptx_bytes(&bytes).unwrap();
        assert_eq!(doc.slides.len(), 2);
        assert_eq!(doc.slides[0].path, "ppt/slides/slide10.xml");
        assert_eq!(doc.slides[0].texts, vec!["First"]);
        assert_eq!(doc.slides[1].path, "ppt/slides/slide2.xml");
        assert_eq!(doc.slides[1].texts, vec!["Second"]);
    }

    #[test]
    fn adr0259_i4_rejects_traversal_duplicates_and_external_refs() {
        let traversal = build_zip(&[("../outside.xml", b"x")]);
        assert!(load_pptx_bytes(&traversal).is_err());

        let duplicate = build_zip(&[
            ("ppt/presentation.xml", b"<p:presentation/>"),
            ("ppt/./presentation.xml", b"<p:presentation/>"),
        ]);
        assert!(load_pptx_bytes(&duplicate).is_err());

        let external = build_zip(&[
            ("ppt/presentation.xml", br#"<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>"#),
            ("ppt/_rels/presentation.xml.rels", br#"<Relationships><Relationship Id="rId1" Target="https://evil.example/slide.xml" TargetMode="External"/></Relationships>"#),
        ]);
        assert!(load_pptx_bytes(&external).is_err());
    }
}
