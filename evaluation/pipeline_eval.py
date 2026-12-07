"""Does the PRODUCTION detector path (app.vision.panelpilot._infer) find more real dents and scratches in tiled mode?

Same labelled photos and matching rule as damage_eval.py (IoU >= 0.25, class-agnostic), but it calls the exact function the app calls,
once per setting, by switching the same environment variables the app reads. Prints recall, box precision and seconds per photo.
Usage: services/inspection/.venv/bin/python evaluation/pipeline_eval.py [--max N]
"""
from __future__ import annotations

import argparse, json, os, sys, time
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services/inspection"))
sys.path.insert(0, str(ROOT / "evaluation"))
from app.vision import panelpilot  # noqa: E402
from app.vision.base import FrameInput  # noqa: E402
from app.schemas import ShotCode  # noqa: E402
from damage_eval import DATA, TARGET, iou, load_gt  # noqa: E402

SETTINGS = [
    ("full frame, conf 0.25 (live today)", {}),
    ("full frame, conf 0.10", {"PS03_PANELPILOT_CONF": "0.10"}),
    ("tiled, conf 0.25", {"PS03_PANELPILOT_MODE": "tiled"}),
    ("tiled, conf 0.10", {"PS03_PANELPILOT_MODE": "tiled", "PS03_PANELPILOT_CONF": "0.10"}),
    ("tiled + mirrored, conf 0.10", {"PS03_PANELPILOT_MODE": "tiled", "PS03_PANELPILOT_CONF": "0.10", "PS03_PANELPILOT_FLIP": "1"}),
]
KNOBS = ("PS03_PANELPILOT_MODE", "PS03_PANELPILOT_CONF", "PS03_PANELPILOT_FLIP")


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--max", type=int, default=0); args = ap.parse_args()
    session = panelpilot._session(panelpilot.model_path().resolve())
    items = []
    for ann in sorted(DATA.glob("File*/ann/*.json")):
        gt, _, _ = load_gt(ann)
        img = ann.parent.parent / "img" / ann.name[:-5]
        if gt and img.exists():
            items.append((img, gt))
    if args.max:
        items = items[: args.max]
    print(f"{len(items)} damaged photos, {sum(len(g) for _, g in items)} scratch/dent/crack instances")
    report = {}
    for name, env in SETTINGS:
        for k in KNOBS:
            os.environ.pop(k, None)
        os.environ.update(env)
        inst = defaultdict(lambda: [0, 0]); img_hit = pred_total = pred_match = 0; times = []
        for path, gt in items:
            data = path.read_bytes()
            with Image.open(path) as im:
                w, h = im.size
            frame = FrameInput("p", ShotCode.LEFT_SIDE, data, "image/jpeg", "a", "m", 0, False, True)
            t0 = time.perf_counter(); dets = panelpilot._infer(session, data, frame); times.append(time.perf_counter() - t0)
            boxes = [np.array([d.evidence.bbox.x * w, d.evidence.bbox.y * h, (d.evidence.bbox.x + d.evidence.bbox.w) * w, (d.evidence.bbox.y + d.evidence.bbox.h) * h]) for d in dets]
            hit_any = False
            for cls, box in gt:
                m = any(iou(box, b) >= 0.25 for b in boxes)
                inst[TARGET[cls]][0] += 1; inst[TARGET[cls]][1] += int(m); hit_any |= m
            img_hit += int(hit_any)
            for b in boxes:
                pred_total += 1; pred_match += int(any(iou(b, g) >= 0.25 for _, g in gt))
        total = sum(v[0] for v in inst.values()); got = sum(v[1] for v in inst.values())
        report[name] = {"damage_found_pct": round(100 * got / total, 1), "photos_with_any_hit_pct": round(100 * img_hit / len(items), 1),
                        "per_class_recall_pct": {k: round(100 * v[1] / v[0], 1) for k, v in sorted(inst.items())},
                        "box_precision_pct": round(100 * pred_match / max(1, pred_total), 1), "boxes_per_photo": round(pred_total / len(items), 1),
                        "sec_per_photo_median": round(float(np.median(times)), 2)}
        print(name, json.dumps(report[name]), flush=True)
    for k in KNOBS:
        os.environ.pop(k, None)
    out = ROOT / "evaluation/results/pipeline_eval.json"
    out.write_text(json.dumps({"photos": len(items), "iou_match": 0.25, "settings": report}, indent=2))
    print("wrote", out)


if __name__ == "__main__":
    main()
