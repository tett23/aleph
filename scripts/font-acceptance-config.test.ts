import { deepEqual, equal, notEqual, rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepareFontAcceptance } from "./font-acceptance-config.mjs";

test("ADR 0270 I2: each launch isolates the settings and library catalog", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "aleph-font-acceptance-test-"));
  try {
    const source = join(temporary, "source");
    const catalog = join(source, ".ktav", "catalog");
    const appSupport = join(temporary, "Application Support");
    const production = join(appSupport, "dev.tett23.aleph");
    const ktav = join(temporary, "ktav");
    await mkdir(catalog, {recursive: true});
    await mkdir(production, {recursive: true});
    await writeFile(join(catalog, "current.zip"), "fixture");
    await writeFile(join(source, "extra-font"), "leave in source");
    await writeFile(join(production, "config.json"), "production");
    await writeFile(ktav, "", {mode: 0o700});

    const first = await prepareFontAcceptance({source, ktav, temporary, appSupport});
    const second = await prepareFontAcceptance({source, ktav, temporary, appSupport});
    notEqual(first.identifier, second.identifier);
    notEqual(first.library, second.library);
    notEqual(first.settingsDir, second.settingsDir);
    const settings = JSON.parse(await readFile(join(first.settingsDir, "config.json"), "utf8"));
    deepEqual(settings, {libraryDir: first.library, ktavPath: await realpath(ktav)});
    const settingsOverride = JSON.parse(await readFile(first.tauri, "utf8"));
    equal(settingsOverride.identifier, first.identifier);
    deepEqual(settingsOverride.app.windows.map((window: {label: string}) => window.label), ["main"]);
    equal(settingsOverride.app.security, undefined);
    const snapshot = join(first.library, ".ktav", "catalog", "current.zip");
    equal(await readFile(snapshot, "utf8"), "fixture");
    await writeFile(snapshot, "modified copy");
    equal(await readFile(join(catalog, "current.zip"), "utf8"), "fixture");
    equal(await readFile(join(production, "config.json"), "utf8"), "production");
    await rejects(readFile(join(first.library, "extra-font")), {code: "ENOENT"});
  } finally {
    await rm(temporary, {recursive: true, force: true});
  }
});
