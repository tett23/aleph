import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

const scriptSource = join(import.meta.dirname, "count-test-skips.sh");

interface MockRunOptions {
  nodeExit?: number;
  nodeOutput: string;
  cargoExit?: number;
  cargoOutput: string;
}

const runWithMocks = (options: MockRunOptions) => {
  const dir = mkdtempSync(join(tmpdir(), "count-test-skips-"));
  try {
    const binDir = join(dir, "bin");
    const scriptsDir = join(dir, "scripts");
    const appDir = join(dir, "app");
    const wasmDir = join(appDir, "editor/canvas-trial");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(wasmDir, { recursive: true });

    copyFileSync(scriptSource, join(scriptsDir, "count-test-skips.sh"));
    writeFileSync(join(appDir, "sample.test.ts"), "// dummy\n");
    writeFileSync(join(wasmDir, "engine.wasm"), "");

    const nodeBin = join(binDir, "node");
    writeFileSync(
      nodeBin,
      `#!/bin/sh\ncat <<'EOF'\n${options.nodeOutput}EOF\nexit ${options.nodeExit ?? 0}\n`,
    );
    chmodSync(nodeBin, 0o755);

    const cargoBin = join(binDir, "cargo");
    writeFileSync(
      cargoBin,
      `#!/bin/sh\ncat <<'EOF'\n${options.cargoOutput}EOF\nexit ${options.cargoExit ?? 0}\n`,
    );
    chmodSync(cargoBin, 0o755);

    return spawnSync("sh", [join(scriptsDir, "count-test-skips.sh")], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: [binDir, process.env.PATH ?? "/usr/bin:/bin"].join(delimiter),
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const tapOutput = (skipped: number): string =>
  `TAP version 13\n1..1\n# tests 10\n# pass ${10 - skipped}\n# fail 0\n# skipped ${skipped}\n# todo 0\n`;

const cargoOutput = (ignored: number): string =>
  `running 38 tests\ntest result: ok. ${38 - ignored} passed; 0 failed; ${ignored} ignored; 0 measured; 0 filtered out; finished in 0.10s\n`;

test("ADR 0297 I1: sums skipped=0 and ignored=0 to 0", () => {
  const result = runWithMocks({
    nodeOutput: tapOutput(0),
    cargoOutput: cargoOutput(0),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split("\n").at(-1), "0");
});

test("ADR 0297 I1: sums skipped=3 and ignored=0 to 3", () => {
  const result = runWithMocks({
    nodeOutput: tapOutput(3),
    cargoOutput: cargoOutput(0),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split("\n").at(-1), "3");
});

test("ADR 0297 I1: sums skipped=0 and ignored=2 to 2", () => {
  const result = runWithMocks({
    nodeOutput: tapOutput(0),
    cargoOutput: cargoOutput(2),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim().split("\n").at(-1), "2");
});

test("ADR 0297 I2: exits non-zero without printing 0 when a test command fails", () => {
  const nodeFail = runWithMocks({
    nodeExit: 1,
    nodeOutput: tapOutput(0),
    cargoOutput: cargoOutput(0),
  });
  assert.notEqual(nodeFail.status, 0);
  assert.notEqual(nodeFail.stdout.trim().split("\n").at(-1), "0");

  const cargoFail = runWithMocks({
    nodeOutput: tapOutput(0),
    cargoExit: 101,
    cargoOutput: cargoOutput(0),
  });
  assert.notEqual(cargoFail.status, 0);
  assert.notEqual(cargoFail.stdout.trim().split("\n").at(-1), "0");
});

test("ADR 0297 I2: exits non-zero without printing 0 when a summary line is missing", () => {
  const missingNodeSummary = runWithMocks({
    nodeOutput: "TAP version 13\n1..0\n",
    cargoOutput: cargoOutput(0),
  });
  assert.notEqual(missingNodeSummary.status, 0);
  assert.notEqual(missingNodeSummary.stdout.trim().split("\n").at(-1), "0");

  const missingCargoSummary = runWithMocks({
    nodeOutput: tapOutput(0),
    cargoOutput: "running 0 tests\n",
  });
  assert.notEqual(missingCargoSummary.status, 0);
  assert.notEqual(missingCargoSummary.stdout.trim().split("\n").at(-1), "0");
});
