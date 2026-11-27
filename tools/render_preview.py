#!/usr/bin/env python3
"""Render a preview HTML headless and save screenshots (needs `uv pip install playwright`
and a Playwright Chromium in ~/.cache/ms-playwright).

    .venv/bin/python tools/render_preview.py out/angry_walk.preview.html 400 1000
"""
import glob
import os
import pathlib
import sys

from playwright.sync_api import sync_playwright


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    html = pathlib.Path(argv[1]).resolve()
    times = [int(t) for t in argv[2:]] or [400]
    exes = sorted(glob.glob(os.path.expanduser("~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell")))
    if not exes:
        print("no Playwright chromium found; run: .venv/bin/playwright install chromium")
        return 1
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=exes[-1], args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        pg = b.new_page(viewport={"width": 1280, "height": 800})
        logs = []
        pg.on("pageerror", lambda e: logs.append(f"PAGEERROR: {e}"))
        pg.goto(html.as_uri())
        pg.wait_for_timeout(1500)
        pg.click("#overlay")
        duration = pg.evaluate("parseFloat(document.getElementById('time').textContent.split('/')[1])")
        for ms in times:
            pg.evaluate(f"(() => {{ const s=document.getElementById('scrub'); s.value={int(ms / duration * 1000)}; s.dispatchEvent(new Event('input')); }})()")
            pg.wait_for_timeout(400)
            out = html.with_name(f"{html.stem}.{ms}ms.png")
            pg.screenshot(path=str(out))
            print(out)
        print("clearance:", pg.inner_text("#clear"))
        for line in logs:
            print(line)
        b.close()
    return 1 if logs else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
