#!/bin/sh
# Start the development trial in a new profile with a disposable Golem project.
#
#   sh scripts/dev-canvas.sh                 build, make the profile and start the app
#   sh scripts/dev-canvas.sh --print-config  make an empty profile and print the Tauri
#                                            settings the app would start with, without
#                                            building or starting it (docs/adr/0126 I2)
#
# The settings, the caches and the logs of the app go under the profile only
# (appDirectoriesOverride). The profile's path goes to standard error.
set -eu
cd "$(dirname "$0")/.."
print=
case "${1:-}" in
  --print-config) print=1 ;;
  '') ;;
  *) echo "usage: sh scripts/dev-canvas.sh [--print-config]" >&2; exit 2 ;;
esac

ALEPH_CANVAS_PROFILE=$(mktemp -d "${TMPDIR:-/tmp}/aleph-canvas.XXXXXXXX")
ALEPH_CANVAS_PROFILE=$(cd "$ALEPH_CANVAS_PROFILE" && pwd -P)
export ALEPH_CANVAS_PROFILE

# Writes tauri.json and config/config.json into the profile, or with
# ALEPH_CANVAS_PRINT=1 prints tauri.json and writes nothing.
configure() {
node --input-type=module <<'JS'
import fs from "node:fs";
const root = process.env.ALEPH_CANVAS_PROFILE;
const project = root + "/canvas-fixture";
const base = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"));
const port = 1424;
const tauri = {
  productName: "Aleph Canvas Dev",
  identifier: "dev.tett23.aleph.canvas-trial",
  build: { beforeDevCommand: "npm run dev -- --port " + port, devUrl: "http://localhost:" + port },
  app: {
    appDirectoriesOverride: Object.fromEntries(["config", "data", "localData", "cache", "log"].map(name => [name, root + "/" + name])),
    windows: base.app.windows.map(window => ({ ...window, title: "Aleph Canvas Dev" })),
    security: {
      devCsp: base.app.security.devCsp.replace("ws://localhost:1420", "ws://localhost:" + port),
    },
  },
};
if (process.env.ALEPH_CANVAS_PRINT === "1") {
  process.stdout.write(JSON.stringify(tauri, null, 2) + "\n");
  process.exit(0);
}
fs.writeFileSync(root + "/tauri.json", JSON.stringify(tauri));
fs.writeFileSync(root + "/config/config.json", JSON.stringify({
  workspaces: [project],
  ui: {
    workspace: project,
    tabs: {
      [project]: {
        pane: 0,
        panes: ["chapters/01.gm", "fn/sample.emet"].map(file => ({
          active: 0, tabs: [{ focus: 0, paths: [project + "/" + file] }],
        })),
      },
    },
  },
  autosaveSeconds: 0,
  autoCommit: false,
}));
if (process.env.ALEPH_CANVAS_BENCHMARK === "1") {
  const path = project + "/chapters/canvas-benchmark.gm";
  fs.writeFileSync(path, "五月雨のあとにABC12が並ぶ。🌊。\n".repeat(100000));
  fs.writeFileSync(root + "/benchmark.json", JSON.stringify({
    path, repetitions: 3, orientations: ["horizontal", "vertical"],
  }));
}
JS
}

if [ -n "$print" ]; then
  ALEPH_CANVAS_PRINT=1 configure
  printf 'Aleph Canvas Dev profile: %s\n' "$ALEPH_CANVAS_PROFILE" >&2
  exit 0
fi

sh scripts/build-canvas.sh
export VITE_ALEPH_CANVAS_TRIAL=1
project="$ALEPH_CANVAS_PROFILE/canvas-fixture"
golem new "$project" --no-fonts
mkdir -p "$project/fn" "$ALEPH_CANVAS_PROFILE/config"
printf 'pub fn count :: Nat -> Nat\ncount n = n + 1\n' > "$project/fn/sample.emet"
cat > "$project/chapters/01.gm" <<'GM'
@import fn/sample.emet as sample

# Canvas の試験

「雨」、ABC12が降る。が🌊。
五月雨が降っています。

@page-break

二ページ目の冒頭です。
GM
git -C "$project" init -q
git -C "$project" add .
git -C "$project" -c user.name='Aleph Canvas Dev' -c user.email='canvas-dev@localhost' -c commit.gpgSign=false commit -qm 'Create Canvas trial fixture'
sed '1s/ as sample/ * as sample/' "$project/chapters/01.gm" > "$project/chapters/.01.gm"
mv "$project/chapters/.01.gm" "$project/chapters/01.gm"
printf '\n五月雨のあとに ABC12 が並ぶ。\n' >> "$project/chapters/01.gm"
printf 'pub fn count :: Nat -> Nat\ncount n = n + 2\n' > "$project/fn/sample.emet"

configure
printf 'Aleph Canvas Dev profile: %s\n' "$ALEPH_CANVAS_PROFILE"
exec npm run tauri -- dev --config "$ALEPH_CANVAS_PROFILE/tauri.json"
