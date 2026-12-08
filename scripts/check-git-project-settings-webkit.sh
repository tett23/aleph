#!/bin/sh
# Run the project settings fixture of ADR 0105 A2 in a macOS WKWebView. The page asks the probe
# for native AppKit mouse and key events through the `mouse` and `key` handlers, and reports
# through `report`. Exit codes: 0 when the page reports ok, 1 when it reports a failure, 2 on a
# time-out.
set -eu
cd "$(dirname "$0")/.."
scratch=$(mktemp -d "${TMPDIR:-/tmp}/aleph-project-settings.XXXXXX")
trap 'rm -rf "$scratch"' EXIT HUP INT TERM

node --input-type=module - "$scratch" <<'JS'
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { build } from "vite";

const outDir = process.argv[2];
const input = "app/fixtures/git-project-settings.html";
await build({
  base: "./",
  configFile: false,
  logLevel: "warn",
  build: {
    target: "safari16",
    outDir,
    emptyOutDir: false,
    modulePreload: false,
    rollupOptions: { input, output: { codeSplitting: false } },
  },
});
const page = resolve(outDir, input);
let html = await readFile(page, "utf8");
// WKWebView file URLs cannot load a separate module script.
for (const match of html.matchAll(/<script[^>]+src="([^"]+)"[^>]*><\/script>|<link[^>]+href="([^"]+)"[^>]*>/g)) {
  const content = await readFile(resolve(dirname(page), match[1] ?? match[2]), "utf8");
  html = html.replace(match[0], () => match[1] ? `<script type="module">${content.replaceAll("</script", "<\\/script")}</script>`
    : `<style>${content}</style>`);
}
await writeFile(resolve(outDir, "fixture.html"), html);
JS

cat > "$scratch/probe.swift" <<'SWIFT'
import AppKit
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: CGRect(x: 50, y: 50, width: 900, height: 660),
                      styleMask: [.titled, .closable], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: window.contentView!.bounds, configuration: configuration)
window.contentView = web
window.makeKeyAndOrderFront(nil)
window.makeFirstResponder(web)
app.activate(ignoringOtherApps: true)

func resume() {
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
        web.evaluateJavaScript("window.resumeProbe()")
    }
}

func options(_ body: Any) -> [String: Any] {
    guard let json = body as? String,
          let value = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] else {
        fputs("Invalid probe options\n", stderr)
        exit(1)
    }
    return value
}

let keys: [String: (UInt16, String)] = ["Escape": (53, "\u{1b}"), "Enter": (36, "\r"), "Tab": (48, "\t")]

final class Probe: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "mouse" {
            let o = options(message.body)
            guard let kind = o["type"] as? String, let x = o["x"] as? Double, let y = o["y"] as? Double else { exit(1) }
            let types: [String: NSEvent.EventType] = ["down": .leftMouseDown, "drag": .leftMouseDragged, "up": .leftMouseUp]
            let point = NSPoint(x: x, y: web.bounds.height - y)
            guard let type = types[kind],
                  let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
                                                 timestamp: ProcessInfo.processInfo.systemUptime,
                                                 windowNumber: window.windowNumber, context: nil,
                                                 eventNumber: 0, clickCount: 1, pressure: kind == "up" ? 0 : 1) else { exit(1) }
            window.sendEvent(event)
            resume()
            return
        }
        if message.name == "key" {
            let o = options(message.body)
            guard let name = o["key"] as? String, let (code, characters) = keys[name] else { exit(1) }
            let flags: NSEvent.ModifierFlags = (o["shift"] as? Bool) == true ? [.shift] : []
            for type in [NSEvent.EventType.keyDown, .keyUp] {
                guard let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags,
                                                   timestamp: ProcessInfo.processInfo.systemUptime,
                                                   windowNumber: window.windowNumber, context: nil,
                                                   characters: characters, charactersIgnoringModifiers: characters,
                                                   isARepeat: false, keyCode: code) else { exit(1) }
                window.sendEvent(event)
            }
            resume()
            return
        }
        let result = message.body as? String ?? ""
        print(result)
        exit(result.contains("\"ok\":true") ? 0 : 1)
    }
}
let probe = Probe()
web.configuration.userContentController.add(probe, name: "report")
web.configuration.userContentController.add(probe, name: "mouse")
web.configuration.userContentController.add(probe, name: "key")
let fixture = URL(fileURLWithPath: CommandLine.arguments[1])
web.loadHTMLString(try String(contentsOf: fixture, encoding: .utf8), baseURL: nil)
DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
    fputs("WKWebView project settings probe timed out\n", stderr)
    exit(2)
}
app.run()
SWIFT

swiftc -module-cache-path "$scratch/module-cache" "$scratch/probe.swift" -o "$scratch/probe"
"$scratch/probe" "$scratch/fixture.html"
