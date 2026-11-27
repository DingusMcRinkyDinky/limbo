#!/usr/bin/env python3
"""Pack the animtool package for the browser app: app/animtool.zip (loaded by Pyodide)."""
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
PKG = ROOT / "animtool"
OUT = ROOT / "app" / "animtool.zip"


def main():
    OUT.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(OUT, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(PKG.rglob("*")):
            if p.is_dir() or "__pycache__" in p.parts or p.suffix in (".pyc", ".html"):
                continue
            zf.write(p, p.relative_to(ROOT).as_posix())
    print(OUT, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
