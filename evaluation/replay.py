"""GOLD-INPUT RULES REPLAY on the 420 evaluation cases.

What this is:  a rule-consistency check. Gold fraud patterns and gold damage are SUPPLIED as
               inputs, together with workbook capture metadata. It tests decision precedence only.
What it is NOT: a blind evaluation and not a real-video evaluation. Do not quote this number as
               model accuracy. Blind-text and real-video runs live in separate reports.

Run:  python evaluation/replay.py            (from the repo root, any Python 3.11+ with openpyxl+pydantic)
      services/inspection/.venv/bin/python evaluation/replay.py
"""
from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from data import ROOT, gold_input_observations, load_gold  # noqa: E402

from app.config import thresholds  # noqa: E402
from app.engine.decision import decide  # noqa: E402
from app.schemas import DecisionLabel, Workflow  # noqa: E402

LABELS = [d.value for d in DecisionLabel]
OUT = Path(__file__).resolve().parent / "results"


def final_label(dec) -> str:
    """4-class label for scoring. Pure workflow states (no label) are reported as UNRESOLVED."""
    return dec.recommendation.value if dec.recommendation else "UNRESOLVED"


def wrong_order_label(obs, dec) -> str:
    """Deliberately wrong precedence (severity ahead of quality). Regression check only."""
    if dec.workflow is Workflow.FRAUD_DESK:
        return final_label(dec)
    if any(d.severity >= 3 for d in obs.damage):
        return "REJECT"
    return final_label(dec)


def run(th=None) -> dict:
    cases = load_gold()
    th = th or thresholds()
    rows, confusion = [], defaultdict(Counter)
    wrong_order_correct = 0
    for gc in cases:
        obs = gold_input_observations(gc)
        dec = decide(obs, th)
        got = final_label(dec)
        confusion[gc.gold_decision][got] += 1
        ok = got == gc.gold_decision
        wrong_order_correct += wrong_order_label(obs, dec) == gc.gold_decision
        rows.append(
            {
                "case_id": gc.case_id,
                "gold": gc.gold_decision,
                "predicted": got,
                "workflow": dec.workflow.value,
                "correct": ok,
                "fraud_pattern_gold_input": gc.fraud_pattern,
                "reasons": dec.reasons,
                "gold_reasons": gc.gold_reasons,
                "annotations": dec.annotations,
                "advisories": dec.advisories,
                "rule": dec.trace[-1].rule if dec.trace else "",
            }
        )
    n = len(rows)
    correct = sum(r["correct"] for r in rows)
    per_class = {}
    for lab in LABELS:
        tp = confusion[lab][lab]
        fn = sum(confusion[lab].values()) - tp
        fp = sum(confusion[g][lab] for g in LABELS if g != lab)
        per_class[lab] = {
            "gold_n": tp + fn,
            "precision": round(tp / (tp + fp), 4) if tp + fp else None,
            "recall": round(tp / (tp + fn), 4) if tp + fn else None,
        }
    # fraud routing: pattern -> (n, routed correctly)
    fraud = {}
    for pat in ("VEHICLE_MISMATCH", "OLD_VIDEO", "SCREEN_RECORDING", "DAMAGE_CONCEALED"):
        sub = [r for r in rows if r["fraud_pattern_gold_input"] == pat]
        want = "RESHOOT" if pat == "DAMAGE_CONCEALED" else "REJECT"
        okc = sum(r["predicted"] == want for r in sub)
        fraud[pat] = {"n": len(sub), "correct_disposition": okc, "expected_label": want}
    reviewer_agree = sum(gc.reviewer_agreed for gc in cases)

    no_dark_agg = None
    th_alt = th.model_copy(update={"dark_shot_aggregate": 10_000})
    no_dark_agg = sum(
        final_label(decide(gold_input_observations(gc), th_alt)) == gc.gold_decision for gc in cases
    )
    return {
        "report": "GOLD-INPUT RULES REPLAY",
        "scope": "Gold fraud pattern and gold damage are supplied as inputs. Tests decision precedence only. "
        "Not a blind evaluation. Not a real-video evaluation.",
        "threshold_version": th.version,
        "cases": n,
        "correct": correct,
        "accuracy": round(correct / n, 4),
        "target_correct_at_92pct": 387,
        "confusion_gold_rows_by_predicted": {g: dict(confusion[g]) for g in LABELS},
        "per_class": per_class,
        "fraud_routing_gold_input": fraud,
        "regression_checks": {
            "wrong_order_severity_before_quality_correct": wrong_order_correct,
            "case_level_thresholds_only_no_dark_aggregate_correct": no_dark_agg,
        },
        "context_not_comparable": {
            "historical_reviewer_agreement_on_these_420": f"{reviewer_agree}/{n} ({reviewer_agree / n:.1%})",
            "brief_baseline_reviewer_agreement_full_3600": "90.5% (420 over-represents hard cases)",
        },
        "mismatches": [r for r in rows if not r["correct"]],
        "rows": rows,
    }


def benchmark_discrepancies() -> list[str]:
    """Gold entries that disagree with the SOP severity rules (owner to adjudicate)."""
    notes = []
    for gc in load_gold():
        for panel, dtype, sev in gc.gold_damaged:
            if dtype in ("BROKEN", "MISSING") and sev < 3:
                notes.append(f"{gc.case_id}: {panel}:{dtype}:{sev} (SOP: broken/missing is severity 3)")
    return notes


def main() -> int:
    res = run()
    disc = benchmark_discrepancies()
    res["benchmark_discrepancies"] = {"count": len(disc), "examples": disc[:10]}
    OUT.mkdir(exist_ok=True)
    (OUT / "gold_input_replay.json").write_text(json.dumps(res, indent=2))
    md = [
        "# Gold-input rules replay (420 cases)",
        "",
        f"> {res['scope']}",
        "",
        f"- Result: **{res['correct']}/{res['cases']}** ({res['accuracy']:.1%}); challenge target is {res['target_correct_at_92pct']}+ on the scored evaluation, which is a different report.",
        f"- Thresholds: `{res['threshold_version']}`",
        f"- Severity-before-quality ordering (deliberately wrong): {res['regression_checks']['wrong_order_severity_before_quality_correct']}/420",
        f"- Case-level thresholds without the six-DARK-shot aggregate: {res['regression_checks']['case_level_thresholds_only_no_dark_aggregate_correct']}/420",
        f"- Historical reviewer agreement on these 420: {res['context_not_comparable']['historical_reviewer_agreement_on_these_420']}. "
        f"Brief baseline: {res['context_not_comparable']['brief_baseline_reviewer_agreement_full_3600']}. Different scopes.",
        "",
        "## Confusion (rows = gold, columns = predicted)",
        "",
        "| gold \\ predicted | " + " | ".join(LABELS + ["UNRESOLVED"]) + " |",
        "|---|" + "---|" * (len(LABELS) + 1),
    ]
    for g in LABELS:
        md.append(f"| {g} | " + " | ".join(str(res["confusion_gold_rows_by_predicted"][g].get(p, 0)) for p in LABELS + ["UNRESOLVED"]) + " |")
    md += ["", "## Fraud routing (gold pattern supplied)", "", "| pattern | n | correct disposition | expected |", "|---|---|---|---|"]
    for p, v in res["fraud_routing_gold_input"].items():
        md.append(f"| {p} | {v['n']} | {v['correct_disposition']} | {v['expected_label']} |")
    md += ["", f"## Benchmark discrepancies for owner adjudication: {len(disc)}", ""]
    md += [f"- {d}" for d in disc[:10]]
    if res["mismatches"]:
        md += ["", "## Mismatches", ""]
        md += [f"- {m['case_id']}: gold {m['gold']} predicted {m['predicted']} ({m['rule']})" for m in res["mismatches"]]
    (OUT / "gold_input_replay.md").write_text("\n".join(md) + "\n")
    print(f"GOLD-INPUT REPLAY: {res['correct']}/{res['cases']} correct ({res['accuracy']:.1%})")
    print(f"  wrong order (severity before quality): {res['regression_checks']['wrong_order_severity_before_quality_correct']}/420")
    print(f"  no DARK aggregate:                     {res['regression_checks']['case_level_thresholds_only_no_dark_aggregate_correct']}/420")
    for m in res["mismatches"][:20]:
        print("  MISMATCH", m["case_id"], "gold", m["gold"], "got", m["predicted"], m["rule"], m["reasons"], "| gold reasons:", m["gold_reasons"])
    print("  written:", OUT / "gold_input_replay.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
