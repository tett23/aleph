import assert from "node:assert/strict";
import { test } from "node:test";
import type { Problem } from "./problems.ts";
import { explainer, keptOpen, problemKey, problemRows, toggleOpen } from "./problem-explain.ts";

const p = (o: Partial<Problem> = {}): Problem => ({
  file: "/w/p/a.gm", line: 3, col: 1, severity: "error", message: "m", source: "check", code: "G01001", ...o,
});

test("ADR 0190 I1: a row whose code is empty has no toggle", () => {
  const rows = problemRows([p({ code: "" }), p({ line: 4 })], new Set());
  assert.deepEqual(rows.map((r) => r.toggle), [null, "closed"]);
  assert.equal(rows.some((r) => r.explain), false);
});

test("ADR 0190 I1: an open key for a codeless row draws no explanation", () => {
  const x = p({ code: "" });
  const rows = problemRows([x], new Set([problemKey(x)]));
  assert.equal(rows[0]!.toggle, null);
  assert.equal(rows[0]!.explain, false);
});

test("ADR 0190 I2: the toggle opens one explanation and pressing it again closes it; other rows stay", () => {
  const a = p();
  const b = p({ line: 9, code: "G01002" });
  const opened = toggleOpen(new Set(), problemKey(a));
  const rows = problemRows([a, b], opened);
  assert.deepEqual(rows.map((r) => [r.toggle, r.explain]), [["open", true], ["closed", false]]);
  const both = toggleOpen(opened, problemKey(b));
  const closed = toggleOpen(both, problemKey(a));
  assert.deepEqual(problemRows([a, b], closed).map((r) => [r.toggle, r.explain]), [["closed", false], ["open", true]]);
  assert.deepEqual(problemRows([a, b], toggleOpen(opened, problemKey(a))).filter((r) => r.explain).length, 0);
});

test("ADR 0190 I2: the key is the file, line, column, source and code; a placeless row keeps the empties", () => {
  assert.notEqual(problemKey(p()), problemKey(p({ source: "lint" })));
  assert.notEqual(problemKey(p()), problemKey(p({ col: 2 })));
  assert.equal(problemKey(p()), problemKey(p({ message: "other" })));
  const nowhere = p({ file: null, line: null, col: null });
  assert.equal(problemKey(nowhere), problemKey({ ...nowhere }));
  assert.notEqual(problemKey(nowhere), problemKey(p()));
});

test("ADR 0190 A2: a redraw keeps the open rows whose diagnostic is still there and drops the others", () => {
  const a = p();
  const b = p({ line: 9 });
  const open = new Set([problemKey(a), problemKey(b)]);
  const kept = keptOpen(open, [p({ message: "rewritten" })]);
  assert.deepEqual([...kept], [problemKey(a)]);
});

/** A fake golem: counts its calls; `G01001` and plugin codes explain, others fail. */
const fakeGolem = () => {
  const calls: string[] = [];
  let infos = 0;
  let version = "golem 0.1.0";
  const e = explainer({
    info: async () => (infos++, { path: "/bin/golem", version }),
    run: async (code) => {
      calls.push(code);
      if (code === "G01001") return { code: 0, stdout: "## G01001\n", stderr: "" };
      if (code.includes("/")) return { code: 0, stdout: `${code}: プラグインの診断のコードです。`, stderr: "" };
      return { code: 2, stdout: "", stderr: `未知の診断のコードです: ${code}` };
    },
  });
  return { e, calls, infos: () => infos, setVersion: (v: string) => (version = v) };
};

test("ADR 0190 I3: the same code from the same golem calls golem once", async () => {
  const g = fakeGolem();
  assert.deepEqual(await g.e.explain("G01001"), { ok: true, text: "## G01001\n" });
  assert.deepEqual(await g.e.explain("G01001"), { ok: true, text: "## G01001\n" });
  assert.deepEqual(g.calls, ["G01001"]);
  assert.equal(g.infos(), 1);
});

test("ADR 0190 I3: a failed code calls golem every time", async () => {
  const g = fakeGolem();
  await g.e.explain("G99999");
  await g.e.explain("G99999");
  assert.deepEqual(g.calls, ["G99999", "G99999"]);
});

test("ADR 0190 I3: a reload forgets every explanation and asks for the version again", async () => {
  const g = fakeGolem();
  await g.e.explain("G01001");
  g.setVersion("golem 0.2.0");
  g.e.clear();
  await g.e.explain("G01001");
  assert.deepEqual(g.calls, ["G01001", "G01001"]);
  assert.equal(g.infos(), 2);
});

test("ADR 0190 I3: a plugin's code is explained by golem's one sentence", async () => {
  const g = fakeGolem();
  assert.deepEqual(await g.e.explain("myplug/foo"), { ok: true, text: "myplug/foo: プラグインの診断のコードです。" });
});

test("ADR 0190 I5: a nonzero exit gives the standard error's text", async () => {
  const g = fakeGolem();
  assert.deepEqual(await g.e.explain("G99999"), { ok: false, text: "未知の診断のコードです: G99999" });
});

test("ADR 0190 I5: a failure to find golem gives its message and is not kept", async () => {
  let fail = true;
  const e = explainer({
    info: async () => {
      if (fail) throw new Error("golem が見つかりません");
      return { path: "/bin/golem", version: "v" };
    },
    run: async () => ({ code: 0, stdout: "ok", stderr: "" }),
  });
  assert.deepEqual(await e.explain("G01001"), { ok: false, text: "golem が見つかりません" });
  fail = false;
  assert.deepEqual(await e.explain("G01001"), { ok: true, text: "ok" });
});

test("ADR 0293 A2: emet/E0xxxx row enables toggle and explainer passes the code to golem explain", async () => {
  const row = p({ file: "/w/p/lib/helper.emet", source: "migrate", code: "emet/E01001" });
  const rows = problemRows([row], new Set());
  assert.equal(rows[0]!.toggle, "closed");

  const g = fakeGolem();
  assert.deepEqual(await g.e.explain("emet/E01001"), {
    ok: true,
    text: "emet/E01001: プラグインの診断のコードです。",
  });
  assert.deepEqual(g.calls, ["emet/E01001"]);

  const unsupported = explainer({
    info: async () => ({ path: "/bin/golem", version: "golem 0.1.0" }),
    run: async (code) => ({ code: 2, stdout: "", stderr: `未知の診断のコードです: ${code}` }),
  });
  assert.deepEqual(await unsupported.explain("emet/E01001"), {
    ok: false,
    text: "未知の診断のコードです: emet/E01001",
  });
});
