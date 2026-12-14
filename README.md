# Aleph

[![CI](https://github.com/tett23/aleph/actions/workflows/ci.yml/badge.svg)](https://github.com/tett23/aleph/actions/workflows/ci.yml)

Aleph is an editor and preview environment for [Golem](https://github.com/tett23/golem), a typesetting system, under development.

[日本語の README](README.ja.md)

This English version is canonical.
README.ja.md is a machine translation of it.

## Overview

Aleph is a desktop application built with [Tauri](https://tauri.app/).
It is for writing the manuscripts of Golem, seeing how they are typeset, and managing the plot of a work.

What Aleph does now, including the formats it edits and the behaviour of each part of the screen, is in [docs/specifications.md](docs/specifications.md).
Each decision is an ADR (Architecture Decision Record) under [docs/adr/](docs/adr/).
The names of the elements of the screen, such as the sidebar, the right sidebar and the bottom panel, are in [docs/glossary.md](docs/glossary.md).

## Status

Aleph is under development, and it targets macOS on Apple Silicon first.
Which ADRs are implemented is in the “状態” section of [docs/specifications.md](docs/specifications.md).
Aleph plugins are **experimental** and may be removed in a future release.

## Running

Install Node.js (the latest LTS), Rust, and [Golem](https://github.com/tett23/golem) and [shem](https://github.com/tett23/shem) (or let Aleph use the copies bundled by `scripts/bundle-tools.sh`).
`rust-toolchain.toml` at the root of the repository fixes the Rust version, and rustup installs that version with rustfmt, clippy, and the `wasm32-unknown-unknown` target.

```sh
npm ci
npx tauri dev
```

When packaging Aleph for macOS on Apple Silicon, Tauri fetches and verifies ktav. The app includes the ktav and Sofel executables and their license documents.

To build the app with golem, shem, llama-server, the default assistant model (Qwen3.5-4B, about 2.7 GB to download), and the Golem manual inside it:

```sh
sh scripts/bundle-tools.sh
npx tauri build
```

The bundled dictionaries (Japanese WordNet and Princeton WordNet, about 55 MB of indexes) are not in the repository. To put them inside the app, fetch and install them before `npx tauri build`:

```sh
sh scripts/dictionary-index.sh fetch /tmp/aleph-wordnet
sh scripts/dictionary-index.sh install /tmp/aleph-wordnet
```

When updating the bundled Golem on Apple Silicon, run `sh scripts/check-golem-specimen.sh /tmp/aleph-specimen-report` with a new report directory. The command records the pinned Golem’s exit codes, diagnostics, and text outputs. The Golem manuscript mode requires a successful font-shaping check and an isolated build. [ADR 0267](docs/adr/0267-probe-golem-capabilities-for-font-specimens.md)

A debug build (`npx tauri dev` or `npx tauri build --debug`) shows a `dev` mark at the left of the toolbar.
All builds read the same settings.

## Development

The checks CI runs:

```sh
npx tsc --noEmit
npm test
(cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test)
```

CI also runs, on macOS, the fixture pages in a WKWebView and the ignored Rust tests that need the Git transport servers or the bundled Golem:

```sh
sh scripts/check-fixtures-webkit.sh
sh scripts/run-ignored-adr-tests.sh
```

CI skips these checks when a change touches only documentation (README, CONTRIBUTING, the ADRs, the specification and the other files under `docs/` that `scripts/docs-only.sh` lists). The ADR and translation checks run on every change.

Install [adr-guard](https://github.com/tett23/adr-guard) v0.14.0 or later, and enable the git hooks in each clone.

```sh
cargo install --git https://github.com/tett23/adr-guard --tag v0.14.0
git config core.hooksPath .githooks
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for how changes are made.

`npm run dev` and `npm run build` build the Canvas engine's Wasm first with
`sh scripts/build-canvas.sh`, so every build carries the editor.

To compare Canvas with the prototype on macOS, build both engines with
`sh scripts/build-canvas.sh` and `sh scripts/build-canvas-prototype.sh`.
Then run `sh scripts/bench-editor-webkit.sh` to get the WKWebView measurements as JSON.
The macOS CI job publishes the same report. [ADR 0260](docs/adr/0260-compare-prototype-against-the-production-canvas.md)

### Font library acceptance on macOS

Run the font acceptance tab from the repository root with a test library and a
ktav build that supports emoji preview, font composition, and `font batch inspect`.
The library catalog must contain a compatible monochrome emoji face and a
managed face with a known glyph ID.

```sh
npm run qa:fonts -- /path/to/test-library /path/to/ktav
```

The launcher copies the catalog into a temporary library and creates a new Aleph
profile for the run. It prints both paths so you can inspect composition output
and remove the profile and library after the test.
[ADR 0270](docs/adr/0270-isolate-the-font-library-acceptance-fixture.md)

## License

[MIT](LICENSE)
