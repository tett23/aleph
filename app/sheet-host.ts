// The main window's side of the sheet windows (docs/adr/0196): a tab moved to a window stays in the store, and
// the main window stays the one owner of its text, its saves and the LSP. This answers each window's messages,
// sends the changes made here, and takes the windows' texts in after a reload and before the main window closes.
// No DOM and no Tauri here: the store, the sending, the loading, the saving and the clock are given.
import type { At } from "./ctx.ts";
import type { Diag } from "./editor/types.ts";
import type { Gen, LspAnswer, LspQuery, ToMain, ToWindow, WindowText } from "./sheet-messages.ts";
import { WAIT_MS } from "./sheet-messages.ts";
import { mainBeginRead, mainFinishRead, mainLocal, mainReceive, mainSync, type MainSync } from "./sheet-sync.ts";
import type { Doc, State, Store, Tab } from "./store.ts";

export type Timers = { set: (f: () => void, ms: number) => unknown; clear: (id: unknown) => void };

export type HostDeps = {
  store: Store;
  send: (token: string, msg: ToWindow) => void;
  /** Reads a sheet from its file, for a window that registers a sheet this main window does not have. */
  load: (path: string) => Promise<Doc>;
  /** Saves one sheet with the ordinary save; true when it was written. */
  save: (path: string) => Promise<boolean>;
  timers: Timers;
  /** The caret to put in the sheet in front once its tab is back. */
  caret?: (at: At | null) => void;
  /** The window can go: the tab is back, or its sheets are all closed. */
  release?: (token: string) => void;
  /** The `dpi` setting (0 for automatic), sent for the PDFs. */
  dpi?: () => number;
  /** The main window's LSP client, asked on behalf of a window (docs/adr/0196 LSP). */
  lsp?: (q: LspQuery) => Promise<LspAnswer>;
  /** The diagnostics the main window's LSP client has for a sheet, placed for `text`; null when they are for another text. */
  diagnostics?: (path: string, text: string) => Diag[] | null;
};

const tabOf = (s: State, token: string): Tab | null => {
  for (const p of s.panes) for (const t of p.tabs) if (t.window === token) return t;
  return null;
};

const tabById = (s: State, id: number): Tab | null => {
  for (const p of s.panes) for (const t of p.tabs) if (t.id === id) return t;
  return null;
};

type Win = {
  /** The tab moved: by its id until the window is ready, then by the mark. */
  tab: number;
  mounted: boolean;
  gen: Gen;
  /** The sheets' paths in the tab's order, as the window knows them. */
  paths: string[];
  syncs: Map<string, MainSync>;
};

export const createSheetHost = (d: HostDeps) => {
  const wins = new Map<string, Win>();
  /** The marked tabs a reloaded main window waits for, until the timer shows them. */
  let waiting: Set<string> | null = null;
  /** Collecting the windows' texts before closing: who has not answered yet. */
  let collecting: { left: Set<string>; done: () => void; timer: unknown } | null = null;

  const tabFor = (s: State, token: string, w: Win) => (w.mounted ? tabOf(s, token) : tabById(s, w.tab));

  /** Puts a window's whole texts in the store; this is no change and counts no version. */
  const putTexts = (token: string, w: Win, texts: WindowText[], gen: Gen) => {
    w.gen = gen;
    const docs = tabFor(d.store.get(), token, w)?.open ?? [];
    for (const t of texts) {
      if (!w.paths.includes(t.path)) continue;
      w.syncs.set(t.path, mainSync(t.text));
      if (docs.find((x) => x.path === t.path)?.text !== t.text) d.store.dispatch({ type: "edit", path: t.path, text: t.text });
    }
  };

  const sendState = (token: string, w: Win) => {
    const t = tabFor(d.store.get(), token, w);
    const docs = t?.open ?? [];
    w.gen += 1;
    w.paths = docs.map((x) => x.path);
    w.syncs = new Map(docs.map((x) => [x.path, mainSync(x.text)]));
    d.send(token, {
      kind: "init",
      gen: w.gen,
      docs: docs.map(({ path, kind, text, project, workspace, grid }) => ({ path, kind, text, project, workspace, grid })),
      focus: t?.focus ?? 0,
      caret: null,
      vertical: d.store.get().vertical,
      dpi: d.dpi?.() ?? 0,
    });
    for (const path of w.paths) sendDiagnostics(token, w, path);
  };

  /** The diagnostics the LSP client has for a moved sheet, if they are for the text the main window has now. */
  const sendDiagnostics = (token: string, w: Win, path: string) => {
    const sync = w.syncs.get(path);
    const list = sync && d.diagnostics?.(path, sync.text);
    if (sync && list) d.send(token, { kind: "diagnostics", gen: w.gen, path, version: sync.version, list });
  };

  /** Completion or hover asked by a window, answered by the main window's client while the text stays the one asked about. */
  const answer = async (token: string, w: Win, m: ToMain & { kind: "lsp" }) => {
    const sync = w.syncs.get(m.path);
    const kind = tabFor(d.store.get(), token, w)?.open.find((x) => x.path === m.path)?.kind;
    const current = () => w.gen === m.gen && w.syncs.get(m.path)?.version === m.version && wins.get(token) === w;
    const asked = sync && kind && d.lsp && current() ? await d.lsp({ path: m.path, kind, text: sync.text, op: m.op, pos: m.pos, explicit: m.explicit }).catch(() => null) : null;
    d.send(token, { kind: "lsp", id: m.id, answer: current() ? asked : null });
  };

  const finishCollect = () => {
    if (!collecting) return;
    const { done, timer } = collecting;
    d.timers.clear(timer);
    collecting = null;
    done();
  };

  /** A window registering again with this (reloaded) main window (docs/adr/0196 メインウィンドウを読み直したとき). */
  const register = async (token: string, gen: Gen, texts: WindowText[], focus: number) => {
    const known = new Map(d.store.get().panes.flatMap((p) => p.tabs.flatMap((t) => t.open.map((x) => [x.path, x] as const))));
    const docs = await Promise.all(texts.map(async (x) => ({ ...(known.get(x.path) ?? (await d.load(x.path))), text: x.text })));
    const w: Win = { tab: -1, mounted: true, gen, paths: texts.map((x) => x.path), syncs: new Map(texts.map((x) => [x.path, mainSync(x.text)])) };
    wins.set(token, w);
    waiting?.delete(token);
    d.store.dispatch({ type: "adoptWindow", token, docs, focus });
    w.tab = tabOf(d.store.get(), token)?.id ?? -1;
    d.send(token, { kind: "registered", gen });
    for (const path of w.paths) sendDiagnostics(token, w, path);
  };

  const receive = async (token: string, m: ToMain) => {
    if (m.kind === "register") return register(token, m.gen, m.docs, m.focus);
    const w = wins.get(token);
    if (!w) return;
    switch (m.kind) {
      case "state":
        return sendState(token, w);
      case "mounted":
        if (w.mounted || !tabById(d.store.get(), w.tab)) return;
        w.mounted = true;
        return d.store.dispatch({ type: "markWindow", id: w.tab, token });
      case "changes": {
        const sync = w.syncs.get(m.path);
        if (!sync || m.gen !== w.gen) return;
        const r = mainReceive(sync, m.batch);
        w.syncs.set(m.path, r.sync);
        // the store follows; its subscription finds the text it expects and sends nothing more
        if (r.sync.text !== sync.text) d.store.dispatch({ type: "edit", path: m.path, text: r.sync.text });
        for (const msg of r.out) d.send(token, { kind: "sync", gen: w.gen, path: m.path, msg });
        return;
      }
      case "front":
        return d.store.dispatch({ type: "windowFocus", token, path: m.path });
      case "save": {
        const ok = await d.save(m.path).catch(() => false);
        return d.send(token, { kind: "saved", path: m.path, ok });
      }
      case "return":
        wins.delete(token);
        // the caret is asked for before the tab is drawn again
        d.caret?.(m.caret);
        d.store.dispatch({ type: "unmarkWindow", token });
        return d.release?.(token);
      case "quitAnswer":
        putTexts(token, w, m.docs, m.gen);
        if (collecting?.left.delete(token) && !collecting.left.size) finishCollect();
        return;
      case "lsp":
        return answer(token, w, m);
      case "failed":
        return;
    }
  };

  // the changes made here to a moved sheet go to its window; a renamed sheet's new path, a closed one's end
  d.store.subscribe((s) => {
    for (const [token, w] of [...wins]) {
      const t = tabFor(s, token, w);
      if (!t) {
        if (!w.mounted) continue;
        for (const path of w.paths) d.send(token, { kind: "closed", path });
        wins.delete(token);
        d.release?.(token);
        continue;
      }
      const paths = t.open.map((x) => x.path);
      if (paths.length === w.paths.length) {
        // a rename keeps the place of the sheet in the tab (I11)
        paths.forEach((path, i) => {
          const from = w.paths[i];
          if (from === path) return;
          const sync = w.syncs.get(from);
          w.syncs.delete(from);
          if (sync) w.syncs.set(path, sync);
          d.send(token, { kind: "renamed", from, to: path });
        });
      } else
        for (const path of w.paths.filter((p) => !paths.includes(p))) {
          w.syncs.delete(path);
          d.send(token, { kind: "closed", path });
        }
      w.paths = paths;
      for (const doc of t.open) {
        const sync = w.syncs.get(doc.path);
        if (!sync || sync.text === doc.text) continue;
        const r = mainLocal(sync, doc.text);
        w.syncs.set(doc.path, r.sync);
        for (const msg of r.out) d.send(token, { kind: "sync", gen: w.gen, path: doc.path, msg });
      }
    }
  });

  return {
    /** A move begins: the window is being made for the tab of `id`. */
    begin(token: string, id: number) {
      wins.set(token, { tab: id, mounted: false, gen: 0, paths: [], syncs: new Map() });
    },
    /** The move failed before the window was ready: the tab stays as it was. */
    abort(token: string) {
      const w = wins.get(token);
      if (w && !w.mounted) wins.delete(token);
    },
    /** The window went without giving the tab back: the tab is shown again with the text the store has. */
    gone(token: string) {
      if (!wins.delete(token)) return;
      d.store.dispatch({ type: "unmarkWindow", token });
    },
    receive,
    /** The tokens of the windows this main window talks with. */
    windows: () => [...wins.keys()],
    /** After a reload: the marked tabs wait a second for their windows to register again, then are shown as tabs. */
    started() {
      const s = d.store.get();
      const tokens = new Set(s.panes.flatMap((p) => p.tabs.flatMap((t) => (t.window && !wins.has(t.window) ? [t.window] : []))));
      if (!tokens.size) return;
      waiting = tokens;
      d.timers.set(() => {
        const left = waiting ?? new Set<string>();
        waiting = null;
        for (const token of left) d.store.dispatch({ type: "unmarkWindow", token });
      }, WAIT_MS);
    },
    /**
     * Before the main window closes or Aleph quits: every window is told, and the texts of those that answer
     * within a second are put in the store (docs/adr/0196 閉じるときと終えるとき). Resolves when all answered or the second passed.
     */
    collect(): Promise<void> {
      const tokens = [...wins.entries()].filter(([, w]) => w.mounted).map(([t]) => t);
      if (!tokens.length) return Promise.resolve();
      finishCollect();
      return new Promise<void>((done) => {
        collecting = { left: new Set(tokens), done, timer: d.timers.set(finishCollect, WAIT_MS) };
        for (const token of tokens) d.send(token, { kind: "quitting" });
      });
    },
    /** Closing or quitting was called off: the windows take input again. */
    cancelQuit() {
      finishCollect();
      for (const [token, w] of wins) if (w.mounted) d.send(token, { kind: "quitCancelled" });
    },
    /** A PDF or an image shown in a window is drawn again after its file changed. */
    redraw(path: string) {
      for (const [token, w] of wins) if (w.paths.includes(path)) d.send(token, { kind: "redraw", path });
    },
    /** The LSP client has new diagnostics for a sheet: a window that shows it gets them (docs/adr/0196 LSP). */
    diagnosticsChanged(path: string) {
      for (const [token, w] of wins) if (w.mounted && w.syncs.has(path)) sendDiagnostics(token, w, path);
    },
    /** Brings a sheet to the front of its window. */
    front(token: string, path: string, at?: At) {
      d.send(token, { kind: "front", path, at });
    },
    /**
     * A step that reads a moved sheet's text and puts in an answer later (the dialog of a change outside):
     * the answer is shifted past the changes accepted meanwhile. Null for a sheet not moved.
     */
    read(path: string): { text: string; finish: (answer: string) => string } | null {
      const w = [...wins.values()].find((x) => x.mounted && x.syncs.has(path));
      if (!w) return null;
      const r = mainBeginRead(w.syncs.get(path)!);
      w.syncs.set(path, r.sync);
      return {
        text: r.sync.text,
        finish: (answer) => {
          const now = w.syncs.get(path);
          if (!now) return answer;
          const done = mainFinishRead(now, r.id, answer);
          w.syncs.set(path, done.sync);
          return done.text;
        },
      };
    },
  };
};

export type SheetHost = ReturnType<typeof createSheetHost>;
