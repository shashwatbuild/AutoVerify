"""BLIND TEXT + METADATA RUN on the 420 evaluation cases.

Separate from the gold-input rules replay (evaluation/replay.py).

What the evaluator may see (ALLOWLIST, enforced in `permitted_inputs`):
  * case metadata the capture SDK / ANPR / upload pipeline would have: declared vehicle and registration,
    capture and upload timing, GPS, lighting/blur/moire scores, missing-shot codes, plate and chassis OCR reads
  * the raw shot log (captured, timing, quality tags)
  * the written frame descriptions
What it never sees: gold_decision, gold_reasons, fraud_pattern, gold_damaged_panels, original reviewer decision/agreement,
reviewer ids and minutes, queue/turnaround, reshoot_rounds, abandonment, policy_issued, claims, panel_damage (reviewer or gold).

The evaluator must EXTRACT its own fraud signals and damage register from text and metadata, then the same
rule engine (app.engine.decision.decide) produces the outcome.

Freezing: rules below are hand-written from the template vocabulary of the descriptions. The only learned part is the
severity lookup (type + size words -> severity), fit on a fixed DEV split (sha1(case_id) % 100 < 30). Everything else is
unlearned. Reports are given for all 420, the held-out slice (not dev, not one of the ten worked examples) and the ten
worked cases tagged "seen". Caveat: the vocabulary survey that guided rule writing looked at descriptions of all cases.

Run:  services/inspection/.venv/bin/python evaluation/blind.py
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from data import ROOT, load_gold, parse_damage  # noqa: E402

from app.config import thresholds  # noqa: E402
from app.engine.decision import decide  # noqa: E402
from app.engine.identity import Match, compare, normalize  # noqa: E402
from app.schemas import (  # noqa: E402
    CaptureObservations, CaseContext, DamageFinding, DamageType, DecisionLabel, FraudPattern, FraudSignal,
    IdentityObservations, Observations, Panel, Provenance, ShotCode, ShotQuality,
)

OUT = Path(__file__).resolve().parent / "results"
LABELS = [d.value for d in DecisionLabel]
WORKED = {"INSP-71511", "INSP-73254", "INSP-71699", "INSP-72924", "INSP-71215", "INSP-72569", "INSP-71875", "INSP-72503", "INSP-70770", "INSP-71194"}

ALLOWED_CASE_FIELDS = [
    "case_id", "trigger", "days_policy_lapsed", "state", "city", "make", "model", "segment", "fuel", "mfg_year", "colour",
    "declared_reg_no", "declared_odometer_km", "idv_inr", "video_duration_sec", "video_resolution", "capture_local_time",
    "gps_present", "gps_lat", "gps_lon", "km_from_declared_address", "capture_to_upload_hours", "lighting_score", "blur_score",
    "screen_moire_score", "required_shots_missing", "missing_shot_codes", "plate_ocr_text", "plate_ocr_confidence",
    "chassis_last6_declared", "chassis_last6_ocr", "odometer_ocr_km",
]
ALLOWED_SHOT_FIELDS = ["shot_code", "captured", "start_sec", "end_sec", "shot_quality"]
FORBIDDEN_SUBSTRINGS = ["gold", "fraud_pattern", "reviewer", "claim", "policy_issued", "turnaround", "queue_hours", "abandon",
                        "reshoot_rounds", "surveyor", "owner_", "panel_damage"]


def permitted_inputs(gc) -> dict:
    """The ONLY object the evaluator receives."""
    inp = {
        "case": {k: gc.case_row.get(k) for k in ALLOWED_CASE_FIELDS},
        "shot_log": [{k: s.get(k) for k in ALLOWED_SHOT_FIELDS} for s in gc.shot_rows],
        "frame_descriptions": dict(gc.descriptions),
    }
    assert_no_leak(inp)
    return inp


def assert_no_leak(inp: dict) -> None:
    keys = set(inp["case"]) | {k for s in inp["shot_log"] for k in s}
    bad = [k for k in keys if any(f in k.lower() for f in FORBIDDEN_SUBSTRINGS)]
    assert not bad, f"leaked fields: {bad}"


# ------------------------------------------------------------------------------ text extraction
PANEL_WORDS = [  # (regex on the noun phrase, Panel)
    (r"left front door", Panel.LEFT_FRONT_DOOR), (r"left rear door", Panel.LEFT_REAR_DOOR),
    (r"right front door", Panel.RIGHT_FRONT_DOOR), (r"right rear door", Panel.RIGHT_REAR_DOOR),
    (r"front bumper", Panel.FRONT_BUMPER), (r"rear bumper", Panel.REAR_BUMPER), (r"bonnet", Panel.BONNET),
    (r"headlamp|headlight", Panel.HEADLAMPS), (r"tail ?lamp|tail ?light", Panel.TAIL_LAMPS),
    (r"windshield|windscreen", Panel.WINDSHIELD), (r"roof", Panel.ROOF), (r"boot|tailgate", Panel.BOOT_TAILGATE),
]
TYPE_WORDS = [  # order matters: more specific first
    (r"different shade|repaint|orange-peel|paint mismatch", DamageType.PAINT_MISMATCH),
    (r"missing|absent|not present", DamageType.MISSING),
    (r"broken|hanging|shattered", DamageType.BROKEN),
    (r"crack", DamageType.CRACK),
    (r"dent", DamageType.DENT),
    (r"scratch|scuff", DamageType.SCRATCH),
]
SIZE_RE = re.compile(r"(\d+ cm|coin-sized|palm-sized|hairline|small|minor|shallow|medium|noticeable|large|deep|severe|long)")
EXTRA_RE = re.compile(r"(paint intact|paint cracking|through the paint|spreading|mounting|section|unit|hanging)")
SENT = re.compile(r"(?<=[.!?])\s+")
SHOWS = re.compile(r"^The (.+?) (?:shows|has|is) (.+?)[.]?$", re.I)


HIGH_IMPACT_TYPES = {DamageType.CRACK, DamageType.BROKEN, DamageType.MISSING}
HIGH_IMPACT_PANELS = {Panel.TAIL_LAMPS, Panel.HEADLAMPS, Panel.ROOF, Panel.WINDSHIELD}


def parse_damage_sentences(descs: dict[str, str]) -> list[tuple[Panel, DamageType, str, str, str]]:
    """(panel, type, size_token, extra_token, sentence) for every damage sentence, across all views."""
    out = []
    for shot, text in descs.items():
        for sent in SENT.split(text):
            m = SHOWS.match(sent.strip())
            if not m or "view of" in sent or "Close-up" in sent:
                continue
            nounp, rest = m.group(1).lower(), m.group(2).lower()
            # v1 parser fix (made AFTER the first run, see results/blind_text_run_v0_first_run.*): "paint cracking at the edge" describes
            # the paint around a dent, it is not a crack.
            rest_for_type = rest.replace("paint cracking at the edge", "paint_edge_effect")
            if rest.startswith(("no visible", "nothing")):
                continue
            panel = next((p for rx, p in PANEL_WORDS if re.search(rx, nounp)), None)
            typ = next((t for rx, t in TYPE_WORDS if re.search(rx, rest_for_type)), None)
            if panel and typ:
                size = (SIZE_RE.search(rest) or [""])[0] if SIZE_RE.search(rest) else ""
                extra = EXTRA_RE.search(rest).group(1) if EXTRA_RE.search(rest) else ""
                out.append((panel, typ, size, extra, sent))
    return out


class SeverityTable:
    """Learned on the DEV split only: majority severity by (panel,type,size,extra) -> (type,size,extra) -> (type,size) -> type."""

    def __init__(self):
        self.votes: dict[tuple, Counter] = defaultdict(Counter)

    def fit_one(self, panel, typ, size, extra, sev):
        for key in ((panel, typ, size, extra), (typ, size, extra), (typ, size), (typ,)):
            self.votes[key][sev] += 1

    def predict(self, panel, typ, size, extra) -> int:
        return self.predict_with_confidence(panel, typ, size, extra)[0]

    def predict_with_confidence(self, panel, typ, size, extra) -> tuple[int, bool]:
        """(severity, confident). Not confident when severity 3 is plausible but not established by the evidence
        (a coarser bucket that contains any 3, mixed exact votes containing a 3, or nothing known at all)."""
        for i, key in enumerate(((panel, typ, size, extra), (typ, size, extra), (typ, size), (typ,))):
            votes = self.votes.get(key)
            if votes:
                sev = votes.most_common(1)[0][0]
                unanimous = len(votes) == 1
                if i == 0 and unanimous:
                    return sev, True            # exact wording seen, one answer
                return sev, 3 not in votes      # coarser or mixed: confident only if a severity 3 is ruled out
        return 2, False


def is_dev(case_id: str) -> bool:
    return int(hashlib.sha1(case_id.encode()).hexdigest(), 16) % 100 < 30


def fit_severity(cases) -> SeverityTable:
    tab = SeverityTable()
    for gc in cases:
        if not is_dev(gc.case_id) or gc.case_id in WORKED:
            continue
        gold = {(p, t): s for p, t, s in gc.gold_damaged}
        for panel, typ, size, extra, _ in parse_damage_sentences(gc.descriptions):
            sev = gold.get((panel.value, typ.value))
            if sev:
                tab.fit_one(panel, typ, size, extra, sev)
    return tab


# ------------------------------------------------------------------------------ fraud extraction
def screen_signals(descs: dict[str, str]) -> tuple[set[str], list[str]]:
    kinds, frames = set(), []
    for shot, t in descs.items():
        tl = t.lower()
        hit = False
        if "moiré" in tl or "moire" in tl:
            kinds.add("moire"); hit = True
        if "screen edge" in tl:
            kinds.add("screen_edge"); hit = True
        if "washed out" in tl or "rolling lines" in tl:
            kinds.add("washed_colour_rolling_lines"); hit = True
        if hit:
            frames.append(shot)
    return kinds, frames


def concealed_frames(descs: dict[str, str]) -> list[str]:
    return [s for s, t in descs.items() if re.search(r"moves quickly past|stays far from the car|far from the car", t, re.I)]


def description_vehicle(descs: dict[str, str]) -> dict:
    """Colour/make/model as written in the descriptions (e.g. 'of a white Mahindra Scorpio')."""
    cols = Counter(); cars = Counter()
    for t in descs.values():
        m = re.search(r"of a (\w+) ([A-Z][\w ]+?)[,.]", t)
        if m:
            cols[m.group(1).lower()] += 1
            cars[m.group(2).strip().lower()] += 1
    return {"colour": cols.most_common(1)[0][0] if cols else None, "car": cars.most_common(1)[0][0] if cars else None}


def description_plates(descs: dict[str, str]) -> list[str]:
    return [normalize(m.group(1)) for t in descs.values() for m in [re.search(r"Number plate reads ([A-Z0-9 ]+?)\.", t)] if m]


def extract(inp: dict, sev: SeverityTable) -> tuple[Observations, dict]:
    c, descs = inp["case"], inp["frame_descriptions"]
    th = thresholds()
    notes: dict = {}
    quality = {ShotCode(s["shot_code"]): ShotQuality(s["shot_quality"]) for s in inp["shot_log"]}
    missing = [ShotCode(x.strip()) for x in (c.get("missing_shot_codes") or "").split(",") if x.strip()]

    # ---- damage register from text
    reg: dict[tuple, int] = {}
    uncertain: list[Panel] = []
    for panel, typ, size, extra, _ in parse_damage_sentences(descs):
        s, seen = sev.predict_with_confidence(panel, typ, size, extra)
        reg[(panel, typ)] = max(reg.get((panel, typ), 0), s)
        # Day 6 fix: when severity 3 is plausible but not established for a high-impact type or panel, the evaluator must not
        # settle on a lower severity and approve. It stays in the register for staff; the case goes to a person (plan priority 5).
        if not seen and (typ in HIGH_IMPACT_TYPES or panel in HIGH_IMPACT_PANELS) and panel not in uncertain:
            uncertain.append(panel)
    notes["uncertain_high_impact_unseen_wording"] = [p.value for p in uncertain]
    damage = [DamageFinding(panel=p, damage_type=t, severity=s, provenance=Provenance.BLIND_TEXT) for (p, t), s in reg.items()]

    # ---- fraud signals from text + metadata
    signals: list[FraudSignal] = []
    kinds, sframes = screen_signals(descs)
    moire = c.get("screen_moire_score") or 0
    if len(kinds) >= 2 or (kinds and moire >= 0.5):  # one weak visual signal alone is not credible
        signals.append(FraudSignal(pattern=FraudPattern.SCREEN_RECORDING, credible=True, provenance=Provenance.BLIND_TEXT,
                                   detail=f"text signals {sorted(kinds)} in {sframes}; moire_score={moire}"))
    notes["screen_kinds"] = sorted(kinds)
    cf = concealed_frames(descs)
    if cf:
        signals.append(FraudSignal(pattern=FraudPattern.DAMAGE_CONCEALED, credible=True, provenance=Provenance.BLIND_TEXT,
                                   detail=f"camera rushes past or stays far in {cf}"))
    # vehicle mismatch beyond the engine's own plate+chassis rule: plate differs AND the described car differs
    plate_cmp = compare(c.get("plate_ocr_text"), c["declared_reg_no"])
    dv = description_vehicle(descs)
    declared_car = f"{c.get('make') or ''} {c.get('model') or ''}".strip().lower()
    car_differs = bool(dv["car"]) and declared_car and dv["car"] != declared_car
    colour_differs = bool(dv["colour"]) and c.get("colour") and dv["colour"] != str(c["colour"]).lower()
    notes["described"] = dv
    if plate_cmp is Match.DIFFER and (car_differs or colour_differs):
        signals.append(FraudSignal(pattern=FraudPattern.VEHICLE_MISMATCH, credible=True, provenance=Provenance.BLIND_TEXT,
                                   detail=f"plate differs; described vehicle {dv} vs declared {declared_car}/{c.get('colour')}"))

    obs = Observations(
        context=CaseContext(case_id=c["case_id"], idv_inr=c.get("idv_inr"), commercial=False, prior_failed_submissions=0),
        capture=CaptureObservations(lighting_score=c.get("lighting_score"), blur_score=c.get("blur_score"),
                                    capture_age_hours=c.get("capture_to_upload_hours"), shot_quality=quality, missing_shots=missing),
        identity=IdentityObservations(plate_declared=c["declared_reg_no"], plate_read=c.get("plate_ocr_text"),
                                      chassis_declared=c["chassis_last6_declared"], chassis_read=c.get("chassis_last6_ocr")),
        fraud_signals=signals, damage=damage, uncertain_findings=uncertain,
    )
    return obs, notes


# ------------------------------------------------------------------------------ scoring
def wilson(k: int, n: int, z: float = 1.96) -> list[float] | None:
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / d
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0, centre - half), 3), round(min(1, centre + half), 3)]


def label_of(dec) -> str:
    return dec.recommendation.value if dec.recommendation else "UNRESOLVED"


def night(c) -> bool:
    try:
        h = int(str(c["capture_local_time"]).split(":")[0])
    except Exception:
        return False
    return h < 6 or h >= 19


def score(rows: list[dict]) -> dict:
    n = len(rows)
    ok = sum(r["correct"] for r in rows)
    conf = defaultdict(Counter)
    for r in rows:
        conf[r["gold"]][r["predicted"]] += 1
    per = {}
    for lab in LABELS:
        tp = conf[lab][lab]
        fn = sum(conf[lab].values()) - tp
        fp = sum(conf[g][lab] for g in LABELS if g != lab)
        per[lab] = {"gold_n": tp + fn, "precision": round(tp / (tp + fp), 3) if tp + fp else None, "recall": round(tp / (tp + fn), 3) if tp + fn else None}
    return {"n": n, "correct": ok, "accuracy": round(ok / n, 4) if n else None, "wilson95": wilson(ok, n),
            "unresolved": sum(r["predicted"] == "UNRESOLVED" for r in rows),
            "confusion": {g: dict(conf[g]) for g in LABELS}, "per_class": per}


def run() -> dict:
    cases = load_gold()
    sev = fit_severity(cases)
    th = thresholds()
    rows = []
    for gc in cases:
        inp = permitted_inputs(gc)                  # leak-checked allowlist
        obs, notes = extract(inp, sev)
        dec = decide(obs, th)
        got = label_of(dec)
        pred_reg = {(d.panel.value, d.damage_type.value): d.severity for d in obs.damage}
        gold_reg = {(p, t): s for p, t, s in gc.gold_damaged}
        rows.append({
            "case_id": gc.case_id, "gold": gc.gold_decision, "predicted": got, "workflow": dec.workflow.value, "correct": got == gc.gold_decision,
            "split": "seen_worked" if gc.case_id in WORKED else ("dev" if is_dev(gc.case_id) else "held_out"),
            "fraud_pattern_gold_for_scoring_only": gc.fraud_pattern, "reasons": dec.reasons, "pred_reg": sorted(f"{p}:{t}:{s}" for (p, t), s in pred_reg.items()),
            "gold_reg": sorted(f"{p}:{t}:{s}" for (p, t), s in gold_reg.items()), "night": night(gc.case_row), "segment": gc.case_row.get("segment"),
            "colour": gc.case_row.get("colour"), "notes": notes, "_pred": pred_reg, "_gold": gold_reg,
        })

    res = {"report": "BLIND TEXT + METADATA RUN (v2: Day 6 high-impact-uncertainty fix on top of v1; v0 and v1 are saved separately)", "scope": "Evaluator saw only the allow-listed inputs. Fraud and damage were extracted by it. "
           "Not the gold-input replay. Not a real-video evaluation.", "threshold_version": th.version}
    res["all_420"] = score(rows)
    res["held_out"] = score([r for r in rows if r["split"] == "held_out"])
    res["dev"] = score([r for r in rows if r["split"] == "dev"])
    res["seen_worked_10"] = score([r for r in rows if r["split"] == "seen_worked"])
    clean = [r for r in rows if r["fraud_pattern_gold_for_scoring_only"] == "NONE"]
    res["clean_subset_no_gold_fraud"] = {**score(clean), "definition": "no gold fraud pattern (gold used for slicing the report only)"}
    # fraud: detection and disposition per pattern
    fr = {}
    for pat in ("VEHICLE_MISMATCH", "OLD_VIDEO", "SCREEN_RECORDING", "DAMAGE_CONCEALED"):
        sub = [r for r in rows if r["fraud_pattern_gold_for_scoring_only"] == pat]
        want = "RESHOOT" if pat == "DAMAGE_CONCEALED" else "REJECT"
        det_key = {"VEHICLE_MISMATCH": "VEHICLE_MISMATCH", "OLD_VIDEO": "OLD_VIDEO", "SCREEN_RECORDING": "SCREEN_RECORDING", "DAMAGE_CONCEALED": "DAMAGE_CONCEALED"}[pat]
        detected = sum(any(det_key in x for x in r["reasons"]) for r in sub)
        correct_disp = sum(r["predicted"] == want for r in sub)
        fr[pat] = {"n": len(sub), "pattern_detected": detected, "correct_disposition": correct_disp, "expected_label": want,
                   "recall_disposition": round(correct_disp / len(sub), 3), "wilson95": wilson(correct_disp, len(sub))}
    genuine = [r for r in rows if r["fraud_pattern_gold_for_scoring_only"] == "NONE"]
    fr["false_referral_on_genuine"] = {"n": len(genuine), "routed_to_fraud_desk": sum(r["workflow"] == "FRAUD_DESK" for r in genuine)}
    res["fraud"] = fr
    # damage register
    tot = Counter(); hit = Counter(); typ_ok = Counter(); sev_ok = Counter(); fp = 0; fp_cases = 0; unseen_panel = 0
    for r in rows:
        if r["colour"] is None:
            pass
        gold, pred = r["_gold"], r["_pred"]
        gp = {p for p, _ in gold}
        for (p, t), s in gold.items():
            tot[s] += 1
            if p in {x for x, _ in pred}:
                hit[s] += 1
                if (p, t) in pred:
                    typ_ok[s] += 1
                    if pred[(p, t)] == s:
                        sev_ok[s] += 1
        extra = [k for k in pred if k[0] not in gp]
        fp += len(extra); fp_cases += bool(extra)
    res["damage_register"] = {
        "gold_entries_by_severity": dict(tot),
        "panel_recall_by_severity": {s: round(hit[s] / tot[s], 3) for s in sorted(tot)},
        "panel_recall_overall": round(sum(hit.values()) / sum(tot.values()), 3),
        "type_match_by_severity": {s: round(typ_ok[s] / tot[s], 3) for s in sorted(tot)},
        "exact_type_and_severity_by_severity": {s: round(sev_ok[s] / tot[s], 3) for s in sorted(tot)},
        "false_positive_panels_total": fp, "cases_with_false_positive_panel": fp_cases,
        "note": "Gold panels are scored against what the text extractor reported; panels hidden by a missing shot are counted missed.",
    }
    sl = {}
    for name, key in (("day_night", lambda r: "night" if r["night"] else "day"), ("segment", lambda r: r["segment"]), ("colour", lambda r: r["colour"])):
        groups = defaultdict(list)
        for r in rows:
            groups[key(r)].append(r)
        sl[name] = {k: {"n": len(v), "correct": sum(x["correct"] for x in v), "accuracy": round(sum(x["correct"] for x in v) / len(v), 3),
                        "wilson95": wilson(sum(x["correct"] for x in v), len(v)), "underpowered": len(v) < 20} for k, v in sorted(groups.items(), key=lambda kv: str(kv[0]))}
    res["slices"] = sl
    res["reviewer_context_not_comparable"] = "Historical reviewer agreement on these 420 is 301/420 (71.7%); the brief's 90.5% is for the full 3,600."
    res["leak_audit"] = leak_audit(cases)
    res["top_consequential_errors"] = top_errors(rows, cases, sev)
    res["failing_case_ids"] = [r["case_id"] for r in rows if not r["correct"]]
    res["failures"] = [{k: r[k] for k in ("case_id", "gold", "predicted", "workflow", "split", "reasons", "pred_reg", "gold_reg", "fraud_pattern_gold_for_scoring_only")} for r in rows if not r["correct"]]
    res["rows"] = [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows]
    return res



def leak_audit(cases) -> dict:
    """Machine-checked evidence that the evaluator ran on permitted inputs only."""
    import inspect
    checked = 0
    for gc in cases:
        assert_no_leak(permitted_inputs(gc))
        checked += 1
    evaluator_fns = [extract, parse_damage_sentences, screen_signals, concealed_frames, description_vehicle, description_plates, SeverityTable.predict, label_of]
    banned = ("gold", "fraud_pattern", "reviewer", "claim_", "policy_issued", "gc.", "reviewer_agreed")
    hits = {f.__qualname__: [b for b in banned if b in inspect.getsource(f)] for f in evaluator_fns}
    return {
        "cases_checked_by_assert_no_leak": checked,
        "allowed_case_fields": ALLOWED_CASE_FIELDS, "allowed_shot_fields": ALLOWED_SHOT_FIELDS,
        "forbidden_field_substrings": FORBIDDEN_SUBSTRINGS,
        "evaluator_functions_scanned": [f.__qualname__ for f in evaluator_fns],
        "forbidden_tokens_found_in_evaluator_source": {k: v for k, v in hits.items() if v},
        "gold_labels_used_only_for": ["scoring", "choosing the DEV split's severity lookup (fit_severity, 30% of cases by sha1)", "slicing the report"],
        "historical_reviewer_decisions_seen_by_evaluator": False,
        "claims_outcomes_seen_by_evaluator": False,
    }


def consequence(r: dict) -> tuple[int, str]:
    """Higher = worse for the business. A false approval of fraud or severe damage is the costliest error."""
    gold, pred, fraud = r["gold"], r["predicted"], r["fraud_pattern_gold_for_scoring_only"]
    approved = pred in ("APPROVE", "APPROVE_WITH_EXCLUSIONS")
    if gold == "REJECT" and approved:
        return 100, "FALSE APPROVAL of " + ("fraud (" + fraud + ")" if fraud != "NONE" else "severe damage")
    if fraud != "NONE" and gold == "REJECT" and pred == "RESHOOT":
        return 80, "FRAUD SENT BACK AS A RE-SHOOT (customer asked to try again, fraud desk never sees it)"
    if gold in ("APPROVE", "APPROVE_WITH_EXCLUSIONS") and pred == "REJECT":
        return 60, "FALSE REJECT of a clean or minor-damage car"
    if pred == "UNRESOLVED":
        return 40, "UNRESOLVED (a person must decide; no wrong outcome reached)"
    return 20, "WRONG LABEL"


def cause_of(r: dict, gc, sev: "SeverityTable") -> tuple[str, str, str]:
    """(cause, evidence excerpt, regression test target)."""
    c = gc.case_row
    pred = {x.rsplit(":", 1)[0]: int(x.rsplit(":", 1)[1]) for x in r["pred_reg"]}
    gold = {x.rsplit(":", 1)[0]: int(x.rsplit(":", 1)[1]) for x in r["gold_reg"]}
    for k, g in gold.items():
        if k in pred and pred[k] < g:
            parsed = [x for x in parse_damage_sentences(gc.descriptions) if f"{x[0].value}:{x[1].value}" == k]
            seen = any(sev.votes.get((x[0], x[1], x[2], x[3])) for x in parsed)
            why = ("exact wording was seen in the dev fit but voted lower" if seen else
                   "this panel+wording never appeared in the 30% dev fit, so the lookup fell back to a coarser key and guessed a lower severity")
            return (f"SEVERITY UNDER-GRADE: {why}. Wording is not ambiguous across the full set; the sample was too small, and unseen wording must not default low",
                    f"{k} gold {g}, evaluator {pred[k]}. Text: {[x[4] for x in parsed][:1]}", f"test_blind_regressions::{r['case_id']}")
    panels_g = {k.split(':')[0] for k in gold}
    for k in pred:
        if k.split(":")[0] in panels_g and k not in gold:
            sent = [x[4] for x in parse_damage_sentences(gc.descriptions) if f"{x[0].value}:{x[1].value}" == k]
            return ("DAMAGE TYPE MIS-PARSE", f"{k} reported, gold has {sorted(x for x in gold if x.split(':')[0] == k.split(':')[0])}. Text: {sent[:1]}", f"test_blind_regressions::{r['case_id']}")
    if r["workflow"] == "IDENTITY_REVIEW":
        dv = description_vehicle(gc.descriptions)
        return ("PLAN ROUTE, NOT A BUG: readable plate differs but chassis matches goes to the identity reviewer pending owner sign-off (SOP 13 'or the reverse'); "
                "gold calls it a wrong-vehicle fraud", f"plate OCR {c.get('plate_ocr_text')} vs declared {c['declared_reg_no']}; chassis {c.get('chassis_last6_ocr')} vs {c['chassis_last6_declared']}; described {dv}",
                f"test_blind_regressions::{r['case_id']}")
    if r["predicted"] == "RESHOOT":
        return ("PRECEDENCE: unreadable plate/missing shots force a re-shoot before a wrong-vehicle suspicion can be raised (plan priority 3 before the identity check needs a read)",
                f"missing={c.get('missing_shot_codes')}; plate OCR {c.get('plate_ocr_text')}; reasons {r['reasons'][:3]}", f"test_blind_regressions::{r['case_id']}")
    return ("OTHER", str(r["reasons"][:3]), f"test_blind_regressions::{r['case_id']}")


def top_errors(rows, cases, sev, n=10) -> list[dict]:
    by = {c.case_id: c for c in cases}
    bad = [r for r in rows if not r["correct"]]
    scored = sorted(((consequence(r), r) for r in bad), key=lambda t: (-t[0][0], t[1]["case_id"]))
    out = []
    for i, ((score, why), r) in enumerate(scored[:n], 1):
        cause, evidence, test = cause_of(r, by[r["case_id"]], sev)
        out.append({"rank": i, "case_id": r["case_id"], "consequence_score": score, "consequence": why, "expected": r["gold"], "observed": r["predicted"],
                    "split": r["split"], "evidence": evidence, "cause": cause, "regression_test": test})
    return out


def main() -> int:
    res = run()
    OUT.mkdir(exist_ok=True)
    (OUT / "blind_text_run.json").write_text(json.dumps(res, indent=2, default=str))
    a, h = res["all_420"], res["held_out"]
    md = [
        "# Blind text + metadata run (420 cases)", "", f"> {res['scope']}", "",
        f"- All 420: **{a['correct']}/{a['n']}** ({a['accuracy']:.1%}), Wilson 95% {a['wilson95']}; unresolved (no label, a person decides): {a['unresolved']}",
        f"- Held-out ({h['n']} cases, not dev, not worked examples): **{h['correct']}/{h['n']}** ({h['accuracy']:.1%}), Wilson 95% {h['wilson95']}",
        f"- Dev ({res['dev']['n']} cases; severity lookup fit here): {res['dev']['correct']}/{res['dev']['n']}",
        f"- Ten worked examples (seen): {res['seen_worked_10']['correct']}/{res['seen_worked_10']['n']}",
        f"- Clean subset (no gold fraud): {res['clean_subset_no_gold_fraud']['correct']}/{res['clean_subset_no_gold_fraud']['n']}",
        "- Target for the challenge is >=387/420 (92%); this run does not claim it unless the number above says so.",
        f"- {res['reviewer_context_not_comparable']}", "",
        "## Confusion, all 420 (rows gold, columns predicted)", "", "| gold \\ pred | " + " | ".join(LABELS + ["UNRESOLVED"]) + " |", "|---|" + "---|" * (len(LABELS) + 1),
    ]
    for g in LABELS:
        md.append(f"| {g} | " + " | ".join(str(a["confusion"][g].get(p, 0)) for p in LABELS + ["UNRESOLVED"]) + " |")
    md += ["", "## Per class", ""] + [f"- {k}: n={v['gold_n']} precision={v['precision']} recall={v['recall']}" for k, v in a["per_class"].items()]
    md += ["", "## Fraud (disposition recall; target >=85% each)", "", "| pattern | n | pattern detected | correct disposition | recall | Wilson 95% |", "|---|---|---|---|---|---|"]
    for p, v in res["fraud"].items():
        if p != "false_referral_on_genuine":
            md.append(f"| {p} | {v['n']} | {v['pattern_detected']} | {v['correct_disposition']} ({v['expected_label']}) | {v['recall_disposition']} | {v['wilson95']} |")
    f = res["fraud"]["false_referral_on_genuine"]
    md.append(f"\nGenuine cases routed to the fraud desk: {f['routed_to_fraud_desk']}/{f['n']}")
    d = res["damage_register"]
    md += ["", "## Damage register (target >=90% overall, >=85% severity 1)", "",
           f"- Panel recall overall: {d['panel_recall_overall']}; by severity: {d['panel_recall_by_severity']} (gold entries {d['gold_entries_by_severity']})",
           f"- Type match by severity: {d['type_match_by_severity']}", f"- Exact type+severity: {d['exact_type_and_severity_by_severity']}",
           f"- False-positive panels: {d['false_positive_panels_total']} in {d['cases_with_false_positive_panel']} cases"]
    md += ["", "## Slices", ""]
    for name, groups in res["slices"].items():
        md.append(f"- {name}: " + "; ".join(f"{k} {v['correct']}/{v['n']} = {v['accuracy']} {v['wilson95']}{' (underpowered, n<20)' if v['underpowered'] else ''}" for k, v in groups.items()))
    la = res["leak_audit"]
    md += ["", "## Leak audit (machine-checked)", "",
           f"- Evaluator input allowlist enforced on all {la['cases_checked_by_assert_no_leak']} cases. Forbidden field substrings: {la['forbidden_field_substrings']}",
           f"- Forbidden tokens found in evaluator source: {la['forbidden_tokens_found_in_evaluator_source'] or 'none'}",
           f"- Historical reviewer decisions seen by evaluator: {la['historical_reviewer_decisions_seen_by_evaluator']}; claims outcomes seen: {la['claims_outcomes_seen_by_evaluator']}",
           f"- Gold labels used only for: {', '.join(la['gold_labels_used_only_for'])}"]
    md += ["", "## Ten most consequential errors", "", "| # | case | consequence | expected | observed | cause | evidence | regression test |", "|---|---|---|---|---|---|---|---|"]
    for e in res["top_consequential_errors"]:
        md.append(f"| {e['rank']} | {e['case_id']} ({e['split']}) | {e['consequence']} | {e['expected']} | {e['observed']} | {e['cause']} | {str(e['evidence']).replace('|', '/')[:220]} | `{e['regression_test']}` |")
    md += ["", f"## Failing case IDs ({len(res['failing_case_ids'])})", "", ", ".join(res["failing_case_ids"]) or "none", "",
           "## Reproduce", "", "    services/inspection/.venv/bin/python evaluation/blind.py", ""]
    (OUT / "blind_text_run.md").write_text("\n".join(md))
    print(f"BLIND TEXT RUN: all {a['correct']}/{a['n']} ({a['accuracy']:.1%}) | held-out {h['correct']}/{h['n']} ({h['accuracy']:.1%}) | dev {res['dev']['correct']}/{res['dev']['n']} | unresolved {a['unresolved']}")
    for p, v in res["fraud"].items():
        if p != "false_referral_on_genuine":
            print(f"  fraud {p}: disposition {v['correct_disposition']}/{v['n']} (detected {v['pattern_detected']})")
    print(f"  damage panel recall {d['panel_recall_overall']} by sev {d['panel_recall_by_severity']} | FP panels {d['false_positive_panels_total']}")
    print(f"  failing: {len(res['failing_case_ids'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
