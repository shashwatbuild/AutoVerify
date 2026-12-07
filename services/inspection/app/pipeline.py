"""Analysis pass: stored media -> decoded timestamps -> what was actually filmed -> identity -> model
observations -> rule engine -> Decision.

Principles
  * The selected UI step is a hint. View, light, blur, hold time and recording gaps are checked on the frames.
  * Models only produce observations. `engine.decide` decides.
  * Anything unseen, unverified, undecodable, invalid or from a wrong-view frame cannot support an approval.
  * Shots carried over from an earlier attempt keep their own checks, reads and findings (nothing is re-run).
"""
from __future__ import annotations

import hashlib
import logging
import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Callable, Optional

from . import checks, fraud, identity_ocr, insurer, media, workflow
from .config import thresholds
from .engine.decision import decide
from .engine.identity import IdentityOutcome, Match, compare, normalize, resolve
from .schemas import (
    Attempt, CaptureObservations, CaseContext, CaseState, MediaAsset, DamageFinding, DamageType, Decision, DecisionLabel,
    EvidenceRef, FraudSignal, IdentityObservations, ObservationState, Observations, PanelPilotAnalysis, Panel, Provenance, ShotCode, ShotMark, VisionFinding, Workflow, utcnow,
)
from .storage import JsonStore, PrivateStorage
from .vision import ProviderUnavailable, get_provider
from .vision.base import PANELS_BY_SHOT, VISION_SHOTS, FrameInput, ViewCheck
from .vision import panelpilot
from . import assessment

EXTERIOR_PANELS = {p for panels in PANELS_BY_SHOT.values() for p in panels}
REASON_PRIORITY = ["CONTINUITY_GAP", "WRONG_VIEW", "SAME_SIDE", "GLARE", "DARK", "OCCLUDED", "TOO_FAR", "PARTIAL", "BLUR", "BLURRY", "SHORT_HOLD"]


@dataclass
class EffectiveShot:
    mark: ShotMark
    source: Attempt  # the attempt whose recording and frame hold this shot


def effective_shots(attempt: Attempt, load: Callable[[str], Attempt]) -> dict[ShotCode, EffectiveShot]:
    """Newest capture of each shot wins; shots not re-captured are carried from the previous attempt."""
    out: dict[ShotCode, EffectiveShot] = {}
    if attempt.carried_from:
        out.update(effective_shots(load(attempt.carried_from), load))
    if attempt.manifest:
        for m in attempt.manifest.marks:
            out[m.shot_code] = EffectiveShot(m, attempt)  # a skipped re-capture also overrides (still missing)
    return out


def _still(es: EffectiveShot, storage: PrivateStorage) -> Optional[bytes]:
    if es.mark.method == "skipped" or not es.mark.frame_id:
        return None
    key = f"{es.source.attempt_id}/frames/{es.mark.frame_id}"
    return storage.path(key).read_bytes() if storage.exists(key) else None


def _ts(es: EffectiveShot) -> tuple[int, bool]:
    chk = es.source.timestamp_checks.get(es.mark.frame_id or "", {})
    if chk.get("verified"):
        return chk["verified_offset_ms"], True
    return es.mark.capture_offset_ms, False


def vision_frames(shots: dict[ShotCode, EffectiveShot], attempt: Attempt, storage: PrivateStorage) -> list[FrameInput]:
    """Frames for THIS attempt that may go to the external model (never chassis or odometer)."""
    out = []
    for code, es in shots.items():
        if es.source.attempt_id != attempt.attempt_id or code not in VISION_SHOTS or not es.source.recording_media_id:
            continue
        data = _still(es, storage)
        if data is None:
            continue
        ts, ok = _ts(es)
        out.append(FrameInput(frame_id=es.mark.frame_id, shot_code=code, jpeg_or_png=data,
                              mime_type="image/png" if data[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg",
                              attempt_id=es.source.attempt_id, media_id=es.source.recording_media_id,
                              timestamp_ms=ts, timestamp_verified=ok))
    return out


def make_playback_derivative(attempt: Attempt, storage: PrivateStorage, db: JsonStore, rec_meta: dict) -> None:
    """Create a seekable playback copy, but only use it if its timeline matches the original for a verified still."""
    try:
        src = storage.path(rec_meta["storage_key"])
        mid = "m_" + hashlib_id(attempt.attempt_id)
        key = f"{attempt.attempt_id}/recording/{mid}.playback"
        dst = storage.path(key)
        dst.parent.mkdir(parents=True, exist_ok=True)
        dur = media.make_playback(src, dst, rec_meta["content_type"])
        if dur is None:
            return
        # timeline check: the same still must verify at (almost) the same time in both files
        probe = next((m for m in (attempt.manifest.marks if attempt.manifest else []) if m.method != "skipped" and m.frame_id
                      and attempt.timestamp_checks.get(m.frame_id, {}).get("verified")), None)
        if probe is not None:
            still = storage.path(f"{attempt.attempt_id}/frames/{probe.frame_id}").read_bytes()
            orig = attempt.timestamp_checks[probe.frame_id]["verified_offset_ms"]
            alt = media.verify_timestamp(dst, still, probe.capture_offset_ms, dur)
            if not alt.get("verified") or abs(alt["verified_offset_ms"] - orig) > 400:
                dst.unlink(missing_ok=True)
                attempt.capture_metadata["playback_derivative"] = {"used": False, "why": "timeline differs from the original", "orig_ms": orig, "alt": alt}
                return
        db.put("media", mid, MediaAsset(media_id=mid, attempt_id=attempt.attempt_id, kind="playback", content_type=rec_meta["content_type"],
                                        size_bytes=dst.stat().st_size, sha256=hashlib.sha256(dst.read_bytes()).hexdigest(), storage_key=key).model_dump(mode="json"))
        attempt.playback_media_id = mid
        attempt.capture_metadata["playback_derivative"] = {"used": True, "declared_duration_ms": media.declared_duration_ms(dst), "original_declared_duration_ms": media.declared_duration_ms(src)}
    except Exception as exc:  # playback copy is a convenience: never fail the analysis because of it
        attempt.capture_metadata["playback_derivative"] = {"used": False, "why": type(exc).__name__}


def hashlib_id(seed: str) -> str:
    return hashlib.sha1((seed + "playback").encode()).hexdigest()[:12]


def verify_media(attempt: Attempt, storage: PrivateStorage, rec_key: str) -> Optional[str]:
    """Decode the recording and verify each new still's timestamp. Returns an integrity failure or None."""
    assert attempt.manifest
    path = storage.path(rec_key)
    dur = media.decode_duration_ms(path)
    if dur is None:
        return "MEDIA_UNDECODABLE"
    attempt.decoded_duration_ms = dur

    def one(m: ShotMark) -> tuple[str, dict]:
        if m.capture_offset_ms > dur + 4000:
            return m.frame_id, {"verified": False, "reason": "offset beyond decoded duration", "recorder_offset_ms": m.capture_offset_ms}
        still = storage.path(f"{attempt.attempt_id}/frames/{m.frame_id}").read_bytes()
        return m.frame_id, media.verify_timestamp(path, still, m.capture_offset_ms, dur)

    todo = [m for m in attempt.manifest.marks if m.method != "skipped" and m.frame_id]
    with ThreadPoolExecutor(max_workers=4) as ex:
        for fid, res in ex.map(one, todo):
            attempt.timestamp_checks[fid] = res
    return None


def fixture_not_allowed(db, case_id: str) -> bool:
    """Fixture results may only appear on seeded demo cases while demo mode is on. Anything else is a real inspection."""
    if os.environ.get("PS03_ALLOW_FIXTURE", "1") == "0":   # a deployment that must show real results only
        return True
    return (not insurer.demo_mode()) or (not (db.get("cases", case_id) or {}).get("seeded", True))


def run_vision(frames: list[FrameInput], consent: bool, db=None) -> tuple[list[VisionFinding], dict[str, ViewCheck], str, str, list[dict], str]:
    """Returns findings, views by frame_id, status, note, usage, view provenance."""
    provider = get_provider()
    is_real = provider.provenance is Provenance.REAL_MODEL
    prov = "REAL_MODEL" if is_real else "FIXTURE"
    if is_real:
        if os.environ.get("PS03_EXTERNAL_VISION_ON_UPLOADS") != "1":
            return [], {}, "blocked", "External model call blocked: operator has not set PS03_EXTERNAL_VISION_ON_UPLOADS=1.", [], prov
        if not consent:
            return [], {}, "blocked", "External model call blocked: the customer did not consent to AI analysis of their frames.", [], prov
    cap = int(os.environ.get("PS03_MAX_VISION_CALLS", "10"))
    workers = int(os.environ.get("PS03_VISION_WORKERS", "2"))
    findings: list[VisionFinding] = []
    views: dict[str, ViewCheck] = {}
    usage: list[dict] = []
    errors: list[str] = []

    def one(fr: FrameInput):
        try:
            from dataclasses import asdict
            from .vision.base import ProviderResult
            from .vision.gemini import PROMPT_VERSION
            key = assessment.fingerprint({"image": hashlib.sha256(fr.jpeg_or_png).hexdigest(), "frame": fr.frame_id,
                "attempt": fr.attempt_id, "media": fr.media_id, "timestamp": fr.timestamp_ms,
                "timestamp_verified": fr.timestamp_verified, "shot": fr.shot_code.value,
                "provider": provider.name, "model": provider.model_id, "prompt": PROMPT_VERSION,
                "policy": assessment.policy()})
            cached = db.get("vision_cache", key) if db else None
            if cached:
                result = ProviderResult([VisionFinding(**f) for f in cached["findings"]], provider.name, provider.model_id,
                    provider.provenance, view=ViewCheck(**cached["view"]) if cached["view"] else None,
                    usage={"cached": True, "original_usage": cached["usage"]})
            else:
                result = provider.analyze_frame(fr)
                if db:
                    db.put("vision_cache", key, {"attempt_id": fr.attempt_id, "created_at": utcnow().isoformat(),
                        "findings": [f.model_dump(mode="json") for f in result.findings],
                        "view": asdict(result.view) if result.view else None, "usage": result.usage})
            return fr, result, None
        except ProviderUnavailable as exc:
            return fr, None, f"{exc} Needed: {exc.needed}"
        except Exception as exc:  # timeouts, HTTP errors: panels stay unverified, nothing is invented
            return fr, None, f"vision call failed: {type(exc).__name__}"

    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        for fr, res, err in ex.map(one, frames[:cap]):
            if err:
                errors.append(f"{fr.shot_code.value}: {err}")
                continue
            findings += res.findings
            if res.view is not None:
                views[fr.frame_id] = res.view
            usage.append({"frame_id": fr.frame_id, "model": res.model_id, **res.usage, "provenance": res.provenance.value})
    status = "error" if errors and not usage else ("real" if is_real else "fixture")
    note = "FIXTURE RESPONSE: not a real model result" if not is_real else f"model {provider.model_id}"
    if errors:
        note += " | partial failures (those frames stay unverified): " + "; ".join(errors[:3])
    return findings, views, status, note, usage, prov


def _identity_reads(attempt: Attempt, shots: dict[ShotCode, EffectiveShot], storage: PrivateStorage) -> None:
    """Local OCR on new FRONT/REAR/CHASSIS/ODOMETER stills. Carried shots keep their earlier reads."""
    jobs = {ShotCode.FRONT: ("plate_front", identity_ocr.read_plate), ShotCode.REAR: ("plate_rear", identity_ocr.read_plate),
            ShotCode.CHASSIS_NUMBER: ("chassis", identity_ocr.read_chassis_last6), ShotCode.ODOMETER: ("odometer", identity_ocr.read_odometer)}
    for code, (key, fn) in jobs.items():
        es = shots.get(code)
        if es is None or es.source.attempt_id != attempt.attempt_id:
            continue
        data = _still(es, storage)
        if data is None:
            continue
        try:
            attempt.identity_reads[key] = {**fn(data), "frame_id": es.mark.frame_id, "engine": "rapidocr-onnx (local)"}
        except Exception as exc:  # OCR failure is not "unreadable plate": identity stays unchecked -> human review
            attempt.identity_reads[key] = {"readable": None, "error": type(exc).__name__, "frame_id": es.mark.frame_id}


def _merged_reads(shots: dict[ShotCode, EffectiveShot]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for code, key in ((ShotCode.FRONT, "plate_front"), (ShotCode.REAR, "plate_rear"), (ShotCode.CHASSIS_NUMBER, "chassis"), (ShotCode.ODOMETER, "odometer")):
        es = shots.get(code)
        if es and es.mark.method != "skipped":
            r = es.source.identity_reads.get(key)
            if r is not None:
                out[key] = r
    return out


def build_identity(reads: dict[str, dict], shots: dict[ShotCode, EffectiveShot], seed: dict, scope=None) -> IdentityObservations:
    declared_plate, declared_chassis = seed["plate_declared"], seed["chassis_last6"]
    chassis_left_out = (scope is not None and ShotCode.CHASSIS_NUMBER not in scope) or not _is_missing(shots, ShotCode.CHASSIS_NUMBER) and ShotCode.CHASSIS_NUMBER in shots and shots[ShotCode.CHASSIS_NUMBER].mark.method == "skipped"
    if chassis_left_out:   # left out on purpose in a demo test (exterior-only scope, or the demo bypass): identity is not checked, not 'unreadable'
        return IdentityObservations(checked=False, plate_declared=declared_plate, chassis_declared=declared_chassis)
    if any(r.get("readable") is None for r in reads.values()):  # OCR crashed: do not pretend
        return IdentityObservations(checked=False, plate_declared=declared_plate, chassis_declared=declared_chassis)
    present = lambda c: c in shots and shots[c].mark.method != "skipped"  # noqa: E731
    f, r = reads.get("plate_front"), reads.get("plate_rear")
    unreadable = []
    if present(ShotCode.FRONT) and not (f and f["readable"]):
        unreadable.append("FRONT")
    if present(ShotCode.REAR) and not (r and r["readable"]):
        unreadable.append("REAR")
    texts = [normalize(x["text"]) for x in (f, r) if x and x["readable"]]
    plate_read, conflict = (texts[0] if texts else None), False
    if len(texts) == 2 and texts[0] != texts[1]:
        # one-character front/rear disagreement where one side equals the declaration is an OCR slip on the other
        match = [t for t in texts if compare(t, declared_plate) is Match.MATCH]
        if len(match) == 1 and compare(texts[0], texts[1]) is Match.SLIP:
            plate_read = match[0]
        else:
            conflict, plate_read = True, texts[0]
    c = reads.get("chassis")
    chassis_read = c["text"] if c and c["readable"] else None
    return IdentityObservations(checked=True, plate_declared=declared_plate, plate_read=plate_read,
                                chassis_declared=declared_chassis, chassis_read=chassis_read,
                                plate_unreadable=unreadable, plate_conflict=conflict)


def run_shot_checks(attempt: Attempt, shots: dict[ShotCode, EffectiveShot], views: dict[str, ViewCheck], vprov: str, storage: PrivateStorage) -> None:
    gaps = [g.model_dump() for g in (attempt.manifest.gaps if attempt.manifest else [])]
    for code, es in shots.items():
        if es.source.attempt_id != attempt.attempt_id:
            continue
        still = _still(es, storage)
        view = views.get(es.mark.frame_id or "")
        if code in (ShotCode.CHASSIS_NUMBER, ShotCode.ODOMETER):  # read locally: the OCR result is the view check
            read = attempt.identity_reads.get("chassis" if code is ShotCode.CHASSIS_NUMBER else "odometer", {})
            view = ViewCheck(view=code.value if read.get("readable") else "UNKNOWN", cues="local OCR")
            chk = checks.check_shot(es.mark, still, view, "LOCAL_OCR", gaps)
            if code is ShotCode.ODOMETER:
                chk["unverified"] = []  # advisory only
        else:
            chk = checks.check_shot(es.mark, still, view, vprov, gaps)
        attempt.shot_checks[code.value] = chk
    flag_same_side(attempt, shots, storage)


def flag_same_side(attempt: Attempt, shots: dict[ShotCode, EffectiveShot], storage: PrivateStorage) -> None:
    """The customer must not shoot the same side twice (left and right looking identical). Compares opposite-side stills by
    appearance and, when the phone reported it, by compass heading. Flags the shot from THIS attempt that came later."""
    if os.environ.get("PS03_SIDE_CHECK", "1") == "0" or (attempt.manifest and (attempt.manifest.device or {}).get("synthetic_stream")):
        return
    th = thresholds().frame
    info: dict[ShotCode, tuple[int, Optional[float], EffectiveShot, str]] = {}
    for code, es in shots.items():
        data = _still(es, storage)
        if data is not None and es.mark.method != "skipped":
            info[code] = (checks.dhash(data), (es.mark.client_quality or {}).get("heading"), es, hashlib.sha256(data).hexdigest())
    for a, b in checks.OPPOSITE_PAIRS:
        if a not in info or b not in info:
            continue
        (ha, hda, esa, sha_a), (hb, hdb, esb, sha_b) = info[a], info[b]
        dist = checks.hamming(ha, hb)
        heading_same = hda is not None and hdb is not None and checks.circ_diff(hda, hdb) < th.get("same_side_min_heading_diff", 60)
        if not (dist <= th.get("same_side_max_hamming", 8) or heading_same):
            continue
        mine_a, mine_b = esa.source.attempt_id == attempt.attempt_id, esb.source.attempt_id == attempt.attempt_id
        if mine_a and mine_b:
            target, other = (b, a) if esb.mark.capture_offset_ms >= esa.mark.capture_offset_ms else (a, b)
        elif mine_b:
            target, other = b, a
        elif mine_a:
            target, other = a, b
        else:
            continue
        chk = attempt.shot_checks.get(target.value)
        if chk is not None and sha_a != sha_b and not (dist <= th.get("same_side_max_hamming", 8) and heading_same):
            # One weak hint can be a symmetric car or a drifting sensor. It is not
            # proof of reuse; preserve uncertainty for evidence review instead.
            chk.setdefault("unverified", []).append("SIDE_IDENTITY_UNCERTAIN")
            chk.update(usable=False, same_side_as=other.value, same_side_hash_distance=dist, same_side_heading_match=heading_same)
            continue
        if chk is not None and "SAME_SIDE" not in chk["reasons"]:
            chk["reasons"].append("SAME_SIDE")
            chk.update(usable=False, same_side_as=other.value, same_side_hash_distance=dist, same_side_heading_match=heading_same)


def _test_scope(attempt: Attempt):
    """Views a scoped attempt covers, or None for a normal one. Only the demo exterior-only test creates a fresh (not carried) attempt with a subset of views;
    a real re-shoot always carries evidence from an earlier attempt, so this never changes how re-shoots are judged."""
    return set(attempt.required_shots) if attempt.required_shots and not attempt.carried_from else None


DEMO_BYPASS_SHOTS = {ShotCode.ROOF_AND_GLASS, ShotCode.ODOMETER, ShotCode.CHASSIS_NUMBER, ShotCode.ENGINE_BAY}


def _is_missing(shots: dict, code: ShotCode, scope=None) -> bool:
    """A shot is missing when it is absent or skipped. DEMO ONLY: views 9 to 12 skipped with `demo_bypass` do not count,
    and only while demo mode is on. In production the same mark is an ordinary skipped shot.
    `scope` (a demo exterior-only test attempt) also excludes the views that attempt left out on purpose."""
    if scope is not None and code not in scope:
        return False
    es = shots.get(code)
    if es is None:
        return True
    if es.mark.method != "skipped":
        return False
    return not (es.mark.skip_reason == "demo_bypass" and code in DEMO_BYPASS_SHOTS and insurer.demo_mode())


def build_observations(attempt: Attempt, shots: dict[ShotCode, EffectiveShot], findings: list[VisionFinding], seed: dict,
                       integrity_failure: Optional[str], fraud_signals: Optional[list[FraudSignal]] = None,
                       capture_age_hours: Optional[float] = None) -> Observations:
    sc = lambda c: shots[c].source.shot_checks.get(c.value, {})  # noqa: E731
    scope = _test_scope(attempt)   # a demo exterior-only test attempt is not asked for the views it left out on purpose
    missing = [s for s in ShotCode if _is_missing(shots, s, scope)]
    unusable: dict[ShotCode, str] = {}
    unverified: list[str] = []
    usable_frames: set[str] = set()
    for code, es in shots.items():
        if es.mark.method == "skipped":
            continue
        chk = sc(code)
        if chk.get("reasons"):
            unusable[code] = next((r for r in REASON_PRIORITY if r in chk["reasons"]), chk["reasons"][0])
        elif chk.get("unverified") and code is not ShotCode.ODOMETER:
            unverified.append(f"VIEW:{code.value}")
        elif not chk and code in PANELS_BY_SHOT:
            unverified.append(f"VIEW:{code.value}")
        if chk and not chk.get("reasons") and not chk.get("unverified") and es.mark.frame_id:
            usable_frames.add(es.mark.frame_id)
    lumas = [shots[c].mark.client_quality.get("luma") for c in shots
             if shots[c].mark.client_quality and shots[c].mark.client_quality.get("luma") is not None]
    lighting = round(sum(lumas) / len(lumas), 3) if lumas else None

    per: dict[Panel, list[VisionFinding]] = {}
    for f in findings:
        if f.frame_id in usable_frames:  # a wrong-view or unverified frame cannot cover a panel
            per.setdefault(f.panel, []).append(f)
    damage: list[DamageFinding] = []
    uncertain: list[Panel] = []
    for panel in sorted(EXTERIOR_PANELS, key=lambda p: p.value):
        fs = per.get(panel, [])
        states = {f.state for f in fs}
        for kind in {assessment.finding_type(f) for f in fs}:
            typed = [f for f in fs if assessment.finding_type(f) == kind]
            if kind.value not in assessment.required_types(panel):
                if any(f.state in assessment.FOUND | assessment.POSSIBLE for f in typed):
                    uncertain.append(panel)
                continue
            found = [f for f in typed if f.state in assessment.FOUND]
            if found:
                best = max(found, key=lambda f: (f.severity_proposal or 0, f.confidence or 0))
                if best.severity_proposal is None or not all(e.timestamp_verified for e in best.evidence) or (best.provenance is Provenance.REAL_MODEL and (best.confidence is None or best.confidence < assessment.policy()["finding_score_min"])):
                    uncertain.append(panel)
                else:
                    damage.append(DamageFinding(panel=panel, damage_type=kind, severity=best.severity_proposal,
                                                provenance=best.provenance, evidence=best.evidence))
            if any(f.state in assessment.POSSIBLE or f.state is ObservationState.UNABLE_TO_VERIFY for f in typed):
                uncertain.append(panel)
        if not states or states == {ObservationState.UNABLE_TO_VERIFY}:
            unverified.append(f"PANEL:{panel.value}")
    attempt.panel_assessments = assessment.ledger(shots, findings)
    if attempt.inference_status == "real":
        for row in attempt.panel_assessments:
            if row["status"] in ("NOT_CAPTURED", "RECAPTURE_REQUIRED", "HUMAN_REVIEW_REQUIRED") or any(v in ("NOT_ASSESSED", "HUMAN_REVIEW_REQUIRED") for v in row["damage_types"].values()):
                unverified.append(f"ASSESSMENT:{row['panel']}")
        if not assessment.automation_ready():
            unverified.append("AUTOMATION_NOT_VALIDATED")
    for code, es in shots.items():  # an unverified timestamp blocks automatic approval
        if es.mark.method != "skipped" and code in PANELS_BY_SHOT and not es.source.timestamp_checks.get(es.mark.frame_id or "", {}).get("verified"):
            unverified.append(f"TIMESTAMP:{code.value}")
    own = [m for m in (attempt.manifest.marks if attempt.manifest else []) if m.method != "skipped"]
    th = thresholds().frame
    if attempt.decoded_duration_ms is not None and own and attempt.decoded_duration_ms < th.get("min_recording_ms", 10000) * len(own) / 12:
        unverified.append("DURATION_TOO_SHORT")
    if attempt.manifest and attempt.manifest.gaps:
        # Gaps between views can hide a vehicle switch even when no marked shot overlaps them.
        unverified.append("RECORDING_CONTINUITY")
    reads = _merged_reads(shots)
    return Observations(
        context=CaseContext(case_id=attempt.case_id, idv_inr=seed.get("idv_inr"), prior_failed_submissions=attempt.number - 1),
        capture=CaptureObservations(lighting_score=lighting, missing_shots=missing, unusable_shots=unusable,
                                    interrupted=bool(attempt.manifest and attempt.manifest.gaps), capture_age_hours=capture_age_hours),
        identity=build_identity(reads, shots, seed, scope),
        damage=damage, uncertain_findings=sorted(set(uncertain), key=lambda p: p.value), unverified_checks=sorted(set(unverified)), integrity_failure=integrity_failure,
        fraud_signals=fraud_signals or [],
    )


def state_for(dec: Decision) -> CaseState:
    if dec.workflow is Workflow.SURVEYOR:
        return CaseState.SURVEY_REQUIRED
    if dec.workflow is not Workflow.NONE:
        return CaseState.REVIEW_PENDING
    if dec.recommendation is DecisionLabel.RESHOOT:
        return CaseState.RESHOOT_REQUIRED
    return CaseState.DECIDED


def _refs(shots: dict[ShotCode, EffectiveShot]) -> dict[ShotCode, EvidenceRef]:
    out = {}
    for code, es in shots.items():
        if es.mark.method != "skipped" and es.mark.frame_id and es.source.recording_media_id:
            ts, _ = _ts(es)
            out[code] = EvidenceRef(attempt_id=es.source.attempt_id, media_id=es.source.recording_media_id, shot_code=code,
                                    timestamp_ms=ts, frame_id=es.mark.frame_id, timestamp_verified=_check_for_ts(es))
    return out


def _check_for_ts(es: EffectiveShot) -> bool:
    return bool(es.source.timestamp_checks.get(es.mark.frame_id or "", {}).get("verified"))


def compute_fraud(a: Attempt, shots: dict[ShotCode, EffectiveShot], findings: list[VisionFinding], seed: dict, load: Callable[[str], Attempt],
                  storage: PrivateStorage, rec_path, received) -> tuple[list[FraudSignal], Optional[float]]:
    """Runs the four checks. Saves every signal on the attempt with its supporting frames and capture metadata."""
    refs = _refs(shots)
    signals: list[FraudSignal] = []
    reads = _merged_reads(shots)
    ident = build_identity(reads, shots, seed, _test_scope(a))
    # 1. wrong vehicle: only when both readable plate and chassis differ
    if ident.checked:
        outcome, _, _ = resolve(ident)
        sig = fraud.vehicle_signal(outcome, ident.plate_read, ident.chassis_read, ident.plate_declared, ident.chassis_declared,
                                   [refs[c] for c in (ShotCode.FRONT, ShotCode.REAR, ShotCode.CHASSIS_NUMBER) if c in refs])
        if sig:
            signals.append(sig)
    # 2. old video: session timing vs the recording's own clock (staging override only when explicitly enabled)
    staging = (a.manifest.device or {}).get("staging_capture_age_hours") if a.manifest else None
    creation = fraud.container_creation_time(rec_path)
    any_refs = list(refs.values())[:3]
    age, sig, meta = fraud.old_video(a.created_at, received, creation, staging, any_refs)
    a.capture_metadata = {**a.capture_metadata, **meta}   # keep the playback-derivative record
    if sig:
        signals.append(sig)
    # 3. screen replay: needs two different artefact kinds in two or more frames
    own = {c: (_still(es, storage), refs[c]) for c, es in shots.items() if es.source.attempt_id == a.attempt_id and c in refs and c in PANELS_BY_SHOT}
    own = {c: v for c, v in own.items() if v[0]}
    sig, smeta = fraud.screen_replay(own)
    a.capture_metadata["screen_replay"] = smeta
    if sig:
        signals.append(sig)
    # 4. concealment: only with evidence (repeat omission, or damage next to the omitted/rushed angle)
    prev_missing: set[ShotCode] = set()
    if a.carried_from:
        prev_shots = effective_shots(load(a.carried_from), load)
        prev_missing = {s for s in ShotCode if _is_missing(prev_shots, s)}
    scope = _test_scope(a)
    missing_now = [s for s in ShotCode if _is_missing(shots, s, scope)]
    weak = {c: next((r for r in a.shot_checks.get(c.value, {}).get("reasons", []) if r in ("PARTIAL", "SHORT_HOLD")), "") for c in shots}
    weak = {c: r for c, r in weak.items() if r}
    signals += fraud.concealment(missing_now, prev_missing, findings, weak, refs)
    a.fraud_signals = signals
    return signals, age


def link_replacements(a: Attempt, shots: dict[ShotCode, EffectiveShot], load: Callable[[str], Attempt]) -> None:
    """Replacement clips link to the new attempt; kept evidence stays linked to the attempt it came from."""
    prev = effective_shots(load(a.carried_from), load) if a.carried_from else {}
    for code, es in shots.items():
        if es.source.attempt_id == a.attempt_id:
            old = prev.get(code)
            if old is not None:
                a.replaces[code.value] = {"attempt_id": old.source.attempt_id, "frame_id": old.mark.frame_id,
                                          "recording_media_id": old.source.recording_media_id, "earlier_state": old.mark.method}
        else:
            a.carried_shots[code.value] = es.source.attempt_id


def process_attempt(attempt_id: str, db: JsonStore, storage: PrivateStorage, seed_for: Callable[[str], dict]) -> None:
    """Runs in the background after finalize returns. Idempotent: only acts on ANALYZING attempts."""
    load = lambda i: Attempt(**db.get("attempts", i))  # noqa: E731
    a = load(attempt_id)
    if a.state is not CaseState.ANALYZING:
        return
    rec_meta = db.get("media", a.recording_media_id)
    integrity = verify_media(a, storage, rec_meta["storage_key"])
    if integrity is None:
        make_playback_derivative(a, storage, db, rec_meta)
    shots = effective_shots(a, load)
    findings: list[VisionFinding] = []
    status, note, usage = "not_run", "", []
    signals: list[FraudSignal] = []
    age: Optional[float] = None
    link_replacements(a, shots, load)
    if integrity is None:
        _identity_reads(a, shots, storage)
        frames = vision_frames(shots, a, storage)
        new_findings, views, status, note, usage, vprov = run_vision(frames, bool(a.manifest and a.manifest.consent_external_vision), db)
        if status == "fixture" and fixture_not_allowed(db, a.case_id):
            # Scripted fixture output is only for labelled demo cases. A real inspection must never get it, even when the real model failed.
            new_findings, views, usage, vprov = [], {}, [], "UNAVAILABLE"
            status = "unavailable"
            note = "No real vision model ran for this inspection. Fixture output is used only for labelled demo cases, so nothing was substituted and this evidence goes to a person."
        run_shot_checks(a, shots, views, vprov, storage)
        findings = list(new_findings)
        for es in shots.values():  # carried shots keep the findings they were observed with
            if es.source.attempt_id != a.attempt_id:
                findings += [f for f in es.source.findings if f.frame_id == es.mark.frame_id]
        signals, age = compute_fraud(a, shots, findings, seed_for(a.case_id), load, storage, storage.path(rec_meta["storage_key"]), utcnow())
    else:
        note = f"analysis skipped: {integrity}"
    a.findings = findings
    a.inference_status, a.inference_note = status, note  # type: ignore[assignment]
    observations = build_observations(a, shots, findings, seed_for(a.case_id), integrity, signals, age)
    if status == "fixture" and fixture_not_allowed(db, a.case_id):
        observations.unverified_checks.append("FIXTURE_CANNOT_VERIFY_REAL_VEHICLE")
    if status == "unavailable":
        observations.unverified_checks.append("VISION_UNAVAILABLE")
    a.analysis_version = {"policy": assessment.policy()["version"], "policy_hash": assessment.fingerprint(assessment.policy()),
        "recording_sha256": rec_meta.get("sha256"), "models": sorted({f.model_id for f in findings}),
        "prompt": "vehicle-evidence-v2", "automation_validated": assessment.automation_ready()}
    a.decision = decide(observations)
    if integrity is None:
        try:  # PanelPilot is advisory and reviewer-only: its failure must never change an automatic outcome
            a.panelpilot = panelpilot.analyze(frames, a.shot_checks)
        except Exception:  # noqa: BLE001
            logging.getLogger(__name__).exception("PanelPilot analysis failed")
            a.panelpilot = PanelPilotAnalysis(model_id=panelpilot.MODEL_ID, status="error")
    if not (a.manifest and (a.manifest.device or {}).get("gps")):
        a.decision.advisories.append("GPS_NOT_AVAILABLE")   # advisory only: never a fraud signal on its own
    a.finalized_at = utcnow()
    a.state = state_for(a.decision)
    a.audit.append({"at": utcnow().isoformat(), "event": "ANALYSIS_COMPLETE", "recommendation": a.decision.recommendation.value if a.decision.recommendation else None, "workflow": a.decision.workflow.value})
    with db.transaction():
        case = db.get("cases", a.case_id)
        if not case.get("attempts") or case["attempts"][-1] != attempt_id:
            a.audit.append({"at": utcnow().isoformat(), "event": "STALE_ANALYSIS_NOT_PUBLISHED"})
            db.put("attempts", attempt_id, a.model_dump(mode="json"))
            return
        case["state"] = a.state.value
        case["revision"] = case.get("revision", 0) + 1
        db.put("usage", attempt_id, {"attempt_id": attempt_id, "calls": usage})
        db.put("attempts", attempt_id, a.model_dump(mode="json"))
        db.put("cases", a.case_id, case)
        workflow.after_analysis(db, a)
        insurer.on_attempt_update(a)
