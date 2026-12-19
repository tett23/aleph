import assert from "node:assert/strict";
import test from "node:test";
import { buildMap, rectPt } from "./layout-map-fixture.ts";
import { sha256Hex } from "./layout-map.ts";
import { createSourceMapBuild, readLayout } from "./page-link.ts";

// ADR 0238: Golem 0.1.0-rc4 answers code 2 and "未知のオプションです: --source-map"
test("a Golem that refuses --source-map is asked once, and builds without it from then on", async () => {
  const build = createSourceMapBuild();
  const calls: string[][] = [];
  const rc4 = async (args: string[]) => {
    calls.push(args);
    return args.includes("--source-map")
      ? { code: 2, stdout: "", stderr: "未知のオプションです: --source-map\n" }
      : { code: 0, stdout: "", stderr: "" };
  };
  assert.equal((await build("/rc4/golem", ["build", "--target", "pdf"], rc4)).code, 0);
  assert.equal((await build("/rc4/golem", ["build", "--target", "pdf"], rc4)).code, 0);
  assert.deepEqual(calls, [["build", "--target", "pdf", "--source-map"], ["build", "--target", "pdf"], ["build", "--target", "pdf"]]);
  // a failure of the manuscript is not taken for a refusal
  const main = async (args: string[]) => { calls.push(args); return { code: 1, stdout: "", stderr: "a.gm:1:1: エラー" }; };
  calls.length = 0;
  assert.equal((await build("/main/golem", ["build"], main)).code, 1);
  assert.deepEqual(calls, [["build", "--source-map"]]);
  // the font check reports the refusal as an error; another error is passed on
  const checked = async (args: string[]) => {
    calls.push(args);
    if (args.includes("--source-map")) throw new Error("Golem のフォントの計画を読み取れませんでした（未知のオプションです: --source-map）");
    throw new Error("この Golem はフォントの検査に対応していません");
  };
  calls.length = 0;
  await assert.rejects(build("/checked/golem", ["build"], checked), /フォントの検査に対応していません/);
  await assert.rejects(build("/checked/golem", ["build"], checked), /フォントの検査に対応していません/);
  assert.deepEqual(calls, [["build", "--source-map"], ["build"], ["build"]]);
  // --galley always writes layout-map.json and rejects --source-map
  calls.length = 0;
  assert.equal((await build("/head/golem", ["build", "--galley", "--format", "json"], async (args) => {
    calls.push(args);
    return { code: 0, stdout: "", stderr: "" };
  })).code, 0);
  assert.deepEqual(calls, [["build", "--galley", "--format", "json"]]);
});

// ADR 0238
test("the layout map is read only with the PDF it names, and an older build has none", async () => {
  const pdf = new TextEncoder().encode("%PDF-1.7");
  const sha = await sha256Hex(pdf);
  const map = buildMap({ "a.gm": "甲" }, [{ runs: [{ file: "a.gm", from: 0, to: 1, rect: rectPt(1, 1, 2, 2) }] }], sha);
  const files = (entries: Record<string, string>) => ({
    text: async (path: string) => { if (path in entries) return entries[path]; throw new Error("no file"); },
    bytes: async () => pdf.buffer as ArrayBuffer,
  });
  const pages = JSON.stringify([{ page: 1, file: "a.gm", line: 0, character: 0 }]);
  assert.deepEqual(await readLayout("/p/build/pdf/book.pdf", files({ "/p/build/pdf/layout-map.json": JSON.stringify(map), "/p/build/pdf/pages.json": pages })),
    { map, pagesJson: [{ page: 1, file: "a.gm", line: 0, character: 0 }] });
  assert.equal((await readLayout("/p/build/pdf/book.pdf", files({ "/p/build/pdf/layout-map.json": JSON.stringify({ ...map, pdfSha256: "0".repeat(64) }) }))).map, null);
  assert.deepEqual(await readLayout("/p/build/pdf/book.pdf", files({})), { map: null, pagesJson: [] });
});
