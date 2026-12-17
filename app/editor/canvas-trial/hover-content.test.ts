import assert from "node:assert/strict";
import test from "node:test";
import { hoverHtml, pressedDefinition } from "./hover-content.ts";
import type { SymbolHover } from "../types.ts";

const found: SymbolHover = {
  text: "pairs :: String -> List (String, String)",
  definitions: [
    { path: "/p/fn/lib.emet", line: 17, character: 4, label: "fn/lib.emet:18" },
    { path: "/p/fn/other.emet", line: 2, character: 0, label: "fn/other.emet:3" },
  ],
  excerpt: { lines: ["pairs :: String -> List (String, String)", "pairs <x> = y"], truncated: true },
};

// ADR 0277
test("a hover has the LSP's text above and the rows of the definitions below, the excerpt after the first", () => {
  assert.equal(hoverHtml("a < b"), '<div class="hover">a &lt; b</div>');
  const html = hoverHtml(found);
  assert.ok(html.startsWith('<div class="hover">pairs :: String -&gt; List (String, String)</div><div class="hover-definitions"'));
  const first = html.indexOf('data-definition="0"');
  const excerpt = html.indexOf('<pre class="hover-excerpt">');
  const second = html.indexOf('data-definition="1"');
  assert.ok(first < excerpt && excerpt < second);
  assert.ok(html.includes("pairs &lt;x&gt; = y\n…</pre>"));
  // without a text, or without the excerpt
  assert.ok(hoverHtml({ ...found, text: null, excerpt: null }).startsWith('<div class="hover-definitions"'));
  assert.ok(!hoverHtml({ ...found, excerpt: null }).includes("hover-excerpt"));
});

// ADR 0277
test("a press on a definition's row gives that definition, elsewhere none", () => {
  const row = (index: string | null) => ({ closest: () => (index === null ? null : { dataset: { definition: index } }) }) as unknown as EventTarget;
  assert.deepEqual(pressedDefinition(found, row("1")), found.definitions[1]);
  assert.equal(pressedDefinition(found, row(null)), null);
  assert.equal(pressedDefinition(found, row("9")), null);
  assert.equal(pressedDefinition("text", row("0")), null);
  assert.equal(pressedDefinition(found, null), null);
});

test("ADR 0282 I1, I4, I5: hoverHtml renders highlighted spans, escapes HTML and leaves ellipsis plain", () => {
  const highlighted: SymbolHover = {
    text: "pairs :: String -> List (String, String)",
    highlightedText: [[
      { text: "pairs :: " },
      { text: "String", className: "t-type" },
      { text: " -> List <A&B>" },
    ]],
    definitions: [{ path: "/p/fn/lib.emet", line: 17, character: 4, label: "fn/lib.emet:18" }],
    excerpt: {
      lines: ["pub pairs <x> & y"],
      highlightedLines: [[
        { text: "pub", className: "t-keyword" },
        { text: " pairs <x> & y" },
      ]],
      truncated: true,
    },
  };
  const html = hoverHtml(highlighted);
  assert.ok(html.includes('<div class="hover">pairs :: <span class="t-type">String</span> -&gt; List &lt;A&amp;B&gt;</div>'));
  assert.ok(html.includes('<pre class="hover-excerpt"><span class="t-keyword">pub</span> pairs &lt;x&gt; &amp; y\n…</pre>'));
});
