import assert from "node:assert/strict";
import { test } from "node:test";
import { isKtavFontDrop, ktavLicenseText, ktavSearch } from "./library-ktav.ts";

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
