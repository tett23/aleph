import { after, before, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { diagFixture } from "./mount-fixture.ts";
import { addedErrorHtml, diagItemHtml } from "./item.ts";
import { parseDiagnostics } from "./parse.ts";

// The names of the elements and attributes in the HTML, read with a small tag reader (as in xhtml.test.ts).
const names = (html: string) =>
  [...html.matchAll(/<([a-zA-Z][\w:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g)]
    .flatMap((m) => [`<${m[1]}>`, ...[...m[2].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g)].map((a) => `@${a[1]}`)])
    .sort();

const icon = (name: string, size: number) => `<svg data-icon="${name}" width="${size}"></svg>`;
const html = (x: unknown) => {
  const items = parseDiagnostics(JSON.stringify([x])).items;
  return items.map((d, i) => diagItemHtml(d, i, icon) + addedErrorHtml(d)).join("");
};

const harmless = {
  code: "G0", severity: "error", message: "m", span: { file: "a.gm", line: 1, column: 1 },
  facts: { k: "v" }, related: [{ message: "r", span: { file: "b.gm", line: 2, column: 1 } }],
};
const harmlessNoSpan = { ...harmless, span: undefined, related: [{ message: "r" }] };

test("ADR 0208 I2: values with <, > and \" do not add elements or attributes to the panel and the assistant", () => {
  const evil = {
    code: '"><b x="1">', severity: 'x" onmouseover="y', message: "<img src=x onerror=y>",
    span: { file: '"><i>', line: 1, column: 1 }, facts: { '"><u>': '<s onclick="z">' },
    related: [{ message: '"><em>', span: { file: "<q>", line: 2, column: 1 } }],
  };
  assert.deepEqual(names(html(evil)), names(html(harmless)));
  assert.doesNotMatch(html(evil), /onmouseover|<b |<img|<s |<em>/);
});

test("ADR 0208 I2: a line that is markup takes the span away, and no b element appears", () => {
  const h = html({ ...harmless, span: { file: "a.gm", line: "<b>1</b>", column: 1 }, related: [{ message: "r", span: { file: "b.gm", line: "<b>2</b>", column: 1 } }] });
  assert.doesNotMatch(h, /<b>/);
  assert.deepEqual(names(h), names(html(harmlessNoSpan)));
});

test("ADR 0208 I2: values that are not strings do not throw and add nothing", () => {
  const odd = { ...harmless, code: 7, message: { a: 1 }, facts: { k: "v", n: 3, z: null }, related: [{ message: null, span: { file: "b.gm", line: 2, column: 1 } }] };
  assert.doesNotThrow(() => html(odd));
  assert.deepEqual(names(html(odd)), names(html(harmless)));
});

let fixture: Awaited<ReturnType<typeof diagFixture>>;
before(async () => { fixture = await diagFixture(); });
after(() => fixture.close());

const missingFont = (code = "G08002") => ({ code, severity: "error", message: "フォントのファイルがありません", span: { file: "style.toml", line: 1, column: 1 } });
const warning = (line: number) => ({ code: "G1", severity: "warning", message: `w${line}`, span: { file: "a.gm", line, column: 1 } });

/** An Aleph with one sheet of each project open, its first lint done. */
const opened = async (t: TestContext, ...projects: string[]) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const aleph = fixture.mount(projects);
  for (const p of projects) aleph.open(`${p}/a.gm`, p);
  await fixture.settle();
  return {
    ...aleph,
    /** The time after a save, and what it starts. */
    wait: async (ms = 2500) => { t.mock.timers.tick(ms); await fixture.settle(); },
    /** A run of preflight asked in the status bar, answered with these diagnostics. */
    preflight: async (project: string, items: unknown[] | string) => {
      aleph.press();
      await fixture.settle();
      await fixture.answer(project, items);
    },
  };
};

test("ADR 0350 I1, I5, I6: opening a project runs lint once and leaves preflight not run", async (t) => {
  const a = await opened(t, "/open");
  await a.wait();
  assert.deepEqual(fixture.runs("/open"), ["lint"]);
  assert.deepEqual(a.status(), { text: "○ preflight 未実行", cls: "chk" });
});

test("ADR 0350 I1, I3, I6: saving without a result runs lint once, 2.5 s later, and stays not run", async (t) => {
  for (const ext of ["gm", "emet", "toml", "json"]) {
    const p = `/save-${ext}`;
    const a = await opened(t, p);
    a.open(`${p}/b.${ext}`, p);
    a.save(`${p}/b.${ext}`, "1");
    await a.wait(2499);
    assert.deepEqual(fixture.runs(p), ["lint"]);
    await a.wait(1);
    assert.deepEqual(fixture.runs(p), ["lint", "lint"]);
    assert.equal(a.status().text, "○ preflight 未実行");
    t.mock.timers.reset();
  }
});

test("ADR 0350 I3, I5: a clean result becomes stale, not green, when a .toml is saved", async (t) => {
  const a = await opened(t, "/clean");
  a.open("/clean/style.toml", "/clean");
  await a.preflight("/clean", []);
  assert.deepEqual(a.status(), { text: "● preflight", cls: "chk ok" });
  const drawn = a.refreshed();
  a.save("/clean/style.toml", "x");
  assert.deepEqual(a.status(), { text: "● preflight（古い）", cls: "chk" });
  assert.ok(a.refreshed() > drawn, "the status bar is drawn again");
});

test("ADR 0350 I3: a save during the run makes its result stale from the start", async (t) => {
  const a = await opened(t, "/during");
  a.press();
  await fixture.settle();
  assert.deepEqual(a.status(), { text: "● preflight…", cls: "chk running" });
  a.save("/during/a.gm", "x");
  await fixture.answer("/during", [warning(1)]);
  assert.deepEqual(a.status(), { text: "● preflight 1（古い）", cls: "chk" });
});

test("ADR 0350 I1, I3, I6: a sheet that takes in an outside change runs lint once and makes the result stale", async (t) => {
  const a = await opened(t, "/outside");
  await a.preflight("/outside", []);
  // what app/watchmount.ts dispatches for a sheet without an editor
  a.edit("/outside/a.gm", "disk");
  assert.equal(a.status().text, "● preflight", "an unsaved edit is not a change on disk");
  a.save("/outside/a.gm", "disk");
  await a.wait();
  assert.deepEqual(fixture.runs("/outside"), ["lint", "preflight", "lint"]);
  assert.equal(a.status().text, "● preflight（古い）");
});

test("ADR 0350 I1, I3: a sheet that is not open, a .md and an unchanged save leave the result fresh", async (t) => {
  const a = await opened(t, "/other");
  a.open("/other/note.md", "/other");
  await a.preflight("/other", []);
  a.save("/other/closed.gm", "x");
  a.save("/other/note.md", "x");
  a.save("/other/a.gm", "");
  await a.wait();
  assert.deepEqual(fixture.runs("/other"), ["lint", "preflight"]);
  assert.equal(a.status().text, "● preflight");
});

test("ADR 0350 I3: saving one of two books leaves the other's result fresh", async (t) => {
  const a = await opened(t, "/one", "/two");
  await a.preflight("/two", []);
  a.save("/one/a.gm", "x");
  assert.equal(a.status().text, "● preflight");
  a.save("/two/a.gm", "x");
  assert.equal(a.status().text, "● preflight（古い）");
});

test("ADR 0350 I4: a stale result keeps its diagnostics until the next one", async (t) => {
  const a = await opened(t, "/keep");
  await a.preflight("/keep", [warning(1), warning(2), warning(3)]);
  const kept = () => fixture.diag.golemResults("/keep").find((r) => r.kind === "preflight");
  const fresh = kept();
  assert.equal(fresh?.items.length, 3);
  assert.equal(fresh?.stale, false);
  a.save("/keep/a.gm", "x");
  assert.deepEqual(kept(), { ...fresh, stale: true });
  a.press();
  await fixture.settle();
  assert.deepEqual(kept()?.items, fresh?.items, "also while the next run goes");
  await fixture.answer("/keep", [warning(1)]);
  assert.equal(kept()?.items.length, 1);
  assert.equal(kept()?.stale, false);
});

test("ADR 0350 I2: pressing the status item opens the panel and runs preflight only without a fresh result", async (t) => {
  const a = await opened(t, "/press");
  const count = () => fixture.runs("/press").filter((k) => k === "preflight").length;
  a.press();
  await fixture.settle();
  assert.equal(count(), 1);
  a.press();
  await fixture.settle();
  assert.equal(count(), 1, "a run goes on");
  await fixture.answer("/press", []);
  a.press();
  await fixture.settle();
  assert.equal(count(), 1, "the result is fresh");
  a.save("/press/a.gm", "x");
  a.press();
  await fixture.settle();
  assert.equal(count(), 2, "the result was stale");
  assert.equal(a.panels(), 4);
  await fixture.answer("/press", []);
});

test("ADR 0350 I2, I5: a run that failed says so in red, also when stale, and runs again when pressed", async (t) => {
  const a = await opened(t, "/failed");
  await a.preflight("/failed", "golem: broken");
  assert.deepEqual(a.status(), { text: "● preflight 実行できません", cls: "chk ng" });
  a.save("/failed/a.gm", "x");
  assert.deepEqual(a.status(), { text: "● preflight 実行できません", cls: "chk ng" });
  await a.preflight("/failed", []);
  assert.equal(a.status().text, "● preflight");
  assert.equal(fixture.runs("/failed").filter((k) => k === "preflight").length, 2);
});

// ADR 0350: the diagnostics panel reads a stale result, and runs again only when asked
test("the diagnostics panel shows a stale result with a note and runs preflight again from its button", async (t) => {
  const a = await opened(t, "/panel");
  const el = a.drawPanel();
  el.click("kind", "preflight");
  await fixture.settle();
  await fixture.answer("/panel", [warning(1)]);
  el.click("kind", "preflight");
  assert.doesNotMatch(el.innerHTML, /この後に保存した変更は検査していません/);
  a.save("/panel/a.gm", "x");
  el.click("kind", "preflight");
  await fixture.settle();
  assert.match(el.innerHTML, /に実行 · 1 件 · この後に保存した変更は検査していません/);
  assert.deepEqual(fixture.runs("/panel"), ["lint", "preflight"]);
  el.click("run");
  await fixture.settle();
  assert.deepEqual(fixture.runs("/panel"), ["lint", "preflight", "preflight"]);
  await fixture.answer("/panel", []);
});

test("ADR 0350 I1, I3, I6: a replace runs lint once in each project it changed and makes only their results stale", async (t) => {
  const a = await opened(t, "/rep-a", "/rep-b", "/rep-c");
  for (const p of ["/rep-a", "/rep-b", "/rep-c"]) {
    a.focus(p);
    await a.preflight(p, []);
  }
  // a save waits: the replace takes its place
  a.save("/rep-a/a.gm", "x");
  await a.replace([
    { path: "/rep-a/closed.gm", replaced: 1, skipped: 0 },
    { path: "/rep-b/closed.toml", replaced: 1, skipped: 0 },
    { path: "/rep-c/closed.md", replaced: 1, skipped: 0 },
    { path: "/rep-c/closed.gm", replaced: 0, skipped: 1 },
  ]);
  await a.wait();
  const of = (p: string) => { a.focus(p); return [a.status().text, fixture.runs(p)]; };
  assert.deepEqual(of("/rep-a"), ["● preflight（古い）", ["lint", "preflight", "lint"]]);
  assert.deepEqual(of("/rep-b"), ["● preflight（古い）", ["lint", "preflight", "lint"]]);
  assert.deepEqual(of("/rep-c"), ["● preflight", ["lint", "preflight"]]);
});

const copies: { name: string; kept: unknown[] | string | null; source?: string; runs: string[]; status: string }[] = [
  { name: "a check row, the missing font in the result too", kept: [missingFont()], source: "check", runs: ["lint", "preflight", "check"], status: "● preflight" },
  { name: "the right sidebar, the missing font (G03010) in the result", kept: [missingFont("G03010")], runs: ["lint", "preflight"], status: "● preflight" },
  { name: "the right sidebar, no missing font in the result", kept: [], runs: ["lint"], status: "● preflight（古い）" },
  { name: "a preflight that could not run", kept: "broken", runs: ["lint"], status: "● preflight 実行できません" },
  { name: "a check row, preflight never run", kept: null, source: "check", runs: ["lint", "check"], status: "○ preflight 未実行" },
];
for (const [i, c] of copies.entries())
  test(`ADR 0350 I3, I5, I6, I7: copying one font from ${c.name}`, async (t) => {
    const p = `/copy-${i}`;
    const a = await opened(t, p);
    if (c.kept !== null) await a.preflight(p, c.kept);
    const before = fixture.runs(p).length;
    fixture.missing(p);
    a.copyFonts(p, c.source);
    await fixture.settle();
    if (c.runs.includes("preflight")) await fixture.answer(p, []);
    assert.deepEqual(fixture.runs(p).slice(before), c.runs);
    assert.equal(a.status().text, c.status);
  });

test("ADR 0350 I3, I7: a copy during preflight waits for its result, then runs it once more for its missing font", async (t) => {
  const a = await opened(t, "/copy-during");
  a.press();
  await fixture.settle();
  fixture.missing("/copy-during");
  a.copyFonts("/copy-during");
  await fixture.settle();
  assert.deepEqual(fixture.runs("/copy-during"), ["lint", "preflight", "lint"]);
  await fixture.answer("/copy-during", [missingFont()]);
  assert.deepEqual(fixture.runs("/copy-during"), ["lint", "preflight", "lint", "preflight"]);
  await fixture.answer("/copy-during", []);
  assert.equal(a.status().text, "● preflight");
  assert.equal(fixture.runs("/copy-during").length, 4);
});

test("ADR 0350 I3, I7: a copy during preflight whose result has no missing font leaves it stale", async (t) => {
  const a = await opened(t, "/copy-during-clean");
  a.press();
  await fixture.settle();
  fixture.missing("/copy-during-clean");
  a.copyFonts("/copy-during-clean");
  await fixture.settle();
  await fixture.answer("/copy-during-clean", []);
  assert.deepEqual(fixture.runs("/copy-during-clean"), ["lint", "preflight", "lint"]);
  assert.equal(a.status().text, "● preflight（古い）");
});

test("ADR 0350 I3, I6, I7: a copy of nothing from a preflight row runs nothing and leaves the result fresh", async (t) => {
  const a = await opened(t, "/copy-none");
  await a.preflight("/copy-none", [missingFont()]);
  a.copyFonts("/copy-none", "preflight");
  await fixture.settle();
  assert.deepEqual(fixture.runs("/copy-none"), ["lint", "preflight"]);
  assert.equal(a.status().text, "● preflight 1");
});
