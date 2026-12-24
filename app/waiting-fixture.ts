// What the tests of the waits share (docs/adr/0354): a clock moved by hand, and a region that notes what is written.
import type { Clock } from "./notify.ts";

/** Runs what is due in order, each at its own time; `jump` calls the timers only once, late. */
export const handClock = () => {
  let now = 0;
  let last = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  const next = (until: number) => [...due].filter(([, t]) => t.at <= until).sort(([, a], [, b]) => a.at - b.at)[0];
  const clock: Clock = {
    now: () => now,
    set: (fn, ms) => (due.set(++last, { at: now + ms, fn }), last),
    clear: (id) => void due.delete(id),
  };
  return {
    clock,
    waiting: () => due.size,
    to: (at: number) => {
      for (let one = next(at); one; one = next(at)) {
        due.delete(one[0]);
        now = Math.max(now, one[1].at);
        one[1].fn();
      }
      now = at;
    },
    jump: (at: number) => {
      const late = [...due].filter(([, t]) => t.at <= at);
      now = at;
      for (const [id, { fn }] of late) if (due.delete(id)) fn();
    },
  };
};

const textOf = (html: string) => html.replace(/<[^>]*>/g, "").replace(/\n */g, "");

/** An element for a mark: `writes` counts the times its HTML was written, `seconds` the text of its seconds. */
export const markRegion = () => {
  let html = "";
  const seconds = { textContent: "" };
  const region = {
    writes: 0,
    get innerHTML() { return html; },
    set innerHTML(value: string) {
      region.writes++;
      html = value;
      seconds.textContent = /data-wait-seconds[^>]*>([^<]*)</.exec(value)?.[1] ?? "";
    },
    querySelector: (selector: string) => (selector === "[data-wait-seconds]" && html.includes("data-wait-seconds") ? seconds : null),
    /** What is read aloud: the text outside the hidden seconds. */
    read: () => textOf(html.replace(/<span data-wait-seconds.*?<\/span>/, "")),
    /** What is seen; null when there is no mark. */
    seen: () => (html ? textOf(html.replace(/(<span data-wait-seconds[^>]*>)[^<]*/, `$1${seconds.textContent}`)) : null),
  };
  return region;
};

/** `window` for a test on the real clock: the ticks of a wait that a test leaves do not keep the test's process alive. */
export const quietWindow = (): unknown =>
  Object.create(globalThis, { setTimeout: { writable: true, value: (fn: () => void, ms: number) => setTimeout(fn, ms).unref() } });
