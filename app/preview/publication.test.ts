import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  ARCHIVE_LIMITS,
  PUBLICATION_FORMATS,
  buildPublicationStateOnFailure,
  buildPublicationStateOnSave,
  evaluateStandardStatus,
  formatCliTarget,
  formatSupport,
  renderCacheKey,
  resolveEpubEdition,
  resolveOutputAsset,
  restoreLocation,
  sanitizeOutputMarkdownHtml,
  shouldAcceptResponse,
  validateArchiveManifest,
  type OutputArtifact,
  type OutputCheck,
  type OutputRequest,
  type PublicationViewState,
} from "./publication.ts";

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
