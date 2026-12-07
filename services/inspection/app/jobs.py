"""Persistent single-host leases. Retries never turn processing failures into clean evidence."""
import threading
import time
import uuid

LEASE_SECONDS = 120


def enqueue(db, attempt_id):
    with db.transaction():
        if not db.get("analysis_jobs", attempt_id):
            db.put("analysis_jobs", attempt_id, {"attempt_id": attempt_id, "status": "queued", "runs": 0, "lease_until": 0})


def run(db, attempt_id, callback):
    token = uuid.uuid4().hex
    with db.transaction():
        job = db.get("analysis_jobs", attempt_id)
        if not job or job["status"] == "complete" or job.get("lease_until", 0) > time.time():
            return
        if job["runs"] >= 3:
            job.update(status="exhausted")
            db.put("analysis_jobs", attempt_id, job)
            return
        job.update(status="running", runs=job["runs"] + 1, owner=token, lease_until=time.time() + LEASE_SECONDS)
        db.put("analysis_jobs", attempt_id, job)
    stop = threading.Event()

    def heartbeat():
        while not stop.wait(20):
            with db.transaction():
                current = db.get("analysis_jobs", attempt_id)
                if not current or current.get("owner") != token or current["status"] != "running":
                    return
                current["lease_until"] = time.time() + LEASE_SECONDS
                db.put("analysis_jobs", attempt_id, current)
    thread = threading.Thread(target=heartbeat, daemon=True)
    thread.start()
    try:
        callback()
    except Exception:
        db.compare_and_set("analysis_jobs", attempt_id, {"owner": token}, {"status": "queued", "lease_until": 0})
        raise
    else:
        db.compare_and_set("analysis_jobs", attempt_id, {"owner": token}, {"status": "complete", "lease_until": 0})
    finally:
        stop.set()
        thread.join(timeout=2)
