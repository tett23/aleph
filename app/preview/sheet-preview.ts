// The page preview of the open sheet alone (docs/adr/0361): when it is asked for, when the whole book is built
// behind it, and what its head says. Pure: the clock, the server and the font check are given.
import { esc } from "../esc.ts";
import type { ComposeMode } from "./galley-mode.ts";
import type { PdfPreviewTarget } from "./pages.ts";
import type { Clock } from "./wait.ts";

/** What the pages are of, as the user chose it for a project. */
export type PageScope = "all" | "sheet";
/** The kinds of pages, whose builds do not stop one another (docs/adr/0353). */
export type PageKind = ComposeMode | "sheet";

/** The sheet is asked for once the input has stopped for this long. */
export const SHEET_WAIT_MS = 300;
/** The whole book is built behind the sheet once this long has passed since the last edit. */
export const BACKGROUND_AFTER_MS = 60_000;

// ---- golem/sheetPdf (Golem root ADR 0830) ----

export type ApprovedFont = { sha256: string; face: number };
/** A font of Golem's plan (Golem root ADR 0591), which only Rust reads. */
export type PlannedFont = ApprovedFont & Record<string, unknown>;
export type SheetPdfParams = { textDocument: { uri: string }; outputDir: string; pageValues?: string; approvedFonts: ApprovedFont[] };
export type SheetNumbers = { pageNumbers: "current" | "provisional" | "none"; position: "current" | "provisional" };
export type SheetPdfBuilt = SheetNumbers & { kind: "built"; pdf: string; layoutMap: string; firstPage: { physical: number; shown: string } };
export type SheetPdfResult = SheetPdfBuilt | { kind: "font-approval"; fonts: PlannedFont[] };

/** Whether the project's server builds one sheet: null while it starts, "down" when it could not start or ended. */
export type SheetSupport = boolean | null | "down";

/** The language server as the page preview asks it. */
export type SheetServer = {
  supported: (project: string) => SheetSupport;
  /** Sends what the editor has, then the request; `signal` gives the answer up. */
  request: (project: string, params: SheetPdfParams, signal: AbortSignal) => Promise<SheetPdfResult>;
};

/** Requests in a row for one build: the second has the fonts approved, the third those of a file that changed meanwhile. */
const MAX_REQUESTS = 3;

/** Asks for the sheet, and again once the fonts it uses have passed the check (I7). */
export const requestSheet = async (ask: {
  approved: () => Promise<ApprovedFont[]>;
  request: (approved: ApprovedFont[]) => Promise<SheetPdfResult>;
  /** Checks the fonts as the whole build does, and gives every font approved; throws the reason of a refusal. */
  approve: (fonts: PlannedFont[]) => Promise<ApprovedFont[]>;
}): Promise<SheetPdfBuilt> => {
  let approved = await ask.approved();
  for (let sent = 1; ; sent++) {
    const answer = await ask.request(approved);
    if (answer.kind === "built") return answer;
    if (sent === MAX_REQUESTS) throw new Error("許可したフォントの許可を、Golem がくりかえし求めました。設定の「Golem・shem・ktav・Sofel」で、Golem を対応版にしてください");
    approved = await ask.approve(answer.fonts);
  }
};

// ---- when ----

/** Asks for a project's sheet once its input has stopped. */
export const createSheetWaiter = (clock: Clock) => {
  const timers = new Map<string, number>();
  const cancel = (project: string) => {
    const id = timers.get(project);
    if (id !== undefined) clock.clear(id);
    timers.delete(project);
  };
  return {
    edited: (project: string, run: () => void) => {
      cancel(project);
      timers.set(project, clock.set(() => {
        timers.delete(project);
        run();
      }, SHEET_WAIT_MS));
    },
    waiting: (project: string) => timers.has(project),
    cancel,
  };
};

type Behind = { lastEdit: number; timer: number | null; running: boolean; /** built, or failed, since the last change */ spent: boolean };

/** The whole book built behind the sheet: once after each pause of 60 s, and stopped by the next edit (I1, I2). */
export const createBackground = (clock: Clock, port: {
  /** Whether the sheet is shown, everything is saved, and its page numbers are not current. */
  ready: (project: string) => boolean;
  start: (project: string) => void;
  stop: (project: string) => void;
}) => {
  const projects = new Map<string, Behind>();
  const disarm = (own: Behind) => {
    if (own.timer !== null) clock.clear(own.timer);
    own.timer = null;
  };
  const attempt = (project: string, own: Behind) => {
    if (own.running || own.spent || !port.ready(project)) return;
    port.start(project);
    own.running = own.spent = true;
  };
  const arm = (project: string, own: Behind) => {
    disarm(own);
    const left = own.lastEdit + BACKGROUND_AFTER_MS - clock.now();
    if (left <= 0) return attempt(project, own);
    own.timer = clock.set(() => {
      own.timer = null;
      attempt(project, own);
    }, left);
  };
  return {
    /** A manuscript, a setting, an extension or a font changed. */
    edited: (project: string) => {
      const own = projects.get(project) ?? { lastEdit: 0, timer: null, running: false, spent: false };
      projects.set(project, own);
      if (own.running) port.stop(project);
      Object.assign(own, { lastEdit: clock.now(), running: false, spent: false });
      arm(project, own);
    },
    /** A sheet was shown, its pages came, or a file was saved: what `ready` answers may have changed. */
    check: (project: string) => {
      const own = projects.get(project) ?? { lastEdit: clock.now(), timer: null, running: false, spent: false };
      projects.set(project, own);
      if (!own.running && !own.spent) arm(project, own);
    },
    /** The build ended, or another one of the whole took its place. */
    ended: (project: string) => {
      const own = projects.get(project);
      if (own) own.running = false;
    },
    /** The whole is shown now: a build that runs is kept for it, and none starts. */
    release: (project: string) => {
      const own = projects.get(project);
      if (own) disarm(own);
      projects.delete(project);
    },
  };
};

// ---- the head ----

const NUMBERS = { current: "", provisional: "ページ番号は前の全体の組版のものです", none: "ページ番号はまだ決まっていません" };

/** What of the pages in the pane is provisional (I3); null while they are not a sheet's. */
export const sheetNote = (shown: SheetNumbers | null | undefined): string =>
  shown ? [NUMBERS[shown.pageNumbers], shown.position === "provisional" ? "ページの始まりの位置は仮です" : ""].filter(Boolean).join("。") : "";

export type ScopeInput = {
  composeMode: ComposeMode;
  /** The choice remembered for the project; null shows the sheet (docs/adr/0362). */
  scope: PageScope | null;
  supported: SheetSupport;
  /** The open sheet is of the project whose pages are shown (docs/adr/0355). */
  ownSheet: boolean;
  /** The open file is not a sheet, and none was shown alone before it (docs/adr/0362). */
  noSheetYet: boolean;
  pdfTarget: PdfPreviewTarget;
};
/** The scope shown, and why 「シート」 cannot be chosen. */
export type ScopeSwitch = { shown: PageScope; refused: string | null };

const refusalOf = ({ composeMode, supported, ownSheet, noSheetYet, pdfTarget }: ScopeInput): string | null =>
  composeMode === "galley" ? "「本組」に切り替えると使えます"
    : supported === false ? "この Golem はシートだけの組版に対応していません。Golem を新しくすると使えます"
      : supported === "down" ? "Golem の言語サーバーが動いていません。設定の「Golem・shem・ktav・Sofel」で、Golem の行の「再読み込み」を押すと使えます"
      : pdfTarget !== "pdf" ? "名前付きの PDF 出力は本の全体で組みます。「標準 PDF」を選ぶと使えます"
        : !ownSheet ? "表示しているプロジェクトのシートを開くと使えます"
          : noSheetYet ? "シートを開くと使えます"
            : null;

export const scopeSwitch = (input: ScopeInput): ScopeSwitch => {
  const refused = refusalOf(input);
  return { shown: refused ? "all" : input.scope ?? "sheet", refused };
};

export const pageKind = (input: ScopeInput): PageKind =>
  input.composeMode === "final" && scopeSwitch(input).shown === "sheet" ? "sheet" : input.composeMode;

/** The title of what needs the whole book, while the sheet is shown. */
export const NEEDS_WHOLE = "「全体」に切り替えると使えます";

export const pageScopeSwitchHtml = ({ shown, refused }: ScopeSwitch): string => {
  const button = (scope: PageScope, label: string, more = "") =>
    `<button type="button" data-page-scope="${scope}" aria-pressed="${shown === scope}" class="${shown === scope ? "on" : ""}"${more}>${label}</button>`;
  return `<span class="seg page-scope-seg" role="group" aria-label="組む範囲">${button("all", "全体")}${
    button("sheet", "シート", refused ? ` title="${esc(refused)}" disabled` : "")}</span>`;
};
