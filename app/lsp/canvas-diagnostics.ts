// Which LSP diagnostics the Canvas editor gets (docs/adr/0230): the Canvas editor drops
// every diagnostic when its text changes (docs/adr/0227), so it gets only those of the
// text it shows. Apart from the LSP mount so that it can be tested with node --test.

/** What went to the server for a sheet and when its diagnostics came back, by one clock. */
export type Exchange = {
  /** The text of the last didOpen or didChange, and the tick it was sent at. */
  sent?: { text: string; at: number };
  /** The tick the last diagnostics arrived at. */
  receivedAt?: number;
};

/** Whether the diagnostics go to the Canvas editor showing `text` (docs/adr/0230 I1). */
export const passToCanvas = (exchange: Exchange, text: string): boolean =>
  exchange.sent !== undefined && exchange.sent.text === text
  && exchange.receivedAt !== undefined && exchange.receivedAt > exchange.sent.at;
