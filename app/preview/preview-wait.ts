// The one mark of a preview region (docs/adr/0354): its place over the region, and what the region shows
// meanwhile, which decides the words. The tab, the windows, 出力形式 and the PDF files share it.
import type { Clock } from "../notify.ts";
import { createWaitPlace, markWriter, waitClock, type Behind, type WaitNotice, type WaitStage } from "../waiting.ts";

/** What content is of. `chapters` is null while they are not known, and then does not tell two apart. */
export type Subject = { base: string; chapters: string | null };
export const subject = (base: readonly unknown[], paths: readonly string[] = []): Subject =>
  ({ base: JSON.stringify(base), chapters: paths.length ? JSON.stringify(paths) : null });
export const sameSubject = (a: Subject, b: Subject): boolean =>
  a.base === b.base && (!a.chapters || !b.chapters || a.chapters === b.chapters);

/** A wait to show: `since` by the clock, and the typesetting it brings (null: a new one). */
export type Awaited = { of: Subject; brings: string | null; since: number; stage: WaitStage };
/** The content of a region: what it is of, and its typesetting. */
export type Content = { of: Subject; typeset: string };

export type PreviewWait = {
  /** Shows this wait in place of the one before; null: there is none. */
  show: (wait: Awaited | null) => void;
  /** The region's content now; null when it is empty or has only an error or a hint. */
  has: (content: Content | null) => void;
  content: () => Content | null;
  close: () => void;
};

const waits = new WeakMap<HTMLElement, PreviewWait>();

/** The mark over `body`, made at the first call and kept until it is closed. */
export const previewWait = (body: HTMLElement, clock: Clock = waitClock): PreviewWait => {
  const existing = waits.get(body);
  if (existing) return existing;
  const over = document.createElement("div");
  over.className = "wait-over empty";
  over.setAttribute("role", "status");
  // a sibling: the new content replaces every child of the region
  body.after(over);
  body.parentElement?.classList.add("wait-host");
  const place = createWaitPlace(clock, markWriter(over));
  let content: Content | null = null;
  let now: { wait: Awaited; behind: Behind; handle: ReturnType<typeof place.begin> } | null = null;

  const behindOf = (wait: Awaited): Behind =>
    !content ? "none" : !sameSubject(content.of, wait.of) ? "other" : content.typeset === wait.brings ? "none" : "older";
  const show = (wait: Awaited | null) => {
    // a wait of another target ends; one of the same target is taken over, and keeps its mark
    if (now && (!wait || !sameSubject(now.wait.of, wait.of))) {
      now.handle.end();
      now = null;
    }
    if (!wait) return;
    const behind = behindOf(wait);
    if (now?.wait.since === wait.since && now.behind === behind) {
      if (now.wait.stage !== wait.stage) now.handle.stage(wait.stage);
      now = { ...now, wait };
    } else now = { wait, behind, handle: place.begin(wait.stage, behind, clock.now() - wait.since) };
  };
  const mine: PreviewWait = {
    show,
    has: (next) => {
      content = next;
      over.classList.toggle("empty", !next);
      if (now) show(now.wait);
    },
    content: () => content,
    close: () => {
      place.close();
      over.remove();
      waits.delete(body);
    },
  };
  waits.set(body, mine);
  return mine;
};

/** A build or a drawing under way. */
type Running = { since: number; stage: WaitStage };
/** Content on its way into the region: its images are being read. */
export type Loading = { content: Content; since: number };

/** The one wait of a target (docs/adr/0354 I8): its build, then the content on its way, then its pages drawn again. */
export const waitedFor = (of: Subject, { build, load, redraw }: { build?: Running | null; load?: Loading | null; redraw?: (Running & { typeset: string }) | null }): Awaited | null => {
  if (build) return { of, brings: null, since: build.since, stage: build.stage };
  if (load) return { of: load.content.of, brings: load.content.typeset, since: load.since, stage: "load" };
  return redraw ? { of, brings: redraw.typeset, since: redraw.since, stage: redraw.stage } : null;
};

/** When the wait of new content began: with the same typesetting still on its way, or with what brought it. */
export const loadingSince = (before: Loading | null, content: Content, brought: number | undefined, now: number): number =>
  before && before.content.typeset === content.typeset && sameSubject(before.content.of, content.of) ? before.since : brought ?? now;

type Project = { workspace: string; project: string };

/** The waits that the main window tells one window about: the last one of each project, and the last for it alone. */
export const createToldWaits = () => {
  const OWN = "";
  const last = new Map<string, { generation: number; wait: Running | null }>();
  const keyOf = ({ workspace, project }: Project) => JSON.stringify([workspace, project]);
  const taken = (key: string, generation?: number): Running | null => {
    const one = last.get(key);
    if (!one || (generation !== undefined && generation !== one.generation)) return null;
    last.set(key, { ...one, wait: null });
    return one.wait;
  };
  return {
    /** Whether the notice was for this window `label` and not older than what it knows; `now` is its own clock. */
    hear: ({ workspace, project, viewer, generation, stage, elapsed }: WaitNotice, label: string, now: number): boolean => {
      if (viewer && viewer !== label) return false;
      // the main window is loaded again, or goes: nothing it told holds, and its numbers begin anew
      if (!project && !stage) return last.clear(), true;
      const key = viewer ? OWN : keyOf({ workspace, project });
      const known = last.get(key);
      if (known && generation < known.generation) return false;
      const same = known?.generation === generation;
      // taken by the content that came, which goes on with it
      if (same && !known.wait) return false;
      // the time between two events is not added to a wait that goes on
      last.set(key, { generation, wait: stage && { since: same && known.wait ? known.wait.since : now - elapsed, stage } });
      return true;
    },
    of: (project: Project): Running | null => last.get(keyOf(project))?.wait ?? null,
    own: (): Running | null => last.get(OWN)?.wait ?? null,
    take: (project: Project) => taken(keyOf(project)),
    /** Only the wait of that generation: images of an earlier wish leave the later one's. */
    takeOwn: (generation: number) => taken(OWN, generation),
  };
};
