// What a tab moved to a window of its own carries, and the messages that keep the diff and the font specimens
// alive in their windows (docs/adr/0175, docs/adr/0196 差分とフォント見本のタブ). No DOM and no Tauri here.
import { reloadedSnapshot, type SheetSnapshot } from "./difftab/snapshot.ts";
import type { WorkspaceDiffRead } from "./difftab/workspace-view.ts";
import type { SpecimenSample } from "./font-specimens.ts";
import type { Action, FontSpecimen, PreviewMode, State, Tab } from "./store.ts";

/** What a window gives back with its tab. */
export type TabReturn =
  | { kind: "preview"; mode: PreviewMode }
  | { kind: "plot"; project: string }
  /** The workspace diff, or a snapshot's diff (as replaced in the window). */
  | { kind: "diff"; workspace: string | null; snapshot?: SheetSnapshot }
  | { kind: "font"; font: FontSpecimen };

/** What the main window sends a diff or a font specimen window when it starts. */
export type TabState = { kind: "diff"; workspace: string | null; snapshot?: SheetSnapshot } | { kind: "font"; font: FontSpecimen };

/** From a tab window to the main window, on `aleph:tab:<token>:main`. */
export type TabToMain =
  | { kind: "mounted" }
  | { kind: "return"; tab: TabReturn }
  | { kind: "failed"; message: string }
  /** The state, asked when the window starts. */
  | { kind: "state" }
  /** A file link of the diff: the main window opens the file. */
  | { kind: "open"; path: string }
  /** A snapshot read again: the sheet's text and its base, asked of the main window. */
  | { kind: "source"; path: string }
  /** The workspace diff, asked of the main window, which reads the tab's own workspace (docs/adr/0276). */
  | { kind: "diff"; seq: number };

/** From the main window to a tab window, on `aleph:tab:<token>:tab`. */
export type TabToWindow =
  | { kind: "state"; state: TabState }
  /** The project's sample text and language, sent again whenever they change. */
  | { kind: "sample"; sample: SpecimenSample }
  /** A snapshot's sheet text (null when the sheet is not open) and base (false when it cannot be read). */
  | { kind: "source"; path: string; base: string | null | false; text: string | null }
  /** The answer to the window's `diff` of the same `seq`. */
  | { kind: "diff"; seq: number; read: WorkspaceDiffRead };

export const tabEvent = (token: string, to: "main" | "tab") => `aleph:tab:${token}:${to}`;

/** The state of a diff or font specimen tab, for its window; null for other tabs. */
export const tabStateOf = (t: Tab, workspace: string | null): TabState | null =>
  t.diff ? (t.snapshot ? { kind: "diff", workspace, snapshot: t.snapshot } : { kind: "diff", workspace })
    : t.fontSpecimen ? { kind: "font", font: t.fontSpecimen } : null;

/** What the tab gives back as it is in its window. */
export const returnOf = (st: TabState): TabReturn => st;

const EMPTY = { open: [], focus: 0, plot: null, preview: false, diff: false } satisfies Omit<Tab, "id">;

/**
 * The actions that give a tab back at its place (or in the current pane when its pane is gone); an equal tab
 * opened meanwhile is selected instead of doubled (docs/adr/0175 I4). The one diff tab takes the returned snapshot.
 */
export const returnActions = (s: State, back: TabReturn, at: { pane: number; index: number }): Action[] => {
  const tabs = s.panes.flatMap((p) => p.tabs);
  switch (back.kind) {
    case "preview": {
      const mode: Action[] = s.previewMode !== back.mode ? [{ type: "previewMode", mode: back.mode }] : [];
      if (tabs.some((t) => t.preview)) return [...mode, { type: "showPreview" }];
      return [...mode, { type: "attachTab", tab: { ...EMPTY, preview: true }, at }];
    }
    case "plot":
      if (tabs.some((t) => t.plot === back.project)) return [{ type: "plot", project: back.project }];
      return [{ type: "attachTab", tab: { ...EMPTY, plot: back.project }, at }];
    case "diff":
      if (tabs.some((t) => t.diff)) return [{ type: "showDiff", snapshot: back.snapshot }];
      return [{ type: "attachTab", tab: back.snapshot ? { ...EMPTY, diff: true, snapshot: back.snapshot } : { ...EMPTY, diff: true }, at }];
    case "font":
      if (tabs.some((t) => t.fontSpecimen?.project === back.font.project && t.fontSpecimen.path === back.font.path))
        return [{ type: "showFontSpecimen", font: back.font }];
      return [{ type: "attachTab", tab: { ...EMPTY, fontSpecimen: back.font }, at }];
  }
};

export type TabHostDeps = {
  state: TabState;
  send: (m: TabToWindow) => void;
  /** The main window's sample of a project, each time it changes (and at once when it has one); returns the stop. */
  watch: (project: string, f: (sample: SpecimenSample) => void) => () => void;
  /** A sheet's text in the main window's store and its base. */
  source: (path: string) => Promise<{ base: string | null | false; text: string | null }>;
  open: (path: string) => void;
  /** Reads a workspace's diff from Git, in the main window (docs/adr/0276). */
  diff: (workspace: string) => Promise<WorkspaceDiffRead>;
};

const NO_WORKSPACE = "ワークスペースがありません。"; // ADR 0189: not an error text

/** The main window's side of a diff or font specimen window. */
export const createTabHost = (d: TabHostDeps) => {
  let unwatch: (() => void) | null = null;
  return {
    async receive(m: TabToMain) {
      switch (m.kind) {
        case "state":
          d.send({ kind: "state", state: d.state });
          // the sample text lives in the main window's font panel: sent again whenever it changes
          if (d.state.kind === "font" && !unwatch) unwatch = d.watch(d.state.font.project, (sample) => d.send({ kind: "sample", sample }));
          return;
        case "open":
          return d.open(m.path);
        case "source": {
          const r = await d.source(m.path).catch(() => ({ base: false as const, text: null }));
          return d.send({ kind: "source", path: m.path, ...r });
        }
        case "diff": {
          // only the moved tab's own workspace is read, whatever the request carries (docs/adr/0276 I2)
          if (d.state.kind !== "diff" || !Number.isSafeInteger(m.seq)) return;
          const ws = d.state.workspace;
          const read = ws === null ? { issue: NO_WORKSPACE } : await d.diff(ws).catch((): WorkspaceDiffRead => ({ issue: "error[A02065]: 差分を読み込めませんでした。「再読み込み」を押してください" }));
          return d.send({ kind: "diff", seq: m.seq, read });
        }
      }
    },
    /** The window went or gave the tab back. */
    stop() {
      unwatch?.();
      unwatch = null;
    },
  };
};

export type TabGuestView = {
  draw: (st: TabState) => void;
  sample: (sample: SpecimenSample) => void;
  /** Why a snapshot could not be read again. */
  note: (message: string) => void;
};

export const SOURCE_CLOSED = "error[A02066]: 対象のシートが開いていないため、差分を再読み込みできません。シートを開いてから、もう一度「再読み込み」を押してください";
export const SOURCE_NO_BASE = "error[A02067]: 比較元を Git から読めないため、差分を再読み込みできませんでした。もう一度「再読み込み」を押してください";

/** The window's side of a diff or font specimen tab: its state, replaced in the window, and given back. */
export const createTabGuest = (send: (m: TabToMain) => void, view: TabGuestView) => {
  let st: TabState | null = null;
  let asking: { path: string; done: (r: { base: string | null; text: string } | string) => void } | null = null;
  let diffSeq = 0;
  let diffAsking: { seq: number; done: (r: WorkspaceDiffRead | null) => void } | null = null;
  const draw = (next: TabState) => {
    st = next;
    view.draw(next);
  };
  const snapshot = () => (st?.kind === "diff" ? st.snapshot : undefined);
  const guest = {
    start: () => send({ kind: "state" }),
    receive(m: TabToWindow) {
      switch (m.kind) {
        case "state":
          return draw(m.state);
        case "sample":
          return view.sample(m.sample);
        case "source": {
          if (!asking || asking.path !== m.path) return;
          const { done } = asking;
          asking = null;
          return done(m.text === null ? SOURCE_CLOSED : m.base === false ? SOURCE_NO_BASE : { base: m.base, text: m.text });
        }
        case "diff": {
          if (!diffAsking || diffAsking.seq !== m.seq) return;
          const { done } = diffAsking;
          diffAsking = null;
          return done(m.read);
        }
      }
    },
    /** A snapshot's sheet text and base, asked of the main window; a newer question drops the one before. */
    source(path: string): Promise<{ base: string | null; text: string } | string> {
      asking?.done("");
      return new Promise((done) => {
        asking = { path, done };
        send({ kind: "source", path });
      });
    },
    /** The workspace diff, read by the main window; a newer question drops the one before (null). */
    diff(): Promise<WorkspaceDiffRead | null> {
      diffAsking?.done(null);
      const seq = ++diffSeq;
      return new Promise((done) => {
        diffAsking = { seq, done };
        send({ kind: "diff", seq });
      });
    },
    /** The snapshot shown now. */
    snapshot,
    /** The snapshot replaced in the window (docs/adr/0196): it goes back with `return`. */
    replace(next: SheetSnapshot) {
      if (st?.kind === "diff" && st.snapshot) draw({ ...st, snapshot: next });
    },
    /** The snapshot's "再読み込み": read again from the main window's text and base. */
    async reload() {
      const now = snapshot();
      if (!now) return;
      const r = await guest.source(now.path);
      if (snapshot() !== now) return;
      if (typeof r === "string") return void (r && view.note(r));
      guest.replace(reloadedSnapshot(now, r.base, r.text));
    },
    /** The snapshot's "ワークスペース全体の差分": the window shows the workspace's diff. */
    workspaceDiff() {
      if (st?.kind === "diff") draw({ kind: "diff", workspace: st.workspace });
    },
    /** A file link of the diff. */
    open: (path: string) => send({ kind: "open", path }),
    current: (): TabReturn | null => (st ? returnOf(st) : null),
  };
  return guest;
};
