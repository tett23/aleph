import { test } from "node:test";
import assert from "node:assert/strict";
import { stripRemoteImages } from "./svgimages.ts";

test("remote images leave a drawn diagram; local ones stay (docs/adr/0047)", () => {
  const svg = `<svg><image href="https://e.example/a.png" width="1"/><image xlink:href='http://e.example/b.png'></image><image href="//e.example/c.png"/><image href="#local"/><g><foreignObject><div><img src="https://e.example/d.png"><img src="x.png"></div></foreignObject></g></svg>`;
  const out = stripRemoteImages(svg);
  assert.doesNotMatch(out, /e\.example/);
  assert.match(out, /<image href="#local"\/>/);
  assert.match(out, /<img src="x.png">/);
});

test("ADR 0208 I6: unquoted values and every href, xlink:href and src are read", () => {
  assert.equal(stripRemoteImages(`<svg><image href=https://e/b.png /></svg>`), `<svg></svg>`);
  assert.equal(stripRemoteImages(`<div><img src=//e/c.png></div>`), `<div></div>`);
  assert.equal(stripRemoteImages(`<svg><image href="data:image/png;base64,AA" xlink:href="https://e/"></image></svg>`), `<svg></svg>`);
  assert.equal(stripRemoteImages(`<svg><image xlink:href='https://e/' href="data:image/png;base64,AA"/></svg>`), `<svg></svg>`);
  assert.equal(stripRemoteImages(`<img alt="a" src="x.png" data-x=1 src=https://e/d.png>`), ``);
  assert.equal(stripRemoteImages(`<img SRC = 'HTTPS://e/'>`), ``);
  assert.equal(stripRemoteImages(`<p><img alt=">" src=https://e/></p>`), `<p></p>`);
  assert.equal(stripRemoteImages(`<svg><image width="1"><image href="https://e/"/></image></svg>`), `<svg><image width="1"></image></svg>`);
  assert.equal(stripRemoteImages(`<svg><image href=https://e/></svg>`), `<svg></svg>`);
});

test("ADR 0208 I6: local and data images stay", () => {
  const keep = [`<image href="data:image/png;base64,AA"/>`, `<image href=#local width=1 />`, `<img src=x.png alt=a>`, `<image href="a.png" xlink:href='b.png'></image>`];
  for (const k of keep) assert.equal(stripRemoteImages(`<svg>${k}</svg>`), `<svg>${k}</svg>`, k);
});
