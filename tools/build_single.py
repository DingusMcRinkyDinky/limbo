#!/usr/bin/env python3
"""Build dist/limbo.html: one self-contained file that runs from a double-click.

Everything the app needs is embedded (Pyodide WebAssembly and standard library,
the limbo package, three.js, the font, bundled avatars). A small shim answers
Pyodide's fetch() calls from memory, because browsers refuse fetch() on file://.

    .venv/bin/python tools/build_app.py && .venv/bin/python tools/build_single.py
"""
import base64
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "app"
VENDOR = APP / "vendor"
OUT = ROOT / "dist" / "limbo.html"


def b64(p: pathlib.Path) -> str:
    return base64.b64encode(p.read_bytes()).decode("ascii")


def script_safe(js: str) -> str:
    return js.replace("</script", "<\\/script")


def main() -> int:
    for needed in (VENDOR / "pyodide" / "pyodide.asm.wasm", APP / "limbo.zip"):
        if not needed.exists():
            print(f"missing {needed}: run tools/fetch_vendor.py and tools/build_app.py first", file=sys.stderr)
            return 1
    html = (APP / "index.html").read_text(encoding="utf-8")
    css = (APP / "style.css").read_text(encoding="utf-8")
    fonts_css = (VENDOR / "fonts.css").read_text(encoding="utf-8")
    fonts_css = re.sub(r"url\(fonts/([^)]+)\)", lambda m: f"url(data:font/woff2;base64,{b64(VENDOR / 'fonts' / m.group(1))})", fonts_css)

    # files served to fetch() from memory: name -> (bytes, content type)
    embeds: dict[str, tuple[pathlib.Path, str]] = {
        "pyodide.asm.wasm": (VENDOR / "pyodide" / "pyodide.asm.wasm", "application/wasm"),
        "python_stdlib.zip": (VENDOR / "pyodide" / "python_stdlib.zip", "application/zip"),
        "pyodide-lock.json": (VENDOR / "pyodide" / "pyodide-lock.json", "application/json"),
        "limbo.zip": (APP / "limbo.zip", "application/zip"),
        "avatars/index.json": (APP / "avatars" / "index.json", "application/json"),
    }
    for a in json.loads((APP / "avatars" / "index.json").read_text()):
        embeds["avatars/" + a["file"]] = (APP / "avatars" / a["file"], "application/octet-stream")

    blob_tags = []
    manifest = {}
    for i, (name, (path, ctype)) in enumerate(embeds.items()):
        tag_id = f"blob{i}"
        manifest[name] = {"id": tag_id, "type": ctype, "size": path.stat().st_size}
        blob_tags.append(f'<script type="text/plain" id="{tag_id}">{b64(path)}</script>')

    shim = """
<script>
(function () {
  // Pyodide and the app load their files with fetch(); from a file:// page that is
  // forbidden, so answer those requests from the embedded copies instead.
  const M = __MANIFEST__;
  const cache = {};
  function bytesFor(name) {
    if (cache[name]) return cache[name];
    const b64 = document.getElementById(M[name].id).textContent;
    const bin = atob(b64); const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    document.getElementById(M[name].id).textContent = '';
    return (cache[name] = out);
  }
  const realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const path = url.split('?')[0].split('#')[0];
    let best = null;
    for (const name of Object.keys(M)) if (path.endsWith(name) && (!best || name.length > best.length)) best = name;
    if (best) return Promise.resolve(new Response(bytesFor(best), { status: 200, headers: { 'Content-Type': M[best].type } }));
    if (realFetch) return realFetch(input, init);
    return Promise.reject(new Error('no network in the single-file build: ' + url));
  };
  window.__ANIMTOOL_SINGLE_FILE = true;
})();
</script>
""".replace("__MANIFEST__", json.dumps(manifest))

    three_js = script_safe((VENDOR / "three.min.js").read_text(encoding="utf-8"))
    asm_js = script_safe((VENDOR / "pyodide" / "pyodide.asm.js").read_text(encoding="utf-8"))
    pyodide_js = script_safe((VENDOR / "pyodide" / "pyodide.js").read_text(encoding="utf-8"))
    order = (APP / "js" / "ORDER.txt").read_text(encoding="utf-8").split()
    app_js = "\n".join(script_safe((APP / "js" / f).read_text(encoding="utf-8")) for f in order)

    html, n = re.subn(r'<link rel="stylesheet" href="vendor/fonts\.css">\n<link rel="stylesheet" href="style\.css(\?v=[0-9a-f]+)?">',
                      lambda m: f"<style>\n{fonts_css}\n{css}\n</style>", html)
    assert n == 1, "stylesheet links not found"   # (a lambda: the CSS must not be read as a pattern)
    html, n = re.subn(r'<script src="js/[A-Za-z0-9_.-]+\.js(\?v=[0-9a-f]+)?"></script>\n?', '', html)
    assert n == len(order), f"index.html loads {n} parts, ORDER.txt lists {len(order)}"
    html = html.replace('<script src="vendor/three.min.js"></script>\n',
                        "\n".join(blob_tags) + shim
                        + f"<script>{three_js}</script>\n<script>{asm_js}</script>\n<script>{pyodide_js}</script>\n<script>{app_js}</script>")
    assert 'href="vendor/' not in html and 'src="vendor/' not in html, "unresolved vendor reference"
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(html, encoding="utf-8")
    print(OUT, f"{OUT.stat().st_size / 1e6:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
