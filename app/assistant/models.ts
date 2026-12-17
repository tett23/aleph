// The 「アシスタント」 section of the settings: the models of the list, downloaded
// or deleted, and the one the local connector uses (docs/adr/0081, モデルの管理),
// then the rows of Claude Code and Codex, whose approvals can be revoked
// (docs/adr/0089). Rust keeps the list, the files, the choice and the approvals
// (docs/adr/0042); this side only shows them and asks.
import { api, type ConnectorId, type ConnectorInfo, type LocalContextStatus } from "../api.ts";
import type { Ctx } from "../ctx.ts";
import { assistantContextLimitOf, assistantContextLimits } from "../config.ts";
import { esc } from "../esc.ts";
import { withCause } from "../messages.ts";
import { item } from "../ui/item.ts";
import { selectMenuHtml } from "../ui/select-menu.ts";
import { EXPERIMENTAL_GROUP, EXPERIMENTAL_NOTE } from "../ui/settings-nav.ts";

/** A model of the list as Rust reports it. */
export type ModelInfo = {
  id: string;
  name: string;
  size: number;
  license: string;
  /** The default model, bundled with the app. */
  default: boolean;
  /** Bundled or downloaded. */
  installed: boolean;
  /** The model the local connector uses now (I10). */
  inUse: boolean;
  downloading: boolean;
};

export const sizeLabel = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;

const state = (m: ModelInfo) =>
  m.default ? (m.installed ? "既定のモデル。同梱" : "既定のモデル。同梱されていない") : m.downloading ? "ダウンロード中" : m.installed ? "ダウンロード済み" : "入っていない";

// the default is bundled and cannot be deleted (I10); one download at a time
const control = (m: ModelInfo, busy: boolean) =>
  m.default || m.downloading
    ? ""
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

/** The section's body: the model to use, chosen from the installed ones, each model of the list, then the rows of Claude Code and Codex. */
export const modelsHtml = (models: readonly ModelInfo[], error = "", connectors: readonly ConnectorInfo[] = [], context: number | null = null, status: LocalContextStatus | null = null) => {
  const busy = models.some((m) => m.downloading);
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
    item("使うモデル", "ローカルのコネクタが使うモデル。選んだモデルが無いときは、既定のモデルを使う", selectMenuHtml({ attrs: "data-model", options: modelOptions })) +
    item("ローカルのコンテキスト長の上限", `入力と答えが収まる長さを、モデルと設定の上限の範囲で選ぶ${contextNote(status)}`, selectMenuHtml({ attrs: "data-assistant-context", options: contextOptions })) +
    models.map((m) => item(m.name, `${esc(sizeLabel(m.size))}・${esc(m.license)}・${esc(state(m))}`, control(m, busy))).join("") +
    connectors
      .filter((c) => c.id !== "local")
      .map(connectorRowHtml)
      .join("")
  );
};

/** What to do after a revoke: set by the assistant's tab, which reads its connectors again. */
export const connectorsRevoked = { notify: () => {} };

// the last failure, shown at the top of the section until the next action
let lastError = "";
// the connectors as last read; reading them may run a login shell per connector,
// so they are read when the section is opened, not after its own actions
let shown: ConnectorInfo[] = [];
let reuse = false;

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
    lastError = withCause("承認を取り消せませんでした。もう一度「承認を取り消す」を押してください", e);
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
  ctx.settings.push({
    id: "assistant",
    label: "アシスタント",
    group: EXPERIMENTAL_GROUP,
    // the note first, whether the list was read or not (docs/adr/0225)
    render: async () => `<div class="warn-note">${esc(EXPERIMENTAL_NOTE)}</div>` + await (async () => {
      try {
        const [models, connectorList, status] = await Promise.all([api.assistantModels(), readConnectors(), api.assistantLocalContext().catch(() => null)]);
        return modelsHtml(models, lastError, connectorList, ctx.config.assistantContextLimit, status);
      } catch (e) {
        return `<p class="ng">${esc(withCause("アシスタントの設定を読めませんでした。設定を閉じて、開きなおしてください", e))}</p>`;
      }
    })(),
    onClick: async (el) => {
      const download = el.closest<HTMLElement>("[data-download]")?.dataset.download;
      const del = el.closest<HTMLElement>("[data-delete]")?.dataset.delete;
      const revoking = el.closest<HTMLElement>("[data-revoke]");
      if (revoking) return revoke(revoking, revoking.dataset.revoke as ConnectorId);
      if (!download && !del) return false;
      lastError = "";
      reuse = true;
      try {
        if (download) {
          el.textContent = "ダウンロード中";
          await api.assistantDownloadModel(download);
        } else if (del) await api.assistantDeleteModel(del);
      } catch (e) {
        lastError = download
          ? withCause("モデルをダウンロードできませんでした。ネットワークと空き容量を確かめてから、もう一度「ダウンロード」を押してください", e)
          : withCause("モデルを消せませんでした。もう一度「消す」を押してください", e);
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
        lastError = withCause("使うモデルを変えられませんでした。もう一度「使うモデル」で選んでください", e);
      }
      return true;
    },
  });
};
