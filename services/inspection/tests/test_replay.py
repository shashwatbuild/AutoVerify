"""Gold-input replay regression. Separate from blind and real-video evaluation."""
import replay
from data import gold_input_observations, load_gold
from app.engine.decision import decide

WORKED = {  # SOP worked examples -> gold decision
    "INSP-71511": "REJECT", "INSP-73254": "REJECT", "INSP-71699": "REJECT", "INSP-72924": "RESHOOT",
    "INSP-71215": "APPROVE", "INSP-72569": "APPROVE_WITH_EXCLUSIONS", "INSP-71875": "RESHOOT",
    "INSP-72503": "REJECT", "INSP-70770": "APPROVE_WITH_EXCLUSIONS", "INSP-71194": "APPROVE_WITH_EXCLUSIONS",
}


def test_importer_validates_420_join():
    cases = load_gold()
    assert len(cases) == 420
    assert sum(c.gold_decision == "APPROVE" for c in cases) == 80
    assert sum(c.gold_decision == "APPROVE_WITH_EXCLUSIONS" for c in cases) == 118
    assert sum(c.gold_decision == "RESHOOT" for c in cases) == 116
    assert sum(c.gold_decision == "REJECT" for c in cases) == 106


def test_gold_input_replay_420_of_420_and_ordering_regressions():
    res = replay.run()
    assert res["correct"] == 420, res["mismatches"][:3]
    assert res["regression_checks"]["wrong_order_severity_before_quality_correct"] == 390
    assert res["regression_checks"]["case_level_thresholds_only_no_dark_aggregate_correct"] == 419


def test_ten_worked_cases():
    by = {c.case_id: c for c in load_gold()}
    for cid, want in WORKED.items():
        got = decide(gold_input_observations(by[cid])).recommendation
        assert got is not None and got.value == want, cid


def test_insp_71027_needs_the_dark_shot_rule():
    by = {c.case_id: c for c in load_gold()}
    assert by["INSP-71027"].case_row["lighting_score"] == 0.35
    assert decide(gold_input_observations(by["INSP-71027"])).recommendation.value == "RESHOOT"


def test_insp_72924_ocr_slip_tolerated_but_reshoot_for_missing_and_blur():
    by = {c.case_id: c for c in load_gold()}
    d = decide(gold_input_observations(by["INSP-72924"]))
    assert d.recommendation.value == "RESHOOT"
    assert "PLATE_OCR_SLIP_TOLERATED" in d.annotations
    assert "SHOT:RIGHT_SIDE" in d.reshoot_items and "QUALITY:TOO_BLURRY" in d.reshoot_items
