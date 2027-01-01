import assert from "node:assert/strict";
import test from "node:test";
import type { PagePreviewOutput } from "../api.ts";
import { buildMap, indexOf, rectPt } from "./layout-map-fixture.ts";
import { createSourceMapBuild, readLayout } from "./page-link.ts";

// ADR 0238: Golem 0.1.0-rc4 answers code 2 and "未知のオプションです: --source-map"
test("a Golem that refuses --source-map is asked once, and builds without it from then on", async () => {
  const build = createSourceMapBuild();
  const mapped = { kind: "named-pdf", name: "bunko", sourceMap: true } as PagePreviewOutput;
  const plain = { kind: "named-pdf", name: "bunko", sourceMap: false } as PagePreviewOutput;
  const calls: PagePreviewOutput[] = [];
  const rc4 = async (output: PagePreviewOutput) => {
    calls.push(output);
    return "sourceMap" in output && output.sourceMap
      ? { code: 2, stdout: "", stderr: "未知のオプションです: --source-map\n" }
      : { code: 0, stdout: "", stderr: "" };
  };
  assert.equal((await build("/rc4/golem", mapped, rc4)).code, 0);
  assert.equal((await build("/rc4/golem", mapped, rc4)).code, 0);
  assert.deepEqual(calls, [mapped, plain, plain]);
  // a failure of the manuscript is not taken for a refusal
  const main = async (output: PagePreviewOutput) => { calls.push(output); return { code: 1, stdout: "", stderr: "a.gm:1:1: エラー" }; };
  calls.length = 0;
  assert.equal((await build("/main/golem", mapped, main)).code, 1);
  assert.deepEqual(calls, [mapped]);
  // the font check reports the refusal as an error; another error is passed on
  const checked = async (output: PagePreviewOutput) => {
    calls.push(output);
    if ("sourceMap" in output && output.sourceMap) throw new Error("Golem のフォントの計画を読み取れませんでした（未知のオプションです: --source-map）");
    throw new Error("この Golem はフォントの検査に対応していません");
  };
  calls.length = 0;
  await assert.rejects(build("/checked/golem", mapped, checked), /フォントの検査に対応していません/);
  await assert.rejects(build("/checked/golem", mapped, checked), /フォントの検査に対応していません/);
  assert.deepEqual(calls, [mapped, plain, plain]);
  // --galley always writes layout-map.json and rejects --source-map
  calls.length = 0;
  assert.equal((await build("/head/golem", { kind: "galley" }, async (output) => {
    calls.push(output);
    return { code: 0, stdout: "", stderr: "" };
  })).code, 0);
  assert.deepEqual(calls, [{ kind: "galley" }]);
});

// ADR 0238, ADR 0352
test("the layout map is opened by the PDF, and a refused or absent one leaves the page starts", async () => {
  const map = indexOf(buildMap({ "a.gm": "甲" }, [{ runs: [{ file: "a.gm", from: 0, to: 1, rect: rectPt(1, 1, 2, 2) }] }]));
  const read: string[] = [];
  const files = (open: () => Promise<typeof map | null>, pages?: string) => ({
    text: async (path: string) => { read.push(path); if (pages) return pages; throw new Error("no file"); },
    open: async (pdf: string) => { read.push(pdf); return open(); },
  });
  const pages = JSON.stringify([{ page: 1, file: "a.gm", line: 0, character: 0 }]);
  const starts = [{ page: 1, file: "a.gm", line: 0, character: 0 }];
  assert.deepEqual(await readLayout("/p/build/pdf/book.pdf", files(async () => map, pages)), { map, pagesJson: starts });
  assert.deepEqual(read.sort(), ["/p/build/pdf/book.pdf", "/p/build/pdf/pages.json"]);
  assert.deepEqual(await readLayout("/p/build/pdf/book.pdf", files(async () => null, pages)), { map: null, pagesJson: starts });
  assert.deepEqual(await readLayout("/p/build/pdf/book.pdf", files(async () => { throw new Error("範囲の外"); }, pages)), { map: null, pagesJson: starts });
  assert.deepEqual(await readLayout("/p/build/pdf/book.pdf", files(async () => null)), { map: null, pagesJson: [] });
});
