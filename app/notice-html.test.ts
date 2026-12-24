import { test } from "node:test";
import assert from "node:assert/strict";
import { headHtml, noteHtml, showsDismissAll } from "./notice-html.ts";
import type { Note } from "./notify.ts";

const icon = (name: string) => `<i data-icon="${name}"></i>`;
const note = (repeats: number): Note => ({
  id: 1, message: "失敗しました", level: "error", sticky: true, actions: [], key: null, at: 0, repeats, live: true, progress: null, wait: null,
});
const folded = { long: false, open: false };
const edges = (html: string) => html.match(/class="edge"/g)?.length ?? 0;

test("ADR 0224 I8: only a notification given two times or more is drawn stacked, with its count", () => {
  const once = noteHtml(note(1), folded, icon);
  assert.equal(edges(once), 0);
  assert.doesNotMatch(once, /件/);
  const twice = noteHtml(note(2), folded, icon);
  assert.equal(edges(twice), 1);
  assert.match(twice, /<span class="count">2 件<\/span>/);
  const thrice = noteHtml(note(3), folded, icon);
  assert.equal(edges(thrice), 2);
  assert.match(thrice, /<span class="count">3 件<\/span>/);
  // two edges at most
  assert.equal(edges(noteHtml(note(9), folded, icon)), 2);
});

test("ADR 0224 I4: the button to close all is drawn only when two or more are on the screen", () => {
  const shown = (live: number) => ({ notes: Array.from({ length: Math.min(live, 4) }, () => note(1)), more: Math.max(0, live - 4) });
  assert.deepEqual([0, 1, 2, 5].map((k) => showsDismissAll(shown(k))), [false, false, true, true]);
  assert.equal(headHtml(0, false), "");
  assert.doesNotMatch(headHtml(0, false) + headHtml(1, false), /data-dismiss-all/);
  assert.match(headHtml(0, true), /data-dismiss-all/);
  // the count of the others comes left of the button, in the same row
  assert.match(headHtml(1, true), /^<div class="toasts-head"><span class="more" data-more>ほか 1 件の通知<\/span><span class="more dismiss-all" data-dismiss-all>すべて閉じる<\/span><\/div>$/);
});
