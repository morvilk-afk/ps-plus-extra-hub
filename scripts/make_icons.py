#!/usr/bin/env python3
"""Generates original PWA icons (NOT the PlayStation logo): navy-to-blue gradient tile, ring and plus sign."""
from PIL import Image, ImageDraw
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "icons")
os.makedirs(OUT, exist_ok=True)
S = 4  # supersample

def tile(size, maskable=False):
    n = size * S
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    g = Image.new("RGBA", (n, n))
    px = g.load()
    c1, c2 = (91, 200, 255), (0, 80, 200)
    for y in range(n):
        for x in range(n):
            t = (x + y) / (2 * n)
            px[x, y] = tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3)) + (255,)
    mask = Image.new("L", (n, n), 0)
    d = ImageDraw.Draw(mask)
    if maskable:
        d.rectangle([0, 0, n, n], fill=255)  # full bleed; the OS applies its own mask
    else:
        d.rounded_rectangle([0, 0, n - 1, n - 1], radius=int(n * 0.23), fill=255)
    img.paste(g, (0, 0), mask)
    d = ImageDraw.Draw(img)
    cx = cy = n / 2
    k = 0.62 if maskable else 1.0  # keep content inside the maskable safe zone (centre 80%)
    r = n * 0.29 * k
    w = max(2, int(n * 0.022 * k))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(255, 255, 255, 150), width=w)
    arm = n * 0.20 * k
    t = n * 0.075 * k
    d.rounded_rectangle([cx - t, cy - arm, cx + t, cy + arm], radius=t, fill=(255, 255, 255, 255))
    d.rounded_rectangle([cx - arm, cy - t, cx + arm, cy + t], radius=t, fill=(255, 255, 255, 255))
    return img.resize((size, size), Image.LANCZOS)

tile(192).save(os.path.join(OUT, "icon-192.png"))
tile(512).save(os.path.join(OUT, "icon-512.png"))
tile(512, True).save(os.path.join(OUT, "icon-maskable-512.png"))
tile(180, True).save(os.path.join(OUT, "apple-touch-icon.png"))
tile(48).save(os.path.join(OUT, "favicon-48.png"))

svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5BC8FF"/><stop offset="1" stop-color="#0050C8"/></linearGradient></defs><rect width="48" height="48" rx="11" fill="url(#g)"/><circle cx="24" cy="24" r="14" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="2"/><path d="M24 15v18M15 24h18" stroke="#fff" stroke-width="4.5" stroke-linecap="round"/></svg>"""
open(os.path.join(OUT, "favicon.svg"), "w").write(svg)
print("icons written to", os.path.normpath(OUT))
