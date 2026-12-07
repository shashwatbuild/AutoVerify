"""Decision-order tests. The three required Day 1 scenarios are first in the file."""
import pytest

from app.config import thresholds
from app.engine.decision import decide
from app.engine.identity import Match, compare, normalize
from app.schemas import (
    CaptureObservations, CaseContext, DamageFinding, DamageType, DecisionLabel, FraudPattern,
    FraudSignal, IdentityObservations, Observations, Panel, Provenance, ShotCode, ShotQuality, Workflow,
)

OK_ALL = {s: ShotQuality.OK for s in ShotCode}


def obs(**over) -> Observations:
    base = dict(
        context=CaseContext(case_id="T-1", idv_inr=500_000),
        capture=CaptureObservations(lighting_score=0.7, blur_score=0.2, capture_age_hours=0.3, shot_quality=dict(OK_ALL)),
        identity=IdentityObservations(plate_declared="MH 53 XV 3282", plate_read="MH 53 XV 3282",
                                      chassis_declared="817621", chassis_read="817621"),
    )
    base.update(over)
    return Observations(**base)


def dmg(panel, typ, sev):
    return DamageFinding(panel=Panel(panel), damage_type=DamageType(typ), severity=sev, provenance=Provenance.GOLD_INPUT)


# ------------------------------------------------------------ required scenario 1
def test_missing_angle_plus_severe_damage_reshoots_first_and_keeps_observation():
    o = obs(
        capture=CaptureObservations(lighting_score=0.7, blur_score=0.2, capture_age_hours=0.3,
                                    shot_quality=dict(OK_ALL), missing_shots=[ShotCode.LEFT_SIDE]),
        damage=[dmg("WINDSHIELD", "CRACK", 3)],
    )
    d = decide(o)
    assert d.recommendation is DecisionLabel.RESHOOT          # not REJECT
    assert d.workflow is Workflow.NONE
    assert "SHOT:LEFT_SIDE" in d.reshoot_items
    assert "left side" in d.customer_message.lower()
    assert [r.panel for r in d.damage_register] == [Panel.WINDSHIELD]   # observation retained for staff
    assert "repair" not in d.customer_message.lower()         # no severity recommendation yet


def test_severe_damage_with_all_evidence_is_reject_recommendation_pending_reviewer():
    d = decide(obs(damage=[dmg("WINDSHIELD", "CRACK", 3)]))
    assert d.recommendation is DecisionLabel.REJECT
    assert d.workflow is Workflow.REVIEWER_CONFIRM_REJECT
    assert d.confirmed is False
    assert "repair" in d.message_after_confirmation.lower()
    assert "repair" not in d.customer_message.lower()          # customer told only after confirmation


# ------------------------------------------------------------ required scenario 2
def test_one_character_plate_slip_with_matching_chassis_continues_without_reshoot_or_fraud():
    o = obs(identity=IdentityObservations(plate_declared="MH 12 WM 3282", plate_read="MH 12 W8 3282",
                                          chassis_declared="817621", chassis_read="817621"))
    d = decide(o)
    assert d.recommendation is DecisionLabel.APPROVE
    assert "PLATE_OCR_SLIP_TOLERATED" in d.annotations
    assert d.reshoot_items == []
    assert d.workflow is Workflow.NONE
    assert not any("FRAUD" in r for r in d.reasons)


def test_slip_rule_is_strictly_one_substitution():
    assert compare("MH12WM3282", "MH 12 WM 3282") is Match.MATCH              # spacing/case ignored
    assert compare("mh 12 w8 3282", "MH 12 WM 3282") is Match.SLIP
    assert compare("MH 12 W 3282", "MH 12 WM 3282") is Match.DIFFER          # deletion
    assert compare("MH 12 WMM 3282", "MH 12 WM 3282") is Match.DIFFER        # insertion
    assert compare("MH 12 MW 3282", "MH 12 WM 3282") is Match.DIFFER         # transposition (2 chars)
    assert compare("MH 12 W8 3282", "MH 12 WM 3283") is Match.DIFFER         # two substitutions
    assert compare(None, "MH 12 WM 3282") is Match.UNREADABLE
    assert normalize("007123") == "007123"                                    # leading zeros kept


def test_slip_does_not_rescue_a_wrong_chassis():
    o = obs(identity=IdentityObservations(plate_declared="MH 12 WM 3282", plate_read="MH 12 W8 3282",
                                          chassis_declared="817621", chassis_read="817999"))
    d = decide(o)
    assert d.workflow is Workflow.IDENTITY_REVIEW and d.recommendation is None


# ------------------------------------------------------------ required scenario 3
def test_fraud_routes_to_fraud_desk_with_neutral_customer_copy():
    o = obs(fraud_signals=[FraudSignal(pattern=FraudPattern.SCREEN_RECORDING, credible=True,
                                       provenance=Provenance.GOLD_INPUT, detail="moire 0.81 and screen edge")])
    d = decide(o)
    assert d.recommendation is DecisionLabel.REJECT and d.workflow is Workflow.FRAUD_DESK
    assert d.confirmed is False
    assert d.customer_message == "Thank you. A surveyor will contact you to complete the inspection in person."
    low = d.customer_message.lower()
    for word in ("fraud", "suspect", "screen", "moire", "recording", "mismatch", "old video", "reject"):
        assert word not in low
    assert any("SCREEN_RECORDING" in r for r in d.reasons)     # internal reasons kept for staff
    assert not d.reshoot_items


@pytest.mark.parametrize("pattern", [FraudPattern.OLD_VIDEO, FraudPattern.VEHICLE_MISMATCH, FraudPattern.SCREEN_RECORDING])
def test_every_fraud_pattern_gets_identical_neutral_copy(pattern):
    d = decide(obs(fraud_signals=[FraudSignal(pattern=pattern, credible=True, provenance=Provenance.GOLD_INPUT)]))
    assert d.customer_message == "Thank you. A surveyor will contact you to complete the inspection in person."


def test_credible_fraud_beats_dark_reshoot_and_keeps_dark_reason_internal():
    o = obs(capture=CaptureObservations(lighting_score=0.2, blur_score=0.2, capture_age_hours=0.3, shot_quality=dict(OK_ALL)),
            fraud_signals=[FraudSignal(pattern=FraudPattern.OLD_VIDEO, credible=True, provenance=Provenance.GOLD_INPUT)])
    d = decide(o)
    assert d.workflow is Workflow.FRAUD_DESK
    assert "ALSO:TOO_DARK" in d.reasons
    assert "dark" not in d.customer_message.lower()


def test_wrong_vehicle_derived_when_plate_and_chassis_both_differ():
    o = obs(identity=IdentityObservations(plate_declared="MH 12 WM 3282", plate_read="HR 00 AB 4508",
                                          chassis_declared="915072", chassis_read="281296"))
    d = decide(o)
    assert d.workflow is Workflow.FRAUD_DESK
    assert any("VEHICLE_MISMATCH" in r for r in d.reasons)


def test_old_video_derived_from_metadata_85_hours_otherwise_perfect():
    o = obs(capture=CaptureObservations(lighting_score=0.9, blur_score=0.1, capture_age_hours=85, shot_quality=dict(OK_ALL)))
    assert decide(o).workflow is Workflow.FRAUD_DESK


def test_weak_signal_not_credible_does_not_route():
    o = obs(fraud_signals=[FraudSignal(pattern=FraudPattern.SCREEN_RECORDING, credible=False, provenance=Provenance.FIXTURE)])
    assert decide(o).recommendation is DecisionLabel.APPROVE


# ------------------------------------------------------------------ other rules
def test_concealment_is_reshoot_not_reject_and_message_is_neutral():
    o = obs(capture=CaptureObservations(lighting_score=0.7, blur_score=0.2, capture_age_hours=0.3,
                                        shot_quality=dict(OK_ALL), missing_shots=[ShotCode.LEFT_SIDE]),
            fraud_signals=[FraudSignal(pattern=FraudPattern.DAMAGE_CONCEALED, credible=True, provenance=Provenance.GOLD_INPUT)])
    d = decide(o)
    assert d.recommendation is DecisionLabel.RESHOOT
    assert "left side" in d.customer_message.lower()
    assert "conceal" not in d.customer_message.lower()
    assert any("DAMAGE_CONCEALED" in r for r in d.reasons)


def test_dark_plus_two_missing_in_one_message():
    o = obs(capture=CaptureObservations(lighting_score=0.2, blur_score=0.2, capture_age_hours=0.3, shot_quality=dict(OK_ALL),
                                        missing_shots=[ShotCode.LEFT_SIDE, ShotCode.REAR]))
    d = decide(o)
    assert d.recommendation is DecisionLabel.RESHOOT
    m = d.customer_message.lower()
    assert "left side" in m and "rear" in m and "dark" in m
    assert m.index("left side") < m.index("dark")          # missing shots first


def test_second_failed_submission_goes_to_surveyor_not_third_reshoot():
    o = obs(context=CaseContext(case_id="T-2", prior_failed_submissions=1),
            capture=CaptureObservations(lighting_score=0.7, blur_score=0.2, capture_age_hours=0.3,
                                        shot_quality=dict(OK_ALL), missing_shots=[ShotCode.REAR]))
    d = decide(o)
    assert d.workflow is Workflow.SURVEYOR and d.recommendation is None


def test_odometer_missing_alone_is_advisory():
    o = obs(capture=CaptureObservations(lighting_score=0.7, blur_score=0.2, capture_age_hours=0.3,
                                        shot_quality=dict(OK_ALL), missing_shots=[ShotCode.ODOMETER]))
    d = decide(o)
    assert d.recommendation is DecisionLabel.APPROVE and "ODOMETER_NOT_VERIFIED" in d.advisories


def test_unreadable_chassis_reshoots_without_fraud():
    o = obs(identity=IdentityObservations(plate_declared="A 1", plate_read="A 1", chassis_declared="817621", chassis_read=None))
    d = decide(o)
    assert d.recommendation is DecisionLabel.RESHOOT and "ID:CHASSIS" in d.reshoot_items


def test_strict_thresholds_at_cutoffs():
    th = thresholds()
    def with_cap(**kw):
        return obs(capture=CaptureObservations(**{**dict(lighting_score=0.7, blur_score=0.2, capture_age_hours=0.3, shot_quality=dict(OK_ALL)), **kw}))
    assert decide(with_cap(lighting_score=th.lighting_min)).recommendation is DecisionLabel.APPROVE      # 0.35 passes strict <
    assert decide(with_cap(lighting_score=0.349)).recommendation is DecisionLabel.RESHOOT
    assert decide(with_cap(blur_score=th.blur_max)).recommendation is DecisionLabel.APPROVE               # 0.60 passes strict >
    assert decide(with_cap(blur_score=0.61)).recommendation is DecisionLabel.RESHOOT
    assert decide(with_cap(capture_age_hours=72)).recommendation is DecisionLabel.APPROVE
    assert decide(with_cap(capture_age_hours=72.1)).workflow is Workflow.FRAUD_DESK


def test_six_dark_shots_trigger_reshoot_even_when_lighting_rounds_to_cutoff():
    q = dict(OK_ALL)
    for s in list(ShotCode)[:6]:
        q[s] = ShotQuality.DARK
    d = decide(obs(capture=CaptureObservations(lighting_score=0.35, blur_score=0.2, capture_age_hours=0.3, shot_quality=q)))
    assert d.recommendation is DecisionLabel.RESHOOT and "TOO_DARK" in d.reasons
    q5 = dict(OK_ALL)
    for s in list(ShotCode)[:5]:
        q5[s] = ShotQuality.DARK
    assert decide(obs(capture=CaptureObservations(lighting_score=0.35, blur_score=0.2, capture_age_hours=0.3, shot_quality=q5))).recommendation is DecisionLabel.APPROVE


def test_idv_exactly_25_lakh_in_scope_above_is_surveyor():
    assert decide(obs(context=CaseContext(case_id="T", idv_inr=2_500_000))).recommendation is DecisionLabel.APPROVE
    assert decide(obs(context=CaseContext(case_id="T", idv_inr=2_500_001))).workflow is Workflow.SURVEYOR
    assert decide(obs(context=CaseContext(case_id="T", commercial=True))).workflow is Workflow.SURVEYOR


def test_minor_damage_gives_exclusions_register():
    d = decide(obs(damage=[dmg("REAR_BUMPER", "SCRATCH", 1), dmg("LEFT_FRONT_DOOR", "DENT", 1)]))
    assert d.recommendation is DecisionLabel.APPROVE_WITH_EXCLUSIONS
    assert len(d.damage_register) == 2 and "rear bumper" in d.customer_message


def test_uncertain_finding_goes_to_human_review_not_approve():
    d = decide(obs(uncertain_findings=[Panel.LEFT_FRONT_DOOR]))
    assert d.workflow is Workflow.HUMAN_REVIEW and d.recommendation is None


def test_integrity_failure_is_technical_review_never_a_decision():
    d = decide(obs(integrity_failure="MEDIA_UNDECODABLE"))
    assert d.workflow is Workflow.TECHNICAL_REVIEW and d.recommendation is None


def test_customer_message_never_contains_internal_vocabulary_for_any_workflow():
    cases = [
        obs(fraud_signals=[FraudSignal(pattern=FraudPattern.VEHICLE_MISMATCH, credible=True, provenance=Provenance.GOLD_INPUT)]),
        obs(identity=IdentityObservations(plate_declared="A 1", plate_read="B 9", chassis_declared="817621", chassis_read="817621")),
        obs(integrity_failure="X"),
    ]
    for o in cases:
        low = decide(o).customer_message.lower()
        assert "fraud" not in low and "suspect" not in low and "mismatch" not in low


def test_identity_not_checked_is_human_review_never_reshoot_or_approve():
    o = obs(identity=IdentityObservations(checked=False, plate_declared="A 1", chassis_declared="817621"))
    d = decide(o)
    assert d.workflow is Workflow.HUMAN_REVIEW and d.recommendation is None
    assert "UNVERIFIED:IDENTITY_NOT_CHECKED" in d.reasons and not d.reshoot_items


def test_unverified_blocking_check_blocks_approval():
    d = decide(obs(unverified_checks=["PANEL:LEFT_REAR_DOOR"]))
    assert d.workflow is Workflow.HUMAN_REVIEW
