import AppKit
import WebKit
// Layout and layer cost of the page preview's frames, off to the back, without focus.
final class D: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { print(m.body); exit(0) }
}
let app = NSApplication.shared; app.setActivationPolicy(.prohibited)
let d = D(); let cfg = WKWebViewConfiguration(); cfg.userContentController.add(d, name: "done")
let f = NSRect(x: 0, y: 0, width: 960, height: 1046)
let w = NSWindow(contentRect: f, styleMask: [.borderless], backing: .buffered, defer: false)
let v = WKWebView(frame: f, configuration: cfg); w.contentView = v; w.orderBack(nil)
v.loadFileURL(URL(fileURLWithPath: CommandLine.arguments[1]), allowingReadAccessTo: URL(fileURLWithPath: "/private/tmp/claude-clones/aleph-heavy-adr"))
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { print("timeout"); exit(1) }
app.run()
