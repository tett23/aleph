#!/bin/sh
# Run ADR 0114's check of selecting and copying diagnostics (app/fixtures/problem-select.html)
# with the native selection probe of scripts/check-assistant-select-webkit.sh.
set -eu
cd "$(dirname "$0")/.."
exec sh scripts/check-assistant-select-webkit.sh app/fixtures/problem-select.html
