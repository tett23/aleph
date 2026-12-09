// The page's heartbeat (docs/adr/0226). Every window sends one to the Rust
// side at once, then every five seconds, and again when it becomes visible; a
// watchdog there finds a visible webview whose heartbeat stopped.

export const HEARTBEAT_MS = 5000;

/** What the heartbeat needs from the browser, replaced in tests. */
export type HeartbeatHost = {
  every: (beat: () => void, ms: number) => void;
  onVisibilityChange: (changed: () => void) => void;
  visibility: () => string;
};

/** Starts the heartbeat; a beat that fails is dropped. */
export const startHeartbeat = (send: () => Promise<unknown>, host: HeartbeatHost) => {
  const beat = () => void send().catch(() => undefined);
  beat();
  host.every(beat, HEARTBEAT_MS);
  host.onVisibilityChange(() => {
    if (host.visibility() === "visible") beat();
  });
};
