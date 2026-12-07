"""Evidence coverage and damage capability ledger. No missing evidence can become a clean panel."""
import hashlib
import json
import os
from functools import lru_cache
from pathlib import Path

from .config import config_dir
from .schemas import DamageType, ObservationState, Panel, Provenance
from .vision.base import PANELS_BY_SHOT

FOUND = {ObservationState.DENT_FOUND, ObservationState.DAMAGE_FOUND}
POSSIBLE = {ObservationState.POSSIBLE_DENT, ObservationState.POSSIBLE_DAMAGE}
CLEAR = {ObservationState.NO_DENT_VISIBLE, ObservationState.NO_DAMAGE_VISIBLE}
VISIBILITY_FAILURES = {"GLARE", "BLUR", "OCCLUDED", "TOO_FAR", "PARTIAL", "DARK"}


@lru_cache
def policy():
    p = json.loads((config_dir() / "assessment.json").read_text())
    # Fail closed on a bad local configuration, including strings masquerading as booleans.
    for key in ("view_score_min", "finding_score_min"):
        if type(p.get(key)) not in (int, float) or not 0 < p[key] <= 1:
            raise ValueError(f"Invalid assessment policy: {key}")
    p["required_damage_types"] = [DamageType(t).value for t in p["required_damage_types"]]
    p["damage_types_by_panel"] = {Panel(panel).value: [DamageType(t).value for t in kinds] for panel, kinds in p.get("damage_types_by_panel", {}).items()}
    return p


def automation_ready():
    p = policy()
    if p.get("automation_enabled") is not True or p.get("calibration", {}).get("validated") is not True or not p["calibration"].get("report"):
        return False
    # A non-empty filename is not calibration evidence. Approval is bound to the
    # actual model, prompt and routing thresholds so an upgrade invalidates it.
    from .vision.gemini import DEFAULT_MODEL, PROMPT_VERSION
    try:
        path = Path(p["calibration"]["report"])
        if not path.is_absolute():
            path = config_dir().parent / path
        report = json.loads(path.read_text())
    except (OSError, ValueError, TypeError):
        return False
    return (report.get("approved") is True and report.get("independent_evaluation") is True
            and report.get("model_id") == os.environ.get("PS03_GEMINI_MODEL", DEFAULT_MODEL)
            and report.get("prompt_version") == PROMPT_VERSION
            and report.get("policy_version") == p["version"]
            and report.get("routing_policy_hash") == routing_policy_hash(p))


def routing_policy_hash(p=None):
    p = p or policy()
    return fingerprint({k: p[k] for k in ("required_damage_types", "damage_types_by_panel", "view_score_min", "finding_score_min")})


def required_types(panel):
    return policy()["damage_types_by_panel"].get(str(panel), policy()["required_damage_types"])


def fingerprint(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode()).hexdigest()


def finding_type(f):
    return f.damage_type or DamageType.DENT


def ledger(shots, findings):
    """Keep source attempts/timestamps for carried evidence. Only verified views cover a panel.

    `shots` are EffectiveShot values; this deliberately consumes server checks, never client labels.
    A positive finding is retained even if another frame looks clean. An unable/conflicting
    observation cannot be erased by selecting a more convenient frame.
    """
    panels = sorted({p for ps in PANELS_BY_SHOT.values() for p in ps}, key=lambda p: p.value)
    rows = []
    for panel in panels:
        sources, usable, recapture = [], set(), []
        for code, es in shots.items():
            if panel not in PANELS_BY_SHOT.get(code, []) or es.mark.method == "skipped":
                continue
            chk = es.source.shot_checks.get(code.value, {})
            fid = es.mark.frame_id
            ts = es.source.timestamp_checks.get(fid or "", {})
            visible = chk.get("panel_assessability", {}).get(panel.value, "UNKNOWN")
            source = {"shot_code": code.value, "attempt_id": es.source.attempt_id, "frame_id": fid,
                      "media_id": es.source.recording_media_id, "frame_media_id": es.source.frame_media_ids.get(fid),
                      "timestamp_ms": ts.get("verified_offset_ms", es.mark.capture_offset_ms),
                      "timestamp_verified": bool(ts.get("verified")), "visibility": visible,
                      "view_verified": bool(chk.get("usable"))}
            sources.append(source)
            if chk.get("reasons") or visible in VISIBILITY_FAILURES:
                recapture.append({"shot_code": code.value, "reasons": chk.get("reasons", []) + ([visible] if visible in VISIBILITY_FAILURES else [])})
            if chk.get("usable") and ts.get("verified") and visible == "ASSESSABLE":
                usable.add((es.source.attempt_id, fid))
        matched = [f for f in findings if (next((e.attempt_id for e in f.evidence), None) or
                   next((s["attempt_id"] for s in sources if s["frame_id"] == f.frame_id), None), f.frame_id) in usable and f.panel == panel]
        types = {}
        for kind in required_types(panel):
            fs = [f for f in matched if finding_type(f).value == kind]
            states = {f.state for f in fs}
            if states & (FOUND | POSSIBLE):
                types[kind] = "DAMAGE_SUSPECTED"
            elif any(f.state == ObservationState.UNABLE_TO_VERIFY for f in fs):
                types[kind] = "HUMAN_REVIEW_REQUIRED"
            elif any(f.provenance is Provenance.REAL_MODEL and f.state in CLEAR and (f.confidence is None or f.confidence < policy()["finding_score_min"]) for f in fs):
                types[kind] = "HUMAN_REVIEW_REQUIRED"
            elif states & CLEAR:
                types[kind] = "ASSESSED_NO_DAMAGE_OBSERVED"
            else:
                types[kind] = "NOT_ASSESSED"
        if not sources:
            status = "NOT_CAPTURED"
        elif recapture and not usable:
            status = "RECAPTURE_REQUIRED"
        elif "DAMAGE_SUSPECTED" in types.values():
            status = "DAMAGE_SUSPECTED"
        elif not usable or any(t != "ASSESSED_NO_DAMAGE_OBSERVED" for t in types.values()):
            status = "HUMAN_REVIEW_REQUIRED"
        else:
            status = "ASSESSED_NO_DAMAGE_OBSERVED"
        if status == "ASSESSED_NO_DAMAGE_OBSERVED" and any(f.provenance is Provenance.REAL_MODEL for f in matched) and not automation_ready():
            status = "HUMAN_REVIEW_REQUIRED"
        rows.append({"panel": panel.value, "status": status, "damage_types": types, "sources": sources,
                     "recapture": recapture, "policy_version": policy()["version"]})
    return rows


def approval_blockers(attempt):
    rows = {r.get("panel"): r for r in attempt.panel_assessments}
    required = {p.value for panels in PANELS_BY_SHOT.values() for p in panels}
    resolved = {"ASSESSED_NO_DAMAGE_OBSERVED", "DAMAGE_CONFIRMED"}
    blocked = []
    for panel in sorted(required):
        row = rows.get(panel)
        if (not row or row.get("status") not in resolved
                or any(row.get("damage_types", {}).get(k) not in resolved for k in required_types(panel))
                or (not automation_ready() and not row.get("reviewed_evidence"))):
            blocked.append(panel)
    return blocked
