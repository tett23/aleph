// Plugin messages cross an opaque-origin iframe boundary (ADR 0115).
import { withCause } from "../messages.ts";
import { type Contribution, matchesExtension, parseContribution } from "./contributions.ts";

export const API_VERSION = 2;

export type Current = { path: string; kind: string; text: string; project: string | null } | null;
export type PluginFile = { name: string; open: () => Promise<{ channel: string; source: string }> };
export type LoadResult = { name: string; state: "ok" | "disabled" | "failed"; error?: string };
export type PluginFrame = { port: MessagePort; close: () => void };
export type Spawn = (source: string, receive: (message: unknown) => void) => Promise<PluginFrame>;
/** A panel frame: the plugin's code drawing in `place`, and the other end of its port, for the plugin's frame. */
export type PanelFrame = { bridge: MessagePort; close: () => void };
export type SpawnPanel = (source: string, id: string, place: unknown, fail: (error: string) => void) => PanelFrame;
export type Item = Contribution & { plugin: string };
/** Rust judges the permission ID; every path the host passes today needs sheet.read (docs/adr/0222). */
export type SheetPermission = "sheet.read";
type Access = {
  authorize: (channel: string, path: string, permission: SheetPermission) => Promise<boolean>;
  close: (channel: string) => Promise<void>;
  /** A reference Rust issues to the one file the writer chose, for file.open-external (docs/adr/0119). */
  target?: (channel: string, path: string) => Promise<string>;
  /** Opens a referenced file with the app set for it; Rust judges the reference and the app. */
  openExternal?: (channel: string, reference: string) => Promise<void>;
};

type Reply = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
type Plugin = {
  name: string;
  channel: string;
  source: string;
  frame: PluginFrame | null;
  panels: Map<string, PanelFrame>;
  panelError: string | null;
  commandEntries: { id: number; label: string }[];
  statusKey: string | null;
  statusRevision: number;
  status: string[];
  hasStatus: boolean;
  hasSaves: boolean;
  approvalRevision: number;
  items: Contribution[];
  itemStatusKey: string | null;
  itemStatusRevision: number;
  closed: boolean;
  ready: boolean;
  settleStart: (error?: string) => void;
  replies: Map<number, Reply>;
  nextId: number;
};

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const alwaysCurrent = () => true;

export const createHost = (
  toast: (text: string) => void, fail: (text: string) => void, spawn: Spawn, access: Access, changed: () => void = () => {}, spawnPanel?: SpawnPanel,
) => {
  let plugins: Plugin[] = [];

  const closeChannel = (channel: string) => void access.close(channel).catch(() => {});
  const close = (plugin: Plugin) => {
    if (plugin.closed) return;
    plugin.closed = true;
    plugin.settleStart();
    for (const reply of plugin.replies.values()) {
      clearTimeout(reply.timer);
      reply.reject(new Error("error[A08007]: プラグインを閉じました"));
    }
    plugin.replies.clear();
    for (const panel of plugin.panels.values()) panel.close();
    plugin.panels.clear();
    plugin.frame?.close();
    plugin.frame = null;
    closeChannel(plugin.channel);
  };

  const reset = () => {
    const previous = plugins;
    plugins = [];
    previous.forEach(close);
    return plugins;
  };

  // The iframe sees neither the channel ID nor sheet data while Rust is deciding.
  const sendCurrent = async <T>(plugin: Plugin, current: Current, stillCurrent: () => boolean, send: (frame: PluginFrame) => T) => {
    const frame = plugin.frame;
    if (!frame || !stillCurrent()) return;
    const approvalRevision = plugin.approvalRevision;
    if (current && !await access.authorize(plugin.channel, current.path, "sheet.read")) return;
    if (plugin.frame === frame && plugin.approvalRevision === approvalRevision && stillCurrent()) return send(frame);
  };

  // A path is passed only after Rust approves it for this plugin's channel (docs/adr/0119, docs/adr/0120).
  const deliver = async (plugin: Plugin, path: string | null, stillCurrent: () => boolean, value: unknown) => {
    const frame = plugin.frame;
    if (!frame || plugin.closed || !stillCurrent()) return;
    const approvalRevision = plugin.approvalRevision;
    if (path !== null && !await access.authorize(plugin.channel, path, "sheet.read")) return;
    if (plugin.frame === frame && plugin.approvalRevision === approvalRevision && stillCurrent()) frame.port.postMessage(value);
  };

  const live = () => plugins.filter((plugin) => plugin.ready && plugin.frame && !plugin.closed);
  const itemOf = <K extends Contribution["kind"]>(name: string, id: string, kind: K) => {
    const plugin = live().find((p) => p.name === name);
    const item = plugin?.items.find((i) => i.id === id);
    return plugin && item?.kind === kind ? { plugin, item: item as Extract<Contribution, { kind: K }> } : null;
  };
  const contributions = (): Item[] => live().flatMap((plugin) => plugin.items.map((item) => ({ ...item, plugin: plugin.name })));

  const register = (plugin: Plugin, value: unknown) => {
    const parsed = parseContribution(value);
    const refuse = (reason: string) =>
      fail(withCause(`error[A08003]: プラグイン ${plugin.name} の項目を登録できませんでした。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください`, reason));
    if ("error" in parsed) return refuse(parsed.error);
    const at = plugin.items.findIndex((item) => item.id === parsed.item.id);
    if (at >= 0 && plugin.items[at].kind !== parsed.item.kind) return refuse(`error[A08041]: 項目 ID「${parsed.item.id}」は別の拡張点で登録済みです`);
    plugin.items = at >= 0 ? plugin.items.map((item, i) => (i === at ? parsed.item : item)) : [...plugin.items, parsed.item];
    plugin.itemStatusKey = null;
    if (plugin.ready) changed();
  };

  // Only the plugin's own channel goes with its reference; Rust refuses one of another channel (docs/adr/0119 I4).
  const openExternal = (plugin: Plugin, reference: string) => {
    if (!plugin.ready || !access.openExternal) return;
    void access.openExternal(plugin.channel, reference).catch((error) => {
      // Rust's text already says what happened and what to do next (docs/adr/0189).
      if (!plugin.closed) fail(message(error));
    });
  };

  const request = (plugin: Plugin, frame: PluginFrame, type: "command" | "status", values: Record<string, unknown>): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++plugin.nextId;
      const timer = setTimeout(() => {
        plugin.replies.delete(id);
        reject(new Error("error[A08006]: プラグインが 30 秒のあいだ応答しませんでした"));
      }, 30_000);
      plugin.replies.set(id, { resolve, reject, timer });
      frame.port.postMessage({ type, id, ...values });
    });

  const receive = (plugin: Plugin, value: unknown) => {
    if (plugin.closed || !value || typeof value !== "object") return;
    const data = value as Record<string, unknown>;
    if (!plugin.ready && data.type === "register-command" && typeof data.id === "number" && Number.isSafeInteger(data.id) && typeof data.label === "string") {
      plugin.commandEntries.push({ id: data.id, label: data.label });
      return;
    }
    if (data.type === "register-contribution") return register(plugin, data.item);
    if (data.type === "toast" && typeof data.text === "string") return toast(data.text);
    if (data.type === "open-external" && typeof data.reference === "string") return openExternal(plugin, data.reference);
    if (data.type === "error" && typeof data.error === "string") {
      return fail(withCause(`error[A08004]: プラグイン ${plugin.name} で誤りがありました。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください`, data.error));
    }
    if (data.type === "ready" && !plugin.ready) {
      plugin.ready = true;
      plugin.hasStatus = data.hasStatus === true;
      plugin.hasSaves = data.hasSaves === true;
      return plugin.settleStart();
    }
    if (data.type === "failed" && typeof data.error === "string") return plugin.settleStart(data.error);
    if (data.type !== "result" || typeof data.id !== "number") return;
    const reply = plugin.replies.get(data.id);
    if (!reply) return;
    plugin.replies.delete(data.id);
    clearTimeout(reply.timer);
    if (typeof data.error === "string") reply.reject(new Error(data.error));
    else reply.resolve(data.value);
  };

  return {
    load: async (files: PluginFile[], disabled: string[]): Promise<LoadResult[]> => {
      const batch = reset();
      const results: LoadResult[] = [];
      for (const { name, open } of files) {
        if (plugins !== batch) break;
        if (disabled.includes(name)) {
          results.push({ name, state: "disabled" });
          continue;
        }
        let plugin: Plugin | undefined;
        try {
          const { channel, source } = await open();
          if (plugins !== batch) {
            closeChannel(channel);
            break;
          }
          let settleStart!: Plugin["settleStart"];
          const ready = new Promise<string | undefined>((resolve) => { settleStart = resolve; });
          const loading: Plugin = {
            name, channel, source, frame: null, panels: new Map(), panelError: null, commandEntries: [], statusKey: null, statusRevision: 0, status: [],
            hasStatus: false, hasSaves: false, approvalRevision: 0, items: [], itemStatusKey: null, itemStatusRevision: 0, closed: false, ready: false,
            settleStart, replies: new Map(), nextId: 0,
          };
          plugin = loading;
          batch.push(loading);
          const frame = await spawn(source, (value) => receive(loading, value));
          if (loading.closed) {
            frame.close();
            break;
          }
          loading.frame = frame;
          let timer: ReturnType<typeof setTimeout>;
          try {
            const error = await Promise.race([ready, new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error("error[A08002]: プラグインが 10 秒のうちに起動を終えませんでした")), 10_000);
            })]);
            if (loading.closed) break;
            if (error !== undefined) throw new Error(error);
          } finally {
            clearTimeout(timer!);
          }
          results.push({ name, state: "ok" });
        } catch (error) {
          if (plugin) close(plugin);
          if (plugins !== batch) break;
          results.push({ name, state: "failed", error: message(error) });
          fail(withCause(`error[A08001]: プラグイン ${name} を読み込めませんでした。プラグインのファイルを直してから設定の「Aleph プラグイン」で「読みなおす」を押すか、このプラグインを無効にしてください`, error));
        }
      }
      if (plugins === batch) changed();
      return results;
    },
    commands: () => plugins.filter((plugin) => plugin.ready && plugin.frame).flatMap((plugin) => plugin.commandEntries.map((command) => ({
      plugin: plugin.name,
      label: command.label,
      run: async (current: Current, stillCurrent = alwaysCurrent) => {
        try {
          await sendCurrent(plugin, current, stillCurrent, (frame) => request(plugin, frame, "command", { command: command.id, current }));
        } catch (error) {
          if (!plugin.closed) fail(withCause(`error[A08005]: プラグイン ${plugin.name} の「${command.label}」で誤りがありました。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください`, error));
        }
      },
    }))),
    status: (current: Current): string[] => {
      const key = JSON.stringify(current);
      for (const plugin of plugins) {
        if (!plugin.frame || !plugin.hasStatus || plugin.statusKey === key) continue;
        plugin.statusKey = key;
        plugin.status = [];
        const revision = ++plugin.statusRevision;
        const stillCurrent = () => !plugin.closed && plugin.statusRevision === revision;
        void sendCurrent(plugin, current, stillCurrent, (frame) => request(plugin, frame, "status", { current })).then((value) => {
          if (!stillCurrent() || !Array.isArray(value)) return;
          plugin.status = value.filter((text): text is string => typeof text === "string" && text.length > 0);
          changed();
        }).catch(() => {});
      }
      // status items and open panels that declare sheet.read hear of the shown sheet once Rust approves it (docs/adr/0119)
      for (const plugin of live()) {
        const reading = plugin.items.filter((item) => item.permissions.includes("sheet.read")
          && (item.kind === "status" || (item.kind === "panel" && plugin.panels.has(item.id))));
        if (!reading.length || plugin.itemStatusKey === key) continue;
        plugin.itemStatusKey = key;
        const revision = ++plugin.itemStatusRevision;
        const stillCurrent = () => plugin.itemStatusRevision === revision;
        for (const item of reading) {
          void deliver(plugin, current?.path ?? null, stillCurrent, { type: "contribution", id: item.id, event: { type: "current", current } }).catch(() => {});
        }
      }
      return plugins.flatMap((plugin) => plugin.status);
    },
    contributions,
    statusItems: () => contributions().filter((item): item is Item & { kind: "status" } => item.kind === "status"),
    /** The lowercased extensions, without the dot, that plugins show in the tree, with the kind names. The last registration names a kind. */
    treeKinds: (): Map<string, string> => new Map(contributions().flatMap((item) =>
      item.kind === "file-tree" ? item.extensions.map((e): [string, string] => [e.slice(1), item.label]) : [])),
    /** A status button pressed: only the plugin that registered it hears (docs/adr/0119 I1). */
    press: async (name: string, id: string) => {
      const found = itemOf(name, id, "status");
      if (found?.item.button) await deliver(found.plugin, null, alwaysCurrent, { type: "contribution", id, event: { type: "press" } });
    },
    /**
     * A menu item chosen on a sheet or file. The path goes only to an item that declares sheet.read, after approval;
     * an item that declares file.open-external gets a reference Rust issues to that one file (docs/adr/0119).
     */
    choose: async (name: string, id: string, path: string, stillCurrent: () => boolean) => {
      const found = itemOf(name, id, "context-menu");
      if (!found || !matchesExtension(path, found.item.extensions)) return;
      const reads = found.item.permissions.includes("sheet.read");
      const opens = found.item.permissions.includes("file.open-external");
      try {
        if (opens && (!access.target || !stillCurrent())) return;
        const frame = found.plugin.frame;
        const reference = opens ? await access.target!(found.plugin.channel, path) : null;
        if (found.plugin.frame !== frame) return;
        const target = reads || opens ? { ...(reads ? { path } : {}), ...(reference !== null ? { reference } : {}) } : null;
        await deliver(found.plugin, reads ? path : null, stillCurrent, { type: "contribution", id, event: { type: "menu", target } });
      } catch (error) {
        fail(withCause(`error[A08005]: プラグイン ${name} の「${found.item.label}」で誤りがありました。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください`, error));
      }
    },
    /**
     * Opens a panel item's frame in `place`: the plugin's code draws there, and only the plugin that registered
     * the item hears of the opening, with the port to that frame. The function returned closes it.
     */
    openPanel: (name: string, id: string, place: unknown): (() => void) | null => {
      const found = itemOf(name, id, "panel");
      if (!found || !spawnPanel) return null;
      const { plugin } = found;
      const frame = plugin.frame!;
      plugin.panels.get(id)?.close();
      const refuse = (error: string) => {
        plugin.panelError = error;
        if (!plugin.closed) fail(withCause(`error[A08008]: プラグイン ${plugin.name} の下部パネル「${found.item.label}」を起動できませんでした。プラグインの作者に知らせるか、設定の「Aleph プラグイン」でこのプラグインを無効にしてください`, error));
        changed();
      };
      let panel: PanelFrame;
      try {
        panel = spawnPanel(plugin.source, id, place, refuse);
      } catch (error) {
        refuse(message(error));
        return null;
      }
      plugin.panels.set(id, panel);
      plugin.itemStatusKey = null;
      frame.port.postMessage({ type: "contribution", id, event: { type: "open" } }, [panel.bridge]);
      changed();
      return () => {
        if (plugin.panels.get(id) !== panel) return;
        plugin.panels.delete(id);
        panel.close();
        if (plugin.frame === frame && !plugin.closed) frame.port.postMessage({ type: "contribution", id, event: { type: "close" } });
      };
    },
    /** Why a plugin's panel frame could not start, for its row in the settings. */
    panelError: (name: string) => plugins.find((plugin) => plugin.name === name)?.panelError ?? null,
    saved: (current: Current, stillCurrent = alwaysCurrent) => {
      for (const plugin of plugins) {
        if (!plugin.hasSaves) continue;
        void sendCurrent(plugin, current, stillCurrent, (frame) => frame.port.postMessage({ type: "saved", current })).catch(() => {});
      }
    },
    clearStatus: (name?: string) => {
      for (const plugin of plugins) {
        if (name !== undefined && plugin.name !== name) continue;
        plugin.approvalRevision++;
        plugin.statusRevision++;
        plugin.itemStatusRevision++;
        plugin.itemStatusKey = null;
        plugin.status = [];
      }
      changed();
    },
    close: () => { reset(); },
  };
};
