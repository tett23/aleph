import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("ADR 0236 I1: in the main window, every text kind but csv and tsv opens in the Canvas editor; csv and tsv open in the table", async () => {
  const { TEXT_KINDS } = await import("../workspace.ts");
  const { kindViewsOf } = await import("./table-view.ts");
  const { sheetOpenWith } = await import("./open-with.ts");
  const views = kindViewsOf();
  assert.deepEqual(Object.keys(views).sort(), ["csv", "tsv"]);
  // editorFor gives a kind's own view first, and the Canvas editor to the rest, alone or among chapters
  for (const kind of TEXT_KINDS) assert.equal(kind in views ? "table" : "canvas", sheetOpenWith(kind), kind);
  const host = readFileSync(new URL("./host.ts", import.meta.url), "utf8");
  assert.match(host, /if \(kindView\) return kindView\(el, doc, ctx\);/);
  assert.match(host, /return createCanvasTrial\(el, doc, ctx, charsOf\(doc, ctx\.config\.charsOverride\), \{ outer: scroller \}\);/);
});

test("ADR 0236 I14: panini runs on gm, md and txt only", async () => {
  const { PANINI_KINDS } = await import("../panini.ts");
  const { TEXT_KINDS } = await import("../workspace.ts");
  assert.deepEqual(TEXT_KINDS.filter((kind) => PANINI_KINDS.includes(kind)).sort(), ["gm", "md", "txt"]);
});
