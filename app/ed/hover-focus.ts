// The hovers as dialogs a screen reader reads (docs/adr/0197): their role and name,
// and the focus a hover opened from the keyboard takes and gives back on Escape.

export const HOVER_LABEL = { change: "変更内容", problem: "問題", lsp: "説明" } as const;
/** The name of the hover the "show hover" command opens. */
export const combinedHoverLabel = (problems: boolean) => (problems ? "問題と説明" : HOVER_LABEL.lsp);

/** Gives a hover its role and name; the focus stays where it is (I13). */
export const labelHover = (el: HTMLElement, label: string) => {
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", label);
};

/** The editor a hover gives the focus back to, with its selection as it was. */
export type FocusReturn<S> = { focus: () => void; selection: () => S; select: (selection: S) => void };

/** A function that puts the focus back in the editor with the selection it had now. */
export const returnTo = <S>(editor: FocusReturn<S>) => {
  const kept = editor.selection();
  return () => {
    editor.focus();
    const now = editor.selection();
    if (JSON.stringify(now) !== JSON.stringify(kept)) editor.select(kept);
  };
};

/** Moves the focus into a hover opened from the keyboard: it can be reached with Tab from there. */
export const focusHover = (el: HTMLElement) => {
  el.tabIndex = -1;
  el.focus({ preventScroll: true });
};

/**
 * A hover opened from the keyboard (I12): labelled, focused, and closed by Escape,
 * which puts the focus back in the editor with the caret it had when the hover opened.
 */
export const keyboardHover = <S>(el: HTMLElement, label: string, o: { close: () => void; back: FocusReturn<S> }) => {
  labelHover(el, label);
  const back = returnTo(o.back);
  const listening = new AbortController();
  el.addEventListener("keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopPropagation();
    listening.abort();
    o.close();
    back();
  }, { signal: listening.signal });
  focusHover(el);
  return back;
};
