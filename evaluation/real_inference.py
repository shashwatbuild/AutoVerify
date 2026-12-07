"""Measure REAL inference on the scored real-video benchmark.

Counts an attempt only when ALL hold: it is referenced by a scored manifest entry, its `inference_status` is "real"
(never fixture, blocked or error), and its ground truth validates. FIXTURE results never enter this report; they live in
the workflow test report (evaluation/results/acceptance_t1_t10.md).

Measured per scored video, then pooled:
  dent precision / recall (panel level; strict = DENT_FOUND, inclusive = DENT_FOUND or POSSIBLE_DENT)
  false-positive panels per clean vehicle, minor-dent (severity 1) recall
  uncertainty: share of exterior panels left UNABLE_TO_VERIFY, count of POSSIBLE_DENT
  evidence-link accuracy: valid (frame exists, timestamp verified against decoded video) and correct (inside the annotated interval)
  latency (per call and analysis wall time) and cost (tokens; money only if PS03_PRICE_IN_PER_M / PS03_PRICE_OUT_PER_M are set)

Run:  services/inspection/.venv/bin/python evaluation/real_inference.py
"""
from __future__ import annotations

import json
import os
import statistics
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "inspection"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from app.auth import _load_env_file  # noqa: E402
from app.vision.base import PANELS_BY_SHOT  # noqa: E402
import video_benchmark  # noqa: E402

_load_env_file()
OUT = Path(__file__).resolve().parent / "results"
EXTERIOR = sorted({p.value for ps in PANELS_BY_SHOT.values() for p in ps})
LINK_TOLERANCE_MS = 1500


def _ts(s: str) -> datetime:
    return datetime.fromisoformat(s)


def score_entry(entry: dict, attempt: dict, usage: dict | None) -> dict:
    gold_dent = {d["panel"] for d in entry["damage"] if d["type"] == "DENT"}
    gold_any = {d["panel"] for d in entry["damage"]}
    minor = {d["panel"] for d in entry["damage"] if d["type"] == "DENT" and d["severity"] == 1}
    clean = set(EXTERIOR) - gold_any
    per: dict[str, set] = {}
    for f in attempt["findings"]:
        per.setdefault(f["panel"], set()).add(f["state"])
    found = {p for p, st in per.items() if "DENT_FOUND" in st}
    possible = {p for p, st in per.items() if "POSSIBLE_DENT" in st} - found
    incl = found | possible
    unable = [p for p in EXTERIOR if per.get(p, {"UNABLE_TO_VERIFY"}) <= {"UNABLE_TO_VERIFY"}]
    # evidence links
    valid = correct = total = 0
    for f in attempt["findings"]:
        if f["state"] not in ("DENT_FOUND", "POSSIBLE_DENT"):
            continue
        for ev in f["evidence"]:
            total += 1
            ok = ev["frame_id"] in attempt["frame_media_ids"] and ev["timestamp_verified"] is True
            valid += ok
            for g in entry["damage"]:
                if g["type"] == "DENT" and g["panel"] == f["panel"]:
                    lo, hi = g["interval_ms"]
                    if ok and lo - LINK_TOLERANCE_MS <= ev["timestamp_ms"] <= hi + LINK_TOLERANCE_MS:
                        correct += 1
                        break
    calls = (usage or {}).get("calls", [])
    lat = [c["latency_s"] for c in calls if "latency_s" in c]
    tokens_in = sum(c.get("promptTokenCount", 0) for c in calls)
    tokens_out = sum(c.get("candidatesTokenCount", 0) + c.get("thoughtsTokenCount", 0) for c in calls)
    wall = None
    ev_times = {e["event"]: e["at"] for e in attempt.get("audit", [])}
    if "FINALIZED_UPLOAD" in ev_times and "ANALYSIS_COMPLETE" in ev_times:
        wall = (_ts(ev_times["ANALYSIS_COMPLETE"]) - _ts(ev_times["FINALIZED_UPLOAD"])).total_seconds()
    return {
        "video_id": entry["video_id"], "gold_dent_panels": sorted(gold_dent), "clean_panels_n": len(clean),
        "strict": {"tp": len(found & gold_dent), "fp": len(found - gold_dent), "fn": len(gold_dent - found)},
        "inclusive": {"tp": len(incl & gold_dent), "fp": len(incl - gold_dent), "fn": len(gold_dent - incl)},
        "fp_on_clean_panels_inclusive": len(incl & clean), "minor_dents": len(minor), "minor_dents_found_inclusive": len(incl & minor),
        "unable_to_verify_panels": len(unable), "exterior_panels": len(EXTERIOR), "possible_dent_panels": len(possible),
        "links": {"total": total, "valid": valid, "correct": correct},
        "latency_calls_s": lat, "analysis_wall_s": wall, "tokens_in": tokens_in, "tokens_out": tokens_out,
    }


def pool(rows: list[dict]) -> dict:
    def pr(k):
        tp = sum(r[k]["tp"] for r in rows); fp = sum(r[k]["fp"] for r in rows); fn = sum(r[k]["fn"] for r in rows)
        return {"tp": tp, "fp": fp, "fn": fn, "precision": round(tp / (tp + fp), 3) if tp + fp else None, "recall": round(tp / (tp + fn), 3) if tp + fn else None}
    lat = [x for r in rows for x in r["latency_calls_s"]]
    links = {k: sum(r["links"][k] for r in rows) for k in ("total", "valid", "correct")}
    tin, tout = sum(r["tokens_in"] for r in rows), sum(r["tokens_out"] for r in rows)
    pi, po = os.environ.get("PS03_PRICE_IN_PER_M"), os.environ.get("PS03_PRICE_OUT_PER_M")
    cost = round(tin / 1e6 * float(pi) + tout / 1e6 * float(po), 4) if pi and po else None
    minor = sum(r["minor_dents"] for r in rows)
    return {
        "videos": len(rows), "dent_strict": pr("strict"), "dent_inclusive": pr("inclusive"),
        "false_positive_panels_per_clean_vehicle_inclusive": round(sum(r["fp_on_clean_panels_inclusive"] for r in rows) / len(rows), 3),
        "minor_dent_recall_inclusive": round(sum(r["minor_dents_found_inclusive"] for r in rows) / minor, 3) if minor else None,
        "uncertainty": {"unable_to_verify_share": round(sum(r["unable_to_verify_panels"] for r in rows) / sum(r["exterior_panels"] for r in rows), 3),
                        "possible_dent_panels": sum(r["possible_dent_panels"] for r in rows)},
        "evidence_links": {**links, "valid_rate": round(links["valid"] / links["total"], 3) if links["total"] else None,
                           "correct_rate": round(links["correct"] / links["total"], 3) if links["total"] else None},
        "latency_per_call_s": {"p50": round(statistics.median(lat), 1), "max": max(lat)} if lat else None,
        "analysis_wall_s": [r["analysis_wall_s"] for r in rows],
        "tokens": {"in": tin, "out": tout}, "cost_usd": cost, "cost_note": None if cost is not None else "set PS03_PRICE_IN_PER_M and PS03_PRICE_OUT_PER_M to price the tokens",
    }


def dependencies() -> list[str]:
    need = []
    if not os.environ.get("GEMINI_API_KEY"):
        need.append("GEMINI_API_KEY in .env (set), with billing enabled")
    if os.environ.get("PS03_VISION_PROVIDER") != "gemini" and not os.environ.get("_RI_ASSUME_PROVIDER"):
        need.append("PS03_VISION_PROVIDER=gemini and PS03_EXTERNAL_VISION_ON_UPLOADS=1 on the server that captures the scored recordings (per-run: attempt.inference_status must read 'real')")
    return need


def run() -> dict:
    inv = video_benchmark.run()
    data = json.loads(video_benchmark.MANIFEST.read_text())
    from app.storage import JsonStore
    store = JsonStore()
    rows, skipped = [], []
    for v in data.get("videos", []):
        if v.get("split") != "scored" or video_benchmark.validate_entry(v):
            continue
        aid = (v.get("source") or {}).get("attempt_id")
        att = store.get("attempts", aid) if aid else None
        if not att:
            skipped.append({"video_id": v["video_id"], "why": "attempt not found in the store"}); continue
        if att.get("inference_status") != "real":
            skipped.append({"video_id": v["video_id"], "why": f"inference_status={att.get('inference_status')} (only 'real' counts; fixture/blocked/error excluded)"}); continue
        rows.append(score_entry(v, att, store.get("usage", aid)))
    res = {"report": "REAL INFERENCE ON THE SCORED REAL-VIDEO BENCHMARK",
           "fixture_results": "kept out of this report; see acceptance_t1_t10.md (workflow test)",
           "scored_recordings_available": inv["scored_usable"], "scored_with_real_inference": len(rows), "skipped": skipped,
           "provider_key_configured": bool(os.environ.get("GEMINI_API_KEY"))}
    if not rows:
        res["status"] = "PENDING"
        res["blocked_by"] = ["Scored real recordings with ground truth (benchmark/manifest.json has %d usable scored; target 30+)" % inv["scored_usable"]] + dependencies()
        res["note"] = "No dent precision, recall, latency or cost is claimed: there is nothing real to measure yet."
    else:
        res["status"] = "MEASURED"
        res["pooled"] = pool(rows)
        res["per_video"] = rows
    return res


def main() -> int:
    res = run()
    OUT.mkdir(exist_ok=True)
    (OUT / "real_inference.json").write_text(json.dumps(res, indent=2))
    md = ["# Real inference on the real-video benchmark", "", f"- **Status: {res['status']}**", f"- Scored recordings available: {res['scored_recordings_available']}; with real inference: {res['scored_with_real_inference']}",
          "- Fixture results are excluded here (see `acceptance_t1_t10.md`)."]
    if res["status"] == "PENDING":
        md += ["", "## Blocked by (exact dependencies)"] + [f"- {b}" for b in res["blocked_by"]] + ["", res["note"]]
    else:
        p = res["pooled"]
        md += ["", f"- Dent strict (DENT_FOUND): {p['dent_strict']}", f"- Dent inclusive (+POSSIBLE_DENT): {p['dent_inclusive']}",
               f"- FP panels per clean vehicle: {p['false_positive_panels_per_clean_vehicle_inclusive']}; minor-dent recall: {p['minor_dent_recall_inclusive']}",
               f"- Uncertainty: {p['uncertainty']}", f"- Evidence links: {p['evidence_links']}", f"- Latency: {p['latency_per_call_s']}; analysis wall s: {p['analysis_wall_s']}", f"- Tokens {p['tokens']}, cost {p['cost_usd']} {p['cost_note'] or ''}"]
    md += ["", "Reproduce: `services/inspection/.venv/bin/python evaluation/real_inference.py`", ""]
    (OUT / "real_inference.md").write_text("\n".join(md))
    print(f"REAL INFERENCE: {res['status']} | scored recordings {res['scored_recordings_available']} | measured {res['scored_with_real_inference']}")
    for b in res.get("blocked_by", []):
        print("  blocked by:", b)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
