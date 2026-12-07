"""Is there a car in this photo? Checked BEFORE any damage is reported.

The damage detector only answers "if this is a car, what looks damaged": it will happily mark a notebook as a broken lamp. So a small COCO detector
(Ultralytics YOLO11n, car / bus / truck classes) decides first. No vehicle means the photo is returned for a retake and no damage finding is shown for it.
Damage boxes whose centre lies outside the vehicle are dropped (walls, hands, background). Advisory limits: a close-up of one panel may not read as a car,
and a picture of a car on a screen may. When the model is not installed the check reports "unavailable" and the report says so: it never claims a car was seen.
"""
from __future__ import annotations

import hashlib
import io
import os
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from ..storage import data_dir

VEHICLE_CLASSES = (2, 5, 7)   # COCO: car, bus, truck
MIN_SCORE = float(os.environ.get("PS03_CARCHECK_MIN_SCORE", "0.25"))
MIN_AREA = float(os.environ.get("PS03_CARCHECK_MIN_AREA", "0.04"))   # share of the photo the vehicle must cover
PAD = 0.08                                                            # damage boxes may sit this far outside the vehicle box (mirrors, bumper edges)
SIZE = 640


def model_path() -> Path:
    override = os.environ.get("PS03_CARCHECK_MODEL")
    if override:
        return Path(override)
    local = data_dir() / "models" / "carcheck-yolo11n.onnx"
    if not local.is_file() and os.environ.get("PS03_ENV") == "dev":
        from ..config import repo_root
        return repo_root() / "services/inspection/var/models/carcheck-yolo11n.onnx"
    return local


def _expected_sha(path: Path) -> str | None:
    side = Path(str(path) + ".sha256")
    if side.is_file():
        parts = side.read_text().split()
        if parts and len(parts[0]) == 64:
            return parts[0].lower()
    return None


@lru_cache(maxsize=1)
def _session(path: Path):
    import onnxruntime as ort
    expected = _expected_sha(path)
    with path.open("rb") as f:
        if not expected or hashlib.file_digest(f, "sha256").hexdigest() != expected:
            raise ValueError("car-check model checksum mismatch or missing sidecar")
    options = ort.SessionOptions(); options.intra_op_num_threads = 2; options.inter_op_num_threads = 1
    return ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])


def available() -> bool:
    try:
        path = model_path()
        return path.is_file() and _session(path.resolve()) is not None
    except Exception:
        return False


def status() -> dict:
    path = model_path()
    out = {"model": "ultralytics yolo11n (COCO) car check", "installed": path.is_file(), "min_score": MIN_SCORE, "min_area": MIN_AREA}
    out["ready"] = available() if out["installed"] else False
    return out


def _letterbox(image: Image.Image):
    scale = SIZE / max(image.size)
    w, h = (max(1, round(n * scale)) for n in image.size)
    left, top = (SIZE - w) // 2, (SIZE - h) // 2
    square = Image.new("RGB", (SIZE, SIZE), (114, 114, 114))
    square.paste(image.resize((w, h), Image.Resampling.BILINEAR), (left, top))
    return np.asarray(square, dtype=np.float32).transpose(2, 0, 1)[None] / 255.0, (left, top, w, h)


def _iou(a, b) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1])); i = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i
    return i / u if u > 0 else 0.0


def decode(output: np.ndarray, content: tuple[int, int, int, int]) -> list[dict]:
    """YOLO11 COCO head [1, 84, 8400] -> vehicle boxes as fractions of the original photo, strongest first, overlaps merged."""
    rows = output[0].T
    scores = rows[:, 4:][:, list(VEHICLE_CLASSES)].max(axis=1)
    keep = np.flatnonzero(np.isfinite(rows).all(axis=1) & (scores >= MIN_SCORE))
    left, top, w, h = content
    found: list[dict] = []
    for i in keep[np.argsort(-scores[keep])][:50]:
        cx, cy, bw, bh = (float(v) for v in rows[i, :4])
        box = [max(0.0, (cx - bw / 2 - left) / w), max(0.0, (cy - bh / 2 - top) / h), min(1.0, (cx + bw / 2 - left) / w), min(1.0, (cy + bh / 2 - top) / h)]
        if box[2] <= box[0] or box[3] <= box[1] or any(_iou(box, f["box"]) > 0.5 for f in found):
            continue
        found.append({"box": [round(float(v), 4) for v in box], "score": round(float(scores[i]), 3), "area": round(float((box[2] - box[0]) * (box[3] - box[1])), 4)})
    return found[:5]


def check(data: bytes) -> dict:
    """{'available', 'present', 'score', 'area', 'boxes'}. Never raises: a failed check is reported as unavailable, not as 'car found'."""
    out = {"available": False, "present": None, "score": None, "area": None, "boxes": []}
    try:
        path = model_path()
        if not path.is_file():
            return out
        session = _session(path.resolve())
        with Image.open(io.BytesIO(data)) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
        tensor, content = _letterbox(image)
        found = decode(session.run(None, {session.get_inputs()[0].name: tensor})[0], content)
    except Exception:
        return out
    big = [f for f in found if f["area"] >= MIN_AREA]
    out.update(available=True, present=bool(big), boxes=[f["box"] for f in big], score=big[0]["score"] if big else None, area=big[0]["area"] if big else None)
    return out


ROTATE_MIN_SCORE = 0.35   # a turned copy must show a car at least this clearly...
ROTATE_MIN_GAIN = 0.10    # ...and clearly better than the photo as delivered, otherwise the photo is left alone
UPRIGHT_ENOUGH = 0.85     # a car already found this clearly is not tested again


def upright_rotation(data: bytes) -> int:
    """Degrees counter-clockwise (0, 90, 180, 270) that make the car stand upright, judged by where the car detector is most sure.
    0 when the model is missing, the photo already shows a car clearly, or no turned copy is clearly better. A heuristic, not a guarantee."""
    def score(img: Image.Image) -> float:
        buf = io.BytesIO(); img.save(buf, "JPEG", quality=90)
        r = check(buf.getvalue())
        return float(r["score"] or 0) if r["available"] and r["present"] else 0.0
    try:
        with Image.open(io.BytesIO(data)) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
        base = score(image)
        if base >= UPRIGHT_ENOUGH or not available():
            return 0
        scores = {angle: score(image.rotate(angle, expand=True)) for angle in (90, 180, 270)}
        angle = max(scores, key=scores.get)
        return angle if scores[angle] >= ROTATE_MIN_SCORE and scores[angle] - base >= ROTATE_MIN_GAIN else 0
    except Exception:
        return 0


def rotate_region(region: dict | None, angle: int) -> dict | None:
    """The same area of the picture after turning it `angle` degrees counter-clockwise (fractions of the photo)."""
    if not isinstance(region, dict) or not all(isinstance(region.get(k), (int, float)) for k in "xywh"):
        return region
    x, y, w, h = (float(region[k]) for k in "xywh")
    if angle == 90: x, y, w, h = y, 1 - x - w, h, w
    elif angle == 180: x, y = 1 - x - w, 1 - y - h
    elif angle == 270: x, y, w, h = 1 - y - h, x, h, w
    return {"x": round(x, 4), "y": round(y, 4), "w": round(w, 4), "h": round(h, 4)}


def union(boxes: list[list[float]]) -> list[float] | None:
    return [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)] if boxes else None


def inside(bbox, boxes: list[list[float]]) -> bool:
    """Is the centre of a damage box (x, y, w, h fractions) within the vehicle, allowing PAD? No vehicle box means no filtering is possible: keep it."""
    u = union(boxes)
    if not u:
        return True
    cx, cy = bbox.x + bbox.w / 2, bbox.y + bbox.h / 2
    w, h = u[2] - u[0], u[3] - u[1]
    return u[0] - PAD * w <= cx <= u[2] + PAD * w and u[1] - PAD * h <= cy <= u[3] + PAD * h
