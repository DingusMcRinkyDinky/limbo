#!/bin/sh
# Everything before a push: the parts check (tools/parts.js), then all tests in one go,
# the browser tests included: about 80 s on 8 workers with pytest-xdist (uv pip install -e '.[test]'),
# about 4.5 min without it. More workers do not help much and make the timing-sensitive browser
# tests flaky (a press held past 350 ms counts as a drag, not a click). The deploy
# (tools/build_site.sh) runs the parts check and the Python tests, not the browser tests (it has no Chromium).
set -e
cd "$(dirname "$0")/.."
if [ -d node_modules ]; then node tools/parts.js --check; else echo 'note: parts check skipped (run npm install once)' >&2; fi
if .venv/bin/python -c 'import xdist' 2>/dev/null; then .venv/bin/python -m pytest -q tests -n 8; else .venv/bin/python -m pytest -q tests; fi
