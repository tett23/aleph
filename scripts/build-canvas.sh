#!/bin/sh
# Build the isolated Rust engine used by the Canvas editor.
set -eu
cd "$(dirname "$0")/.."
cargo build --manifest-path canvas-engine/Cargo.toml --target wasm32-unknown-unknown --locked --release --target-dir canvas-engine/target
cp canvas-engine/target/wasm32-unknown-unknown/release/canvas_editor_core.wasm app/editor/canvas-trial/engine.wasm
