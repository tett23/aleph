import runtime from "./frame.js?raw";
import { internalError } from "../messages.ts";
import type { PluginFrame, Spawn, SpawnPanel } from "./host.ts";

// Keep this hash in sync with frame.js and both Tauri CSP entries.
const FRAME_POLICY = "default-src 'none'; script-src 'sha256-zTM6t50TqMSGc5bEr15o0/33PPVCj4nnj2NsI8DM7F8=' blob:; connect-src 'none'; img-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** An iframe with `sandbox="allow-scripts"` only: an opaque origin that shares no DOM with Aleph or other frames. */
const sandboxed = () => {
  const frame = document.createElement("iframe");
  if (!frame.sandbox?.supports("allow-scripts")) throw new Error(internalError("error[A08009]: sandbox の付いた画面を作れないため、プラグインを起動できません"));
  frame.sandbox.add("allow-scripts");
  if (/<\/script/i.test(runtime)) throw new Error(internalError("error[A08010]: プラグインの起動コードを安全に埋め込めません"));
  frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}"><script>${runtime}</script>`;
  return frame;
};

/** Start one plugin in a sandboxed frame with an opaque origin and one private port. */
export const spawnPlugin: Spawn = async (source, receive): Promise<PluginFrame> => {
  const frame = sandboxed();
  frame.hidden = true;
  frame.setAttribute("aria-hidden", "true");
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data }) => receive(data);
  channel.port1.start();
  frame.onload = () => {
    frame.onload = null;
    frame.contentWindow?.postMessage({ type: "init", source }, "*", [channel.port2]);
  };
  document.body.append(frame);
  return {
    port: channel.port1,
    close: () => {
      channel.port1.close();
      channel.port2.close();
      frame.remove();
    },
  };
};

/**
 * Draws one bottom panel item of a plugin in its own sandboxed frame in `place` (docs/adr/0119): the frame
 * runs the plugin's `panel` export, never `activate`. Aleph keeps one port to hear why it failed; the
 * other port's far end goes to the plugin's own frame.
 */
export const spawnPanel: SpawnPanel = (source, id, place, fail) => {
  const frame = sandboxed();
  frame.className = "plugin-panel-frame";
  frame.title = id;
  const aleph = new MessageChannel();
  const bridge = new MessageChannel();
  aleph.port1.onmessage = ({ data }) => {
    if (data?.type === "failed") fail(String(data.error));
  };
  aleph.port1.start();
  frame.onload = () => {
    frame.onload = null;
    frame.contentWindow?.postMessage({ type: "init", source, panel: id }, "*", [aleph.port2, bridge.port1]);
  };
  (place as HTMLElement).append(frame);
  return {
    bridge: bridge.port2,
    close: () => {
      aleph.port1.close();
      bridge.port1.close();
      frame.remove();
    },
  };
};
