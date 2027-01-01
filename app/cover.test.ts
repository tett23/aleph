import assert from "node:assert/strict";
import test from "node:test";
import {
  coverOutputArgs,
  coverOutputPdfPath,
  coverPlanArgs,
  fitsOutputPaper,
  formatCoverPlanSummary,
  generateCoverWorkflow,
  parseCoverPlan,
  runCoverOutput,
  runCoverPlan,
  type CoverPlan,
} from "./cover.ts";

const samplePlan = (overrides: Partial<CoverPlan> = {}): CoverPlan => ({
  kind: "cover",
  binding: "left",
  spine: { widthMm: 9, mode: "explicit" },
  trim: { leftMm: 3, topMm: 3, widthMm: 361, heightMm: 250 },
  bleed: { leftMm: 0, topMm: 0, widthMm: 367, heightMm: 256 },
  media: { leftMm: 0, topMm: 0, widthMm: 367, heightMm: 256 },
  finish: "pp-matte",
  template: false,
  ...overrides,
});

test("ADR 0288 A1: coverPlanArgs, coverOutputArgs, parseCoverPlan, and summary format plan data", () => {
  assert.deepEqual(coverPlanArgs("cover.json"), ["cover", "./cover.json", "--plan"]);
  assert.deepEqual(coverOutputArgs("/proj/cover.json", "/proj/build/cover"), [
    "cover",
    "/proj/cover.json",
    "--output",
    "/proj/build/cover",
  ]);
  assert.equal(coverOutputPdfPath("/proj/build/cover", "cover"), "/proj/build/cover/cover.pdf");
  assert.equal(coverOutputPdfPath("/proj/build/cover/", "jacket"), "/proj/build/cover/jacket.pdf");

  const valid = samplePlan({
    kind: "jacket",
    binding: "right",
    spine: { widthMm: 12.5, mode: "automatic", bodyPages: 200, adjustmentMm: 0.5 },
    finish: "pp-gloss",
    template: true,
  });
  const parsed = parseCoverPlan(JSON.stringify(valid));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.kind, "jacket");
    assert.equal(parsed.value.binding, "right");
    assert.equal(fitsOutputPaper(parsed.value), true);
    const summary = formatCoverPlanSummary(parsed.value);
    assert.match(summary, /ブックカバー/);
    assert.match(summary, /右綴じ/);
    assert.match(summary, /12\.5\s*mm（自動）/);
    assert.match(summary, /収まる/);
    assert.match(summary, /PP グロス/);
  }

  const overflow = samplePlan({
    bleed: { leftMm: -2, topMm: 0, widthMm: 370, heightMm: 256 },
  });
  assert.equal(fitsOutputPaper(overflow), false);
  assert.match(formatCoverPlanSummary(overflow), /収まらない/);

  assert.equal(parseCoverPlan("{bad json").ok, false);
  assert.equal(parseCoverPlan(JSON.stringify({ ...valid, kind: "other" })).ok, false);
});

test("ADR 0288 I2, I3: runCoverPlan and runCoverOutput report errors without opening preview", async () => {
  const planErr = await runCoverPlan(
    { cwd: "/proj", configPath: "/proj/cover.json" },
    async () => ({ code: 1, stdout: "", stderr: "cover.json: invalid widthMm" }),
  );
  assert.equal(planErr.ok, false);
  if (!planErr.ok) {
    assert.match(planErr.error, /invalid widthMm/);
  }

  const outErr = await runCoverOutput(
    { cwd: "/proj", configPath: "/proj/cover.json", outputDir: "/proj/out", kind: "cover" },
    async () => ({ code: 1, stdout: "", stderr: "/proj/out: already exists" }),
  );
  assert.equal(outErr.ok, false);
  if (!outErr.ok) {
    assert.match(outErr.error, /already exists/);
  }
});

test("ADR 0288 I2, I3, ADR 0288 A1: generateCoverWorkflow opens preview on success and never on failure", async () => {
  const calls: string[][] = [];
  const opened: string[] = [];
  const errors: string[] = [];
  let reloaded = 0;

  const ok = await generateCoverWorkflow(
    { cwd: "/proj", configPath: "/proj/cover.json", defaultOutputDir: "/proj/build/cover" },
    {
      runTool: async (_tool, _cwd, args) => {
        calls.push(args);
        if (args.includes("--plan")) {
          return { code: 0, stdout: JSON.stringify(samplePlan({ kind: "jacket" })), stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      },
      confirmPlan: async (summary) => {
        assert.match(summary, /ブックカバー/);
        return true;
      },
      askOutputDir: async (def) => def,
      reloadTree: async () => {
        reloaded += 1;
      },
      openPreview: async (pdfPath) => {
        opened.push(pdfPath);
      },
      notifyError: (msg) => {
        errors.push(msg);
      },
    },
  );
  assert.equal(ok, true);
  assert.equal(calls.length, 2);
  assert.equal(reloaded, 1);
  assert.deepEqual(opened, ["/proj/build/cover/jacket.pdf"]);
  assert.deepEqual(errors, []);

  const openedOnFailure: string[] = [];
  const errorsOnFailure: string[] = [];
  const failed = await generateCoverWorkflow(
    { cwd: "/proj", configPath: "/proj/cover.json", defaultOutputDir: "/proj/build/cover" },
    {
      runTool: async (_tool, _cwd, args) => {
        if (args.includes("--plan")) {
          return { code: 0, stdout: JSON.stringify(samplePlan()), stderr: "" };
        }
        return { code: 1, stdout: "", stderr: "golem: output directory exists" };
      },
      confirmPlan: async () => true,
      askOutputDir: async (def) => def,
      reloadTree: async () => {},
      openPreview: async (pdfPath) => {
        openedOnFailure.push(pdfPath);
      },
      notifyError: (msg) => {
        errorsOnFailure.push(msg);
      },
    },
  );
  assert.equal(failed, false);
  assert.deepEqual(openedOnFailure, []);
  assert.equal(errorsOnFailure.length, 1);
  assert.match(errorsOnFailure[0], /output directory exists/);
});

test("ADR 0367 I6: --plan takes a production spine, and an unknown one generates no cover", async () => {
  const production = { widthMm: 5.2, mode: "production", productionPdfSha256: "b".repeat(64), blockThicknessMm: 4.9, adjustmentMm: 0.3 };
  const generate = async (spine: unknown) => {
    const calls: string[][] = [];
    const errors: string[] = [];
    const summaries: string[] = [];
    const ok = await generateCoverWorkflow({ cwd: "/proj", configPath: "/proj/cover.json", defaultOutputDir: "/proj/build/cover" }, {
      runTool: async (_tool, _cwd, args) => {
        calls.push(args);
        return { code: 0, stdout: args.includes("--plan") ? JSON.stringify({ ...samplePlan(), spine }) : "", stderr: "" };
      },
      confirmPlan: async (summary) => { summaries.push(summary); return true; },
      askOutputDir: async (dir) => dir,
      reloadTree: async () => {},
      openPreview: async () => {},
      notifyError: (message) => { errors.push(message); },
    });
    return { ok, calls: calls.length, errors, summaries };
  };
  const taken = await generate(production);
  assert.deepEqual([taken.ok, taken.calls, taken.errors], [true, 2, []]);
  assert.match(taken.summaries[0], /背幅: 5\.2 mm（製本の指示）/);
  assert.deepEqual(await generate({ ...production, mode: "unknown" }), { ok: false, calls: 1, errors: ["error[A03203]: 表紙の生成計画を作れませんでした。表紙設定の JSON を直してから、もう一度「表紙を生成…」を選んでください（error[A03209]: golem cover --plan: spine が不正です）"], summaries: [] });
});
