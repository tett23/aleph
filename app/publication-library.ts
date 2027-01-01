// Publication library UI helpers and state (docs/adr/0247).
// Pure functions for purpose catalog, Emet recipe status, one-click trial state,
// publication profile diffing, panini lint profile selection, and CI handoff.
import { withCause } from "./messages.ts";
import { esc } from "./esc.ts";

export type PurposeName = "縦組み文芸" | "技術書" | "新書" | "学術書" | "論文" | "図録";

export type FeatureKind = "emet_function" | "emet_filter" | "wasm_plugin" | "regex_preset";

export type BundleFeature = {
  kind: FeatureKind;
  id: string;
  name: string;
  description: string;
  enabled: boolean;
};

export type BundleSummary = {
  id: string;
  version: string;
  purpose: PurposeName;
  title: string;
  subtitle: string;
  description: string;
  disclaimer: string | null;
  tools: Record<string, string>;
  abi: Record<string, number>;
  files: Record<string, string>;
  license: string;
  license_source: string;
  permissions: string[];
  features: BundleFeature[];
  sample_highlights: string[];
};

export type RecipeAvailability = "bundled" | "available" | "unavailable";

export type EmetRecipeSummary = {
  id: string;
  purpose: string;
  version: string;
  source: string;
  requires: string[];
  license: string;
  permissions: string[];
  files: Record<string, string>;
  availability: RecipeAvailability;
  unavailable_reason: string | null;
};

export type Selection = {
  label?: string | null;
  series?: string | null;
  book?: string | null;
  role?: string | null;
  author?: string | null;
};

export type Lint =
  | { kind: "inherit" }
  | { kind: "select"; id: string; version: string }
  | { kind: "off" };

export type TrialStatus = "unrun" | "failed" | "passed_zero" | "passed_with_diagnostics";

export type TrialDiagnostic = {
  file: string;
  line: number;
  code: string;
  message: string;
  severity: string;
  resolved: boolean;
};

export type TrialStage = "build" | "panini";

/** A failed stage of a trial with the text of the tool that failed (docs/adr/0326). */
export type TrialFailure = { stage: TrialStage; message: string };

/** What `golem preflight` found, or why it gave no result (docs/adr/0326), and whether a pass covers PDF/X-4 (docs/adr/0335). */
export type Preflight =
  | { status: "unrun"; message: string | null }
  | { status: "passed"; pdf_x_checked: boolean }
  | { status: "failed"; message: string };

export type TrialResult = {
  target_dir: string;
  build_ok: boolean;
  preflight: Preflight;
  failures: TrialFailure[];
  status: TrialStatus;
  diagnostics: TrialDiagnostic[];
  spread_pages: string[];
  cleared_previous: boolean;
};

export type FieldDiff = {
  key: string;
  before: string;
  after: string;
  origin: string[];
  locked: boolean;
};

export type ResolvedProfile = {
  selection: Selection;
  missing_fonts: string[];
  unrunnable_extensions: string[];
  diff_from_previous: FieldDiff[];
};

export type CiExportPlan = {
  docker_sh: string;
  docker_powershell: string;
  workflow_yaml: string;
  workflow_exists: boolean;
  bundled_resources: string[];
  license: string;
  lock_files: string[];
};

export type SampleOpenResult = {
  dest_dir: string;
  files: string[];
};

export const PURPOSES: readonly PurposeName[] = [
  "縦組み文芸",
  "技術書",
  "新書",
  "学術書",
  "論文",
  "図録",
];

const AVAILABILITY_LABELS: Record<RecipeAvailability, string> = {
  bundled: "同梱済み",
  available: "取得可能",
  unavailable: "取得不可",
};

const TRIAL_STATUS_LABELS: Record<TrialStatus, string> = {
  unrun: "未実行",
  failed: "失敗",
  passed_zero: "指摘ゼロ",
  passed_with_diagnostics: "指摘あり",
};

const TRIAL_STAGE_LABELS: Record<TrialStage, string> = {
  build: "組版",
  panini: "panini 校正",
};

const PREFLIGHT_LABELS: Record<Preflight["status"], string> = {
  unrun: "未実行",
  passed: "合格",
  failed: "不合格",
};

const FEATURE_KIND_LABELS: Record<FeatureKind, string> = {
  emet_function: "Emet 関数",
  emet_filter: "Emet フィルタ (.gm 糖衣構文)",
  wasm_plugin: "Wasm プラグイン",
  regex_preset: "正規表現プリセット",
};

export function filterBundlesByPurpose(
  bundles: readonly BundleSummary[],
  purpose: PurposeName | "all",
  query = "",
): BundleSummary[] {
  const q = query.trim().toLocaleLowerCase();
  return bundles.filter((b) => {
    if (purpose !== "all" && b.purpose !== purpose) return false;
    if (!q) return true;
    return [b.id, b.title, b.subtitle, b.description, b.purpose, ...b.sample_highlights]
      .some((v) => v.toLocaleLowerCase().includes(q));
  });
}

export function recipeAvailabilityLabel(availability: RecipeAvailability): string {
  return AVAILABILITY_LABELS[availability];
}

export function trialStatusLabel(status: TrialStatus): string {
  return TRIAL_STATUS_LABELS[status];
}

export function toggleBundleFeature(
  bundle: BundleSummary,
  featureId: string,
  enabled: boolean,
): BundleSummary {
  return {
    ...bundle,
    features: bundle.features.map((f) => (f.id === featureId ? { ...f, enabled } : { ...f })),
  };
}

export function isManuscriptHashMatched(
  expectedTextHash: string,
  actualTextHash: string,
  expectedConfigHash: string,
  actualConfigHash: string,
): boolean {
  return expectedTextHash === actualTextHash && expectedConfigHash === actualConfigHash;
}

export function parsePubDiagFile(diagAttr: string): string | null {
  const sep = diagAttr.lastIndexOf(":");
  if (sep <= 0) return null;
  const file = diagAttr.slice(0, sep).trim();
  return file.length > 0 ? file : null;
}

export function renderCiExportPlan(
  plan: CiExportPlan | null,
  error?: string | null,
): string {
  if (error) {
    return `<section class="pub-ci-plan"><p class="pub-warning">${esc(error)}</p></section>`;
  }
  if (!plan) return "";
  const workflowNote = plan.workflow_exists
    ? "既存の .github/workflows/publication.yml があります（上書きしません）。"
    : ".github/workflows/publication.yml を新規作成します。";
  const included = [...plan.bundled_resources, ...plan.lock_files];
  return `<section class="pub-ci-plan">
    <h5>CI への書き出し計画</h5>
    <p>${esc(workflowNote)} ・ ライセンス: ${esc(plan.license)}</p>
    <h6>Docker コマンド (sh)</h6>
    <pre class="pub-docker-sh"><code>${esc(plan.docker_sh)}</code></pre>
    <h6>Docker コマンド (PowerShell)</h6>
    <pre class="pub-docker-ps"><code>${esc(plan.docker_powershell)}</code></pre>
    <h6>GitHub Actions ワークフロー</h6>
    <pre class="pub-workflow-yaml"><code>${esc(plan.workflow_yaml)}</code></pre>
    <h6>同梱ファイル</h6>
    <ul>${included.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
  </section>`;
}

/** What happened and what to do next, with the tool's text after them (docs/adr/0189, docs/adr/0326). */
const trialWarning = (message: string): string => `<p class="pub-warning pub-trial-error">${esc(message)}</p>`;

const renderTrialFailures = (failures: readonly TrialFailure[]): string =>
  failures.map((f) => trialWarning(withCause(`error[A21015]: ${TRIAL_STAGE_LABELS[f.stage]}に失敗しました。文を読み、見本のファイルか設定を直してから「再検査」を押してください`, f.message))).join("");

/** A pass that left PDF/X-4 out, and what to do for a book that needs it (docs/adr/0335). */
const PDF_X_UNCHECKED =
  `<p>入稿条件 (preflight): ${PREFLIGHT_LABELS.passed}（PDF/X-4 は未検査）</p>` +
  "<p>印刷所に PDF/X-4（印刷用の PDF の規格）で入稿する本では、preflight.toml の先頭の説明に従って設定を直してください。</p>";

const renderPreflight = (preflight: Preflight): string => {
  if (preflight.status === "passed" && !preflight.pdf_x_checked) return PDF_X_UNCHECKED;
  const label = `<p>入稿条件 (preflight): ${PREFLIGHT_LABELS[preflight.status]}</p>`;
  if (preflight.status === "failed") return label + trialWarning(withCause("error[A21016]: 入稿条件を満たしていません。文を読み、見本のファイルか設定を直してから「再検査」を押してください", preflight.message));
  if (preflight.status === "unrun" && preflight.message) return label + trialWarning(withCause("error[A21017]: 入稿条件を検査できませんでした。文を読み、見本のファイルか設定を直してから「再検査」を押してください", preflight.message));
  return label;
};

export function renderPublicationPurposePanel(
  bundles: readonly BundleSummary[],
  selectedPurpose: PurposeName | "all",
  selectedBundleId: string | null,
  recipes: readonly EmetRecipeSummary[],
  trial: TrialResult | null,
  ci?: { plan?: CiExportPlan | null; error?: string | null } | null,
): string {
  const purposeButtons = [
    `<button type="button" data-pub-purpose="all" aria-pressed="${selectedPurpose === "all"}">すべて</button>`,
    ...PURPOSES.map(
      (p) =>
        `<button type="button" data-pub-purpose="${esc(p)}" aria-pressed="${selectedPurpose === p}">${esc(p)}</button>`,
    ),
  ].join("");

  const cards = bundles
    .map((b) => {
      const selected = b.id === selectedBundleId;
      const showBadge = b.purpose !== b.title;
      return `<article class="pub-bundle-card" data-pub-bundle="${esc(b.id)}" aria-selected="${selected}">
        <header class="pub-card-head">
          ${showBadge ? `<span class="pub-purpose-badge">${esc(b.purpose)}</span>` : ""}
          <h4 class="pub-card-title">${esc(b.title)}</h4>
          ${b.subtitle ? `<p class="pub-card-subtitle">${esc(b.subtitle)}</p>` : ""}
        </header>
        <p class="pub-card-desc">${esc(b.description)}</p>
        ${b.disclaimer ? `<p class="pub-disclaimer">${esc(b.disclaimer)}</p>` : ""}
        <p class="pub-meta">版 ${esc(b.version)} ・ ライセンス: ${esc(b.license)}</p>
        <div class="pub-actions">
          <button type="button" class="pub-btn-primary" data-pub-action="open-sample" data-pub-id="${esc(b.id)}" title="保存先を選んで見本プロジェクトを複製し、Aleph で開きます">見本を開く</button>
          <button type="button" data-pub-action="try-trial" data-pub-id="${esc(b.id)}" title="一時ディレクトリで組版と panini 校正を実行し、下に結果を表示します">組版と panini 校正を試す</button>
          <button type="button" data-pub-action="ci-export" data-pub-id="${esc(b.id)}" title="CI 用ワークフローの書き出し内容を下でプレビューします">CI に書き出す</button>
        </div>
      </article>`;
    })
    .join("");

  const active = bundles.find((b) => b.id === selectedBundleId) ?? bundles[0] ?? null;
  const featuresHtml = active
    ? `<section class="pub-features"><h5>拡張・プリセット (${esc(active.title)})</h5><ul>${active.features
        .map(
          (f) =>
            `<li><label><input type="checkbox" data-pub-feature="${esc(f.id)}" ${f.enabled ? "checked" : ""}>
              <strong>${esc(f.name)}</strong> (${esc(FEATURE_KIND_LABELS[f.kind])}): ${esc(f.description)}</label></li>`,
        )
        .join("")}</ul></section>`
    : "";

  const recipesHtml = recipes.length
    ? `<section class="pub-recipes"><h5>Emet レシピ目録 (ADR 0669)</h5><ul>${recipes
        .map(
          (r) =>
            `<li data-pub-recipe="${esc(r.id)}">
              <strong>${esc(r.id)}</strong> (${esc(r.purpose)}・版 ${esc(r.version)}) —
              <span>${esc(recipeAvailabilityLabel(r.availability))}</span>
              ${r.permissions.length ? `・必要権限: ${esc(r.permissions.join(", "))}` : ""}
              ${r.unavailable_reason ? ` — ${esc(r.unavailable_reason)}` : ""}
            </li>`,
        )
        .join("")}</ul></section>`
    : "";

  const trialHtml = trial
    ? `<section class="pub-trial-result">
        <h5>組版・校正の結果: ${esc(trialStatusLabel(trial.status))}</h5>
        ${renderTrialFailures(trial.failures)}
        ${renderPreflight(trial.preflight)}
        <div class="pub-trial-split">
          <div class="pub-spread">${trial.spread_pages.map((p) => `<span class="pub-page">${esc(p)}</span>`).join("")}</div>
          <ul class="pub-diagnostics">${trial.diagnostics
            .map(
              (d) =>
                `<li data-pub-diag="${esc(d.file)}:${d.line}" data-resolved="${d.resolved}">
                  [${esc(d.severity)}] ${esc(d.file)}:${d.line} (${esc(d.code)}) ${esc(d.message)}
                  ${d.resolved ? " <em>(解消済み)</em>" : ""}
                </li>`,
            )
            .join("")}</ul>
        </div>
        <button type="button" data-pub-action="recheck">再検査</button>
      </section>`
    : "";

  return `<div class="pub-library-panel">
    <nav class="pub-purposes" aria-label="見本の本の用途">${purposeButtons}</nav>
    <div class="pub-cards">${cards}</div>
    ${featuresHtml}
    ${recipesHtml}
    ${trialHtml}
    ${renderCiExportPlan(ci?.plan ?? null, ci?.error ?? null)}
  </div>`;
}

export function renderProfileDiffRows(resolved: ResolvedProfile): string {
  const rows = resolved.diff_from_previous
    .map(
      (d) =>
        `<tr><td>${esc(d.key)}</td><td>${esc(d.before)}</td><td>${esc(d.after)}</td><td>${esc(d.origin.join(", "))}</td><td>${d.locked ? "固定" : ""}</td></tr>`,
    )
    .join("");
  const missingFonts = resolved.missing_fonts.length
    ? `<p class="pub-warning">欠けたフォント: ${esc(resolved.missing_fonts.join(", "))}</p>`
    : "";
  const unrunnable = resolved.unrunnable_extensions.length
    ? `<p class="pub-warning">実行できない拡張: ${esc(resolved.unrunnable_extensions.join(", "))}</p>`
    : "";
  return `<div class="pub-profile-diff">
    <table><thead><tr><th>項目</th><th>変更前</th><th>変更後</th><th>出所</th><th>固定</th></tr></thead><tbody>${rows}</tbody></table>
    ${missingFonts}
    ${unrunnable}
  </div>`;
}
