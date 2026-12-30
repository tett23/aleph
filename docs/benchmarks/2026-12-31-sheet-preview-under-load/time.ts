// aleph's own LSP client against a real golem lsp: node e2e.ts BOOK SHEET ROUNDS
import { spawn, execFileSync, spawnSync } from "node:child_process";
import { readFileSync, mkdirSync, rmSync, readdirSync, appendFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
const A = "/Users/tett23/repositories/src/github.com/tett23/aleph/app";
const [book, sheet, n = "5"] = process.argv.slice(2);
const GOLEM = process.env.GOLEM!, SHEM = process.env.SHEM ?? "shem";
const listeners = new Map<number, any>(), late = new Map<string, any>(), procs = new Map<string, any>();
let serial = 0; const log: string[] = [];
(globalThis as any).window = { __TAURI_INTERNALS__: {
  transformCallback(h: any) { listeners.set(++serial, h); return serial; },
  async invoke(cmd: string, a: any) {
    if (cmd === "plugin:event|listen") { late.set(a.event, listeners.get(a.handler)); return a.handler; }
    if (cmd === "lsp_start") {
      const p = spawn(GOLEM, ["lsp"], { cwd: a.cwd, stdio: ["pipe", "pipe", "pipe"] }); procs.set(a.id, p);
      let buf = Buffer.alloc(0);
      p.stderr.on("data", (d) => log.push(String(d)));
      p.stdout.on("data", (d) => { buf = Buffer.concat([buf, d]); for (;;) {
        const i = buf.indexOf("\r\n\r\n"); if (i < 0) return;
        const len = +/Content-Length: (\d+)/i.exec(buf.subarray(0, i).toString())![1]; if (buf.length < i + 4 + len) return;
        const body = buf.subarray(i + 4, i + 4 + len).toString(); buf = buf.subarray(i + 4 + len);
        late.get(`lsp-${a.id}`)({ payload: body }); } });
      p.on("exit", () => late.get(`lsp-${a.id}-exit`)?.({ payload: "" }));
    }
    if (cmd === "lsp_send") procs.get(a.id).stdin.write(`Content-Length: ${Buffer.byteLength(a.message)}\r\n\r\n${a.message}`);
    if (cmd === "lsp_stop") procs.get(a.id)?.kill();
  } }, __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} } };
const { startClient } = await import(`${A}/lsp/client.ts`);
const { uriOf } = await import(`${A}/lsp/protocol.ts`);
const errors = new Map<string, any[]>();
const c = startClient(book, { onDiagnostics: (u: string, d: any[]) => errors.set(u, d.filter((x) => x.severity === 1)), onExit() { console.log("server ended", log.join("").slice(-500)); } });
const t0 = performance.now();
console.log("ready", await c.ready, "sheetPdf", c.supportsSheetPdf());
const pid = [...procs.values()][0].pid;
const cpu = () => { const t = execFileSync("ps", ["-o", "time=", "-p", String(pid)]).toString().trim().split(":").map(Number); return t.reduce((a, b) => a * 60 + b, 0); };
const path = `${book}/${sheet}`, uri = uriOf(path), text = readFileSync(path, "utf8");
c.notify("textDocument/didOpen", { textDocument: { uri, languageId: "golem", version: 1, text } });
const out = `${process.env.OUT ?? "/private/tmp/claude/e2e/out"}`; rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const pageValues = `${book}/build/pdf/page-values.json`;
let approvedFonts: any[] = [];
const ask = (signal: AbortSignal = new AbortController().signal) => c.request("golem/sheetPdf", { textDocument: { uri }, outputDir: out, pageValues, approvedFonts }, signal);
let r: any = await ask(); console.log("first", r.kind, r.fonts?.length ?? "", "files", readdirSync(out).length, ((performance.now() - t0) / 1000).toFixed(1) + "s");
if (r.kind === "font-approval") { approvedFonts = r.fonts.map((f: any) => ({ sha256: f.sha256, face: f.face })); r = await ask(); }
console.log("built", JSON.stringify(r));
const pdfPages = readFileSync(r.pdf, "latin1").match(/\/Type\s*\/Page\b/g)?.length;
const map = JSON.parse(readFileSync(r.layoutMap, "utf8")); console.log("pdf pages", pdfPages, "map keys", Object.keys(map).join(","), "map pages", map.pages?.length, JSON.stringify(map.pages?.[0] ?? {}).slice(0, 200));
const lines = text.split("\n"); const at = lines.findIndex((l, i) => i > 5 && /^[^#@\[`|\->$\s].{30,}。$/.test(l));
const ms: number[][] = []; let version = 1;
for (let i = 1; i <= +n; i++) {
  const copy = [...lines]; copy[at] += "足した文である。".repeat(i);
  const load = loadavg()[0], c0 = cpu(), a = performance.now();
  c.notify("textDocument/didChange", { textDocument: { uri, version: ++version }, contentChanges: [{ text: copy.join("\n") }] });
  const x: any = await ask(); const b = performance.now(), used = cpu() - c0;
  const dir = `${out}/png`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir);
  const one = spawnSync(SHEM, ["render", "--dpi", "144", "--pages", "1-4", x.pdf, dir]); const d = performance.now();
  const two = spawnSync(SHEM, ["render", "--dpi", "144", x.pdf, dir]); const e = performance.now();
  if (one.status) console.log("shem", String(one.stderr).slice(0, 300));
  ms.push([b - a, d - b, e - d]);
  console.log(`round ${i}: ${x.pageNumbers}/${x.position} golem ${((b - a) / 1000).toFixed(2)}s cpu ${used.toFixed(2)}s first4 ${((d - b) / 1000).toFixed(2)}s all ${((e - d) / 1000).toFixed(2)}s pngs ${readdirSync(dir).length} load ${load.toFixed(0)}`);
}
const med = (k: number) => ms.map((m) => m[k]).sort((p, q) => p - q)[ms.length >> 1] / 1000;
console.log(`median golem ${med(0).toFixed(2)} first4 ${med(1).toFixed(2)} all ${med(2).toFixed(2)} | end of typing to first pages ${(0.3 + med(0) + med(1)).toFixed(2)}s`);
await c.stop(); process.exit(0);
