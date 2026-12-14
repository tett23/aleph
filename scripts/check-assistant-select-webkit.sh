#!/bin/sh
# Build and run ADR 0124's selection probe in a macOS WKWebView: the page asks for native mouse
# drags and clicks and for ⌘C, and gets the copied text back. The general pasteboard is restored
# after each copy.
#
#   check-assistant-select-webkit.sh [page]
#
# The page defaults to app/fixtures/assistant-select.html. Other pages that use the same probe
# (app/fixtures/problem-select.html of ADR 0114) pass their own.
set -eu
cd "$(dirname "$0")/.."
input=${1:-app/fixtures/assistant-select.html}
scratch=$(mktemp -d "${TMPDIR:-/tmp}/aleph-assistant-select.XXXXXX")
trap 'rm -rf "$scratch"' EXIT HUP INT TERM

node --input-type=module - "$scratch" "$input" <<'JS'
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { build } from "vite";

const outDir = process.argv[2];
const input = process.argv[3];
await build({
  base: "./",
  configFile: false,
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
// A borderless window refuses key status by default; mouse selection needs a key window.
final class KeyWindow: NSWindow {
    override var canBecomeKey: Bool { true }
}
let window = KeyWindow(contentRect: CGRect(x: 50, y: 50, width: 900, height: 660),
                       styleMask: [.borderless], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: window.contentView!.bounds, configuration: configuration)
window.contentView = web
window.makeKeyAndOrderFront(nil)
window.makeFirstResponder(web)

/** A mouse event at a point of the page, in CSS pixels from its top left. */
func mouse(_ type: NSEvent.EventType, _ x: Double, _ y: Double) {
    let event = NSEvent.mouseEvent(with: type, location: NSPoint(x: x, y: web.bounds.height - y), modifierFlags: [],
                                   timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                   context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)!
    switch type {
    case .leftMouseDown: web.mouseDown(with: event)
    case .leftMouseDragged: web.mouseDragged(with: event)
    default: web.mouseUp(with: event)
    }
}

/** Runs the steps 20 ms apart, then resumes the page. */
func steps(_ actions: [() -> Void], then resume: String = "window.resumeProbe()") {
    for (i, action) in actions.enumerated() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.02 * Double(i), execute: action)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.02 * Double(actions.count) + 0.3) {
        web.evaluateJavaScript(resume)
    }
}

final class Probe: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let options = (message.body as? String).flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) } as? [String: Double] ?? [:]
        if message.name == "drag" {
            guard let x1 = options["x1"], let y1 = options["y1"], let x2 = options["x2"], let y2 = options["y2"] else {
                fputs("Invalid drag\n", stderr)
                exit(1)
            }
            let moves = (1...10).map { i -> () -> Void in
                let t = Double(i) / 10
                return { mouse(.leftMouseDragged, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t) }
            }
            steps([{ mouse(.leftMouseDown, x1, y1) }] + moves + [{ mouse(.leftMouseUp, x2, y2) }])
            return
        }
        if message.name == "click" {
            guard let x = options["x"], let y = options["y"] else {
                fputs("Invalid click\n", stderr)
                exit(1)
            }
            steps([{ mouse(.leftMouseDown, x, y) }, { mouse(.leftMouseUp, x, y) }])
            return
        }
        if message.name == "copy" {
            let board = NSPasteboard.general
            let saved = (board.pasteboardItems ?? []).map { item -> NSPasteboardItem in
                let copy = NSPasteboardItem()
                for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
                return copy
            }
            board.clearContents()
            web.perform(#selector(NSText.copy(_:)), with: nil)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                let text = board.string(forType: .string) ?? ""
                board.clearContents()
                if !saved.isEmpty { board.writeObjects(saved) }
                let data = try! JSONSerialization.data(withJSONObject: [text])
                web.evaluateJavaScript("window.resumeProbe(\(String(decoding: data, as: UTF8.self))[0])")
            }
            return
        }
        let result = message.body as? String ?? ""
        print(result)
        exit(result.contains("\"ok\":true") ? 0 : 1)
    }
}
let probe = Probe()
for name in ["report", "drag", "click", "copy"] {
    web.configuration.userContentController.add(probe, name: name)
}
let fixture = URL(fileURLWithPath: CommandLine.arguments[1])
web.loadHTMLString(try String(contentsOf: fixture, encoding: .utf8), baseURL: nil)
DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
    fputs("WKWebView selection probe timed out\n", stderr)
    exit(2)
}
app.run()
SWIFT

swiftc -module-cache-path "$scratch/module-cache" "$scratch/probe.swift" -o "$scratch/probe"
"$scratch/probe" "$scratch/fixture.html"
