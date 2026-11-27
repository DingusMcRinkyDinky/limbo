#!/usr/bin/env python3
"""Download the third-party runtime the browser app needs into app/vendor/ so the app
works with no network at all: Pyodide (Python as WebAssembly), three.js and the
IBM Plex Sans font. Run once; versions are pinned and checksums recorded.

    .venv/bin/python tools/fetch_vendor.py
"""
import hashlib
import io
import json
import pathlib
import re
import sys
import tarfile
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
VENDOR = ROOT / "app" / "vendor"
PYODIDE_VERSION = "0.26.4"
PYODIDE_URL = f"https://github.com/pyodide/pyodide/releases/download/{PYODIDE_VERSION}/pyodide-core-{PYODIDE_VERSION}.tar.bz2"
THREE_URL = "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"
FONT_CSS = "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&display=swap"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def main() -> int:
    VENDOR.mkdir(parents=True, exist_ok=True)
    manifest = {}

    print("pyodide", PYODIDE_VERSION, "...")
    data = get(PYODIDE_URL)
    manifest["pyodide"] = {"version": PYODIDE_VERSION, "url": PYODIDE_URL, "sha256": hashlib.sha256(data).hexdigest()}
    pdir = VENDOR / "pyodide"
    pdir.mkdir(exist_ok=True)
    keep = ("pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json", "pyodide.mjs")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:bz2") as tf:
        for m in tf.getmembers():
            base = m.name.split("/")[-1]
            if m.isfile() and base in keep:
                (pdir / base).write_bytes(tf.extractfile(m).read())
                print("  ", base, (pdir / base).stat().st_size, "bytes")

    print("three.js r128 ...")
    data = get(THREE_URL)
    (VENDOR / "three.min.js").write_bytes(data)
    manifest["three"] = {"version": "r128", "url": THREE_URL, "sha256": hashlib.sha256(data).hexdigest()}

    print("IBM Plex Sans ...")
    fdir = VENDOR / "fonts"
    fdir.mkdir(exist_ok=True)
    out_css = []
    try:
        css = get(FONT_CSS).decode()
        for block in re.findall(r"@font-face\s*\{[^}]*\}", css):
            weight_m = re.search(r"font-weight:\s*(\d+)", block)
            url_m = re.search(r"url\(([^)]+?\.(woff2|woff|ttf))\)", block)
            if not weight_m or not url_m:
                continue
            weight, url, ext = weight_m.group(1), url_m.group(1), url_m.group(2)
            rng_m = re.search(r"unicode-range:\s*([^;]+);", block)
            fmt = {"woff2": "woff2", "woff": "woff", "ttf": "truetype"}[ext]
            name = f"plex-{weight}-{hashlib.sha1(url.encode()).hexdigest()[:8]}.{ext}"
            (fdir / name).write_bytes(get(url))
            rng = f" unicode-range: {rng_m.group(1)};" if rng_m else ""
            out_css.append(f"@font-face {{ font-family: 'IBM Plex Sans'; font-style: normal; font-weight: {weight}; font-display: swap; src: url(fonts/{name}) format('{fmt}');{rng} }}")
    except Exception as e:  # the font is cosmetic: never fail the build over it
        print("  font download failed, the app falls back to the system font:", e)
    if not out_css:
        print("  no font files found in the stylesheet; the app falls back to the system font")
    (VENDOR / "fonts.css").write_text("\n".join(out_css) + "\n")
    manifest["fonts"] = {"family": "IBM Plex Sans", "license": "OFL-1.1", "source": FONT_CSS, "files": len(out_css)}
    (VENDOR / "manifest.json").write_text(json.dumps(manifest, indent=2))
    total = sum(p.stat().st_size for p in VENDOR.rglob("*") if p.is_file())
    print(f"done: {total / 1e6:.1f} MB in {VENDOR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
