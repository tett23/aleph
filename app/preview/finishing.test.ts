import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, sep } from "node:path";
import test from "node:test";
import {
  coverClick,
  coverControls,
  coverPreviewArgs,
  finishingJsonPath,
  finishingStatusSummary,
  isDiePdf,
  isUnsupportedCoverPreview,
  newCoverPreviewSettings,
  parseFinishing,
  renderCoverPreview,
  type FinishingV1,
  type FinishingV2,
} from "./finishing.ts";

const sampleFinishing = (overrides: Partial<FinishingV1> = {}): FinishingV1 => ({
  version: 1,
  pdfSha256: "a".repeat(64),
  page: 1,
  kind: "jacket",
  trimBox: [0, 0, 500, 600],
  bleedBox: [-9, -9, 509, 609],
  panels: [
    { kind: "backFlap", box: [0, 0, 100, 600] },
    { kind: "back", box: [100, 0, 240, 600] },
    { kind: "spine", box: [240, 0, 260, 600] },
    { kind: "front", box: [260, 0, 400, 600] },
    { kind: "frontFlap", box: [400, 0, 500, 600] },
  ],
  paper: {
    body: { name: "書籍用紙 72.5kg", weight: { kg: 72.5, widthMm: 788, heightMm: 1091, sheets: 1000 } },
    output: { name: "アートポスト 180kg", weight: { grammageGsm: 209.4 } },
  },
  spine: { widthMm: 12.5, mode: "automatic", bodyPages: 200, adjustmentMm: 0.5 },
  finish: "pp-gloss",
  template: false,
  ...overrides,
});

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

test("ADR 0286 I2: finishingJsonPath and parseFinishing validate FinishingV1", () => {
  assert.equal(finishingJsonPath("/out/cover.pdf"), "/out/finishing.json");
  assert.equal(finishingJsonPath("cover.pdf"), "finishing.json");
  assert.equal(finishingJsonPath("/cover.pdf"), "/finishing.json");

  const valid = sampleFinishing();
  const parsed = parseFinishing(JSON.stringify(valid));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.kind, "jacket");
    assert.equal(parsed.value.finish, "pp-gloss");
  }

  const badVersion = parseFinishing(JSON.stringify({ ...valid, version: 3 }));
  assert.equal(badVersion.ok, false);
  const badJson = parseFinishing("{not json");
  assert.equal(badJson.ok, false);
});

test("ADR 0286 I3, A1, A2: coverPreviewArgs and coverControls reflect independent toggles, status, and template notice", () => {
  const settings = newCoverPreviewSettings();
  assert.deepEqual(settings, { box: "trim", guides: false, pp: false });

  assert.deepEqual(
    coverPreviewArgs("/out/cover.pdf", "/out/finishing.json", "/tmp/out.png", 150.4, settings),
    ["cover-preview", "--finishing", "/out/finishing.json", "--box", "trim", "--dpi", "150", "/out/cover.pdf", "/tmp/out.png"],
  );

  // Independent toggles: box, guides, pp
  const makeTarget = (attr: string, val = "") => ({
    closest: <T extends Element>(selector: string): T | null =>
      selector === `[${attr}]` ? ({ dataset: { coverBox: val } } as unknown as T) : null,
  }) as unknown as Element;

  assert.equal(coverClick(makeTarget("data-cover-box", "bleed"), settings), "render");
  assert.equal(settings.box, "bleed");
  assert.equal(settings.guides, false);
  assert.equal(settings.pp, false);

  assert.equal(coverClick(makeTarget("data-cover-guides"), settings), "render");
  assert.equal(settings.guides, true);

  assert.equal(coverClick(makeTarget("data-cover-pp"), settings), "render");
  assert.equal(settings.pp, true);

  assert.deepEqual(
    coverPreviewArgs("cover.pdf", "finishing.json", "out.png", 150, settings),
    [
      "cover-preview",
      "--finishing",
      "./finishing.json",
      "--box",
      "bleed",
      "--dpi",
      "150",
      "--guides",
      "--pp",
      "./cover.pdf",
      "./out.png",
    ],
  );

  const html = coverControls(settings, sampleFinishing({ template: true }));
  assert.match(html, /ブックカバー/);
  assert.match(html, /12\.5\s*mm/);
  assert.match(html, /自動/);
  assert.match(html, /書籍用紙 72\.5kg/);
  assert.match(html, /アートポスト 180kg/);
  assert.match(html, /PP グロス/);
  assert.match(html, /設計用テンプレート/);

  assert.equal(isUnsupportedCoverPreview("shem: unknown command cover-preview"), true);
  assert.equal(isUnsupportedCoverPreview("finishing.json: pdfSha256: mismatch"), false);
  const unsupportedHtml = coverControls(settings, sampleFinishing(), "", true);
  assert.match(unsupportedHtml, /shem ADR 0112/);
  assert.match(unsupportedHtml, /data-cover-fallback/);
  assert.equal(coverClick(makeTarget("data-cover-fallback"), settings), "fallback");
});

test("ADR 0286 I2, I3: finishing の検証失敗表示と非破壊を切り替える", async () => {
  // as Rust gives it to the screen (docs/adr/0334): with / on Windows too
  const dir = mkdtempSync(join(tmpdir(), "aleph-adr0286-")).replaceAll(sep, "/");
  try {
    const pdfPath = posix.join(dir, "cover.pdf");
    const finPath = posix.join(dir, "finishing.json");
    const outDir = posix.join(dir, "tmp");
    mkdirSync(outDir, { recursive: true });
    const fin = sampleFinishing({ kind: "cover", spine: { widthMm: 8, mode: "explicit" }, finish: "pp-matte" });
    writeFileSync(pdfPath, "%PDF-1.4\ndummy\n");
    writeFileSync(finPath, JSON.stringify(fin));

    const pdfBefore = sha256(pdfPath);
    const finBefore = sha256(finPath);

    const settings = newCoverPreviewSettings();
    const outFirst = posix.join(outDir, "cover-1.png");
    const okRes = await renderCoverPreview(
      {
        cwd: dir,
        pdf: pdfPath,
        finishingPath: finPath,
        outputPng: outFirst,
        dpi: 150,
        settings,
        version: 1,
      },
      async (_tool, _cwd, args) => {
        const out = args[args.length - 1];
        writeFileSync(out, "png-bytes-v1");
        return { code: 0, stdout: "", stderr: "" };
      },
    );
    assert.equal(okRes.kind, "ok");
    if (okRes.kind === "ok") {
      assert.equal(okRes.png, outFirst);
    }

    // I3: toggling options does not alter input PDF or finishing.json
    settings.box = "bleed";
    settings.guides = true;
    settings.pp = true;
    const outSecond = posix.join(outDir, "cover-2.png");
    await renderCoverPreview(
      {
        cwd: dir,
        pdf: pdfPath,
        finishingPath: finPath,
        outputPng: outSecond,
        dpi: 150,
        settings,
        version: 1,
      },
      async (_tool, _cwd, args) => {
        const out = args[args.length - 1];
        writeFileSync(out, "png-bytes-v2");
        return { code: 0, stdout: "", stderr: "" };
      },
    );
    assert.equal(sha256(pdfPath), pdfBefore);
    assert.equal(sha256(finPath), finBefore);

    // I2: validation error returns diagnostic and does not overwrite existing output PNG
    const errRes = await renderCoverPreview(
      {
        cwd: dir,
        pdf: pdfPath,
        finishingPath: finPath,
        outputPng: outFirst,
        dpi: 150,
        settings,
        version: 1,
      },
      async () => ({
        code: 1,
        stdout: "",
        stderr: "finishing.json: pdfSha256: does not match the input PDF",
      }),
    );
    assert.equal(errRes.kind, "error");
    if (errRes.kind === "error") {
      assert.match(errRes.message, /finishing\.json: pdfSha256:/);
    }
    assert.equal(readFileSync(outFirst, "utf8"), "png-bytes-v1");

    // Unsupported shem binary detection
    const unsupportedRes = await renderCoverPreview(
      {
        cwd: dir,
        pdf: pdfPath,
        finishingPath: finPath,
        outputPng: posix.join(outDir, "cover-3.png"),
        dpi: 150,
        settings,
        version: 1,
      },
      async () => ({
        code: 2,
        stdout: "",
        stderr: "shem: unknown command cover-preview",
      }),
    );
    assert.equal(unsupportedRes.kind, "unsupported");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const PRODUCTION = { widthMm: 5.2, mode: "production", productionPdfSha256: "b".repeat(64), blockThicknessMm: 4.9, adjustmentMm: 0.3 } as const;
const WINDOW = [["M", 10, 10], ["L", 20, 10], ["L", 20, 20], ["Z"]];
const DIE = {
  outline: null, corners: { radiusMm: 5, at: ["topRight", "bottomRight"] }, windows: [WINDOW],
  plate: null, pdf: "die.pdf", pdfSha256: "c".repeat(64),
};
const { version: _, spine: __, ...COMMON } = sampleFinishing({ kind: "cover" });
const sampleV2 = (overrides: Partial<Record<keyof FinishingV2, unknown>> = {}): Record<string, unknown> =>
  ({ ...COMMON, version: 2, binding: "left", spine: PRODUCTION, die: DIE, ...overrides });
const without = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));

/** Reads finishing.json, and calls shem only when it can be read, as the PDF tab does. */
const preview = async (finishing: unknown, reply = { code: 0, stdout: "", stderr: "" }) => {
  const calls: string[][] = [];
  const parsed = parseFinishing(typeof finishing === "string" ? finishing : JSON.stringify(finishing));
  if (!parsed.ok) return { calls, parsed, result: null };
  const result = await renderCoverPreview(
    {
      cwd: "/out", pdf: "/out/cover.pdf", finishingPath: "/out/finishing.json", outputPng: "/tmp/out.png", dpi: 150,
      settings: { box: "bleed", guides: true, pp: true }, version: parsed.value.version,
    },
    async (_tool, _cwd, args) => { calls.push(args); return reply; },
  );
  return { calls, parsed, result };
};

test("ADR 0367 I1, I5: every finishing.json that can be read gives shem the same arguments", async () => {
  const expected = [["cover-preview", "--finishing", "/out/finishing.json", "--box", "bleed", "--dpi", "150", "--guides", "--pp", "/out/cover.pdf", "/tmp/out.png"]];
  for (const finishing of [
    sampleFinishing(),
    sampleFinishing({ spine: { widthMm: 8, mode: "explicit" } }),
    sampleV2(),
    sampleV2({ die: null }),
    sampleV2({ binding: "right", kind: "jacket" }),
    sampleV2({ spine: { widthMm: 8, mode: "explicit" } }),
    sampleV2({ spine: { widthMm: 8, mode: "automatic", bodyPages: 100, adjustmentMm: 0 } }),
    sampleV2({ spine: { ...PRODUCTION, adjustmentMm: -0.3 } }),
    sampleV2({ die: { ...DIE, outline: WINDOW, corners: null, windows: [], pdf: null } }),
  ]) {
    const { calls, parsed, result } = await preview(finishing);
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.error);
    assert.equal(result?.kind, "ok");
    assert.deepEqual(calls, expected);
  }
});

test("ADR 0367 I1: the status of a version 1 file is as before", () => {
  assert.equal(finishingStatusSummary(sampleFinishing()), "ブックカバー · 背幅 12.5 mm（自動） · 本文: 書籍用紙 72.5kg · 表紙: アートポスト 180kg · PP グロス");
  assert.match(finishingStatusSummary(sampleFinishing({ spine: { widthMm: 8, mode: "explicit" } })), /背幅 8 mm（明示）/);
});

test("ADR 0367 I6: a finishing.json that cannot be read gives a reason and never calls shem", async () => {
  const die = (overrides: Record<string, unknown>) => sampleV2({ die: { ...DIE, ...overrides } });
  const spine = (overrides: Record<string, unknown>) => sampleV2({ spine: { ...PRODUCTION, ...overrides } });
  for (const [name, finishing] of Object.entries<unknown>({
    "not JSON": "{",
    "version 3": sampleV2({ version: 3 }),
    "version 1 with production": { ...sampleFinishing(), spine: PRODUCTION },
    "kind board, version 1": { ...sampleFinishing(), kind: "board" },
    "kind board, version 2": sampleV2({ kind: "board" }),
    "no die": without(sampleV2(), "die"),
    "die is an array": sampleV2({ die: [] }),
    "no binding": without(sampleV2(), "binding"),
    "binding top": sampleV2({ binding: "top" }),
    "spine mode unknown": spine({ mode: "unknown" }),
    "no blockThicknessMm": spine({ blockThicknessMm: null }),
    "adjustmentMm is a text": spine({ adjustmentMm: "0.3" }),
    "no productionPdfSha256": spine({ productionPdfSha256: undefined }),
    "outline is a text": die({ outline: "M" }),
    "no outline": die({ outline: undefined }),
    "corners without at": die({ corners: { radiusMm: 5 } }),
    "corners with a text radius": die({ corners: { radiusMm: "5", at: [] } }),
    "windows null": die({ windows: null }),
    "pdf is a number": die({ pdf: 1 }),
  })) {
    const { calls, parsed } = await preview(finishing);
    assert.ok(!parsed.ok, name);
    assert.match(parsed.error, /^error\[A03\d{3}\]: finishing\.json: /, name);
    assert.equal(calls.length, 0, name);
  }
});

test("ADR 0367 A2: the status tells the parts of the spine and the die", () => {
  const status = (overrides: Partial<Record<keyof FinishingV2, unknown>>) => {
    const parsed = parseFinishing(JSON.stringify(sampleV2(overrides)));
    assert.ok(parsed.ok);
    return finishingStatusSummary(parsed.value);
  };
  assert.match(status({}), /背幅 5\.2 mm（束幅 4\.9 mm、補正 0\.3 mm）/);
  assert.match(status({}), / · 型：角丸 5 mm（2 か所）、窓 1( ·|$)/);
  assert.match(status({ die: { ...DIE, outline: WINDOW, corners: null, windows: [] } }), /型：輪郭あり( ·|$)/);
  assert.match(status({ die: { ...DIE, outline: WINDOW, corners: null, windows: [WINDOW, WINDOW] } }), /型：輪郭あり、窓 2( ·|$)/);
  assert.doesNotMatch(status({ die: null }), /型：/);
});

test("ADR 0367 A3: a shem that reads only version 1 is told apart from its other errors", async () => {
  const old = { code: 1, stdout: "", stderr: "shem: finishing.json: version: expected integer 1\n" };
  const v2 = (await preview(sampleV2(), old)).result;
  assert.equal(v2?.kind, "unsupported");
  assert.match(v2?.kind === "unsupported" ? v2.message : "", /^error\[A03051\]: この shem は finishing\.json の version 2 に対応していないため、.+shem ADR 0146 に対応した版.+ください$/);
  const html = coverControls(newCoverPreviewSettings(), sampleV2() as FinishingV2, v2?.kind === "unsupported" ? v2.message : "", true);
  assert.match(html, /shem ADR 0146/);
  assert.match(html, /data-cover-fallback/);
  assert.equal((await preview(sampleFinishing(), old)).result?.kind, "error", "a version 1 file is not of an old shem");
  const other = { code: 1, stdout: "", stderr: "shem: finishing.json: die.windows[0]: not closed" };
  const failed = (await preview(sampleV2(), other)).result;
  assert.equal(failed?.kind, "error");
  assert.ok(failed?.kind === "error" && /^error\[A03044\]: .+してください（/.test(failed.message) && failed.message.endsWith(`（${other.stderr}）`), JSON.stringify(failed));
  const silent = (await preview(sampleV2(), { code: 1, stdout: "", stderr: "" })).result;
  assert.match(silent?.kind === "error" ? silent.message : "", /^error\[A03044\]: .+してください$/);
});

test("ADR 0367 A4: only the PDF that die.pdf names is the PDF of the die", () => {
  const finishing = sampleV2() as FinishingV2;
  assert.equal(isDiePdf("/out/die.pdf", finishing), true);
  assert.equal(isDiePdf("die.pdf", finishing), true);
  assert.equal(isDiePdf("/out/cover.pdf", finishing), false);
  assert.equal(isDiePdf("/out/die.pdf", { ...finishing, die: null }), false);
  assert.equal(isDiePdf("/out/die.pdf", sampleFinishing()), false);
});
