"""Optional Focus Assist stills. All capture/quality/view fields remain untrusted client hints."""
from datetime import datetime
from typing import Literal
from uuid import UUID
import hashlib
import io
import json
import os

from fastapi import HTTPException
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from .schemas import ShotCode, Panel


class Hint(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Region(Hint):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def inside(self):
        if self.x + self.w > 1.00001 or self.y + self.h > 1.00001:
            raise ValueError("Region is outside the image")
        return self


class Quality(Hint):
    luma: float = Field(ge=0, le=1)
    sharp: float = Field(ge=0)
    glare: float = Field(ge=0, le=1)
    clipped: float = Field(ge=0, le=1)
    dark: float = Field(ge=0, le=1)
    flow: float | None = Field(default=None, ge=0, le=1)


class PhotoMetadata(Hint):
    capture_id: UUID
    requested_shot: ShotCode
    target_id: str = Field(min_length=3, max_length=100)
    classification: Literal["overview", "detail"]
    purpose: Literal["overview", "detail", "anchor"]
    panel: Panel | None = None
    captured_at: datetime
    video_offset_ms: float | None = Field(default=None, ge=0)
    section_offset_ms: float = Field(ge=0, le=600000)
    width: int = Field(gt=0, le=12000)
    height: int = Field(gt=0, le=12000)
    quality: Quality
    quality_passed: bool
    verification_method: Literal["user_confirmed", "heuristic", "unverified", "model_verified"]
    heuristic_view_match: bool | None = None
    trigger: Literal["auto", "manual"]
    source: Literal["video_frame", "image_capture"]
    region: Region
    video_source_crop: Region | None = None
    replaces_capture_id: UUID | None = None
    model_id: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def honest(self):
        if self.classification != ("detail" if self.purpose == "detail" else "overview"):
            raise ValueError("Classification does not match purpose")
        if self.verification_method == "model_verified" or self.model_id is not None:
            raise ValueError("No approved angle or panel verification model is configured")
        if self.captured_at.tzinfo is None:
            raise ValueError("Capture time must include timezone")
        if not self.target_id.startswith(self.requested_shot.value + ":"):
            raise ValueError("Target does not match requested shot")
        return self


def _stand_upright(data: bytes, payload: dict):
    """A phone can deliver a frame turned a quarter or half turn. The car detector picks the turn that shows the car upright; the stored photo, its size and its region follow."""
    from .vision import carcheck
    angle = carcheck.upright_rotation(data)
    if not angle:
        return data, payload
    with Image.open(io.BytesIO(data)) as source:
        turned = source.convert("RGB").rotate(angle, expand=True)
    out = io.BytesIO(); turned.save(out, "JPEG", quality=92)
    payload = {**payload, "width": turned.width, "height": turned.height, "region": carcheck.rotate_region(payload.get("region"), angle), "auto_rotated_deg": angle}
    return out.getvalue(), payload


async def read_photos(raw, files, shot_code, require_pair=False, require_single=False):
    if len(raw) > 32768 or len(files) > 8:
        raise HTTPException(422, "Too many photos or metadata exceeds limit")
    try:
        values = json.loads(raw)
        if not isinstance(values, list) or len(values) != len(files) or len(values) > 8:
            raise ValueError()
        metadata = [PhotoMetadata.model_validate(v) for v in values]
        ids = [str(m.capture_id) for m in metadata]
        if len(set(ids)) != len(ids) or len({m.target_id for m in metadata}) != len(metadata):
            raise ValueError()
        if any(m.requested_shot.value != shot_code for m in metadata):
            raise ValueError()
        if require_pair and not (
            any(m.purpose == "detail" for m in metadata)
            and any(m.purpose == "overview" and m.target_id == shot_code + ":overview" for m in metadata)
        ):
            raise ValueError("Close-up and context photo required")
        if require_single and not (
            len(metadata) == 1 and metadata[0].purpose == "overview"
            and metadata[0].target_id == shot_code + ":overview" and metadata[0].trigger == "manual"
        ):   # portrait and landscape are both accepted: the photo is the complete camera frame
            raise ValueError("Exactly one manually captured photo is required")
        names = [f.filename for f in files]
        if len(set(names)) != len(names) or set(names) != {i + ".jpg" for i in ids}:
            raise ValueError()
    except (ValueError, TypeError, ValidationError):
        raise HTTPException(422, "Invalid Focus Assist photo metadata")
    by_name = {f.filename: f for f in files}
    photos, total = [], 0
    for m in metadata:
        data = await by_name[str(m.capture_id) + ".jpg"].read(12 * 1024 * 1024 + 1)
        total += len(data)
        if not data or len(data) > 12 * 1024 * 1024 or total > 48 * 1024 * 1024:
            raise HTTPException(413, "Photos exceed size limit")
        try:
            with Image.open(io.BytesIO(data)) as image:
                if image.format != "JPEG" or image.width * image.height > 20_000_000 or image.size != (m.width, m.height):
                    raise ValueError()
                image.verify()
        except Exception:
            raise HTTPException(422, "Photo dimensions or JPEG data are invalid")
        payload = m.model_dump(mode="json")
        if require_single:
            data, payload = _stand_upright(data, payload)
        if m.video_source_crop is None:
            payload.pop("video_source_crop", None)  # preserve fingerprints for uploads from older clients
        photos.append((payload, hashlib.sha256(data).hexdigest(), data))
    if len({sha for _, sha, _ in photos}) != len(photos):
        raise HTTPException(422, "Each capture must be a different photo. Retake the requested framing.")
    return photos


def paired_sample_times(photos, duration):
    """Sampling hints only: decode actual video at bounded offsets, wide frames first.

    Paired capture starts close, unlike legacy wide/detail/wide recordings. First
    frames are used for coarse opposite-side comparison and optional view checks.
    Client timestamps never verify the image or the requested vehicle side.
    """
    wide = [p for p in photos if p.get("purpose") == "overview"]
    detail = [p for p in photos if p.get("purpose") == "detail"]
    if not wide or not detail:
        return None
    offsets = [p.get("section_offset_ms") for p in wide[:1] + detail[:2]]
    if any(isinstance(ms, bool) or not isinstance(ms, (int, float)) or not 0 <= ms < duration for ms in offsets):
        return None
    return [max(0, min(int(duration) - 1, int(ms + delta))) for ms in offsets for delta in (-100, 100)]


CAPTURE_TYPE = {"overview": "full_view", "detail": "close_up", "anchor": "full_view"}

# Server-side checks on a saved photo. Heuristics, not proof: a pass never verifies the view, the car or the absence of glare.
MIN_SHORT_SIDE = int(os.environ.get("PS03_MIN_PHOTO_SHORT_SIDE", "320"))       # below this nothing can be inspected (not calibrated on phone captures yet: kept conservative)
SOFT_SHORT_SIDE = int(os.environ.get("PS03_SOFT_PHOTO_SHORT_SIDE", "720"))     # below this the photo is analysed but flagged
OVEREXPOSED_LUMA = float(os.environ.get("PS03_OVEREXPOSED_LUMA", "0.90"))      # washed-out photo
LOW_LIGHT_LUMA = 0.28            # usable, but small damage may be hidden
BRIGHT_AREA_FRACTION = 0.15      # share of near-white pixels. White paint also does this, so it is a limitation, never a rejection

RETAKE_TEXT = {   # most blocking first
    "STORED_FILE_CHANGED": "This photo could not be verified. Retake the requested view.",
    "LOW_RESOLUTION": "This photo is too small to inspect. Use the main camera and retake the requested view.",
    "OVEREXPOSED": "This photo is washed out. Avoid direct sun and reflections, then retake the requested view.",
    "TOO_DARK": "This photo is too dark. Retake it in daylight or bright, even light.",
    "TOO_BLURRY": "This photo is blurry. Hold the phone steady and retake the requested view.",
}
LIMIT_TEXT = {
    "LOW_LIGHT": "Low light: small damage may be missed.",
    "SOFT_FOCUS": "Slightly soft focus: small damage may be missed.",
    "BRIGHT_AREAS": "Bright areas or reflections: damage there may be hidden.",
    "LOW_RESOLUTION": "Low resolution: small damage may be missed.",
}


def retake_text(reasons):
    for code in RETAKE_TEXT:
        if code in reasons:
            return RETAKE_TEXT[code]
    return "A saved photo in this view is unclear. Retake the requested photo."


def assess_photo(quality, blurry_below, dark_below):
    """-> (blocking reason or None, [limitations]). Pure function of the measured numbers."""
    if min(quality.get("width", 10**6), quality.get("height", 10**6)) < MIN_SHORT_SIDE:
        return "LOW_RESOLUTION", []
    if quality["luma"] >= OVEREXPOSED_LUMA:
        return "OVEREXPOSED", []
    if quality["luma"] < dark_below:
        return "TOO_DARK", []
    if quality["sharpness"] < blurry_below:
        return "TOO_BLURRY", []
    limits = []
    if min(quality.get("width", 10**6), quality.get("height", 10**6)) < SOFT_SHORT_SIDE:
        limits.append("LOW_RESOLUTION")
    if quality["luma"] < LOW_LIGHT_LUMA:
        limits.append("LOW_LIGHT")
    if quality["sharpness"] < 2 * blurry_below:
        limits.append("SOFT_FOCUS")
    if quality.get("highlight_fraction", 0) >= BRIGHT_AREA_FRACTION:
        limits.append("BRIGHT_AREAS")
    return None, limits


def model_photo_inputs_detailed(job, storage, start_index):
    """Like model_photo_inputs, but every stored capture also gets an outcome row, including the ones left out and why.

    Photo timestamps are client hints. Still inputs never claim a verified video offset;
    the original video sampling remains independent.
    """
    from .checks import frame_metrics
    from .config import thresholds
    from .vision.base import FrameInput
    result, outcomes = [], []
    supporting = ShotCode(job["shot_code"]) in (ShotCode.ODOMETER, ShotCode.CHASSIS_NUMBER, ShotCode.ENGINE_BAY)
    for photo in job.get("capture_photos", []):
        kind = "supporting_evidence" if supporting else CAPTURE_TYPE.get(photo.get("purpose"), "full_view")
        row = {"source": "photo", "capture_id": photo.get("capture_id"), "capture_type": kind, "purpose": photo.get("purpose"),
               "width": photo.get("width"), "height": photo.get("height"), "sha256_prefix": str(photo.get("sha256", ""))[:12]}
        data = storage.path(photo["key"]).read_bytes()
        if hashlib.sha256(data).hexdigest() != photo["sha256"]:
            outcomes.append({**row, "status": "excluded", "reason": "STORED_FILE_CHANGED"})
            continue
        quality = frame_metrics(data)
        frame_thresholds = thresholds().frame
        blocking, limits = assess_photo(quality, frame_thresholds.get("laplacian_var_blurry", 25), frame_thresholds.get("luma_dark", .18))
        row["quality"] = {k: quality[k] for k in ("luma", "sharpness", "highlight_fraction") if k in quality}
        if blocking:
            outcomes.append({**row, "status": "excluded", "reason": blocking})
            continue
        if limits:
            row["limits"] = limits
        index = start_index + len(result)
        storage.put(f"section-scans/{job['job_id']}/frame{index}.jpg", data)
        frame_id = f"{job['job_id']}_{index}"
        result.append(FrameInput(frame_id, ShotCode(job["shot_code"]), data, "image/jpeg", job["attempt_id"],
            job["job_id"], 0, False, True, capture_id=photo.get("capture_id"), capture_type=kind))
        outcomes.append({**row, "frame_id": frame_id, "status": "pending"})
    return result, outcomes


def model_photo_inputs(job, storage, start_index):
    """Read all stored capture JPEGs for advisory inference, with server quality checks."""
    return model_photo_inputs_detailed(job, storage, start_index)[0]
