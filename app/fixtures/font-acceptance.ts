import { invoke } from "@tauri-apps/api/core";
import { getIdentifier } from "@tauri-apps/api/app";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { startHeartbeat } from "../heartbeat.ts";
import runtime from "../plugins/frame.js?raw";
import composeCss from "../library-ktav-compose.css?raw";
import libraryCss from "../library-view.css?raw";
import { forwardFontAcceptance } from "./font-acceptance-protocol.ts";

const status = document.getElementById("font-acceptance-status")!;
const panel = document.getElementById("font-acceptance-panel")!;
const policy = "default-src 'none'; script-src 'sha256-3Yvx9ueo3C8yA5EUidj2GheiXf9g8+nnepYelhRyvHU=' blob:; img-src blob: data:; style-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";

async function start() {
  if (!import.meta.env.DEV || import.meta.env.MODE !== "font-acceptance" || getCurrentWebviewWindow().label !== "main") {
    throw new Error("フォント検証用のランチャから開いてください。");
  }
  if (!/^dev\.tett23\.aleph\.font-acceptance\.[a-f0-9-]{36}$/.test(await getIdentifier())) {
    throw new Error("検証用の Aleph プロファイルが必要です。");
  }
  startHeartbeat(() => invoke("webview_heartbeat"), {
    every: (beat, ms) => void setInterval(beat, ms),
    onVisibilityChange: changed => document.addEventListener("visibilitychange", changed),
    visibility: () => document.visibilityState,
  });
  const response = await fetch("/__aleph_font_acceptance_panel.js");
  if (!response.ok) throw new Error("フォント検証のパネルを読み込めませんでした。");
  const source = await response.text();
  const css = `body{font-family:system-ui;color:#252525} .font-acceptance-content{padding:20px} ${composeCss}${libraryCss}`;
  if (/<\/script/i.test(runtime) || /<\/style/i.test(css)) {
    throw new Error("フォント検証のコードを隔離フレームに埋め込めません。");
  }

  const frame = document.createElement("iframe");
  frame.title = "フォント検証";
  frame.setAttribute("sandbox", "allow-scripts allow-forms");
  frame.style.cssText = "width:100%;height:86vh;border:0";
  const control = new MessageChannel();
  const commands = new MessageChannel();
  commands.port1.onmessage = async ({data}: MessageEvent<unknown>) => {
    const reply = await forwardFontAcceptance(data, invoke);
    if (!reply) return;
    commands.port1.postMessage(reply, reply.ok && reply.value instanceof ArrayBuffer ? [reply.value] : []);
  };
  control.port1.onmessage = ({data}) => {
    if (data?.type === "ready") status.textContent = "フォント検証を開始しました。";
    if (data?.type === "failed") status.textContent = `フォント検証を起動できませんでした。${String(data.error)}`;
  };
  frame.srcdoc = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${css}</style></head><body><script>${runtime}</script></body></html>`;
  frame.addEventListener("load", () => {
    frame.contentWindow?.postMessage({type: "init", panel: "font-acceptance", source}, "*", [control.port2, commands.port2]);
  }, {once: true});
  panel.append(frame);
  status.textContent = "フォント検証を起動しています。";
}

void start().catch(error => { status.textContent = String(error); });
