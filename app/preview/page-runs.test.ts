import { test } from "node:test";
import assert from "node:assert/strict";
import type { Out } from "../api.ts";
import { createSourceMapBuild } from "./page-link.ts";
import { askPages, createPageTools, drawBoxes, drops, newPageBuild, REPLACED, stopPages, type PageRun, type StoppableTools } from "./page-runs.ts";

type Run = { stop: number; name: string; args: string[]; ended: boolean; end: (out: Out | null) => void };
const ok: Out = { code: 0, stdout: "", stderr: "" };
/** Lets every promise that can go on do so. */
const settle = () => new Promise<void>((done) => setImmediate(done));

/** Golem and shem as Rust runs them: a stopped run ends with null, and a number that is not kept starts nothing. */
const fakeTools = () => {
  const kept = new Set<number>();
  const runs: Run[] = [];
  const stopped: number[] = [];
  const pages: string[] = [];
  let next = 0;
  let hold: Promise<void> | undefined;
  const tools: StoppableTools = {
    newStop: async (page) => {
      pages.push(page);
      await hold;
      kept.add(++next);
      return next;
    },
    toolStoppable: (stop, name, _cwd, args) => new Promise((done) => {
      if (!kept.has(stop)) return done(null);
      const run: Run = { stop, name, args, ended: false, end: (out) => { run.ended = true; kept.delete(stop); done(out); } };
      runs.push(run);
    }),
    buildPagePreview: (_project, output, stop) => new Promise((done) => {
      if (stop === null || !kept.has(stop)) return done(null);
      const run: Run = { stop, name: "golem", args: ["build", ...("name" in output ? [output.name] : []), ...("sourceMap" in output && output.sourceMap ? ["--source-map"] : [])], ended: false, end: (out) => { run.ended = true; kept.delete(stop); done(out && { ...out, dir: "/cache", files: [] }); } };
      runs.push(run);
    }),
    stopTool: async (stop) => {
      stopped.push(stop);
      kept.delete(stop);
      runs.find((run) => run.stop === stop && !run.ended)?.end(null);
    },
  };
  return { tools, runs, stopped, pages, kept, names: () => runs.map((run) => run.name), holdNumbers: (until: Promise<void>) => { hold = until; } };
};

type Request = { generation: number; redraw: boolean; onlyChanged: boolean };

/** The page preview of one project and kind: golem, then shem for the media and the trimmed images. */
const preview = (fake = fakeTools(), golem = (run: PageRun, text: string) => run.tool("golem", "/p", ["build", text])) => {
  const build = newPageBuild<Request>();
  const pageTools = createPageTools(fake.tools, "load-1");
  const log = { begun: [] as string[], shown: [] as string[], errors: [] as string[], idle: 0 };
  let saved = "";
  let generation = 0;
  const pages = async (request: Request) => {
    const run = pageTools(build, request.generation);
    // as the preview does: what is saved now is built, not what was when the request came
    const text = saved;
    log.begun.push(text);
    try {
      const o = await golem(run, text);
      if (o.code !== 0) throw new Error(o.stderr);
      const { media, trimmed } = await drawBoxes(run, () => run.tool("shem", "/p", ["media"]), () => run.tool("shem", "/p", ["trim"]), () => null);
      if (run.current()) log.shown.push(`${text} ${media.code} ${trimmed?.code}`);
    } catch (error) {
      if (run.current()) log.errors.push(String(error));
    }
  };
  const ask = (request: Partial<Request> = {}) => {
    const full = { redraw: false, onlyChanged: false, ...request };
    if (drops(build, full, () => true)) return;
    askPages(build, { ...full, generation: ++generation }, pages, () => { log.idle++; });
  };
  const save = (text: string) => { saved = text; ask({ onlyChanged: true }); };
  return { fake, build, log, ask, save };
};

test("ADR 0353 I3, I6: a request with nothing running stops nothing and starts at once", async () => {
  const p = preview();
  p.save("a");
  assert.deepEqual(p.log.begun, ["a"]);
  await settle();
  for (const name of ["golem", "shem", "shem"]) {
    assert.equal(p.fake.runs.at(-1)!.name, name);
    p.fake.runs.at(-1)!.end(ok);
    await settle();
  }
  assert.deepEqual(p.log.shown, ["a 0 0"]);
  assert.equal(p.log.idle, 1);
  assert.equal(p.build.running, false);
  assert.equal(p.build.stop, null);
  assert.deepEqual(p.fake.pages, ["load-1", "load-1", "load-1"]);
  p.save("b");
  await settle();
  assert.deepEqual(p.log.begun, ["a", "b"]);
  assert.deepEqual(p.fake.stopped, []);
});

test("ADR 0353 I1, I2, I5, I6: a save during golem ends it, and the next golem starts once, after that", async () => {
  const p = preview();
  p.save("a");
  await settle();
  p.save("b");
  assert.deepEqual(p.fake.stopped, [1]);
  assert.deepEqual(p.log.begun, ["a"], "not before the stopped one has ended");
  await settle();
  assert.equal(p.fake.runs[0].ended, true);
  assert.deepEqual(p.fake.names(), ["golem", "golem"]);
  assert.deepEqual(p.log.begun, ["a", "b"]);
  assert.deepEqual([p.log.shown, p.log.errors], [[], []]);
  assert.equal(p.log.idle, 0);
});

test("ADR 0353 I1, I6: three saves during golem stop it once, and one request builds the last of them", async () => {
  const p = preview();
  p.save("a");
  await settle();
  p.save("b");
  p.save("c");
  p.save("d");
  // a request that is not a save takes the waiting one's place, and there is nothing more to stop
  p.ask();
  assert.deepEqual(p.fake.stopped, [1]);
  await settle();
  assert.deepEqual(p.log.begun, ["a", "d"]);
  assert.deepEqual(p.fake.names(), ["golem", "golem"]);
});

test("ADR 0353 I1, I2, I5: a save during shem ends it, and the trimmed images are not drawn", async () => {
  const p = preview();
  p.save("a");
  await settle();
  p.fake.runs[0].end(ok);
  await settle();
  assert.deepEqual(p.fake.names(), ["golem", "shem"]);
  p.save("b");
  await settle();
  assert.equal(p.fake.runs[1].ended, true);
  assert.deepEqual(p.fake.runs.map((run) => run.args[0]), ["build", "media", "build"]);
  assert.deepEqual([p.log.shown, p.log.errors], [[], []]);
});

test("ADR 0353 I2: a request replaced as its media images end draws no trimmed ones", async () => {
  let current = true;
  let trims = 0;
  const run = { current: () => current };
  await assert.rejects(drawBoxes(run, async () => { current = false; }, async () => { trims++; }, () => {}), (error) => error === REPLACED);
  assert.equal(trims, 0);
});

test("ADR 0353 I5: trimmed images that are refused are told from a stop", async () => {
  const run = { current: () => true };
  const refused = () => "refused";
  assert.deepEqual(await drawBoxes(run, async () => 1, async () => { throw new Error("no trim box"); }, refused), { media: 1, trimmed: "refused" });
  assert.deepEqual(await drawBoxes(run, async () => 1, null, refused), { media: 1, trimmed: undefined });
  await assert.rejects(drawBoxes(run, async () => 1, async () => { throw REPLACED; }, refused), (error) => error === REPLACED);
});

test("ADR 0353 I2: a request replaced while it waits for its number starts nothing and gives the number back", async () => {
  const p = preview();
  let release = () => {};
  p.fake.holdNumbers(new Promise((done) => { release = done; }));
  p.save("a");
  await settle();
  p.save("b");
  release();
  await settle();
  assert.deepEqual(p.fake.stopped, [1]);
  assert.deepEqual(p.fake.runs.map((run) => [run.stop, run.args[1]]), [[2, "b"]]);
  assert.deepEqual([...p.fake.kept], [2]);
});

test("ADR 0353 I2: a request replaced as --source-map is refused does not build again", async () => {
  const build = createSourceMapBuild();
  const p = preview(fakeTools(), (run, text) => build("golem", { kind: "named-pdf", name: text, sourceMap: true }, (output) => run.build("/p", output)));
  p.save("a");
  await settle();
  p.fake.runs[0].end({ code: 1, stdout: "", stderr: "unknown option: --source-map" });
  // before the preview reads the refusal
  p.save("b");
  await settle();
  assert.deepEqual(p.fake.runs.map((run) => run.args[1]), ["a", "b"]);
  assert.deepEqual([p.log.shown, p.log.errors], [[], []]);
});

test("ADR 0353 I5: a golem stopped with --source-map is not taken for one that refuses it", async () => {
  const build = createSourceMapBuild();
  const p = preview(fakeTools(), (run, text) => build("golem", { kind: "named-pdf", name: text, sourceMap: true }, (output) => run.build("/p", output)));
  p.save("a");
  await settle();
  p.save("b");
  await settle();
  assert.deepEqual(p.fake.runs.map((run) => run.args), [["build", "a", "--source-map"], ["build", "b", "--source-map"]]);
});

test("ADR 0353 I1, I3: a redraw, and a save that changed nothing, stop nothing and do not wait", async () => {
  const p = preview();
  p.save("a");
  await settle();
  p.ask({ redraw: true });
  assert.equal(drops(p.build, { redraw: false, onlyChanged: true }, () => false), true);
  assert.deepEqual(p.fake.stopped, []);
  assert.equal(p.build.queued, null);
  assert.equal(p.build.generation, 1);
  // with nothing running a redraw is drawn, and a save that changed nothing is still dropped
  assert.equal(drops(newPageBuild<Request>(), { redraw: true, onlyChanged: false }, () => true), false);
  assert.equal(drops(undefined, { redraw: false, onlyChanged: true }, () => false), true);
});

test("ADR 0353 I3: a request stops only the run of its own project and kind", async () => {
  const fake = fakeTools();
  const [final, galley] = [preview(fake), preview(fake)];
  final.save("a");
  galley.save("a");
  await settle();
  galley.save("b");
  await settle();
  assert.deepEqual(fake.stopped, [2]);
  assert.equal(fake.runs[0].ended, false);
});

test("ADR 0353 I2, I3: a request replaced while a manual build runs starts no golem and stops nothing", async () => {
  const fake = fakeTools();
  const build = newPageBuild<Request>();
  const pageTools = createPageTools(fake.tools, "load-1");
  // the turn for the project's build folder
  let endManual = () => {};
  const manual = new Promise<void>((done) => { endManual = done; });
  const pages = async (request: Request) => {
    const run = pageTools(build, request.generation);
    await manual;
    await run.tool("golem", "/p", [String(request.generation)]).catch((error) => assert.equal(error, REPLACED));
  };
  for (const generation of [1, 2]) askPages(build, { generation, redraw: false, onlyChanged: false }, pages, () => {});
  await settle();
  assert.deepEqual([fake.stopped, fake.runs], [[], []]);
  endManual();
  await settle();
  assert.deepEqual(fake.runs.map((run) => run.args), [["2"]]);
});

test("ADR 0353 I6: a request that fails says so, and the next one starts once", async () => {
  const p = preview();
  p.save("a");
  await settle();
  p.fake.runs[0].end({ code: 1, stdout: "", stderr: "no" });
  await settle();
  assert.deepEqual(p.log.errors, ["Error: no"]);
  assert.equal(p.log.idle, 1);
  p.save("b");
  await settle();
  assert.deepEqual(p.log.begun, ["a", "b"]);
});

test("ADR 0361 I4: an answer that a new request replaces is given up at once, and its late result is not used", async () => {
  const build = newPageBuild<Request>();
  const { ask } = createPageTools(fakeTools().tools, "load-1")(build, 0);
  let signal: AbortSignal | undefined;
  let late = (_: string) => {};
  const asked = ask((given) => { signal = given; return new Promise<string>((done) => { late = done; }); });
  stopPages(build, 1);
  await assert.rejects(asked, (error) => error === REPLACED);
  assert.equal(signal?.aborted, true);
  late("old");
  await assert.rejects(ask(async () => "never asked"), (error) => error === REPLACED);
  assert.equal(build.stop, null);
});

test("ADR 0377 I5: a preview's build is stopped by a newer request, and gives nothing to the one it replaced", async () => {
  const fake = fakeTools();
  const build = newPageBuild<{ generation: number }>();
  const pageTools = createPageTools(fake.tools, "load-1");
  const ends: string[] = [];
  const pages = async ({ generation }: { generation: number }) => {
    await pageTools(build, generation).build("/p", { kind: "pdf", sourceMap: true }).then(({ dir }) => ends.push(dir), (error) => ends.push(error === REPLACED ? "replaced" : String(error)));
  };
  askPages(build, { generation: 1 }, pages, () => {});
  await settle();
  askPages(build, { generation: 2 }, pages, () => {});
  await settle();
  assert.deepEqual(fake.stopped, [1]);
  assert.deepEqual(ends, ["replaced"]);
  assert.deepEqual(fake.runs.at(-1)!.args, ["build", "--source-map"]);
  fake.runs.at(-1)!.end(ok);
  await settle();
  assert.deepEqual(ends, ["replaced", "/cache"]);
});
