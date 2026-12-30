import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { diagFixture } from "./diag/mount-fixture.ts";

let fixture: Awaited<ReturnType<typeof diagFixture>>;
before(async () => { fixture = await diagFixture(); });
after(() => fixture.close());

// The right sidebar follows the sheet that the preview shows (docs/adr/0087): a press on a button of the
// preview selects its pane, which holds no sheet.
test("a press in the preview keeps the project's style panel and its draft", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  fixture.missing("/style");
  const a = fixture.mount(["/style"]);
  a.open("/style/a.gm", "/style");
  a.showPreview();
  a.selectPane(0);
  const drawn = await a.stylePanel();
  drawn.onchange!({ target: { matches: (s: string) => s === "[data-key]", dataset: { key: "font-size" }, value: "13pt" } });
  assert.match(drawn.innerHTML, /13pt/);
  a.selectPane(1);
  assert.match((await a.stylePanel()).innerHTML, /13pt/);
  a.selectPane(0);
  assert.match((await a.stylePanel()).innerHTML, /13pt/, "the draft is still there back on the sheet");
});
