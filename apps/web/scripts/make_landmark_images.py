"""Writes test photos with known landmarks into apps/web/public/test/ (not committed): coloured corner squares, a centre cross and one blue box
at the /report-demo FRONT finding (x .2, y .52, w .34, h .22). Open  /report-demo?img=/test/portrait.jpg  and compare the app's marker with the blue box.
Run from apps/web:  python3 scripts/make_landmark_images.py   (needs Pillow)"""
from pathlib import Path
from PIL import Image, ImageDraw
out = Path("public/test"); out.mkdir(parents=True, exist_ok=True)
def make(name, w, h):
    im = Image.new("RGB", (w, h), (225, 230, 238)); d = ImageDraw.Draw(im)
    for gx in range(0, w, w // 10): d.line([(gx, 0), (gx, h)], fill=(190, 198, 210), width=1)
    for gy in range(0, h, h // 10): d.line([(0, gy), (w, gy)], fill=(190, 198, 210), width=1)
    s = max(24, min(w, h) // 8)
    for (x, y, c) in ((0, 0, (220, 40, 40)), (w - s, 0, (40, 170, 70)), (0, h - s, (40, 80, 220)), (w - s, h - s, (230, 190, 20))): d.rectangle([x, y, x + s - 1, y + s - 1], fill=c)
    d.line([(w // 2 - s, h // 2), (w // 2 + s, h // 2)], fill=(0, 0, 0), width=3); d.line([(w // 2, h // 2 - s), (w // 2, h // 2 + s)], fill=(0, 0, 0), width=3)
    bx, by, bw, bh = .2, .52, .34, .22
    d.rectangle([w * bx, h * by, w * (bx + bw), h * (by + bh)], outline=(0, 90, 255), width=max(3, min(w, h) // 150))
    d.text((s + 6, s + 6), f"{name} {w}x{h}", fill=(0, 0, 0)); im.save(out / f"{name}.jpg", quality=92)
for n, w, h in (("portrait", 900, 1200), ("landscape", 1200, 900), ("square", 1000, 1000), ("strip", 1500, 500), ("wide-16x9", 1600, 900)): make(n, w, h)
