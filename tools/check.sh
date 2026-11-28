#!/bin/sh
# Everything before a push: the parts check (tools/parts.js), then all tests in one go,
# the browser tests included (about three minutes). The deploy (tools/build_site.sh) runs
# the parts check and the Python tests, not the browser tests (it has no Chromium).
set -e
cd "$(dirname "$0")/.."
if [ -d node_modules ]; then node tools/parts.js --check; else echo 'note: parts check skipped (run npm install once)' >&2; fi
.venv/bin/python -m pytest -q tests
