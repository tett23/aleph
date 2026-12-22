#!/bin/sh
# Checks src-tauri/src/platform for Windows from another system (docs/adr/0336).
#
#   sh scripts/check-windows-platform.sh
#
# The whole of src-tauri does not compile for Windows on a Mac, because its C
# libraries need the headers of Windows. The platform module needs only std and
# windows-sys, so this script puts it alone in a temporary crate, tests
# included, and runs cargo check and cargo clippy for x86_64-pc-windows-msvc.
# Nothing is linked or run. Needs the target:
#   rustup target add x86_64-pc-windows-msvc
# Runs with the BSD tools of macOS and the GNU tools of Linux.
set -eu

target=x86_64-pc-windows-msvc
# rust-toolchain.toml of the repository applies to the commands run from here
cd "$(dirname "$0")/.."
root=$(pwd)

# The same version and features as Aleph itself
dependencies=$(awk '
  /^\[/ { on = ($0 == "[target.'\''cfg(windows)'\''.dependencies]") }
  on { print }
' src-tauri/Cargo.toml)
case "$dependencies" in
  *windows-sys*) ;;
  *) echo "src-tauri/Cargo.toml has no windows-sys for cfg(windows)" >&2; exit 1 ;;
esac

crate=$(mktemp -d "${TMPDIR:-/tmp}/check-windows-platform.XXXXXX")
trap 'rm -rf "$crate"' EXIT
mkdir "$crate/src"
cat > "$crate/Cargo.toml" <<TOML
[package]
name = "aleph-windows-platform"
version = "0.0.0"
edition = "2021"
publish = false

$dependencies

[workspace]
TOML
printf '#[path = "%s/src-tauri/src/platform/mod.rs"]\npub mod platform;\n' "$root" > "$crate/src/lib.rs"
# Cargo drops the entries that this crate does not use and keeps the other versions
cp src-tauri/Cargo.lock "$crate/Cargo.lock"

cargo check --manifest-path "$crate/Cargo.toml" --target "$target" --all-targets
cargo clippy --manifest-path "$crate/Cargo.toml" --target "$target" --all-targets -- -D warnings
