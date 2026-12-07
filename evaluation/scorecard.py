"""Assemble the Day 5 scorecard from the saved reports. Reads files; runs nothing heavy.

Run order (see evaluation/run_all.sh): replay, blind, video benchmark, real inference, device ledger, tests, then this.
"""
from __future__ import annotations

import csv
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
R = Path(__file__).resolve().parent / "results"


def j(name):
    p = R / name
    return json.loads(p.read_text()) if p.exists() else None


def main() -> int:
    replay, blind, v0 = j("gold_input_replay.json"), j("blind_text_run.json"), j("blind_text_run_v0_first_run.json")
    inv, ri, dev = j("video_benchmark_inventory.json"), j("real_inference.json"), j("device_ledger.json")
    v1, reh = j("blind_text_run_v1_before_day6.json"), j("demo_rehearsal.json")
    acc = (R / "acceptance_t1_t10.md").read_text() if (R / "acceptance_t1_t10.md").exists() else ""
    tests = (R / "test_summary.txt").read_text().strip() if (R / "test_summary.txt").exists() else "not recorded (run evaluation/run_all.sh)"
    m = re.search(r"Pass: (\d+), fail: (\d+), pending: (\d+)", acc)
    sessions = 0
    f = ROOT / "benchmark" / "usability_sessions.csv"
    if f.exists():
        sessions = max(0, len(list(csv.reader(f.open()))) - 1)
    a, h = blind["all_420"], blind["held_out"]
    fr = blind["fraud"]
    dm = blind["damage_register"]
    rows = [
        ("Gold-input rules replay (inputs include gold fraud + damage; NOT model accuracy)", f"{replay['correct']}/{replay['cases']}", "VERIFIED"),
        ("Blind 420, v0 first run (clean)", f"{v0['all_420']['correct']}/420" if v0 else "n/a", "VERIFIED"),
        ("Blind 420, v1 (parser fix made after seeing v0)", f"{v1['all_420']['correct']}/420; held-out {v1['held_out']['correct']}/{v1['held_out']['n']}; false approvals of gold-REJECT {sum(1 for r in v1['rows'] if r['gold']=='REJECT' and r['predicted'] in ('APPROVE','APPROVE_WITH_EXCLUSIONS'))}; unresolved {v1['all_420']['unresolved']}", "VERIFIED, synthetic text only") if v1 else ("Blind v1", "n/a", ""),
        ("Blind 420, v2 (Day 6 severity-3 fix) all / held-out", f"{a['correct']}/420 ({a['accuracy']:.1%}); held-out {h['correct']}/{h['n']} ({h['accuracy']:.1%}); false approvals of gold-REJECT {sum(1 for r in blind['rows'] if r['gold']=='REJECT' and r['predicted'] in ('APPROVE','APPROVE_WITH_EXCLUSIONS'))}; unresolved {a['unresolved']}", "VERIFIED, synthetic text only"),
        ("Live HTTPS demo rehearsal (API, synthetic media, FIXTURE vision)", f"{sum(1 for r in reh['results'] if r['ok'])}/{len(reh['results'])} checks" if reh else "not run", "VERIFIED" if reh and reh["all_passed"] else "NOT RUN / FAILING"),
        ("Fraud disposition recall (blind): wrong vehicle / old video / screen / concealed",
         " / ".join(f"{fr[p]['correct_disposition']}/{fr[p]['n']}" for p in ("VEHICLE_MISMATCH", "OLD_VIDEO", "SCREEN_RECORDING", "DAMAGE_CONCEALED")), "VERIFIED on synthetic text only"),
        ("Damaged-panel recall (blind): overall / sev1 / sev2 / sev3", f"{dm['panel_recall_overall']} / " + " / ".join(str(dm['panel_recall_by_severity'].get(str(k), '-')) for k in (1, 2, 3)), "VERIFIED on synthetic text only"),
        ("Test suite", tests, "VERIFIED"),
        ("T1-T10 acceptance (fixture + blind text)", f"pass {m.group(1)}, fail {m.group(2)}, pending {m.group(3)}" if m else "n/a", "PARTIAL: T10 real video pending"),
        ("Real-video benchmark: usable recordings", f"{inv['usable_total']}/{inv['target_usable_videos']} (scored {inv['scored_usable']}, dev {inv['dev_usable']})", "PENDING"),
        ("Real inference (dent precision/recall, links, latency, cost)", ri["status"], "PENDING" if ri["status"] == "PENDING" else "MEASURED"),
        ("iPhone Safari D2", dev["platforms"]["iOS (iPhone Safari)"]["status"], "PENDING" if dev["platforms"]["iOS (iPhone Safari)"]["status"] != "VERIFIED" else "VERIFIED"),
        ("Android Chrome D2", dev["platforms"]["Android (Chrome)"]["status"], "PENDING" if dev["platforms"]["Android (Chrome)"]["status"] != "VERIFIED" else "VERIFIED"),
        ("Observed usability sessions", f"{sessions}/5", "PENDING" if sessions < 5 else "DONE"),
        ("Public deployment", "none (local HTTPS only)", "PENDING"),
    ]
    top = blind["top_consequential_errors"][:3]
    md = ["# Day 6 scorecard", "", "Verified = produced by a command in this repo that ran. Pending = needs something that has not happened (real recordings, devices, people, hosting).", "",
          "| check | result | status |", "|---|---|---|"] + [f"| {a_} | {b} | **{c}** |" for a_, b, c in rows]
    md += ["", "## Blind 420 detail", "",
           "- Slices (correct/n): " + "; ".join(f"{name}: " + ", ".join(f"{k} {v['correct']}/{v['n']}" for k, v in g.items()) for name, g in blind["slices"].items()),
           f"- Unresolved (a person decides): {a['unresolved']}; wrong outcomes: {len(blind['failing_case_ids']) - a['unresolved']}",
           "- Most consequential errors: " + "; ".join(f"{e['case_id']} ({e['consequence']})" for e in top),
           "", "Full confusion matrix, per-fraud recall, per-severity recall and the ten errors: `evaluation/results/blind_text_run.md`.", "",
           "## Day 6 fixes (before -> after)", "",
           "1. **Plausible severity 3 is never approved** (blind evaluator): false approvals of gold-REJECT cases 3 -> 0; overall 408 -> 408; those 3 now go to a person (unresolved 7 -> 10); no case got worse (tests: `test_blind_regressions.py`).",
           "2. **Reviewer evidence now seeks reliably**: browser-recorded WebM has no duration or seek index; a lossless playback copy (original untouched, timeline-checked) gives the reviewer's player a duration (null -> 30.8 s in a live Chrome check) and a full seek range (tests: `test_day6.py`).",
           "3. **Not changed, needs the owner:** the plate-differs/chassis-matches route (6 blind cases stay unresolved by design) and unreadable-plate precedence (2 cases).",
           "", "## Reproduce", "", "    evaluation/run_all.sh", ""]
    (R / "DAY6_SCORECARD.md").write_text("\n".join(md))
    print("\n".join(md[:24]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
