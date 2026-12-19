import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { glyphFont, type GlyphClass } from "./glyph-font.ts";

const css = readFileSync(join(import.meta.dirname, "../../style.css"), "utf8");
/** The theme's custom properties, read from app/style.css. */
const property = (name: string) => {
  const m = new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m").exec(css);
  assert.ok(m, `${name} is in style.css`);
  return m[1].trim();
};
const prose = (className: string, extra: Partial<GlyphClass> = {}): GlyphClass =>
  ({ className, code: false, fontSize: 18, codeFontSize: 13, codeBlockReady: true, ...extra });
const sizeOf = (font: string) => /(\d+(?:\.\d+)?)px/.exec(font)![1];

test("ADR 0148 I1: the inside of a code block is drawn in IBM Plex Mono Regular with its fallback, at the size of the text", () => {
  const font = glyphFont(prose("t-code-block"), property);
  assert.equal(font, `400 18px "Aleph IBM Plex Mono", Menlo, "Hiragino Kaku Gothic ProN", "Hiragino Sans", monospace`);
  assert.equal(sizeOf(font), sizeOf(glyphFont(prose(""), property)), "the same size as the text");
  // the family is the woff2 of IBM Plex Mono Regular, at weight 400
  const face = /@font-face\s*{[^}]*font-family:\s*"Aleph IBM Plex Mono";[^}]*}/.exec(css)?.[0] ?? "";
  assert.match(face, /IBMPlexMono-Regular\.woff2/);
  assert.match(face, /font-weight:\s*400;/);
  assert.equal(property("--code-block-weight"), "400");
});

test("ADR 0148 I1, I3: before the font has loaded, the code block is drawn at once in the fallback", () => {
  assert.equal(
    glyphFont(prose("t-code-block", { codeBlockReady: false }), property),
    `400 18px Menlo, "Hiragino Kaku Gothic ProN", "Hiragino Sans", monospace`,
  );
});

test("ADR 0148 I2: inline code, the fence marks, the text and code files do not take the code-block font", () => {
  const codeBlock = property("--code-block-font");
  for (const glyph of [prose("t-code"), prose("t-meta"), prose(""), prose("t-heading"), prose("t-keyword", { code: true })]) {
    assert.ok(!glyphFont(glyph, property).endsWith(codeBlock));
  }
  for (const glyph of [prose("t-meta"), prose(""), prose("t-heading")]) {
    assert.doesNotMatch(glyphFont(glyph, property), /Aleph IBM Plex Mono/, glyph.className);
  }
});

test("ADR 0241 I1: URL values use the monospace family at the prose size", () => {
  for (const className of ["", "t-link", "t-cmd", "t-heading"]) {
    assert.equal(glyphFont(prose(className, { url: true, semanticClass: "cmd" }), property),
      `18px ${property("--mono")}`);
  }
  assert.equal(glyphFont(prose("t-code", { url: true }), property), glyphFont(prose("t-code"), property));
});

test("ADR 0304 I1: code and monospace glyphs use fallback until Aleph IBM Plex Mono finishes loading", () => {
  assert.equal(
    glyphFont(prose("", { code: true, codeBlockReady: false }), property),
    `13px ${property("--code-block-fallback")}`,
  );
  assert.equal(
    glyphFont(prose("", { code: true, codeBlockReady: true }), property),
    `13px ${property("--mono")}`,
  );
  assert.equal(
    glyphFont(prose("t-cmd", { code: false, codeBlockReady: false }), property),
    `${18 * 0.86}px ${property("--code-block-fallback")}`,
  );
});
