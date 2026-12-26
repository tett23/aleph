import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [, , option, metric, ...extra] = process.argv;
const metrics = new Set(["caption-contrast-failures", "focus-losses"]);
if (option !== "--metric" || !metrics.has(metric) || extra.length) {
  console.error("Usage: node scripts/measure-direct-pdf-accessibility.mjs --metric caption-contrast-failures|focus-losses");
  process.exit(2);
}
const root = fileURLToPath(new URL("..", import.meta.url));
const probe = spawnSync("sh", ["scripts/check-diff-hover-webkit.sh", "app/fixtures/direct-pdf-accessibility.html"], {
  cwd: root, encoding: "utf8", timeout: 60_000,
});
if (probe.status !== 0 || probe.error) {
  console.error(probe.error ?? probe.stderr ?? "", probe.stdout ?? "");
  process.exit(1);
}
const raw = probe.stdout.trim().split("\n").at(-1);
let report;
try {
  report = JSON.parse(raw);
} catch {
  console.error("No accessibility measurement received", raw);
  process.exit(1);
}
if (!report.ok || !Number.isSafeInteger(report[metric]) || report[metric] < 0) {
  console.error("Invalid accessibility measurement", report);
  process.exit(1);
}
console.error(JSON.stringify(report));
console.log(report[metric]);
