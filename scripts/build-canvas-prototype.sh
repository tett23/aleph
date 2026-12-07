#!/bin/sh
# Build the prototype editor engine of ADR 0194 as engine-prototype.wasm.
# It is apart from engine.wasm: the production app neither builds nor loads it.
set -eu
cd "$(dirname "$0")/.."
cargo build --manifest-path canvas-engine/Cargo.toml --target wasm32-unknown-unknown --locked --release --features prototype --target-dir canvas-engine/target/prototype
cp canvas-engine/target/prototype/wasm32-unknown-unknown/release/canvas_editor_core.wasm app/editor/prototype-engine/engine-prototype.wasm
