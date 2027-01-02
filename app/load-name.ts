/** A name for this load of the webview: Rust stops what an earlier load left running (docs/adr/0353, docs/adr/0374). */
export const loadName = Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");
