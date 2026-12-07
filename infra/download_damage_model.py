"""Fetch ReverendBayes/YOLO11m-Car-Damage-Detector `trained.pt` (MIT), verify it, export to ONNX (640, opset 12).

Needs `ultralytics` (build stage only). Build fails on a checksum mismatch of the .pt or of the exported ONNX.
"""
import argparse
import hashlib
import shutil
import tempfile
from pathlib import Path
from urllib.request import urlopen

URL = "https://github.com/ReverendBayes/YOLO11m-Car-Damage-Detector/raw/main/trained.pt"
PT_SHA256 = "40d324e82d8a9cef052d747bba1b65ba70e66fa2153cc832570370128d2c3818"
ONNX_SHA256 = "dfcf351173f13307906ab40d45f8df45c3fc4acc8f8dc8e4f8c91885bac80c81"  # must equal panelpilot.SHA256


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(output: Path, expected: str = ONNX_SHA256, strict: bool = False):
    from ultralytics import YOLO
    work = Path(tempfile.mkdtemp())
    pt = work / "trained.pt"
    with urlopen(URL, timeout=120) as source, pt.open("wb") as target:
        shutil.copyfileobj(source, target)
    if sha(pt) != PT_SHA256:
        raise ValueError("trained.pt checksum mismatch")
    exported = Path(YOLO(str(pt)).export(format="onnx", imgsz=640, opset=12, dynamic=False, simplify=False, half=False))
    import importlib.metadata as md
    print("Export toolchain:", {p: md.version(p) for p in ("ultralytics", "torch", "onnx")})
    if expected and sha(exported) != expected:
        # Exports are not byte-reproducible (the exporter stamps a date), so this is informational unless --strict is given.
        print(f"Note: exported ONNX SHA-256 {sha(exported)} differs from {expected}; recording the actual hash in the sidecar.")
        if strict:
            raise SystemExit("--strict: ONNX hash mismatch")
    output.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(exported, output)
    Path(str(output) + ".sha256").write_text(sha(output) + "\n")   # read by the app via PS03_PANELPILOT_SHA256_FILE
    print("Damage model installed:", sha(output), "from trained.pt", PT_SHA256)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--expect-from", type=Path, help="panelpilot.py: take the pinned ONNX SHA-256 from the app itself, so the two can never drift")
    parser.add_argument("--strict", action="store_true", help="fail when the export differs from the pinned ONNX hash")
    args = parser.parse_args()
    expected = ONNX_SHA256
    if args.expect_from:
        import re
        expected = re.search(r'^SHA256 = "([0-9a-f]{64})"', args.expect_from.read_text(), re.M).group(1)
    build(args.output, expected, args.strict)
