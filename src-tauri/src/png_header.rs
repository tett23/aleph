//! The size of a PNG from its first 24 bytes, without reading its pixels (docs/adr/0349).
use crate::guard::{Access, Reach};
use std::fs::File;
use std::io::Read;
use std::path::Path;

const START: &[u8; 16] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR";

/// The width and height in the header; None when it is short, not a PNG's, or empty in a direction.
pub fn size(source: &mut impl Read) -> Option<(u32, u32)> {
    let mut head = [0; 24];
    source.read_exact(&mut head).ok()?;
    let sides = head.strip_prefix(START)?;
    let width = u32::from_be_bytes(sides[..4].try_into().ok()?);
    let height = u32::from_be_bytes(sides[4..].try_into().ok()?);
    (width != 0 && height != 0).then_some((width, height))
}

/// The size of each file, in order; refuses the whole request when one path is out of reach.
pub fn sizes(reach: &Reach, paths: &[String]) -> Result<Vec<Option<(u32, u32)>>, String> {
    paths
        .iter()
        .try_for_each(|path| reach.check(Path::new(path), Access::Read))?;
    Ok(paths
        .iter()
        .map(|path| File::open(path).ok().and_then(|mut file| size(&mut file)))
        .collect())
}

#[cfg(test)]
mod tests;
