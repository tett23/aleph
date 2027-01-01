// The shape of the error and warning texts (docs/adr/0189): what happened, then what to do next.
// src-tauri/src/messages.rs keeps the same two helpers for the Rust side.

/** The next step of a text about Aleph's own inconsistency (ADR 0189 I3). */
export const INTERNAL_REPORT = "Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。";

/** A text about Aleph's own inconsistency: what happened, then where to report it. */
export const internalError = (what: string) => `${what}。${INTERNAL_REPORT}`;

/** What a failure says: the message of an error or of an LSP answer, without the `Error: ` that `String` puts before it. */
export const reasonOf = (cause: unknown): string => {
  const message = typeof cause === "object" && cause !== null && "message" in cause ? cause.message : undefined;
  return (typeof message === "string" && message ? message : String(cause)).trim();
};

/** Aleph's text with the lower layer's text after it in parentheses, never the lower text alone (ADR 0189 I2). */
export const withCause = (message: string, cause: unknown) => {
  const text = reasonOf(cause);
  return text ? `${message}（${text}）` : message;
};
