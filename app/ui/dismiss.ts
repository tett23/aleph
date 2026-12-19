// Shared outside-press, blur, and IME-safe LIFO Escape dismissal for non-modal popovers (docs/adr/0314).

export type DismissReason = "outside" | "blur" | "escape";

export type DismissOnOutsideOptions = {
  /** Popover element(s). Presses inside these nodes never dismiss. */
  inside: Node | readonly Node[];
  /** Trigger element that opened the popover. Excluded so re-pressing can toggle closed. */
  anchor?: Node | null;
  /** Coordinate-based or dynamic containment check in addition to `inside`. */
  isInside?: (event: MouseEvent) => boolean;
  /** Predicate for temporarily ignored presses (e.g. negative coordinates or late-press guard). */
  ignorePress?: (event: MouseEvent) => boolean;
  /** Gate per dismissal reason (e.g. pinned hover ignores outside and blur but handles Escape). */
  canDismiss?: (reason: DismissReason) => boolean;
  /** Whether `window.blur` dismisses. Defaults to true. */
  blur?: boolean;
  /** Whether non-composing `Escape` dismisses. Defaults to true. */
  escape?: boolean;
  /** Called for outside press, blur, or Escape when `onEscape` is not provided. */
  onDismiss: (reason: DismissReason) => void;
  /** Optional Escape-specific handler (e.g. to restore focus). */
  onEscape?: () => void;
  /** Optional AbortSignal to tear down all listeners. */
  signal?: AbortSignal;
};

type EscapeEntry = {
  canHandle: () => boolean;
  handle: () => void;
};

type EscapeStack = {
  entries: EscapeEntry[];
  listener: (event: Event) => void;
};

const escapeStacks = new WeakMap<EventTarget, EscapeStack>();

const isNonComposingEscape = (event: KeyboardEvent) =>
  event.key === "Escape" && !event.isComposing && event.keyCode !== 229;

const getOrCreateStack = (target: EventTarget): EscapeStack => {
  const existing = escapeStacks.get(target);
  if (existing) return existing;
  const entries: EscapeEntry[] = [];
  const listener = (event: Event) => {
    const e = event as KeyboardEvent;
    if (!isNonComposingEscape(e)) return;
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (!entry.canHandle()) continue;
      e.preventDefault();
      e.stopImmediatePropagation();
      entry.handle();
      return;
    }
  };
  target.addEventListener("keydown", listener, true);
  const stack: EscapeStack = { entries, listener };
  escapeStacks.set(target, stack);
  return stack;
};

/**
 * Registers a non-composing `Escape` handler on `target`'s shared LIFO stack.
 * Only the topmost active handler runs and stops propagation, so later popovers
 * and modal dialogs handle `Escape` before earlier ones.
 */
export const pushEscapeHandler = (
  target: EventTarget,
  handle: () => void,
  canHandle: () => boolean = () => true,
): (() => void) => {
  const stack = getOrCreateStack(target);
  const entry: EscapeEntry = { canHandle, handle };
  stack.entries.push(entry);
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const idx = stack.entries.indexOf(entry);
    if (idx >= 0) stack.entries.splice(idx, 1);
    if (stack.entries.length === 0 && escapeStacks.get(target) === stack) {
      target.removeEventListener("keydown", stack.listener, true);
      escapeStacks.delete(target);
    }
  };
};

const containsTarget = (node: Node | null | undefined, target: EventTarget | null) =>
  !!node && !!target && node.contains(target as Node);

const toNodeList = (inside: Node | readonly Node[]): readonly Node[] =>
  Array.isArray(inside) ? inside : [inside as Node];

/**
 * Dismisses a non-modal popover on primary outside `pointerdown` / `mouseup`
 * (without blocking default or propagation), `window.blur`, and IME-safe LIFO `Escape`.
 * The returned disposer is idempotent.
 */
export const dismissOnOutside = (options: DismissOnOutsideOptions): (() => void) => {
  const { signal, blur = true, escape = true } = options;
  if (signal?.aborted) return () => {};

  const doc = document;
  const win = window;
  const insideNodes = toNodeList(options.inside);

  const onOutsidePress = (event: Event) => {
    const e = event as MouseEvent;
    if (e.button !== 0) return;
    if (options.ignorePress?.(e)) return;
    if (options.canDismiss && !options.canDismiss("outside")) return;
    const target = e.target;
    if (insideNodes.some((node) => containsTarget(node, target))) return;
    if (containsTarget(options.anchor, target)) return;
    if (options.isInside?.(e)) return;
    options.onDismiss("outside");
  };

  const onBlur = () => {
    if (options.canDismiss && !options.canDismiss("blur")) return;
    options.onDismiss("blur");
  };

  const popEscape = escape
    ? pushEscapeHandler(
      win,
      () => (options.onEscape ? options.onEscape() : options.onDismiss("escape")),
      () => !options.canDismiss || options.canDismiss("escape"),
    )
    : null;

  doc.addEventListener("pointerdown", onOutsidePress, true);
  doc.addEventListener("mouseup", onOutsidePress, true);
  if (blur) win.addEventListener("blur", onBlur);

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    doc.removeEventListener("pointerdown", onOutsidePress, true);
    doc.removeEventListener("mouseup", onOutsidePress, true);
    if (blur) win.removeEventListener("blur", onBlur);
    popEscape?.();
    signal?.removeEventListener("abort", dispose);
  };
  signal?.addEventListener("abort", dispose, { once: true });
  return dispose;
};
