"""The blind evaluator must see only permitted inputs and stay separate from the gold-input replay."""
import json
from pathlib import Path

import pytest

import blind
from data import load_gold

RES = Path(__file__).resolve().parents[3] / "evaluation" / "results"


@pytest.fixture(scope="module")
def cases():
    return load_gold()


def test_permitted_inputs_contain_no_gold_reviewer_claims_or_outcome_fields(cases):
    for gc in cases[:60]:
        inp = blind.permitted_inputs(gc)
        keys = set(inp["case"]) | {k for s in inp["shot_log"] for k in s}
        assert not [k for k in keys if any(f in k.lower() for f in blind.FORBIDDEN_SUBSTRINGS)]
        assert set(inp) == {"case", "shot_log", "frame_descriptions"}
        blob = json.dumps(inp, default=str)
        for secret in (gc.gold_decision, gc.gold_reasons, gc.reviewer_decision):
            assert f'"{secret}"' not in blob or secret in ("APPROVE",)          # decision words never appear as fields/values


def test_the_leak_guard_trips_on_a_forbidden_field(cases):
    inp = blind.permitted_inputs(cases[0])
    inp["case"]["gold_decision"] = "REJECT"
    with pytest.raises(AssertionError):
        blind.assert_no_leak(inp)
    inp = blind.permitted_inputs(cases[0])
    inp["case"]["claim_amount_inr"] = 1
    with pytest.raises(AssertionError):
        blind.assert_no_leak(inp)


def test_evaluator_entry_point_takes_only_the_permitted_dict_not_a_case_object(cases):
    sev = blind.fit_severity(cases)
    obs, _ = blind.extract(blind.permitted_inputs(cases[0]), sev)     # a plain dict: no gold attributes reachable
    assert obs.context.case_id == cases[0].case_id
    with pytest.raises(Exception):
        blind.extract(cases[0], sev)                                  # passing the gold-bearing object is not supported


def test_fraud_and_damage_come_from_the_evaluator_not_from_gold(cases):
    sev = blind.fit_severity(cases)
    by = {c.case_id: c for c in cases}
    obs, _ = blind.extract(blind.permitted_inputs(by["INSP-71699"]), sev)          # screen-recording case
    assert [s.pattern.value for s in obs.fraud_signals] == ["SCREEN_RECORDING"]
    assert all(s.provenance.value == "BLIND_TEXT" for s in obs.fraud_signals + obs.damage)
    assert "GOLD_INPUT" not in json.dumps(obs.model_dump(mode="json"))


def test_blind_run_is_deterministic_and_reports_are_kept_apart_from_the_replay():
    a, b = blind.run(), blind.run()
    assert a["all_420"]["correct"] == b["all_420"]["correct"] and a["failing_case_ids"] == b["failing_case_ids"]
    assert a["report"].startswith("BLIND TEXT") and "Not the gold-input replay" in a["scope"]
    assert a["all_420"]["n"] == 420 and a["held_out"]["n"] + a["dev"]["n"] + a["seen_worked_10"]["n"] == 420
    assert (RES / "gold_input_replay.json").name != (RES / "blind_text_run.json").name
