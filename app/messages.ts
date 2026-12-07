// The shape of the error and warning texts (docs/adr/0189): what happened, then what to do next.
// src-tauri/src/messages.rs keeps the same two helpers for the Rust side.

/** The next step of a text about Aleph's own inconsistency (ADR 0189 I3). */
export const INTERNAL_REPORT = "Aleph の不具合です。この文を添えて https://github.com/tett23/aleph/issues に報告してください。";

/** A text about Aleph's own inconsistency: what happened, then where to report it. */
export const internalError = (what: string) => `${what}。${INTERNAL_REPORT}`;

/** Aleph's text with the lower layer's text after it in parentheses, never the lower text alone (ADR 0189 I2). */
export const withCause = (message: string, cause: unknown) => {
  const text = (cause instanceof Error ? cause.message : String(cause)).trim();
  return text ? `${message}（${text}）` : message;
};
