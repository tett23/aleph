import assert from "node:assert/strict";
import test from "node:test";
import { IMAGE_KINDS, TEXT_KINDS } from "../workspace.ts";
import { sheetOpenWith } from "./open-with.ts";

test("ADR 0236 I1, I13: the sheet window opens every text kind in the Canvas editor, csv and tsv in the table, alone or among chapters", () => {
  for (const kind of TEXT_KINDS) assert.equal(sheetOpenWith(kind), kind === "csv" || kind === "tsv" ? "table" : "canvas", kind);
  for (const kind of IMAGE_KINDS) assert.equal(sheetOpenWith(kind), "image", kind);
  assert.equal(sheetOpenWith("pdf"), "pdf");
});
