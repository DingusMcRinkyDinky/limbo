#!/bin/sh
# Build the GitHub Pages site from two checkouts: stable-src (the root, what people use) and
# alpha-src (main, under /alpha/). The deploy workflow calls the copy of this script on main,
# whichever branch was pushed, so the build steps live in one place.
#   tools/build_site.sh STABLE_DIR ALPHA_DIR OUT_DIR
# Each tree is tested and vendored on its own. A failing stable stops the deploy; a failing
# alpha is left out (with a warning) so a fix to stable can still go out.
# The browser tests (headless Chromium, which the workflow installs) run on the alpha only:
# stable is always an earlier main, so its browser tests already passed there.
set -eu
STABLE=$1; ALPHA=$2; OUT=$3

build() {   # check the parts' rules, test, vendor (its own Pyodide and three.js) and pack one tree; $2=browser: also the browser tests
  if [ -f "$1/tools/parts.js" ]; then (cd "$1" && npm ci --silent && node tools/parts.js --check) || return 1; fi
  (cd "$1" && PYTHONPATH=. python -m pytest -q tests --ignore=tests/browser) || return 1
  [ -d "$1/app/vendor/pyodide" ] || (cd "$1" && python tools/fetch_vendor.py) || return 1
  (cd "$1" && python tools/build_app.py) || return 1
  if [ "${2:-}" = browser ] && [ -d "$1/tests/browser" ]; then
    (cd "$1" && PYTHONPATH=. LIMBO_BROWSER_TESTS=required python -m pytest -q tests/browser -n 4) || return 1
  fi
}

build "$STABLE" || { echo "::error::the stable tree failed its tests or build: nothing deployed"; exit 1; }
mkdir -p "$OUT" && cp -r "$STABLE/app/." "$OUT/"

if build "$ALPHA" browser; then
  mkdir -p "$OUT/alpha" && cp -r "$ALPHA/app/." "$OUT/alpha/"
  # the alpha says what it is, and when it was built: in the tab title and a small corner label, in the viewer's own
  # time (UTC until the page's script has run)
  python - "$OUT/alpha/index.html" <<'PY'
import datetime, re, sys
p = sys.argv[1]; html = open(p, encoding="utf-8").read()
now = datetime.datetime.now(datetime.timezone.utc)
utc, iso = now.strftime("%Y-%m-%d %H:%M UTC"), now.strftime("%Y-%m-%dT%H:%M:%SZ")
html = re.sub(r"<title>(.*?)</title>", lambda m: f"<title>{m.group(1)} (alpha, built {utc})</title>", html, count=1)
label = ('<div id="alpha-built" style="position:fixed;right:10px;bottom:6px;z-index:200;font:600 11px system-ui,sans-serif;'
         f'color:#1b1407;background:#f2b134;border-radius:999px;padding:2px 9px;pointer-events:none">alpha, built {utc}</div>'
         '<script>(function () { var t = new Date("' + iso + '"), p = function (n) { return String(n).padStart(2, "0"); };'
         ' var s = t.getFullYear() + "-" + p(t.getMonth() + 1) + "-" + p(t.getDate()) + " " + p(t.getHours()) + ":" + p(t.getMinutes());'
         ' document.title = document.title.replace(/built [^)]*/, "built " + s);'
         ' document.getElementById("alpha-built").textContent = "alpha, built " + s; })();</script>')
html = re.sub(r"<body([^>]*)>", lambda m: f"<body{m.group(1)}>{label}", html, count=1)
open(p, "w", encoding="utf-8").write(html)
PY
  grep -q '<title>.*(alpha, built .*)</title>' "$OUT/alpha/index.html" && grep -q 'id="alpha-built"' "$OUT/alpha/index.html" \
    || { echo "::error::the alpha's title or label was not added (index.html changed shape?)"; exit 1; }
else
  echo "::warning::the alpha (main) failed its tests or build: /alpha/ is left out of this deploy"
fi
