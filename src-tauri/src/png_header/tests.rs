use super::*;
use crate::fsops::testdir;
use std::fs;

fn png(width: u32, height: u32) -> Vec<u8> {
    [
        &b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"[..],
        &width.to_be_bytes(),
        &height.to_be_bytes(),
    ]
    .concat()
}

fn reach_of(root: &Path) -> Reach {
    Reach {
        roots: vec![root.canonicalize().unwrap()],
        config: Default::default(),
        trash: Default::default(),
        dropped: vec![],
        template_workspace: None,
    }
}

// docs/adr/0349: the sizes are read before any image is
#[test]
fn the_size_is_read_from_the_first_24_bytes_only() {
    let whole = [png(921, 1307), b"pixels".to_vec()].concat();
    let mut source = &whole[..];
    assert_eq!(size(&mut source), Some((921, 1307)));
    assert_eq!(source, b"pixels");
}

#[test]
fn a_file_that_is_short_or_not_a_png_or_empty_has_no_size() {
    let whole = png(3, 4);
    assert_eq!(size(&mut &whole[..23]), None);
    assert_eq!(size(&mut &b""[..]), None);
    assert_eq!(
        size(&mut &b"GIF89a, and enough bytes for a header"[..]),
        None
    );
    assert_eq!(size(&mut &png(0, 4)[..]), None);
    assert_eq!(size(&mut &png(3, 0)[..]), None);
}

#[test]
fn the_sizes_keep_the_order_and_tell_which_file_has_none() {
    let dir = testdir::fresh("png-sizes");
    let put = |name: &str, bytes: &[u8]| {
        let path = dir.join(name);
        fs::write(&path, bytes).unwrap();
        path.to_string_lossy().into_owned()
    };
    let paths = [
        put("1.png", &png(921, 1307)),
        put("2.png", b"\x89PNG"),
        put("3.png", &png(1307, 921)),
        dir.join("absent.png").to_string_lossy().into_owned(),
    ];
    let reach = reach_of(&dir);
    assert_eq!(
        sizes(&reach, &paths),
        Ok(vec![Some((921, 1307)), None, Some((1307, 921)), None])
    );
    assert_eq!(sizes(&reach, &[]), Ok(vec![]));
}

#[test]
fn a_path_out_of_reach_is_refused() {
    let inside = testdir::fresh("png-sizes-in");
    let outside = testdir::fresh("png-sizes-out");
    let path = outside.join("1.png");
    fs::write(&path, png(3, 4)).unwrap();
    assert!(sizes(&reach_of(&inside), &[path.to_string_lossy().into_owned()]).is_err());
}
