// The diff and the font specimens in windows of their own (docs/adr/0196 差分とフォント見本のタブ): the window's
// side. The window asks the main window for the tab's state, draws it, then says it is ready; the diff's file
// links and a snapshot's sources are asked of the main window, and the font specimen's sample text comes from it.
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { api } from "./api.ts";
import { normalize } from "./config.ts";
import { drawWorkspaceDiff } from "./difftab/workspace-draw.ts";
import { drawSnapshotView } from "./difftab/snapshot-view.ts";
import { createSpecimenSamples } from "./font-specimens.ts";
import { fontSpecimenView } from "./fontpanel.ts";
import { validToken } from "./sheet-messages.ts";
import { joinTabWindow } from "./tab-window.ts";
import { createTabGuest, tabEvent, type TabReturn, type TabState, type TabToMain, type TabToWindow } from "./tab-window-state.ts";
import { applyTheme, mountAppearance } from "./theme.ts";

/** A diff or font specimen window: `view` is "diff" or "font", `token` joins it to the move. */
export const startTabStateWindow = async (view: "diff" | "font", token: string) => {
  const me = getCurrentWebviewWindow();
  if (me.label !== `tab-${token}` || !validToken(token)) return;
  const config = normalize(JSON.parse(await api.configLoad().catch(() => "{}")));
  applyTheme(config);
  mountAppearance(config);
  const app = document.getElementById("app")!;
  app.innerHTML = view === "diff"
    ? `<div class="pwin"><div class="tabview diff-tab"><div class="dhead"></div><div class="dbody"></div></div></div>`
    : `<div class="pwin"><div class="tabview font-window"></div></div>`;
  const root = app.querySelector<HTMLElement>(".tabview")!;
  const send = (m: TabToMain) => void emitTo({ kind: "WebviewWindow", label: "main" }, tabEvent(token, "main"), m).catch(() => {});
  const samples = createSpecimenSamples();
  let release: (() => void) | null = null;
  let drawn: (() => void) | null = null;
  const ready = new Promise<void>((resolve) => (drawn = resolve));

  const drawDiff = (st: TabState & { kind: "diff" }) => {
    const head = root.querySelector<HTMLElement>(".dhead")!;
    const body = root.querySelector<HTMLElement>(".dbody")!;
    if (!st.snapshot) {
      // read by the main window: this window may not call Git (docs/adr/0276)
      void drawWorkspaceDiff(head, body, st.workspace, {
        read: () => guest.diff(),
        current: () => guest.snapshot() === undefined,
        open: (path) => guest.open(path),
      });
      return;
    }
    const snapshot = st.snapshot;
    // the snapshot is replaced here, from the main window's text and base, and goes back with the tab
    drawSnapshotView(head, body, snapshot, {
      source: () => guest.source(snapshot.path),
      current: () => guest.snapshot() === snapshot,
      replace: (next) => guest.replace(next),
      workspace: () => guest.workspaceDiff(),
    });
  };

  const guest = createTabGuest(send, {
    draw: (st) => {
      if (st.kind === "diff") drawDiff(st);
      else if (!release) {
        root.classList.add("font-specimen-tab");
        release = fontSpecimenView(root, st.font, samples);
      }
      drawn?.();
    },
    // the main window's sample text, drawn again whenever it changes there
    sample: (sample) => {
      const st = guest.current();
      if (st?.kind === "font") samples.set(st.font.project, sample);
    },
    note: () => {},
  });
  await me.listen<TabToWindow>(tabEvent(token, "tab"), ({ payload }) => {
    if (payload && typeof payload === "object") guest.receive(payload);
  });
  window.addEventListener("pagehide", () => release?.(), { once: true });
  guest.start();
  // ready once the state is drawn: only then does the main window take the tab away
  await ready;
  await joinTabWindow(token, (): TabReturn => guest.current()!);
};
