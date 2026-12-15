import { test } from "node:test";
import assert from "node:assert/strict";
import { colorBookName, parseManifest, platesJson } from "./plates.ts";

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
  assert.deepEqual(r.roles.get(hex("Relief")), { role: "height", maxUm: 30 });
  assert.deepEqual(r.roles.get(hex("Varnish")), { role: "op-varnish", maxUm: null });
  const other = platesJson(json, "c".repeat(64));
  assert.ok("error" in other && /別の PDF/.test(other.error));
  assert.ok("error" in platesJson("{", "a".repeat(64)));
});
