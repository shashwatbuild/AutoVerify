#!/usr/bin/env python3
"""Shrinks a TensorFlow.js graph model's float32 weights to 8 bits (same idea as tensorflowjs_converter --quantize_uint8).
The browser loader de-quantizes automatically. Small tensors (biases, batch-norm) stay float32 so accuracy barely moves.
Usage: python3 infra/quantize_tfjs_weights.py apps/web/public/models/coco-ssd apps/web/public/models/coco-ssd-q"""
import json, math, struct, sys
from pathlib import Path
import numpy as np

SHARD = 4 * 1024 * 1024
MIN_ELEMENTS = 1024   # only large tensors are worth quantizing

def main(src: Path, dst: Path) -> None:
    manifest = json.loads((src / "model.json").read_text())
    group = manifest["weightsManifest"]
    out_specs, out_bytes = [], bytearray()
    for g in group:
        blob = b"".join((src / p).read_bytes() for p in g["paths"])
        off = 0
        for w in g["weights"]:
            n = int(np.prod(w["shape"])) if w["shape"] else 1
            dt = np.dtype({"float32": "<f4", "int32": "<i4", "bool": "u1", "uint8": "u1"}[w["dtype"]])
            raw = blob[off: off + n * dt.itemsize]; off += n * dt.itemsize
            spec = dict(w)
            if w["dtype"] == "float32" and n >= MIN_ELEMENTS:
                a = np.frombuffer(raw, dtype="<f4")
                lo, hi = float(a.min()), float(a.max())
                scale = (hi - lo) / 255.0 or 1.0
                q = np.clip(np.round((a - lo) / scale), 0, 255).astype("u1")
                raw = q.tobytes()
                spec["quantization"] = {"dtype": "uint8", "scale": scale, "min": lo, "original_dtype": "float32"}
            out_specs.append(spec); out_bytes += raw
    dst.mkdir(parents=True, exist_ok=True)
    count = max(1, math.ceil(len(out_bytes) / SHARD))
    paths = [f"group1-shard{i + 1}of{count}" for i in range(count)]
    for i, p in enumerate(paths):
        (dst / p).write_bytes(bytes(out_bytes[i * SHARD:(i + 1) * SHARD]))
    manifest["weightsManifest"] = [{"paths": paths, "weights": out_specs}]
    (dst / "model.json").write_text(json.dumps(manifest))
    print(f"weights {sum(len(b) for b in [bytes(out_bytes)]) / 1e6:.1f} MB in {count} shards -> {dst}")

if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
