import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createSpecimenRenderer } from "./font-specimen-canvas.ts";
import {
  addSearchedFont, bindSampleInput, canAddSearchedFont, catalogSampleDelayMs, createCatalogSpecimenLoader, createFontMemoController, createSpecimenCacheControl, drawFamilyNames, emptyCatalogMarkup, familyStyles, fontInfoSectionMarkup, formatCacheSize, formatKtavCatalogStatus, ktavDetailHeaderMetadata, ktavDetailPathsMarkup, styleOptionsMarkup, fontRowMarkup, isKtavFontDrop,
  acquiredAfter, ktavLicenseText, ktavSearch, ktavSearchLimitSeconds, opensSpecimen, searchWithin, selectionStep, type KtavFontEntry,
} from "./library-ktav.ts";

test("ADR 0154 I3: only font files enter the managed import route, and unknown license stays visible", () => {
  for (const path of ["Font.TTC", "/tmp/A.otf", "/tmp/A.ttf", "/tmp/A.otc"]) {
    assert.equal(isKtavFontDrop(path), true, path);
  }
  assert.equal(isKtavFontDrop("/tmp/LICENSE.txt"), false);
  assert.equal(isKtavFontDrop("/tmp/A.woff2"), false);
  assert.equal(ktavLicenseText({license_unconfirmed: true, license_kind: "OFL-1.1"}), "未確認");
  assert.equal(ktavLicenseText({license_unconfirmed: false, license_kind: "OFL-1.1"}), "OFL-1.1");
});

test("ADR 0154 A1: catalog search sends the query and source to the typed command", async () => {
  const calls: unknown[] = [];
  const search = ktavSearch(async (command, args) => { calls.push([command,args]); return {fonts:[],catalog_available:true}; });
  assert.deepEqual(await search("  Andika ", "catalog"), {fonts:[],catalog_available:true});
  assert.deepEqual(calls, [["library_ktav_search",{query:"Andika",source:"catalog"}]]);
});

test("ADR 0162 I2: only the current edition publishes a specimen", async () => {
  const pending = new Map<string, (value: {path: string; face: number}) => void>();
  const shown: unknown[] = [];
  const loader = createCatalogSpecimenLoader(id => new Promise(resolve => pending.set(id, resolve)), state => shown.push(state));
  const old = loader.load("first");
  loader.reset();
  const current = loader.load("second");
  pending.get("second")!({path:"/second.ttc", face:2});
  await current;
  pending.get("first")!({path:"/first.ttf", face:0});
  await old;
  assert.deepEqual(shown, [
    {kind:"busy"}, {kind:"idle"}, {kind:"busy"}, {kind:"ready", path:"/second.ttc", face:2},
  ]);
});

test("ADR 0167 I2, I3: rows carry acquisition icons, and unavailable rows are grey and disabled", () => {
  const row = (font: Partial<KtavFontEntry>) => fontRowMarkup({id: "x", family: "Fam <i>", style: "Regular", origin: "catalog", ...font}, 0, false, true);
  const plain = row({});
  assert.doesNotMatch(plain, /disabled/);
  assert.doesNotMatch(plain, /role="img"/);
  assert.match(plain, /data-ktav-family-text>Fam &lt;i&gt;</, "the family name stays as text for screen readers");
  const states = row({acquired: ["installed", "added", "specimen"]});
  for (const label of ["インストール済み", "追加済み", "見本取得済み"]) assert.match(states, new RegExp(`role="img" aria-label="${label}"`));
  assert.doesNotMatch(row({acquired: ["specimen"]}), /インストール済み|追加済み/);
  const unavailable = row({available: false});
  assert.match(unavailable, /^<button[^>]* disabled/, "a disabled button can be neither clicked nor reached by Tab");
  assert.match(unavailable, /ktav-font-row-unavailable/);
  assert.match(unavailable, /フォントのファイルを読めません/);
  assert.match(row({drawable: true}), /data-ktav-drawable/);
  assert.doesNotMatch(row({drawable: true, available: false}), /data-ktav-drawable/);
});

test("ADR 0167 I1: only drawable rows ask Sofel for their family name, one search at a time", async () => {
  const asked: string[] = [];
  const painted: [number, string | null][] = [];
  const fonts: KtavFontEntry[] = [
    {id: "a", family: "A", style: "R", drawable: true},
    {id: "b", family: "B", style: "R"},
    {id: "c", family: "C", style: "R", drawable: true, available: false},
    {id: "d", family: "D", style: "R", drawable: true},
  ];
  let current = true;
  await drawFamilyNames(fonts, async id => { asked.push(id); return id === "d" ? null : "P5"; },
    (index, image) => painted.push([index, image]), () => current);
  assert.deepEqual(asked, ["a", "d"]);
  assert.deepEqual(painted, [[0, "P5"]], "a missing glyph keeps the UI font");
  asked.length = 0;
  current = false;
  await drawFamilyNames(fonts, async id => { asked.push(id); return "P5"; }, () => assert.fail("stale"), () => current);
  assert.deepEqual(asked, []);
});

test("ADR 0171 I5: the cache size reads in bytes, KB, MB and GB", () => {
  assert.equal(formatCacheSize(0), "0 B");
  assert.equal(formatCacheSize(1023), "1,023 B");
  assert.equal(formatCacheSize(1536), "1.5 KB");
  assert.equal(formatCacheSize(17_634_695), "16.8 MB");
  assert.equal(formatCacheSize(3 * 1024 ** 3), "3.0 GB");
});

test("ADR 0171 A1: the header shows the size, deletes, and counts again; a stale size is not shown", async () => {
  const shown: string[] = [];
  const disabled: boolean[] = [];
  let size = 2048;
  const pending: ((value: number) => void)[] = [];
  const cache = createSpecimenCacheControl({
    size: () => new Promise(resolve => pending.push(resolve)),
    clear: async () => { size = 0; return size; },
  }, {text: value => shown.push(value), busy: value => disabled.push(value)});
  const stale = cache.refresh();
  const current = cache.refresh();
  pending[1](size);
  await current;
  pending[0](999);
  await stale;
  assert.deepEqual(shown, ["見本のキャッシュ 2.0 KB"]);
  await cache.clear();
  assert.deepEqual(shown, ["見本のキャッシュ 2.0 KB", "見本のキャッシュを削除しています…", "見本のキャッシュ 0 B"]);
  assert.deepEqual(disabled, [true, false]);
});

test("ADR 0198 I5: Bold and Italic come only from real faces of the same family and edition", () => {
  const face = (id: string, style: string, extra: Partial<KtavFontEntry> = {}): KtavFontEntry =>
    ({id, family: "Fam", style, origin: "catalog", version: "1", ...extra});
  const regular = face("r", "Regular");
  const fonts = [regular, face("b", "Bold"), face("sb", "SemiBold"), face("i", "Italic", {version: "2"}),
    face("bi", "Bold Italic", {family: "Other"}), face("ib", "Bold Italic", {origin: "import"})];
  const styles = familyStyles(fonts, regular);
  assert.deepEqual(styles.map(({label, font, current}) => [label, font?.id, current]), [
    ["Regular", "r", true], ["Bold", "b", false], ["Italic", undefined, false], ["Bold Italic", undefined, false],
  ]);
  const light = face("l", "Light");
  assert.deepEqual(familyStyles([light, ...fonts], light).map(({label, font, current}) => [label, font?.id, current]), [
    ["Light", "l", true], ["Regular", "r", false], ["Bold", "b", false], ["Italic", undefined, false], ["Bold Italic", undefined, false],
  ]);
  const options = styleOptionsMarkup(styles);
  assert.match(options, /<option value="1">Bold<\/option>/);
  assert.match(options, /<option value="2" disabled>Italic<\/option>/, "a style with no real face cannot be chosen");
  assert.match(options, /<option value="0" selected>Regular<\/option>/);
});

const fakeSample = () => {
  const listeners = new Map<string, (event: {isComposing?: boolean}) => void>();
  return {
    value: "",
    addEventListener: (type: string, listener: (event: {isComposing?: boolean}) => void) => listeners.set(type, listener),
    oninput: (event: {isComposing: boolean}) => listeners.get("input")!(event),
    oncompositionstart: () => listeners.get("compositionstart")!({}),
    oncompositionend: () => listeners.get("compositionend")!({}),
  };
};

test("ADR 0166 I1, I2: edits and committed compositions wait 1,000 ms; composing text never draws", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests: string[] = [];
  const view = createSpecimenRenderer(async text => { requests.push(text); return []; }, () => {}, catalogSampleDelayMs);
  t.after(view.destroy);
  const input = fakeSample();
  const texts: string[] = [];
  bindSampleInput(input as unknown as HTMLTextAreaElement, view, text => texts.push(text));
  const edit = (value: string, isComposing = false) => {
    input.value = value;
    input.oninput({ isComposing });
  };
  assert.equal(catalogSampleDelayMs, 1000);
  edit("A");
  t.mock.timers.tick(999);
  assert.deepEqual(requests, []);
  edit("AV");
  t.mock.timers.tick(999);
  assert.deepEqual(requests, [], "each edit restarts the wait");
  t.mock.timers.tick(1);
  assert.deepEqual(requests, ["AV"]);

  input.oncompositionstart();
  edit("AVか", true);
  edit("AVかな", true);
  t.mock.timers.tick(5000);
  assert.deepEqual(requests, ["AV"], "no request while composing");
  input.value = "AV仮名";
  input.oncompositionend();
  edit("AV仮名");
  t.mock.timers.tick(999);
  assert.deepEqual(requests, ["AV"]);
  t.mock.timers.tick(1);
  assert.deepEqual(requests, ["AV", "AV仮名"]);
  assert.equal(texts.at(-1), "AV仮名");
});

test("ADR 0166 I2, I3: starting a composition discards the waiting and the in-flight drawing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending: ((rows: (string | null)[]) => void)[] = [];
  const frames: string[] = [];
  const view = createSpecimenRenderer(() => new Promise(resolve => { pending.push(resolve); }),
    frame => frames.push(frame.kind), catalogSampleDelayMs);
  t.after(view.destroy);
  const input = fakeSample();
  bindSampleInput(input as unknown as HTMLTextAreaElement, view, () => {});
  input.value = "old";
  input.oninput({ isComposing: false });
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(pending.length, 1);
  input.oncompositionstart();
  pending[0]([]);
  await new Promise(setImmediate);
  assert.ok(!frames.includes("ready"), "a result that arrives after the composition started is not shown");
  input.value = "waiting";
  input.oninput({ isComposing: false });
  input.oncompositionstart();
  t.mock.timers.tick(2000);
  await new Promise(setImmediate);
  assert.equal(pending.length, 1, "the waiting drawing is discarded");
});

test("ADR 0166 I3, I4: the first specimen and clearing do not wait, and a stale result is dropped", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = new Map<string, (rows: (string | null)[]) => void>();
  const frames: string[] = [];
  const view = createSpecimenRenderer(text => new Promise(resolve => { pending.set(text, resolve); }),
    frame => frames.push(frame.kind), catalogSampleDelayMs);
  t.after(view.destroy);
  void view.draw("first", true);
  await new Promise(setImmediate);
  assert.deepEqual([...pending.keys()], ["first"], "the first specimen is requested at once");
  view.draw("next");
  pending.get("first")!([]);
  await new Promise(setImmediate);
  assert.ok(!frames.includes("ready"), "the result made stale by the next edit is not shown");
  view.draw("");
  assert.equal(frames.at(-1), "empty", "clearing does not wait");
  t.mock.timers.tick(1000);
  assert.deepEqual([...pending.keys()], ["first"]);
});

// A row selection driven through the specimen loader, as mountKtavCatalog drives it.
function specimenSelection() {
  const fetched: string[] = [];
  const loader = createCatalogSpecimenLoader(async id => { fetched.push(id); return {path:`/${id}.ttf`, face:0}; }, () => {});
  let selected: KtavFontEntry | undefined;
  return {
    fetched,
    loader,
    async select(font: KtavFontEntry, load = false) {
      const changed = selected?.id !== font.id;
      selected = font;
      const step = selectionStep(font, {changed, load, failed: loader.state().kind === "failed"});
      if (step === "load") await loader.load(font.id);
      else if (step === "reset") loader.reset();
    },
  };
}

const catalogRow = (id: string, acquired: KtavFontEntry["acquired"]): KtavFontEntry =>
  ({id, family:"F", style:"Regular", origin:"catalog", acquired});

test("ADR 0220 I2: catalog rows with a specimen or an addition read the specimen on selection", async () => {
  const cases: [KtavFontEntry["acquired"], boolean][] = [
    [["specimen"], true], [["added"], true], [["installed", "added"], true],
    [[], false], [["installed"], false], [undefined, false],
  ];
  for (const [acquired, expected] of cases) {
    const selection = specimenSelection();
    await selection.select(catalogRow("row", acquired));
    assert.deepEqual(selection.fetched, expected ? ["row"] : [], JSON.stringify(acquired));
    assert.equal(opensSpecimen(catalogRow("row", acquired)), expected);
  }
  assert.equal(opensSpecimen({id:"import-x", family:"F", style:"Regular", origin:"import"}), true);
  assert.equal(opensSpecimen({id:"system:x", family:"F", style:"Regular", origin:"system", acquired:["installed"]}), false);
});

test("ADR 0220 I2: a downloaded or added row reads its specimen when selected again", async () => {
  const selection = specimenSelection();
  const first = catalogRow("first", []);
  const other = catalogRow("other", []);
  await selection.select(first);
  assert.deepEqual(selection.fetched, []);
  // The 見本をダウンロード button.
  await selection.loader.load(first.id);
  first.acquired = acquiredAfter(first.acquired, "specimen");
  assert.deepEqual(first.acquired, ["specimen"]);
  await selection.select(other);
  await selection.select(first);
  assert.deepEqual(selection.fetched, ["first", "first"]);

  other.acquired = acquiredAfter(other.acquired, "added");
  assert.deepEqual(other.acquired, ["added"]);
  await selection.select(other);
  assert.deepEqual(selection.fetched, ["first", "first", "other"]);
});

test("ADR 0220 I2: states are added once, and a specimen of an added edition stays added", () => {
  assert.deepEqual(acquiredAfter(["installed"], "specimen"), ["installed", "specimen"]);
  assert.deepEqual(acquiredAfter(["specimen"], "specimen"), ["specimen"]);
  assert.deepEqual(acquiredAfter(["added"], "specimen"), ["added"]);
  assert.deepEqual(acquiredAfter(["specimen"], "added"), ["added", "specimen"]);
  assert.deepEqual(acquiredAfter(["added"], "added"), ["added"]);
  assert.deepEqual(acquiredAfter(undefined, "added"), ["added"]);
});

test("ADR 0220 I2: a style switch on a shown specimen still fetches an unacquired face", async () => {
  const selection = specimenSelection();
  await selection.select(catalogRow("shown", ["specimen"]));
  await selection.select(catalogRow("bold", []), true);
  assert.deepEqual(selection.fetched, ["shown", "bold"]);
  // Selecting the unacquired face again without a style switch keeps what is shown.
  await selection.select(catalogRow("bold", []));
  assert.deepEqual(selection.fetched, ["shown", "bold"]);
});

test("ADR 0296 I4: ktavLicenseText displays extended SPDX identifiers", () => {
  for (const spdx of ["CC-BY-4.0", "CC-BY-ND-4.0", "CC0-1.0", "BSD-2-Clause", "BSD-3-Clause", "MPL-2.0", "UFL-1.0"]) {
    assert.equal(ktavLicenseText({license_unconfirmed: false, license_kind: spdx}), spdx);
    assert.equal(ktavLicenseText({license_unconfirmed: true, license_kind: spdx}), "未確認");
  }
});

const fakeMemoElements = () => {
  const listeners = new Map<string, () => void>();
  const textarea = {
    value: "",
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: (type: string, listener: () => void) => {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
    input(value: string) {
      textarea.value = value;
      listeners.get("input")?.();
    },
    blur() {
      listeners.get("blur")?.();
    },
  };
  const status = { textContent: "", hidden: true };
  return { textarea, status };
};

test("ADR 0305 I1: fontInfoSectionMarkup places memo textarea under フォント情報", () => {
  const html = fontInfoSectionMarkup({
    id: "font-a",
    family: "Fam",
    style: "Regular",
    origin: "catalog",
    source: "Google Fonts",
    license_kind: "OFL-1.1",
  }, true);
  const infoIndex = html.indexOf("フォント情報");
  const licenseIndex = html.indexOf("ライセンス OFL-1.1");
  const memoIndex = html.indexOf("data-ktav-memo");
  assert.ok(infoIndex >= 0);
  assert.ok(licenseIndex > infoIndex);
  assert.ok(memoIndex > licenseIndex);
  assert.match(html, /<textarea[^>]*data-ktav-memo/);
  assert.match(html, /メモ/);
});

test("ADR 0305 I1, I2: memo saves on debounce, blur, and font switch, and restores per font ID", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = new Map<string, string>([["font-a", "既存のメモ"], ["font-b", "Bのメモ"]]);
  const saves: [string, string][] = [];
  const errors: string[] = [];
  const controller = createFontMemoController({
    load: async id => store.get(id) ?? "",
    save: async (id, memo) => {
      saves.push([id, memo]);
      if (memo === "") store.delete(id);
      else store.set(id, memo);
    },
    onError: message => errors.push(message),
  });
  t.after(() => controller.destroy());

  let ui = fakeMemoElements();
  await controller.select("font-a");
  controller.bind(ui.textarea as unknown as HTMLTextAreaElement, ui.status as unknown as HTMLElement);
  assert.equal(ui.textarea.value, "既存のメモ");

  ui.textarea.input("更新したメモ");
  assert.deepEqual(saves, []);
  t.mock.timers.tick(500);
  await Promise.resolve();
  assert.deepEqual(saves, [["font-a", "更新したメモ"]]);

  ui.textarea.input("切替前の変更");
  await controller.select("font-b");
  ui = fakeMemoElements();
  controller.bind(ui.textarea as unknown as HTMLTextAreaElement, ui.status as unknown as HTMLElement);
  assert.deepEqual(saves, [["font-a", "更新したメモ"], ["font-a", "切替前の変更"]]);
  assert.equal(ui.textarea.value, "Bのメモ");

  ui.textarea.input("");
  ui.textarea.blur();
  await Promise.resolve();
  assert.deepEqual(saves, [["font-a", "更新したメモ"], ["font-a", "切替前の変更"], ["font-b", ""]]);
  assert.equal(store.has("font-b"), false);

  await controller.select("font-a");
  ui = fakeMemoElements();
  controller.bind(ui.textarea as unknown as HTMLTextAreaElement, ui.status as unknown as HTMLElement);
  assert.equal(ui.textarea.value, "切替前の変更");
  assert.deepEqual(errors, []);
});

test("ADR 0305 I3: save failure keeps textarea input and notifies reason", async () => {
  const errors: string[] = [];
  const controller = createFontMemoController({
    load: async () => "",
    save: async () => { throw new Error("disk full"); },
    onError: message => errors.push(message),
  });
  const ui = fakeMemoElements();
  await controller.select("font-a");
  controller.bind(ui.textarea as unknown as HTMLTextAreaElement, ui.status as unknown as HTMLElement);
  ui.textarea.input("消えてはいけないメモ");
  ui.textarea.blur();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(ui.textarea.value, "消えてはいけないメモ");
  assert.equal(ui.status.hidden, false);
  assert.match(ui.status.textContent, /disk full/);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /disk full/);
  controller.destroy();
});

test("ADR 0306 I1, I2: available catalog, system, and local fonts can be added and route to their respective commands", async () => {
  assert.equal(canAddSearchedFont({origin: "catalog", available: true}), true);
  assert.equal(canAddSearchedFont({origin: "system", available: true}), true);
  assert.equal(canAddSearchedFont({origin: "local", available: true}), true);
  assert.equal(canAddSearchedFont({origin: "system"}), true);
  assert.equal(canAddSearchedFont({origin: "import", available: true}), false);
  assert.equal(canAddSearchedFont({origin: "system", available: false}), false);
  assert.equal(canAddSearchedFont({origin: "local", available: false}), false);
  assert.equal(canAddSearchedFont({origin: "catalog", available: false}), false);

  const calls: string[] = [];
  const actions = {
    copy: async (id: string) => { calls.push(`copy:${id}`); return {font: `/shared/fonts/${id}`}; },
    copySearched: async (id: string) => { calls.push(`searched:${id}`); return {font: `/shared/.ktav/local/${id}`}; },
  };
  const cat = await addSearchedFont({id: "catalog:1", origin: "catalog"}, actions);
  const sys = await addSearchedFont({id: "system-1", origin: "system"}, actions);
  const loc = await addSearchedFont({id: "local-1:0", origin: "local"}, actions);
  assert.deepEqual(calls, ["copy:catalog:1", "searched:system-1", "searched:local-1:0"]);
  assert.equal(cat.font, "/shared/fonts/catalog:1");
  assert.equal(sys.font, "/shared/.ktav/local/system-1");
  assert.equal(loc.font, "/shared/.ktav/local/local-1:0");
  assert.deepEqual(acquiredAfter(["installed"], "added"), ["installed", "added"]);
});

test("ADR 0317 I1, I7: emptyCatalogMarkup shows catalog guidance only when source is catalog and catalog_available is false", () => {
  assert.equal(
    emptyCatalogMarkup("catalog", false),
    "<p>カタログを取得するとフォントを検索できます。</p>",
  );
  assert.equal(emptyCatalogMarkup("catalog", true), "<p>一致するフォントはありません。</p>");
  assert.equal(emptyCatalogMarkup("all", false), "<p>一致するフォントはありません。</p>");
  assert.equal(emptyCatalogMarkup("local", false), "<p>一致するフォントはありません。</p>");
});

test("ADR 0317 A5: formatKtavCatalogStatus formats default and custom paths with current.zip size", () => {
  assert.equal(
    formatKtavCatalogStatus({
      path: "/Users/example/Library/Application Support/ktav/catalog",
      is_default: true,
      catalog_available: true,
      catalog_bytes: 31_598_141_741,
    }),
    "/Users/example/Library/Application Support/ktav/catalog（OS 既定）<br>current.zip あり（29.4 GB、31,598,141,741 バイト）",
  );
  assert.equal(
    formatKtavCatalogStatus({
      path: "/Volumes/Fonts/<catalog>",
      is_default: false,
      catalog_available: false,
      catalog_bytes: null,
    }),
    "/Volumes/Fonts/&lt;catalog&gt;（明示設定）<br>current.zip なし",
  );
});

test("ADR 0318 I6: ktavDetailHeaderMetadata and ktavDetailPathsMarkup format concise metadata and folded path details", () => {
  const font: KtavFontEntry = {
    id: "catalog:noto",
    family: "Noto Serif",
    style: "Regular",
    version: "2.001",
    origin: "catalog",
    source: "https://example.org/noto",
    license_kind: "OFL-1.1",
  };
  const meta = ktavDetailHeaderMetadata(font);
  assert.equal(meta, "Regular · 2.001 · カタログ · OFL-1.1");
  const pathsHtml = ktavDetailPathsMarkup(font, { specimenPath: "/lib/.ktav/specimens/noto.ttf", installedPath: "/lib/fonts/Noto.ttf" });
  assert.match(pathsHtml, /<details class="ktav-detail-paths">/);
  assert.doesNotMatch(pathsHtml, /<details[^>]*open/);
  assert.match(pathsHtml, /詳細・パス/);
  assert.match(pathsHtml, /catalog:noto/);
  assert.match(pathsHtml, /\/lib\/\.ktav\/specimens\/noto\.ttf/);
  assert.match(pathsHtml, /\/lib\/fonts\/Noto\.ttf/);
});

// A search driven through searchWithin, as mountKtavCatalog drives it; the test answers it.
function searching(limitMs = 1000) {
  type Found = {fonts: KtavFontEntry[]; catalog_available: boolean};
  const shown: {text: string; retry: boolean}[] = [];
  let current = true;
  let answer!: (found: Found) => void;
  let fail!: (error: Error) => void;
  let waiting!: (value: boolean) => void;
  const found = searchWithin(onWaiting => {
    waiting = onWaiting;
    return new Promise<Found>((resolve, reject) => { answer = resolve; fail = reject; });
  }, (text, retry) => { shown.push({text, retry}); }, () => current, limitMs);
  return {shown, found, answer, fail, waiting, replace: () => { current = false; }};
}
const settled = () => new Promise<void>(resolve => { setImmediate(resolve); });
const andika = {fonts: [catalogRow("catalog:andika", [])], catalog_available: true};

test("ADR 0327 I1: a search that never answers stops at the limit, says so and offers a retry", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const view = searching();
  assert.deepEqual(view.shown, [{text: "検索しています…", retry: false}]);
  t.mock.timers.tick(999);
  await settled();
  assert.equal(view.shown.length, 1);
  t.mock.timers.tick(1);
  assert.equal(await view.found, undefined);
  assert.deepEqual(view.shown.at(-1), {text: "error[A07189]: 検索が 1 秒で終わりませんでした。「もう一度検索」を押してください", retry: true});
});

test("ADR 0327 I1: an answer at once and an answer just before the limit are both listed", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  for (const wait of [0, 999]) {
    const view = searching();
    view.waiting(true);
    t.mock.timers.tick(wait);
    view.waiting(false);
    view.answer(andika);
    assert.deepEqual(await view.found, andika);
    t.mock.timers.tick(5000);
    await settled();
    assert.deepEqual(view.shown.at(-1), {text: "検索しています…", retry: false}, "the limit does not fire after an answer");
  }
});

test("ADR 0327 I1: waiting for another font operation is shown, and named when the limit passes", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const view = searching();
  view.waiting(true);
  assert.equal(view.shown.at(-1)?.text, "ほかのフォントの操作が終わるのを待っています…");
  t.mock.timers.tick(1000);
  await view.found;
  assert.deepEqual(view.shown.at(-1), {
    text: "error[A07189]: 検索が 1 秒で終わりませんでした。ほかのフォントの操作が終わるのを待っていました。「もう一度検索」を押してください", retry: true,
  });
});

test("ADR 0327 I1: an answer, an error or a wait that comes after the limit changes nothing", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  for (const late of ["answer", "fail"] as const) {
    const view = searching();
    t.mock.timers.tick(1000);
    assert.equal(await view.found, undefined);
    const before = view.shown.length;
    view.waiting(true);
    if (late === "answer") view.answer(andika);
    else view.fail(new Error("late"));
    await settled();
    assert.equal(view.shown.length, before);
  }
});

test("ADR 0327 I1: a replaced search shows neither its answer, its error, its wait nor its limit", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  for (const end of ["answer", "fail", "limit"] as const) {
    const view = searching();
    view.replace();
    view.waiting(true);
    if (end === "answer") view.answer(andika);
    else if (end === "fail") view.fail(new Error("old"));
    else t.mock.timers.tick(1000);
    assert.equal(await view.found, undefined);
    assert.equal(view.shown.length, 1);
  }
});

test("ADR 0327 I1: an error is shown with its reason and a retry", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const view = searching();
  view.fail(new Error("理由"));
  assert.equal(await view.found, undefined);
  assert.deepEqual(view.shown.at(-1), {text: "error[A07188]: フォントを検索できませんでした。「もう一度検索」を押してください（理由）", retry: true});
});

test("ADR 0327 I1: the limit of the page, of the Rust side and of the budgets is one value", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const rust = /^pub\(crate\) const SEARCH_LIMIT_SECONDS: u64 = (\d+);$/m.exec(read("../src-tauri/src/ktav_library.rs"));
  const budget = /^\| フォントの検索の待ち \|[^|]*\| `<=` \| (\d+) \|/m.exec(read("../docs/budgets.md"));
  assert.equal(Number(rust?.[1]), ktavSearchLimitSeconds);
  assert.equal(Number(budget?.[1]), ktavSearchLimitSeconds);
});

test("ADR 0327 I1: a search gives the command a channel for its waits only when asked to", async () => {
  const calls: Record<string, unknown>[] = [];
  const search = ktavSearch(async (_command, args) => { calls.push(args); return andika; }, onWaiting => ({onWaiting}));
  const onWaiting = () => {};
  await search("", "all", onWaiting);
  await search("", "all");
  assert.deepEqual(calls, [{query: "", source: "all", waiting: {onWaiting}}, {query: "", source: "all"}]);
});
