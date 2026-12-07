"""Score consented real-image routing records; empty/fixture data never produces an accuracy claim.

Usage: services/inspection/.venv/bin/python evaluation/assessment_benchmark.py path/to/records.json
Each record is a panel/damage-type assessment, not an independent vehicle.
Thresholds must be frozen before evaluating the scored split.
"""
import argparse
import json
import math
from collections import defaultdict


def interval(correct, total):
    if not total:
        return None
    z = 1.96; p = correct / total; den = 1 + z*z/total
    centre = (p + z*z/(2*total))/den
    half = z * math.sqrt(p*(1-p)/total + z*z/(4*total*total))/den
    return [round(centre-half, 4), round(centre+half, 4)]


def score(records):
    by_vehicle = defaultdict(set)
    for r in records:
        by_vehicle[r.get("vehicle_id")].add(r.get("split"))
    seen = set(); valid = []; excluded = []
    labels = {"DAMAGE", "NO_DAMAGE", "UNASSESSABLE"}
    for i, r in enumerate(records):
        key = (r.get("evidence_sha256"), r.get("panel"), r.get("damage_type"))
        reason = None
        if not r.get("vehicle_id") or len(by_vehicle[r.get("vehicle_id")]) != 1:
            reason = "missing vehicle identity or vehicle leaks across splits"
        elif r.get("provenance") != "REAL_MODEL" or not r.get("real_capture") or r.get("consent") is not True:
            reason = "not consented real capture and real inference"
        elif len(set(r.get("annotators", []))) < 2 or r.get("adjudicated") is not True:
            reason = "ground truth needs two annotators and adjudication"
        elif not isinstance(key[0], str) or len(key[0]) != 64 or not key[1] or not key[2] or key in seen:
            reason = "missing or repeated evidence/panel/type identity"
        elif r.get("gold") not in labels or r.get("predicted") not in labels:
            reason = "invalid assessment label"
        elif type(r.get("score")) not in (float, int) or not 0 <= r["score"] <= 1:
            reason = "invalid model score"
        elif r.get("split") != "scored":
            reason = "development/calibration data excluded from scored metrics"
        if reason:
            excluded.append({"row": i, "reason": reason}); continue
        seen.add(key); valid.append(r)
    if not valid:
        return {"status": "PENDING", "scored_records": 0, "scored_vehicles": 0, "excluded": excluded,
                "note": "No qualifying real assessment records. No real accuracy or calibration claim."}
    tp = sum(r['gold'] == r['predicted'] == 'DAMAGE' for r in valid)
    fp = sum(r['gold'] != 'DAMAGE' and r['predicted'] == 'DAMAGE' for r in valid)
    fn = sum(r['gold'] == 'DAMAGE' and r['predicted'] != 'DAMAGE' for r in valid)
    unsafe = sum(r['gold'] != 'NO_DAMAGE' and r['predicted'] == 'NO_DAMAGE' for r in valid)
    clears = sum(r['predicted'] == 'NO_DAMAGE' for r in valid)
    buckets = []
    for lo in range(0, 10):
        b = [r for r in valid if lo/10 <= r['score'] < (lo+1)/10 or (lo == 9 and r['score'] == 1)]
        if b:
            correct = sum(r['gold'] == r['predicted'] for r in b)
            buckets.append({'score_range': [lo/10, (lo+1)/10], 'n': len(b), 'accuracy': correct/len(b),
                'mean_score': sum(r['score'] for r in b)/len(b), 'wilson_95': interval(correct, len(b))})
    slices = {}
    for field in ('lighting', 'colour', 'surface', 'damage_type'):
        slices[field] = {}
        for name in {str(r.get(field, 'unknown')) for r in valid}:
            b = [r for r in valid if str(r.get(field, 'unknown')) == name]
            slices[field][name] = {'n': len(b), 'unsafe_clearances': sum(r['gold'] != 'NO_DAMAGE' and r['predicted'] == 'NO_DAMAGE' for r in b)}
    return {'status': 'MEASURED', 'scored_records': len(valid), 'scored_vehicles': len({r['vehicle_id'] for r in valid}),
        'damage_precision': tp/(tp+fp) if tp+fp else None, 'damage_recall': tp/(tp+fn) if tp+fn else None,
        'unsafe_clearances': unsafe, 'clearance_count': clears, 'safe_clearance_wilson_95': interval(clears-unsafe, clears),
        'unassessable_predictions': sum(r['predicted'] == 'UNASSESSABLE' for r in valid),
        'score_buckets': buckets, 'slices': slices, 'excluded': excluded,
        'note': 'Intervals describe panel/type records, which can be correlated within a vehicle. This report does not enable automation or establish insurer acceptance.'}


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('input'); args = ap.parse_args()
    with open(args.input) as f: records = json.load(f)['records']
    print(json.dumps(score(records), indent=2))
