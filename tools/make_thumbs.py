#!/usr/bin/env python3
"""Make card thumbnails (480 and 720 px wide) for every original in assets/projects.
Originals are the files without a size suffix, e.g. eldrin.webp. Upload any size; thumbs never exceed 720."""
import re, sys
from pathlib import Path
from PIL import Image
SIZES = (480, 720)
root = Path(__file__).resolve().parent.parent / "assets" / "projects"
skip = re.compile(r"(-\d+|-card\d+|-title(-\d+)?)(-card\d+)*\.webp$|-card\d+")
for src in sorted(root.glob("*.webp")):
    if skip.search(src.name): continue
    im = Image.open(src); im.load()
    for w in SIZES:
        out = src.with_name(f"{src.stem}-card{w}.webp")
        if out.exists() and out.stat().st_mtime >= src.stat().st_mtime: continue
        t = im if im.width <= w else im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
        t.save(out, "WEBP", quality=80, method=6)
        print("made", out.name, t.size, out.stat().st_size)
