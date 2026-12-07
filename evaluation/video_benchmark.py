"""Real-video benchmark: validate the manifest, enforce the vehicle-level split, and inventory what we actually have.

Counts only recordings that satisfy benchmark/README.md. Everything else is listed as ineligible with the reason,
and the shortfall against the 30+ target is stated explicitly (never filled with synthetic or fixture material).

Run:  services/inspection/.venv/bin/python evaluation/video_benchmark.py
"""
from __future__ import annotations

import json
import os
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "inspection"))
from app.schemas import DamageType, DecisionLabel, FraudPattern, Panel  # noqa: E402

MANIFEST = ROOT / "benchmark" / "manifest.json"
OUT = Path(__file__).resolve().parent / "results"
TARGET = 30
STRATA = {"genuine_daylight": 10, "genuine_night": 7, "staged_quality_failure": 6,
          "staged_fraud_wrong_vehicle": 3, "staged_fraud_old_video": 3, "staged_fraud_screen_replay": 3, "staged_fraud_concealment": 3}
FRAUD_NAMES = {"NONE"} | {p.value for p in FraudPattern}


def validate_entry(e: dict) -> list[str]:
    """Reasons this entry is NOT usable for scoring. Empty list = usable."""
    bad: list[str] = []
    if e.get("template"):
        return ["template (never counted)"]
    for k in ("video_id", "vehicle_id", "split", "stratum", "expected_decision", "expected_fraud_pattern", "consent", "device", "damage", "annotators"):
        if k not in e:
            bad.append(f"missing {k}")
    if bad:
        return bad
    if e["split"] not in ("dev", "scored"):
        bad.append("split must be dev or scored")
    if e["stratum"] not in STRATA:
        bad.append(f"unknown stratum {e['stratum']}")
    if e["expected_decision"] not in {d.value for d in DecisionLabel}:
        bad.append("unknown expected_decision")
    if e["expected_fraud_pattern"] not in FRAUD_NAMES:
        bad.append("unknown expected_fraud_pattern")
    c = e["consent"]
    if not c.get("ref") or not c.get("owner") or not c.get("date"):
        bad.append("no written consent reference/owner/date")
    if e["device"].get("synthetic_stream"):
        bad.append("synthetic stream is not a real recording")
    if not (e.get("source", {}).get("attempt_id") or e.get("source", {}).get("file")):
        bad.append("no source (attempt_id or file)")
    for d in e["damage"]:
        try:
            Panel(d["panel"]); DamageType(d["type"])
            assert d["severity"] in (1, 2, 3)
            lo, hi = d["interval_ms"]
            assert 0 <= lo < hi and lo <= d["timestamp_ms"] <= hi
        except Exception:
            bad.append(f"bad damage entry {d}")
    if e["split"] == "scored":
        if len(set(e["annotators"])) < 2 or not e.get("adjudicated"):
            bad.append("scored videos need two annotators and adjudication")
    return bad


def inventory_app_store() -> dict:
    """Recordings the app itself has stored. Tells you what exists, not what is eligible."""
    sys.path.insert(0, str(ROOT / "services" / "inspection"))
    from app.storage import JsonStore
    rows = []
    for d in JsonStore().list("attempts"):
        dev = (d.get("manifest") or {}).get("device") or {}
        ua = dev.get("ua", "")
        rows.append({"attempt_id": d.get("attempt_id", ""), "case": d.get("case_id", ""), "synthetic_stream": bool(dev.get("synthetic_stream")),
                     "mobile": bool(dev.get("mobile") or dev.get("ua_mobile")), "ua_recorded": bool(ua), "state": d.get("state", ""),
                     "real_device_capture": bool(ua) and not dev.get("synthetic_stream") and bool(dev.get("mobile"))})
    return {"attempts_in_store": len(rows), "synthetic_stream": sum(r["synthetic_stream"] for r in rows),
            "real_device_captures": sum(r["real_device_capture"] for r in rows), "rows": rows}


def run(manifest_path: Path | None = None) -> dict:
    manifest_path = manifest_path or MANIFEST
    data = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"videos": []}
    vids = data.get("videos", [])
    ids = [v.get("video_id") for v in vids]
    problems: list[str] = []
    if len(ids) != len(set(ids)):
        problems.append("duplicate video_id")
    usable, rejected = [], []
    for v in vids:
        why = validate_entry(v)
        (rejected if why else usable).append({"video_id": v.get("video_id"), "reasons": why} if why else v)
    # the vehicle-level split: no car may sit on both sides
    split_of: dict[str, set] = defaultdict(set)
    for v in usable:
        split_of[v["vehicle_id"]].add(v["split"])
    leaked = sorted(k for k, s in split_of.items() if len(s) > 1)
    if leaked:
        problems.append(f"vehicles present in BOTH dev and scored: {leaked}")
    scored = [v for v in usable if v["split"] == "scored" and v["vehicle_id"] not in leaked]
    dev = [v for v in usable if v["split"] == "dev" and v["vehicle_id"] not in leaked]
    strata = Counter(v["stratum"] for v in usable)
    shortfall = {k: max(0, n - strata.get(k, 0)) for k, n in STRATA.items()}
    res = {
        "report": "REAL-VIDEO BENCHMARK INVENTORY",
        "target_usable_videos": TARGET,
        "usable_total": len(usable), "scored_usable": len(scored), "dev_usable": len(dev),
        "unique_vehicles": {"dev": len({v['vehicle_id'] for v in dev}), "scored": len({v['vehicle_id'] for v in scored}), "total": len(split_of)},
        "shortfall_to_target": max(0, TARGET - len(usable)),
        "strata_have": dict(strata), "strata_target_mix": STRATA, "strata_shortfall": shortfall,
        "split_problems": problems, "ineligible_entries": rejected,
        "ground_truth_fields_per_scored_video": ["expected_decision", "expected_fraud_pattern", "damage[].panel/type/severity/interval_ms/timestamp_ms", "two annotators + adjudication"],
        "app_store_inventory": inventory_app_store(),
        "status": "PENDING: no consented, annotated real recordings" if not usable else ("PARTIAL" if len(usable) < TARGET else "TARGET MET"),
    }
    return res


def main() -> int:
    res = run()
    OUT.mkdir(exist_ok=True)
    (OUT / "video_benchmark_inventory.json").write_text(json.dumps(res, indent=2))
    a = res["app_store_inventory"]
    md = ["# Real-video benchmark inventory", "",
          f"- **Status: {res['status']}**",
          f"- Usable recordings: **{res['usable_total']} of {res['target_usable_videos']} target** (shortfall {res['shortfall_to_target']}); scored {res['scored_usable']}, dev {res['dev_usable']}",
          f"- Unique vehicles: {res['unique_vehicles']}",
          f"- Vehicle-level split problems: {res['split_problems'] or 'none'}",
          f"- Ineligible manifest entries: {len(res['ineligible_entries'])}",
          f"- Stored in the app right now: {a['attempts_in_store']} attempts, of which {a['synthetic_stream']} are synthetic test streams and "
          f"{a['real_device_captures']} are real-device captures with a recorded user agent. Synthetic streams never count.",
          "", "## Target mix vs have", "", "| stratum | target | have | missing |", "|---|---|---|---|"]
    for k, n in res["strata_target_mix"].items():
        md.append(f"| {k} | {n} | {res['strata_have'].get(k, 0)} | {res['strata_shortfall'][k]} |")
    md += ["", "Each scored video needs: expected decision, fraud pattern, and every damage panel with type, severity, evidence interval and timestamp, "
           "annotated by two people and adjudicated. See `benchmark/README.md`.", "",
           "Reproduce: `services/inspection/.venv/bin/python evaluation/video_benchmark.py`", ""]
    (OUT / "video_benchmark_inventory.md").write_text("\n".join(md))
    print(f"VIDEO BENCHMARK: usable {res['usable_total']}/{res['target_usable_videos']} (scored {res['scored_usable']}, dev {res['dev_usable']}) | {res['status']}")
    print(f"  app store: {a['attempts_in_store']} attempts, {a['synthetic_stream']} synthetic, {a['real_device_captures']} real-device")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
