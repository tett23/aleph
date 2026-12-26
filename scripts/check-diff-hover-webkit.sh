#!/bin/sh
# Build and run an HTML fixture in a macOS WKWebView.
# With no argument, run ADR 0104's gutter diff probe. Relative paths use the repository root.
set -eu
cd "$(dirname "$0")/.."
scratch=$(mktemp -d "${TMPDIR:-/tmp}/aleph-webkit.XXXXXX")
trap 'rm -rf "$scratch"' EXIT HUP INT TERM

node --input-type=module - "$scratch" "${1:-app/fixtures/diff-hover.html}" <<'JS'
import { readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { build } from "vite";

const outDir = process.argv[2];
const input = relative(process.cwd(), resolve(process.argv[3]));
await build({
  base: "./",
  configFile: false,
  build: {
    target: "safari16",
    outDir,
    emptyOutDir: false,
    modulePreload: false,
    // a module of the page that asks for the engine's URL gets the bytes in it: the page is one file
    assetsInlineLimit: (file) => file.endsWith(".wasm") || undefined,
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
// A borderless window refuses key status by default; the input method messages need a key window.
final class KeyWindow: NSWindow {
    override var canBecomeKey: Bool { true }
}
let window = KeyWindow(contentRect: CGRect(x: 50, y: 50, width: 900, height: 660),
                       styleMask: [.borderless], backing: .buffered, defer: false)
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
let web = WKWebView(frame: window.contentView!.bounds, configuration: configuration)
window.contentView = web
window.orderFront(nil)

let environment = ProcessInfo.processInfo.environment
let benchmark = environment["ALEPH_EDITOR_BENCH_COMMIT"].map { commit in
    [
        "commit": commit,
        "runner": environment["ALEPH_EDITOR_BENCH_RUNNER"] ?? "local",
        "platform": ProcessInfo.processInfo.operatingSystemVersionString + " " +
            (environment["ALEPH_EDITOR_BENCH_PLATFORM"] ?? "unknown"),
        "webkit": Bundle(for: WKWebView.self).infoDictionary?["CFBundleVersion"] as? String ?? "unknown",
        "fontAvailable": NSFont(name: "HiraMinProN-W3", size: 18) != nil,
    ] as [String: Any]
}
if let benchmark {
    window.makeKeyAndOrderFront(nil)
    window.makeFirstResponder(web)
    let json = try JSONSerialization.data(withJSONObject: benchmark)
    let script = "window.editorBenchRunner = " + String(decoding: json, as: UTF8.self)
    web.configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
}

final class Probe: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "editorBenchInsert" {
            guard let text = message.body as? String, let input = (web as AnyObject) as? NSTextInputClient else {
                fputs("WKWebView benchmark input unavailable\n", stderr)
                exit(1)
            }
            input.insertText(text, replacementRange: NSRange(location: NSNotFound, length: 0))
            return
        }
        if message.name == "editorBenchPage" {
            let key = String(UnicodeScalar(NSPageDownFunctionKey)!)
            guard let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: .function,
                                               timestamp: ProcessInfo.processInfo.systemUptime,
                                               windowNumber: window.windowNumber, context: nil,
                                               characters: key, charactersIgnoringModifiers: key,
                                               isARepeat: false, keyCode: 121) else {
                fputs("WKWebView benchmark PageDown unavailable\n", stderr)
                exit(1)
            }
            web.keyDown(with: event)
            return
        }
        if message.name == "wcagKey" {
            guard let name = message.body as? String,
                  ["Tab", "Shift+Tab", "Enter", "Space"].contains(name) else {
                fputs("Invalid WCAG key\n", stderr)
                exit(1)
            }
            let shift = name == "Shift+Tab"
            let character = name == "Tab" || shift ? "\t" : name == "Enter" ? "\r" : " "
            let keyCode: UInt16 = name == "Tab" || shift ? 48 : name == "Enter" ? 36 : 49
            let flags: NSEvent.ModifierFlags = shift ? .shift : []
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(web)
            guard let down = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags,
                                              timestamp: ProcessInfo.processInfo.systemUptime,
                                              windowNumber: window.windowNumber, context: nil,
                                              characters: character, charactersIgnoringModifiers: character,
                                              isARepeat: false, keyCode: keyCode),
                  let up = NSEvent.keyEvent(with: .keyUp, location: .zero, modifierFlags: flags,
                                            timestamp: ProcessInfo.processInfo.systemUptime,
                                            windowNumber: window.windowNumber, context: nil,
                                            characters: character, charactersIgnoringModifiers: character,
                                            isARepeat: false, keyCode: keyCode) else {
                fputs("WKWebView key event unavailable\n", stderr)
                exit(1)
            }
            web.keyDown(with: down)
            web.keyUp(with: up)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                web.evaluateJavaScript("window.resumeProbe()")
            }
            return
        }
        if message.name == "wheel" {
            guard let json = message.body as? String,
                  let options = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Double],
                  let x = options["x"], let y = options["y"], let delta = options["delta"],
                  let screen = window.screen,
                  let scroll = CGEvent(scrollWheelEvent2Source: nil, units: .pixel,
                                       wheelCount: 1, wheel1: Int32(delta), wheel2: 0, wheel3: 0) else {
                fputs("Invalid WKWebView wheel event\n", stderr)
                exit(1)
            }
            scroll.location = CGPoint(x: window.frame.minX + x, y: screen.frame.maxY - window.frame.maxY + y)
            if let event = NSEvent(cgEvent: scroll) {
                web.scrollWheel(with: event)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                web.evaluateJavaScript("window.resumeProbe()")
            }
            return
        }
        if message.name == "zoom" {
            guard let json = message.body as? String,
                  let options = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Double],
                  let zoom = options["zoom"], let width = options["width"], let height = options["height"] else {
                fputs("Invalid WKWebView zoom options\n", stderr)
                exit(1)
            }
            web.pageZoom = zoom
            window.setContentSize(NSSize(width: width, height: height))
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                web.evaluateJavaScript("window.resumeProbe()")
            }
            return
        }
        // The ratio of the screen's pixels to the page's, which pageZoom does not change in every WebKit (docs/adr/0349).
        if message.name == "ratio" {
            let override = NSSelectorFromString("_setOverrideDeviceScaleFactor:")
            guard let ratio = Double(message.body as? String ?? ""), web.responds(to: override) else {
                fputs("WKWebView cannot take the device scale factor\n", stderr)
                exit(1)
            }
            typealias SetRatio = @convention(c) (AnyObject, Selector, CGFloat) -> Void
            unsafeBitCast(web.method(for: override), to: SetRatio.self)(web, override, CGFloat(ratio))
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                web.evaluateJavaScript("window.resumeProbe()")
            }
            return
        }
        // The input method's own path into the page (docs/adr/0216): marked text and its confirmation.
        if message.name == "mark" || message.name == "commit" {
            let text = message.body as? String ?? ""
            window.makeKey()
            window.makeFirstResponder(web)
            guard let client = (web as AnyObject) as? NSTextInputClient else {
                fputs("WKWebView is not an NSTextInputClient\n", stderr)
                exit(1)
            }
            let none = NSRange(location: NSNotFound, length: 0)
            if message.name == "mark" {
                client.setMarkedText(text, selectedRange: NSRange(location: text.utf16.count, length: 0), replacementRange: none)
            } else {
                client.insertText(text, replacementRange: none)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
                web.evaluateJavaScript("window.resumeProbe()")
            }
            return
        }
        // The first and last dark rows of each column of a rectangle of the page, one pixel per CSS pixel (docs/adr/0216).
        if message.name == "ink" {
            guard let json = message.body as? String,
                  let options = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Double],
                  let x = options["x"], let y = options["y"], let width = options["width"], let height = options["height"] else {
                fputs("Invalid WKWebView ink rectangle\n", stderr)
                exit(1)
            }
            let snapshot = WKSnapshotConfiguration()
            snapshot.rect = CGRect(x: x, y: y, width: width, height: height)
            snapshot.snapshotWidth = NSNumber(value: width)
            web.takeSnapshot(with: snapshot) { image, _ in
                guard let image, let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
                    fputs("WKWebView snapshot failed\n", stderr)
                    exit(1)
                }
                let bitmap = NSBitmapImageRep(cgImage: cgImage)
                let dark = { (column: Int, row: Int) in
                    (bitmap.colorAt(x: column, y: row)?.usingColorSpace(.deviceGray)?.whiteComponent ?? 1) < 0.85
                }
                let columns = (0..<bitmap.pixelsWide).map { column -> [Int] in
                    let rows = (0..<bitmap.pixelsHigh).filter { dark(column, $0) }
                    return rows.isEmpty ? [] : [rows.first!, rows.last!]
                }
                let data = try! JSONSerialization.data(withJSONObject: columns)
                web.evaluateJavaScript("window.resumeProbe(\(String(decoding: data, as: UTF8.self)))")
            }
            return
        }
        // For each rectangle of the page, its pixels that are neither black nor white, and all of them, as WebKit draws them on
        // this screen (docs/adr/0349). The rectangles are in points of the view.
        if message.name == "pixels" {
            guard let json = message.body as? String,
                  let options = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: [[String: Double]]],
                  let rects = options["rects"] else {
                fputs("Invalid WKWebView pixel rectangles\n", stderr)
                exit(1)
            }
            web.takeSnapshot(with: WKSnapshotConfiguration()) { image, _ in
                guard let image, let drawn = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
                    fputs("WKWebView snapshot failed\n", stderr)
                    exit(1)
                }
                let (width, height) = (drawn.width, drawn.height)
                var bytes = [UInt8](repeating: 0, count: width * height * 4)
                let context = CGContext(data: &bytes, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
                context.draw(drawn, in: CGRect(x: 0, y: 0, width: width, height: height))
                let scale = Double(width) / Double(web.bounds.width)
                let counts = rects.map { rect -> [Int] in
                    let (x, y) = (rect["x"] ?? 0, rect["y"] ?? 0)
                    let columns = max(0, Int((x * scale).rounded()))..<max(0, min(width, Int(((x + (rect["width"] ?? 0)) * scale).rounded())))
                    let rows = max(0, Int((y * scale).rounded()))..<max(0, min(height, Int(((y + (rect["height"] ?? 0)) * scale).rounded())))
                    let grey = rows.reduce(0) { sum, row in
                        sum + columns.filter { (9..<247).contains(bytes[(row * width + $0) * 4]) }.count
                    }
                    return [grey, rows.count * columns.count]
                }
                let data = try! JSONSerialization.data(withJSONObject: counts)
                web.evaluateJavaScript("window.resumeProbe(\(String(decoding: data, as: UTF8.self)))")
            }
            return
        }
        let result = message.body as? String ?? ""
        print(result)
        exit(result.contains("\"ok\":true") ? 0 : 1)
    }
}
let probe = Probe()
web.configuration.userContentController.add(probe, name: "report")
web.configuration.userContentController.add(probe, name: "zoom")
web.configuration.userContentController.add(probe, name: "wheel")
for name in ["mark", "commit", "ink", "pixels", "ratio", "wcagKey"] {
    web.configuration.userContentController.add(probe, name: name)
}
if benchmark != nil {
    for name in ["editorBenchInsert", "editorBenchPage"] {
        web.configuration.userContentController.add(probe, name: name)
    }
}
let fixture = URL(fileURLWithPath: CommandLine.arguments[1])
web.loadHTMLString(try String(contentsOf: fixture, encoding: .utf8), baseURL: nil)
DispatchQueue.main.asyncAfter(deadline: .now() + (benchmark == nil ? 20 : 300)) {
    fputs("WKWebView fixture timed out\n", stderr)
    exit(2)
}
app.run()
SWIFT

swiftc -module-cache-path "$scratch/module-cache" "$scratch/probe.swift" -o "$scratch/probe"
"$scratch/probe" "$scratch/fixture.html"
