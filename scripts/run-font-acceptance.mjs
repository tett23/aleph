import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { prepareFontAcceptance } from "./font-acceptance-config.mjs";

try {
  if (process.platform !== "darwin" || process.argv.length !== 4) {
    throw new Error("On macOS, run: npm run qa:fonts -- <test-library> <ktav-executable>");
  }
  const [, , source, ktav] = process.argv;
  const {identifier, library, tauri, settingsDir} = await prepareFontAcceptance({
    source, ktav, temporary: tmpdir(),
    appSupport: join(homedir(), "Library", "Application Support"),
  });
  console.log(`Font acceptance identifier: ${identifier}`);
  console.log(`Font acceptance settings: ${settingsDir}`);
  console.log(`Font acceptance library: ${library}`);
  const app = spawn(process.execPath, [
    "node_modules/@tauri-apps/cli/tauri.js", "dev", "--no-watch", "--config", tauri,
  ], {stdio: "inherit"});
  app.on("error", error => { console.error(error.message); process.exitCode = 1; });
  app.on("exit", (code, signal) => { process.exitCode = code ?? Number(signal !== "SIGINT"); });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
