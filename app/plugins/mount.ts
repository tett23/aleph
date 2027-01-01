// Aleph's plugins in the app (docs/adr/0017): loaded from the plugins folder at
// start, their commands in the toolbar's menu, their text in the status bar,
// called after saves; turned on and off in the settings.
import { emitTo, listen } from "@tauri-apps/api/event";
import { withCause } from "../messages.ts";
import { addCommands } from "../commands.ts";
import { api, type PluginOpenApp } from "../api.ts";
import type { Command, Ctx } from "../ctx.ts";
import { esc } from "../esc.ts";
import { basename } from "../path.ts";
import { allDocs, focused, type State, shownDoc } from "../store.ts";
import { panelTabs } from "../ui/panel-tabs.ts";
import { placeMenuLabels, placeMenus } from "../ui/place-menus.ts";
import { setPluginTreeKinds } from "../workspace.ts";
import { type Contribution, matchesExtension } from "./contributions.ts";
import { item, toggle } from "../ui/settings.ts";
import { createApprovalPrompts, showApprovalDialog } from "./approval-dialog.ts";
import { API_VERSION, createHost, type Current, type LoadResult } from "./host.ts";
import { spawnPanel, spawnPlugin } from "./sandbox.ts";
import { pluginsSection } from "./section.ts";

const KIND_NAMES: Record<Contribution["kind"], string> = { status: "ステータスバー", "context-menu": "右クリックのメニュー", "file-tree": "ファイルツリー", panel: "下部パネル" };
const plain = (name: string) => name.replace(/\.js$/, "");

const current = (s: State, d = focused(s)): Current => (d ? { path: d.path, kind: d.kind, text: d.text, project: d.project } : null);

export const mountPlugins = async (ctx: Ctx) => {
  const publishLibraryStatus = () => {
    for (const label of ["main", "library"]) void emitTo(label, "aleph:library-plugin-status", results).catch(() => {});
  };
  const fail = (error: unknown) => void ctx.notify({ message: String(error), level: "error", sticky: true });
  const requesting = new Map<string, Promise<string | null>>();
  const host = createHost(ctx.toast, fail, spawnPlugin, {
    authorize: async (channel, path, permission) => {
      const key = JSON.stringify([channel, path, permission]);
      let request = requesting.get(key);
      if (!request) {
        request = api.pluginSheetAccess(channel, path, permission).finally(() => requesting.delete(key));
        requesting.set(key, request);
      }
      const grant = await request;
      return grant !== null && await api.pluginSheetUse(channel, path, grant, permission);
    },
    close: api.pluginSessionClose,
    target: api.pluginOpenTarget,
    openExternal: api.pluginOpenExternal,
  }, () => {
    // the tree and the bottom panel follow the extensions and panels plugins register now (docs/adr/0119)
    const kinds = host.treeKinds();
    const before = [...treeKinds].join("\n");
    treeKinds = kinds;
    setPluginTreeKinds(kinds);
    const panels = tabs().map((tab) => `${tab.key}\t${tab.label}`).join("\n");
    const panelsChanged = panels !== panelKeys;
    panelKeys = panels;
    ctx.refresh([...(before === [...kinds].join("\n") ? ["status"] as const : ["status", "sidebar"] as const), ...(panelsChanged ? ["bottomPanel"] as const : [])]);
  }, spawnPanel);
  let treeKinds = new Map<string, string>();
  let panelKeys = "";
  let apps: PluginOpenApp[] = [];
  const readApps = async () => {
    apps = await api.pluginOpenApps();
  };
  // the bottom panel's tabs of API 2: each draws the plugin's panel in a frame of its own (docs/adr/0119)
  const tabs = () => host.contributions().flatMap((item) => item.kind === "panel"
    ? [{
      key: `plugin:${item.plugin}:${item.id}`,
      label: `${item.label}（${plain(item.plugin)}）`,
      open: (body: HTMLElement) => host.openPanel(item.plugin, item.id, body) ?? (() => {}),
    }]
    : []);
  panelTabs.push(tabs);
  const syncPrompt = createApprovalPrompts(api.pluginApprovalPrompt, api.pluginApprovalReply,
    (prompt, answer) => showApprovalDialog(prompt, answer, fail));
  let dir = "";
  let results: LoadResult[] = [];
  let mine: Command[] = [];
  let loadGeneration = 0;
  let approvalList: HTMLElement | null = null;
  let listGeneration = 0;

  const refreshApprovals = async () => {
    const list = approvalList;
    if (!list?.isConnected) return;
    const reading = ++listGeneration;
    const decisions = await api.pluginApprovalList();
    if (reading !== listGeneration || !list.isConnected) return;
    list.innerHTML = decisions.length
      ? decisions.map((decision) => item(
        decision.name,
        `${decision.allowed ? "許可" : "拒否"} · ${esc(decision.action)}<br>${esc(decision.path)}`,
        `<button type="button" class="btn" data-plg-forget="${esc(decision.id)}">取り消す</button>`,
      )).join("")
      : item("権限の承認", "この起動中に許可または拒否した権限はありません。", "");
  };

  const monitoring = listen("plugin-approval-changed", () => {
    void syncPrompt().catch(fail);
    void refreshApprovals().catch(fail);
  }).then(syncPrompt);

  const load = async () => {
    const generation = ++loadGeneration;
    await monitoring;
    const folder = await api.pluginsDir().catch(() => "");
    const files = folder ? (await api.listDir(folder)).filter((p) => p.endsWith(".js")).sort() : [];
    if (generation !== loadGeneration) return;
    const sources = files.map(basename).map((name) => ({ name, open: () => api.pluginSessionOpen(name) }));
    const loaded = await host.load(sources, ctx.config.disabledPlugins);
    if (generation !== loadGeneration) return;
    dir = folder;
    results = loaded;
    await readApps().catch(fail);
    publishLibraryStatus();
    // the menu's items follow what is loaded now
    for (const c of mine) ctx.commands.splice(ctx.commands.indexOf(c), 1);
    // ids plugin.<name>.<n> (docs/adr/0023); the name is the file's without .js, other characters as "-"
    const counts = new Map<string, number>();
    mine = host.commands().map((c) => {
      const name = c.plugin.replace(/\.js$/, "").replace(/[^\w-]/g, "-") || "x";
      const n = (counts.get(name) ?? 0) + 1;
      counts.set(name, n);
      return {
        id: `plugin.${name}.${n}`, menu: true, label: `${c.label}（${name}）`, icon: "puzzle", when: () => true,
        run: (cc) => {
          const target = current(cc.store.get());
          return c.run(target, () => focused(cc.store.get())?.path === target?.path);
        },
      };
    });
    addCommands(ctx.commands, ...mine);
    ctx.refresh(["status"]);
  };

  ctx.status.push((s) => host.status(current(s, shownDoc(s))).map((t) => `<span class="plg">${esc(t)}</span>`).join("")
    // status items of API 2, drawn by Aleph as text (docs/adr/0119)
    + host.statusItems().filter((item) => item.text).map((item) => item.button
      ? `<button type="button" class="plg" data-plg-item="${esc(item.id)}" data-plg-owner="${esc(item.plugin)}" title="${esc(item.label)}">${esc(item.text)}</button>`
      : `<span class="plg" title="${esc(item.label)}">${esc(item.text)}</span>`).join(""));
  document.addEventListener("click", (event) => {
    const button = (event.target as Element | null)?.closest?.<HTMLElement>("[data-plg-item]");
    if (!button?.dataset.plgOwner || button.dataset.plgItem === undefined) return;
    void host.press(button.dataset.plgOwner, button.dataset.plgItem).catch(fail);
  });
  // right-click items of API 2, named "<label>（<plugin>）" as the commands are (docs/adr/0119)
  placeMenuLabels.push(place => host.contributions().flatMap(item =>
    item.kind === "context-menu" && item.places.includes(place) ? [`${item.label}（${plain(item.plugin)}）`] : []));
  placeMenus.push((place, path, stillCurrent) => host.contributions().flatMap((item) =>
    item.kind === "context-menu" && item.places.includes(place) && matchesExtension(path, item.extensions)
      ? [{ id: `plugin:${JSON.stringify([item.plugin, item.id])}`, label: `${item.label}（${plain(item.plugin)}）`, run: () => void host.choose(item.plugin, item.id, path, stillCurrent) }]
      : []));
  ctx.store.subscribe((s, prev) => {
    const shown = shownDoc(s);
    for (const d of allDocs(s)) {
      const before = allDocs(prev).find((x) => x.path === d.path);
      if (before && before.saved !== d.saved && shown?.path === d.path) {
        host.saved({ path: d.path, kind: d.kind, text: d.saved, project: d.project }, () => {
          const latest = shownDoc(ctx.store.get());
          return latest?.path === d.path && latest.saved === d.saved;
        });
      }
    }
  });

  // the items a loaded plugin registered and the permission IDs each declares (docs/adr/0119 A2)
  const itemsOf = (name: string) => {
    const mine = host.contributions().filter((item) => item.plugin === name);
    const listed = mine.map((item) =>
      `<br>${esc(KIND_NAMES[item.kind])}「${esc(item.label)}」${"extensions" in item ? `（${esc(item.extensions.join(" "))}）` : ""} · 権限 ${item.permissions.length ? item.permissions.map((p) => `<code>${esc(p)}</code>`).join(" ") : "なし"}`).join("");
    const panelError = host.panelError(name);
    return listed + (panelError ? `<br><span class="ng">${esc(withCause("error[A08042]: 下部パネルを起動できませんでした。「読みなおす」を押しても直らなければ、プラグインの作者に知らせてください", panelError))}</span>` : "") + appsOf(name, mine);
  };
  // the app each extension of a file.open-external item opens with, chosen in a native dialog (docs/adr/0119)
  const appsOf = (name: string, mine: Contribution[]) => [...new Set(mine.flatMap((item) =>
    item.kind === "context-menu" && item.permissions.includes("file.open-external") ? item.extensions : []))].map((extension) => {
    const set = apps.find((a) => a.plugin === name && a.extension === extension);
    return `<br>${esc(extension)} を開くアプリ：${set ? esc(set.app) : "未設定"} <button type="button" class="btn" data-plg-app="${esc(name)}" data-plg-ext="${esc(extension)}">アプリを選ぶ…</button>${
      set ? `<button type="button" class="btn" data-plg-app-forget="${esc(name)}" data-plg-ext="${esc(extension)}">外す</button>` : ""}`;
  }).join("");

  ctx.settings.push(pluginsSection({
    // added and removed through native dialogs Rust opens (docs/adr/0042)
    render: () =>
      item(
        "Aleph プラグインのフォルダ",
        `${esc(dir)}<br>.js（ES モジュール、activate(aleph) を書き出す）を「追加…」で選んで入れる。フォルダに置いたものも読みなおすと読む。API の版は ${API_VERSION}`,
        `<span class="btn" data-plg="install">追加…</span><span class="btn" data-plg="open">フォルダを開く</span><span class="btn" data-plg="reload">読みなおす</span> <button type="button" class="btn" data-plg="library">ライブラリで開く</button>`,
      ) +
      `<div class="warn-note">Aleph プラグインは実験的な機能で、将来のリリースで廃止する場合があります。</div>` +
      `<div class="warn-note">プラグインは隔離した画面で動き、登録したコマンド、ステータス、保存通知と、ステータスバー、下部パネル、右クリックのメニュー、ファイルツリーの項目だけを使います。シートの情報を渡す前に権限を確認します。別のアプリで開くのは、ここで選んだアプリと、右クリックのメニューで選んだファイルだけです。</div>` +
      (results.length
        ? results
            .map((r) =>
              item(
                esc(r.name),
                r.state === "failed" ? `<span class="ng">読めません：${esc(r.error ?? "")}</span>` : r.state === "disabled" ? "無効" : "読み込み済み" + itemsOf(r.name),
                toggle(`plugin:${esc(r.name)}`, !ctx.config.disabledPlugins.includes(r.name)) + `<span class="btn" data-plg-rm="${esc(r.name)}">外す</span>`,
              ),
            )
            .join("")
        : item("プラグインはありません", "「追加…」で .js を選ぶ", "")) +
      `<div data-plg-approvals></div>`,
    mount: (el) => {
      approvalList = el.querySelector("[data-plg-approvals]");
      void refreshApprovals().catch(fail);
    },
    onClick: async (el, c) => {
      const t = el.closest<HTMLElement>("[data-plg],[data-plg-rm],[data-plg-forget],[data-plg-app],[data-plg-app-forget],[data-toggle]");
      if (!t) return false;
      if (t.dataset.plgApp !== undefined || t.dataset.plgAppForget !== undefined) {
        try {
          if (t.dataset.plgApp !== undefined) await api.pluginOpenAppChoose(t.dataset.plgApp, t.dataset.plgExt ?? "");
          else await api.pluginOpenAppForget(t.dataset.plgAppForget!, t.dataset.plgExt ?? "");
          await readApps();
        } catch (error) {
          fail(error);
        }
        return true;
      }
      if (t.dataset.plg === "library") {
        el.closest(".dialog")?.querySelector<HTMLElement>("[data-close]")?.click();
        c.view.openLibrary?.("common", "plugin");
        return false;
      }
      if (t.dataset.plgForget !== undefined) {
        try {
          await api.pluginApprovalForget(t.dataset.plgForget);
          await refreshApprovals();
        } catch (error) {
          fail(error);
        }
        return false;
      } else if (t.dataset.toggle?.startsWith("plugin:")) {
        const name = t.dataset.toggle.slice("plugin:".length);
        c.config.disabledPlugins = c.config.disabledPlugins.includes(name) ? c.config.disabledPlugins.filter((n) => n !== name) : [...c.config.disabledPlugins, name];
        await c.saveConfig();
      } else if (t.dataset.plgRm !== undefined) {
        const removed = await api.removePlugin(t.dataset.plgRm).catch((e) => void c.notify({ message: String(e), level: "error", sticky: true }));
        if (!removed) return false;
        c.toast(`${t.dataset.plgRm} を外しました`);
      } else if (t.dataset.plg === "install") {
        const name = await api.installPlugin().catch((e) => void c.notify({ message: String(e), level: "error", sticky: true }));
        if (!name) return false;
        c.toast(`${name} を入れました`);
      } else if (t.dataset.plg === "open") {
        await api.openPluginsFolder().catch((e) => c.notify({ message: String(e), level: "error", sticky: true }));
        return false;
      } else if (t.dataset.plg !== "reload") return false;
      await load().catch(fail);
      return true;
    },
  }));

  void listen("aleph:library-plugin-status-request", publishLibraryStatus).catch(fail);
  void listen<string>("plugin-approval-revoked", ({ payload }) => host.clearStatus(payload)).catch(fail);
  ctx.view.reloadPlugins = () => void load().catch(fail);
  await load().catch(fail);
};
