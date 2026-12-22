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
  type Preflight,
  type ResolvedProfile,
  type TrialFailure,
  type TrialResult,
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

const trialHtml = (failures: TrialFailure[], preflight: Preflight): string => {
  const trial: TrialResult = {
    target_dir: "/tmp/trial",
    build_ok: !failures.some((f) => f.stage === "build"),
    preflight,
    failures,
    status: failures.length ? "failed" : "passed_zero",
    diagnostics: [],
    spread_pages: [],
    cleared_previous: false,
  };
  return renderPublicationPurposePanel([sampleBundle], "all", sampleBundle.id, [], trial);
};

test("ADR 0326 I2: a failed trial shows each failed stage, the next step and the escaped text of the tool", () => {
  const build = { stage: "build", message: "style.toml:1:1: error[G08007]: <本文> のフォントがありません" } as const;
  const panini = { stage: "panini", message: "panini が見つかりません。" } as const;
  const unrun = { status: "unrun", message: null } as const;

  const onlyBuild = trialHtml([build], unrun);
  assert.match(onlyBuild, /組版に失敗しました。[^（]*「再検査」を押してください。（style\.toml:1:1: error\[G08007\]: &lt;本文&gt; のフォントがありません）/);
  assert.doesNotMatch(onlyBuild, /panini 校正に失敗しました/);

  const onlyPanini = trialHtml([panini], { status: "passed", pdf_x_checked: true });
  assert.match(onlyPanini, /panini 校正に失敗しました。[^（]*（panini が見つかりません。）/);
  assert.doesNotMatch(onlyPanini, /組版に失敗しました/);

  const both = trialHtml([build, panini], unrun);
  assert.ok(both.indexOf("組版に失敗しました") < both.indexOf("panini 校正に失敗しました"));
  assert.doesNotMatch(trialHtml([], { status: "passed", pdf_x_checked: true }), /失敗しました/);
});

test("ADR 0326 I3: the preflight of a trial that was not typeset is shown as not run", () => {
  const html = trialHtml([{ stage: "build", message: "G08007" }], { status: "unrun", message: null });
  assert.match(html, /入稿条件 \(preflight\): 未実行/);
  assert.doesNotMatch(html, /合格/);
});

const PDF_X_GUIDANCE = "印刷所に PDF/X-4（印刷用の PDF の規格）で入稿する本では、preflight.toml の先頭の説明に従って設定を直してください。";

test("ADR 0335 I1: a passed preflight that left PDF/X-4 out says so and what to do", () => {
  const html = trialHtml([], { status: "passed", pdf_x_checked: false });
  assert.ok(html.includes(`<p>入稿条件 (preflight): 合格（PDF/X-4 は未検査）</p><p>${PDF_X_GUIDANCE}</p>`), html);
  assert.doesNotMatch(html, /pub-warning/);
});

test("ADR 0335 I2: a preflight that checked PDF/X-4, failed or did not run says nothing of PDF/X-4", () => {
  const cases: [Preflight, string][] = [
    [{ status: "passed", pdf_x_checked: true }, "合格"],
    [{ status: "failed", message: "error[G09013]" }, "不合格"],
    [{ status: "unrun", message: null }, "未実行"],
    [{ status: "unrun", message: "golem を動かせませんでした" }, "未実行"],
  ];
  for (const [preflight, label] of cases) {
    const html = trialHtml([], preflight);
    assert.ok(html.includes(`<p>入稿条件 (preflight): ${label}</p>`), html);
    assert.doesNotMatch(html, /未検査|PDF\/X-4/);
  }
});

// ADR 0326: the preflight shows what golem answered, with its text
test("the preflight of a trial shows the result and the text of golem", () => {
  assert.match(trialHtml([], { status: "passed", pdf_x_checked: true }), /入稿条件 \(preflight\): 合格/);
  assert.match(
    trialHtml([], { status: "failed", message: "error[G09014]" }),
    /入稿条件 \(preflight\): 不合格[\s\S]*入稿条件を満たしていません。[^（]*（error\[G09014\]）/,
  );
  assert.match(
    trialHtml([], { status: "unrun", message: "golem を動かせませんでした" }),
    /入稿条件 \(preflight\): 未実行[\s\S]*入稿条件を検査できませんでした。[^（]*（golem を動かせませんでした）/,
  );
});
