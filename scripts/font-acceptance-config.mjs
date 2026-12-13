import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, realpath, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fontAcceptanceOrigin, fontAcceptancePage } from "./font-acceptance-dev.mjs";

export async function prepareFontAcceptance({source, ktav, temporary, appSupport}) {
  const snapshot = await realpath(join(source, ".ktav", "catalog", "current.zip"));
  if (!(await stat(snapshot)).isFile()) throw new Error("The test library has no catalog snapshot.");
  const executable = await realpath(ktav);
  if (!(await stat(executable)).isFile()) throw new Error("ktav must be an executable file.");
  await access(executable, constants.X_OK);

  const run = await mkdtemp(join(temporary, "aleph-font-acceptance-"));
  const library = join(run, "library");
  const catalog = join(library, ".ktav", "catalog");
  await mkdir(catalog, {recursive: true});
  await copyFile(snapshot, join(catalog, "current.zip"), constants.COPYFILE_EXCL);

  const identifier = `dev.tett23.aleph.font-acceptance.${randomUUID()}`;
  const settingsDir = join(appSupport, identifier);
  await mkdir(appSupport, {recursive: true});
  await mkdir(settingsDir, {mode: 0o700});
  await writeFile(join(settingsDir, "config.json"), JSON.stringify({
    libraryDir: library, ktavPath: executable,
  }), {flag: "wx", mode: 0o600});

  const tauri = join(run, "tauri.font-acceptance.json");
  await writeFile(tauri, JSON.stringify({
    identifier,
    productName: "Aleph Font Acceptance",
    build: {
      beforeDevCommand: "node node_modules/vite/bin/vite.js --configLoader runner --mode font-acceptance",
      devUrl: `${fontAcceptanceOrigin}${fontAcceptancePage}`,
    },
    app: {
      windows: [{
        label: "main", title: "Aleph Font Acceptance",
        width: 1250, height: 900, minWidth: 900, minHeight: 600,
      }],
    },
  }), {flag: "wx"});
  return {identifier, library, tauri, settingsDir};
}
