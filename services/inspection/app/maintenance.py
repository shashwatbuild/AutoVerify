"""Explicit, local maintenance. Deletion is preview-only unless apply=True.

Stop the service before a full backup/restore. Backups contain private evidence and
must be stored and retained with the same access policy as the original records.
"""
import json
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .storage import JsonStore, PrivateStorage


def backup(store, storage, target):
    target = Path(target).resolve()
    if target.exists() or store.base == target or store.base in target.parents:
        raise ValueError("Use a new backup directory outside the live data directory")
    target.mkdir(parents=True)
    store.backup(target / "inspection.sqlite3")
    if storage.root.exists():
        shutil.copytree(storage.root, target / "evidence")
    (target / "backup.json").write_text(json.dumps({"format": 1, "created_at": datetime.now(timezone.utc).isoformat(), "private_evidence": True}))


def restore(source, target):
    source, target = Path(source).resolve(), Path(target).resolve()
    if not (source / "backup.json").is_file() or not (source / "inspection.sqlite3").is_file():
        raise ValueError("Not an inspection backup")
    if target.exists() and any(target.iterdir()):
        raise ValueError("Restore requires an empty destination")
    target.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source / "inspection.sqlite3", target / "inspection.sqlite3")
    if (source / "evidence").is_dir():
        shutil.copytree(source / "evidence", target / "evidence")


def retention(store, storage, days, apply=False):
    if days < 1:
        raise ValueError("Retention period must be positive")
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    held = {h["case_id"] for h in store.list("holds") if h.get("active", True)}
    selected = []
    for case in store.list("cases"):
        try:
            created = datetime.fromisoformat(case["created_at"].replace("Z", "+00:00"))
        except (KeyError, ValueError):
            continue  # unknown age is never permission to delete
        if created.tzinfo is None or case["case_id"] in held or case.get("state") in ("CAPTURING", "UPLOADING", "ANALYZING"):
            continue
        if created < cutoff:
            selected.append(case["case_id"])
    if not apply:
        return {"apply": False, "case_ids": selected}
    # A single transaction removes linked records; filesystem deletes are repeat-safe.
    with store.transaction():
        for cid in selected:
            attempts = {a["attempt_id"] for a in store.list("attempts") if a["case_id"] == cid}
            scans = {j["job_id"] for j in store.list("scan_jobs") if j["attempt_id"] in attempts}
            collections = [r[0] for r in store.connection().execute("SELECT DISTINCT collection FROM documents")]
            for coll in collections:
                for doc_id, body in list(store.connection().execute("SELECT id,body FROM documents WHERE collection=?", (coll,))):
                    doc = json.loads(body)
                    if doc.get("case_id") == cid or doc.get("attempt_id") in attempts or (coll == "cases" and doc_id == cid):
                        store.delete(coll, doc_id)
                        # Remove pre-migration copies too; they may contain the same personal data.
                        legacy = store.root / coll / f"{doc_id}.json"
                        legacy.unlink(missing_ok=True)
            for aid in attempts:
                path = storage._safe(aid)
                if path.exists(): shutil.rmtree(path)
            for jid in scans:
                path = storage._safe(f"section-scans/{jid}")
                if path.exists(): shutil.rmtree(path)
    return {"apply": True, "case_ids": selected}
