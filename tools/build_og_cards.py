#!/usr/bin/env python3
"""
build_og_cards.py — the link-preview images for /guide/ pages.

    python3 tools/build_og_cards.py        # writes og/<chain-folder>-<clean|okay|rough|unrated>.jpg

A shared guide link used to preview with the one generic og.png. Now each page points at a card
for its chain and its rating band ("Stewart's Shops — Bathroom rated Clean"), so a text thread
shows what the place is before anyone taps.

WHY BANDS, NOT ONE IMAGE PER PAGE: 47,000 images at ~40 KB is ~1.9 GB — past GitHub Pages' 1 GB
site limit on its own. Chain x 4 bands is ~200 small files, and the exact score is still in the
preview's title and the message text. generate-static-pages.js picks the file; if one is missing
(a new chain before this is re-run) the page falls back to og.png, so nothing breaks.

Re-run after adding a chain or changing a registry colour. Fonts (OFL) are in tools/fonts/.
Needs Pillow:  pip install pillow
"""
import math
import pathlib
import re

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "og"
FONTS = pathlib.Path(__file__).resolve().parent / "fonts"
W, H = 1200, 630
BG = (16, 18, 26)
TEAL = (46, 161, 170)
INK = (238, 240, 243)
MUTED = (150, 158, 170)

# Must match generate-static-pages.js: the folder is the file stem, with two pinned exceptions.
SLUG_PIN = {"bucees": "buc-ees", "pilot": "pilot-flying-j"}
BANDS = {
    "clean":   ("Bathroom rated Clean", 4),
    "okay":    ("Bathroom rated Okay", 3),
    "rough":   ("Bathroom rated Rough", 2),
    "unrated": ("Not rated yet — be the first", 0),
}


def font(name, size, weight):
    f = ImageFont.truetype(str(FONTS / name), size)
    try:
        f.set_variation_by_axes([weight] if name.startswith("Overpass") else [weight, 100])  # Fredoka: [wght, wdth]
    except Exception:
        pass
    return f


def registry():
    """dataVar -> (name, colour, textColour) from CHAIN_REGISTRY in app.js."""
    src = (ROOT / "app.js").read_text()
    out = {}
    for m in re.finditer(r"\{\s*name:\s*([\"'])(.*?)\1,\s*color:\s*'(#[0-9A-Fa-f]{6})',\s*textColor:\s*'(#[0-9A-Fa-f]{6})',\s*dataVar:\s*'(\w+)'", src):
        out[m.group(5)] = (m.group(2), m.group(3), m.group(4))
    return out


def hexrgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def _lum(rgb):
    def ch(c):
        c /= 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(v) for v in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = sorted((_lum(a), _lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def slugify(s):
    s = re.sub(r"[^\w\s-]", "", s.lower()).strip()
    return re.sub(r"-+", "-", re.sub(r"\s+", "-", s))[:80]


def chains():
    reg = registry()
    seen = {}
    for f in sorted(ROOT.glob("*-locations.js")):
        head = f.read_text(errors="ignore")[:4000]
        m = re.search(r"window\.([A-Za-z_$][\w$]*)\s*=", head)
        if not m or m.group(1) not in reg:
            continue
        stem = f.name[: -len("-locations.js")]
        folder = slugify(SLUG_PIN.get(stem, stem))
        seen[folder] = reg[m.group(1)]
    # Only chains that actually have guide pages (the nationwide public-restroom region files
    # have no addresses, so no pages) — a card nobody links to is wasted repo space.
    guide = ROOT / "guide"
    if guide.is_dir():
        seen = {k: v for k, v in seen.items() if (guide / k).is_dir()}
    return seen


# The brand mark, cut from the existing og.png so the cards match it exactly.
BASE = Image.open(ROOT / "og.png").convert("RGB")
PIN = BASE.crop((200, 190, 380, 430))
WORD = BASE.crop((505, 235, 960, 465))


def fit(draw, text, fnt_name, max_w, start, weight):
    size = start
    while size > 30:
        f = font(fnt_name, size, weight)
        if draw.textlength(text, font=f) <= max_w:
            return f
        size -= 4
    return font(fnt_name, size, weight)


def card(name, colour, text_colour, band):
    label, stars = BANDS[band]
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    # Brand strip, top left. Pasted through a brightness mask so only the mark itself lands —
    # og.png's background gradient would otherwise show as a box around it.
    for crop, size, at in ((PIN, (72, 96), (64, 52)), (WORD, (228, 115), (148, 42))):
        piece = crop.resize(size, Image.LANCZOS)
        mask = piece.convert("L").point(lambda v: 0 if v < 34 else min(255, (v - 34) * 4))
        img.paste(piece, at, mask)

    # Chain plaque: restrained brand colour, white name — the same treatment as the app's pins.
    x0, y0, x1, y1 = 64, 210, W - 64, 380
    d.rounded_rectangle((x0, y0, x1, y1), radius=28, fill=hexrgb(colour))
    # The registry's text colour is tuned for small pins; on a big plaque white on a light brand
    # colour (Cumberland Farms green) is unreadable. Switch to near-black below 4.5:1.
    if contrast(hexrgb(text_colour), hexrgb(colour)) < 4.5 and contrast((17, 17, 17), hexrgb(colour)) > contrast(hexrgb(text_colour), hexrgb(colour)):
        text_colour = "#111111"
    f = fit(d, name, "Fredoka.ttf", x1 - x0 - 96, 104, 650)
    tw = d.textlength(name, font=f)
    asc, desc = f.getmetrics()
    d.text(((x0 + x1 - tw) / 2, (y0 + y1) / 2 - (asc + desc) / 2 + 4), name, font=f, fill=hexrgb(text_colour))

    # Rating line. Stars are drawn, not typed, so they render the same in any font.
    lf = font("Overpass.ttf", 58, 800)
    ly = 438
    if stars:
        sx = 64
        for i in range(5):
            cx, cy, r = sx + i * 64 + 26, ly + 34, 26
            pts = []
            for k in range(10):
                rr = r if k % 2 == 0 else r * 0.45
                a = -math.pi / 2 + k * math.pi / 5
                pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
            d.polygon(pts, fill=TEAL if i < stars else (52, 60, 74))
        d.text((sx + 5 * 64 + 28, ly), label, font=lf, fill=INK)
    else:
        d.text((64, ly), label, font=lf, fill=INK)

    sf = font("Overpass.ttf", 30, 600)
    d.text((64, 548), "Community bathroom ratings   \u00b7   bathroomreport.app", font=sf, fill=MUTED)
    d.rectangle((0, H - 10, W, H), fill=TEAL)
    return img


def main():
    OUT.mkdir(exist_ok=True)
    all_chains = chains()
    keep = set()
    for folder, (name, colour, text_colour) in sorted(all_chains.items()):
        for band in BANDS:
            # JPEG: a quarter the size of PNG for this artwork, and every preview client takes it.
            p = OUT / f"{folder}-{band}.jpg"
            card(name, colour, text_colour, band).save(p, quality=86, optimize=True, progressive=True)
            keep.add(p.name)
    for p in list(OUT.glob("*.png")) + list(OUT.glob("*.jpg")):
        if p.name not in keep:
            p.unlink()
    total = sum(p.stat().st_size for p in OUT.glob("*.jpg"))
    print(f"{len(keep)} cards for {len(all_chains)} chain folders, {total / 1048576:.1f} MB")


if __name__ == "__main__":
    main()
