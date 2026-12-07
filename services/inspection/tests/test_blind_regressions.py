"""Pinned blind-run failures (Day 5). Each asserts the CORRECT outcome and is xfail(strict) today.

When a Day 6 fix makes one pass, strict xfail turns it red ("unexpectedly passed"): remove the marker and keep the test.
All twelve are gold REJECT cases. Causes: see evaluation/results/blind_text_run.md ("Ten most consequential errors").
"""
import pytest

import blind
from app.config import thresholds
from app.engine.decision import decide

SEVERITY_FALSE_APPROVALS = ["INSP-71466", "INSP-71633", "INSP-73265", "INSP-73315"]     # severity-3 crack/dent graded 2
FRAUD_SENT_BACK_AS_RESHOOT = ["INSP-70317", "INSP-70637"]                                              # unreadable plate / missing shots beat the mismatch
PLATE_DIFFERS_CHASSIS_MATCHES = ["INSP-71050", "INSP-71654", "INSP-72066", "INSP-72352", "INSP-72548", "INSP-73460"]   # identity review, owner decision pending
KNOWN = SEVERITY_FALSE_APPROVALS + FRAUD_SENT_BACK_AS_RESHOOT + PLATE_DIFFERS_CHASSIS_MATCHES


@pytest.fixture(scope="module")
def world():
    cases = blind.load_gold()
    return {c.case_id: c for c in cases}, blind.fit_severity(cases)


@pytest.mark.parametrize("case_id", KNOWN)
@pytest.mark.xfail(strict=True, reason="known blind-run failure; see Day 5 report")
def test_pinned_failure_should_reject(case_id, world):
    by, sev = world
    obs, _ = blind.extract(blind.permitted_inputs(by[case_id]), sev)
    dec = decide(obs, thresholds())
    assert dec.recommendation is not None and dec.recommendation.value == "REJECT"


def test_fixed_by_the_v1_parser_fix_now_rejects(world):
    by, sev = world        # INSP-70575: "paint cracking at the edge" on a dent used to read as a crack
    obs, _ = blind.extract(blind.permitted_inputs(by["INSP-70575"]), sev)
    d = decide(obs, thresholds())
    assert d.recommendation is not None and d.recommendation.value == "REJECT"


def test_the_pinned_list_covers_every_current_blind_failure(world):
    by, sev = world
    res = blind.run()
    missing = [c for c in res["failing_case_ids"] if c not in KNOWN]
    assert not missing, f"new blind failures not pinned: {missing}"


# ---------------------------------------------------------------- Day 6 fix: plausible severity 3 is never approved
@pytest.mark.parametrize("case_id", SEVERITY_FALSE_APPROVALS[:3])
def test_plausible_severity_3_goes_to_a_person_not_to_approval(case_id, world):
    by, sev = world
    obs, notes = blind.extract(blind.permitted_inputs(by[case_id]), sev)
    dec = decide(obs, thresholds())
    assert dec.recommendation is None and dec.workflow.value == "HUMAN_REVIEW"
    assert notes["uncertain_high_impact_unseen_wording"]


def test_nothing_gold_reject_is_approved_anywhere_in_the_blind_run():
    res = blind.run()
    bad = [r["case_id"] for r in res["rows"] if r["gold"] == "REJECT" and r["predicted"] in ("APPROVE", "APPROVE_WITH_EXCLUSIONS")]
    assert bad == []


def test_severity_table_confidence_rules():
    from app.schemas import DamageType as T, Panel as P
    tab = blind.SeverityTable()
    tab.fit_one(P.ROOF, T.CRACK, "small", "", 2)
    tab.fit_one(P.TAIL_LAMPS, T.CRACK, "medium", "", 3)
    tab.fit_one(P.TAIL_LAMPS, T.CRACK, "medium", "", 3)
    tab.fit_one(P.BONNET, T.DENT, "small", "", 1)
    assert tab.predict_with_confidence(P.ROOF, T.CRACK, "small", "") == (2, True)            # exact, one answer
    assert tab.predict_with_confidence(P.TAIL_LAMPS, T.CRACK, "medium", "") == (3, True)      # exact, severity 3 established
    # unseen wording on a panel: the coarser CRACK bucket contains a 3, so 3 is plausible and must not be trusted as lower
    sev, confident = tab.predict_with_confidence(P.WINDSHIELD, T.CRACK, "large", "")
    assert confident is False
    assert tab.predict_with_confidence(P.FRONT_BUMPER, T.DENT, "small", "") == (1, True)      # coarse bucket has no 3: fine
    assert tab.predict_with_confidence(P.REAR_BUMPER, T.MISSING, "", "")[1] is False          # nothing known: not confident
