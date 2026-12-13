import { test } from "node:test";
import assert from "node:assert/strict";
import { saveSheets } from "../docs.ts";
import { createStore, type Doc } from "../store.ts";
import { epubLinkAction } from "./epub.ts";

test("ADR 0249 I2: forwards only trusted activations of internal links", () => {
  assert.deepEqual(epubLinkAction(true, "../notes.xhtml#note"), { kind: "follow", href: "../notes.xhtml#note" });
  assert.deepEqual(epubLinkAction(true, "#注"), { kind: "follow", href: "#注" });
  assert.equal(epubLinkAction(false, "../notes.xhtml#note"), null);
  for (const href of [null, "", "https://example.test/a", "java\tscript:foo", "data:text/html,a", "//example.test/a", "/absolute", "\\server\\file"]) {
    assert.equal(epubLinkAction(true, href), null, String(href));
  }
});

test("ADR 0249 I1: an explicit save does not write the EPUB", async () => {
  const store = createStore();
  store.dispatch({ type: "workspace", path: "/w" });
  const book: Doc = {
    path: "/w/book.epub", kind: "epub", text: "", saved: "", project: null, workspace: "/w",
    grid: { chars: 38, lines: 16, vertical: false },
  };
  store.dispatch({ type: "open", docs: [book] });
  const written = await saveSheets({ store, editors: new Map() }, [book.path], { explicit: true }, async () => {
    assert.fail("a read-only book must not be written");
  });
  assert.equal(written.size, 0);
});
