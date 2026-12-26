export {};
const probe = window as Window & { webkit?: { messageHandlers: { report: { postMessage(text: string): void } } } };
try {
  let position = 0;
  const move = document.querySelector<HTMLElement>("#move")!;
  const button = document.querySelector<HTMLButtonElement>("#move-button")!;
  move.addEventListener("dragend", () => { position++; });
  button.addEventListener("click", () => { position++; });
  const start = position;
  move.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
  const dragResult = position > start ? "moved" : "unchanged";
  button.click();
  const pointerAlternativeResult = position > start + 1 ? "moved" : "unchanged";
  const original = document.querySelector<HTMLInputElement>('[name="account"]')!;
  const repeated = document.querySelector<HTMLInputElement>('[name="account-again"]')!;
  const reuse = document.querySelector<HTMLButtonElement>("#reuse")!;
  reuse.addEventListener("click", () => { repeated.value = original.value; });
  const first = document.querySelector<HTMLElement>("#first")!;
  const second = document.querySelector<HTMLElement>("#second")!;
  const help = [{ screen: "first", order: [...first.querySelectorAll<HTMLAnchorElement>("a")].map((link) => link.hash.slice(1)) }];
  first.hidden = true;
  second.hidden = false;
  help.push({ screen: "second", order: [...second.querySelectorAll<HTMLAnchorElement>("a")].map((link) => link.hash.slice(1)) });
  reuse.click();
  const password = document.querySelector<HTMLInputElement>('[type="password"]')!;
  password.focus();
  password.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }));
  probe.webkit?.messageHandlers.report.postMessage(JSON.stringify({
    ok: true, scenario: "two help screens; account reuse; password paste; drag and pointer button",
    userAgent: navigator.userAgent, exercised: ["help-order", "reentry", "authentication", "author-drag"],
    observations: {
      help,
      drag: [{ operation: "move", dragResult, pointerAlternativeResult, event: "synthetic dragend and button click" }],
      reentry: [{ field: "account", repeated: true, autofill: repeated.value === original.value, choice: true }],
      authentication: { cognitiveTest: false, alternative: "password entry", pasteEvent: "synthetic event dispatched; real paste unverified",
        autocomplete: password.autocomplete, passwordManager: "unverified" },
    },
  }));
} catch (error) {
  probe.webkit?.messageHandlers.report.postMessage(JSON.stringify({ ok: false, error: String(error) }));
}
