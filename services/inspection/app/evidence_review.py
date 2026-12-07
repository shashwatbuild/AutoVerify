"""Audited reviewer dispositions: review evidence, request clearer views, or arrange a survey.

    A desk reviewer cannot turn a known unusable or unverified timestamp into clean evidence.
"""
import hashlib
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

from . import assessment, auth, insurer, workflow
from .schemas import BBox, CaseState, DamageFinding, DamageType, EvidenceRef, Panel, Provenance, ShotCode, Workflow, utcnow


class EvidenceReview(BaseModel):
    request_id: str = Field(min_length=8, max_length=100, pattern=r"^[a-zA-Z0-9_-]+$")
    expected_revision: int
    action: Literal["ASSESS_PANEL", "REQUEST_RECAPTURE", "SURVEYOR"]
    reason: str = Field(min_length=8, max_length=2000)
    panel: Panel | None = None
    outcome: Literal["NO_DAMAGE_OBSERVED", "DAMAGE_CONFIRMED", "UNABLE_TO_VERIFY"] | None = None
    frame_ids: list[str] = Field(default_factory=list, max_length=12)
    assessed_damage_types: list[DamageType] = Field(default_factory=list)
    view_confirmed: bool = False
    visibility_confirmed: bool = False
    damage_type: DamageType | None = None
    severity: int | None = Field(default=None, ge=1, le=3)
    bbox: BBox | None = None
    shots: list[ShotCode] = Field(default_factory=list, max_length=12)


def router(db, load_attempt, load_case, reviewer_only, lock):
    api = APIRouter()

    @api.post("/api/review/attempts/{attempt_id}/evidence-review")
    def review(attempt_id: str, body: EvidenceReview, role: str = Depends(reviewer_only), authorization: str | None = Header(None)):
        key = hashlib.sha256(f"{attempt_id}:{body.request_id}".encode()).hexdigest()
        digest = assessment.fingerprint(body.model_dump(mode="json"))
        with lock, db.transaction():
            a = load_attempt(attempt_id)
            case = load_case(a.case_id)
            if not a.decision or (a.decision.workflow is Workflow.FRAUD_DESK and role != "fraud_desk"):
                raise HTTPException(403, "This evidence is not available for this role.")
            old = db.get("evidence_review_requests", key)
            if old:
                if old["digest"] != digest:
                    raise HTTPException(409, "Request id already used for another review.")
                return old["result"]
            if a.confirmed or a.state not in (CaseState.REVIEW_PENDING, CaseState.RESHOOT_REQUIRED) or case.attempts[-1] != attempt_id or body.expected_revision != case.revision:
                raise HTTPException(409, "Case changed or is no longer awaiting review. Reload it.")
            reason = body.reason.strip()
            if len(reason) < 8:
                raise HTTPException(422, "Explain the evidence assessment in a sentence.")
            actor = auth.staff_identity(authorization)
            event = {"at": utcnow().isoformat(), "event": "EVIDENCE_REVIEW", "action": body.action, "role": role, "by": actor, "reason": reason,
                     "request_id": body.request_id, "panel": body.panel, "outcome": body.outcome, "frame_ids": body.frame_ids}
            if body.action == "ASSESS_PANEL":
                row = next((r for r in a.panel_assessments if r["panel"] == body.panel), None)
                if not row or not body.outcome:
                    raise HTTPException(422, "Select a panel and its evidence outcome.")
                if body.outcome == "UNABLE_TO_VERIFY":
                    row.update(status="HUMAN_REVIEW_REQUIRED", reviewer_note=reason)
                else:
                    sources = [s for s in row["sources"] if s["frame_id"] in body.frame_ids]
                    safe = []
                    for s in sources:
                        source = load_attempt(s["attempt_id"])
                        chk = source.shot_checks.get(s["shot_code"], {})
                        if s["timestamp_verified"] and not chk.get("reasons"):
                            safe.append(s)
                    if not body.view_confirmed or not body.visibility_confirmed or not body.frame_ids or {s["frame_id"] for s in safe} != set(body.frame_ids):
                        raise HTTPException(422, "Use timestamp-verified, usable panel evidence and explicitly confirm the view and visibility. Otherwise request a recapture or survey.")
                    if body.outcome == "NO_DAMAGE_OBSERVED":
                        if set(assessment.required_types(body.panel)) - {t.value for t in body.assessed_damage_types}:
                            raise HTTPException(422, "Explicitly assess every required damage type before clearing a panel.")
                        a.decision.damage_register = [f for f in a.decision.damage_register if f.panel != body.panel]
                        row.update(status="ASSESSED_NO_DAMAGE_OBSERVED", damage_types={t: "ASSESSED_NO_DAMAGE_OBSERVED" for t in assessment.required_types(body.panel)})
                    else:
                        if not body.damage_type or not body.severity or not body.bbox:
                            raise HTTPException(422, "Confirmed damage needs a type, severity and location box.")
                        s = safe[0]
                        ev = EvidenceRef(attempt_id=s["attempt_id"], media_id=load_attempt(s["attempt_id"]).recording_media_id,
                            shot_code=s["shot_code"], timestamp_ms=s["timestamp_ms"], frame_id=s["frame_id"], timestamp_verified=True, bbox=body.bbox)
                        a.decision.damage_register = [f for f in a.decision.damage_register if not (f.panel == body.panel and f.damage_type == body.damage_type)]
                        a.decision.damage_register.append(DamageFinding(panel=body.panel, damage_type=body.damage_type,
                            severity=body.severity, provenance=Provenance.HUMAN_REVIEW, evidence=[ev]))
                        # Finding one scratch does not clear all other damage types on that panel.
                        for kind in body.assessed_damage_types:
                            row["damage_types"][kind.value] = "ASSESSED_NO_DAMAGE_OBSERVED"
                        row["damage_types"][body.damage_type.value] = "DAMAGE_CONFIRMED"
                        row["status"] = "DAMAGE_CONFIRMED" if all(v in ("DAMAGE_CONFIRMED", "ASSESSED_NO_DAMAGE_OBSERVED") for v in row["damage_types"].values()) else "HUMAN_REVIEW_REQUIRED"
                    row["reviewed_evidence"] = safe
                    row["reviewer_note"] = reason
            else:
                if a.decision.workflow is Workflow.FRAUD_DESK and body.action == "REQUEST_RECAPTURE":
                    raise HTTPException(422, "Specialist referrals require a survey rather than a new customer recording.")
                technical = a.decision.workflow is Workflow.TECHNICAL_REVIEW or a.technical_replacement
                survey = body.action == "SURVEYOR" or (a.number >= 2 and not technical)
                if not survey and not body.shots:
                    raise HTTPException(422, "Select the views the customer must record again.")
                if survey:
                    a.state = case.state = CaseState.SURVEY_REQUIRED
                    if a.decision.workflow is not Workflow.FRAUD_DESK:
                        a.decision.workflow = Workflow.SURVEYOR
                    a.decision.recommendation = None
                    text = "A surveyor will contact you to complete the inspection in person."
                    workflow.ensure_surveyor_task(db, a.case_id, attempt_id, ["REVIEWER_UNABLE_TO_VERIFY"])
                    workflow.enqueue(db, a.case_id, attempt_id, "SURVEYOR_NOTICE", text)
                else:
                    from .config import shot_titles
                    a.state = case.state = CaseState.RESHOOT_REQUIRED
                    a.decision.workflow = Workflow.NONE
                    from .schemas import DecisionLabel
                    a.decision.recommendation = DecisionLabel.RESHOOT
                    requested = list(ShotCode) if technical else list(dict.fromkeys(body.shots))
                    a.technical_replacement = technical
                    a.decision.reshoot_items = (["QUALITY:TECHNICAL_RECOVERY"] if technical else []) + [f"SHOT:{s.value}" for s in requested]
                    text = "Please record clearer views of: " + ", ".join(shot_titles()[s.value] for s in requested) + ". Move to safe, even lighting, show each whole view, then a slow close-up without reflection."
                    workflow.enqueue(db, a.case_id, attempt_id, "RESHOOT_REQUEST", text, variant=body.request_id)
                a.decision.customer_message = text
                a.decision.reasons.append("REVIEWER_UNABLE_TO_VERIFY")
                a.audit.append(event)
            a.evidence_reviews.append({**body.model_dump(mode="json"), "at": event["at"], "role": role, "by": actor})
            if body.action == "ASSESS_PANEL":
                a.audit.append(event)
            case.revision += 1
            db.put("attempts", attempt_id, a.model_dump(mode="json"))
            db.put("cases", case.case_id, case.model_dump(mode="json"))
            result = {"ok": True, "state": case.state.value, "revision": case.revision}
            db.put("evidence_review_requests", key, {"digest": digest, "result": result, "attempt_id": attempt_id})
            insurer.on_attempt_update(a)
            return result
    return api
