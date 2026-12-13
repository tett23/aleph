// A sheet window's side (docs/adr/0196): no store, no LSP and no writing to files of its own. It applies the
// writer's input at once, sends it to the main window, shifts it past the changes the main window accepted first,
// and takes those changes in. Completion, hover and diagnostics come from the main window's LSP client.
// No DOM and no Tauri here: the sending and the editors are given.
import type { At } from "./ctx.ts";
import type { Diag } from "./editor/types.ts";
import type { Gen, LspAnswer, LspOp, ToMain, ToWindow, WindowDoc } from "./sheet-messages.ts";
import { makeChange, mapPosition, settled, sheetInput, sheetReceive, sheetRegister, sheetRegistered, sheetSync, type Batch, type Change, type SheetSync } from "./sheet-sync.ts";

export type ClientView = {
  /** The sheets to show, in order, with the one in front; made again when the main window sends the state. `dpi` is for the PDFs. */
  show: (docs: WindowDoc[], focus: number, caret: At | null, vertical: boolean, dpi: number) => void;
  /** The main window's diagnostics of a sheet, placed for the text shown. */
  diagnostics: (path: string, list: Diag[]) => void;
  /** A change from elsewhere, shifted for the text shown, put in the sheet's editor. */
  apply: (path: string, change: Change) => void;
  renamed: (from: string, to: string) => void;
  redraw: (path: string) => void;
  front: (path: string, at?: At) => void;
  closed: (path: string) => void;
  saved: (path: string, ok: boolean) => void;
  /** Input stops while the main window closes, and starts again when it does not. */
  frozen: (on: boolean) => void;
  /** Every sheet closed in the main window: the window goes. */
  empty: () => void;
};

export const createSheetClient = (send: (m: ToMain) => void, view: ClientView) => {
  let gen: Gen = 0;
  let order: string[] = [];
  let focus = "";
  const syncs = new Map<string, SheetSync>();
  /** Saves asked while changes were still on their way, sent once they are all accepted. */
  const saves = new Set<string>();
  let giving: { caret: At | null } | null = null;
  let ready = false;
  /** The diagnostics last received for each sheet, until the window reaches their version. */
  const diags = new Map<string, { version: number; list: Diag[] }>();
  /** Completion and hover asked: those waiting for the sheet's changes to be accepted, and those sent. */
  let waiting: { path: string; go: () => void }[] = [];
  const asks = new Map<number, { path: string; text: string; done: (a: LspAnswer) => void }>();
  let nextAsk = 1;

  /** The diagnostics of the version the window has, moved past the input not yet accepted. */
  const showDiagnostics = (path: string) => {
    const s = syncs.get(path);
    const dg = diags.get(path);
    if (!s || !dg || dg.version > s.version) return;
    diags.delete(path);
    if (dg.version < s.version) return;
    const at = (pos: number) => s.pending.reduce((p, c) => mapPosition(c, p), pos);
    view.diagnostics(path, dg.list.map((x) => ({ ...x, from: at(x.from), to: Math.max(at(x.from), at(x.to)) })));
  };

  /** Drops what was asked of the LSP: the state was sent again, and versions start over. */
  const dropAsks = () => {
    for (const a of asks.values()) a.done(null);
    asks.clear();
    const was = waiting;
    waiting = [];
    for (const x of was) x.go();
  };

  const post = (path: string, batch: Batch | null) => {
    if (batch) send({ kind: "changes", gen, path, batch });
  };

  /** What waited for the changes to be accepted: the saves, then the tab given back. */
  const after = () => {
    for (const path of [...saves]) {
      const s = syncs.get(path);
      if (!s || !settled(s)) continue;
      saves.delete(path);
      send({ kind: "save", path });
    }
    if (giving && client.settled()) {
      send({ kind: "return", caret: giving.caret });
      giving = null;
    }
    // completion and hover go once the sheet's text is the one the main window has
    const due = waiting.filter((x) => {
      const s = syncs.get(x.path);
      return !s || settled(s);
    });
    waiting = waiting.filter((x) => !due.includes(x));
    for (const x of due) x.go();
  };

  const texts = () => order.map((path) => ({ path, text: syncs.get(path)!.text }));

  const client = {
    /** The window started, or was reloaded: it asks for the state. */
    start() {
      send({ kind: "state" });
    },
    receive(m: ToWindow): void {
      switch (m.kind) {
        case "init":
          gen = m.gen;
          order = m.docs.map((x) => x.path);
          focus = order[m.focus] ?? order[0] ?? "";
          syncs.clear();
          diags.clear();
          for (const x of m.docs) syncs.set(x.path, sheetSync(x.text));
          dropAsks();
          view.show(m.docs, m.focus, m.caret, m.vertical, m.dpi);
          if (!ready) send({ kind: "mounted" });
          ready = true;
          return;
        case "sync": {
          const s = syncs.get(m.path);
          if (!s || m.gen !== gen) return;
          const r = sheetReceive(s, m.msg);
          syncs.set(m.path, r.sync);
          for (const c of r.applied) view.apply(m.path, c);
          post(m.path, r.send);
          showDiagnostics(m.path);
          return after();
        }
        case "diagnostics":
          if (m.gen !== gen || !syncs.has(m.path)) return;
          diags.set(m.path, { version: m.version, list: m.list });
          return showDiagnostics(m.path);
        case "lsp": {
          const a = asks.get(m.id);
          if (!a) return;
          asks.delete(m.id);
          // an answer about a text changed since would be misplaced
          return a.done(syncs.get(a.path)?.text === a.text ? m.answer : null);
        }
        case "renamed": {
          const s = syncs.get(m.from);
          if (!s) return;
          syncs.delete(m.from);
          syncs.set(m.to, s);
          order = order.map((p) => (p === m.from ? m.to : p));
          if (focus === m.from) focus = m.to;
          if (saves.delete(m.from)) saves.add(m.to);
          return view.renamed(m.from, m.to);
        }
        case "redraw":
          return view.redraw(m.path);
        case "front":
          if (!syncs.has(m.path)) return;
          focus = m.path;
          return view.front(m.path, m.at);
        case "closed":
          syncs.delete(m.path);
          saves.delete(m.path);
          order = order.filter((p) => p !== m.path);
          view.closed(m.path);
          if (!order.length) view.empty();
          return;
        case "saved":
          return view.saved(m.path, m.ok);
        case "registered":
          if (m.gen !== gen) return;
          for (const [path, s] of syncs) {
            const r = sheetRegistered(s);
            syncs.set(path, r.sync);
            post(path, r.send);
          }
          return after();
        case "quitting":
          // the texts shown go whole, and the versions start again; input waits for the answer
          gen += 1;
          for (const [path, s] of syncs) syncs.set(path, sheetRegister(s));
          view.frozen(true);
          return send({ kind: "quitAnswer", gen, docs: texts() });
        case "quitCancelled":
          view.frozen(false);
          return client.receive({ kind: "registered", gen });
      }
    },
    /** The writer's input in a sheet: the editor's text after it. */
    input(path: string, text: string) {
      const s = syncs.get(path);
      if (!s || s.text === text) return;
      const r = sheetInput(s, makeChange(s.text, text));
      syncs.set(path, r.sync);
      post(path, r.send);
    },
    /**
     * Completion or hover at `pos` of the text shown, asked of the main window's LSP client (docs/adr/0196 LSP).
     * Asked once the sheet's changes are accepted, so that both windows have the same text; null when the text
     * changed before the answer came.
     */
    request(path: string, op: LspOp, pos: number, explicit: boolean): Promise<LspAnswer> {
      return new Promise((done) => {
        const go = () => {
          const s = syncs.get(path);
          if (!s || !settled(s)) return done(null);
          const id = nextAsk++;
          asks.set(id, { path, text: s.text, done });
          send({ kind: "lsp", id, gen, path, version: s.version, op, pos, explicit });
        };
        const s = syncs.get(path);
        if (!s) return done(null);
        if (settled(s)) return go();
        waiting.push({ path, go });
      });
    },
    /** The writer brought another sheet to the front. */
    focus(path: string) {
      if (path === focus || !syncs.has(path)) return;
      focus = path;
      send({ kind: "front", path });
    },
    /** ⌘S: sent once every change of the sheet is accepted (I7). */
    save(path: string) {
      if (!syncs.has(path)) return;
      saves.add(path);
      after();
    },
    /** "タブに戻す" and the close button: sent once every change is accepted. */
    giveBack(caret: At | null) {
      giving = { caret };
      after();
    },
    /** A reloaded main window started: every sheet is sent whole, and input meanwhile waits (docs/adr/0196). */
    mainStarted() {
      if (!ready) return;
      gen += 1;
      for (const [path, s] of syncs) syncs.set(path, sheetRegister(s));
      send({ kind: "register", gen, docs: texts(), focus: Math.max(0, order.indexOf(focus)) });
    },
    /** Whether every change made here was accepted by the main window. */
    settled: () => [...syncs.values()].every(settled),
    text: (path: string) => syncs.get(path)?.text ?? null,
    version: (path: string) => syncs.get(path)?.version ?? null,
    paths: () => [...order],
  };
  return client;
};

export type SheetClient = ReturnType<typeof createSheetClient>;
