"""Synthetic media for rehearsals. Everything here is SYNTHETIC: a test pattern video and drawn plates. No real car or person."""
from __future__ import annotations

import io
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "inspection"))
from app.media import FFMPEG  # noqa: E402
from PIL import Image, ImageDraw, ImageFont  # noqa: E402


def make_clip(path: Path, seconds: int = 60) -> Path:
    if not path.exists():
        subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", f"testsrc2=duration={seconds}:size=320x240:rate=5", "-pix_fmt", "yuv420p", str(path)], check=True)
    return path


def frame_png(clip: Path, ms: int) -> bytes:
    return subprocess.run([FFMPEG, "-v", "error", "-ss", f"{ms / 1000:.3f}", "-i", str(clip), "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"],
                          capture_output=True, check=True).stdout


def _font(size):
    for f in ("/System/Library/Fonts/Supplemental/Arial Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default(size)


def text_png(text: str, w=1280, h=720) -> bytes:
    im = Image.new("RGB", (w, h), (90, 110, 120))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((300, 300, 980, 420), 12, fill=(245, 245, 245), outline=(20, 20, 20), width=5)
    d.text((330, 318), text, font=_font(78), fill=(10, 10, 10))
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


def blank_png() -> bytes:
    b = io.BytesIO()
    Image.linear_gradient("L").resize((1280, 720)).convert("RGB").save(b, "PNG")
    return b.getvalue()
