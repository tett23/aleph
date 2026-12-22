use super::*;
use crate::fsops::testdir;

const DIGEST_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const DIGEST_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn put(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

struct Fixture {
    temp: PathBuf,
    library: PathBuf,
    bin: PathBuf,
    roots: Roots,
}

fn fixture(tag: &str) -> Fixture {
    let temp = testdir::fresh(tag);
    let library = temp.join("shared");
    put(&library, "functions/ruby.emet", "emet");
    put(&library, "images/logo.png", "png");
    put(&library, "plugins/tool.wasm", "wasm");
    put(&library, "fonts/Loose.otf", "loose");
    put(&library, &format!("fonts/ktav-{DIGEST_A}/A.otf"), "font a");
    put(
        &library,
        &format!("fonts/ktav-{DIGEST_A}/OFL.txt"),
        "license a",
    );
    put(&library, &format!("fonts/ktav-{DIGEST_B}/B.otf"), "font b");
    put(
        &library,
        &format!("fonts/ktav-{DIGEST_B}/OFL.txt"),
        "license b",
    );
    put(&library, "fonts/composites/Mix/font.otf", "mix");
    put(&library, "fonts/composites/Mix/recipe.toml", "recipe");
    put(&library, "templates/Novel/manifest.toml", "[metadata]\n");
    put(&library, "templates/Novel/chapters/one.gm", "one");
    let roots = Roots {
        workspaces: vec![],
        shared: Some(library.clone()),
        plugins: temp.join("app-plugins"),
        disabled: vec![],
    };
    Fixture {
        bin: temp.join("config/trash"),
        temp,
        library,
        roots,
    }
}

fn move_one(f: &Fixture, asset: &Path, io: &Io) -> Result<Entry> {
    let pending = plan(&f.roots, &f.library, asset, &[])?;
    trash_with(
        &f.roots,
        &f.library,
        asset,
        &pending.revision,
        &[],
        &f.bin,
        1,
        io,
    )
}

fn bin_items(f: &Fixture) -> usize {
    fs::read_dir(&f.bin).map(|d| d.count()).unwrap_or(0)
}

#[test]
fn adr0173_i1_only_the_named_shared_asset_moves() {
    let f = fixture("adr0173-i1");
    let entry = move_one(&f, &f.library.join("images/logo.png"), &REAL).unwrap();
    assert_eq!(entry.asset.relative, Path::new("images/logo.png"));
    assert!(!f.library.join("images/logo.png").exists());
    assert!(f.library.join("functions/ruby.emet").exists());
    assert!(f.library.join("plugins/tool.wasm").exists());
    assert_eq!(bin_items(&f), 1);
    // an app plugin, or a file in no shared asset folder, is not a target
    put(&f.library, "notes/readme.png", "stray");
    assert!(plan(
        &f.roots,
        &f.library,
        &f.library.join("notes/readme.png"),
        &[]
    )
    .is_err());
    put(&f.temp, "app-plugins/a.js", "plugin");
    assert!(plan(&f.roots, &f.library, &f.temp.join("app-plugins/a.js"), &[]).is_err());
    assert_eq!(bin_items(&f), 1);
}

#[test]
fn adr0173_i2_a_changed_library_refuses_the_move() {
    let f = fixture("adr0173-i2-library");
    let asset = f.library.join("functions/ruby.emet");
    let pending = plan(&f.roots, &f.library, &asset, &[]).unwrap();
    let other = Roots {
        shared: Some(f.temp.join("other")),
        workspaces: vec![],
        plugins: f.temp.join("app-plugins"),
        disabled: vec![],
    };
    assert!(trash(
        &other,
        &f.library,
        &asset,
        &pending.revision,
        &[],
        &f.bin,
        1
    )
    .is_err());
    assert!(asset.exists());
    assert_eq!(bin_items(&f), 0);
}

#[test]
fn adr0173_i2_a_missing_or_replaced_asset_refuses_the_move() {
    let f = fixture("adr0173-i2-replaced");
    let asset = f.library.join("functions/ruby.emet");
    let pending = plan(&f.roots, &f.library, &asset, &[]).unwrap();
    fs::write(&asset, "another emet with the same name").unwrap();
    let error = trash(
        &f.roots,
        &f.library,
        &asset,
        &pending.revision,
        &[],
        &f.bin,
        1,
    )
    .unwrap_err();
    assert!(error.contains("確認の後に変わりました"), "{error}");
    assert!(asset.exists());
    fs::remove_file(&asset).unwrap();
    assert!(trash(
        &f.roots,
        &f.library,
        &asset,
        &pending.revision,
        &[],
        &f.bin,
        1
    )
    .is_err());
    assert_eq!(bin_items(&f), 0);
}

// windows-pending: ADR 0336 symbolic links in tests wait for the second stage
#[cfg(unix)]
#[test]
fn adr0173_i2_symbolic_links_in_the_path_or_folder_refuse_the_move() {
    let f = fixture("adr0173-i2-links");
    let template = f.library.join("templates/Novel");
    crate::platform::testkit::symlink(f.temp.join("elsewhere"), template.join("link"));
    let error = plan(&f.roots, &f.library, &template, &[]).unwrap_err();
    assert!(error.contains("シンボリックリンク"), "{error}");
    // a linked folder on the way: the asset is not listed through it
    let real = f.temp.join("real-images");
    put(&real, "pic.png", "png");
    fs::remove_dir_all(f.library.join("images")).unwrap();
    crate::platform::testkit::symlink(&real, f.library.join("images"));
    assert!(plan(&f.roots, &f.library, &f.library.join("images/pic.png"), &[]).is_err());
    assert!(real.join("pic.png").exists());
    assert!(template.join("manifest.toml").exists());
    assert_eq!(bin_items(&f), 0);
}

#[test]
fn adr0173_i3_a_folder_font_moves_and_returns_with_its_documents_only() {
    let f = fixture("adr0173-i3");
    let a = f.library.join(format!("fonts/ktav-{DIGEST_A}"));
    let b = f.library.join(format!("fonts/ktav-{DIGEST_B}"));
    let entry = move_one(&f, &a.join("A.otf"), &REAL).unwrap();
    assert_eq!(
        entry.asset.relative,
        Path::new("fonts").join(format!("ktav-{DIGEST_A}"))
    );
    assert!(!a.exists());
    let kept = f.bin.join(&entry.id).join(format!("ktav-{DIGEST_A}"));
    assert_eq!(
        fs::read_to_string(kept.join("OFL.txt")).unwrap(),
        "license a"
    );
    assert_eq!(fs::read_to_string(b.join("B.otf")).unwrap(), "font b");
    assert_eq!(fs::read_to_string(b.join("OFL.txt")).unwrap(), "license b");
    assert!(f.library.join("fonts/Loose.otf").exists());
    restore(&f.roots, &f.bin, &entry.id).unwrap();
    assert_eq!(fs::read_to_string(a.join("A.otf")).unwrap(), "font a");
    assert_eq!(fs::read_to_string(a.join("OFL.txt")).unwrap(), "license a");
    assert_eq!(bin_items(&f), 0);
    // a composite font goes with its recipe
    let mix = f.library.join("fonts/composites/Mix");
    let entry = move_one(&f, &mix.join("font.otf"), &REAL).unwrap();
    assert!(!mix.exists());
    restore(&f.roots, &f.bin, &entry.id).unwrap();
    assert_eq!(
        fs::read_to_string(mix.join("recipe.toml")).unwrap(),
        "recipe"
    );
    // a loose font is a single file
    let entry = move_one(&f, &f.library.join("fonts/Loose.otf"), &REAL).unwrap();
    assert_eq!(entry.asset.relative, Path::new("fonts/Loose.otf"));
    assert!(f.library.join("fonts").is_dir());
}

#[test]
fn adr0173_i4_a_template_with_an_open_sheet_stays() {
    let f = fixture("adr0173-i4");
    let template = f.library.join("templates/Novel");
    let open = vec![template.join("chapters/one.gm")];
    let error = plan(&f.roots, &f.library, &template, &open).unwrap_err();
    assert!(error.contains("タブを閉じて"), "{error}");
    let pending = plan(&f.roots, &f.library, &template, &[]).unwrap();
    assert!(trash(
        &f.roots,
        &f.library,
        &template,
        &pending.revision,
        &open,
        &f.bin,
        1
    )
    .is_err());
    assert!(template.join("chapters/one.gm").exists());
    assert_eq!(bin_items(&f), 0);
    let entry = trash(
        &f.roots,
        &f.library,
        &template,
        &pending.revision,
        &[],
        &f.bin,
        1,
    )
    .unwrap();
    assert!(!template.exists());
    restore(&f.roots, &f.bin, &entry.id).unwrap();
    assert!(template.join("chapters/one.gm").exists());
}

#[test]
fn adr0173_i5_an_occupied_place_or_changed_library_keeps_the_entry() {
    let f = fixture("adr0173-i5");
    let asset = f.library.join("images/logo.png");
    let entry = move_one(&f, &asset, &REAL).unwrap();
    put(&f.library, "images/logo.png", "newer logo");
    let error = restore(&f.roots, &f.bin, &entry.id).unwrap_err();
    assert!(error.contains("同じ名前"), "{error}");
    assert_eq!(fs::read_to_string(&asset).unwrap(), "newer logo");
    assert!(f.bin.join(&entry.id).join("logo.png").exists());
    fs::remove_file(&asset).unwrap();
    let other = Roots {
        shared: Some(f.temp.join("other")),
        workspaces: vec![],
        plugins: f.temp.join("app-plugins"),
        disabled: vec![],
    };
    let error = restore(&other, &f.bin, &entry.id).unwrap_err();
    assert!(error.contains("切り替わって"), "{error}");
    assert!(!asset.exists());
    assert!(f.bin.join(&entry.id).join(RECORD).exists());
    restore(&f.roots, &f.bin, &entry.id).unwrap();
    assert_eq!(fs::read_to_string(&asset).unwrap(), "png");
    assert!(restore(&f.roots, &f.bin, "../escape").is_err());
}

fn failing_write(_: &Path, _: &[u8]) -> io::Result<()> {
    Err(io::Error::other("disk full"))
}

fn cross_volume(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::CrossesDevices.into())
}

fn failing_copy(from: &Path, to: &Path) -> io::Result<()> {
    copy_tree(from, to)?;
    Err(io::Error::other("copy interrupted"))
}

#[test]
fn adr0173_i6_a_failed_record_leaves_the_asset_in_place() {
    let f = fixture("adr0173-i6-record");
    let font = f.library.join(format!("fonts/ktav-{DIGEST_A}"));
    let io = Io {
        write: failing_write,
        ..REAL
    };
    let error = move_one(&f, &font.join("A.otf"), &io).unwrap_err();
    assert!(error.contains("元の場所にあります"), "{error}");
    assert_eq!(fs::read_to_string(font.join("A.otf")).unwrap(), "font a");
    assert_eq!(bin_items(&f), 0);
}

#[test]
fn adr0173_i6_across_volumes_the_copy_is_whole_before_the_source_goes() {
    let f = fixture("adr0173-i6-exdev");
    let font = f.library.join(format!("fonts/ktav-{DIGEST_A}"));
    let broken = Io {
        rename: cross_volume,
        copy: failing_copy,
        ..REAL
    };
    assert!(move_one(&f, &font.join("A.otf"), &broken).is_err());
    assert!(font.join("OFL.txt").exists());
    assert_eq!(bin_items(&f), 0);
    let across = Io {
        rename: cross_volume,
        ..REAL
    };
    let entry = move_one(&f, &font.join("A.otf"), &across).unwrap();
    assert!(!font.exists());
    let kept = f.bin.join(&entry.id);
    assert!(kept.join(RECORD).exists());
    assert!(kept.join(format!("ktav-{DIGEST_A}/OFL.txt")).exists());
    // a failed restore keeps the entry, and nothing half-written stays in the library
    let error = restore_with(&f.roots, &f.bin, &entry.id, &broken).unwrap_err();
    assert!(error.contains("ゴミ箱に残っています"), "{error}");
    assert!(!font.exists());
    assert!(kept.join(format!("ktav-{DIGEST_A}/A.otf")).exists());
    restore_with(&f.roots, &f.bin, &entry.id, &across).unwrap();
    assert_eq!(fs::read_to_string(font.join("A.otf")).unwrap(), "font a");
    assert_eq!(bin_items(&f), 0);
}

#[test]
fn adr0189_i2_a_failed_move_to_the_trash_puts_the_os_text_after_alephs() {
    let f = fixture("adr0189-trash-record");
    let font = f.library.join(format!("fonts/ktav-{DIGEST_A}"));
    let io = Io {
        write: failing_write,
        ..REAL
    };
    let error = move_one(&f, &font.join("A.otf"), &io).unwrap_err();
    assert!(error.contains("元の場所にあります。"), "{error}");
    assert!(
        error.ends_with("ゴミ箱に移してください（disk full）"),
        "{error}"
    );
}
