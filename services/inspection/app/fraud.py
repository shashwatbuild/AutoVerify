"""The four fraud checks. Each returns FraudSignal objects that keep their supporting evidence.

Rules of the road
  * Signals are OBSERVATIONS for staff. Only `engine.decide` routes (fraud desk / re-shoot).
  * Fraud reasons never reach customer responses, notifications or URLs.
  * A single weak visual signal is never credible on its own.
  * Missing GPS, a different address, trim/colour labels or lighting alone are never fraud (GPS is advisory).
  * Old-video testing uses controlled staging data only (PS03_STAGING_FIXTURES=1); live capture is live-only.
Image heuristics here are UNCALIBRATED. They must be validated on real screen replays and on clean cars with
grille patterns, tinted glass and strong reflections before anyone relies on them.
"""
from __future__ import annotations

import io
import os
import re
import subprocess
from datetime import datetime, timezone
from typing import Optional

import numpy as np
from PIL import Image

from .checks import RING
from .config import thresholds
from .engine.identity import IdentityOutcome
from .media import FFMPEG
from .schemas import (
    EvidenceRef, FraudPattern, FraudSignal, ObservationState, Panel, Provenance, ShotCode, VisionFinding,
)
from .vision.base import PANELS_BY_SHOT


def _ref(attempt_id: str, media_id: str, shot: ShotCode, frame_id: str, ts: int) -> EvidenceRef:
    return EvidenceRef(attempt_id=attempt_id, media_id=media_id, shot_code=shot, timestamp_ms=max(ts, 0), frame_id=frame_id)


# ----------------------------------------------------------------------------- 1. wrong vehicle
def vehicle_signal(outcome: IdentityOutcome, plate_read: Optional[str], chassis_read: Optional[str], plate_declared: str,
                   chassis_declared: str, refs: list[EvidenceRef]) -> Optional[FraudSignal]:
    """Credible only when BOTH readable plate and readable chassis differ from the record."""
    if outcome is not IdentityOutcome.BOTH_DIFFER:
        return None
    return FraudSignal(
        pattern=FraudPattern.VEHICLE_MISMATCH, credible=True, provenance=Provenance.LOCAL_ANALYSIS, evidence=refs,
        detail=f"plate read '{plate_read}' vs declared '{plate_declared}'; chassis last6 read '{chassis_read}' vs declared '{chassis_declared}'")


# ----------------------------------------------------------------------------- 2. old video
def container_creation_time(path) -> Optional[datetime]:
    """creation_time tag from the container, if the phone wrote one. Forgeable: used with session timing, not alone."""
    p = subprocess.run([FFMPEG, "-hide_banner", "-i", str(path)], capture_output=True, text=True, timeout=30)
    m = re.search(r"creation_time\s*:\s*([0-9T:\-\. +Z]+)", p.stderr)
    if not m:
        return None
    raw = m.group(1).strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(raw)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def old_video(attempt_created: datetime, received: datetime, creation: Optional[datetime], staging_age_hours: Optional[float],
              refs: list[EvidenceRef]) -> tuple[Optional[float], Optional[FraudSignal], dict]:
    """Compare trusted session timing (server-issued attempt start, server receipt) with the recording's own clock.

    Live capture means the recording began after the server issued the attempt, so a recording that predates it is
    suspicious; one more than 72 h before receipt is credible. A staging override is honoured only when explicitly enabled.
    """
    th = thresholds()
    meta: dict = {"attempt_issued_at": attempt_created.isoformat(), "received_at": received.isoformat(),
                  "container_creation_time": creation.isoformat() if creation else None, "source": "none"}
    age: Optional[float] = None
    prov = Provenance.METADATA
    if staging_age_hours is not None and os.environ.get("PS03_STAGING_FIXTURES") == "1":
        age, prov = float(staging_age_hours), Provenance.STAGING_FIXTURE
        meta.update(source="STAGING_FIXTURE (controlled test data, not live capture)", staging_capture_age_hours=staging_age_hours)
    elif creation is not None:
        age = (received - creation).total_seconds() / 3600
        meta["source"] = "container creation_time"
        meta["recorded_before_session_start_min"] = round((attempt_created - creation).total_seconds() / 60, 1)
    if age is None:
        return None, None, meta
    meta["age_hours"] = round(age, 2)
    pre_session = creation is not None and (attempt_created - creation).total_seconds() > 15 * 60
    if age > th.capture_age_max_hours:
        return age, FraudSignal(pattern=FraudPattern.OLD_VIDEO, credible=True, provenance=prov, evidence=refs,
                                detail=f"recorded {age:.1f} h before receipt (limit {th.capture_age_max_hours} h); {meta['source']}"), meta
    if prov is Provenance.METADATA and pre_session:
        return age, FraudSignal(pattern=FraudPattern.OLD_VIDEO, credible=False, provenance=prov, evidence=refs,
                                detail=f"recording clock predates the session by {meta['recorded_before_session_start_min']} min but is within {th.capture_age_max_hours} h: weak"), meta
    return age, None, meta


# ----------------------------------------------------------------------------- 3. screen replay
def _gray(data: bytes, size: int = 512) -> np.ndarray:
    im = Image.open(io.BytesIO(data)).convert("L")
    w, h = im.size
    s = min(w, h)
    im = im.crop(((w - s) // 2, (h - s) // 2, (w + s) // 2, (h + s) // 2)).resize((size, size))
    return np.asarray(im, dtype=np.float32)


MOIRE_HIT = 0.85  # per-frame threshold. UNCALIBRATED: synthetic text strokes reach ~0.6-0.8, synthetic interference 1.0


def moire_score(data: bytes) -> float:
    """0..1. Periodic interference shows as isolated spectral peaks in the upper band, well above the local floor."""
    a = _gray(data)
    a = a - a.mean()
    win = np.outer(np.hanning(a.shape[0]), np.hanning(a.shape[1]))
    spec = np.abs(np.fft.fftshift(np.fft.fft2(a * win)))
    n = a.shape[0]
    yy, xx = np.indices(spec.shape)
    r = np.hypot(yy - n / 2, xx - n / 2)
    band = (r > n * 0.12) & (r < n * 0.48)
    vals = spec[band]
    floor = np.median(vals) + 1e-6
    ratio = float(vals.max() / floor)
    return float(np.clip((np.log10(ratio) - 1.3) / 1.2, 0, 1))


def screen_edge(data: bytes) -> bool:
    """A dark bezel band along at least two opposite sides around a bright interior."""
    a = _gray(data, 256)
    inner = a[40:-40, 40:-40].mean()
    if inner < 50:
        return False
    k = 14
    sides = {"top": a[:k, 40:-40].mean(), "bottom": a[-k:, 40:-40].mean(), "left": a[40:-40, :k].mean(), "right": a[40:-40, -k:].mean()}
    dark = {s for s, v in sides.items() if v < 0.35 * inner}
    return ("top" in dark and "bottom" in dark) or ("left" in dark and "right" in dark)


def screen_replay(frames: dict[ShotCode, tuple[bytes, EvidenceRef]]) -> tuple[Optional[FraudSignal], dict]:
    """Credible only when two DIFFERENT kinds of artefact each appear in at least two frames."""
    hits: dict[str, list[EvidenceRef]] = {"moire": [], "screen_edge": []}
    per = {}
    for shot, (data, ref) in frames.items():
        try:
            m, e = moire_score(data), screen_edge(data)
        except Exception:
            continue
        per[shot.value] = {"moire": round(m, 2), "screen_edge": e}
        if m >= MOIRE_HIT:
            hits["moire"].append(ref)
        if e:
            hits["screen_edge"].append(ref)
    kinds = [k for k, v in hits.items() if len(v) >= 2]
    meta = {"per_frame": per, "kinds_with_2plus_frames": kinds, "calibration": "UNCALIBRATED heuristic"}
    weak = [k for k, v in hits.items() if v]
    refs = [r for k in (kinds or weak) for r in hits[k]][:8]
    if len(kinds) >= 2:
        return FraudSignal(pattern=FraudPattern.SCREEN_RECORDING, credible=True, provenance=Provenance.LOCAL_ANALYSIS, evidence=refs,
                           detail=f"moire and screen-edge artefacts across {len(refs)} frames"), meta
    if weak:
        return FraudSignal(pattern=FraudPattern.SCREEN_RECORDING, credible=False, provenance=Provenance.LOCAL_ANALYSIS, evidence=refs,
                           detail=f"single weak visual signal {weak}: cannot confirm replay"), meta
    return None, meta


# ----------------------------------------------------------------------------- 4. concealed damage
def _neighbours(shot: ShotCode) -> list[ShotCode]:
    if shot not in RING:
        return []
    i = RING.index(shot)
    return [RING[(i - 1) % 8], RING[(i + 1) % 8]]


def concealment(missing_now: list[ShotCode], missing_before: set[ShotCode], findings: list[VisionFinding],
                weak_shots: dict[ShotCode, str], refs_by_shot: dict[ShotCode, EvidenceRef]) -> list[FraudSignal]:
    """Detected only with evidence: (a) the same angle omitted in two submissions, (b) damage seen on an adjacent frame covering
    a panel the omitted angle would show, (c) a rushed or far-away shot whose panels show damage elsewhere.
    A lone skipped angle with nothing else is an ordinary missing shot (plain re-shoot), not concealment."""
    out: list[FraudSignal] = []
    damaged = {f.panel for f in findings if f.state in (ObservationState.DENT_FOUND, ObservationState.POSSIBLE_DENT, ObservationState.DAMAGE_FOUND, ObservationState.POSSIBLE_DAMAGE)}
    for shot in list(missing_now) + [s for s, r in weak_shots.items() if r in ("PARTIAL", "SHORT_HOLD", "TOO_FAR")]:
        why = []
        if shot in missing_before and shot in missing_now:
            why.append("the same angle was omitted in two submissions")
        panels_here = set(PANELS_BY_SHOT.get(shot, []))
        hidden_damage = sorted(p.value for p in (panels_here & damaged))
        if hidden_damage:
            why.append(f"damage on {hidden_damage} is visible in an adjacent view while this angle is {'omitted' if shot in missing_now else weak_shots.get(shot, 'rushed')}")
        if why:
            ev = [refs_by_shot[n] for n in _neighbours(shot) + [shot] if n in refs_by_shot][:4]
            out.append(FraudSignal(pattern=FraudPattern.DAMAGE_CONCEALED, credible=True, provenance=Provenance.LOCAL_ANALYSIS, evidence=ev,
                                   detail=f"{shot.value}: " + "; ".join(why)))
    return out
