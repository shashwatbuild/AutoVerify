"""Server-side verification of what was actually filmed. The selected UI step is only a hint.

Per shot we record: expected vs observed view, light, sharpness, hold time, recording gaps and the
reasons. Reasons become `unusable_shots` (recoverable -> targeted re-shoot) or `unverified` (a person decides).
All values are retained for the reviewer.
"""
from __future__ import annotations

import io
from typing import Optional

import numpy as np
from PIL import Image, ImageFilter

from .config import thresholds
from .schemas import ShotCode, ShotMark
from .vision.base import ViewCheck
from .assessment import policy

RING = [ShotCode.FRONT, ShotCode.FRONT_LEFT_45, ShotCode.LEFT_SIDE, ShotCode.REAR_LEFT_45, ShotCode.REAR,
        ShotCode.REAR_RIGHT_45, ShotCode.RIGHT_SIDE, ShotCode.FRONT_RIGHT_45]


def frame_metrics(data: bytes) -> dict:
    im = Image.open(io.BytesIO(data)).convert("L")
    w, h = im.size
    small = im.copy()
    small.thumbnail((640, 640))
    arr = np.asarray(small, dtype=np.float32)
    lap = np.asarray(small.filter(ImageFilter.Kernel((3, 3), [0, 1, 0, 1, -4, 1, 0, 1, 0], scale=1, offset=128)), dtype=np.float32) - 128
    return {"width": w, "height": h, "luma": round(float(arr.mean() / 255), 3), "sharpness": round(float(lap.var()), 1),
            "highlight_fraction": round(float((arr >= 250).mean()), 3)}  # informational: white paint is not proof of glare


# Pairs of shots that must show DIFFERENT parts of the car. If they look alike the customer shot the same side twice.
OPPOSITE_PAIRS = [(ShotCode.LEFT_SIDE, ShotCode.RIGHT_SIDE), (ShotCode.FRONT, ShotCode.REAR),
                  (ShotCode.FRONT_LEFT_45, ShotCode.FRONT_RIGHT_45), (ShotCode.REAR_LEFT_45, ShotCode.REAR_RIGHT_45),
                  (ShotCode.FRONT_LEFT_45, ShotCode.REAR_RIGHT_45), (ShotCode.FRONT_RIGHT_45, ShotCode.REAR_LEFT_45)]


def dhash(data: bytes) -> int:
    """64-bit difference hash of a still. Similar scenes give a small Hamming distance."""
    im = Image.open(io.BytesIO(data)).convert("L").resize((9, 8), Image.Resampling.LANCZOS)
    a = np.asarray(im, dtype=np.int16)
    bits = (a[:, 1:] > a[:, :-1]).flatten()
    return int("".join("1" if b else "0" for b in bits), 2)


def hamming(a: int, b: int) -> int:
    return bin(a ^ b).count("1")


def circ_diff(a: float, b: float) -> float:
    d = abs(a - b) % 360
    return min(d, 360 - d)


def view_acceptable(expected: ShotCode, observed: str) -> bool:
    """Exact match, or an adjacent position on the 8-view ring (a corner is a fair answer for a side step).
    The opposite side is never acceptable."""
    if observed == expected.value:
        return True
    if expected in RING and observed in {r.value for r in RING}:
        i, j = RING.index(expected), RING.index(ShotCode(observed))
        return min((i - j) % 8, (j - i) % 8) <= 1
    return False


def overlaps_gap(mark: ShotMark, gaps: list[dict]) -> bool:
    lo, hi = mark.start_offset_ms, mark.capture_offset_ms
    return any(g["start_offset_ms"] <= hi and (g.get("end_offset_ms") is None or g["end_offset_ms"] >= lo) for g in gaps)


def check_shot(mark: ShotMark, still: Optional[bytes], view: Optional[ViewCheck], view_provenance: str, gaps: list[dict]) -> dict:
    th = thresholds().frame
    reasons: list[str] = []      # recoverable problems -> reshoot
    unverified: list[str] = []   # cannot be confirmed -> human review
    hold = mark.capture_offset_ms - mark.start_offset_ms
    out: dict = {"shot": mark.shot_code.value, "method": mark.method, "hold_ms": hold, "expected_view": mark.shot_code.value,
                 "observed_view": None, "view_confidence": None, "whole_target_visible": None, "view_provenance": view_provenance}
    if mark.method == "skipped" or still is None:
        out.update(reasons=[], unverified=[], usable=False)
        return out
    m = frame_metrics(still)
    out.update(m)
    if overlaps_gap(mark, gaps):
        reasons.append("CONTINUITY_GAP")
    if mark.method == "auto_hold" and hold < th.get("min_auto_hold_ms", 3500):
        reasons.append("SHORT_HOLD")
    if mark.method == "focus_assist":
        # New 800ms still-capture routing is not the legacy 3.5-second video hold policy.
        # Client quality/view assertions never authorize evidence clearance.
        unverified.append("FOCUS_ASSIST_REVIEW_REQUIRED")
    if m["sharpness"] < th.get("laplacian_var_blurry", 25.0):
        reasons.append("BLURRY")
    out["dark_frame"] = m["luma"] < th.get("luma_dark", 0.18)   # informational; case-level rule decides darkness
    if view is None:
        unverified.append("UNVERIFIED_VIEW")
    else:
        out.update(observed_view=view.view, view_confidence=view.confidence, whole_target_visible=view.whole_target_visible)
        if view.view == "UNKNOWN":
            unverified.append("UNVERIFIED_VIEW")
        elif not view_acceptable(mark.shot_code, view.view):
            reasons.append("WRONG_VIEW")
        if view.whole_target_visible is False:
            reasons.append("PARTIAL")
        out["panel_assessability"] = dict(view.panel_assessability)
        out["visible_panels"] = list(view.visible_panels)
        if view_provenance == "REAL_MODEL":
            from .vision.base import PANELS_BY_SHOT
            required = {p.value for p in PANELS_BY_SHOT.get(mark.shot_code, [])}
            if view.confidence is None or view.confidence < policy()["view_score_min"]:
                unverified.append("LOW_VIEW_CONFIDENCE")
            if view.whole_target_visible is None:
                unverified.append("FRAMING_NOT_VERIFIED")
            # An adjacent camera angle cannot silently satisfy another view's panel checklist.
            if required - set(view.visible_panels):
                unverified.append("PANEL_COVERAGE_NOT_VERIFIED")
            visibility = {p: view.panel_assessability.get(p, "UNKNOWN") for p in required}
            recoverable = {v for v in visibility.values() if v in {"GLARE", "BLUR", "OCCLUDED", "TOO_FAR", "PARTIAL", "DARK"}}
            reasons.extend(sorted(recoverable))
            if any(v != "ASSESSABLE" and v not in recoverable for v in visibility.values()):
                unverified.append("PANEL_VISIBILITY_NOT_VERIFIED")
    out.update(reasons=reasons, unverified=unverified, usable=not reasons and not unverified)
    return out
