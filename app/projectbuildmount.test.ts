import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { Command } from "./commands.ts";
import type { Ctx } from "./ctx.ts";
import type { Doc, State, Tab } from "./store.ts";
import { fakeElement, outputFixture, settle } from "./preview/output-fixture.ts";

let fixture: Awaited<ReturnType<typeof outputFixture>>;
let mountProjectBuild: (ctx: Ctx) => void;
let drawPublicationOutput: typeof import("./preview/publication-view.ts").drawPublicationOutput;
before(async () => {
  fixture = await outputFixture();
  ({ mountProjectBuild } = await fixture.load("/app/projectbuildmount.ts") as typeof import("./projectbuildmount.ts"));
  ({ drawPublicationOutput } = await fixture.load("/app/preview/publication-view.ts") as typeof import("./preview/publication-view.ts"));
});
after(() => fixture.close());

const sheet = (project: string | null) => ({ path: "/w/book/a.gm", project, kind: "gm" }) as Doc;
const tab = (id: number, more: Partial<Tab>): Tab => ({ id, open: [], focus: 0, plot: null, preview: false, diff: false, ...more });

/** The state with these tabs in one pane, the last one selected. */
const state = (tabs: Tab[], followed: number | null): State => {
  const selected = tabs.at(-1);
  return {
    open: selected?.open ?? [], focus: 0, plot: selected?.plot ?? null, followed,
    pane: 0, panes: [{ active: Math.max(0, tabs.length - 1), tabs }],
  } as unknown as State;
};

const inProject = tab(1, { open: [sheet("/w/book")] });
const preview = tab(2, { preview: true });

/** The context after the project's build is mounted on it. */
const mounted = (s: State) => {
  const ctx = {
    config: {}, store: { get: () => s }, commands: [] as Command[], status: [], statusActions: {}, toast() {}, notify() {},
  } as unknown as Ctx;
  mountProjectBuild(ctx);
  return ctx;
};

const IDS = ["project.build", "project.reviewOutputFonts", "project.buildOptions"];
const usable = (s: State) => {
  const { commands } = mounted(s);
  return IDS.filter((id) => commands.find((c) => c.id === id)!.when(s));
};

const cases: [string, State, string[]][] = [
  ["no tab", state([], null), []],
  ["a sheet of a project selected", state([inProject], 1), IDS],
  ["a sheet outside a project selected", state([tab(1, { open: [sheet(null)] })], 1), []],
  ["the preview tab selected, a sheet of a project followed", state([inProject, preview], 1), IDS],
  ["the preview tab selected, no tab followed", state([preview], null), []],
  ["a plot selected, a sheet of a project followed", state([inProject, tab(3, { plot: "/w/book" })], 1), IDS],
];
for (const [name, s, expected] of cases) {
  test(`ADR 0344 I1: the build commands with ${name}`, () => assert.deepEqual(usable(s), expected));
}

const refused = async (project: string, reason: string) => {
  const head = fakeElement();
  const body = fakeElement();
  const s = state([tab(1, { open: [sheet(project)] }), preview], 1);
  void drawPublicationOutput(
    head as unknown as HTMLElement, body as unknown as HTMLElement, mounted(s), project, false, async () => {}, () => {},
  );
  await settle();
  await fixture.refuse("build", project, reason);
  return body.innerHTML;
};

test("ADR 0344 I2: a refusal by the font check offers 出力フォントを確認… while the preview tab is selected", async () => {
  const html = await refused("/w/fonts", "許可がありません。「出力フォントを確認…」で確かめてください");
  assert.match(html, /許可がありません/);
  assert.match(html, /<button[^>]*data-pub-review-fonts/);
});

test("ADR 0344 I2: another failure offers no 出力フォントを確認…", async () => {
  const html = await refused("/w/other", "組めませんでした");
  assert.match(html, /組めませんでした/);
  assert.doesNotMatch(html, /data-pub-review-fonts/);
});
