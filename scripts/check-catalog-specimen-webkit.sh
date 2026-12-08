#!/bin/sh
# Run the catalog specimen fixture in a nonpersistent macOS WKWebView.
# Optionally pass an Andika path and its Sofel P5 output as the first two arguments.
set -eu
cd "$(dirname "$0")/.."
scratch=$(mktemp -d "${TMPDIR:-/tmp}/aleph-catalog-specimen.XXXXXX")
trap 'rm -rf "$scratch"' EXIT HUP INT TERM

node --input-type=module - "$scratch/fixture.html" "${1:-}" "${2:-}" <<'JS'
import { readFile, writeFile } from "node:fs/promises";
import { build } from "vite";

const base = "app/fixtures/catalog-specimen";
const built = await build({
  configFile: false,
  build: { target: "safari16", write: false, lib: { entry: base + ".ts", name: "CatalogSpecimen", formats: ["iife"] } },
});
const [output, font, pgm] = process.argv.slice(2);
if (Boolean(font) !== Boolean(pgm)) throw new Error("Supply both an Andika font path and a P5 image, or neither.");
const specimen = pgm
  ? "window.catalogFixtureImage = " + JSON.stringify({font, pgm: await readFile(pgm, "base64")}) + ";"
  : "";
const script = specimen + built[0].output.find(file => file.type === "chunk").code;
let html = await readFile(base + ".html", "utf8");
for (const [tag, , css] of html.matchAll(/(<link rel="stylesheet" href="\.\.\/([^"]+)">)/g)) {
  const source = await readFile("app/" + css, "utf8");
  html = html.replace(tag, () => "<style>" + source + "</style>");
}
html = html.replace('<script type="module" src="./catalog-specimen.ts"></script>',
  () => "<script>" + script.replaceAll("</script", "<\\/script") + "</script>");
await writeFile(output, html);
JS

cat > "$scratch/probe.swift" <<'SWIFT'
import AppKit
import WebKit

final class Probe: NSObject, WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "tab" {
            guard let tab = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [],
                                            timestamp: ProcessInfo.processInfo.systemUptime,
                                            windowNumber: window.windowNumber, context: nil,
                                            characters: "\t", charactersIgnoringModifiers: "\t",
                                            isARepeat: false, keyCode: 48) else { exit(2) }
            web.keyDown(with: tab)
            return
        }
        if message.name == "resize" {
            let width = Double(message.body as? String ?? "") ?? 1000
            window.setContentSize(NSSize(width: width, height: 720))
            return
        }
        let result = message.body as? String ?? ""
        print(result)
        exit(result.contains("\"ok\":true") ? 0 : 1)
    }
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: CGRect(x: 50, y: 50, width: 420, height: 720),
                      styleMask: [.titled, .closable], backing: .buffered, defer: false)
let probe = Probe()
let configuration = WKWebViewConfiguration()
configuration.websiteDataStore = .nonPersistent()
configuration.userContentController.add(probe, name: "report")
configuration.userContentController.add(probe, name: "tab")
configuration.userContentController.add(probe, name: "resize")
let web = WKWebView(frame: window.contentView!.bounds, configuration: configuration)
window.contentView = web
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
window.makeFirstResponder(web)
let fixture = URL(fileURLWithPath: CommandLine.arguments[1])
web.loadHTMLString(try String(contentsOf: fixture, encoding: .utf8), baseURL: nil)
DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
    fputs("WKWebView catalog specimen probe timed out\n", stderr)
    exit(2)
}
app.run()
SWIFT

swiftc -module-cache-path "$scratch/module-cache" "$scratch/probe.swift" -o "$scratch/probe"
"$scratch/probe" "$scratch/fixture.html"
