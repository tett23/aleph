import AppKit
import WebKit
final class D: NSObject, WKScriptMessageHandler { func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { print(m.body); exit(0) } }
let app = NSApplication.shared; app.setActivationPolicy(.prohibited)
let d = D(); let cfg = WKWebViewConfiguration(); cfg.websiteDataStore = .nonPersistent(); cfg.userContentController.add(d, name: "done")
let v = WKWebView(frame: NSRect(x: 0, y: 0, width: 960, height: 1046), configuration: cfg)
v.loadHTMLString(try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8), baseURL: nil)
DispatchQueue.main.asyncAfter(deadline: .now() + 90) { print("timeout"); exit(1) }
app.run()
