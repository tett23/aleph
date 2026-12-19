// The 「アシスタント」 section of the settings (docs/adr/0081, モデルの管理).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ConnectorInfo } from "../api.ts";
import { assistantBannerHtml, connectorRow, connectorRowHtml, ensureActiveModelDownloaded, modelsHtml, progressBarHtml, progressLabel, sizeLabel, type ModelInfo } from "./models.ts";
import type { Ctx } from "../ctx.ts";

const m = (id: string, o: Partial<ModelInfo> = {}): ModelInfo => ({
  id,
  name: id.toUpperCase(),
  size: 1_000_000,
  license: "Apache-2.0",
  default: false,
  recommended: false,
  isRecommendedForHardware: false,
  installed: false,
  inUse: false,
  downloading: false,
  shardCount: 1,
  meetsRequirements: true,
  ...o,
});

const list = [
  m("small"),
  m("mid", { installed: true }),
  m("load", { downloading: true }),
  m("big", { default: true, installed: true, inUse: true }),
];

test("ADR 0298 I1: the default model can be downloaded when missing and deleted when installed", () => {
  const installedHtml = modelsHtml(list);
  assert.match(installedHtml, /data-delete="big"/);
  assert.doesNotMatch(installedHtml, /data-download="big"/);
  assert.doesNotMatch(installedHtml, /同梱/);
  const missingDefault = [m("big", { default: true, installed: false, inUse: true })];
  const missingHtml = modelsHtml(missingDefault);
  assert.match(missingHtml, /data-download="big"/);
  assert.doesNotMatch(missingHtml, /data-delete="big"/);
});

// ADR 0081
test("a model not installed can be downloaded, an installed one deleted", () => {
  const idle = modelsHtml(list.filter((x) => !x.downloading));
  assert.match(idle, /data-download="small"/);
  assert.doesNotMatch(idle, /data-delete="small"/);
  assert.match(idle, /data-delete="mid"/);
  assert.doesNotMatch(idle, /data-download="mid"/);
  // one download at a time: none offered while one runs
  const html = modelsHtml(list);
  assert.doesNotMatch(html, /data-download=/);
  assert.match(html, /data-delete="mid"/);
  assert.match(html, /ダウンロード中/);
});

test("ADR 0081 I10: the model to use is chosen from the installed ones, the one in use selected", () => {
  const html = modelsHtml(list);
  const button = /<button[^>]*data-model[^>]*>/.exec(html)?.[0] ?? "";
  const raw = /data-select-options="([^"]*)"/.exec(button)?.[1]?.replaceAll("&quot;", '"') ?? "[]";
  const options = (JSON.parse(raw) as { value: string; selected?: boolean }[]).map((x) => [x.value, Boolean(x.selected)]);
  assert.deepEqual(options, [["mid", false], ["big", true]]);
});

// ADR 0081
test("names and errors are escaped", () => {
  const html = modelsHtml([m("x", { name: "<b>", default: true, installed: true, inUse: true })], "<失敗>");
  assert.match(html, /&lt;b&gt;/);
  assert.match(html, /&lt;失敗&gt;/);
  assert.doesNotMatch(html, /<b>/);
});

test("sizes are shown in MB or GB", () => {
  assert.equal(sizeLabel(396_705_472), "397 MB");
  assert.equal(sizeLabel(2_740_937_888), "2.7 GB");
});

// ---- the connector rows (docs/adr/0089)

const c = (found: boolean, approved: boolean): ConnectorInfo => ({ id: "claude", name: "Claude Code", found, approved });

test("ADR 0089 I5: found and approved: 「承認しています」, with the button", () => {
  assert.deepEqual(connectorRow(c(true, true)), { state: "承認しています", revocable: true });
  const html = connectorRowHtml(c(true, true));
  assert.match(html, /Claude Code/);
  assert.match(html, /承認しています/);
  assert.match(html, /<span class="btn" data-revoke="claude">承認を取り消す<\/span>/);
});

test("ADR 0089 I5: found and not approved: 「承認していません」, without the button", () => {
  assert.deepEqual(connectorRow(c(true, false)), { state: "承認していません", revocable: false });
  const html = connectorRowHtml(c(true, false));
  assert.match(html, /承認していません/);
  assert.doesNotMatch(html, /data-revoke/);
});

test("ADR 0089 I5: not found and approved: 「見つかりません (承認しています)」, with the button", () => {
  assert.deepEqual(connectorRow(c(false, true)), { state: "見つかりません (承認しています)", revocable: true });
  const html = connectorRowHtml(c(false, true));
  assert.match(html, /見つかりません \(承認しています\)/);
  assert.match(html, /data-revoke="claude"/);
});

test("ADR 0089 I5: not found and not approved: 「見つかりません」, without the button", () => {
  assert.deepEqual(connectorRow(c(false, false)), { state: "見つかりません", revocable: false });
  const html = connectorRowHtml(c(false, false));
  assert.match(html, /見つかりません/);
  assert.doesNotMatch(html, /承認/);
  assert.doesNotMatch(html, /data-revoke/);
});

// ADR 0089
test("the section shows the rows of Claude Code and Codex after the models, without the local connector", () => {
  const connectors: ConnectorInfo[] = [
    { id: "local", name: "ローカル", found: true, approved: true },
    { id: "claude", name: "Claude Code", found: true, approved: true },
    { id: "codex", name: "Codex", found: false, approved: false },
  ];
  const html = modelsHtml(list, "", connectors);
  assert.doesNotMatch(html, /ローカル<\/div>/);
  assert.ok(html.indexOf("Claude Code") > html.indexOf("BIG"));
  assert.ok(html.indexOf("Codex") > html.indexOf("Claude Code"));
  assert.match(html, /data-revoke="claude"/);
  assert.doesNotMatch(html, /data-revoke="codex"/);
});

test("ADR 0117 I1: the settings show the length in use and why a shorter limit applies", () => {
  const html = modelsHtml(list, "", [], null, { active: 16_384, limit: 16_384, reason: "モデルが扱える長さが 16,384 トークンのため" });
  assert.match(html, /起動中は 16,384 トークン/);
  assert.match(html, /使える上限は 16,384 トークン（モデルが扱える長さが 16,384 トークンのため）/);
  const plain = modelsHtml(list, "", [], 32_768, { active: null, limit: null, reason: null });
  assert.doesNotMatch(plain, /起動中|使える上限/);
});

test("ADR 0298 I2: assistantEnabled toggle is rendered, disabled skips download, and banner prompts enabling", async () => {
  const offHtml = modelsHtml(list, "", [], null, null, false);
  assert.match(offHtml, /data-toggle="assistantEnabled"/);
  assert.doesNotMatch(offHtml, /class="toggle on" data-toggle="assistantEnabled"/);
  const onHtml = modelsHtml(list, "", [], null, null, true);
  assert.match(onHtml, /class="toggle on" data-toggle="assistantEnabled"/);

  const bannerOff = assistantBannerHtml({
    enabled: false,
    progress: null,
    error: { message: "", modelId: "" },
    missingModel: null,
  });
  assert.match(bannerOff, /data-enable-assistant/);
  assert.match(bannerOff, /data-open-assistant-settings/);

  const fakeCtx = { config: { assistantEnabled: false } } as unknown as Ctx;
  await ensureActiveModelDownloaded(fakeCtx);
});

test("ADR 0298 I6: progressBarHtml and modelsHtml render progress bar percent and size label", () => {
  const p = {
    id: "qwen3.5-4b",
    state: "downloading" as const,
    receivedBytes: 1_200_000_000,
    totalBytes: 2_700_000_000,
    percent: 44.4,
  };
  assert.equal(progressLabel(p), "1.2 GB / 2.7 GB (44%)");
  const bar = progressBarHtml(p);
  assert.match(bar, /aria-valuenow="44"/);
  assert.match(bar, /width:44\.4%/);
  assert.match(bar, /1\.2 GB \/ 2\.7 GB \(44%\)/);

  const verifying = progressLabel({ ...p, state: "verifying", percent: 100 });
  assert.equal(verifying, "検証中…");

  const settingsHtml = modelsHtml(
    [m("qwen3.5-4b", { default: true, downloading: true })],
    "",
    [],
    null,
    null,
    true,
    p,
  );
  assert.match(settingsHtml, /1\.2 GB \/ 2\.7 GB \(44%\)/);
  assert.match(settingsHtml, /data-cancel-download="qwen3\.5-4b"/);
});

test("ADR 0298 I7: progress bar ARIA attributes, cancel button, and retry button on error are rendered", () => {
  const downloadingBanner = assistantBannerHtml({
    enabled: true,
    progress: {
      id: "qwen3.5-4b",
      state: "downloading",
      receivedBytes: 500_000_000,
      totalBytes: 1_000_000_000,
      percent: 50,
    },
    error: { message: "", modelId: "" },
    missingModel: null,
  });
  assert.match(downloadingBanner, /role="progressbar"/);
  assert.match(downloadingBanner, /aria-valuemin="0"/);
  assert.match(downloadingBanner, /aria-valuemax="100"/);
  assert.match(downloadingBanner, /aria-valuenow="50"/);
  assert.match(downloadingBanner, /class="btn" data-cancel-download="qwen3\.5-4b">中止<\/span>/);
  assert.match(downloadingBanner, /class="btn" data-open-assistant-settings>設定を開く<\/span>/);

  const errorBanner = assistantBannerHtml({
    enabled: true,
    progress: null,
    error: {
      message: "モデルをダウンロードできませんでした。ネットワークと空き容量を確かめてから、もう一度「再試行」を押してください（offline）",
      modelId: "qwen3.5-4b",
    },
    missingModel: null,
  });
  assert.match(errorBanner, /もう一度「再試行」を押してください/);
  assert.match(errorBanner, /data-retry-download="qwen3\.5-4b">再試行<\/span>/);
});

test("ADR 0310 A5: settings render Gemini connector row and revoke button when approved", () => {
  const connectors: ConnectorInfo[] = [
    { id: "local", name: "ローカル", found: true, approved: true },
    { id: "gemini", name: "Gemini", found: true, approved: true },
  ];
  const approvedHtml = modelsHtml(list, "", connectors);
  assert.match(approvedHtml, /Gemini/);
  assert.match(approvedHtml, /承認しています/);
  assert.match(approvedHtml, /data-revoke="gemini"/);

  const revokedHtml = modelsHtml(list, "", [
    { id: "local", name: "ローカル", found: true, approved: true },
    { id: "gemini", name: "Gemini", found: true, approved: false },
  ]);
  assert.match(revokedHtml, /Gemini/);
  assert.match(revokedHtml, /承認していません/);
  assert.doesNotMatch(revokedHtml, /data-revoke="gemini"/);
});

test("ADR 0311 A5: settings render Grok connector row and revoke button when approved", () => {
  const connectors: ConnectorInfo[] = [
    { id: "local", name: "ローカル", found: true, approved: true },
    { id: "grok", name: "Grok", found: true, approved: true },
  ];
  const approvedHtml = modelsHtml(list, "", connectors);
  assert.match(approvedHtml, /Grok/);
  assert.match(approvedHtml, /承認しています/);
  assert.match(approvedHtml, /data-revoke="grok"/);

  const revokedHtml = modelsHtml(list, "", [
    { id: "local", name: "ローカル", found: true, approved: true },
    { id: "grok", name: "Grok", found: true, approved: false },
  ]);
  assert.match(revokedHtml, /Grok/);
  assert.match(revokedHtml, /承認していません/);
  assert.doesNotMatch(revokedHtml, /data-revoke="grok"/);
});

test("ADR 0312 I3: 合算進捗とシャード番号を表示する", () => {
  const p = {
    id: "qwen4-35b-a3b-q4_k_m",
    state: "downloading" as const,
    receivedBytes: 15_000_000_000,
    totalBytes: 30_000_000_000,
    percent: 50,
    shardIndex: 2,
    shardCount: 3,
  };
  assert.equal(progressLabel(p), "15.0 GB / 30.0 GB (50%)（2/3）");
  assert.equal(progressLabel({ ...p, state: "verifying" }), "検証中…（2/3）");
  const bar = progressBarHtml(p);
  assert.match(bar, /15\.0 GB \/ 30\.0 GB \(50%\)（2\/3）/);
});

test("ADR 0312 I10: 環境概要、推奨バッジ、要件未満の警告バッジを表示し取得不能時は qwen3.5-4b を推奨表示する", () => {
  const models48 = [
    m("qwen3.5-4b", { name: "Qwen3.5-4B", default: true }),
    m("qwen4-35b-a3b-q2_k", {
      name: "Qwen4-35B-A3B (Q2_K)",
      size: 27_864_673_920,
      recommended: true,
      isRecommendedForHardware: true,
      shardCount: 3,
      meetsRequirements: true,
    }),
    m("qwen4-35b-a3b-q4_k_m", {
      name: "Qwen4-35B-A3B (Q4_K_M)",
      size: 32_897_838_496,
      recommended: true,
      isRecommendedForHardware: false,
      shardCount: 3,
      meetsRequirements: false,
      requirementNote: "メモリ 64 GiB 以上推奨（現在 48 GiB）",
    }),
  ];
  const html48 = modelsHtml(models48, "", [], null, null, true, null, {
    systemRamBytes: 48 * 1024 ** 3,
    freeDiskBytes: 50_000_000_000,
  });
  assert.match(html48, /メモリ 48 GiB/);
  assert.match(html48, /空き容量 50\.0 GB/);
  assert.equal((html48.match(/class="badge recommended">推奨</g) ?? []).length, 1);
  assert.match(html48, /Qwen4-35B-A3B \(Q2_K\)[\s\S]*?class="badge recommended">推奨</);
  assert.match(html48, /Qwen4-35B-A3B \(Q4_K_M\)[\s\S]*?class="badge warn">要件超過</);
  assert.match(html48, /メモリ 64 GiB 以上推奨（現在 48 GiB）/);
  assert.match(html48, /3 分割/);

  const modelsUnknown = [
    m("qwen3.5-4b", { name: "Qwen3.5-4B", default: true, isRecommendedForHardware: true }),
    m("qwen4-35b-a3b-q2_k", {
      name: "Qwen4-35B-A3B (Q2_K)",
      recommended: true,
      shardCount: 3,
      meetsRequirements: false,
      requirementNote: "メモリ容量を取得できませんでした",
    }),
  ];
  const htmlUnknown = modelsHtml(modelsUnknown, "", [], null, null, true, null, {
    systemRamBytes: null,
    freeDiskBytes: 50_000_000_000,
  });
  assert.match(htmlUnknown, /取得できませんでした/);
  assert.equal((htmlUnknown.match(/class="badge recommended">推奨</g) ?? []).length, 1);
  assert.match(htmlUnknown, /Qwen3\.5-4B[\s\S]*?class="badge recommended">推奨</);
});
