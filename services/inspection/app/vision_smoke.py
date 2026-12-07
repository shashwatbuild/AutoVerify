"""One vision call on an APPROVED image -> typed dent finding linked to the source frame.

    python -m app.vision_smoke fixtures/approved/<image> [--shot LEFT_SIDE] [--provider gemini|fixture]

Approval gate: the image must be listed in fixtures/approved/approved.json with a matching sha256.
Add your own consented photo with:  python -m app.vision_smoke --approve <path> --by "<name>" --note "<consent ref>"
Plates and faces of other people must be blurred before approval (SOP section 14).

If GEMINI_API_KEY is missing this prints exactly what to set and exits 2. It never fakes a real result;
`--provider fixture` returns a response labelled FIXTURE.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path

from .config import repo_root
from .auth import _load_env_file

_load_env_file()
from .schemas import Provenance, ShotCode
from .vision import ProviderUnavailable
from .vision.base import FrameInput

APPROVED_DIR = repo_root() / "fixtures" / "approved"
MANIFEST = APPROVED_DIR / "approved.json"


def _manifest() -> dict:
    return json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {"images": []}


def approve(path: Path, by: str, note: str, synthetic: bool = False) -> None:
    data = path.read_bytes()
    m = _manifest()
    rel = str(path.resolve().relative_to(APPROVED_DIR.resolve()))
    m["images"] = [i for i in m["images"] if i["path"] != rel] + [
        {"path": rel, "sha256": hashlib.sha256(data).hexdigest(), "approved_by": by, "note": note, "synthetic": synthetic}
    ]
    MANIFEST.write_text(json.dumps(m, indent=2))
    print(f"approved {rel}")


def is_approved(path: Path) -> dict | None:
    try:
        rel = str(path.resolve().relative_to(APPROVED_DIR.resolve()))
    except ValueError:
        return None
    for i in _manifest()["images"]:
        if i["path"] == rel and i["sha256"] == hashlib.sha256(path.read_bytes()).hexdigest():
            return i
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("image", nargs="?")
    ap.add_argument("--shot", default="LEFT_SIDE")
    ap.add_argument("--provider", default=os.environ.get("PS03_VISION_PROVIDER", "gemini"))
    ap.add_argument("--approve", metavar="PATH")
    ap.add_argument("--by")
    ap.add_argument("--note", default="")
    args = ap.parse_args()

    if args.approve:
        if not args.by:
            print("--by is required: who approved this image for model use"); return 2
        approve(Path(args.approve), args.by, args.note)
        return 0
    if not args.image:
        ap.print_help(); return 2
    path = Path(args.image)
    entry = is_approved(path)
    if not entry:
        print(f"REFUSED: {path} is not in {MANIFEST} (or its hash changed). No external call was made.")
        return 3

    os.environ["PS03_VISION_PROVIDER"] = args.provider
    from .vision import get_provider
    provider = get_provider()
    data = path.read_bytes()
    sha = hashlib.sha256(data).hexdigest()[:12]
    frame = FrameInput(frame_id=f"smoke_{sha}", shot_code=ShotCode(args.shot), jpeg_or_png=data,
                       mime_type="image/png" if data[:4] == b"\x89PNG" else "image/jpeg",
                       attempt_id="smoke", media_id=f"smoke_media_{sha}", timestamp_ms=0)
    try:
        res = provider.analyze_frame(frame)
    except ProviderUnavailable as exc:
        print(f"PENDING: {exc}\n  Needed: {exc.needed}")
        print("  Get a key at https://aistudio.google.com/apikey then:  export GEMINI_API_KEY=...  (or put it in the git-ignored .env)")
        return 2
    label = "REAL MODEL RESULT" if res.provenance is Provenance.REAL_MODEL else "FIXTURE RESPONSE (not a real model result)"
    print(f"== {label} | provider={res.provider} model={res.model_id} | image synthetic={entry['synthetic']} ==")
    print(json.dumps({"usage": res.usage, "findings": [f.model_dump(mode="json") for f in res.findings]}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
