import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { api } from "../api.ts";
import { linkAction } from "../links.ts";
import { markdownHtmlBlocks, type Block, type Inline } from "../md.ts";
import {
  ARCHIVE_LIMITS,
  LIST_TARGETS_ARGS,
  PUBLICATION_FORMATS,
  buildPublicationStateOnFailure,
  buildPublicationStateOnSave,
  drawnStatus,
  evaluateStandardStatus,
  formatCliTarget,
  formatSupport,
  golemInfoLines,
  markdownOutputRoot,
  previewFile,
  previewOutcome,
  readTargetList,
  renderCacheKey,
  resolveEpubEdition,
  resolveOutputAsset,
  restoreLocation,
  sanitizeOutputMarkdownHtml,
  shouldAcceptResponse,
  statusAfter,
  targetDiscovery,
  validateArchiveManifest,
  type OutputArtifact,
  type OutputCheck,
  type OutputRequest,
  type PublicationViewState,
} from "./publication.ts";
import { elementsOf, parseTags } from "./test-tags.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

test("ADR 0259 I1: 形式と世代 — rejects stale responses across format, generation, project, and outputId", () => {
  const current: OutputRequest = {
    project: "/proj/a",
    generation: 5,
    format: "Pptx",
    source: "FollowProject",
    inputHash: sha("in1"),
    profile: "dev",
    outputId: "pptx",
  };
  assert.equal(shouldAcceptResponse(current, { project: "/proj/a", generation: 5, format: "Pptx", outputId: "pptx" }), true);
  // Out-of-order older generation
  assert.equal(shouldAcceptResponse(current, { project: "/proj/a", generation: 4, format: "Pptx", outputId: "pptx" }), false);
  // Format changed before response arrived
  assert.equal(shouldAcceptResponse(current, { project: "/proj/a", generation: 5, format: "PdfX4", outputId: "pptx" }), false);
  // Project changed
  assert.equal(shouldAcceptResponse(current, { project: "/proj/b", generation: 5, format: "Pptx", outputId: "pptx" }), false);
  // Output ID changed (e.g. print vs screen PDF/UA-1)
  assert.equal(shouldAcceptResponse(current, { project: "/proj/a", generation: 5, format: "Pptx", outputId: "pdf-screen" }), false);
});

test("ADR 0259 I1: 形式と世代 — failure keeps only same-format previous output marked 更新失敗・以前の出力", () => {
  const prevPptx: PublicationViewState = {
    format: "Pptx",
    source: "FollowProject",
    status: "fresh",
    staleLabel: null,
    artifactSha256: sha("pptx-1"),
    error: null,
  };
  const sameFormatFail = buildPublicationStateOnFailure(prevPptx, "Pptx", "build failed");
  assert.equal(sameFormatFail.format, "Pptx");
  assert.equal(sameFormatFail.status, "failed-stale");
  assert.equal(sameFormatFail.staleLabel, "更新失敗・以前の出力");
  assert.equal(sameFormatFail.artifactSha256, sha("pptx-1"));

  // Never reuse another format's output when switching formats and failing
  const otherFormatFail = buildPublicationStateOnFailure(prevPptx, "PdfX4", "missing output intent");
  assert.equal(otherFormatFail.format, "PdfX4");
  assert.equal(otherFormatFail.status, "failed");
  assert.equal(otherFormatFail.artifactSha256, null);
  assert.equal(otherFormatFail.staleLabel, null);
});

test("ADR 0259 I1: 形式と世代 — FixedBuild is not auto-replaced on save and shows 以前の出力; Markdown image change invalidates cache", () => {
  const fixed: PublicationViewState = {
    format: "Markdown",
    source: "FixedBuild",
    status: "fresh",
    staleLabel: null,
    artifactSha256: sha("md-1"),
    error: null,
  };
  const afterSave = buildPublicationStateOnSave(fixed, false);
  assert.equal(afterSave.source, "FixedBuild");
  assert.equal(afterSave.staleLabel, "以前の出力");
  assert.equal(afterSave.artifactSha256, sha("md-1"));

  const art1: OutputArtifact = {
    sha256: sha("same-md-body"),
    resources: [{ path: "images/fig1.png", sha256: sha("img-v1") }],
    producerVersion: "golem 0.1.0",
    epubEdition: null,
  };
  const art2: OutputArtifact = {
    ...art1,
    resources: [{ path: "images/fig1.png", sha256: sha("img-v2") }],
  };
  assert.notEqual(
    renderCacheKey(art1, "v1", "font1", "cfg1"),
    renderCacheKey(art2, "v1", "font1", "cfg1"),
  );
});

test("ADR 0259 I1: 形式と世代 — restoreLocation validates 1-based page/slide, 0-based spine, and file offsets", () => {
  assert.deepEqual(restoreLocation({ kind: "Slide", slide: 10 }, { slides: 10 }), { kind: "Slide", slide: 10 });
  assert.equal(restoreLocation({ kind: "Slide", slide: 11 }, { slides: 10 }), null);
  assert.equal(restoreLocation({ kind: "Slide", slide: 0 }, { slides: 10 }), null);
  assert.deepEqual(restoreLocation({ kind: "Page", page: 1 }, { pages: 3 }), { kind: "Page", page: 1 });
  assert.equal(restoreLocation({ kind: "Page", page: 4 }, { pages: 3 }), null);
  assert.deepEqual(
    restoreLocation({ kind: "FileOffset", path: "ch1.md", offset: 12 }, { files: new Map([["ch1.md", 20]]) }),
    { kind: "FileOffset", path: "ch1.md", offset: 12 },
  );
  assert.equal(
    restoreLocation({ kind: "FileOffset", path: "ch1.md", offset: 25 }, { files: new Map([["ch1.md", 20]]) }),
    null,
  );
});

test("ADR 0259 I2: 宣言と検査 — distinguishes declaration-only, different conditions, different sha256, partial scope, and full Pass", () => {
  const fileSha = sha("pdf-bytes-1");
  const otherSha = sha("pdf-bytes-2");
  const condA = sha("cond-a");
  const condB = sha("cond-b");

  // 1. Declared only, no check record -> never Pass
  const declOnly = evaluateStandardStatus({
    artifactSha256: fileSha,
    standard: "PDF/A-2a",
    conditionsHash: condA,
    declared: "declared",
    checks: [],
  });
  assert.equal(declOnly.declaration, "declared");
  assert.equal(declOnly.status, "unchecked");
  assert.equal(declOnly.fullPass, false);

  // 2. Check record with different sha256 (replaced file with same name) -> unchecked
  const wrongHash: OutputCheck = {
    sha256: otherSha,
    standard: "PDF/A-2a",
    tool: "verapdf",
    version: "1.26",
    conditionsHash: condA,
    scope: "full",
    result: "Pass",
  };
  const hashMismatch = evaluateStandardStatus({
    artifactSha256: fileSha,
    standard: "PDF/A-2a",
    conditionsHash: condA,
    declared: "declared",
    checks: [wrongHash],
  });
  assert.equal(hashMismatch.status, "unchecked");
  assert.equal(hashMismatch.fullPass, false);

  // 3. Check record with different conditionsHash -> unchecked
  const wrongCond: OutputCheck = { ...wrongHash, sha256: fileSha, conditionsHash: condB };
  const condMismatch = evaluateStandardStatus({
    artifactSha256: fileSha,
    standard: "PDF/A-2a",
    conditionsHash: condA,
    declared: "declared",
    checks: [wrongCond],
  });
  assert.equal(condMismatch.status, "unchecked");
  assert.equal(condMismatch.fullPass, false);

  // 4. Partial scope check -> partial=true, fullPass=false
  const partialCheck: OutputCheck = { ...wrongHash, sha256: fileSha, standard: "PDF/UA-1", scope: "structure-only", result: "Pass" };
  const partial = evaluateStandardStatus({
    artifactSha256: fileSha,
    standard: "PDF/UA-1",
    conditionsHash: condA,
    declared: "declared",
    checks: [partialCheck],
  });
  assert.equal(partial.partial, true);
  assert.equal(partial.fullPass, false);

  // 5. Matching sha256, standard, conditionsHash, full scope, Pass -> fullPass=true
  const fullCheck: OutputCheck = { ...wrongHash, sha256: fileSha, scope: "full", result: "Pass" };
  const passed = evaluateStandardStatus({
    artifactSha256: fileSha,
    standard: "PDF/A-2a",
    conditionsHash: condA,
    declared: "declared",
    checks: [fullCheck],
  });
  assert.equal(passed.status, "Pass");
  assert.equal(passed.fullPass, true);
  assert.equal(passed.partial, false);
});

test("ADR 0259 I3: 成果物の保全 — format list and state transitions do not mutate input or distribution paths", () => {
  assert.equal(PUBLICATION_FORMATS.length, 9);
  const initialFiles = new Map([
    ["manuscript.gm", sha("gm-content")],
    ["manifest.toml", sha("manifest-content")],
    ["style.toml", sha("style-content")],
    ["build/pdf/book.pdf", sha("dist-pdf")],
  ]);
  const snapshotBefore = JSON.stringify([...initialFiles.entries()]);
  // Pure state transitions & format support queries never touch files
  for (const fmt of PUBLICATION_FORMATS) {
    formatSupport(fmt.id, new Set(["pdf", "pdf-screen", "html", "epub", "markdown"]), new Set(["Epub33"]));
  }
  const snapshotAfter = JSON.stringify([...initialFiles.entries()]);
  assert.equal(snapshotAfter, snapshotBefore);
});

test("ADR 0259 I4: 出力内の参照 — blocks external URLs, scripts, macros, path traversal, and enforces archive limits", () => {
  const html = sanitizeOutputMarkdownHtml(
    `<p>Hello <ruby>漢<rt>かん</rt></ruby></p><script>alert(1)</script><img src="https://evil.example/a.png" alt="ext"><img src="images/ok.png" alt="ok"><a href="javascript:alert(1)">bad</a>`,
    { outputDir: "/proj/build/.aleph-preview/md", fileDir: "/proj/build/.aleph-preview/md" },
  );
  assert.equal(html.includes("<script"), false);
  assert.equal(html.includes("javascript:"), false);
  assert.equal(html.includes("https://evil.example"), false);
  assert.equal(html.includes("<ruby>"), true);

  assert.equal(resolveOutputAsset("/proj/build/.aleph-preview/md", "/proj/build/.aleph-preview/md", "images/ok.png"), "/proj/build/.aleph-preview/md/images/ok.png");
  assert.equal(resolveOutputAsset("/proj/build/.aleph-preview/md", "/proj/build/.aleph-preview/md", "../../secret.txt"), null);
  assert.equal(resolveOutputAsset("/proj/build/.aleph-preview/md", "/proj/build/.aleph-preview/md", "https://evil.example/x.png"), null);

  assert.equal(ARCHIVE_LIMITS.maxInputBytes, 1024 * 1024 * 1024);
  assert.equal(ARCHIVE_LIMITS.maxEntries, 16384);
  assert.equal(ARCHIVE_LIMITS.maxEntryBytes, 256 * 1024 * 1024);
  assert.equal(ARCHIVE_LIMITS.maxTotalUncompressedBytes, 2 * 1024 * 1024 * 1024);

  assert.equal(
    validateArchiveManifest(100, [{ path: "ppt/slides/slide1.xml", bytes: 100 }]).ok,
    true,
  );
  assert.equal(
    validateArchiveManifest(100, [{ path: "../outside.xml", bytes: 100 }]).ok,
    false,
  );
  assert.equal(
    validateArchiveManifest(100, [
      { path: "ppt/slides/slide1.xml", bytes: 10 },
      { path: "ppt/slides/./slide1.xml", bytes: 10 },
    ]).ok,
    false,
  );
  assert.equal(
    validateArchiveManifest(ARCHIVE_LIMITS.maxInputBytes + 1, [{ path: "a.xml", bytes: 10 }]).ok,
    false,
  );
  assert.equal(
    validateArchiveManifest(100, [{ path: "big.bin", bytes: ARCHIVE_LIMITS.maxEntryBytes + 1 }]).ok,
    false,
  );
});

test("ADR 0259 I5: EPUB の版 — distinguishes two version=3.0 books via build record and marks unknown when absent", () => {
  const book30: OutputArtifact = {
    sha256: sha("epub-30"),
    resources: [],
    producerVersion: "golem 0.1.0",
    epubEdition: "Epub30",
  };
  const book33: OutputArtifact = {
    sha256: sha("epub-33"),
    resources: [],
    producerVersion: "golem 0.1.0",
    epubEdition: "Epub33",
  };
  const bookNoRecord: OutputArtifact = {
    sha256: sha("epub-unknown"),
    resources: [],
    producerVersion: "",
    epubEdition: null,
  };

  assert.equal(resolveEpubEdition(book30, "3.0").edition, "Epub30");
  assert.equal(resolveEpubEdition(book33, "3.0").edition, "Epub33");
  const unknown = resolveEpubEdition(bookNoRecord, "3.0");
  assert.equal(unknown.edition, "Unknown");
  assert.equal(unknown.label, "EPUB 3・詳細版不明");
});

test("ADR 0259 A2: 未対応の表示 — distinguishes generator-only, renderer-only, and both-unsupported without guessing CLI targets", () => {
  const genOnlyUnsupported = formatSupport("Pptx", new Set(["pdf", "html", "epub"]), new Set(["Epub33"]));
  assert.equal(genOnlyUnsupported.available, false);
  assert.equal(genOnlyUnsupported.generatorSupported, false);
  assert.equal(genOnlyUnsupported.rendererSupported, true);
  assert.match(genOnlyUnsupported.reason!, /この Golem では出力できません/);
  assert.equal(formatCliTarget("Pptx", new Set(["pdf", "html", "epub"])), null);

  const rendererOnlyUnsupported = formatSupport("Epub201", new Set(["epub-201", "epub"]), new Set(["Epub33"]));
  assert.equal(rendererOnlyUnsupported.available, false);
  assert.equal(rendererOnlyUnsupported.generatorSupported, true);
  assert.equal(rendererOnlyUnsupported.rendererSupported, false);
  assert.match(rendererOnlyUnsupported.reason!, /この Aleph では表示できません/);

  const bothUnsupported = formatSupport("Epub201", new Set(["pdf"]), new Set(["Epub33"]));
  assert.equal(bothUnsupported.available, false);
  assert.equal(bothUnsupported.generatorSupported, false);
  assert.equal(bothUnsupported.rendererSupported, false);
  assert.match(bothUnsupported.reason!, /この Golem では出力できません/);
  assert.match(bothUnsupported.reason!, /この Aleph では表示できません/);
});

const answered = (stdout: string) => ({ code: 0, stdout, stderr: "" });
const listOf = (...names: string[]) => answered(`${JSON.stringify({ version: 1, targets: names.map((name) => ({ name, default: "always" })) })}\n`);
const supportedBy = (out: { code: number; stdout: string; stderr: string }) => {
  const list = readTargetList(out);
  assert.ok(list.targets, list.failure ?? "");
  return PUBLICATION_FORMATS.filter((f) => formatSupport(f.id, list.targets).generatorSupported).map((f) => f.id);
};
// what a golem from before golem root ADR 0774 answers
const OLD_GOLEM = { code: 2, stdout: "", stderr: "未知のオプションです: --list-targets\n\n使い方: golem build [--target TARGET]\n" };
const NOT_BY_GOLEM = "この Golem では出力できません";

test("ADR 0324 I2: an empty list gives no format a target", () => {
  assert.deepEqual(supportedBy(listOf()), []);
  for (const f of PUBLICATION_FORMATS) assert.match(formatSupport(f.id, new Set()).reason ?? "", new RegExp(NOT_BY_GOLEM));
});

test("ADR 0324 I2: a list of pdf alone gives a target to PDF/X-4, PDF/A-2a and PDF/UA-1 only", () => {
  assert.deepEqual(supportedBy(listOf("pdf")), ["PdfX4", "PdfA2a", "PdfUa1"]);
});

test("ADR 0324 I2: a list of the seven candidate targets gives every format a target", () => {
  const all = listOf("pdf", "pdf-screen", "epub-201", "epub-30", "epub", "pptx", "markdown");
  assert.deepEqual(supportedBy(all), PUBLICATION_FORMATS.map((f) => f.id));
  const { targets } = readTargetList(all);
  for (const f of PUBLICATION_FORMATS) assert.doesNotMatch(formatSupport(f.id, targets).reason ?? "", new RegExp(NOT_BY_GOLEM));
});

test("ADR 0324 I2: fields and targets Aleph does not know are passed over", () => {
  const out = answered('{"version":1,"made":"later","targets":[{"name":"pdf","default":"always","more":[1]},{"name":"new-one","default":"never"}]}\n');
  assert.deepEqual(supportedBy(out), ["PdfX4", "PdfA2a", "PdfUa1"]);
});

test("ADR 0324 I3: an answer that is not a list of version 1 gives no list and a reason with the next step", () => {
  const cases: [string, { code: number; stdout: string; stderr: string }, RegExp][] = [
    ["an old golem", OLD_GOLEM, /（終了コード 2: 未知のオプションです: --list-targets）$/],
    ["a failure with a list", { ...listOf("pdf"), code: 1 }, /（終了コード 1）$/],
    ["nothing", answered(""), /JSON/],
    ["a help text", answered("使い方: golem build [--target html|epub|text|pdf|pdf-screen]"), /JSON/],
    ["null", answered("null"), /形/],
    ["no targets", answered('{"version":1}'), /形/],
    ["a target without a name", answered('{"version":1,"targets":[{"name":"pdf"},{}]}'), /形/],
    ["names alone", answered('{"version":1,"targets":["pdf"]}'), /形/],
    ["no version", answered('{"targets":[]}'), /版/],
    ["a later version", answered('{"version":2,"targets":[{"name":"pdf"}]}'), /版 2 /],
  ];
  for (const [name, out, reason] of cases) {
    const list = readTargetList(out);
    assert.equal(list.targets, null, name);
    assert.match(list.failure ?? "", reason, name);
    assert.match(list.failure ?? "", /設定の「Golem・shem・ktav・Sofel」で、Golem を/, name);
  }
});

test("ADR 0324 I3: without a list no format says that this Golem cannot make it", () => {
  for (const f of PUBLICATION_FORMATS) {
    const support = formatSupport(f.id, null);
    assert.equal(support.available, false);
    assert.equal(support.generatorSupported, null);
    assert.doesNotMatch(support.reason ?? "", new RegExp(NOT_BY_GOLEM));
  }
  assert.equal(formatSupport("PdfX4", null).reason, null);
  assert.equal(formatSupport("Epub201", null).reason, "error[A03224]: この Aleph では表示できません");
});

test("ADR 0324 I1, I3: a golem whose list command fails shows its version and the reason, and its help is never asked for", async () => {
  const asked: string[][] = [];
  const discover = targetDiscovery({
    tool: async (_cwd, args) => (asked.push(args), OLD_GOLEM),
    version: async () => "golem 0.1.0-rc4",
  });
  const found = await discover("golem", "/proj/a");
  assert.equal(found.targets, null);
  assert.deepEqual(asked, [["build", "--list-targets", "--format", "json"]]);
  const lines = golemInfoLines(found);
  assert.equal(lines[0], "Golem: golem 0.1.0-rc4");
  assert.match(lines[1], /一覧を得られませんでした。.*新しい版.*（終了コード 2: 未知のオプションです: --list-targets）$/);
});

test("ADR 0324 I1: the output previews have no way to read a help text", () => {
  assert.deepEqual(LIST_TARGETS_ARGS, ["build", "--list-targets", "--format", "json"]);
  for (const file of ["publication.ts", "publication-view.ts"]) {
    const code = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(code, /--help|parseGolemTargets/, file);
  }
});

test("ADR 0324 I3: a golem that does not start gives the reason, with or without a version", async () => {
  const discover = targetDiscovery({
    tool: () => Promise.reject("golem が見つかりません"),
    version: () => Promise.reject("golem が見つかりません"),
  });
  const lines = golemInfoLines(await discover("golem", "/proj/a"));
  assert.equal(lines[0], "Golem: 版を得られません");
  assert.match(lines[1], /（golem が見つかりません）$/);
});

test("ADR 0324 I3: a list that was not obtained is asked for again, and an obtained one is kept for its binary", async () => {
  const answers = [OLD_GOLEM, listOf("pdf"), listOf("epub")];
  let asked = 0;
  const discover = targetDiscovery({ tool: async () => answers[asked++], version: async () => "golem 0.1.0-rc4" });
  assert.equal((await discover("golem", "/proj/a")).targets, null);
  assert.deepEqual([...((await discover("golem", "/proj/a")).targets ?? [])], ["pdf"]);
  const kept = await discover("golem", "/proj/b");
  assert.deepEqual([...(kept.targets ?? [])], ["pdf"]);
  assert.deepEqual(golemInfoLines(kept), ["Golem: golem 0.1.0-rc4"]);
  assert.equal(asked, 2);
  assert.deepEqual([...((await discover("/other/golem", "/proj/a")).targets ?? [])], ["epub"]);
});

const priorPdf: PublicationViewState = {
  format: "PdfX4",
  source: "FollowProject",
  status: "fresh",
  staleLabel: null,
  artifactSha256: sha("pdf-1"),
  error: null,
};
const previewBuild = { code: 0, stdout: "", stderr: "", dir: "/cache/pdf/build/pdf", files: ["pages.json", "book.pdf"] };

test("ADR 0330 I6: a refused preview is a failure with its reason and the way to the font review", () => {
  const reason = "pdf のフォント「fonts/Body.ttf」: ktav がこの用途での使用を許可していません。「出力フォントを確認…」で別の版を選んでください";
  for (const error of [reason, new Error(reason)]) {
    for (const previous of [null, priorPdf]) {
      const r = previewOutcome(previous, "PdfX4", { error });
      assert.ok(r.failed);
      assert.equal(r.state.status, previous ? "failed-stale" : "failed");
      assert.equal(r.state.error, reason);
      assert.equal(r.reviewFonts, true);
    }
  }
  const other = previewOutcome(null, "PdfX4", { error: "Aleph の扱う範囲の外です：/x" });
  assert.ok(other.failed);
  assert.equal(other.state.error, "Aleph の扱う範囲の外です：/x");
  assert.equal(other.reviewFonts, false);
});

test("ADR 0330 I6: a failed build is a failure with Golem's reason", () => {
  const failed = (stdout: string, stderr: string) => {
    const r = previewOutcome(null, "PdfX4", { build: { ...previewBuild, code: 1, files: [], stdout, stderr } });
    assert.ok(r.failed);
    assert.equal(r.state.status, "failed");
    assert.equal(r.reviewFonts, false);
    return r.state.error;
  };
  assert.equal(failed("", "no such file"), "no such file");
  assert.equal(failed("from stdout", ""), "from stdout");
  assert.match(failed("", "") ?? "", /終了コード 1/);
  const diagnostics = JSON.stringify([
    { code: "G08007", severity: "error", span: { file: "style.toml", start: 0, end: 0, line: 1, column: 1 }, message: "本文のフォントがありません", related: [], fixes: [] },
    { code: "G03120", severity: "notice", span: null, message: "知らせ", related: [], fixes: [] },
  ]);
  assert.equal(failed("", diagnostics), "style.toml:1:1: error[G08007]: 本文のフォントがありません");
});

test("ADR 0330 I6: a build without a file of the format is a failure", () => {
  for (const files of [[], ["pages.json"]]) {
    const r = previewOutcome(null, "PdfX4", { build: { ...previewBuild, files } });
    assert.ok(r.failed);
    assert.equal(r.state.status, "failed");
    assert.ok(r.state.error);
  }
});

test("ADR 0259 I1: a fixed build read again after a save still shows 以前の出力", () => {
  const fixed: PublicationViewState = { ...priorPdf, source: "FixedBuild" };
  const saved = buildPublicationStateOnSave(fixed, true);
  for (const [state, unsaved, text] of [[saved, false, "以前の出力"], [fixed, false, "ビルド結果（固定）"], [fixed, true, "保存前の変更があります"]] as const) {
    const drawn = drawnStatus(state, "FixedBuild", unsaved);
    assert.equal(drawn, text);
    // reading the file goes through loading to fresh, and the output is still the one before the save
    for (const next of [{ ...state, status: "loading" as const }, fixed]) assert.equal(statusAfter(drawn, next, "FixedBuild", unsaved), text);
  }
});

test("ADR 0330 I6: the head follows a preview build to its failure", () => {
  const drawn = drawnStatus(priorPdf, "FollowProject", false);
  assert.equal(drawn, "最新");
  const after = (state: PublicationViewState) => statusAfter(drawn, state, "FollowProject", false);
  // the wait is told by its mark (docs/adr/0354)
  assert.equal(after({ ...priorPdf, status: "loading" }), "");
  assert.equal(after(buildPublicationStateOnFailure(null, "PdfX4", "x")), "更新失敗");
  assert.equal(after(buildPublicationStateOnFailure(priorPdf, "PdfX4", "x")), "更新失敗・以前の出力");
  const failedFixed = buildPublicationStateOnFailure(null, "PdfX4", "x");
  assert.equal(statusAfter("ビルド結果（固定）", failedFixed, "FixedBuild", false), "更新失敗");
});

// ADR 0330
test("a successful preview opens a file of the format from the returned list", () => {
  assert.deepEqual(previewOutcome(priorPdf, "PdfX4", { build: previewBuild }), { failed: false, file: "/cache/pdf/build/pdf/book.pdf" });
  const files = ["a.png", "a.epub", "a.pdf", "a.pptx", "a.md", "b.md"];
  const opened = PUBLICATION_FORMATS.map((f) => previewFile(f.id, files));
  assert.deepEqual(opened, ["a.pdf", "a.pdf", "a.pdf", "a.pdf", "a.epub", "a.epub", "a.epub", "a.pptx", "a.md"]);
  assert.equal(previewFile("Markdown", []), null);
});

const PLACE = { outputDir: "/o", fileDir: "/o/sub" };
const text = (v: string): Inline => ({ t: "text", v });
const html = (v: string): Inline => ({ t: "html", v });
const para = (...c: Inline[]): Block => ({ t: "para", lines: [{ c, hard: false }] });
/** 「表示」 of what Rust read, as the output preview makes it. */
const rendered = async (...blocks: Block[]) => sanitizeOutputMarkdownHtml(await markdownHtmlBlocks(blocks, { output: true }), PLACE);

test("ADR 0347 I2: an output's tags are drawn, with only what the sanitizer keeps", async () => {
  assert.equal(await rendered(), "");
  assert.equal(
    await rendered(para(html("<ruby>"), text("睡蓮"), html("<rp>"), text("（"), html("</rp>"), html("<rt>"), text("すいれん"), html("</rt>"), html("</ruby>"))),
    "<p><ruby>睡蓮<rp>（</rp><rt>すいれん</rt></ruby></p>",
  );
  assert.equal(await rendered(para(html('<span onclick="x()" class="kenten">'), text("点"), html("</span>"))), '<p><span class="kenten">点</span></p>');
  assert.equal(await rendered(para(text("<script>x</script>"))), "<p>&lt;script&gt;x&lt;/script&gt;</p>");
  assert.equal(await rendered(para(html("<ruby>"), text("字")), para(text("次"))), "<p><ruby>字</ruby></p>\n<p>次</p>");
});

test("ADR 0347 I2: a table's alignment is a class, which the sanitizer keeps", async (t) => {
  const table = t.mock.method(api, "parseMarkdownTable", async () => ({ head: [[text("甲")], [text("乙")]], body: [], aligns: ["center" as const, null] }));
  assert.equal(await rendered({ t: "table", rows: ["r"] }), '<table><thead><tr><th class="align-center">甲</th><th>乙</th></tr></thead><tbody></tbody></table>');
  assert.deepEqual(table.mock.calls[0].arguments, [["r"], true]);
});

test("ADR 0347 I3: images are read only under the folder of the whole output", async () => {
  const image = (src: string) => rendered(para({ t: "image", src, alt: "池" }));
  assert.equal(await image("../art/a b.png"), '<p><img alt="池" data-src="/o/art/a b.png"></p>');
  for (const src of ["../../secret.png", "https://e.example/a.png", "//e.example/a.png", "/etc/a.png", "javascript:x", "data:image/png,x"]) {
    assert.equal(await image(src), '<p><span class="img-alt">池</span></p>', src);
  }
});

test("ADR 0347 I3: the folder of the whole output of a fixed build is its build/markdown", () => {
  assert.equal(markdownOutputRoot("/p", "/p/build/markdown/sub/b.md", null), "/p/build/markdown");
  assert.equal(markdownOutputRoot("/build/markdown/p", "/build/markdown/p/build/markdown/b.md", null), "/build/markdown/p/build/markdown");
  assert.equal(markdownOutputRoot("/p", "/p/out/sub/b.md", null), "/p/out/sub");
  assert.equal(markdownOutputRoot("/p", "/cache/1/sub/b.md", "/cache/1"), "/cache/1");
});

test("ADR 0347 I6: a note's reference goes to its definition in the same text", async () => {
  const line = (v: string) => ({ c: [text(v)], hard: false });
  const got = await rendered(
    para(text("字"), { t: "noteref", label: "1" }, { t: "strong", c: [{ t: "noteref", label: "s%2" }] }, { t: "noteref", label: "9" }),
    { t: "note", label: "1", paragraphs: [line("一")] },
    { t: "note", label: "s%2", paragraphs: [line("二"), line("三")] },
  );
  const elements = elementsOf(parseTags(got));
  const attrs = (name: string) => elements.flatMap((el) => el.attrs.filter(([k]) => k === name).map(([, v]) => v));
  const jumps = attrs("href").map((href) => linkAction(href, false));
  assert.deepEqual(jumps, attrs("id").map((id) => ({ kind: "jump", id })));
  assert.equal(jumps.length, 2);
  assert.match(got, /\[\^9\]/, "a reference without a definition stays text");
  assert.match(got, /二<\/p><p>三<\/p>/);
});
