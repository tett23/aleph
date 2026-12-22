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
  isUnsupportedCoverPreview,
  newCoverPreviewSettings,
  parseFinishing,
  renderCoverPreview,
  type FinishingV1,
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

  const badVersion = parseFinishing(JSON.stringify({ ...valid, version: 2 }));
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
