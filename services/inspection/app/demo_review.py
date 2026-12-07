"""Demo only: two cases that wait for a human decision, so the reviewer desk is never empty.

Each case gets a short generated clip and a few stills made from a stock photo of that car model. The observations are
FIXTURE data and the desk labels them "FIXTURE RESPONSE: not a real model result". Nothing here is a real inspection.
Switched on with PS03_SEED_REVIEW_DEMO=1 (and only in demo mode). Safe to run again: a case that already has an attempt is left alone.
"""
from __future__ import annotations

import hashlib
import io
import logging
import subprocess
import tempfile
import uuid
from pathlib import Path

from .config import repo_root
from .schemas import (Attempt, BBox, CaptureManifest, Case, CaseState, Decision, EvidenceRef, MediaAsset, ObservationState,
                      Panel, Provenance, RuleHit, ShotCode, ShotMark, VisionFinding, Workflow, DamageType, utcnow)

LOG = logging.getLogger(__name__)

# (case, car photo, shot with the finding, panel, state, severity, confidence, box, reasons, what the customer is told)
DEMOS = [
    dict(case="DEMO-0004", photo="sonet", shot=ShotCode.FRONT_LEFT_45, panel=Panel.LEFT_FRONT_DOOR, state=ObservationState.DENT_FOUND,
         severity=2, conf=0.74, box=(0.49, 0.50, 0.14, 0.14),
         rationale="Surface looks pushed in near the lower edge of the left front door.",
         reasons=["DENT_FOUND:LEFT_FRONT_DOOR", "SEVERITY_2_NEEDS_PERSON", "ID_NOT_CHECKED"]),
    dict(case="DEMO-0006", photo="tiago", shot=ShotCode.REAR, panel=Panel.REAR_BUMPER, state=ObservationState.POSSIBLE_DENT,
         severity=1, conf=0.48, box=(0.35, 0.58, 0.30, 0.16),
         rationale="A small shadow near the rear bumper might be a dent. The light was uneven.",
         reasons=["POSSIBLE_DENT:REAR_BUMPER", "LOW_CONFIDENCE", "ID_NOT_CHECKED"]),
]
STILL_SHOTS = [ShotCode.FRONT, ShotCode.FRONT_LEFT_45, ShotCode.LEFT_SIDE, ShotCode.REAR, ShotCode.RIGHT_SIDE]


def _photo(slug: str) -> Path | None:
    for base in (repo_root() / "apps" / "web" / "dist" / "cars", repo_root() / "apps" / "web" / "public" / "cars"):
        f = base / f"{slug}.jpg"
        if f.is_file():
            return f
    return None


def _clip(photo: Path, seconds: int = 6) -> bytes:
    """A slow zoom over the photo as an mp4 (H.264), small enough to stream."""
    from .media import FFMPEG
    with tempfile.TemporaryDirectory() as d:
        out = Path(d) / "demo.mp4"
        subprocess.run([FFMPEG, "-v", "error", "-y", "-loop", "1", "-i", str(photo), "-t", str(seconds),
                        "-vf", "scale=1280:-2,zoompan=z='1+0.0016*on':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=640x360:fps=25,format=yuv420p",
                        "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-movflags", "+faststart", "-t", str(seconds), str(out)], check=True, timeout=90)
        return out.read_bytes()


def _still(photo: Path, n: int) -> bytes:
    from PIL import Image
    im = Image.open(photo).convert("RGB")
    w, h = im.size
    k = 0.92 - 0.04 * n   # a slightly different framing for each still
    box = (int(w * (1 - k) / 2), int(h * (1 - k) / 2), int(w * (1 + k) / 2), int(h * (1 + k) / 2))
    buf = io.BytesIO(); im.crop(box).resize((800, 533)).save(buf, "JPEG", quality=70, optimize=True)
    return buf.getvalue()


def _view(slug: str, code: ShotCode) -> bytes | None:
    """The still for this exact side, when the car has one (rendered from its 3D model). Not cropped: the boxes are measured on it."""
    side = _photo(f"{slug}-views/{code.value.lower()}")
    if not side:
        return None
    from PIL import Image
    buf = io.BytesIO(); Image.open(side).convert("RGB").resize((900, 600)).save(buf, "JPEG", quality=75, optimize=True)
    return buf.getvalue()


def _put_media(db, storage, attempt_id: str, kind: str, key: str, data: bytes, content_type: str) -> str:
    mid = "m_" + uuid.uuid4().hex[:12]
    storage.put(key, data)
    db.put("media", mid, MediaAsset(media_id=mid, attempt_id=attempt_id, kind=kind, content_type=content_type, size_bytes=len(data),
                                    sha256=hashlib.sha256(data).hexdigest(), storage_key=key).model_dump(mode="json"))
    return mid


# The four marks the /demo 3D scan draws (VirtualScan.tsx MOCKS): simulated, so they reach the desk as fixture data too.
SCAN_MARKS = [
    (ShotCode.RIGHT_SIDE, Panel.RIGHT_FRONT_DOOR, DamageType.SCRATCH, 1, 0.58, (0.53, 0.43, 0.14, 0.14), "Scratch on the right front door (minor)."),
    (ShotCode.REAR, Panel.REAR_BUMPER, DamageType.DENT, 2, 0.74, (0.52, 0.70, 0.17, 0.11), "Dent on the rear bumper (moderate)."),
    (ShotCode.FRONT, Panel.BONNET, DamageType.SCRATCH, 1, 0.52, (0.48, 0.50, 0.16, 0.09), "Scratch on the bonnet (minor)."),
    (ShotCode.LEFT_SIDE, Panel.LEFT_REAR_DOOR, DamageType.DENT, 2, 0.69, (0.62, 0.44, 0.13, 0.14), "Dent on the left rear door (moderate)."),
]


def submit_scan(db, storage, source: Case) -> str:
    """The /demo 3D scan's "Submit": a fresh Kia Sonet case that waits for the reviewer. The customer's own case is not touched."""
    photo = _photo("sonet")
    if not photo:
        raise FileNotFoundError("sonet.jpg is missing")
    case_id = "SCAN-" + uuid.uuid4().hex[:6].upper()
    plate = (source.declared or {}).get("plate_declared")
    case = Case(case_id=case_id, invite_code="scan-" + uuid.uuid4().hex, plate_declared_masked=source.plate_declared_masked,
                vehicle_label="Kia Sonet · white", customer_name=source.customer_name, declared={"plate_declared": plate} if plate else {})
    found = [dict(shot=shot, panel=panel, type=kind, severity=sev, conf=conf, box=box, rationale=text,
                  state=ObservationState.DENT_FOUND if kind is DamageType.DENT else ObservationState.POSSIBLE_DAMAGE)
             for shot, panel, kind, sev, conf, box, text in SCAN_MARKS]
    _attach(db, storage, case.model_dump(mode="json"), photo, found,
            [f"{f['type'].value}:{f['panel'].value}" for f in found] + ["ID_NOT_CHECKED"])
    return case_id


def _attach(db, storage, row: dict, photo: Path, found: list[dict], reasons: list[str]) -> None:
    """Adds one fixture attempt (clip, stills, observations) to a case and puts the case in the review queue."""
    case_id = row["case_id"]
    aid = "a_" + uuid.uuid4().hex[:12]
    rec = _put_media(db, storage, aid, "recording", f"{aid}/recording/demo", _clip(photo), "video/mp4")
    frames, marks = {}, []
    for i, code in enumerate(STILL_SHOTS):
        fid = f"f_{code.value.lower()}"
        frames[fid] = _put_media(db, storage, aid, "frame", f"{aid}/frames/{fid}", _view(photo.stem, code) or _still(photo, i), "image/jpeg")
        marks.append(ShotMark(shot_code=code, method="auto_hold", start_offset_ms=i * 1000, capture_offset_ms=i * 1000 + 600, frame_id=fid))
    findings = []
    for f in found:
        fid = f"f_{f['shot'].value.lower()}"
        b = f["box"]
        ev = EvidenceRef(attempt_id=aid, media_id=rec, shot_code=f["shot"], timestamp_ms=1600, frame_id=fid, bbox=BBox(x=b[0], y=b[1], w=b[2], h=b[3]))
        findings.append(VisionFinding(finding_id="fnd_" + uuid.uuid4().hex[:8], panel=f["panel"], state=f["state"], damage_type=f["type"],
                                      severity_proposal=f["severity"], confidence=f["conf"], rationale=f["rationale"], evidence=[ev],
                                      provenance=Provenance.FIXTURE, provider="fixture", model_id="demo-fixture", frame_id=fid, shot_code=f["shot"]))
    decision = Decision(recommendation=None, workflow=Workflow.HUMAN_REVIEW, reasons=reasons,
                        customer_message="Thanks. A person will take a quick look at your photos and get back to you.",
                        trace=[RuleHit(priority=40, rule="HUMAN_REVIEW", detail="Demo case waiting for a reviewer")])
    man = CaptureManifest(case_id=case_id, attempt_id=aid, nonce="demo", mime_type="video/mp4", recording_duration_ms=6000, marks=marks,
                          device={"demo": True})
    att = Attempt(attempt_id=aid, case_id=case_id, number=1, state=CaseState.REVIEW_PENDING, manifest=man, recording_media_id=rec,
                  frame_media_ids=frames, findings=findings, decision=decision, decoded_duration_ms=6000, finalized_at=utcnow(),
                  inference_status="fixture", inference_note="Demo data, not a real inspection",
                  shot_checks={c.value: {"shot": c.value, "usable": True, "reasons": [], "unverified": []} for c in STILL_SHOTS})
    from .assessment import ledger, policy
    from .pipeline import EffectiveShot
    att.panel_assessments = ledger({m.shot_code: EffectiveShot(m, att) for m in marks}, findings)
    att.analysis_version = {"fixture": True, "automation_validated": False, "policy": policy()["version"]}
    db.put("attempts", aid, att.model_dump(mode="json"))
    row.update(attempts=[aid], state=CaseState.REVIEW_PENDING.value)
    db.put("cases", case_id, row)


def seed(db, storage) -> list[str]:
    """Creates the waiting cases. Returns the case ids it filled in."""
    done = []
    for d in DEMOS:
        row = db.get("cases", d["case"])
        photo = _photo(d["photo"])
        if not row or row.get("attempts") or not photo:
            continue
        try:
            _attach(db, storage, row, photo, [dict(d, type=DamageType.DENT)], d["reasons"])
            done.append(d["case"])
        except Exception:   # a demo extra must never stop the app from starting
            LOG.warning("could not seed review demo %s", d["case"], exc_info=True)
    return done
