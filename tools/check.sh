#!/bin/sh
# Everything before a push: the Python tests (seconds), then the browser tests (about two minutes).
set -e
cd "$(dirname "$0")/.."
.venv/bin/python -m pytest -q tests --ignore=tests/browser
.venv/bin/python -m pytest -q tests/browser
