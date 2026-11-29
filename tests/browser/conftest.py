"""Browser tests for the app: a real page in headless Chromium (Playwright).

Run with `pytest tests/browser` (they are skipped when Playwright or its browser is not
installed). The object library is served from a local copy (~/src/limbo-objects, or the
folder in LIMBO_OBJECTS) when there is one, so the tests do not depend on the internet.
"""
from __future__ import annotations

import glob
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
LIB_URL = "https://dingusmcrinkydinky.github.io/limbo-objects/"
LIB_DIR = Path(os.environ.get("LIMBO_OBJECTS", Path.home() / "src" / "limbo-objects"))

try:
    from playwright.sync_api import sync_playwright
except ImportError:   # pragma: no cover
    sync_playwright = None


def _chromium() -> str | None:
    found = sorted(glob.glob(os.path.expanduser("~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell")))
    return found[-1] if found else None


def _build_once():
    """Build the app (stamps, bundle) once per test run: with pytest-xdist every worker starts its own session, and
    eight builds writing the same files at once can fail. The first worker builds under a lock; the rest see that
    this run (PYTEST_XDIST_TESTRUNUID) already has its build."""
    import fcntl
    run = os.environ.get("PYTEST_XDIST_TESTRUNUID")
    cache = ROOT / ".pytest_cache"; cache.mkdir(exist_ok=True)
    mark = cache / "built-for-run"
    with open(cache / "build.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if run and mark.exists() and mark.read_text() == run:
            return
        subprocess.run([sys.executable, str(ROOT / "tools" / "build_app.py")], check=True, capture_output=True)
        if run:
            mark.write_text(run)


def _need_browser():
    """Skip when Playwright or its Chromium is missing, except on the deploy (LIMBO_BROWSER_TESTS=required),
    where a missing browser must fail the run rather than quietly skip every test."""
    if sync_playwright is None or _chromium() is None:
        if os.environ.get("LIMBO_BROWSER_TESTS") == "required":
            pytest.fail("Playwright or its Chromium is not installed, and the browser tests are required here")
        pytest.skip("Playwright or its Chromium is not installed")


@pytest.fixture(scope="session")
def server():
    _need_browser()
    _build_once()
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
    limbo = str(Path(sys.executable).with_name("limbo"))
    proc = subprocess.Popen([limbo, "serve", "--no-browser", "--port", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.2).close(); break
        except OSError:
            time.sleep(0.1)
    yield f"http://127.0.0.1:{port}/"
    proc.terminate()


@pytest.fixture(scope="session")
def browser():
    _need_browser()
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=_chromium(), args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        yield b
        b.close()


def _serve_library(route):
    rel = route.request.url[len(LIB_URL):].split("?")[0]
    from urllib.parse import unquote
    f = LIB_DIR / unquote(rel)
    if f.is_file():
        route.fulfill(path=str(f), headers={"access-control-allow-origin": "*"})
    else:
        route.continue_()


class App:
    """A loaded page with helpers for the things the tests do over and over."""

    def __init__(self, page):
        self.page = page
        self.errors: list[str] = []
        page.on("pageerror", lambda e: self.errors.append(str(e)))

    def js(self, expr):
        return self.page.evaluate(expr)

    def wait_ready(self, timeout_s=60):
        for _ in range(timeout_s * 4):
            self.page.wait_for_timeout(250)
            if self.js("document.getElementById('splash').hidden && !!(window.limboDebug && limboDebug.V.D)"):
                return
        raise AssertionError("the app did not finish starting")

    def pause(self):
        if self.page.inner_text("#play").strip() == "Pause":
            self.page.click("#play")

    def pick(self, kind, tab, query):
        p = self.page
        p.click("#avatar-pick" if kind == "avatar" else "#seq-pick"); p.wait_for_timeout(300)
        p.click(f"#pk-sources button:has-text('{tab}')"); p.wait_for_timeout(500)
        p.fill("#pk-search", query); p.wait_for_timeout(300)
        p.locator("#pk-list button.item").first.click()
        for _ in range(80):
            p.wait_for_timeout(250)
            if not self.js("document.getElementById('status').textContent").startswith("Loading"):
                break
        p.wait_for_timeout(1200)

    WINDOWS = {"floor": "g-floor", "skip": "g-skip", "seam": "seam-panel", "mot": "g-mot"}

    def tool(self, name):   # select a tool ('floor', 'skip', 'seam', 'mot') and open its window; 'set': the settings window
        if self.page.get_attribute(f"#t-{name}", "aria-pressed") != "true":
            self.page.click(f"#t-{name}")
        win = self.WINDOWS.get(name)
        if win and self.js(f"document.getElementById('{win}').hidden"):
            self.page.click(f"#optbar [data-win='{win}']")
        self.page.wait_for_timeout(250)

    def foot(self, side="left", measure="joint", ts=0.5):
        return self.js(f"(() => {{ const V = limboDebug.V; V.update({ts}); return V.clearanceOf('{side}', '{measure}', 'lowest') * 100; }})()")


@pytest.fixture
def app(browser, server, request):
    size = getattr(request, "param", (1400, 860))   # parametrize indirectly for another window size
    ctx = browser.new_context(viewport={"width": size[0], "height": size[1]}, accept_downloads=True)
    if LIB_DIR.is_dir():
        ctx.route(LIB_URL + "**", _serve_library)
    page = ctx.new_page()
    a = App(page)
    page.goto(server)
    a.wait_ready()
    yield a
    assert not a.errors, a.errors
    ctx.close()
