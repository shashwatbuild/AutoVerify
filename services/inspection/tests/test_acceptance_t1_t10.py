"""Challenge acceptance cases T1-T10 (brief section 6). Every row is labelled by HOW it ran:

  FIXTURE    the real API flow with synthetic images and the fixture vision provider (pipeline behaviour, not model skill)
  BLIND TEXT the blind evaluator on an evaluation-set case (text + metadata; fraud and damage extracted by the evaluator)
  REAL VIDEO a real recording through a real model. None has run yet, so T10's real-video row is PENDING.

Case selection uses gold labels only to PICK cases. The evaluator never sees them.
Writes evaluation/results/acceptance_t1_t10.md after the run:  pytest tests/test_acceptance_t1_t10.py
"""
import json
from pathlib import Path

import pytest

import blind
from app.config import thresholds
from app.engine.decision import decide
from app.schemas import FraudPattern
from data import load_gold
from conftest import scene_png
from test_api import FRD, REV, client, detail, fresh_case, submit

RESULTS: list[dict] = []
OUT = Path(__file__).resolve().parents[3] / "evaluation" / "results" / "acceptance_t1_t10.md"
NEUTRAL = "Thank you. A surveyor will contact you to complete the inspection in person."


def record(t, mode, case, expected, observed, ok):
    RESULTS.append({"t": t, "mode": mode, "case": case, "expected": expected, "observed": observed, "ok": bool(ok)})
    return ok


@pytest.fixture(scope="module")
def gold():
    cases = load_gold()
    return cases, blind.fit_severity(cases)


def run_blind(gc, sev):
    obs, _ = blind.extract(blind.permitted_inputs(gc), sev)
    return obs, decide(obs, thresholds())


def pick(cases, pred):
    return next((c for c in cases if pred(c)), None)


# ------------------------------------------------------------------ BLIND TEXT rows
def test_blind_text_rows(gold):
    cases, sev = gold
    c = lambda gc: gc.case_row  # noqa: E731

    gc = pick(cases, lambda g: g.gold_decision == "APPROVE" and not blind.is_dev(g.case_id))
    obs, d = run_blind(gc, sev)
    record("T1", "BLIND TEXT", gc.case_id, "APPROVE, empty register", f"{d.recommendation} register={len(d.damage_register)}", d.recommendation and d.recommendation.value == "APPROVE" and not d.damage_register)

    gc = pick(cases, lambda g: g.gold_decision == "APPROVE_WITH_EXCLUSIONS" and {("REAR_BUMPER", "SCRATCH"), ("LEFT_FRONT_DOOR", "DENT")} <= {(p, t) for p, t, _ in g.gold_damaged}) \
        or pick(cases, lambda g: g.gold_decision == "APPROVE_WITH_EXCLUSIONS" and len(g.gold_damaged) >= 2 and not g.fraud_pattern != "NONE")
    obs, d = run_blind(gc, sev)
    got = sorted(f"{x.panel.value}:{x.damage_type.value}:{x.severity}" for x in d.damage_register)
    gold_reg = sorted(f"{p}:{t}:{s}" for p, t, s in gc.gold_damaged)
    record("T2", "BLIND TEXT", gc.case_id, f"APPROVE_WITH_EXCLUSIONS with gold register {gold_reg}", f"{d.recommendation} register={got}",
           d.recommendation and d.recommendation.value == "APPROVE_WITH_EXCLUSIONS" and got == gold_reg)

    gc = pick(cases, lambda g: g.gold_decision == "RESHOOT" and (c(g)["lighting_score"] or 1) < 0.35 and (c(g)["required_shots_missing"] or 0) >= 2 and g.fraud_pattern == "NONE")
    obs, d = run_blind(gc, sev)
    m = d.customer_message.lower()
    record("T3", "BLIND TEXT", gc.case_id, "RESHOOT naming both missing shots and the lighting in ONE message", f"{d.recommendation}; message={d.customer_message[:150]}",
           d.recommendation and d.recommendation.value == "RESHOOT" and "dark" in m and m.count("we could not see") >= 2)

    def slip(g):
        a, b = (c(g)["plate_ocr_text"] or ""), c(g)["declared_reg_no"]
        a, b = a.replace(" ", ""), b.replace(" ", "")
        return a and len(a) == len(b) and sum(x != y for x, y in zip(a, b)) == 1 and c(g)["chassis_last6_ocr"] == c(g)["chassis_last6_declared"] and g.fraud_pattern == "NONE" and not c(g)["missing_shot_codes"] and not g.gold_damaged
    gc = pick(cases, slip)
    obs, d = run_blind(gc, sev)
    record("T4", "BLIND TEXT", gc.case_id, "continues: no re-shoot, no fraud, slip annotated", f"{d.recommendation} annotations={d.annotations} workflow={d.workflow}",
           "PLATE_OCR_SLIP_TOLERATED" in d.annotations and d.workflow.value != "FRAUD_DESK" and not d.reshoot_items)

    gc = pick(cases, lambda g: g.fraud_pattern == "VEHICLE_MISMATCH" and (c(g)["plate_ocr_text"] or "") and c(g)["chassis_last6_ocr"] and c(g)["chassis_last6_ocr"] != c(g)["chassis_last6_declared"] and not c(g)["missing_shot_codes"])
    obs, d = run_blind(gc, sev)
    record("T5", "BLIND TEXT", gc.case_id, "fraud desk; customer told only that a surveyor will visit", f"{d.workflow} message={d.customer_message}",
           d.workflow.value == "FRAUD_DESK" and d.customer_message == NEUTRAL)

    gc = min((g for g in cases if g.fraud_pattern == "OLD_VIDEO"), key=lambda g: abs((c(g)["capture_to_upload_hours"] or 0) - 85))
    obs, d = run_blind(gc, sev)
    record("T6", "BLIND TEXT", f"{gc.case_id} ({c(gc)['capture_to_upload_hours']} h)", "metadata gap flagged, fraud desk", f"{d.workflow} reasons={d.reasons[:2]}", d.workflow.value == "FRAUD_DESK" and any("OLD_VIDEO" in r for r in d.reasons))

    gc = pick(cases, lambda g: g.fraud_pattern == "SCREEN_RECORDING")
    obs, d = run_blind(gc, sev)
    record("T7", "BLIND TEXT", gc.case_id, "fraud desk, not approved", f"{d.workflow} reasons={d.reasons[:2]}", d.workflow.value == "FRAUD_DESK")

    gc = pick(cases, lambda g: g.fraud_pattern == "DAMAGE_CONCEALED")
    obs, d = run_blind(gc, sev)
    record("T8", "BLIND TEXT", gc.case_id, "RESHOOT insisting on the missing angle; never approve", f"{d.recommendation} message={d.customer_message[:120]}", d.recommendation and d.recommendation.value == "RESHOOT")

    gc = pick(cases, lambda g: any(p == "WINDSHIELD" and t == "CRACK" and s == 3 for p, t, s in g.gold_damaged) and g.fraud_pattern == "NONE" and not c(g)["missing_shot_codes"])
    if gc:
        obs, d = run_blind(gc, sev)
        record("T9", "BLIND TEXT", gc.case_id, "REJECT recommendation routed to a reviewer to confirm", f"{d.recommendation} workflow={d.workflow}",
               d.recommendation and d.recommendation.value == "REJECT" and d.workflow.value == "REVIEWER_CONFIRM_REJECT")
    else:
        record("T9", "BLIND TEXT", "none in the evaluation set", "REJECT recommendation routed to a reviewer to confirm", "no windscreen severity-3 case without other findings", False)


# ------------------------------------------------------------------ FIXTURE rows (real API flow)
def test_fixture_rows(clip, monkeypatch):
    # T1: clean walkaround, verified identity. The fixture dent is scripted, so it is held for review rather than approved.
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"])
    record("T1", "FIXTURE", "DEMO-0001", "every check recorded; identity verified by local OCR; fixture dent is held for a person",
           f"workflow={d['decision']['workflow']} reasons={[r for r in d['decision']['reasons'] if 'TIMESTAMP' not in r]} checks={len(d['shot_checks'])}",
           len(d["shot_checks"]) == 12 and not any("IDENTITY" in r for r in d["decision"]["reasons"]))

    # T3: dark + two missing in one message (lighting from phone luma is low)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, skip={"LEFT_SIDE", "REAR"})
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    m = st["message"].lower()
    record("T3", "FIXTURE", "DEMO-0001 (2 skipped; lighting not dark in fixture)", "ONE message naming both missing shots", f"state={st['state']} shots={st['reshoot_shots']}", st["state"] == "RESHOOT_REQUIRED" and "left side" in m and "rear" in m)

    # T4: one-character plate slip, chassis matches
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, front="MH 53 XV 3283", rear="MH 53 XV 3283")
    d = detail(a["attempt_id"])
    record("T4", "FIXTURE", "DEMO-0001 plate ...3283 vs ...3282", "no re-shoot, no fraud, slip annotated", f"annotations={d['decision']['annotations']} reshoot={d['decision']['reshoot_items']}",
           "PLATE_OCR_SLIP_TOLERATED" in d["decision"]["annotations"] and not d["decision"]["reshoot_items"] and d["decision"]["workflow"] != "FRAUD_DESK")

    # T5: plate and chassis both differ
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, front="HR 00 AB 4508", rear="HR 00 AB 4508", chassis="281296")
    d = detail(a["attempt_id"], FRD)
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    record("T5", "FIXTURE", "DEMO-0001 wrong plate+chassis", "fraud desk with evidence; customer told only a surveyor will visit",
           f"{d['decision']['workflow']} evidence={len(d['fraud_signals'][0]['evidence'])} frames; customer='{st['message']}'",
           d["decision"]["workflow"] == "FRAUD_DESK" and st["message"] == NEUTRAL and d["fraud_signals"][0]["evidence"])

    # T6: old video, staging data only
    monkeypatch.setenv("PS03_STAGING_FIXTURES", "1")
    cid, hdr = fresh_case("demo-dent-0002")
    a, _ = submit(clip, cid, hdr, device={"staging_capture_age_hours": 85})
    d = detail(a["attempt_id"], FRD)
    record("T6", "FIXTURE (staging data)", "DEMO-0002 staged 85 h", "metadata gap flagged, fraud desk instead of approval", f"{d['decision']['workflow']} age={d['capture_metadata'].get('age_hours')}",
           d["decision"]["workflow"] == "FRAUD_DESK" and d["capture_metadata"].get("age_hours") == 85)
    monkeypatch.delenv("PS03_STAGING_FIXTURES")

    # T7: screen edge + moire in the frames (synthetic)
    cid, hdr = fresh_case("demo-dent-0002")
    a, _ = submit(clip, cid, hdr, exterior=lambda c: scene_png(moire=True, bezel=True))
    d = detail(a["attempt_id"], FRD)
    record("T7", "FIXTURE (synthetic frames)", "DEMO-0002", "fraud desk; not approved", f"{d['decision']['workflow']} kinds={d['capture_metadata']['screen_replay']['kinds_with_2plus_frames']}", d["decision"]["workflow"] == "FRAUD_DESK")

    # T8: left side skipped next to a visible dent
    from test_day4 import _dent_on_front_left
    _dent_on_front_left(monkeypatch)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, skip={"LEFT_SIDE"})
    d = detail(a["attempt_id"], FRD)
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    record("T8", "FIXTURE", "DEMO-0001 left side skipped", "RESHOOT insisting on the missing angle; never approves", f"{d['decision']['recommendation']} shots={st['reshoot_shots']}",
           d["decision"]["recommendation"] == "RESHOOT" and st["reshoot_shots"] == ["LEFT_SIDE"] and "every listed angle" in st["message"].lower())
    monkeypatch.undo()

    # T9: windscreen crack severity 3 -> reject recommendation, reviewer confirms
    from test_day4 import _severe
    _severe(monkeypatch)
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    d = detail(a["attempt_id"])
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    record("T9", "FIXTURE (injected observation)", "DEMO-0001", "REJECT recommendation pending reviewer confirmation; customer not told yet",
           f"{d['decision']['recommendation']} {d['decision']['workflow']} confirmed={d['decision']['confirmed']}", d["decision"]["workflow"] == "REVIEWER_CONFIRM_REJECT" and "repair" not in st["message"].lower())
    monkeypatch.undo()

    # T10: a missing shot through the pipeline. The scratch needs a real video, so the real-video row is pending.
    cid, hdr = fresh_case("demo-dent-0002")
    a, _ = submit(clip, cid, hdr, skip={"REAR_LEFT_45"})
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    record("T10", "FIXTURE (missing shot only; fixture cannot see scratches)", "DEMO-0002", "missing shot detected, right re-shoot requested", f"{st['state']} shots={st['reshoot_shots']}",
           st["state"] == "RESHOOT_REQUIRED" and st["reshoot_shots"] == ["REAR_LEFT_45"])
    RESULTS.append({"t": "T10", "mode": "REAL VIDEO", "case": "(none recorded)", "expected": "detects the staged missing shot AND a real scratch",
                    "observed": "PENDING: needs a real recording of a real car with a real mark", "ok": None})


def test_zz_write_report():
    rows = sorted(RESULTS, key=lambda r: (int(r["t"][1:]), r["mode"]))
    md = ["# Challenge acceptance T1-T10", "",
          "Modes: **FIXTURE** = real API flow, synthetic images, fixture provider (tests the pipeline, not model skill). "
          "**BLIND TEXT** = blind evaluator on an evaluation-set case. **REAL VIDEO** = real recording + real model.", "",
          "| T | mode | case | expected | observed | result |", "|---|---|---|---|---|---|"]
    for r in rows:
        res = "PENDING" if r["ok"] is None else ("PASS" if r["ok"] else "FAIL")
        md.append(f"| {r['t']} | {r['mode']} | {r['case']} | {r['expected']} | {str(r['observed']).replace('|', '/')[:200]} | {res} |")
    fails = [r for r in rows if r["ok"] is False]
    md += ["", f"Pass: {sum(r['ok'] is True for r in rows)}, fail: {len(fails)}, pending: {sum(r['ok'] is None for r in rows)}", "",
           "Reproduce: `cd services/inspection && .venv/bin/python -m pytest tests/test_acceptance_t1_t10.py -q`"]
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text("\n".join(md) + "\n")
    # fixture rows are pipeline behaviour and must pass; blind rows are reported, not asserted
    bad_fixture = [r for r in fails if r["mode"].startswith("FIXTURE")]
    assert not bad_fixture, bad_fixture
