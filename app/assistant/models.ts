// The 「アシスタント」 section of the settings: the enable toggle (docs/adr/0298),
// the models of the list, downloaded or deleted, and the one the local connector
// uses (docs/adr/0081, モデルの管理), then the rows of Claude Code and Codex,
// whose approvals can be revoked (docs/adr/0089). Rust keeps the list, the files,
// the choice and the approvals (docs/adr/0042); this side only shows them and asks.
import { listen } from "@tauri-apps/api/event";
import { api, type ConnectorId, type ConnectorInfo, type LocalContextStatus, type ModelDownloadProgress } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { assistantContextLimitOf, assistantContextLimits } from "../config.ts";
import { esc } from "../esc.ts";
import { withCause } from "../messages.ts";
import { item, toggle } from "../ui/item.ts";
import { selectMenuHtml } from "../ui/select-menu.ts";
import { EXPERIMENTAL_GROUP, EXPERIMENTAL_NOTE } from "../ui/settings-nav.ts";

/** A model of the list as Rust reports it (docs/adr/0081, docs/adr/0312). */
export type ModelInfo = {
  id: string;
  name: string;
  size: number;
  license: string;
  /** The fallback default model. */
  default: boolean;
  /** Whether the model participates in hardware-aware recommendation. */
  recommended: boolean;
  /** Whether this model is the single recommended model for the detected hardware. */
  isRecommendedForHardware: boolean;
  /** All shards are downloaded. */
  installed: boolean;
  /** The model the local connector uses now (I10). */
  inUse: boolean;
  downloading: boolean;
  shardCount: number;
  meetsRequirements: boolean;
  requirementNote?: string | null;
};

export type AssistantModelsSnapshot = {
  models: ModelInfo[];
  systemRamBytes?: number | null;
  freeDiskBytes?: number | null;
  recommendedId: string;
  hasExplicitChoice: boolean;
};

export type HardwareSummary = {
  systemRamBytes?: number | null;
  freeDiskBytes?: number | null;
};

export const sizeLabel = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;

export const ramLabel = (bytes: number) => {
  const gib = bytes / (1024 ** 3);
  return `${Math.abs(gib - Math.round(gib)) < 0.05 ? Math.round(gib) : gib.toFixed(1)} GiB`;
};

export const hardwareSummaryHtml = (hardware: HardwareSummary | null | undefined): string => {
  if (!hardware) return "";
  const ram = hardware.systemRamBytes == null ? "取得できませんでした" : ramLabel(hardware.systemRamBytes);
  const disk = hardware.freeDiskBytes == null ? "取得できませんでした" : sizeLabel(hardware.freeDiskBytes);
  return `<div class="warn-note hardware-summary">この Mac の環境：メモリ ${esc(ram)}・空き容量 ${esc(disk)}</div>`;
};

export const progressLabel = (p: ModelDownloadProgress): string => {
  const shardSuffix =
    p.shardCount != null && p.shardCount > 1 && p.shardIndex != null
      ? `（${p.shardIndex}/${p.shardCount}）`
      : "";
  return p.state === "verifying"
    ? `検証中…${shardSuffix}`
    : `${sizeLabel(p.receivedBytes)} / ${sizeLabel(p.totalBytes)} (${Math.round(p.percent)}%)${shardSuffix}`;
};

export const progressBarHtml = (p: ModelDownloadProgress): string => {
  const pct = Math.max(0, Math.min(100, p.percent));
  const now = Math.round(pct);
  return `<div class="dl-progress"><div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${now}"><i style="width:${pct.toFixed(1)}%"></i></div><span class="dl-text">${esc(progressLabel(p))}</span><span class="btn" data-cancel-download="${esc(p.id)}">中止</span></div>`;
};

const state = (m: ModelInfo) => {
  const prefix = m.default ? "既定のモデル・" : "";
  return m.downloading
    ? `${prefix}ダウンロード中`
    : m.installed
      ? `${prefix}ダウンロード済み`
      : `${prefix}入っていない`;
};

// all models (including the default) can be downloaded and deleted (docs/adr/0298); one download at a time
const control = (m: ModelInfo, busy: boolean, progress: ModelDownloadProgress | null) =>
  progress && progress.id === m.id && (progress.state === "downloading" || progress.state === "verifying")
    ? progressBarHtml(progress)
    : m.downloading
      ? progressBarHtml({ id: m.id, state: "downloading", receivedBytes: 0, totalBytes: m.size, percent: 0 })
      : m.installed
        ? `<span class="btn" data-delete="${esc(m.id)}">消す</span>`
        : busy
          ? ""
          : `<span class="btn" data-download="${esc(m.id)}">ダウンロード</span>`;

/** A connector row's state and whether it offers 「承認を取り消す」 (docs/adr/0089, I5). */
export const connectorRow = (c: ConnectorInfo): { state: string; revocable: boolean } => ({
  state: c.found ? (c.approved ? "承認しています" : "承認していません") : c.approved ? "見つかりません (承認しています)" : "見つかりません",
  // also when not found, so that a CLI removed and installed again is not used without the dialog
  revocable: c.approved,
});

/** The row of Claude Code or Codex: its name, its state and the button. */
export const connectorRowHtml = (c: ConnectorInfo) => {
  const r = connectorRow(c);
  return item(c.name, esc(r.state), r.revocable ? `<span class="btn" data-revoke="${esc(c.id)}">承認を取り消す</span>` : "");
};

const tokens = (n: number) => `${n.toLocaleString("ja-JP")} トークン`;

/** The length the local server runs at, and a limit shorter than the setting with its reason (docs/adr/0117). */
const contextNote = (status: LocalContextStatus | null) =>
  (status?.active == null ? "" : `。起動中は ${tokens(status.active)}`) +
  (status?.limit == null ? "" : `。使える上限は ${tokens(status.limit)}${status.reason ? `（${esc(status.reason)}）` : ""}`);

const modelBadges = (m: ModelInfo): string =>
  (m.isRecommendedForHardware ? ` <span class="badge recommended">推奨</span>` : "") +
  (!m.meetsRequirements ? ` <span class="badge warn">要件超過</span>` : "");

/** The section's body: the enable toggle, the hardware summary, the model to use, each model of the list, then the rows of Claude Code and Codex. */
export const modelsHtml = (
  models: readonly ModelInfo[],
  error = "",
  connectors: readonly ConnectorInfo[] = [],
  context: number | null = null,
  status: LocalContextStatus | null = null,
  assistantEnabled = false,
  progress: ModelDownloadProgress | null = null,
  hardware: HardwareSummary | null = null,
) => {
  const busy = models.some((m) => m.downloading) || (progress?.state === "downloading" || progress?.state === "verifying");
  const modelOptions = models
    .filter((m) => m.installed)
    .map((m) => ({ value: m.id, label: m.name, selected: m.inUse }));
  const contextOptions = [
    { value: "", label: "自動", selected: context === null },
    ...assistantContextLimits.map((limit) => ({
      value: String(limit),
      label: limit.toLocaleString("ja-JP"),
      selected: context === limit,
    })),
  ];
  return (
    (error ? `<p class="ng">${esc(error)}</p>` : "") +
    hardwareSummaryHtml(hardware) +
    item("アシスタントを有効にする", "有効にすると、ローカルモデルが未配置のときにダウンロードして使えるようにします", toggle("assistantEnabled", assistantEnabled)) +
    item("使うモデル", "ローカルのコネクタが使うモデル。選んだモデルが無いときは、推奨モデルを使う", selectMenuHtml({ attrs: "data-model", options: modelOptions })) +
    item("ローカルのコンテキスト長の上限", `入力と答えが収まる長さを、モデルと設定の上限の範囲で選ぶ${contextNote(status)}`, selectMenuHtml({ attrs: "data-assistant-context", options: contextOptions })) +
    models
      .map((m) => {
        const shardNote = m.shardCount > 1 ? `・${m.shardCount} 分割` : "";
        const reqNote = !m.meetsRequirements && m.requirementNote ? `・${esc(m.requirementNote)}` : "";
        return item(
          m.name,
          `${esc(sizeLabel(m.size))}${shardNote}・${esc(m.license)}・${esc(state(m))}${reqNote}${modelBadges(m)}`,
          control(m, busy, progress),
        );
      })
      .join("") +
    connectors
      .filter((c) => c.id !== "local")
      .map(connectorRowHtml)
      .join("")
  );
};

export type AssistantBannerState = {
  enabled: boolean;
  progress: ModelDownloadProgress | null;
  error: { message: string; modelId: string };
  missingModel: { id: string; name: string } | null;
};

/** The banner above the prompt in the assistant tab (docs/adr/0298). */
export const assistantBannerHtml = (s: AssistantBannerState): string => {
  if (!s.enabled) {
    return `<div class="as-banner"><span class="as-banner-msg">アシスタントは無効になっています。使うには有効にしてください。</span><div class="as-banner-actions"><span class="btn pri" data-enable-assistant>アシスタントを有効にする</span><span class="btn" data-open-assistant-settings>設定を開く</span></div></div>`;
  }
  if (s.progress && (s.progress.state === "downloading" || s.progress.state === "verifying")) {
    return `<div class="as-banner"><span class="as-banner-msg">ローカルモデルを準備しています</span>${progressBarHtml(s.progress)}<div class="as-banner-actions"><span class="btn" data-open-assistant-settings>設定を開く</span></div></div>`;
  }
  if (s.error.message) {
    const retry = s.error.modelId
      ? `<span class="btn pri" data-retry-download="${esc(s.error.modelId)}">再試行</span>`
      : "";
    return `<div class="as-banner"><span class="as-banner-msg ng">${esc(s.error.message)}</span><div class="as-banner-actions">${retry}<span class="btn" data-open-assistant-settings>設定を開く</span></div></div>`;
  }
  if (s.missingModel) {
    return `<div class="as-banner"><span class="as-banner-msg">${esc(s.missingModel.name)} が入っていません。使うにはダウンロードしてください。</span><div class="as-banner-actions"><span class="btn pri" data-retry-download="${esc(s.missingModel.id)}">ダウンロード</span><span class="btn" data-open-assistant-settings>設定を開く</span></div></div>`; // ADR 0189: not an error text
  }
  return "";
};

/** What to do after a revoke: set by the assistant's tab, which reads its connectors again. */
export const connectorsRevoked = { notify: () => {} };

// the last failure, shown at the top of the section until the next action
let lastError = "";
// the connectors as last read; reading them may run a login shell per connector,
// so they are read when the section is opened, not after its own actions
let shown: ConnectorInfo[] = [];
let reuse = false;

let activeProgress: ModelDownloadProgress | null = null;
let downloadError = { message: "", modelId: "" };
let settingsSection: HTMLElement | null = null;
let listeningProgress = false;
const downloadListeners = new Set<() => void>();

const notifyDownloadListeners = () => {
  for (const fn of downloadListeners) fn();
};

export const currentDownloadProgress = () => activeProgress;
export const currentDownloadError = () => downloadError;
export const onDownloadStateChange = (fn: () => void) => {
  downloadListeners.add(fn);
  return () => {
    downloadListeners.delete(fn);
  };
};

export const ensureDownloadListener = () => {
  if (listeningProgress) return;
  listeningProgress = true;
  void listen<ModelDownloadProgress>("aleph:model-download-progress", (e) => {
    const p = e.payload;
    if (p.state === "downloading" || p.state === "verifying") {
      activeProgress = p;
      downloadError = { message: "", modelId: "" };
      if (settingsSection?.isConnected) {
        const slot = settingsSection.querySelector<HTMLElement>(".dl-progress");
        if (slot) slot.outerHTML = progressBarHtml(p);
      }
      notifyDownloadListeners();
    } else if (p.state === "completed" || p.state === "cancelled") {
      activeProgress = null;
      downloadError = { message: "", modelId: "" };
      notifyDownloadListeners();
    } else if (p.state === "failed") {
      activeProgress = null;
      const msg = withCause("error[A06007]: モデルをダウンロードできませんでした。ネットワークと空き容量を確かめてから、もう一度「再試行」を押してください", p.error ?? "");
      downloadError = { message: msg, modelId: p.id };
      lastError = msg;
      notifyDownloadListeners();
    }
  }).catch(() => {});
};

/** Starts downloading `id` and tracks progress/errors (docs/adr/0298). */
export const startModelDownload = async (id: string) => {
  ensureDownloadListener();
  lastError = "";
  downloadError = { message: "", modelId: "" };
  activeProgress = { id, state: "downloading", receivedBytes: 0, totalBytes: 0, percent: 0 };
  notifyDownloadListeners();
  try {
    await api.assistantDownloadModel(id);
    if (activeProgress?.id === id) {
      activeProgress = null;
      notifyDownloadListeners();
    }
  } catch (e) {
    if (!downloadError.message) {
      const msg = withCause("error[A06007]: モデルをダウンロードできませんでした。ネットワークと空き容量を確かめてから、もう一度「再試行」を押してください", e);
      downloadError = { message: msg, modelId: id };
      lastError = msg;
    }
    activeProgress = null;
    notifyDownloadListeners();
  }
};

/** Cancels any in-progress model download (docs/adr/0298). */
export const cancelModelDownload = async () => {
  await api.assistantCancelModelDownload().catch(() => false);
};

/** Downloads the active (or recommended/default) model if `assistantEnabled` is true and it is missing (I2). */
export const ensureActiveModelDownloaded = async (ctx: Ctx) => {
  if (!ctx.config.assistantEnabled) return;
  ensureDownloadListener();
  const snapshot = await api.assistantModels().catch(() => null);
  if (!snapshot) return;
  const target =
    snapshot.models.find((m) => m.inUse) ??
    snapshot.models.find((m) => m.isRecommendedForHardware) ??
    snapshot.models.find((m) => m.default);
  if (!target || target.installed || target.downloading) return;
  await startModelDownload(target.id);
};

const readConnectors = async () => {
  if (!reuse) shown = await api.assistantConnectors().catch(() => []);
  reuse = false;
  return shown;
};

/** Revokes the approval; on success only the row is drawn again, with `approved` false (docs/adr/0089). */
const revoke = async (button: HTMLElement, id: ConnectorId) => {
  lastError = "";
  try {
    await api.assistantRevoke(id);
  } catch (e) {
    lastError = withCause("error[A06004]: 承認を取り消せませんでした。もう一度「承認を取り消す」を押してください", e);
    reuse = true;
    return true;
  }
  shown = shown.map((c) => (c.id === id ? { ...c, approved: false } : c));
  const c = shown.find((x) => x.id === id);
  const row = button.closest<HTMLElement>(".item");
  // the previous failure at the top of the section goes, as after the other actions
  row?.parentElement?.querySelector(":scope > p.ng")?.remove();
  if (c && row) row.outerHTML = connectorRowHtml(c);
  connectorsRevoked.notify();
  return false;
};

export const mountAssistantSettings = (ctx: Ctx) => {
  ensureDownloadListener();
  ctx.settings.push({
    id: "assistant",
    label: "アシスタント",
    group: EXPERIMENTAL_GROUP,
    // the note first, whether the list was read or not (docs/adr/0225)
    render: async () => `<div class="warn-note">${esc(EXPERIMENTAL_NOTE)}</div>` + await (async () => {
      try {
        const [snapshot, connectorList, status] = await Promise.all([api.assistantModels(), readConnectors(), api.assistantLocalContext().catch(() => null)]);
        return modelsHtml(snapshot.models, lastError, connectorList, ctx.config.assistantContextLimit, status, ctx.config.assistantEnabled, activeProgress, snapshot);
      } catch (e) {
        return `<p class="ng">${esc(withCause("error[A06005]: アシスタントの設定を読めませんでした。設定を閉じて、開きなおしてください", e))}</p>`;
      }
    })(),
    mount: (el) => {
      settingsSection = el;
    },
    onClick: async (el) => {
      if (el.closest<HTMLElement>("[data-toggle]")?.dataset.toggle === "assistantEnabled") {
        ctx.config.assistantEnabled = !ctx.config.assistantEnabled;
        await ctx.saveConfig();
        notifyDownloadListeners();
        if (ctx.config.assistantEnabled) void ensureActiveModelDownloaded(ctx);
        return true;
      }
      if (el.closest<HTMLElement>("[data-cancel-download]")) {
        await cancelModelDownload();
        reuse = true;
        return true;
      }
      const download = el.closest<HTMLElement>("[data-download]")?.dataset.download;
      const del = el.closest<HTMLElement>("[data-delete]")?.dataset.delete;
      const revoking = el.closest<HTMLElement>("[data-revoke]");
      if (revoking) return revoke(revoking, revoking.dataset.revoke as ConnectorId);
      if (!download && !del) return false;
      lastError = "";
      reuse = true;
      try {
        if (download) {
          await startModelDownload(download);
        } else if (del) {
          await api.assistantDeleteModel(del);
          notifyDownloadListeners();
        }
      } catch (e) {
        lastError = download
          ? withCause("error[A06006]: モデルをダウンロードできませんでした。ネットワークと空き容量を確かめてから、もう一度「ダウンロード」を押してください", e)
          : withCause("error[A06008]: モデルを消せませんでした。もう一度「消す」を押してください", e);
      }
      return true;
    },
    onChange: async (el) => {
      if (el.matches("[data-assistant-context]")) {
        ctx.config.assistantContextLimit = assistantContextLimitOf(Number(el.value));
        await ctx.saveConfig();
        return false;
      }
      if (!el.matches("[data-model]")) return false;
      lastError = "";
      reuse = true;
      try {
        await api.assistantChooseModel(el.value);
      } catch (e) {
        lastError = withCause("error[A06009]: 使うモデルを変えられませんでした。もう一度「使うモデル」で選んでください", e);
      }
      return true;
    },
  });
};
