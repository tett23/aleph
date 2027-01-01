//! A font's character map (docs/adr/0192): which characters it has, by the
//! `cmap` subtables of format 4 and 12, and which variation sequences it
//! has, by the subtable of format 14. Only these three formats are read.
//! A collection (`ttcf`) is read at its first font, as Golem does.

/// The character map of one font.
pub(crate) struct Cmap {
    data: Vec<u8>,
    /// The subtable for characters: of format 12, else of format 4.
    chars: Option<(usize, u16)>,
    /// The subtable of format 14.
    sequences: Option<usize>,
}

fn u8_at(b: &[u8], o: usize) -> Option<u32> {
    b.get(o).map(|&x| u32::from(x))
}

fn u16_at(b: &[u8], o: usize) -> Option<u32> {
    Some(u8_at(b, o)? << 8 | u8_at(b, o + 1)?)
}

fn u24_at(b: &[u8], o: usize) -> Option<u32> {
    Some(u16_at(b, o)? << 8 | u8_at(b, o + 2)?)
}

fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    Some(u16_at(b, o)? << 16 | u16_at(b, o + 2)?)
}

/// The offset of the `cmap` table of the font (the first font of a collection).
fn cmap_offset(b: &[u8]) -> Option<usize> {
    let font = if b.get(0..4)? == b"ttcf" {
        u32_at(b, 12)? as usize
    } else {
        0
    };
    let count = u16_at(b, font + 4)? as usize;
    (0..count)
        .map(|i| font + 12 + i * 16)
        .find(|&record| b.get(record..record + 4) == Some(b"cmap"))
        .and_then(|record| u32_at(b, record + 8))
        .map(|offset| offset as usize)
}

/// The subtables of the `cmap` table at `cmap`: (offset, format) of each encoding record.
fn subtables(b: &[u8], cmap: usize) -> Vec<(u32, u32, usize, u32)> {
    let count = u16_at(b, cmap + 2).unwrap_or(0) as usize;
    (0..count)
        .filter_map(|i| {
            let record = cmap + 4 + i * 8;
            let platform = u16_at(b, record)?;
            let encoding = u16_at(b, record + 2)?;
            let offset = cmap + u32_at(b, record + 4)? as usize;
            Some((platform, encoding, offset, u16_at(b, offset)?))
        })
        .collect()
}

pub(crate) fn parse(data: Vec<u8>) -> Result<Cmap, String> {
    let cmap = cmap_offset(&data).ok_or("error[A09101]: フォントに cmap がありません")?;
    let tables = subtables(&data, cmap);
    let unicode = |platform: u32, encoding: u32| {
        platform == 0 || (platform == 3 && (encoding == 1 || encoding == 10))
    };
    let chars = [12, 4].iter().find_map(|&format| {
        tables
            .iter()
            .find(|&&(p, e, _, f)| f == format && unicode(p, e))
            .map(|&(_, _, offset, f)| (offset, f as u16))
    });
    let sequences = tables
        .iter()
        .find(|&&(p, e, _, f)| p == 0 && e == 5 && f == 14)
        .map(|&(_, _, offset, _)| offset);
    if chars.is_none() {
        return Err("error[A09102]: フォントの cmap に Unicode の表がありません".to_owned());
    }
    Ok(Cmap {
        data,
        chars,
        sequences,
    })
}

impl Cmap {
    /// The glyph of a character, 0 when the font does not have it.
    fn glyph(&self, c: u32) -> u32 {
        let b = &self.data;
        match self.chars {
            Some((t, 12)) => format12(b, t, c),
            Some((t, 4)) => format4(b, t, c),
            _ => None,
        }
        .unwrap_or(0)
    }

    pub(crate) fn has_char(&self, c: u32) -> bool {
        self.glyph(c) != 0
    }

    /// Whether the subtable of format 14 has the sequence of `base` and `selector`.
    pub(crate) fn has_pair(&self, base: u32, selector: u32) -> bool {
        let Some(t) = self.sequences else {
            return false;
        };
        let b = &self.data;
        let count = u32_at(b, t + 6).unwrap_or(0) as usize;
        (0..count)
            .map(|i| t + 10 + i * 11)
            .find(|&record| u24_at(b, record) == Some(selector))
            .is_some_and(|record| {
                let default = u32_at(b, record + 3).unwrap_or(0) as usize;
                let special = u32_at(b, record + 7).unwrap_or(0) as usize;
                (default != 0 && in_default(b, t + default, base) && self.has_char(base))
                    || (special != 0 && in_special(b, t + special, base))
            })
    }
}

fn format4(b: &[u8], t: usize, c: u32) -> Option<u32> {
    if c > 0xFFFF {
        return None;
    }
    let segments = u16_at(b, t + 6)? as usize / 2;
    let ends = t + 14;
    let starts = ends + segments * 2 + 2;
    let deltas = starts + segments * 2;
    let ranges = deltas + segments * 2;
    let i = (0..segments).find(|&i| u16_at(b, ends + i * 2).is_some_and(|end| c <= end))?;
    let start = u16_at(b, starts + i * 2)?;
    if c < start {
        return None;
    }
    let delta = u16_at(b, deltas + i * 2)?;
    let range = u16_at(b, ranges + i * 2)? as usize;
    if range == 0 {
        return Some((c + delta) & 0xFFFF);
    }
    let glyph = u16_at(b, ranges + i * 2 + range + (c - start) as usize * 2)?;
    Some(if glyph == 0 {
        0
    } else {
        (glyph + delta) & 0xFFFF
    })
}

fn format12(b: &[u8], t: usize, c: u32) -> Option<u32> {
    let count = u32_at(b, t + 12)? as usize;
    (0..count).map(|i| t + 16 + i * 12).find_map(|group| {
        let (start, end) = (u32_at(b, group)?, u32_at(b, group + 4)?);
        (start <= c && c <= end).then(|| Some(u32_at(b, group + 8)? + (c - start)))?
    })
}

fn in_default(b: &[u8], table: usize, c: u32) -> bool {
    let count = u32_at(b, table).unwrap_or(0) as usize;
    (0..count).map(|i| table + 4 + i * 4).any(|range| {
        match (u24_at(b, range), u8_at(b, range + 3)) {
            (Some(start), Some(more)) => start <= c && c <= start + more,
            _ => false,
        }
    })
}

fn in_special(b: &[u8], table: usize, c: u32) -> bool {
    let count = u32_at(b, table).unwrap_or(0) as usize;
    (0..count).map(|i| table + 4 + i * 5).any(|mapping| {
        u24_at(b, mapping) == Some(c) && u16_at(b, mapping + 3).is_some_and(|g| g != 0)
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn be16(v: u32) -> Vec<u8> {
        (v as u16).to_be_bytes().to_vec()
    }
    fn be24(v: u32) -> Vec<u8> {
        v.to_be_bytes()[1..].to_vec()
    }
    fn be32(v: u32) -> Vec<u8> {
        v.to_be_bytes().to_vec()
    }

    /// A subtable of format 4 mapping each of `chars` (BMP) to glyphs 1, 2, ...
    fn format4_table(chars: &[u32]) -> Vec<u8> {
        // one segment per character by idDelta, then the final 0xFFFF segment
        let mut ends = Vec::new();
        let mut starts = Vec::new();
        let mut deltas = Vec::new();
        for (i, &c) in chars.iter().enumerate() {
            ends.extend(be16(c));
            starts.extend(be16(c));
            deltas.extend(be16((i as u32 + 1).wrapping_sub(c) & 0xFFFF));
        }
        ends.extend(be16(0xFFFF));
        starts.extend(be16(0xFFFF));
        deltas.extend(be16(1));
        let segments = chars.len() as u32 + 1;
        let body = [
            ends,
            be16(0),
            starts,
            deltas,
            vec![0; segments as usize * 2],
        ]
        .concat();
        [
            be16(4),
            be16(14 + body.len() as u32),
            be16(0),
            be16(segments * 2),
            be16(0),
            be16(0),
            be16(0),
            body,
        ]
        .concat()
    }

    /// A subtable of format 12 mapping each of `chars` to glyphs 100, 101, ...
    fn format12_table(chars: &[u32]) -> Vec<u8> {
        let groups: Vec<u8> = chars
            .iter()
            .enumerate()
            .flat_map(|(i, &c)| [be32(c), be32(c), be32(100 + i as u32)].concat())
            .collect();
        [
            be16(12),
            be16(0),
            be32(16 + groups.len() as u32),
            be32(0),
            be32(chars.len() as u32),
            groups,
        ]
        .concat()
    }

    /// A subtable of format 14: for each selector, the default bases and the non-default bases.
    fn format14_table(records: &[(u32, &[u32], &[u32])]) -> Vec<u8> {
        let head = 10 + records.len() * 11;
        let mut tables = Vec::new();
        let mut list = Vec::new();
        for &(selector, defaults, specials) in records {
            let default = if defaults.is_empty() {
                0
            } else {
                let at = head + tables.len();
                tables.extend(be32(defaults.len() as u32));
                defaults.iter().for_each(|&c| {
                    tables.extend(be24(c));
                    tables.push(0);
                });
                at
            };
            let special = if specials.is_empty() {
                0
            } else {
                let at = head + tables.len();
                tables.extend(be32(specials.len() as u32));
                specials.iter().for_each(|&c| {
                    tables.extend(be24(c));
                    tables.extend(be16(500));
                });
                at
            };
            list.extend([be24(selector), be32(default as u32), be32(special as u32)].concat());
        }
        [
            be16(14),
            be32((head + tables.len()) as u32),
            be32(records.len() as u32),
            list,
            tables,
        ]
        .concat()
    }

    /// A font (only a table directory and `cmap`) with the subtables, each with its (platform, encoding).
    pub(crate) fn font(subtables: &[((u32, u32), Vec<u8>)]) -> Vec<u8> {
        let mut cmap = [be16(0), be16(subtables.len() as u32)].concat();
        let mut offset = 4 + subtables.len() * 8;
        let mut bodies: Vec<u8> = Vec::new();
        for ((platform, encoding), table) in subtables {
            cmap.extend([be16(*platform), be16(*encoding), be32(offset as u32)].concat());
            offset += table.len();
            bodies.extend(table);
        }
        cmap.extend(bodies);
        [
            b"OTTO".to_vec(),
            be16(1),
            be16(16),
            be16(0),
            be16(0),
            b"cmap".to_vec(),
            be32(0),
            be32(28),
            be32(cmap.len() as u32),
            cmap,
        ]
        .concat()
    }

    /// The font of the tests: 葛 and 漢 by format 4, 𠀋 by format 12, and the sequences
    /// 葛+E0100 (default), 葛+E0101 (non-default), 𠀋+E0100 (non-default).
    pub(crate) fn sample() -> Vec<u8> {
        font(&[
            ((3, 1), format4_table(&[0x845B, 0x6F22])),
            ((3, 10), format12_table(&[0x845B, 0x6F22, 0x2000B])),
            (
                (0, 5),
                format14_table(&[(0xE0100, &[0x845B], &[0x2000B]), (0xE0101, &[], &[0x845B])]),
            ),
        ])
    }

    #[test]
    fn adr0192_i3_reads_characters_by_format_12_and_4() {
        let map = parse(sample()).unwrap();
        assert!(map.has_char(0x845B));
        assert!(map.has_char(0x2000B));
        assert!(!map.has_char(0x3042));
        let bmp = parse(font(&[((3, 1), format4_table(&[0x845B]))])).unwrap();
        assert!(bmp.has_char(0x845B));
        assert!(!bmp.has_char(0x6F22));
        assert!(!bmp.has_char(0x2000B));
    }

    #[test]
    fn adr0192_i3_reads_sequences_by_format_14() {
        let map = parse(sample()).unwrap();
        assert!(map.has_pair(0x845B, 0xE0100), "default sequence");
        assert!(map.has_pair(0x845B, 0xE0101), "non-default sequence");
        assert!(map.has_pair(0x2000B, 0xE0100));
        assert!(!map.has_pair(0x845B, 0xE0102), "a selector the font lacks");
        assert!(!map.has_pair(0x6F22, 0xE0100), "a base the selector lacks");
        let plain = parse(font(&[((3, 1), format4_table(&[0x845B]))])).unwrap();
        assert!(!plain.has_pair(0x845B, 0xE0100), "no format 14");
    }

    #[test]
    fn adr0192_i3_reads_the_first_font_of_a_collection() {
        let single = sample();
        let shift = 16;
        // the collection header (16 bytes), then the font with its offsets moved
        let mut moved = single.clone();
        let cmap_offset = u32_at(&single, 12 + 8).unwrap() + shift;
        moved[20..24].copy_from_slice(&cmap_offset.to_be_bytes());
        let collection = [
            b"ttcf".to_vec(),
            be32(0x0001_0000),
            be32(1),
            be32(shift),
            moved,
        ]
        .concat();
        let map = parse(collection).unwrap();
        assert!(map.has_char(0x845B));
        assert!(map.has_pair(0x845B, 0xE0101));
    }

    #[test]
    fn adr0192_i3_rejects_data_without_a_unicode_map() {
        assert!(parse(b"not a font".to_vec()).is_err());
        assert!(parse(font(&[((1, 0), format4_table(&[0x41]))])).is_err());
    }
}
