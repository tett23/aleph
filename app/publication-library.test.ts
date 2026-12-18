import test from "node:test";
import assert from "node:assert/strict";
import {
  PURPOSES,
  filterBundlesByPurpose,
  isManuscriptHashMatched,
  parsePubDiagFile,
  recipeAvailabilityLabel,
  renderCiExportPlan,
  renderProfileDiffRows,
  renderPublicationPurposePanel,
  toggleBundleFeature,
  type BundleSummary,
  type CiExportPlan,
  type EmetRecipeSummary,
  type ResolvedProfile,
} from "./publication-library.ts";

const sampleBundle: BundleSummary = {
  id: "paper-english-acl-ieee",
  version: "1.0.0",
  purpose: "論文",
  title: "英語論文（ACL/IEEE風）",
  subtitle: "英文要旨と文献参照",
  description: "二段組の英語論文見本",
  disclaimer: "公式の投稿テンプレートではなく見本です。",
  tools: { golem: "0.9.0", panini: "0.2.0" },
  abi: { emet: 1 },
  files: { "chapters/01.gm": "a".repeat(64) },
  license: "MIT",
  license_source: "maintainer-verified",
  permissions: [],
  features: [
    {
      kind: "emet_function",
      id: "cite",
      name: "文献参照",
      description: "BibTeX 風の参照を展開する",
      enabled: true,
    },
  ],
  sample_highlights: ["英文要旨", "文献参照"],
};

test("ADR 0247 A2: purpose filter and offline catalog rendering include 6 purposes and sample disclaimer", () => {
  assert.equal(PURPOSES.length, 6);
  const filtered = filterBundlesByPurpose([sampleBundle], "論文", "ACL");
  assert.equal(filtered.length, 1);
  const html = renderPublicationPurposePanel([sampleBundle], "論文", sampleBundle.id, [], null);
  assert.match(html, /組版と panini 校正を試す/);
  assert.match(html, /見本を開く/);
  assert.match(html, /見本です/);
});

test("ADR 0247 I3: recipe availability labels distinguish bundled, available, and unavailable", () => {
  assert.equal(recipeAvailabilityLabel("bundled"), "同梱済み");
  assert.equal(recipeAvailabilityLabel("available"), "取得可能");
  assert.equal(recipeAvailabilityLabel("unavailable"), "取得不可");
  const recipes: EmetRecipeSummary[] = [
    {
      id: "numbers",
      purpose: "技術書",
      version: "1.0.0",
      source: "extensions/numbers.emet",
      requires: [],
      license: "MIT",
      permissions: [],
      files: {},
      availability: "bundled",
      unavailable_reason: null,
    },
  ];
  const html = renderPublicationPurposePanel([sampleBundle], "all", sampleBundle.id, recipes, null);
  assert.match(html, /同梱済み/);
});

test("ADR 0247 I1: toggling feature returns a new immutable bundle without mutating original", () => {
  const updated = toggleBundleFeature(sampleBundle, "cite", false);
  assert.equal(updated.features[0]?.enabled, false);
  assert.equal(sampleBundle.features[0]?.enabled, true);
});

test("ADR 0247 I2: profile diff rows and hash matching guard stale proofreading results", () => {
  assert.equal(isManuscriptHashMatched("h1", "h1", "c1", "c1"), true);
  assert.equal(isManuscriptHashMatched("h1", "h2", "c1", "c1"), false);
  assert.equal(isManuscriptHashMatched("h1", "h1", "c1", "c2"), false);

  const resolved: ResolvedProfile = {
    selection: { label: "label-a", series: null, book: "book-1", role: "role-proof", author: "author-x" },
    missing_fonts: ["MissingFont"],
    unrunnable_extensions: ["ext.wasm"],
    diff_from_previous: [
      { key: "preflight", before: "old.toml", after: "new.toml", origin: ["role:role-proof"], locked: false },
    ],
  };
  const html = renderProfileDiffRows(resolved);
  assert.match(html, /preflight/);
  assert.match(html, /role:role-proof/);
  assert.match(html, /MissingFont/);
  assert.match(html, /ext\.wasm/);
});

test("ADR 0247 A2: renderCiExportPlan renders docker command, workflow yaml, included files, and missing-manifest notice", () => {
  const plan: CiExportPlan = {
    docker_sh: "docker run --rm --network none --read-only ghcr.io/tett23/golem@sha256:abc",
    docker_powershell: "docker run --rm --network none --read-only ghcr.io/tett23/golem@sha256:abc",
    workflow_yaml: "name: publication\npermissions:\n  contents: read\n",
    workflow_exists: true,
    bundled_resources: ["style.toml", "preflight.toml"],
    license: "MIT",
    lock_files: ["publication.lock.json"],
  };
  const planHtml = renderCiExportPlan(plan);
  assert.match(planHtml, /docker run --rm --network none/);
  assert.match(planHtml, /contents: read/);
  assert.match(planHtml, /style\.toml/);
  assert.match(planHtml, /publication\.lock\.json/);
  assert.match(planHtml, /上書きしません/);

  const noticeHtml = renderCiExportPlan(null, "配布目録（公式 Docker イメージ）が未設定のため CI への書き出しを止めました。");
  assert.match(noticeHtml, /pub-warning/);
  assert.match(noticeHtml, /配布目録/);

  const panelWithPlan = renderPublicationPurposePanel([sampleBundle], "all", sampleBundle.id, [], null, { plan });
  assert.match(panelWithPlan, /pub-ci-plan/);
  assert.equal(parsePubDiagFile("chapters/01.gm:12"), "chapters/01.gm");
});
