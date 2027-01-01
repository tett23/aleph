//! The inputs of the soft proof (docs/adr/0243), read by Rust: shem.wasm with the
//! soft-proof API of tett23/shem ADR 0086, the CMYK ICC profile the writer chose, and the
//! PNG of a confirmed frame to save. No release of shem has that API yet, so the module
//! is looked for beside the shem binary (or where `ALEPH_SHEM_WASM` names it), never
//! bundled.

use std::path::{Path, PathBuf};

type R<T> = Result<T, String>;

/// Where shem.wasm is looked for: `ALEPH_SHEM_WASM`, then beside the shem binary.
pub fn wasm_candidates(env: Option<PathBuf>, shem: Option<&Path>) -> Vec<PathBuf> {
    env.into_iter()
        .filter(|p| !p.as_os_str().is_empty())
        .chain(shem.and_then(Path::parent).map(|dir| dir.join("shem.wasm")))
        .collect()
}

/// The first candidate that is a WebAssembly module.
pub fn read_wasm(candidates: &[PathBuf]) -> R<Vec<u8>> {
    let found = candidates.iter().find(|p| p.is_file()).ok_or_else(|| {
        let places = candidates
            .iter()
            .map(|p| p.display().to_string())
            .collect::<Vec<_>>()
            .join("、");
        format!(
            "error[A20022]: 分版を表示できません。shem.wasm が見つかりません（探した場所：{places}）。shem ADR 0086 を含む shem の shem.wasm を、shem のバイナリと同じフォルダーに置いてから、もう一度「分版」を押してください"
        )
    })?;
    let bytes = std::fs::read(found).map_err(|e| {
        format!(
            "error[A20023]: 分版を表示できません。{} を読めませんでした（{e}）。ファイルの権限を確かめてから、もう一度「分版」を押してください",
            found.display()
        )
    })?;
    if !bytes.starts_with(b"\0asm") {
        return Err(format!(
            "error[A20024]: 分版を表示できません。{} は WebAssembly ではありません。shem の shem.wasm を置きなおしてから、もう一度「分版」を押してください",
            found.display()
        ));
    }
    Ok(bytes)
}

/// A CMYK output profile: the header's size, `acsp`, the `prtr` class and the CMYK space.
pub fn check_profile(bytes: &[u8]) -> R<()> {
    let field = |at: usize| bytes.get(at..at + 4).unwrap_or_default();
    let what = if bytes.len() < 132 || field(36) != b"acsp" {
        Some("error[A20025]: ICC プロファイルではありません")
    } else if u32::from_be_bytes(field(0).try_into().unwrap_or_default()) as usize != bytes.len() {
        Some("error[A20026]: ファイルの長さがプロファイルの見出しと合いません")
    } else if field(12) != b"prtr" || field(16) != b"CMYK" {
        Some("error[A20027]: CMYK の出力用プロファイルではありません")
    } else {
        None
    };
    match what {
        Some(why) => Err(format!(
            "error[A20028]: 選んだファイルを印刷条件に使えません（{why}）。CMYK の出力用 ICC プロファイル（.icc、.icm）を選びなおしてください"
        )),
        None => Ok(()),
    }
}

pub fn read_profile(path: &Path) -> R<Vec<u8>> {
    let bytes = std::fs::read(path).map_err(|e| {
        format!(
            "error[A20029]: {} を読めませんでした（{e}）。ファイルの権限を確かめてから、もう一度選んでください",
            path.display()
        )
    })?;
    check_profile(&bytes)?;
    Ok(bytes)
}

/// Only a PNG is written where the writer picked.
pub fn check_png(bytes: &[u8]) -> R<()> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok(())
    } else {
        Err("error[A20030]: 確定した画像が PNG ではないため保存しませんでした。分版をもう一度表示してから保存してください".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(class: &[u8; 4], space: &[u8; 4]) -> Vec<u8> {
        let mut p = vec![0u8; 132];
        p[0..4].copy_from_slice(&132u32.to_be_bytes());
        p[12..16].copy_from_slice(class);
        p[16..20].copy_from_slice(space);
        p[36..40].copy_from_slice(b"acsp");
        p
    }

    // ADR 0243
    #[test]
    fn soft_proof_takes_only_a_cmyk_output_profile() {
        assert!(check_profile(&profile(b"prtr", b"CMYK")).is_ok());
        let rgb = check_profile(&profile(b"mntr", b"RGB ")).unwrap_err();
        assert!(rgb.contains("CMYK の出力用"), "{rgb}");
        assert!(check_profile(b"not a profile")
            .unwrap_err()
            .contains("error[A20025]: ICC プロファイルではありません"));
        let mut short = profile(b"prtr", b"CMYK");
        short.push(0);
        assert!(check_profile(&short).unwrap_err().contains("長さ"));
    }

    // ADR 0243
    #[test]
    fn soft_proof_looks_for_shem_wasm_by_the_setting_then_beside_shem() {
        let c = wasm_candidates(
            Some(PathBuf::from("/x/shem.wasm")),
            Some(Path::new("/opt/bin/shem")),
        );
        assert_eq!(
            c,
            vec![
                PathBuf::from("/x/shem.wasm"),
                PathBuf::from("/opt/bin/shem.wasm")
            ]
        );
        assert_eq!(
            wasm_candidates(Some(PathBuf::new()), None),
            Vec::<PathBuf>::new()
        );
    }

    // ADR 0243
    #[test]
    fn soft_proof_says_where_it_looked_and_what_to_do() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("shem.wasm");
        let e = read_wasm(std::slice::from_ref(&missing)).unwrap_err();
        assert!(
            e.starts_with("error[A20022]: 分版を表示できません。"),
            "{e}"
        );
        assert!(e.contains(&missing.display().to_string()));
        assert!(e.contains("置いてから"));
        std::fs::write(&missing, b"MZ").unwrap();
        assert!(read_wasm(std::slice::from_ref(&missing))
            .unwrap_err()
            .contains("WebAssembly ではありません"));
        std::fs::write(&missing, b"\0asm\x01\0\0\0").unwrap();
        assert_eq!(read_wasm(&[missing]).unwrap().len(), 8);
    }

    // ADR 0243
    #[test]
    fn soft_proof_saves_only_a_png() {
        assert!(check_png(b"\x89PNG\r\n\x1a\nrest").is_ok());
        assert!(check_png(b"GIF89a").is_err());
    }
}
