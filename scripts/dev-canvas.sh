#!/bin/sh
# Start the development trial in a new profile with a disposable Golem project.
set -eu
cd "$(dirname "$0")/.."
cargo build --manifest-path canvas-engine/Cargo.toml --target wasm32-unknown-unknown --locked --release --target-dir canvas-engine/target
cp canvas-engine/target/wasm32-unknown-unknown/release/canvas_editor_core.wasm app/editor/canvas-trial/engine.wasm

ALEPH_CANVAS_PROFILE=$(mktemp -d "${TMPDIR:-/tmp}/aleph-canvas.XXXXXXXX")
ALEPH_CANVAS_PROFILE=$(cd "$ALEPH_CANVAS_PROFILE" && pwd -P)
export ALEPH_CANVAS_PROFILE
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

node --input-type=module <<'JS'
import fs from "node:fs";
const root = process.env.ALEPH_CANVAS_PROFILE;
const project = root + "/canvas-fixture";
const base = JSON.parse(fs.readFileSync("src-tauri/tauri.conf.json", "utf8"));
const port = 1424;
fs.writeFileSync(root + "/tauri.json", JSON.stringify({
  productName: "Aleph Canvas Dev",
  identifier: "dev.tett23.aleph.canvas-trial",
  build: { beforeDevCommand: "npm run dev -- --port " + port, devUrl: "http://localhost:" + port },
  app: {
    appDirectoriesOverride: Object.fromEntries(["config", "data", "localData", "cache", "log"].map(name => [name, root + "/" + name])),
    windows: base.app.windows.map(window => ({ ...window, title: "Aleph Canvas Dev" })),
    security: {
      devCsp: base.app.security.devCsp.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'")
        .replace("ws://localhost:1420", "'self' ws://localhost:" + port),
    },
  },
}));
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
printf 'Aleph Canvas Dev profile: %s\n' "$ALEPH_CANVAS_PROFILE"
exec npm run tauri -- dev --config "$ALEPH_CANVAS_PROFILE/tauri.json"
