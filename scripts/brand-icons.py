#!/usr/bin/env python3
"""Regenerate every CoreGuard brand raster from the committed shield.

Source of truth: public/assets/brand/shield.png (the official transparent
3D shield mark, 512x512) and public/assets/brand/banner-dark.png (the
official dark lockup banner). Outputs land next to the sources so the
site never depends on an external asset host at runtime.

Requires Pillow:  pip install pillow
Run:              python3 scripts/brand-icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "public" / "assets" / "brand"
DEEP = (11, 15, 20, 255)  # Deep Core #0B0F14


def fit(mark: Image.Image, box: int, fill_ratio: float) -> Image.Image:
    """Mark centered in a Deep Core square, occupying fill_ratio of the box."""
    inner = max(1, round(box * fill_ratio))
    resized = mark.resize((inner, inner), Image.LANCZOS)
    canvas = Image.new("RGBA", (box, box), DEEP)
    canvas.alpha_composite(resized, ((box - inner) // 2, (box - inner) // 2))
    return canvas


def rounded_app_icon(size: int, radius_ratio: float = 0.22) -> Image.Image:
    base = fit(SHIELD, size, 0.80)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=round(size * radius_ratio), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(base, (0, 0), mask)
    return out


SHIELD = Image.open(BRAND / "shield.png").convert("RGBA")

# Transparent size ramp (brand page + downloads).
for size in (16, 32, 48, 64, 128, 256):
    SHIELD.resize((size, size), Image.LANCZOS).save(BRAND / f"shield-{size}.png")

# Browser tab favicons: transparent mark reads cleanest at 16/32px.
SHIELD.resize((32, 32), Image.LANCZOS).save(BRAND / "favicon-32.png")
SHIELD.resize((16, 16), Image.LANCZOS).save(BRAND / "favicon-16.png")
ico_sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
SHIELD.resize((256, 256), Image.LANCZOS).save(BRAND / "favicon.ico", format="ICO", sizes=ico_sizes)

# Apple touch + PWA icons: full-bleed Deep Core, mark in the safe zone.
fit(SHIELD, 180, 0.80).save(BRAND / "apple-touch-icon.png")
fit(SHIELD, 192, 0.80).save(BRAND / "icon-192.png")
fit(SHIELD, 512, 0.80).save(BRAND / "icon-512.png")
# Maskable: extra padding so platform masks never crop the shield point.
fit(SHIELD, 512, 0.68).save(BRAND / "maskable-512.png")
rounded_app_icon(512).save(BRAND / "appicon-512.png")
rounded_app_icon(256).save(BRAND / "appicon-256.png")
rounded_app_icon(128).save(BRAND / "appicon-128.png")

# Social card 1200x630: official dark banner on a Deep Core canvas, padded
# with the banner's own corner color so the seam is invisible.
banner = Image.open(BRAND / "banner-dark.png").convert("RGB")
corner = banner.getpixel((4, 4))
canvas = Image.new("RGB", (1200, 630), corner)
scaled = banner.copy()
scaled.thumbnail((1200, 630), Image.LANCZOS)
canvas.paste(scaled, ((1200 - scaled.width) // 2, (630 - scaled.height) // 2))
canvas.save(BRAND / "og-cover.png")

print("brand assets regenerated in", BRAND)
