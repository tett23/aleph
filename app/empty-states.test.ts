import assert from "node:assert/strict";
import { test } from "node:test";
import { historyEmptyText, plotTableEmptyText, searchEmptyText } from "./empty-states.ts";

test("ADR 0279 I1: the history says there is no commit only when it has none", () => {
  assert.equal(historyEmptyText(0), "コミットはまだありません");
  assert.equal(historyEmptyText(1), null);
  assert.equal(historyEmptyText(20), null);
});

test("ADR 0279 I2: the plot table has an empty state only when no row is left", () => {
  assert.equal(plotTableEmptyText({ total: 1, shown: 1, filter: null }), null);
  assert.equal(plotTableEmptyText({ total: 3, shown: 1, filter: "A" }), null);
  assert.notEqual(plotTableEmptyText({ total: 0, shown: 0, filter: null }), null);
  assert.notEqual(plotTableEmptyText({ total: 3, shown: 0, filter: "A" }), null);
});

test("ADR 0279 I2, I3: a plot without scenes says so, with or without a filter", () => {
  const none = "シーンはまだありません。下の「シーンを足す」で足します";
  assert.equal(plotTableEmptyText({ total: 0, shown: 0, filter: null }), none);
  assert.equal(plotTableEmptyText({ total: 0, shown: 0, filter: "A" }), none);
});

test("ADR 0279 I2, I4: a filter that leaves no scene names the subplot and how to clear it", () => {
  const text = plotTableEmptyText({ total: 3, shown: 0, filter: "A" });
  assert.equal(text, "サブプロット「A」のシーンはありません。「すべて」で絞り込みを外します");
  assert.ok(!text!.startsWith("シーンはまだありません"));
});

test("ADR 0279 I5: a search with a term says no match only when nothing matched", () => {
  assert.equal(searchEmptyText("x", 0), "一致する箇所はありません");
  assert.equal(searchEmptyText("x", 1), null);
});

test("ADR 0279 I6: an empty search term asks for one, whatever the count", () => {
  assert.equal(searchEmptyText("", 0), "検索語を入れてください");
  assert.equal(searchEmptyText("", 3), "検索語を入れてください");
});
