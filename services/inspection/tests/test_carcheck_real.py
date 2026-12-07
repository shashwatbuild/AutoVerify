"""The REAL car-check model on real labelled car photos and on things that are not cars. Skipped when the model is not installed on this machine."""
import io
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from app.vision import carcheck

IMAGES = Path(__file__).resolve().parents[3] / "benchmark/external/car-damages/File1/img"
pytestmark = pytest.mark.skipif(not carcheck.model_path().is_file() or not IMAGES.is_dir(), reason="car-check model or labelled photos not installed on this machine")


def jpeg(image):
    buf = io.BytesIO(); image.convert("RGB").save(buf, "JPEG", quality=92); return buf.getvalue()


def test_car_photos_are_recognised_and_the_box_is_a_real_part_of_the_photo():
    files = sorted(IMAGES.glob("*.*"))[:40]
    hits = [carcheck.check(f.read_bytes()) for f in files]
    assert sum(1 for h in hits if h["present"]) >= 36                       # measured on all 814: 98.4%
    for h in hits:
        for box in h["boxes"]:
            assert 0 <= box[0] < box[2] <= 1 and 0 <= box[1] < box[3] <= 1


def test_things_that_are_not_cars_are_not_cars():
    rng = np.random.default_rng(3)
    noise = Image.fromarray(rng.integers(0, 255, (480, 640, 3), dtype=np.uint8))
    gradient = Image.fromarray(np.tile(np.linspace(0, 255, 640, dtype=np.uint8), (480, 1))[:, :, None].repeat(3, axis=2))
    page = Image.new("RGB", (640, 480), (235, 235, 230)); d = ImageDraw.Draw(page)
    for y in range(20, 460, 24): d.line([(30, y), (610, y)], fill=(60, 60, 60), width=3)   # a page of text lines, like a notebook
    for img in (noise, gradient, page, Image.new("RGB", (640, 480), (128, 128, 128))):
        r = carcheck.check(jpeg(img))
        assert r["available"] is True and r["present"] is False and r["boxes"] == []


def test_a_photo_delivered_upside_down_or_sideways_is_turned_upright():
    from app.focus_photos import _stand_upright
    files = [f for f in sorted(IMAGES.glob("*.*"))[:60] if Image.open(f).width > Image.open(f).height][:20]
    fixed = total = 0
    for f in files:
        original = Image.open(f).convert("RGB")
        if carcheck.upright_rotation(jpeg(original)) != 0:
            continue   # not recognised upright to begin with: nothing to compare against
        for delivered_turn in (180, 90, 270):
            delivered = original.rotate(-delivered_turn, expand=True)   # the photo as a phone could deliver it
            payload = {"width": delivered.width, "height": delivered.height, "region": {"x": .05, "y": .15, "w": .9, "h": .55}}
            data, out = _stand_upright(jpeg(delivered), payload)
            total += 1
            fixed += int((out["width"], out["height"]) == original.size and out.get("auto_rotated_deg") == delivered_turn)
    assert total >= 30 and fixed / total >= 0.8, (fixed, total)


def test_an_upright_photo_is_not_touched():
    from app.focus_photos import _stand_upright
    data = jpeg(Image.open(sorted(IMAGES.glob("*.*"))[0]))
    payload = {"width": 1, "height": 1, "region": None}
    assert _stand_upright(data, payload)[1].get("auto_rotated_deg") is None


def test_region_follows_the_turn():
    r = {"x": .1, "y": .2, "w": .3, "h": .5}
    for a in (90, 180, 270):
        back = carcheck.rotate_region(carcheck.rotate_region(r, a), (360 - a) % 360 or 0) if a != 180 else carcheck.rotate_region(carcheck.rotate_region(r, 180), 180)
        assert all(abs(back[k] - r[k]) < 1e-3 for k in "xywh")
