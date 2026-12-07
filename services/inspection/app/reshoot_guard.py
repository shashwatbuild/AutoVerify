"""Retake scope and identity checks. Motion hints never prove vehicle-side identity."""
from fastapi import HTTPException
from .schemas import ShotCode


def latest_jobs(jobs):
    latest = {}
    for job in jobs:
        code = job["shot_code"]
        if code not in latest or job.get("created", job["updated"]) >= latest[code].get("created", latest[code]["updated"]):
            latest[code] = job
    return latest


def batch_jobs(attempt, jobs):
    latest = latest_jobs(jobs)
    required = [str(code) for code in attempt.required_shots] or [s.value for s in ShotCode]
    if any(code not in latest for code in required):
        raise HTTPException(409, "Finish the guided capture of all required views before analysis.")
    return [latest[code] for code in required]


def require_retake(jobs, code):
    job = latest_jobs(jobs).get(code)
    if not job or job["status"] != "retake":
        raise HTTPException(409, "Only views requested again after analysis can be retaken.")
    return job


def require_receipt(receipt, attempt_id, code, now):
    if not receipt or receipt["attempt_id"] != attempt_id or receipt["shot_code"] != code:
        raise HTTPException(403, "Retake permission does not match this view.")
    if receipt.get("used") or receipt.get("expires", 0) <= now or not receipt.get("plate_verified"):
        raise HTTPException(409, "Verify the front number plate again before this retake.")
