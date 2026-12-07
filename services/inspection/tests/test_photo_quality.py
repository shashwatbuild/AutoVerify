"""Server-side photo quality: blocking reasons, usable-with-limitations, and specific retake text. Heuristics only: they never verify the view."""
import hashlib
import io
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from app import focus_photos
from app.focus_photos import assess_photo, model_photo_inputs_detailed, retake_text


def jpeg(array):
    buf = io.BytesIO(); Image.fromarray(array.astype(np.uint8)).save(buf, "JPEG", quality=95); return buf.getvalue()


def noise(mean=128, size=(720, 960), seed=1):
    rng = np.random.default_rng(seed)
    return np.clip(rng.normal(mean, 40, (*size, 3)), 0, 255)


class Store:
    def __init__(self, tmp, blobs):
        self.root = tmp; self.blobs = blobs
        for name, data in blobs.items():
            (tmp / name).write_bytes(data)

    def path(self, key):
        return self.root / key

    def put(self, key, data):
        (self.root / key.replace("/", "_")).write_bytes(data)


def job_for(blobs):
    return {"job_id": "j", "shot_code": "FRONT", "attempt_id": "a", "capture_photos": [
        {"capture_id": name, "key": name, "sha256": hashlib.sha256(data).hexdigest(), "purpose": "overview", "width": 960, "height": 720} for name, data in blobs.items()]}


def run(tmp_path, **images):
    blobs = {name + ".jpg": jpeg(arr) for name, arr in images.items()}
    frames, outcomes = model_photo_inputs_detailed(job_for(blobs), Store(tmp_path, blobs), 0)
    return frames, {o["capture_id"]: o for o in outcomes}


def test_sharp_well_lit_photo_is_usable_without_limits(tmp_path):
    frames, rows = run(tmp_path, good=noise())
    assert len(frames) == 1 and rows["good.jpg"]["status"] == "pending" and "limits" not in rows["good.jpg"]


def test_each_blocking_reason_is_reported(tmp_path):
    frames, rows = run(tmp_path, dark=noise(20), blurry=np.full((720, 960, 3), 128.0), tiny=noise(128, (300, 400)), washed=np.full((720, 960, 3), 250.0) + noise(0, (720, 960)) * 0.01)
    assert frames == []
    assert {k: v["reason"] for k, v in rows.items()} == {"dark.jpg": "TOO_DARK", "blurry.jpg": "TOO_BLURRY", "tiny.jpg": "LOW_RESOLUTION", "washed.jpg": "OVEREXPOSED"}


def test_limitations_are_recorded_but_the_photo_is_still_analysed(tmp_path):
    bright = noise(128); bright[:, :200] = 255          # >15% near-white area
    frames, rows = run(tmp_path, lowlight=noise(62), bright=bright)
    assert len(frames) == 2
    assert "LOW_LIGHT" in rows["lowlight.jpg"]["limits"] and "BRIGHT_AREAS" in rows["bright.jpg"]["limits"]
    assert all(r["status"] == "pending" for r in rows.values())


def test_retake_text_is_specific_and_prefers_the_most_blocking_reason():
    assert "blurry" in retake_text(["TOO_BLURRY"]) and "dark" in retake_text(["TOO_DARK", "TOO_BLURRY"])
    assert "too small" in retake_text(["TOO_DARK", "LOW_RESOLUTION"])
    assert retake_text([]).startswith("A saved photo in this view is unclear")


def test_thresholds_are_pure_and_configurable(monkeypatch):
    q = {"luma": .5, "sharpness": 100, "width": 960, "height": 720, "highlight_fraction": 0}
    assert assess_photo(q, 25, .18) == (None, [])
    monkeypatch.setattr(focus_photos, "MIN_SHORT_SIDE", 800)
    assert assess_photo(q, 25, .18)[0] == "LOW_RESOLUTION"
    monkeypatch.setattr(focus_photos, "MIN_SHORT_SIDE", 320)
    soft = {**q, "width": 640, "height": 480}            # small but usable: analysed with a limitation, not rejected
    assert assess_photo(soft, 25, .18) == (None, ["LOW_RESOLUTION"])
