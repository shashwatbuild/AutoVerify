import os
import subprocess
import tempfile
from pathlib import Path

import pytest

# Isolated private storage and fixed dev secrets for every test run.
_tmp = tempfile.mkdtemp(prefix="ps03-test-")
os.environ["PS03_DATA_DIR"] = _tmp
os.environ["PS03_ENV"] = "test"
os.environ["PS03_SIGNING_SECRET"] = "test-signing-secret-not-real"
os.environ["PS03_REVIEWER_TOKEN"] = "test-reviewer-token-not-real"
os.environ["PS03_FRAUD_TOKEN"] = "test-fraud-token-not-real"
os.environ["PS03_INSURER_KEY"] = "test-insurer-key-not-real"
os.environ["PS03_WEBHOOK_SECRET"] = "test-webhook-secret-not-real"
os.environ["PS03_SIDE_CHECK"] = "0"   # the synthetic test clip is one static scene; dedicated tests switch this on
os.environ["PS03_VISION_PROVIDER"] = "fixture"
os.environ.pop("GEMINI_API_KEY", None)


@pytest.fixture(scope="session")
def clip(tmp_path_factory):
    """A real decodable 60 s clip with a running time counter, so frames at different times differ."""
    from app.media import FFMPEG
    d = tmp_path_factory.mktemp("clip")
    mp4 = d / "walk.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "testsrc2=duration=60:size=320x240:rate=5",
                    "-pix_fmt", "yuv420p", str(mp4)], check=True)
    return mp4


def frame_png(clip: Path, ms: int) -> bytes:
    from app.media import FFMPEG
    return subprocess.run([FFMPEG, "-v", "error", "-ss", f"{ms / 1000:.3f}", "-i", str(clip), "-frames:v", "1",
                           "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True, check=True).stdout


def _font(size):
    from PIL import ImageFont
    for f in ("/System/Library/Fonts/Supplemental/Arial Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default(size)


def text_png(text, w=1280, h=720, size=78, variant=0) -> bytes:
    """A sharp synthetic plate/chassis still. Synthetic: it only exercises the OCR pipeline."""
    import io
    from PIL import Image, ImageDraw
    im = Image.new("RGB", (w, h), (90, 110, 120))
    d = ImageDraw.Draw(im)
    if variant:   # distinct scenery above and below the plate, so two different shots do not look alike
        import random
        rnd = random.Random(variant)
        for _ in range(14):
            y = rnd.choice([rnd.randint(0, 220), rnd.randint(470, 640)])
            x = rnd.randint(0, w - 160)
            d.rectangle((x, y, x + rnd.randint(40, 160), y + rnd.randint(20, 80)), fill=tuple(rnd.randint(30, 220) for _ in range(3)))
    d.rounded_rectangle((300, 300, 980, 420), 12, fill=(245, 245, 245), outline=(20, 20, 20), width=5)
    d.text((330, 318), text, font=_font(size), fill=(10, 10, 10))
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


def blank_png() -> bytes:
    """A soft, text-free image: an unreadable ID shot."""
    import io
    from PIL import Image
    b = io.BytesIO()
    Image.linear_gradient("L").resize((1280, 720)).convert("RGB").save(b, "PNG")
    return b.getvalue()


def scene_png(moire=False, bezel=False, seed=1) -> bytes:
    """A synthetic car-like scene, optionally with a periodic interference pattern and/or a dark screen bezel."""
    import io
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter
    rng = np.random.default_rng(seed)
    im = Image.new("RGB", (640, 480), (120, 140, 160))
    d = ImageDraw.Draw(im)
    d.rectangle((60, 200, 580, 380), fill=(200, 200, 205)); d.ellipse((100, 330, 200, 430), fill=(30, 30, 30))
    d.polygon([(150, 200), (230, 140), (430, 140), (510, 200)], fill=(170, 175, 185))
    a = np.asarray(im.filter(ImageFilter.GaussianBlur(1.2)).convert("L"), dtype=float) + rng.normal(0, 3, (480, 640))
    if moire:
        y, x = np.indices(a.shape)
        a = a + 30 * np.sin(2 * np.pi * (x * 0.7 + y * 0.7) / 3.0) * np.sin(2 * np.pi * (x - y) / 3.3)
    if bezel:
        a[:40, :] = 8; a[-40:, :] = 8; a[:, :40] = 8; a[:, -40:] = 8
    b = io.BytesIO()
    Image.fromarray(np.clip(a, 0, 255).astype("uint8")).convert("RGB").save(b, "PNG")
    return b.getvalue()


@pytest.fixture(scope="session")
def live_webm(tmp_path_factory):
    """A WebM written like browser MediaRecorder output: no duration, no seek index (ffmpeg -live 1)."""
    from app.media import FFMPEG
    p = tmp_path_factory.mktemp("live") / "live.webm"
    subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "testsrc2=duration=60:size=320x240:rate=5", "-c:v", "libvpx", "-f", "webm", "-live", "1", str(p)], check=True)
    return p
