"""Local PanelPilot research checkpoint. It returns boxes, not coverage or policy decisions."""
from __future__ import annotations

import hashlib
import io
import logging
import os
import time
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from ..schemas import BBox, EvidenceRef, PanelPilotAnalysis, PanelPilotDetection
from ..storage import data_dir
from .base import FrameInput, PANELS_BY_SHOT

MODEL_ID = "ReverendBayes/YOLO11m-Car-Damage-Detector (trained.pt, ONNX export)"
SHA256 = "dfcf351173f13307906ab40d45f8df45c3fc4acc8f8dc8e4f8c91885bac80c81"
# An ONNX exported at build time is not byte-identical twice (the exporter writes a timestamp), so a deployed image records the hash of
# ITS export in a sidecar file. Trust comes from the pinned trained.pt SHA-256 checked before export (infra/download_damage_model.py).


def expected_sha256() -> str:
    for sidecar in (os.environ.get("PS03_PANELPILOT_SHA256_FILE"), str(model_path()) + ".sha256"):   # explicit file first, then the one next to the model
        if sidecar and Path(sidecar).is_file():
            parts = Path(sidecar).read_text().split()
            value = parts[0].lower() if parts else ""
            if len(value) == 64 and all(c in "0123456789abcdef" for c in value):
                return value
    return SHA256
CLASSES = ("dent", "scratch", "crack", "shattered_glass", "broken_lamp", "flat_tire")
INPUT_SIZE = 640
CONFIDENCE = 0.70  # a high bar: only damage the model is quite sure about is shown. Not calibrated on our phone captures; a higher bar means fewer false marks but also more missed damage.
NMS_IOU = 0.45
# Optional recall mode, off by default so the live behaviour does not change.
#   PS03_PANELPILOT_MODE=tiled  also scans four overlapping tiles (each ~60% of the photo) so thin scratches get more pixels
#   PS03_PANELPILOT_CONF=0.10   lowers the bar; more boxes, more false alarms (review stays the safety net)
#   PS03_PANELPILOT_FLIP=1      also scans mirrored crops (about 2x slower)
#   PS03_PANELPILOT_ENHANCE=gamma|clahe|clean   also scans a corrected copy (extra pass; the original is never replaced). gamma/clahe: no benefit. clean (multi-stage, only for
#                                         dull, dark or noisy photos): small gain on those, none on normal photos, see vision/enhance.py. Off by default.
#   PS03_PANELPILOT_MERGE_IOS=0.6         tiled mode: a same-class box that is >= this share inside a higher-scoring one is the same damage seen by two tiles and is dropped
#                                         (0 turns it off). Chosen on the dev split because tiles otherwise produce double boxes on one scratch.
TILE_FRACTION = 0.6
HIGH_CLASS_MIN = float(os.environ.get("PS03_PANELPILOT_HIGH_CLASS_MIN", "0.5"))
CLASS_FLOOR = np.array([0.0, 0.0, 0.0, HIGH_CLASS_MIN, HIGH_CLASS_MIN, HIGH_CLASS_MIN], dtype=np.float32)   # dent, scratch, crack, shattered_glass, broken_lamp, flat_tire
LOG = logging.getLogger(__name__)


def model_path() -> Path:
    override = os.environ.get("PS03_PANELPILOT_MODEL")
    if override:
        return Path(override)
    local = data_dir() / "models" / "panelpilot-yolo11m.onnx"
    if not local.is_file() and os.environ.get("PS03_ENV") == "dev":
        from ..config import repo_root
        return repo_root() / "services/inspection/var/models/panelpilot-yolo11m.onnx"
    return local


@lru_cache(maxsize=1)
def _session(path: Path):
    import onnxruntime as ort

    with path.open("rb") as model:
        if hashlib.file_digest(model, "sha256").hexdigest() != expected_sha256():
            raise ValueError("PanelPilot checkpoint checksum mismatch")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    return ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])


def mode() -> str:
    return "tiled" if os.environ.get("PS03_PANELPILOT_MODE", "").lower() == "tiled" else "full"


def confidence() -> float:
    try:
        value = float(os.environ.get("PS03_PANELPILOT_CONF", CONFIDENCE))
    except ValueError:
        return CONFIDENCE
    return value if 0.01 <= value <= 0.99 else CONFIDENCE


def enhance_mode() -> str:
    value = os.environ.get("PS03_PANELPILOT_ENHANCE", "").lower()
    return value if value in ("gamma", "clahe", "clean") else ""


def _open_rgb(data: bytes) -> Image.Image:
    """Decode to RGB in the orientation the user sees (EXIF rotation applied). Camera captures from the app are already upright."""
    with Image.open(io.BytesIO(data)) as source:
        return ImageOps.exif_transpose(source).convert("RGB")


def _image_tensor(data: bytes) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    return _pil_tensor(_open_rgb(data))


def config() -> dict:
    """Everything that changes what the detector sees or keeps, recorded with every result so an experiment can be reproduced."""
    return {"mode": mode(), "confidence": confidence(), "flip": os.environ.get("PS03_PANELPILOT_FLIP") == "1", "enhance": enhance_mode() or None,
            "tile_fraction": TILE_FRACTION if mode() == "tiled" else None, "nms_iou": NMS_IOU, "merge_ios": merge_ios() or None, "input_size": INPUT_SIZE,
            "preprocess": "exif_transpose, RGB, letterbox 640 (bilinear, pad 114), /255", "max_detections": 20}


def _pil_tensor(image: Image.Image) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    scale = INPUT_SIZE / max(image.size)
    width, height = (max(1, round(length * scale)) for length in image.size)
    left, top = (INPUT_SIZE - width) // 2, (INPUT_SIZE - height) // 2
    square = Image.new("RGB", (INPUT_SIZE, INPUT_SIZE), (114, 114, 114))
    square.paste(image.resize((width, height), Image.Resampling.BILINEAR), (left, top))
    pixels = np.asarray(square, dtype=np.float32).transpose(2, 0, 1)[None] / 255.0
    return pixels, (left, top, width, height)


def _ios(box: np.ndarray, boxes: np.ndarray) -> np.ndarray:
    """Intersection over the SMALLER box: 1.0 when one box sits fully inside the other."""
    overlap = (np.minimum(box[2:], boxes[:, 2:]) - np.maximum(box[:2], boxes[:, :2])).clip(0)
    smaller = np.minimum((box[2:] - box[:2]).prod(), (boxes[:, 2:] - boxes[:, :2]).prod(axis=1))
    return overlap.prod(axis=1) / np.maximum(smaller, 1e-12)


def merge_ios() -> float:
    if mode() != "tiled":
        return 0.0
    try:
        return float(os.environ.get("PS03_PANELPILOT_MERGE_IOS", "0.6"))
    except ValueError:
        return 0.6


def _iou(box: np.ndarray, boxes: np.ndarray) -> np.ndarray:
    overlap = (np.minimum(box[2:], boxes[:, 2:]) - np.maximum(box[:2], boxes[:, :2])).clip(0)
    intersection = overlap.prod(axis=1)
    area = (box[2:] - box[:2]).prod()
    other_area = (boxes[:, 2:] - boxes[:, :2]).prod(axis=1)
    return intersection / (area + other_area - intersection)


def _raw(output: np.ndarray, content: tuple[int, int, int, int], conf: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Candidate boxes above `conf`, as (class index, score, [x1, y1, x2, y2] in 0..1 of the image that was fed in)."""
    if output.shape != (1, 4 + len(CLASSES), 8400):
        raise ValueError("Unexpected PanelPilot output shape")
    rows = output[0].T
    classes = rows[:, 4:].argmax(axis=1)
    scores = rows[:, 4:].max(axis=1)
    limit = np.maximum(conf, CLASS_FLOOR[classes])   # glass, lamp and tyre damage are detected with high scores when real (CarDD: AP 70-90); a weak one is almost always something else
    selected = np.flatnonzero(np.isfinite(rows).all(axis=1) & (scores >= limit) & (scores <= 1))
    center, half = rows[:, :2], rows[:, 2:4] / 2
    left, top, width, height = content
    offset, size = np.array([left, top]), np.array([width, height])
    lo = ((center - half - offset) / size).clip(0, 1)
    hi = ((center + half - offset) / size).clip(0, 1)
    boxes = np.concatenate((lo, hi), axis=1)
    keep = selected[((hi[selected] - lo[selected]) > 0).all(axis=1)]
    return classes[keep], scores[keep], boxes[keep]


def _emit(classes: np.ndarray, scores: np.ndarray, boxes: np.ndarray, frame: FrameInput, contain: float = 0.0) -> list[PanelPilotDetection]:
    order = np.argsort(-scores, kind="stable")[:300]
    detections = []
    while order.size and len(detections) < 20:
        i, rest = order[0], order[1:]
        x1, y1, x2, y2 = map(float, boxes[i])
        detections.append(PanelPilotDetection(
            damage_type=CLASSES[classes[i]],
            confidence=float(scores[i]),
            evidence=EvidenceRef(
                attempt_id=frame.attempt_id, media_id=frame.media_id, shot_code=frame.shot_code,
                timestamp_ms=frame.timestamp_ms, frame_id=frame.frame_id, timestamp_verified=frame.timestamp_verified,
                bbox=BBox(x=x1, y=y1, w=x2 - x1, h=y2 - y1),
            ),
        ))
        # Overlapping boxes of different types can represent real co-located damage.
        same = classes[rest] == classes[i]
        suppressed = same & ((_iou(boxes[i], boxes[rest]) > NMS_IOU) | ((_ios(boxes[i], boxes[rest]) >= contain) if contain > 0 else False))
        order = rest[~suppressed]
    return detections


def _detections(output: np.ndarray, content: tuple[int, int, int, int], frame: FrameInput, conf: float | None = None) -> list[PanelPilotDetection]:
    return _emit(*_raw(output, content, CONFIDENCE if conf is None else conf), frame)


def _infer(session, data: bytes, frame: FrameInput) -> list[PanelPilotDetection]:
    """One photo -> detections. Full-frame by default. Optional extras, each its own switch: overlapping tiles, mirrored copies and a mildly corrected copy.

    Every candidate is mapped back to the ORIGINAL photo (normalised 0..1), then merged by one class-aware NMS.
    """
    conf = confidence()
    extra_enh = enhance_mode()
    flips = (False, True) if os.environ.get("PS03_PANELPILOT_FLIP") == "1" else (False,)
    if mode() != "tiled" and not extra_enh and flips == (False,):
        tensor, content = _image_tensor(data)
        return _detections(session.run(["output0"], {"images": tensor})[0], content, frame, conf)
    image = _open_rgb(data)
    width, height = image.size
    windows = [(0, 0, width, height)]
    if mode() == "tiled":
        tile_w, tile_h = int(width * TILE_FRACTION), int(height * TILE_FRACTION)
        windows += [(x, y, x + tile_w, y + tile_h) for x in (0, width - tile_w) for y in (0, height - tile_h)]
    parts: list[tuple[np.ndarray, np.ndarray, np.ndarray]] = []
    for x0, y0, x1, y1 in windows:
        crop = image.crop((x0, y0, x1, y1))
        inputs = [crop]
        if extra_enh:
            from .enhance import VARIANTS
            fixed = VARIANTS[extra_enh](np.asarray(crop))   # None when the crop needs no correction
            if fixed is not None:
                inputs.append(Image.fromarray(fixed))
        for variant in inputs:
            for flip in flips:
                tensor, content = _pil_tensor(variant.transpose(Image.Transpose.FLIP_LEFT_RIGHT) if flip else variant)
                classes, scores, boxes = _raw(session.run(["output0"], {"images": tensor})[0], content, conf)
                if flip:
                    boxes = np.stack((1 - boxes[:, 2], boxes[:, 1], 1 - boxes[:, 0], boxes[:, 3]), axis=1)
                full = np.stack(((x0 + boxes[:, 0] * (x1 - x0)) / width, (y0 + boxes[:, 1] * (y1 - y0)) / height,
                                 (x0 + boxes[:, 2] * (x1 - x0)) / width, (y0 + boxes[:, 3] * (y1 - y0)) / height), axis=1)
                parts.append((classes, scores, full))
    return _emit(np.concatenate([p[0] for p in parts]), np.concatenate([p[1] for p in parts]), np.concatenate([p[2] for p in parts]), frame, merge_ios())


def _row(frame: FrameInput) -> dict:
    return {"source": "video_frame" if frame.capture_id is None else "photo", "frame_id": frame.frame_id, "shot_code": frame.shot_code.value,
            "capture_type": frame.capture_type, "capture_id": frame.capture_id}


def not_run_outcomes(frames: list[FrameInput], reason: str) -> list[dict]:
    """Outcome rows when the detector could not run at all: never a silent clean result."""
    return [{**_row(f), "status": "failed" if PANELS_BY_SHOT.get(f.shot_code) else "not_applicable",
             "reason": reason if PANELS_BY_SHOT.get(f.shot_code) else "NO_DAMAGE_PANELS_FOR_VIEW"} for f in frames]


def analyze(frames: list[FrameInput], shot_checks: dict[str, dict]) -> PanelPilotAnalysis | None:
    """Runs the one configured damage detector on every eligible image and records an outcome for EVERY image given.

    Outcomes: analysed, failed, excluded (with the reason) or not_applicable. Returns None only when the checkpoint is not installed.
    """
    path = model_path()
    if not path.is_file() and not os.environ.get("PS03_PANELPILOT_MODEL"):
        return None
    result = PanelPilotAnalysis(model_id=MODEL_ID, status="no_usable_frames", model_sha256=expected_sha256(), input_size=INPUT_SIZE, confidence_threshold=confidence(), processing=config())
    eligible, rows = [], {}
    for frame in frames:
        row = rows[frame.frame_id] = _row(frame)
        check = shot_checks.get(frame.shot_code.value, {})
        if not PANELS_BY_SHOT.get(frame.shot_code):
            row.update(status="not_applicable", reason="NO_DAMAGE_PANELS_FOR_VIEW")
        elif not (frame.timestamp_verified or frame.still_image):
            row.update(status="excluded", reason="UNVERIFIED_TIMESTAMP")
        elif not check:
            row.update(status="excluded", reason="NO_VIEW_CHECK")
        elif check.get("reasons") or check.get("dark_frame"):
            row.update(status="excluded", reason="VIEW_CHECK_FAILED:" + ",".join(check.get("reasons") or ["DARK"]))
        else:
            eligible.append(frame)
    result.frame_outcomes = list(rows.values())
    if not eligible:
        return result
    try:
        session = _session(path.resolve())
    except Exception:
        LOG.exception("PanelPilot checkpoint could not be loaded")
        result.status = "error"
        for frame in eligible:
            rows[frame.frame_id].update(status="failed", reason="MODEL_LOAD_FAILED")
        return result
    for frame in eligible:
        row = rows[frame.frame_id]
        try:
            started = time.perf_counter()
            found = _infer(session, frame.jpeg_or_png, frame)
            elapsed = (time.perf_counter() - started) * 1000
            with Image.open(io.BytesIO(frame.jpeg_or_png)) as source:
                width, height = source.size
            result.detections.extend(found)
            result.frames_analyzed += 1
            result.latency_ms = round((result.latency_ms or 0) + elapsed, 1)
            row.update(status="analysed", detections=len(found), latency_ms=round(elapsed, 1), image_width=width, image_height=height)
        except Exception as exc:
            LOG.exception("PanelPilot inference failed on a stored frame")
            row.update(status="failed", reason="INFERENCE_FAILED:" + type(exc).__name__)
    if result.frames_analyzed == len(eligible):
        result.status = "complete"
    else:
        result.status = "partial" if result.frames_analyzed else "error"
    return result


_deep: dict = {"at": 0.0, "value": None}


def status(deep: bool = False) -> dict:
    """Is the damage detector really there, and (deep) does it really run on this machine? Never loads anything unless deep."""
    path = model_path()
    out = {"model": MODEL_ID, "expected_sha256": expected_sha256(), "installed": path.is_file(), "input_size": INPUT_SIZE, "confidence_threshold": confidence(), "mode": mode(), "processing": config()}
    if not out["installed"]:
        out["ready"] = False
        out["reason"] = "MODEL_FILE_MISSING"
        return out
    out["size_mb"] = round(path.stat().st_size / 1e6, 1)
    if not deep:
        out["ready"] = None   # file present, not yet proven to run
        return out
    if _deep["value"] is not None and time.time() - _deep["at"] < 60:
        return {**out, **_deep["value"]}
    result: dict = {}
    try:
        started = time.perf_counter()
        session = _session(path.resolve())   # verifies the checksum, then loads the model
        load_ms = (time.perf_counter() - started) * 1000
        tensor = np.full((1, 3, INPUT_SIZE, INPUT_SIZE), 0.45, dtype=np.float32)
        started = time.perf_counter()
        session.run(["output0"], {"images": tensor})
        result = {"ready": True, "checksum_ok": True, "load_ms": round(load_ms, 1), "inference_ms": round((time.perf_counter() - started) * 1000, 1)}
    except Exception as exc:  # checksum mismatch, missing runtime, out of memory
        result = {"ready": False, "reason": "MODEL_DID_NOT_RUN:" + type(exc).__name__}
    _deep.update(at=time.time(), value=result)
    return {**out, **result}
