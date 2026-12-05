import assert from "node:assert/strict";
import { test } from "node:test";
import { createCatalogSpecimenLoader, isKtavFontDrop, ktavLicenseText, ktavSearch, ktavFontDisabledReason, ktavFontSelectable, ktavFontStatus } from "./library-ktav.ts";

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

test("ADR 0167 I2: disabled rows cannot be selected, even if their file is readable", () => {
  const system = {id:"system:sample", origin:"system", family:"Sample", style:"Regular"} as const;
  assert.equal(ktavFontSelectable({...system, available:true, selection:"disabled"}), false);
  const missingLicense = {...system, available:true, selection:{status:"disabled", reason:"embedded_license_missing"}} as const;
  assert.equal(ktavFontSelectable(missingLicense), false);
  assert.equal(ktavFontDisabledReason(missingLicense), "埋め込みライセンスがありません。");
  assert.equal(ktavFontSelectable({...system, available:true, selection:{status:"enabled"}}), true);
  assert.equal(ktavFontSelectable({...system, available:false, selection:"enabled"}), false);
  assert.equal(ktavFontSelectable({...system, available:true, selection:"enabled"}), true);
  assert.equal(ktavFontSelectable({id:"catalog:sample", family:"Sample", style:"Regular"}), true);
});

test("ADR 0167 I3: a downloaded specimen does not count as installed", () => {
  assert.equal(ktavFontStatus("system"), "OS にインストール済み");
  assert.equal(ktavFontStatus("shared"), "共有ライブラリに追加済み");
  assert.equal(ktavFontStatus("cached"), "見本取得済み");
});
