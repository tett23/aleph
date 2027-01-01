// Runs in one sandboxed, opaque-origin frame per Aleph plugin (ADR 0115), and in
// one more such frame per open bottom panel item, which draws the plugin's panel (docs/adr/0119).
const load = async (source) => {
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    return await import(url);
  } finally {
    URL.revokeObjectURL(url);
  }
};

// What a failure says. A text of this frame starts with its own severity and code (docs/adr/0376), so the
// `Error: ` that String puts before it goes; the name of an error of the plugin stays.
const reasonOf = (error) => String(error).replace(/^Error: (?=error\[A\d{5}\]: )/, "");

// A panel frame calls the module's panel export, never activate; `bridge` reaches the plugin's own frame.
const showPanel = async (source, id, port, bridge) => {
  try {
    const module = await load(source);
    if (typeof module.panel !== "function") throw new Error("error[A08043]: panel を書き出していません");
    await module.panel({ id, root: document.body, port: bridge });
    port.postMessage({ type: "ready" });
  } catch (error) {
    port.postMessage({ type: "failed", error: reasonOf(error) });
  }
};

const init = async (event) => {
  const panel = event.data?.panel;
  if (event.source !== window.parent || event.data?.type !== "init" || event.ports.length !== (typeof panel === "string" ? 2 : 1)) return;
  window.removeEventListener("message", init);
  const port = event.ports[0];
  const source = event.data.source;
  if (typeof source !== "string") return;
  const report = (error) => port.postMessage({ type: "error", error: reasonOf(error) });
  if ("__TAURI_INTERNALS__" in globalThis || "__TAURI__" in globalThis || "ipc" in globalThis) {
    port.postMessage({ type: "failed", error: "error[A08044]: 隔離したフレームから Tauri IPC に届きます" });
    return;
  }
  try {
    void window.parent.document;
    port.postMessage({ type: "failed", error: "error[A08045]: 親画面の DOM に届きます" });
    return;
  } catch {
    // The sandbox gives this frame an opaque origin.
  }
  if (typeof panel === "string") return showPanel(source, panel, port, event.ports[1]);

  const commands = new Map();
  const statuses = [];
  const saves = [];
  const items = new Map();
  let registering = true;
  const api = Object.freeze({
    version: 2,
    // Items in Aleph's screens (docs/adr/0119). Aleph receives plain data; the handler stays here.
    // Registering the same ID again replaces the item, also after activate.
    registerContribution(item, handler) {
      if (!item || typeof item !== "object") throw new Error("error[A08046]: 項目の登録が不正です");
      if (handler !== undefined && typeof handler !== "function") throw new Error("error[A08047]: 項目の処理が不正です");
      const data = JSON.parse(JSON.stringify(item));
      if (handler && typeof data.id === "string") items.set(data.id, handler);
      port.postMessage({ type: "register-contribution", item: data });
    },
    registerCommand(label, run) {
      if (!registering) throw new Error("error[A08048]: 起動後はコマンドを登録できません");
      if (typeof label !== "string" || typeof run !== "function") throw new Error("error[A08049]: コマンドの登録が不正です");
      const id = commands.size + 1;
      commands.set(id, run);
      port.postMessage({ type: "register-command", id, label });
    },
    registerStatus(render) {
      if (!registering) throw new Error("error[A08050]: 起動後はステータスを登録できません");
      if (typeof render !== "function") throw new Error("error[A08051]: ステータスの登録が不正です");
      statuses.push(render);
    },
    onSave(handler) {
      if (!registering) throw new Error("error[A08052]: 起動後は保存通知を登録できません");
      if (typeof handler !== "function") throw new Error("error[A08053]: 保存通知の登録が不正です");
      saves.push(handler);
    },
    toast(text) {
      if (typeof text === "string") port.postMessage({ type: "toast", text });
    },
    // Opens the file a menu event's reference names with the app the writer set; Rust judges it (docs/adr/0119).
    openExternal(reference) {
      if (typeof reference !== "string") throw new Error("error[A08054]: 別のアプリで開く対象の参照が不正です");
      port.postMessage({ type: "open-external", reference });
    },
  });

  try {
    const module = await load(source);
    if (typeof module.activate !== "function") throw new Error("error[A08055]: activate を書き出していません");
    await module.activate(api);
    registering = false;
    port.postMessage({ type: "ready", hasStatus: statuses.length > 0, hasSaves: saves.length > 0 });
  } catch (error) {
    port.postMessage({ type: "failed", error: reasonOf(error) });
    return;
  }

  port.onmessage = async ({ data, ports }) => {
    if (!data || typeof data !== "object") return;
    if (data.type === "contribution") {
      const handler = items.get(data.id);
      // a panel's open event carries the port to its panel frame
      const event = ports?.length === 1 && data.event?.type === "open" ? { ...data.event, port: ports[0] } : data.event;
      try {
        await handler?.(event);
      } catch (error) {
        report(error);
      }
      return;
    }
    if (data.type === "saved") {
      for (const save of saves) {
        try {
          await save(data.current);
        } catch (error) {
          report(error);
        }
      }
      return;
    }
    if (!Number.isSafeInteger(data.id)) return;
    try {
      const value = data.type === "command"
        ? await commands.get(data.command)?.(data.current)
        : data.type === "status"
          ? statuses.flatMap((render) => {
            try {
              const text = render(data.current);
              return typeof text === "string" && text ? [text] : [];
            } catch {
              return [];
            }
          })
          : undefined;
      port.postMessage({ type: "result", id: data.id, value });
    } catch (error) {
      port.postMessage({ type: "result", id: data.id, error: reasonOf(error) });
    }
  };
  port.start();
};
window.addEventListener("message", init);
