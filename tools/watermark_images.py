#!/usr/bin/env python3
"""Bake a small translucent 'Kherad3D' mark into the bottom-right of project images.
usage: watermark_images.py SRC_DIR OUT_DIR  (uses MAP below)"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
MAP = {
 "Screenshot 2026-12-12 132253.png":"turnaround-front","Screenshot 2026-12-12 132304.png":"turnaround-side","Screenshot 2026-12-12 132314.png":"turnaround-back",
 "Substance (1).png":"texturing-1","Substance (2).png":"texturing-2","Substance (3).png":"texturing-3","PBR Textures.png":"pbr-maps",
 "topology (1).png":"topology-head","topology (2).png":"topology-body","Body rig controller.png":"rig-body","Face rig controller.png":"rig-face"}
FONT = "/usr/share/fonts/opentype/inter/Inter-Medium.otf"
def mark(im, text="Kherad3D"):
    im = im.convert("RGBA"); w, h = im.size
    size = max(11, round(min(w, h) * 0.028)); f = ImageFont.truetype(FONT, size)
    lay = Image.new("RGBA", im.size, (0,0,0,0)); d = ImageDraw.Draw(lay)
    tw = d.textlength(text, font=f); m = round(size*1.1); x, y = w - tw - m, h - size*1.5 - m*0.55
    d.text((x+1, y+1), text, font=f, fill=(0,0,0,70)); d.text((x, y), text, font=f, fill=(255,255,255,150))
    return Image.alpha_composite(im, lay).convert("RGB")
if __name__ == "__main__":
    src, out = Path(sys.argv[1]), Path(sys.argv[2])
    for name, slug in MAP.items():
        im = Image.open(src/name); mark(im).save(out/f"{slug}.webp", quality=88, method=6); print(slug, im.size)
