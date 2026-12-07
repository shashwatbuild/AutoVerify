"""How well does the damage detector find REAL damage, and how fast? Run on third-party labelled photos, never on our own training data.

Dataset: yusufnull/car-parts-and-damage-dataset (MIT), "Car damages" half, Supervisely polygons, downloaded to benchmark/external/car-damages.
Ground truth = polygon bounding boxes. A detection counts when its box overlaps a ground-truth box with IoU >= IOU_MATCH (class-agnostic) --
we care that damage was FOUND, the class is secondary. Variants differ only in how the image is fed to the same ONNX detector.
This measures recall (missed damage), box precision on damaged photos and speed. It cannot measure the false-alarm rate on clean cars (no clean set yet).
Usage: services/inspection/.venv/bin/python evaluation/damage_eval.py [--max N]
"""
from __future__ import annotations

import argparse, json, sys, time
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services/inspection"))
from app.vision import panelpilot  # noqa: E402

DATA = ROOT / "benchmark/external/car-damages"
IOU_MATCH = 0.25
TARGET = {"Scratch": "scratch", "Dent": "dent", "Cracked": "crack", "Paint chip": "scratch", "Flaking": "scratch"}   # classes that count for recall


def load_gt(ann_path: Path):
    d = json.loads(ann_path.read_text())
    out = []
    for o in d["objects"]:
        if o["classTitle"] not in TARGET or o["geometryType"] != "polygon":
            continue
        pts = np.array(o["points"]["exterior"], dtype=float)
        if len(pts) < 3:
            continue
        x1, y1 = pts.min(0); x2, y2 = pts.max(0)
        out.append((o["classTitle"], np.array([x1, y1, x2, y2])))
    return out, d["size"]["width"], d["size"]["height"]


def letterbox(img: Image.Image):
    s = 640 / max(img.size); w, h = max(1, round(img.width * s)), max(1, round(img.height * s))
    sq = Image.new("RGB", (640, 640), (114, 114, 114)); l, t = (640 - w) // 2, (640 - h) // 2
    sq.paste(img.resize((w, h), Image.Resampling.BILINEAR), (l, t))
    return np.asarray(sq, dtype=np.float32).transpose(2, 0, 1)[None] / 255.0, (l, t, w, h)


def iou(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1])); i = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i
    return i / u if u > 0 else 0


def nms(dets, thr=0.45):
    dets = sorted(dets, key=lambda d: -d[1]); keep = []
    for d in dets:
        if all(iou(d[2], k[2]) <= thr for k in keep):
            keep.append(d)
    return keep


def run_crop(sess, img: Image.Image, conf: float, ox=0, oy=0):
    x, (l, t, w, h) = letterbox(img)
    out = sess.run(["output0"], {"images": x})[0][0].T
    sc = out[:, 4:].max(1); cl = out[:, 4:].argmax(1); keep = np.flatnonzero(sc >= conf)
    dets = []
    for i in keep:
        cx, cy, bw, bh = out[i, :4]
        x1, y1, x2, y2 = (cx - bw / 2 - l) / w, (cy - bh / 2 - t) / h, (cx + bw / 2 - l) / w, (cy + bh / 2 - t) / h
        dets.append((panelpilot.CLASSES[cl[i]], float(sc[i]), np.array([ox + max(0, x1) * img.width, oy + max(0, y1) * img.height, ox + min(1, x2) * img.width, oy + min(1, y2) * img.height])))
    return dets


def predict(sess, img: Image.Image, mode: str, conf: float):
    if mode == "full":
        return nms(run_crop(sess, img, conf))
    # tiled: full picture plus overlapping tiles about 60% of the long side, so thin scratches get more pixels
    dets = run_crop(sess, img, conf)
    W, H = img.size; tw, th = int(W * 0.6), int(H * 0.6)
    for ox in (0, W - tw):
        for oy in (0, H - th):
            dets += run_crop(sess, img.crop((ox, oy, ox + tw, oy + th)), conf, ox, oy)
    return nms(dets)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--max", type=int, default=0); args = ap.parse_args()
    path = panelpilot.model_path()
    sess = panelpilot._session(path.resolve())
    items = []
    for ann in sorted(DATA.glob("File*/ann/*.json")):
        gt, w, h = load_gt(ann)
        img = ann.parent.parent / "img" / ann.name[:-5]
        if gt and img.exists():
            items.append((img, gt))
    if args.max: items = items[: args.max]
    print(f"{len(items)} damaged photos with scratch/dent/crack ground truth, {sum(len(g) for _, g in items)} damage instances")
    variants = [("current: full frame, conf 0.25", "full", 0.25), ("full frame, conf 0.10", "full", 0.10), ("tiled + full, conf 0.25", "tiled", 0.25), ("tiled + full, conf 0.10", "tiled", 0.10)]
    report = {}
    for name, mode, conf in variants:
        inst = defaultdict(lambda: [0, 0]); img_hit = 0; pred_total = pred_match = 0; times = []
        for p, gt in items:
            im = Image.open(p).convert("RGB")
            t0 = time.perf_counter(); dets = predict(sess, im, mode, conf); times.append(time.perf_counter() - t0)
            hit_any = False
            for cls, box in gt:
                m = any(iou(box, d[2]) >= IOU_MATCH for d in dets)
                inst[TARGET[cls]][0] += 1; inst[TARGET[cls]][1] += int(m); hit_any |= m
            img_hit += int(hit_any)
            for d in dets:
                pred_total += 1; pred_match += int(any(iou(d[2], b) >= IOU_MATCH for _, b in gt))
        tot = sum(v[0] for v in inst.values()); got = sum(v[1] for v in inst.values())
        report[name] = {"damage_found_pct": round(100 * got / tot, 1), "photos_with_any_hit_pct": round(100 * img_hit / len(items), 1),
                        "per_class_recall_pct": {k: round(100 * v[1] / v[0], 1) for k, v in sorted(inst.items())},
                        "box_precision_pct": round(100 * pred_match / max(1, pred_total), 1), "boxes_per_photo": round(pred_total / len(items), 1),
                        "sec_per_photo_median": round(float(np.median(times)), 2), "sec_per_photo_p95": round(float(np.percentile(times, 95)), 2)}
        print(name, json.dumps(report[name]), flush=True)
    out = ROOT / "evaluation/results/damage_eval.json"
    out.write_text(json.dumps({"dataset": "yusufnull/car-parts-and-damage-dataset (MIT), Car damages half", "photos": len(items), "iou_match": IOU_MATCH, "variants": report}, indent=2))
    print("wrote", out)


if __name__ == "__main__":
    main()
