"""Deterministic decision order. Pure function: observations in, Decision out.

Nothing here calls a model. Models produce `Observations`; this module applies the rules.

Priority (Build Plan section 6, SOP v2.4 sections 4, 7, 8, 13):
  0  out of scope / integrity failure     -> surveyor or technical review (no decision)
  1  credible fraud signal                -> REJECT proposal to the fraud desk, neutral copy
  2  readable identity disagreement       -> identity reviewer (no decision)
  3  missing/unusable evidence            -> RESHOOT (first failure), SURVEYOR (second)
  4  severity-3 damage                    -> REJECT recommendation, reviewer confirms
  5  uncertain finding                    -> human review
  6  only severity 1-2 damage             -> APPROVE_WITH_EXCLUSIONS
  7  nothing found                       -> APPROVE

Quality (3) deliberately sits *before* severity (4): a missing angle must be re-shot before
any severity recommendation is made. Swapping 3 and 4 breaks 30 of the 420 gold cases.
"""
from __future__ import annotations

from ..config import Thresholds, messages as load_messages, shot_titles, shots_config, thresholds as load_thresholds
from ..schemas import (
    DamageFinding,
    Decision,
    DecisionLabel,
    FraudPattern,
    FraudSignal,
    Observations,
    Provenance,
    RuleHit,
    ShotCode,
    ShotQuality,
    Workflow,
)
from .identity import IdentityOutcome, resolve

ADVISORY_SHOTS = {ShotCode.ODOMETER}  # missing odometer alone never forces a reshoot
FRAUD_REJECT_PATTERNS = {
    FraudPattern.VEHICLE_MISMATCH,
    FraudPattern.OLD_VIDEO,
    FraudPattern.SCREEN_RECORDING,
}


def _fmt_register(entries: list[DamageFinding]) -> str:
    parts = [f"{e.panel.value.replace('_', ' ').lower()} ({e.damage_type.value.replace('_', ' ').lower()})" for e in entries]
    return ", ".join(parts)


def derived_fraud_signals(obs: Observations, th: Thresholds) -> list[FraudSignal]:
    """Signals the rules can derive themselves from trusted metadata and identity reads."""
    out: list[FraudSignal] = []
    age = obs.capture.capture_age_hours
    if age is not None and age > th.capture_age_max_hours:
        out.append(
            FraudSignal(
                pattern=FraudPattern.OLD_VIDEO,
                credible=True,
                provenance=Provenance.METADATA,
                detail=f"capture_to_upload_hours={age} > {th.capture_age_max_hours}",
            )
        )
    outcome, _, _ = resolve(obs.identity)
    if outcome is IdentityOutcome.BOTH_DIFFER:
        out.append(
            FraudSignal(
                pattern=FraudPattern.VEHICLE_MISMATCH,
                credible=True,
                provenance=Provenance.METADATA,
                detail="plate and chassis both readable and both differ from the declaration",
            )
        )
    return out


def quality_problems(obs: Observations, th: Thresholds) -> tuple[list[ShotCode], list[str], list[str]]:
    """Returns (missing_required_shots, whole-recording problems, advisories)."""
    cap = obs.capture
    missing: list[ShotCode] = []
    advisories: list[str] = []
    seen_missing = set(cap.missing_shots) | {s for s, q in cap.shot_quality.items() if q is ShotQuality.NOT_CAPTURED}
    for shot in ShotCode:
        if shot in seen_missing:
            if shot in ADVISORY_SHOTS:
                advisories.append(f"{shot.value}_NOT_VERIFIED")
            else:
                missing.append(shot)

    problems: list[str] = []
    dark_shots = sum(1 for q in cap.shot_quality.values() if q is ShotQuality.DARK)
    if (cap.lighting_score is not None and cap.lighting_score < th.lighting_min) or dark_shots >= th.dark_shot_aggregate:
        problems.append("TOO_DARK")
    if cap.blur_score is not None and cap.blur_score > th.blur_max:
        problems.append("TOO_BLURRY")
    return missing, problems, advisories


def decide(obs: Observations, th: Thresholds | None = None, msgs: dict | None = None) -> Decision:
    th = th or load_thresholds()
    msgs = msgs or load_messages()
    titles = shot_titles()
    instructions = {s["code"]: s["instruction"] for s in shots_config()["shots"]}
    trace: list[RuleHit] = []
    versions = {"thresholds": th.version, "messages": msgs["version"]}
    annotations: list[str] = []

    def done(label, workflow, reasons, message, **kw) -> Decision:
        # Observations are preserved even when a higher-priority rule decides the case.
        kw.setdefault("damage_register", _register(obs))
        return Decision(
            recommendation=label,
            workflow=workflow,
            reasons=reasons,
            customer_message=message,
            trace=trace,
            annotations=annotations,
            config_versions=versions,
            **kw,
        )

    # ---- 0. scope and integrity -------------------------------------------------
    ctx = obs.context
    if ctx.commercial or (ctx.idv_inr is not None and ctx.idv_inr > th.idv_max_inr):
        trace.append(RuleHit(priority=0, rule="OUT_OF_SCOPE", detail="commercial or IDV above limit"))
        return done(None, Workflow.SURVEYOR, ["OUT_OF_SCOPE_PHYSICAL_SURVEY"], msgs["survey_out_of_scope"])
    if obs.integrity_failure:
        trace.append(RuleHit(priority=0, rule="INTEGRITY_FAILURE", detail=obs.integrity_failure))
        return done(None, Workflow.TECHNICAL_REVIEW, [f"TECHNICAL:{obs.integrity_failure}"], msgs["technical_review"])

    outcome, _plate_m, _chassis_m = resolve(obs.identity)
    missing, problems, advisories = quality_problems(obs, th)
    if outcome is IdentityOutcome.OCR_SLIP_TOLERATED:
        annotations.append("PLATE_OCR_SLIP_TOLERATED")
    concealed = [s for s in obs.fraud_signals if s.pattern is FraudPattern.DAMAGE_CONCEALED and s.credible]

    # ---- 1. credible fraud -------------------------------------------------------
    signals = [s for s in (obs.fraud_signals + derived_fraud_signals(obs, th)) if s.credible]
    fraud = [s for s in signals if s.pattern in FRAUD_REJECT_PATTERNS]
    if fraud:
        patterns = sorted({s.pattern.value for s in fraud})
        trace.append(RuleHit(priority=1, rule="CREDIBLE_FRAUD_SIGNAL", detail=",".join(patterns)))
        extra = [f"ALSO:{x}" for x in (["TOO_DARK"] if "TOO_DARK" in problems else []) + [f"MISSING:{m.value}" for m in missing]]
        return done(
            DecisionLabel.REJECT,
            Workflow.FRAUD_DESK,
            [f"FRAUD_SUSPECTED_{p}" for p in patterns] + extra,
            msgs["fraud_referral"],
            advisories=advisories,
        )

    # ---- 2. identity disagreement without independent fraud signal ---------------
    if outcome in (IdentityOutcome.PLATE_OK_CHASSIS_DIFFERS, IdentityOutcome.PLATE_DIFFERS_CHASSIS_OK, IdentityOutcome.PLATE_CONFLICT):
        trace.append(RuleHit(priority=2, rule="IDENTITY_DISAGREEMENT", detail=outcome.value))
        return done(
            None,
            Workflow.IDENTITY_REVIEW,
            [f"IDENTITY_{outcome.value}"],
            msgs["review_pending"],
            advisories=advisories,
        )

    # ---- 3. missing / unusable evidence -----------------------------------------
    items: list[str] = []
    reasons: list[str] = []
    lines: list[str] = []
    if obs.capture.interrupted:
        lines.append(msgs["interrupted_note"])
        reasons.append("RECORDING_INTERRUPTED")
    for shot in missing:  # missing shots first
        items.append(f"SHOT:{shot.value}")
        lines.append(msgs["missing_shot"].format(shot_label=f"{titles[shot.value].lower()} of your car", instruction=instructions[shot.value]))
    if missing:
        reasons.append("MISSING_SHOTS:" + ",".join(s.value for s in missing))
    for shot, why in obs.capture.unusable_shots.items():
        if shot in missing:
            continue
        items.append(f"SHOT:{shot.value}")
        lines.append(msgs["unusable_shot"].format(shot_label=f"{titles[shot.value].lower()} of your car",
                                                   reason=msgs["unusable_reasons"].get(why, why.lower()), instruction=instructions[shot.value]))
        reasons.append(f"UNUSABLE_SHOT:{shot.value}:{why}")
    if obs.identity.checked and obs.identity.plate_unreadable:
        for side in obs.identity.plate_unreadable:
            if (ShotCode.FRONT if side == "FRONT" else ShotCode.REAR) in missing:
                continue  # the whole shot is already requested
            items.append(f"ID:PLATE_{side}")
            reasons.append(f"PLATE_UNREADABLE_{side}")
            lines.append(msgs["unreadable_plate_front" if side == "FRONT" else "unreadable_plate_rear"])
    elif outcome in (IdentityOutcome.PLATE_UNREADABLE, IdentityOutcome.BOTH_UNREADABLE) and not {ShotCode.FRONT, ShotCode.REAR} <= set(missing):
        items.append("ID:PLATE")
        reasons.append("PLATE_UNREADABLE")
        lines.append(msgs["unreadable_plate"])
    if outcome in (IdentityOutcome.CHASSIS_UNREADABLE, IdentityOutcome.BOTH_UNREADABLE) and ShotCode.CHASSIS_NUMBER not in missing:
        items.append("ID:CHASSIS")
        reasons.append("CHASSIS_UNREADABLE")
        lines.append(msgs["unreadable_chassis"])
    for p in problems:
        items.append(f"QUALITY:{p}")
        reasons.append(p)
        lines.append(msgs["dark"] if p == "TOO_DARK" else msgs["blur"])
    if concealed:
        reasons.append("FRAUD_PATTERN_DAMAGE_CONCEALED")  # internal only
        if missing:
            lines.append(msgs["insist_angle"])  # SOP: insist on the missing angle, without saying why
        else:
            items.append("INSIST:SKIPPED_OR_RUSHED_AREA")
            lines.append("We need a clear, slow view of the whole car, including every side.")
    if items:
        trace.append(RuleHit(priority=3, rule="UNUSABLE_OR_MISSING_EVIDENCE", detail=";".join(reasons)))
        if ctx.prior_failed_submissions >= 1:
            trace.append(RuleHit(priority=3, rule="SECOND_FAILURE_TO_SURVEYOR", detail="no third reshoot"))
            return done(
                None,
                Workflow.SURVEYOR,
                reasons + ["SECOND_FAILED_SUBMISSION"],
                msgs["surveyor_second_failure"],
                reshoot_items=items,
                advisories=advisories,
            )
        lighting_problem = "TOO_DARK" in problems
        tail = msgs["reshoot_all"] if lighting_problem else msgs["reshoot_close"]
        message = " ".join(lines + [tail])
        return done(DecisionLabel.RESHOOT, Workflow.NONE, reasons, message, reshoot_items=items, advisories=advisories)

    # ---- 4. severity 3 ----------------------------------------------------------
    register = _register(obs)
    severe = [d for d in register if d.severity >= 3]
    if severe:
        panels = ", ".join(sorted({d.panel.value.replace("_", " ").lower() for d in severe}))
        trace.append(RuleHit(priority=4, rule="SEVERITY_3_REPAIR_FIRST", detail=panels))
        return done(
            DecisionLabel.REJECT,
            Workflow.REVIEWER_CONFIRM_REJECT,
            ["REPAIR_BEFORE_COVER:" + ",".join(sorted({d.panel.value for d in severe}))],
            msgs["review_pending"],  # customer is told only after a reviewer confirms
            message_after_confirmation=msgs["repair_first"].format(panels=panels),
            advisories=advisories,
        )

    # ---- 5. uncertain finding or blocking check not verified ---------------------
    unverified = list(obs.unverified_checks)
    if outcome is IdentityOutcome.NOT_CHECKED:
        unverified.append("IDENTITY_NOT_CHECKED")
    if obs.uncertain_findings or unverified:
        panels = sorted({p.value for p in obs.uncertain_findings})
        detail = ",".join(panels + unverified)
        trace.append(RuleHit(priority=5, rule="UNCERTAIN_FINDING_OR_UNVERIFIED_CHECK", detail=detail))
        return done(
            None,
            Workflow.HUMAN_REVIEW,
            ([f"UNCERTAIN_FINDING:{','.join(panels)}"] if panels else []) + [f"UNVERIFIED:{u}" for u in unverified],
            msgs["review_pending"],
            advisories=advisories,
        )

    # ---- 6 / 7. approve ---------------------------------------------------------
    if register:
        trace.append(RuleHit(priority=6, rule="MINOR_OR_MODERATE_DAMAGE_ONLY"))
        return done(
            DecisionLabel.APPROVE_WITH_EXCLUSIONS,
            Workflow.NONE,
            ["PRE_EXISTING_DAMAGE:" + ",".join(sorted({d.panel.value for d in register}))],
            msgs["approve_with_exclusions"].format(register=_fmt_register(register)),
            advisories=advisories,
        )
    trace.append(RuleHit(priority=7, rule="NO_VISIBLE_DAMAGE"))
    return done(DecisionLabel.APPROVE, Workflow.NONE, ["VEHICLE_INTACT_ALL_SHOTS_USABLE"], msgs["approve"], advisories=advisories)


def _register(obs: Observations) -> list[DamageFinding]:
    return sorted(obs.damage, key=lambda d: (d.panel.value, d.damage_type.value))
