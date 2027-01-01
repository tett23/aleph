// The waits of the build and of the galley PDF (docs/adr/0354), in the notifications and the status bar, with the
// notifications drawn into stand-ins; and A2, which takes the real clock and a golem that answers after 1.5 s.
import assert from "node:assert/strict";
import test, { after, afterEach, before } from "node:test";
import type { Note, Notifications } from "../notify.ts";
import { createNotifications } from "../notify.ts";
import { handClock } from "../waiting-fixture.ts";
import { fakeNode, markOf, settled, startViews, wait, type FakeNode, type Views } from "./view-fixture.ts";

let views: Views;
let notices: { notifications: () => Notifications; notify: (o: unknown) => void };
before(async () => {
  views = await startViews();
  notices = await views.load("/app/ui/notices.ts") as typeof notices;
});
after(() => views.close());
afterEach(() => { views.state.golem = null; });

type Out = { code: number; stdout: string; stderr: string };
const OK: Out = { code: 0, stdout: "", stderr: "[]" };
type Marked = FakeNode & { mark: { seen: () => string | null; read: () => string; writes: number } };
const page = () => (globalThis as unknown as { document: { body: FakeNode; querySelector: (s: string) => unknown } }).document;
/** The notifications on the screen, as they are seen, and their elements. */
const toasts = () => (page().body.children.find((one) => one.className === "toasts")?.children ?? []).filter((one) => /\bnt\b/.test(one.className)) as Marked[];
const seen = () => toasts().map((one) => one.mark.seen() ?? "");
const live = (): Note[] => notices.notifications().shown().notes;
/** Lets every promise that can go on do so. */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((next) => setImmediate(next)); };

/** A project's sheet with the build on it: golem waits for `end`, and `clock` moves the waits. */
const openBuild = async (project: string, clock = handClock()) => {
  for (const { id } of live()) notices.notifications().dismiss(id);
  notices.notifications().clearHistory();
  notices.notifications().seen();
  let end: { ok: (out: Out) => void; no: (reason: string) => void } | null = null;
  views.state.golem = () => new Promise<Out>((ok, no) => { end = { ok, no }; });
  const doc = { path: `${project}/a.gm`, project, kind: "gm", workspace: "/", text: "", saved: "" };
  const s = { open: [doc], focus: 0, pane: 0, followed: 1, workspace: "/", panes: [{ active: 0, tabs: [{ id: 1, open: [doc], focus: 0, plot: null }] }] };
  const refreshed: string[][] = [];
  const ctx = {
    config: {}, store: { get: () => s }, commands: [] as { id: string; run: () => void }[], status: [] as ((s: unknown) => string)[], statusActions: {}, sidebar: {},
    toast() {}, notify: notices.notify, refresh: (what: string[]) => void refreshed.push(what),
  };
  const { mountProjectBuild } = await views.load("/app/projectbuildmount.ts");
  mountProjectBuild(ctx, clock.clock);
  return {
    ...clock, refreshed,
    /** The item of the status bar: its class, and what is seen. */
    status: () => {
      const html = ctx.status[0](s);
      const node = fakeNode() as Marked;
      node.innerHTML = html;
      return { cls: /class="([^"]*)"/.exec(html)?.[1] ?? "", text: node.mark.seen() };
    },
    build: async () => { ctx.commands.find(({ id }) => id === "project.build")!.run(); await settle(); },
    end: async (out: Out = OK) => { end!.ok(out); await settle(); },
    refuse: async (reason: string) => { end!.no(reason); await settle(); },
  };
};

test("ADR 0354 I1, I2, I5, I9: a long build has one notification, whose place its result takes", async () => {
  const b = await openBuild("/one");
  await b.build();
  b.to(500);
  assert.deepEqual(seen(), []);
  assert.deepEqual(b.status(), { cls: "", text: null });
  b.to(501);
  assert.deepEqual(seen(), ["ビルドしています…"]);
  assert.deepEqual(b.status(), { cls: "chk wait-mark", text: "build" });
  b.to(12_000);
  assert.deepEqual(seen(), ["ビルドしています…　12 秒"]);
  assert.deepEqual(b.status(), { cls: "chk wait-mark", text: "build　12 秒" });
  assert.deepEqual(notices.notifications().history(), []);
  assert.equal(notices.notifications().unseen().count, 0);
  await b.end();
  assert.equal(seen().length, 1);
  assert.match(seen()[0], /^ビルドしました/);
  assert.match(b.status().text!, /^● build [\d.]+ 秒$/);
  assert.equal(notices.notifications().history().length, 1);
  assert.equal(b.waiting(), 0);
});

test("ADR 0354 I1: a build of 499 ms leaves the last result in the status bar until its own, and shows no mark", async () => {
  const b = await openBuild("/short");
  await b.build();
  await b.end({ code: 1, stdout: "", stderr: "x" });
  assert.equal(b.status().cls, "chk ng");
  await b.build();
  b.to(499);
  assert.equal(b.status().cls, "chk ng");
  assert.ok(live().every((n) => !n.wait));
  await b.end();
  b.to(60_000);
  assert.equal(b.status().cls, "chk ok");
  assert.ok(live().every((n) => !n.wait));
});

test("ADR 0354 I7: while the seconds go on, the notification and the status bar write nothing else", async () => {
  const b = await openBuild("/ticks");
  let bottom = 0;
  notices.notifications().subscribe(() => bottom++);
  await b.build();
  b.to(501);
  const item = fakeNode() as Marked;
  item.innerHTML = `<span><span data-wait-seconds></span></span>`;
  const before = page().querySelector;
  page().querySelector = (selector) => (selector === '.status-bar [data-status="build"]' ? item : null);
  const [toast] = toasts();
  const [writes, draws, statuses] = [toast.mark.writes, bottom, b.refreshed.length];
  b.to(9000);
  page().querySelector = before;
  assert.equal(toasts()[0], toast);
  assert.equal(toast.mark.seen(), "ビルドしています…　9 秒");
  assert.match(toast.innerHTML, /<span data-wait-seconds aria-hidden="true">/);
  assert.deepEqual([toast.mark.writes, bottom, b.refreshed.length], [writes, draws, statuses]);
  assert.equal((item as unknown as { querySelector: (s: string) => { textContent: string } }).querySelector("[data-wait-seconds]").textContent, "　9 秒");
  await b.end();
});

test("ADR 0354 I2, I5, I7: a build behind another use of build/ says that it waits, then that it builds", async () => {
  const b = await openBuild("/queued");
  const { withBuildDir } = await views.load("/app/buildlock.ts");
  let free = () => {};
  void withBuildDir("/queued", () => new Promise<void>((done) => { free = done; }));
  await b.build();
  b.to(3400);
  assert.deepEqual(seen(), ["ほかの組版が終わるのを待っています…　3 秒"]);
  free();
  await settle();
  assert.deepEqual(seen(), ["ビルドしています…　3 秒"]);
  await b.end();
});

test("ADR 0354 I9: a build whose notification is closed at 3 seconds runs on, and only its result comes", async () => {
  const b = await openBuild("/closed");
  await b.build();
  b.to(3000);
  notices.notifications().dismissByUser(live()[0].id);
  assert.deepEqual(seen(), []);
  b.to(12_000);
  assert.deepEqual(seen(), []);
  assert.equal(b.status().text, "build　12 秒", "the status bar still tells of it");
  await b.end();
  assert.equal(seen().length, 1);
  assert.match(seen()[0], /^ビルドしました/);
  // and the next build has a notification again
  await b.build();
  b.to(13_000);
  assert.deepEqual(live().map((n) => n.message), ["ビルドしています…"]);
  await b.end();
});

for (const [name, project, fail] of [
  ["fails", "/fails", (b: Awaited<ReturnType<typeof openBuild>>) => b.end({ code: 1, stdout: "", stderr: "x" })],
  ["cannot start", "/unstarted", (b: Awaited<ReturnType<typeof openBuild>>) => b.refuse("golem がありません")],
] as const) {
  test(`ADR 0354 I3, I9: a build whose golem ${name} at 12 seconds leaves the failure in place of the mark`, async () => {
    const b = await openBuild(project);
    await b.build();
    b.to(12_000);
    await fail(b);
    assert.equal(live().length, 1);
    assert.deepEqual([live()[0].level, live()[0].wait], ["error", null]);
    assert.equal(b.status().cls, "chk ng");
    b.to(60_000);
    assert.equal(live().filter((n) => n.wait).length, 0);
  });
}

test("ADR 0354 I1, I2: a build asked for during another counts from its own start", async () => {
  const b = await openBuild("/again");
  await b.build();
  b.to(5000);
  await b.build();
  assert.deepEqual(seen(), ["ビルドしています…　5 秒"]);
  await b.end();
  b.to(5500);
  assert.ok(live().every((n) => !n.wait));
  b.to(6000);
  assert.deepEqual(live().map((n) => n.wait), [{ text: "ビルドしています…", seconds: 1 }]);
  await b.end();
});

test("ADR 0354 I9: a wait stays without a time limit, takes the place of a failure, and leaves no trace of itself", () => {
  const { clock, to } = handClock();
  const notes = createNotifications(clock);
  notes.notify({ key: "build:/p", message: "ビルドできませんでした", level: "error", sticky: true });
  const mark = (seconds: number | null) => notes.notify({ key: "build:/p", message: "ビルドしています…", wait: { text: "ビルドしています…", seconds } });
  mark(null);
  to(60_000);
  assert.deepEqual(notes.shown().notes.map((n) => n.message), ["ビルドしています…"]);
  assert.deepEqual(notes.history(), []);
  notes.endWait("build:/p");
  assert.deepEqual(notes.shown().notes, []);
  // one closed by the user is not left in the way of the next
  const first = mark(1);
  notes.dismissByUser(first.id);
  mark(2);
  assert.deepEqual(notes.shown().notes, []);
  // nor does it come again once the history is cleared
  notes.clearHistory();
  mark(3);
  assert.deepEqual(notes.shown().notes, []);
  notes.endWait("build:/p");
  mark(null);
  assert.equal(notes.shown().notes.length, 1);
  notes.endWait("another");
  assert.equal(notes.shown().notes.length, 1);
});

/** Presses 「書き出す」 in the dialog of the galley PDF. */
const exportGalley = (book: Awaited<ReturnType<Views["openBook"]>>) => {
  book.click("act", "galley-pdf");
  const dialog = page().body.children.filter((one) => one.className === "dim").at(-1)!;
  dialog.onclick!({ target: { closest: () => ({ dataset: { act: "export" } }) } });
};

const later = (ms: number, out: Out = OK) => async () => { await wait(ms); return out; };
const clearNotices = () => { for (const { id } of live()) notices.notifications().dismiss(id); };

test("ADR 0354 I3, I5: a galley PDF whose golem cannot start says so in place of its mark", async () => {
  const book = await views.openBook(960);
  book.ctx.notify = notices.notify;
  clearNotices();
  views.state.golem = async () => { await wait(700); throw new Error("golem がありません"); };
  exportGalley(book);
  await wait(600);
  assert.deepEqual(seen(), ["ゲラ PDF を書き出しています…"]);
  await wait(250);
  assert.equal(live().length, 1);
  assert.deepEqual([live()[0].level, live()[0].wait], ["error", null]);
  assert.match(live()[0].message, /^error\[A03024\]: ゲラ PDF を書き出せませんでした[\s\S]*golem がありません/);
  clearNotices();
});

test("ADR 0354 I3, I9: two exports of the galley PDF have a result each", async () => {
  const book = await views.openBook(960);
  book.ctx.notify = notices.notify;
  clearNotices();
  views.state.golem = later(10);
  exportGalley(book);
  exportGalley(book);
  await wait(200);
  assert.deepEqual(live().map((n) => n.message), ["ゲラ PDF を書き出しました", "ゲラ PDF を書き出しました"]);
  clearNotices();
});

// ---- the real clock and a golem that takes 1.5 s ----

test("ADR 0354 A2: composing the pages shows a mark and 1 second before it ends, and none after", async () => {
  const book = await views.openBook(960);
  views.state.golem = later(1500);
  book.click("act", "build");
  await wait(1250);
  assert.equal(markOf(book.body)?.text, "前の版です。組んでいます…　1 秒");
  await wait(250);
  await settled();
  assert.equal(markOf(book.body), null);
  await wait(600);
  assert.equal(markOf(book.body), null);
});

test("ADR 0354 A2: a build shows a mark and 1 second before it ends, and none after", async () => {
  const { waitClock } = await views.load("/app/waiting.ts");
  const b = await openBuild("/slow", { ...handClock(), clock: waitClock });
  views.state.golem = later(1500);
  await b.build();
  await wait(1250);
  assert.deepEqual(seen(), ["ビルドしています…　1 秒"]);
  assert.equal(b.status().text, "build　1 秒");
  await wait(450);
  assert.equal(seen().length, 1);
  assert.match(seen()[0], /^ビルドしました/);
  assert.equal(b.status().cls, "chk ok");
  await wait(600);
  assert.ok(live().every((n) => !n.wait));
  clearNotices();
});

test("ADR 0354 A2: writing the galley PDF shows a mark and 1 second before it ends, and none after", async () => {
  const book = await views.openBook(960);
  book.ctx.notify = notices.notify;
  clearNotices();
  views.state.golem = later(1500);
  exportGalley(book);
  await wait(1250);
  assert.deepEqual(seen(), ["ゲラ PDF を書き出しています…　1 秒"]);
  await wait(450);
  assert.deepEqual(seen(), ["ゲラ PDF を書き出しました"]);
  await wait(600);
  assert.ok(live().every((n) => !n.wait));
  clearNotices();
});
