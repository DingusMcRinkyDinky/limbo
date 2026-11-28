#!/bin/sh
# Everything before a push, exactly as the deploy runs it: all tests in one go (the browser
# tests take about three minutes; on the deploy they are skipped, it has no Chromium).
set -e
cd "$(dirname "$0")/.."
if [ -d node_modules ]; then node tools/parts.js --check; fi   # the parts keep to their rules (npm install once)
.venv/bin/python -m pytest -q tests
