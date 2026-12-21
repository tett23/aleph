import { test } from "node:test";
import assert from "node:assert/strict";
import { adopt, autoCommitChoice, autoCommits, defaults, flatProjectsOf, isDark, isFlatProjects, normalize, setFlatProjects, setWorkspaceAutoCommit } from "./config.ts";

test("an empty or broken config gives the defaults", () => {
  assert.deepEqual(normalize({}), defaults());
  assert.deepEqual(normalize(null), defaults());
  assert.deepEqual(normalize("x"), defaults());
});

test("numbers out of range are clamped to the bounds", () => {
  const c = normalize({ fontSize: 1620, codeFontSize: 1, lineHeight: 9, autosaveSeconds: 0, dpi: 5000 });
  assert.equal(c.fontSize, 32);
  assert.equal(c.codeFontSize, 9);
  assert.equal(c.lineHeight, 3);
  assert.equal(c.autosaveSeconds, 2);
  assert.equal(c.dpi, 1200);
});

test("wrong types fall back to the defaults", () => {
  const c = normalize({ fontSize: "20", theme: "blue", showInvisibles: "yes", workspaces: "x" });
  assert.equal(c.fontSize, 16);
  assert.equal(c.theme, "auto");
  assert.equal(c.showInvisibles, false);
  assert.deepEqual(c.workspaces, []);
});

// ADR 0197
test("the screen reader setting is off unless turned on", () => {
  assert.equal(defaults().screenReader, false);
  assert.equal(normalize({ screenReader: true }).screenReader, true);
  assert.equal(normalize({ screenReader: "yes" }).screenReader, false);
});

test("dpi 0 means automatic and is kept", () => {
  assert.equal(normalize({ dpi: 0 }).dpi, 0);
  assert.equal(normalize({ dpi: 150 }).dpi, 150);
});

test("characters per line: null keeps style.toml's value", () => {
  assert.equal(normalize({ charsOverride: null }).charsOverride, null);
  assert.equal(normalize({ charsOverride: 1000 }).charsOverride, 200);
});

test("workspaces drop duplicates and empty strings", () => {
  assert.deepEqual(normalize({ workspaces: ["/a", "", "/a", 3, "/b"] }).workspaces, ["/a", "/b"]);
});

test("the last auto commit keeps only string dates", () => {
  assert.deepEqual(normalize({ lastAutoCommit: { "/a": "2026-11-07", "/b": 3 } }).lastAutoCommit, { "/a": "2026-11-07" });
});

test("dark applies by the theme, or by the system in auto", () => {
  assert.equal(isDark("dark", false), true);
  assert.equal(isDark("light", true), false);
  assert.equal(isDark("auto", true), true);
  assert.equal(isDark("auto", false), false);
});

test("the kept screen state: an object is kept as it is, anything else is empty", () => {
  const ui = { sidebarPanel: "git", vertical: true, expanded: ["/w/a"], pageZoom: 1.5 };
  assert.deepEqual(normalize({ ui }).ui, ui);
  assert.deepEqual(normalize({ ui: "x" }).ui, {});
  assert.deepEqual(normalize({ ui: [1] }).ui, {});
  assert.deepEqual(normalize({}).ui, {});
});

// ADR 0034
test("the key settings: bindings kept as string lists, the leader key checked, the wait clamped", () => {
  const c = normalize({ keyBindings: { "git.commit": ["Leader g c", 3], bad: "Mod-s" }, leaderKey: "j", keySequenceTimeout: 50 });
  assert.deepEqual(c.keyBindings, { "git.commit": ["Leader g c"] });
  assert.equal(c.leaderKey, "Mod-;");
  assert.equal(c.keySequenceTimeout, 200);
  assert.equal(normalize({ keySequenceTimeout: 99999 }).keySequenceTimeout, 5000);
  assert.equal(normalize({ leaderKey: "Ctrl-j" }).leaderKey, "Ctrl-j");
  assert.deepEqual([defaults().keyBindings, defaults().leaderKey, defaults().keySequenceTimeout], [{}, "Mod-;", 1000]);
});

// ADR 0030
test("the writing checks: an old config without them gets the defaults; values are read rule by rule", () => {
  const d = normalize({});
  assert.equal(d.proofread.enabled, true);
  assert.equal(Object.values(d.proofread.rules).every(Boolean), true);
  const c = normalize({ proofread: { enabled: false, rules: { raNuki: false, bogus: true, spelling: "x" }, ignoreWords: ["Aleph", 3, " "] } });
  assert.equal(c.proofread.enabled, false);
  assert.equal(c.proofread.rules.raNuki, false);
  assert.equal(c.proofread.rules.spelling, true);
  assert.deepEqual(c.proofread.ignoreWords, ["Aleph"]);
});

// ADR 0035
test("Markdown line breaks: newline by default and for unknown values", () => {
  assert.equal(normalize({}).markdownBreaks, "newline");
  assert.equal(normalize({ markdownBreaks: "blank-line" }).markdownBreaks, "blank-line");
  assert.equal(normalize({ markdownBreaks: "x" }).markdownBreaks, "newline");
});

// ADR 0050
test("the settings Rust wrote replace only the paths it keeps", () => {
  const c = defaults();
  c.theme = "dark";
  c.workspaces = ["/w/a"];
  const written = JSON.stringify({ workspaces: ["/w/a", "/w/b"], libraryDir: "/lib", gitPath: "/g", golemPath: "/go", shemPath: "/s", ktavPath: "/kt", sofelPath: "/sf", theme: "light" });
  adopt(c, written);
  assert.deepEqual(c.workspaces, ["/w/a", "/w/b"]);
  assert.equal(c.libraryDir, "/lib");
  assert.equal("gitPath" in c, false);
  assert.equal(c.golemPath, "/go");
  assert.equal(c.shemPath, "/s");
  assert.equal(c.ktavPath, "/kt");
  assert.equal(c.sofelPath, "/sf");
  assert.equal(c.theme, "dark", "the rest is the webview's");
});

test("ADR 0067 I2: visibility defaults and invalid types", () => {
  assert.deepEqual([normalize({}).showHiddenFiles, normalize({}).showGitignoredFiles], [false, true]);
  assert.deepEqual([normalize({ showHiddenFiles: "yes", showGitignoredFiles: 0 }).showHiddenFiles, normalize({ showHiddenFiles: "yes", showGitignoredFiles: 0 }).showGitignoredFiles], [false, true]);
  assert.deepEqual([normalize({ showHiddenFiles: true, showGitignoredFiles: false }).showHiddenFiles, normalize({ showHiddenFiles: true, showGitignoredFiles: false }).showGitignoredFiles], [true, false]);
});

test("ADR 0073 I2: configuration keeps contextual entries and discards malformed entries", () => {
  const settings = normalize({ keyBindings: {
    "editor.moveToLineEnd": [
      { key: "Ctrl-e", context: "completionHidden" },
      { key: 5, context: "editor" },
    ],
  } });
  assert.deepEqual(settings.keyBindings["editor.moveToLineEnd"], [{ key: "Ctrl-e", context: "completionHidden" }]);
});

test("ADR 0073 I2: normalization discards unsupported binding contexts before commands register", () => {
  const settings = normalize({ keyBindings: {
    "editor.moveToLineEnd": [
      { key: "Ctrl-e", context: "completionHidden" },
      { key: "F8", context: "unknown" },
      { key: "F9", context: 3 },
      { key: "F10", context: "all" },
    ],
  } });
  assert.deepEqual(settings.keyBindings["editor.moveToLineEnd"], [{ key: "Ctrl-e", context: "completionHidden" }]);
});

// ADR 0191
test("the formatting toolbar is shown by default and can be turned off", () => {
  assert.equal(normalize({}).formatToolbar, true);
  assert.equal(normalize({ formatToolbar: false }).formatToolbar, false);
  assert.equal(normalize({ formatToolbar: "no" }).formatToolbar, true);
});

test("ADR 0236 I11: a config with editorRenderer of any value reads, and the saved config has no editorRenderer", () => {
  for (const value of ["legacy", "canvas", 3, null, { a: 1 }]) {
    const read = normalize({ editorRenderer: value, fontSize: 18 });
    assert.equal(read.fontSize, 18);
    assert.equal("editorRenderer" in JSON.parse(JSON.stringify(read)), false, String(value));
  }
});

test("ADR 0298 I2: assistantEnabled is false by default and normalized to false for non-booleans", () => {
  assert.equal(defaults().assistantEnabled, false);
  assert.equal(normalize({}).assistantEnabled, false);
  assert.equal(normalize({ assistantEnabled: "yes" }).assistantEnabled, false);
  assert.equal(normalize({ assistantEnabled: 1 }).assistantEnabled, false);
  assert.equal(normalize({ assistantEnabled: true }).assistantEnabled, true);
});

test("ADR 0309 I6: normalize validates flatProjects and setFlatProjects drops false keys", () => {
  assert.deepEqual(defaults().flatProjects, {});
  for (const raw of [null, [], {}, { "/w": "yes", "/x": false }, { "/w": 1, "/x": null }]) {
    assert.deepEqual(flatProjectsOf(raw), {});
    const cfg = normalize({ flatProjects: raw });
    assert.deepEqual(cfg.flatProjects, {});
    assert.equal(isFlatProjects(cfg, "/w"), false);
    assert.equal(isFlatProjects(cfg, "/x"), false);
    assert.equal(isFlatProjects(cfg, "/missing"), false);
    assert.equal(isFlatProjects(cfg, null), false);
  }
  const mixed = normalize({ flatProjects: { "/w": "yes", "/x": false, "/y": true } });
  assert.deepEqual(mixed.flatProjects, { "/y": true });
  assert.equal(isFlatProjects(mixed, "/y"), true);
  assert.equal(isFlatProjects(mixed, "/w"), false);
  assert.equal(isFlatProjects(mixed, "/x"), false);

  const onA = setFlatProjects({}, "/a", true);
  assert.deepEqual(onA, { "/a": true });
  assert.equal(isFlatProjects({ flatProjects: onA }, "/a"), true);
  assert.equal(isFlatProjects({ flatProjects: onA }, "/b"), false);

  const offB = setFlatProjects(onA, "/b", false);
  assert.equal(offB, onA);
  const offA = setFlatProjects(onA, "/a", false);
  assert.deepEqual(offA, {});
  assert.equal(Object.hasOwn(offA, "/a"), false);
  assert.equal(Object.hasOwn(onA, "/a"), true);
  // Prototype key guard
  assert.equal(isFlatProjects({ flatProjects: {} }, "toString"), false);
  assert.equal(isFlatProjects({ flatProjects: {} }, "constructor"), false);
});

test("ADR 0317 I5: ktavCatalogDir defaults to empty string, normalizes strings, and is owned by Rust", () => {
  assert.equal(defaults().ktavCatalogDir, "");
  assert.equal(normalize({}).ktavCatalogDir, "");
  assert.equal(normalize({ ktavCatalogDir: 123 }).ktavCatalogDir, "");
  assert.equal(normalize({ ktavCatalogDir: "/Volumes/Fonts/ktav-catalog" }).ktavCatalogDir, "/Volumes/Fonts/ktav-catalog");

  const config = defaults();
  config.theme = "dark";
  adopt(config, JSON.stringify({ ktavCatalogDir: "/custom/catalog", theme: "light" }));
  assert.equal(config.ktavCatalogDir, "/custom/catalog");
  assert.equal(config.theme, "dark");
});

test("ADR 0328 I1, I4: a workspace without a choice is on, and a choice is read as it is", () => {
  const config = normalize({ workspaces: ["/r", "/r/book"], workspaceAutoCommit: { "/r/book": false } });
  assert.equal(autoCommitChoice(config, "/r"), true);
  assert.equal(autoCommitChoice(config, "/r/book"), false);
  assert.equal(autoCommitChoice(config, "constructor"), true);
  assert.equal(autoCommits(config, "/r"), true);
  assert.equal(autoCommits(config, "/r/book"), false);
  assert.equal(autoCommits(config, "/removed"), false);
  assert.equal(autoCommits({ ...config, autoCommit: false }, "/r"), false);
});

test("ADR 0328 I4: settings without choices have none, and values that are not booleans are dropped", () => {
  assert.deepEqual(normalize({}).workspaceAutoCommit, {});
  for (const raw of [null, [true], "on", 1]) assert.deepEqual(normalize({ workspaceAutoCommit: raw }).workspaceAutoCommit, {});
  assert.deepEqual(
    normalize({ workspaceAutoCommit: { "/a": true, "/b": false, "/c": "false", "/d": 0, "/e": null } }).workspaceAutoCommit,
    { "/a": true, "/b": false },
  );
});

test("ADR 0328 I2: the choice outlives the whole switch and the removal of its workspace", () => {
  const config = normalize({ workspaces: ["/a"], workspaceAutoCommit: { "/a": false } });
  const removed = normalize({ ...config, autoCommit: false, workspaces: [] });
  assert.deepEqual(removed.workspaceAutoCommit, { "/a": false });
  assert.equal(autoCommitChoice(normalize({ ...removed, workspaces: ["/a"] }), "/a"), false);
});

test("ADR 0328 I3: turning one workspace leaves the others' values", () => {
  const before = { "/a": true, "/b": false };
  assert.deepEqual(setWorkspaceAutoCommit(before, "/a", false), { "/a": false, "/b": false });
  assert.deepEqual(setWorkspaceAutoCommit(before, "/c", true), { "/a": true, "/b": false, "/c": true });
  assert.deepEqual(before, { "/a": true, "/b": false });
});
