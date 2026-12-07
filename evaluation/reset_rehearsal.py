"""Reset ONLY the rehearsal cases (DEMO-0004..0007) so the rehearsal can be re-run. Phone-test cases are never touched.

Deletes those cases' attempts, media, uploads, outbox rows, tasks and stored evidence, and rewrites the case documents as fresh drafts.
Run:  services/inspection/.venv/bin/python evaluation/reset_rehearsal.py
"""
import json
import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "inspection"))
from app.main import SEEDS, db  # noqa: E402
from app.schemas import Case  # noqa: E402
from app.storage import data_dir  # noqa: E402

REHEARSAL = ["DEMO-0004", "DEMO-0005", "DEMO-0006", "DEMO-0007"]


def main() -> int:
    attempts = {d["attempt_id"] for d in db.list("attempts") if d["case_id"] in REHEARSAL}
    for coll in ("media", "uploads"):
        for row in db.list(coll):
            if row.get("attempt_id") in attempts:
                db.delete(coll, row.get("media_id") or row.get("upload_id"))
    for a in attempts:
        db.delete("attempts", a)
        db.delete("usage", a)
        shutil.rmtree(data_dir() / "evidence" / a, ignore_errors=True)
    for row in db.list("outbox"):
        if row["case_id"] in REHEARSAL:
            db.delete("outbox", row["id"])
    for row in db.list("tasks"):
        if row["case_id"] in REHEARSAL:
            db.delete("tasks", row["task_id"])
    for cid in REHEARSAL:
        s = SEEDS[cid]
        db.put("cases", cid, Case(case_id=cid, invite_code=s["invite"], plate_declared_masked=s["plate_masked"], vehicle_label=s["vehicle"]).model_dump(mode="json"))
    print(f"reset {REHEARSAL}; removed {len(attempts)} attempts. Other cases untouched.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
