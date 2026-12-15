import { test } from "node:test";
import assert from "node:assert/strict";
import { profileName } from "./icc.ts";
import { proofProfile } from "./fixture.ts";

// ADR 0243: the print condition shows the profile's name
test("the name of a profile comes from its desc tag", () => {
  assert.equal(profileName(proofProfile("Japan Color 2011 Coated")), "Japan Color 2011 Coated");
});

// ADR 0243
test("a profile without a readable desc tag has no name", () => {
  assert.equal(profileName(new Uint8Array(10)), null);
  const p = proofProfile("x");
  p.set(new TextEncoder().encode("zzzz"), 132 + 3 * 12); // rename the desc tag
  assert.equal(profileName(p), null);
});

// ADR 0243
test("a v4 mluc description is read as UTF-16BE", () => {
  const text = "印刷条件";
  const utf16 = new Uint8Array(text.length * 2);
  [...text].forEach((c, i) => new DataView(utf16.buffer).setUint16(i * 2, c.charCodeAt(0)));
  const mluc = new Uint8Array(16 + 12 + utf16.length);
  const v = new DataView(mluc.buffer);
  mluc.set(new TextEncoder().encode("mluc"));
  v.setUint32(8, 1);
  v.setUint32(12, 12);
  mluc.set(new TextEncoder().encode("jaJP"), 16);
  v.setUint32(20, utf16.length);
  v.setUint32(24, 28);
  mluc.set(utf16, 28);
  const p = new Uint8Array(132 + 12 + mluc.length);
  const d = new DataView(p.buffer);
  d.setUint32(0, p.length);
  d.setUint32(128, 1);
  p.set(new TextEncoder().encode("desc"), 132);
  d.setUint32(136, 144);
  d.setUint32(140, mluc.length);
  p.set(mluc, 144);
  assert.equal(profileName(p), text);
});
