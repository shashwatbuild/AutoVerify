"""Honest detector evaluation and ablation, running the PRODUCTION path (app.vision.panelpilot._infer), one variant per process.

  run     python evaluation/detector_eval.py run --variant tiled --split dev     (writes a detection cache + latency + peak memory)
  report  python evaluation/detector_eval.py report --split dev --variants baseline,tiled,...

Rules (fixed in code, not tuned):
- Ground truth: third-party polygons (yusufnull/car-parts-and-damage-dataset, "Car damages" half) turned into boxes. Strict classes only:
  Scratch->scratch, Dent->dent, Cracked->crack. Paint chip / Flaking (loose mapping, optional) and Broken part / Missing part / Corrosion are
  IGNORE regions: a detection that sits on one is neither a hit nor a false alarm. Model classes glass / lamp / tyre are not scored (no equivalent labels).
- Matching is class-aware and one-to-one: per image and class, detections by descending score each take the unmatched same-class box with highest IoU >= threshold.
- Metrics: precision / recall / F1 at fixed score thresholds, AP50 and AP50-95 (101-point), image-level hit rate, false alarms per image,
  duplicate boxes (false positives that re-hit an already matched box), latency median/p95, peak RSS.
- Splits: near-duplicate images (dHash Hamming <= 4) are clustered; clusters go wholly to dev (tune) or test (final, run once). No vehicle ids exist, so the same CAR may still appear in both.
- Not measurable here: false alarms on CLEAN cars (every image in this dataset has damage), and independence from the model's training data (see provenance in the report).
"""
from __future__ import annotations

import argparse, hashlib, json, os, resource, sys, time
from collections import defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "services/inspection"))
DATA = ROOT / "benchmark/external/car-damages/File1"
OUT = ROOT / "evaluation/results/detector"
EVAL_CLASSES = ("dent", "scratch", "crack")
STRICT = {"Scratch": "scratch", "Dent": "dent", "Cracked": "crack"}
LOOSE_EXTRA = {"Paint chip": "scratch", "Flaking": "scratch"}
DEV_SHARE = 40   # percent of near-duplicate clusters used to choose settings
FLOOR = 0.05     # detections are cached down to this score; operating thresholds are applied offline

VARIANTS = {
    "baseline": {},                                                           # exactly what production does with no switches
    "tiled": {"PS03_PANELPILOT_MODE": "tiled", "PS03_PANELPILOT_MERGE_IOS": "0"},          # plain NMS across tiles
    "tiled_merge": {"PS03_PANELPILOT_MODE": "tiled"},                                       # + containment merge (default 0.6 in tiled mode)
    "tiled_flip": {"PS03_PANELPILOT_MODE": "tiled", "PS03_PANELPILOT_FLIP": "1", "PS03_PANELPILOT_MERGE_IOS": "0"},
    "tiled_flip_merge": {"PS03_PANELPILOT_MODE": "tiled", "PS03_PANELPILOT_FLIP": "1"},
    "gamma": {"PS03_PANELPILOT_ENHANCE": "gamma"},
    "clahe": {"PS03_PANELPILOT_ENHANCE": "clahe"},
    "tiled_clahe": {"PS03_PANELPILOT_MODE": "tiled", "PS03_PANELPILOT_ENHANCE": "clahe", "PS03_PANELPILOT_MERGE_IOS": "0"},
}
KNOBS = ("PS03_PANELPILOT_MODE", "PS03_PANELPILOT_CONF", "PS03_PANELPILOT_FLIP", "PS03_PANELPILOT_ENHANCE", "PS03_PANELPILOT_MERGE_IOS")


# ---------------------------------------------------------------- data
def dhash(path: Path) -> int:
    with Image.open(path) as im:
        g = np.asarray(im.convert("L").resize((9, 8), Image.Resampling.LANCZOS), dtype=np.int16)
    return int("".join("1" if v else "0" for v in (g[:, 1:] > g[:, :-1]).flatten()), 2)


def load_items():
    """-> list of dicts {name, path, split, gt: [(cls, box)], ignore: [box]}; deterministic."""
    items = []
    for ann in sorted((DATA / "ann").glob("*.json")):
        img = DATA / "img" / ann.name[:-5]
        if not img.exists():
            continue
        d = json.loads(ann.read_text())
        gt, loose, ignore = [], [], []
        for o in d["objects"]:
            if o["geometryType"] != "polygon" or len(o["points"]["exterior"]) < 3:
                continue
            pts = np.array(o["points"]["exterior"], dtype=float)
            box = np.array([*pts.min(0), *pts.max(0)])
            if o["classTitle"] in STRICT:
                gt.append((STRICT[o["classTitle"]], box))
            elif o["classTitle"] in LOOSE_EXTRA:
                loose.append((LOOSE_EXTRA[o["classTitle"]], box)); ignore.append(box)
            else:
                ignore.append(box)
        if gt:
            items.append({"name": img.name, "path": img, "gt": gt, "loose": loose, "ignore": ignore})
    # near-duplicate clusters (union-find on dHash)
    hashes = [dhash(i["path"]) for i in items]
    parent = list(range(len(items)))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    for i in range(len(items)):
        for j in range(i + 1, len(items)):
            if (hashes[i] ^ hashes[j]).bit_count() <= 4:
                parent[find(i)] = find(j)
    clusters = defaultdict(list)
    for i in range(len(items)):
        clusters[find(i)].append(i)
    for members in clusters.values():
        key = min(items[m]["name"] for m in members)
        split = "dev" if int(hashlib.sha256(key.encode()).hexdigest()[:8], 16) % 100 < DEV_SHARE else "test"
        for m in members:
            items[m]["split"] = split
            items[m]["cluster_size"] = len(members)
    return items


# ---------------------------------------------------------------- run
def run(variant: str, split: str, limit: int, floor: float = FLOOR):
    from app.vision import panelpilot
    from app.vision.base import FrameInput
    from app.schemas import ShotCode
    for k in KNOBS:
        os.environ.pop(k, None)
    os.environ.update(VARIANTS[variant])
    os.environ["PS03_PANELPILOT_CONF"] = str(floor)
    session = panelpilot._session(panelpilot.model_path().resolve())
    items = [i for i in load_items() if split == "all" or i["split"] == split]
    if limit:
        items = items[:limit]
    cache, times, failures = {}, [], 0
    for n, item in enumerate(items):
        data = item["path"].read_bytes()
        with Image.open(item["path"]) as im:
            w, h = im.size
        frame = FrameInput("e", ShotCode.LEFT_SIDE, data, "image/jpeg", "a", "m", 0, False, True)
        t0 = time.perf_counter()
        try:
            dets = panelpilot._infer(session, data, frame)
            times.append(time.perf_counter() - t0)
        except Exception as exc:   # counted, never silently dropped
            failures += 1; cache[item["name"]] = {"error": type(exc).__name__}; continue
        cache[item["name"]] = {"w": w, "h": h, "dets": [[d.damage_type, round(d.confidence, 4),
            round(d.evidence.bbox.x * w, 1), round(d.evidence.bbox.y * h, 1), round((d.evidence.bbox.x + d.evidence.bbox.w) * w, 1), round((d.evidence.bbox.y + d.evidence.bbox.h) * h, 1)] for d in dets]}
        if (n + 1) % 50 == 0:
            print(f"  {variant}: {n + 1}/{len(items)}", flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    rss_mb = rss / 1e6 if sys.platform == "darwin" else rss / 1e3
    meta = {"variant": variant, "env": VARIANTS[variant], "split": split, "images": len(items), "failures": failures, "config": panelpilot.config(),
            "latency_s": {"median": round(float(np.median(times)), 3), "p95": round(float(np.percentile(times, 95)), 3), "mean": round(float(np.mean(times)), 3)},
            "peak_rss_mb": round(rss_mb), "model_sha256": panelpilot.SHA256, "floor": floor}
    (OUT / f"cache_{variant}{'' if floor == FLOOR else '_f' + str(floor).replace('.', '')}_{split}.json").write_text(json.dumps({"meta": meta, "detections": cache}))
    print(json.dumps(meta))


# ---------------------------------------------------------------- metrics
def iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1])); i = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i
    return i / u if u > 0 else 0.0


def match_image(dets, gts, ignore, thr):
    """dets [(cls, score, box)] sorted desc inside; gts [(cls, box)]. -> list of (cls, score, kind) kind in tp / fp / dup / ignored, and missed gts per class."""
    matched = set(); out = []
    for cls, score, box in sorted(dets, key=lambda d: -d[1]):
        best, best_iou = None, thr
        for gi, (gc, gb) in enumerate(gts):
            if gc != cls or gi in matched:
                continue
            v = iou(box, gb)
            if v >= best_iou:
                best, best_iou = gi, v
        if best is not None:
            matched.add(best); out.append((cls, score, "tp")); continue
        if any(gc == cls and gi in matched and iou(box, gb) >= thr for gi, (gc, gb) in enumerate(gts)):
            out.append((cls, score, "dup")); continue
        area = max(1e-9, (box[2] - box[0]) * (box[3] - box[1]))
        if any(max(0, min(box[2], ib[2]) - max(box[0], ib[0])) * max(0, min(box[3], ib[3]) - max(box[1], ib[1])) / area >= 0.5 for ib in ignore):
            out.append((cls, score, "ignored")); continue
        out.append((cls, score, "fp"))
    missed = defaultdict(int)
    for gi, (gc, _) in enumerate(gts):
        if gi not in matched:
            missed[gc] += 1
    return out, missed


def ap_from(rows, n_gt):
    """rows [(score, is_tp)], 101-point interpolated AP."""
    if n_gt == 0:
        return float("nan")
    rows = sorted(rows, key=lambda r: -r[0])
    tp = np.cumsum([r[1] for r in rows]); fp = np.cumsum([not r[1] for r in rows])
    rec = tp / n_gt; prec = tp / np.maximum(tp + fp, 1e-9)
    for i in range(len(prec) - 2, -1, -1):
        prec[i] = max(prec[i], prec[i + 1])
    pts = np.linspace(0, 1, 101); ap = 0.0
    for r in pts:
        idx = np.searchsorted(rec, r, side="left")
        ap += prec[idx] if idx < len(prec) else 0.0
    return ap / 101


def evaluate(items, cache, thresholds, mapping="strict"):
    """Per-class and overall metrics for one variant on the given items."""
    res = {"images": len(items), "classes": {}}
    use = [i for i in items if "dets" in cache.get(i["name"], {})]
    res["images_with_failure"] = len(items) - len(use)
    gts = {i["name"]: (i["gt"] + (i["loose"] if mapping == "loose" else [])) for i in use}
    ign = {i["name"]: ([] if mapping == "loose" else i["ignore"]) if mapping == "loose" else i["ignore"] for i in use}
    dets = {i["name"]: [(d[0], d[1], d[2:]) for d in cache[i["name"]]["dets"] if d[0] in EVAL_CLASSES] for i in use}
    n_gt = {c: sum(1 for i in use for g in gts[i["name"]] if g[0] == c) for c in EVAL_CLASSES}
    res["gt_instances"] = n_gt
    # AP50 and AP50-95
    aps = {}
    for thr in [round(0.5 + 0.05 * k, 2) for k in range(10)]:
        rows = defaultdict(list)
        for i in use:
            out, _ = match_image(dets[i["name"]], gts[i["name"]], ign[i["name"]], thr)
            for cls, score, kind in out:
                if kind in ("tp",): rows[cls].append((score, True))
                elif kind in ("fp", "dup"): rows[cls].append((score, False))
        for c in EVAL_CLASSES:
            aps.setdefault(c, {})[thr] = ap_from(rows[c], n_gt[c])
    for c in EVAL_CLASSES:
        res["classes"][c] = {"AP50": round(float(aps[c][0.5]), 3), "AP50-95": round(float(np.nanmean(list(aps[c].values()))), 3)}
    res["mAP50"] = round(float(np.nanmean([aps[c][0.5] for c in EVAL_CLASSES])), 3)
    res["mAP50-95"] = round(float(np.nanmean([np.nanmean(list(aps[c].values())) for c in EVAL_CLASSES])), 3)
    # operating points
    res["at"] = {}
    for t in thresholds:
        for iou_thr in (0.5, 0.25):
            tp = defaultdict(int); fp = defaultdict(int); dup = defaultdict(int); fn = defaultdict(int); hit = 0
            for i in use:
                ds = [d for d in dets[i["name"]] if d[1] >= t]
                out, missed = match_image(ds, gts[i["name"]], ign[i["name"]], iou_thr)
                hit += int(any(k == "tp" for _, _, k in out))
                for cls, _, kind in out:
                    if kind == "tp": tp[cls] += 1
                    elif kind == "fp": fp[cls] += 1
                    elif kind == "dup": dup[cls] += 1
                for cls, m in missed.items(): fn[cls] += m
            row = {"image_hit_rate": round(hit / max(1, len(use)), 3), "false_alarms_per_image": round(sum(fp.values()) / max(1, len(use)), 2),
                   "duplicate_boxes": sum(dup.values()), "classes": {}}
            for c in EVAL_CLASSES:
                p = tp[c] / max(1, tp[c] + fp[c] + dup[c]); r = tp[c] / max(1, n_gt[c])
                row["classes"][c] = {"precision": round(p, 3), "recall": round(r, 3), "f1": round(2 * p * r / max(1e-9, p + r), 3), "tp": tp[c], "fp": fp[c] + dup[c], "fn": fn[c]}
            T, F, N = sum(tp.values()), sum(fp.values()) + sum(dup.values()), sum(n_gt.values())
            P, R = T / max(1, T + F), T / max(1, N)
            row["overall"] = {"precision": round(P, 3), "recall": round(R, 3), "f1": round(2 * P * R / max(1e-9, P + R), 3)}
            res["at"][f"score>={t}@IoU{iou_thr}"] = row
    return res


def per_image_counts(items, cache, t, iou_thr=0.5):
    rows = []
    for i in items:
        if "dets" not in cache.get(i["name"], {}):
            continue
        ds = [(d[0], d[1], d[2:]) for d in cache[i["name"]]["dets"] if d[0] in EVAL_CLASSES and d[1] >= t]
        out, missed = match_image(ds, i["gt"], i["ignore"], iou_thr)
        rows.append((sum(k == "tp" for _, _, k in out), sum(k in ("fp", "dup") for _, _, k in out), sum(missed.values())))
    return np.array(rows)


def bootstrap(a, b, n=2000, seed=7):
    """Paired image-level bootstrap of recall/precision/F1 difference b - a. a, b: (images, 3) arrays of tp, fp, fn."""
    rng = np.random.default_rng(seed); k = len(a); out = []
    def prf(x):
        tp, fp, fn = x.sum(0); p = tp / max(1, tp + fp); r = tp / max(1, tp + fn)
        return p, r, 2 * p * r / max(1e-9, p + r)
    for _ in range(n):
        idx = rng.integers(0, k, k)
        pa, ra, fa = prf(a[idx]); pb, rb, fb = prf(b[idx])
        out.append((pb - pa, rb - ra, fb - fa))
    out = np.array(out); lo, hi = np.percentile(out, [2.5, 97.5], axis=0)
    base, new = prf(a), prf(b)
    return {m: {"delta": round(float(new[j] - base[j]), 3), "ci95": [round(float(lo[j]), 3), round(float(hi[j]), 3)]} for j, m in enumerate(("precision", "recall", "f1"))}


def report(split: str, names: list[str], thresholds: list[float], mapping: str):
    items = [i for i in load_items() if split == "all" or i["split"] == split]
    caches, metas = {}, {}
    for n in names:
        blob = json.loads((OUT / f"cache_{n}_{split}.json").read_text())
        caches[n], metas[n] = blob["detections"], blob["meta"]
    result = {"split": split, "mapping": mapping, "images": len(items), "variants": {}, "paired_vs_baseline": {}}
    for n in names:
        result["variants"][n] = {"cost": {k: metas[n][k] for k in ("latency_s", "peak_rss_mb", "failures")}, "config": metas[n]["config"],
                                  "metrics": evaluate(items, caches[n], thresholds, mapping)}
    if "baseline" in names:
        for n in names:
            if n != "baseline":
                result["paired_vs_baseline"][n] = {f"score>={t}": bootstrap(per_image_counts(items, caches["baseline"], t), per_image_counts(items, caches[n], t)) for t in thresholds}
    out = OUT / f"report_{split}_{mapping}.json"
    out.write_text(json.dumps(result, indent=1))
    # compact table
    print(f"split={split} mapping={mapping} images={len(items)}  (class-aware, one-to-one, IoU 0.5)")
    print(f"{'variant':<13}{'thr':>5} {'P':>6}{'R':>6}{'F1':>6} {'img-hit':>8} {'FP/img':>7} {'mAP50':>6}{'mAP50-95':>9} {'dent R':>7}{'scr R':>7}{'crk R':>7} {'p50 s':>6}{'p95 s':>6}{'RSS MB':>7}")
    for n in names:
        v = result["variants"][n]; m = v["metrics"]
        for t in thresholds:
            r = m["at"][f"score>={t}@IoU0.5"]
            print(f"{n:<13}{t:>5} {r['overall']['precision']:>6}{r['overall']['recall']:>6}{r['overall']['f1']:>6} {r['image_hit_rate']:>8} {r['false_alarms_per_image']:>7} {m['mAP50']:>6}{m['mAP50-95']:>9} "
                  f"{r['classes']['dent']['recall']:>7}{r['classes']['scratch']['recall']:>7}{r['classes']['crack']['recall']:>7} {v['cost']['latency_s']['median']:>6}{v['cost']['latency_s']['p95']:>6}{v['cost']['peak_rss_mb']:>7}")
    print("wrote", out)


def info():
    items = load_items()
    by = defaultdict(lambda: defaultdict(int))
    for i in items:
        by[i["split"]]["images"] += 1
        for c, _ in i["gt"]:
            by[i["split"]][c] += 1
    print(json.dumps({s: dict(v) for s, v in by.items()}, indent=1)); print("largest near-duplicate cluster:", max(i["cluster_size"] for i in items))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run"); r.add_argument("--variant", required=True, choices=VARIANTS); r.add_argument("--split", default="dev", choices=("dev", "test", "all")); r.add_argument("--limit", type=int, default=0); r.add_argument("--floor", type=float, default=FLOOR)
    p = sub.add_parser("report"); p.add_argument("--split", default="dev", choices=("dev", "test", "all")); p.add_argument("--variants", default=",".join(VARIANTS))
    p.add_argument("--thresholds", default="0.25,0.10,0.05"); p.add_argument("--mapping", default="strict", choices=("strict", "loose"))
    sub.add_parser("info")
    a = ap.parse_args()
    if a.cmd == "run": run(a.variant, a.split, a.limit, a.floor)
    elif a.cmd == "report": report(a.split, a.variants.split(","), [float(x) for x in a.thresholds.split(",")], a.mapping)
    else: info()
