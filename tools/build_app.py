#!/usr/bin/env python3
"""Pack the limbo package for the browser app: app/limbo.zip (loaded by Pyodide)."""
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
PKG = ROOT / "limbo"
OUT = ROOT / "app" / "limbo.zip"


def main():
    OUT.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(PKG.rglob("*")):
            if p.is_dir() or "__pycache__" in p.parts or p.suffix in (".pyc", ".html"):
                continue
            zf.write(p, p.relative_to(ROOT).as_posix())
    # stamp script/style URLs so browsers never pair a new page with a cached old script
    import hashlib, re
    parts = sorted((ROOT / "app" / "js").glob("*.js"))
    stamp = hashlib.sha1(OUT.read_bytes() + b"".join(p.read_bytes() for p in parts) + (ROOT / "app" / "style.css").read_bytes()).hexdigest()[:10]
    index = ROOT / "app" / "index.html"
    html = index.read_text(encoding="utf-8")
    html = re.sub(r'(href="style\.css)(\?v=[0-9a-f]+)?"', rf'\1?v={stamp}"', html)
    # the parts, in the order of app/js/ORDER.txt (the one list of them), each stamped
    order = (ROOT / "app" / "js" / "ORDER.txt").read_text(encoding="utf-8").split()
    missing = sorted({p.name for p in parts} - set(order)) + sorted(set(order) - {p.name for p in parts})
    assert not missing, f"app/js and ORDER.txt disagree: {missing}"
    tags = "\n".join(f'<script src="js/{f}?v={stamp}"></script>' for f in order)
    html, n = re.subn(r'(<script src="js/[A-Za-z0-9_.-]+\.js(\?v=[0-9a-f]+)?"></script>\n?)+', tags + "\n", html)
    assert n == 1, "the block of part scripts in index.html was not found (or is split in two)"
    html = re.sub(r'<meta name="limbo-build" content="[0-9a-f]*">', f'<meta name="limbo-build" content="{stamp}">', html)
    index.write_text(html, encoding="utf-8")
    print(OUT, OUT.stat().st_size, "bytes; stamp", stamp)


if __name__ == "__main__":
    main()
