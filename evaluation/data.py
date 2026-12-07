"""Importer for the supplied workbooks. Source files are opened read-only and never modified.

Validates the join the build plan requires:
  unique case_id, unique case_id+shot_code, recognised panels, full coverage of the 420 join.
Raw values are kept; normalisation is applied only where noted. Nothing is coerced to zero.
"""
from __future__ import annotations

import sys
from dataclasses import dataclass, field
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "inspection"))

from app.schemas import (  # noqa: E402
    CaptureObservations,
    CaseContext,
    DamageFinding,
    DamageType,
    FraudPattern,
    FraudSignal,
    IdentityObservations,
    Observations,
    Panel,
    Provenance,
    ShotCode,
    ShotQuality,
)

DATA = ROOT / "Data"
EVAL_XLSX = DATA / "PS-03_evaluation_set.xlsx"
CASES_XLSX = DATA / "PS-03_inspection_cases.xlsx"


def _sheet(path: Path, name: str) -> list[dict]:
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    rows = wb[name].iter_rows(values_only=True)
    header = next(rows)
    out = [dict(zip(header, r)) for r in rows if any(v is not None for v in r)]
    wb.close()
    return out


@dataclass
class GoldCase:
    case_id: str
    gold_decision: str
    gold_reasons: str
    fraud_pattern: str
    gold_damaged: list[tuple[str, str, int]]
    reviewer_decision: str
    reviewer_agreed: bool
    case_row: dict
    shot_rows: list[dict] = field(default_factory=list)
    descriptions: dict[str, str] = field(default_factory=dict)


def parse_damage(text: str | None) -> list[tuple[str, str, int]]:
    if not text or text.strip().upper() == "NONE":
        return []
    out = []
    for part in text.split(","):
        panel, dtype, sev = [x.strip() for x in part.split(":")]
        out.append((panel, dtype, int(sev)))
    return out


def load_gold() -> list[GoldCase]:
    gold = _sheet(EVAL_XLSX, "gold_labels")
    desc = _sheet(EVAL_XLSX, "frame_descriptions")
    cases = _sheet(CASES_XLSX, "cases")
    shots = _sheet(CASES_XLSX, "shot_log")
    panels = _sheet(CASES_XLSX, "panel_damage")

    # --- validation -------------------------------------------------------------
    ids = [g["case_id"] for g in gold]
    assert len(ids) == len(set(ids)) == 420, f"gold case ids not unique/420: {len(ids)}"
    case_ids = [c["case_id"] for c in cases]
    assert len(case_ids) == len(set(case_ids)), "duplicate case_id in cases sheet"
    shot_keys = [(s["case_id"], s["shot_code"]) for s in shots]
    assert len(shot_keys) == len(set(shot_keys)), "duplicate case_id+shot_code in shot_log"
    valid_panels = {p.value for p in Panel}
    bad = {p["panel"] for p in panels} - valid_panels
    assert not bad, f"unrecognised panels: {bad}"
    valid_shots = {s.value for s in ShotCode}
    assert {s["shot_code"] for s in shots} <= valid_shots, "unknown shot code in shot_log"
    desc_keys = [(d["case_id"], d["shot_code"]) for d in desc]
    assert len(desc_keys) == len(set(desc_keys)), "duplicate case_id+shot_code in frame_descriptions"

    by_case = {c["case_id"]: c for c in cases}
    missing_join = [i for i in ids if i not in by_case]
    assert not missing_join, f"gold cases missing from cases sheet: {missing_join[:5]}"

    shots_by: dict[str, list[dict]] = {}
    for s in shots:
        shots_by.setdefault(s["case_id"], []).append(s)
    desc_by: dict[str, dict[str, str]] = {}
    for d in desc:
        desc_by.setdefault(d["case_id"], {})[d["shot_code"]] = d["frame_description"]

    out = []
    for g in gold:
        out.append(
            GoldCase(
                case_id=g["case_id"],
                gold_decision=g["gold_decision"],
                gold_reasons=g["gold_reasons"] or "",
                fraud_pattern=g["fraud_pattern"] or "NONE",
                gold_damaged=parse_damage(g["gold_damaged_panels"]),
                reviewer_decision=g["original_reviewer_decision"],
                reviewer_agreed=bool(g["reviewer_agreed_with_gold"]),
                case_row=by_case[g["case_id"]],
                shot_rows=shots_by.get(g["case_id"], []),
                descriptions=desc_by.get(g["case_id"], {}),
            )
        )
    return out


def gold_input_observations(gc: GoldCase) -> Observations:
    """Observations for the GOLD-INPUT replay. Fraud pattern and damage come from gold labels.

    Never use this builder for the blind or real-video evaluations.
    """
    c = gc.case_row
    quality = {ShotCode(s["shot_code"]): ShotQuality(s["shot_quality"]) for s in gc.shot_rows}
    missing = [ShotCode(x.strip()) for x in (c.get("missing_shot_codes") or "").split(",") if x.strip()]
    fraud = []
    if gc.fraud_pattern != "NONE":
        fraud.append(FraudSignal(pattern=FraudPattern(gc.fraud_pattern), credible=True, provenance=Provenance.GOLD_INPUT))
    damage = [
        DamageFinding(panel=Panel(p), damage_type=DamageType(t), severity=s, provenance=Provenance.GOLD_INPUT)
        for p, t, s in gc.gold_damaged
    ]
    return Observations(
        context=CaseContext(case_id=gc.case_id, idv_inr=c.get("idv_inr"), commercial=False, prior_failed_submissions=0),
        capture=CaptureObservations(
            lighting_score=c.get("lighting_score"),
            blur_score=c.get("blur_score"),
            capture_age_hours=c.get("capture_to_upload_hours"),
            shot_quality=quality,
            missing_shots=missing,
        ),
        identity=IdentityObservations(
            plate_declared=c["declared_reg_no"],
            plate_read=c.get("plate_ocr_text"),
            chassis_declared=c["chassis_last6_declared"],
            chassis_read=c.get("chassis_last6_ocr"),
        ),
        fraud_signals=fraud,
        damage=damage,
    )
