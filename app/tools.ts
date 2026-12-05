// golem, shem and ktav, found by the setting, the bundled copy, ~/.local/bin, Homebrew, then PATH (docs/adr/0008).
// Rust reads the setting itself (docs/adr/0042); the paths change only through it (docs/adr/0050).
// Each row can reload its binary or go back to the default search without restarting the app (docs/adr/0112).
import { api, type ConfigurableTool, type Out, type ToolInfo } from "./api.ts";
import { rereadComposition } from "./compositionmount.ts";
import { adopt } from "./config.ts";
import type { Ctx } from "./ctx.ts";
import { esc } from "./esc.ts";
import { afterPathChange, mayChangePath, reload, resetEnabled, type ReloadDeps } from "./golem-reload.ts";
import { forgetUnsupported, updatingReferences } from "./outside-move.ts";
import { movingTree } from "./tree-move-flow.ts";
import { item } from "./ui/settings.ts";

export const golem = (_ctx: Ctx, cwd: string, args: string[]): Promise<Out> => api.tool("golem", cwd, args);
export const shem = (_ctx: Ctx, cwd: string, args: string[]): Promise<Out> => api.tool("shem", cwd, args);
const infoHtml = (i: ToolInfo) => {
  const differs = i.bundled && !i.version.includes(i.bundled.replace(/^v/, ""));
  return `${esc(i.version)}（${esc(i.path)}）${differs ? `<br>同梱の版は ${esc(i.bundled)}` : ""}`;
};
const errorHtml = (error: unknown) => `<span class="ng">${esc(String(error))}</span>`;
const info = (name: ConfigurableTool) => api.toolInfo(name).then(infoHtml, errorHtml);

const cacheSize = (bytes: number): string => {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const unit = bytes === 0 ? 0 : Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 1 }).format(bytes / 1024 ** unit)} ${units[unit]}`;
};

const fontCache = async (): Promise<string> => {
  try {
    const bytes = await api.fontCacheSize();
    const detail = bytes === null
      ? "共有ライブラリのフォルダを設定してください。"
      : `現在の容量 ${cacheSize(bytes)}<br>見本用フォントとカタログから再取得できるファイル`;
    return item("フォントキャッシュ", detail,
      `<button class="btn" type="button" data-clear-font-cache${bytes ? "" : " disabled"}>キャッシュを削除</button>`);
  } catch (error) {
    return item("フォントキャッシュ", errorHtml(error), "");
  }
};

export const TOOL_SETTINGS_LABEL = "Golem・shem・ktav・Sofel";
const PROGRAM = { golemPath: "golem", shemPath: "shem", ktavPath: "ktav", sofelPath: "sofel" } as const;
type Key = keyof typeof PROGRAM;

/** A row's buttons: 選択, 再読み込み, and デフォルトに戻す while a path is saved (docs/adr/0112). */
const buttons = (k: Key, saved: string) =>
  `<span class="btn" data-pick="${k}">選択</span><span class="btn" data-reload="${k}">再読み込み</span><span class="btn${resetEnabled(saved) ? "" : " disabled"}" data-reset="${k}"${resetEnabled(saved) ? "" : ` aria-disabled="true"`}>デフォルトに戻す</span>`;

/** The app's side of a reload; the section is drawn again by returning true from its handler. */
const deps = (ctx: Ctx, infoRow?: HTMLElement | null): ReloadDeps => ({
  moving: () => movingTree() || updatingReferences(),
  info: async (tool) => {
    try {
      const version = await api.toolInfo(tool);
      if (infoRow) infoRow.innerHTML = infoHtml(version);
      return version;
    } catch (error) {
      if (infoRow) infoRow.innerHTML = errorHtml(error);
      throw error;
    }
  },
  resetLsp: () => ctx.stopAllLsp?.(),
  resync: async () => ctx.syncLsp?.(),
  reread: () => rereadComposition(ctx),
  forget: forgetUnsupported,
  redraw: () => {},
  notify: (message, level) => void ctx.notify({ message, level, sticky: level === "error" }),
});

export const mountTools = (ctx: Ctx) => {
  ctx.settings.push({
    id: "tools",
    label: TOOL_SETTINGS_LABEL,
    group: "Golem",
    render: async (c) =>
      item("Golem のバイナリ", `${await info("golem")}<br>空なら、同梱のもの、~/.local/bin、Homebrew、PATH の順に探す`, `<div class="binctl"><input class="field" data-path="golemPath" value="${esc(c.config.golemPath)}" placeholder="同梱">${buttons("golemPath", c.config.golemPath)}</div>`) +
      item("shem のバイナリ", `${await info("shem")}<br>ページのプレビューで PDF を PNG にする`, `<div class="binctl"><input class="field" data-path="shemPath" value="${esc(c.config.shemPath)}" placeholder="同梱">${buttons("shemPath", c.config.shemPath)}</div>`) +
      item("ktav のバイナリ", `<span data-binary-info>${await info("ktav")}</span><br>フォントとライセンスを管理する`, `<div class="binctl"><input class="field" data-path="ktavPath" value="${esc(c.config.ktavPath)}" placeholder="既定の検索順">${buttons("ktavPath", c.config.ktavPath)}</div>`) +
      item("Sofel のバイナリ", `<span data-binary-info>${await info("sofel")}</span><br>フォント見本を描画する`, `<div class="binctl"><input class="field" data-path="sofelPath" value="${esc(c.config.sofelPath)}" placeholder="既定の検索順">${buttons("sofelPath", c.config.sofelPath)}</div>`) +
      await fontCache(),
    onClick: async (el, c) => {
      const clear = el.closest<HTMLButtonElement>("[data-clear-font-cache]");
      if (clear) {
        if (clear.disabled) return false;
        clear.disabled = true;
        try {
          await api.clearFontCache();
          void c.notify({ message: "フォントキャッシュを削除しました。", level: "info" });
        } catch (error) {
          void c.notify({ message: String(error), level: "error", sticky: true });
        }
        return true;
      }
      const reloaded = el.closest<HTMLElement>("[data-reload]")?.dataset.reload as Key | undefined;
      if (reloaded) {
        const infoOnly = reloaded === "ktavPath" || reloaded === "sofelPath";
        const row = infoOnly ? el.closest(".item")?.querySelector<HTMLElement>("[data-binary-info]") : null;
        await reload(PROGRAM[reloaded], deps(c, row));
        return !infoOnly;
      }
      const d = deps(c);
      const reset = el.closest<HTMLElement>("[data-reset]")?.dataset.reset as Key | undefined;
      if (reset) {
        if (!resetEnabled(c.config[reset]) || !mayChangePath(PROGRAM[reset], d)) return false;
        const written = await api.setBinary(PROGRAM[reset], "");
        if (written) adopt(c.config, written);
        await c.saveConfig();
        await afterPathChange(PROGRAM[reset], !!written, d);
        return true;
      }
      const k = el.closest<HTMLElement>("[data-pick]")?.dataset.pick as Key | undefined;
      if (!k || !mayChangePath(PROGRAM[k], d)) return false;
      const written = await api.chooseBinary(PROGRAM[k]);
      if (!written) return false;
      adopt(c.config, written);
      await c.saveConfig();
      await afterPathChange(PROGRAM[k], true, d);
      return true;
    },
    onChange: async (el, c) => {
      const k = el.dataset.path as Key | undefined;
      if (!k) return false;
      const d = deps(c);
      // during a move Golem's path stays; the field goes back
      if (!mayChangePath(PROGRAM[k], d)) return true;
      // a typed path is used after a native confirmation; stopped, the field goes back
      const written = await api.setBinary(PROGRAM[k], el.value);
      if (written) {
        adopt(c.config, written);
        await c.saveConfig();
      }
      await afterPathChange(PROGRAM[k], !!written, d);
      return true;
    },
  });
};
