import { test } from "node:test";
import assert from "node:assert/strict";
import { colorBookName, parseManifest, platesJson, plateRowHtml, shownRole } from "./plates.ts";

const hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, "0")).join("");
const manifest = (names: string[]) => JSON.stringify({
  width: 2, height: 1, page: 0, dpi: 72, pdfSha256: "a".repeat(64), profileSha256: "b".repeat(64), plates: names.map(hex),
});

test("ADR 0243 I1: plates of the same alternate colour keep one row per name, with the bytes in the details", () => {
  const m = parseManifest(manifest(["Cyan", "Magenta", "Yellow", "Black", "Spot", "Spot ", "spot", "SPOT"]));
  assert.equal(m.plates.length, 8);
  assert.deepEqual(m.plates.slice(4).map((p) => p.label), ["Spot", "Spot ", "spot", "SPOT"]);
  assert.equal(m.plates[5].detail, "Spot␠（53 70 6f 74 20）");
  assert.deepEqual(m.plates.map((p) => p.process), [true, true, true, true, false, false, false, false]);
});

test("ADR 0243 I1: a name that is not UTF-8 shows its escapes", () => {
  const m = parseManifest(JSON.stringify({ width: 1, height: 1, page: 0, dpi: 72, pdfSha256: "", profileSha256: "", plates: ["43", "4d", "59", "4b", "ff41"] }));
  assert.equal(m.plates[4].label, "#FFA");
});

test("ADR 0243 I1: a DIC or PANTONE name is never taken as matched with the official swatch", () => {
  assert.equal(colorBookName("DIC 156"), true);
  assert.equal(colorBookName("PANTONE 485 C"), true);
  assert.equal(colorBookName("pantone 485 c"), true);
  assert.equal(colorBookName("Spot"), false);
});

test("ADR 0243 I1: plates.json gives each plate its role and the height plate its maxUm", () => {
  const json = JSON.stringify({
    version: 1, pdfSha256: "a".repeat(64), plates: [
      { name: "Relief", role: "height", cmyk: [0, 0, 0, 0], maxUm: 30 },
      { name: "Spot", role: "spot", cmyk: [0, 65535, 0, 0], maxUm: null },
      { name: "Varnish", role: "op-varnish", cmyk: [0, 0, 0, 0], maxUm: null },
    ],
  });
  const r = platesJson(json, "a".repeat(64));
  assert.ok("roles" in r);
  assert.deepEqual(r.roles.get(hex("Relief")), { kind: "known", role: "height", maxUm: 30, material: null });
  assert.deepEqual(r.roles.get(hex("Varnish")), { kind: "known", role: "op-varnish", maxUm: null, material: null });
  const other = platesJson(json, "c".repeat(64));
  assert.ok("error" in other && /別の PDF/.test(other.error));
  assert.ok("error" in platesJson("{", "a".repeat(64)));
});

const SHA = "a".repeat(64);
const V1_ROLES = ["spot", "white", "varnish", "op-varnish", "high-uv", "emboss", "pseudo-emboss", "foil", "height"];
const V2_ROLES = [...V1_ROLES, "deboss", "cut", "crease", "perforate"];
/** plates.json with one plate named after each role; version 2 has a `material` on every plate. */
const platesOf = (version: number, roles: string[], material: unknown = null) => JSON.stringify({
  version, pdfSha256: SHA,
  plates: roles.map((role) => ({ name: `P ${role}`, role, cmyk: [0, 0, 0, 0], maxUm: null, ...(version === 2 ? { material } : {}) })),
});
const read = (text: string) => {
  const r = platesJson(text, SHA);
  assert.ok("roles" in r, "error" in r ? r.error : "");
  return r;
};
const errorOf = (text: string) => {
  const r = platesJson(text, SHA);
  assert.ok("error" in r, "an error is expected");
  return r.error;
};
const rowOf = (r: ReturnType<typeof read>, role: string) => {
  const m = parseManifest(manifest(["C", "M", "Y", "K", `P ${role}`]));
  return plateRowHtml(m.plates[4], 4, true, r.roles.get(m.plates[4].hex));
};

test("ADR 0367 I2, I3: each version knows its own roles, and only spot and white are shown as spots", () => {
  for (const [version, known] of [[1, V1_ROLES], [2, V2_ROLES]] as const) {
    const all = [...V2_ROLES, "laser"];
    const r = read(platesOf(version, all));
    for (const role of all) {
      const use = r.roles.get(hex(`P ${role}`));
      const row = rowOf(r, role);
      if (known.includes(role)) {
        assert.deepEqual(use, { kind: "known", role, maxUm: null, material: null });
        assert.equal(/特色（近似表示）|白インク（近似表示）/.test(row), role === "spot" || role === "white", `${version} ${role}`);
        assert.doesNotMatch(row, /用途不明/);
      } else {
        assert.deepEqual(use, { kind: "unknown", text: role });
        assert.equal(shownRole(use), "unknown");
        assert.ok(row.includes(`用途不明（${role}）`), row);
        assert.doesNotMatch(row, /特色|白インク|加工/);
        assert.ok(r.note.includes(`plates.json の用途「${role}」を、この Aleph は知りません。Aleph を新しくしてください`), r.note);
      }
    }
  }
});

test("ADR 0367 I2: a version 2 file without plates is read without roles or a reason", () => {
  const r = read(platesOf(2, []));
  assert.equal(r.roles.size, 0);
  assert.equal(r.note, "");
});

test("ADR 0367 I3: an unknown role leaves the known plates as they are, and is told once", () => {
  for (const [version, unknown] of [[1, "cut"], [2, "laser"]] as const) {
    const without = read(platesOf(version, V1_ROLES));
    const withIt = read(platesOf(version, [...V1_ROLES, unknown]));
    assert.equal(without.note, "");
    for (const role of V1_ROLES) assert.equal(rowOf(withIt, role), rowOf(without, role));
  }
  const twice = read(JSON.stringify({
    version: 2, pdfSha256: SHA,
    plates: [["a", "laser"], ["b", "<x>"], ["c", "laser"]].map(([name, role]) => ({ name, role, material: null })),
  }));
  assert.equal(twice.note.split("\n").length, 2);
  assert.match(twice.note, /「laser」[^]*「<x>」/);
  const plate = parseManifest(manifest(["C", "M", "Y", "K", "b"])).plates[4];
  assert.match(plateRowHtml(plate, 4, true, twice.roles.get(plate.hex)), /用途不明（&lt;x&gt;）/);
});

test("ADR 0367 A1: the four roles of version 2 are named in the list of the plates", () => {
  const r = read(platesOf(2, V2_ROLES));
  assert.match(rowOf(r, "deboss"), /加工：デボス</);
  assert.match(rowOf(r, "cut"), /加工：切る線（刷らない線）</);
  assert.match(rowOf(r, "crease"), /加工：折り筋（刷らない線）</);
  assert.match(rowOf(r, "perforate"), /加工：ミシン目（刷らない線）</);
});

test("ADR 0367 I4: material is shown as written, only in the details of its plate", () => {
  const none = rowOf(read(platesOf(2, ["foil"], null)), "foil");
  assert.doesNotMatch(none, /材料/);
  for (const [material, shown] of [["ツヤ消し金 No.8", "ツヤ消し金 No.8"], ["<b>金</b>", "&lt;b&gt;金&lt;/b&gt;"]]) {
    const row = rowOf(read(platesOf(2, ["foil"], material)), "foil");
    const line = `<div>材料：${shown}</div>`;
    assert.ok(row.includes(line), row);
    assert.equal(row.replace(line, ""), none, "nothing else of the row changes");
    assert.ok(row.indexOf(line) > row.indexOf("</summary>") && row.indexOf(line) < row.indexOf("</details>"));
  }
  for (const material of [{ material: "" }, { material: 1 }, {}]) {
    assert.match(errorOf(JSON.stringify({ version: 2, pdfSha256: SHA, plates: [{ name: "a", role: "foil", ...material }] })), /形が違います/);
  }
});

test("ADR 0367 I1: a version 1 file has no materials, and an unlisted plate is a spot as before", () => {
  const r = read(platesOf(1, V1_ROLES));
  assert.equal(r.note, "");
  assert.equal(shownRole(undefined), "spot");
  const plain = parseManifest(manifest(["Cyan", "Magenta", "Yellow", "Black", "DIC 156"]));
  assert.equal(
    plateRowHtml(plain.plates[0], 0, false, undefined),
    '<div class="plate"><label class="check-hit"><input type="checkbox" data-plate="0" ></label>'
      + '<details><summary>Cyan</summary><div>プロセス</div><div class="hash">Cyan（43 79 61 6e）</div></details>'
      + '<button type="button" class="btn small" data-solo="0" title="この版だけを表示する">単独</button></div>',
  );
  assert.match(plateRowHtml(plain.plates[4], 4, true, undefined), /<div>特色（近似表示）<\/div>.*class="ng"/);
  assert.match(rowOf(r, "foil"), /<div>加工：箔<\/div>/);
});

test("ADR 0367 I6: a plates.json that cannot be read gives its reason", () => {
  assert.equal(errorOf(JSON.stringify({ version: 3 })), "error[A03071]: plates.json の version 3 を、この Aleph は読めません。Aleph を新しくしてください");
  const file = (version: unknown, plates: unknown) => JSON.stringify({ version, pdfSha256: SHA, plates });
  for (const bad of [
    "null", "1", file(0, []), file(2.5, []), file(3.5, []), file("2", []), file(2, {}), file(1, [null]), file(2, ["x"]), file(2, [[]]),
    file(1, [{ name: 1, role: "spot" }]), file(1, [{ name: "a" }]), file(2, [{ name: "a", role: null, material: null }]),
  ]) assert.match(errorOf(bad), /形が違います/, bad);
});
