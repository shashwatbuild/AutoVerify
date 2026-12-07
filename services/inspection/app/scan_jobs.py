"""Private, persistent per-section video jobs. Advisory; final evidence checks still apply."""
import asyncio
import hashlib
import io
import json
import logging
import math
import os
import subprocess
import threading
import time
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from .media import FFMPEG, decode_duration_ms
from .schemas import ShotCode, CaseState, ShotMark
from .vision.base import FrameInput, PANELS_BY_SHOT
from .vision import panelpilot, carcheck
from . import fraud
from .checks import dhash
from .assessment import fingerprint, policy
from .number_reads import read_numbers
from .focus_photos import read_photos, paired_sample_times, model_photo_inputs_detailed, retake_text
from .association import associate
from .route_hints import route_review_issue
from .reshoot_guard import batch_jobs, require_retake, require_receipt
from .engine.identity import compare, Match

_slots = threading.Semaphore(max(1, min(2, int(os.environ.get("PS03_SCAN_WORKERS", "2")))))
_lock = threading.RLock()
_active = set()


def router(db, storage, customer_case_id, get_attempt, photo_check):
    api = APIRouter()

    def owned(attempt_id, who):
        a = get_attempt(attempt_id)
        if a.case_id != who:
            raise HTTPException(404, "Not found")
        return a

    def public(j):
        processed = j["status"] == "complete"
        return {**{k: j[k] for k in ("job_id", "shot_code", "status", "issues", "findings", "ai_status")}, "model_id": j.get("model_id"), "frames_analyzed": j.get("frames_analyzed", 0), "frames": j.get("frames", []), "direction_status": j.get("direction_status", "review_required"),
                "processing_status": j["status"], "assessment_status": "RECAPTURE_REQUIRED" if j["status"] == "retake" else "HUMAN_REVIEW_REQUIRED" if processed else "PROCESSING",
                "view_verified": j.get("view_verified", False), "damage_clearance": False,
                "retry_available": j.get("runs", 0) < 3,
                "can_submit_for_review": processed or (j["status"] == "error" and j.get("runs", 0) >= 3),
                "observed_views": j.get("observed_views", []),
                "capture_photos": [{k: v for k, v in photo.items() if k != "key"} for photo in j.get("capture_photos", [])],
                "capture_photo_hints_trusted": False,
                "human_review_threshold": 0.9,
                "low_confidence_findings": sum(1 for f in j.get("findings", []) if f.get("confidence") is None or f["confidence"] < 0.9),
                "confidence_note": "Model scores are not calibrated accuracy probabilities. Scores below 90% require human review; higher scores do not override evidence checks.",
                "route_hints_trusted": False,
                "route_monitoring": {k: v for k, v in j.get("capture_hints", {}).items() if k.startswith("route")},
                "photo_model_input_count": j.get("photo_model_input_count", 0),
                "image_outcomes": j.get("image_outcomes", []), "model_info": j.get("model_info"), "identity_reads": j.get("identity_reads", []), "car_checks": j.get("car_checks", []),
                "evidence_limits": sorted({code for o in j.get("image_outcomes", []) for code in o.get("limits", [])}),
                "capture_photo_upload_state": "uploaded" if j.get("capture_photos") else "none",
                "assessment_note": "Processing is complete. Side identity and damage coverage still require final evidence review." if processed else "Evidence processing is not finished."}

    def work(job_id):
        with _lock:
            if job_id in _active:
                return
            _active.add(job_id)
        try:
            process(job_id)
        finally:
            with _lock:
                _active.discard(job_id)

    def process(job_id):
        with _slots:
            job = db.get("scan_jobs", job_id)
            if not job or job["status"] not in ("queued", "analyzing"):
                return
            if job["status"] == "analyzing" and time.time() - job["updated"] < 900:
                return
            if job.get("runs", 0) >= 3:
                job.update(status="error", issues=[{"code": "RETRY_LIMIT", "text": "This analysis needs technical review. Your upload is saved."}])
                db.put("scan_jobs", job_id, job)
                return
            job = db.compare_and_set("scan_jobs", job_id, {"status": job["status"], "updated": job["updated"]},
                {"status": "analyzing", "updated": time.time(), "runs": job.get("runs", 0) + 1})
            if not job:
                return
            try:
                path = storage.path(job["key"])
                duration = decode_duration_ms(path)
                if not duration or duration < 500 or duration > 600000:
                    job.update(status="retake", issues=[{"code": "DURATION", "text": "This video could not be processed. Record a complete view and upload it again."}])
                else:
                    frames = []
                    verdicts = []
                    raw = []
                    boundary = job.get("capture_hints", {}).get("detailAtMs")
                    return_boundary = job.get("capture_hints", {}).get("returnWideAtMs")
                    paired_times = paired_sample_times(job.get("capture_photos", []), duration)
                    if job.get("capture_hints", {}).get("captureProtocol") == "manual-single-v1":
                        # Short manually clicked sections may end between encoded frames.
                        # Sample around the photo, leaving a decode margin at the end of the clip.
                        stamp = job["capture_photos"][0]["section_offset_ms"]
                        timestamps = [int(max(0, min(duration - 300, stamp + delta))) for delta in (-200, -100, 0, 50, 100, 150)]
                    elif paired_times is not None:
                        timestamps = paired_times
                    elif isinstance(boundary, (int, float)) and isinstance(return_boundary, (int, float)) and 0 < boundary < return_boundary < duration:
                        timestamps = [int(boundary * f) for f in (.2, .5, .8)] + [int(boundary + (return_boundary - boundary) * f) for f in (.3, .7)] + [int(return_boundary + (duration - return_boundary) * .8)]
                    elif isinstance(boundary, (int, float)) and 0 < boundary < duration:
                        timestamps = [int(boundary * f) for f in (.2, .5, .8)] + [int(boundary + (duration - boundary) * f) for f in (.2, .5, .8)]
                    else:
                        timestamps = [int(duration * f) for f in (.1, .25, .4, .6, .75, .9)]
                    for n, ms in enumerate(timestamps):
                        p = subprocess.run([FFMPEG, "-v", "error", "-ss", str(ms / 1000), "-i", str(path), "-frames:v", "1", "-vf", "scale=1280:-2", "-f", "image2pipe", "-vcodec", "mjpeg", "-"], capture_output=True, timeout=30)
                        if p.returncode or not p.stdout:
                            raise ValueError("decode failed")
                        raw.append(p.stdout)
                        storage.put(f"section-scans/{job_id}/frame{n}.jpg", p.stdout)   # the customer is shown where something was noticed, on their own picture
                        verdict = asyncio.run(photo_check(job["case_id"], job["shot_code"], UploadFile(io.BytesIO(p.stdout)), job["case_id"]))
                        verdicts.append(verdict)
                        if verdict.ok:
                            frames.append(FrameInput(f"{job_id}_{n}", ShotCode(job["shot_code"]), p.stdout, "image/jpeg", job["attempt_id"], job_id, ms, True))
                    scene_hash = dhash(raw[0])
                    hints = job.get("capture_hints", {})
                    job["direction_status"] = "review_required"
                    if isinstance(return_boundary, (int, float)) and 0 < return_boundary < duration:
                        job["wide_return_distance"] = (scene_hash ^ dhash(raw[-1])).bit_count()
                    opposite_code = {"LEFT_SIDE": "RIGHT_SIDE", "RIGHT_SIDE": "LEFT_SIDE", "FRONT": "REAR", "REAR": "FRONT"}.get(job["shot_code"])
                    same_side = False
                    def numeric_heading(h):
                        return isinstance(h, (int, float)) and not isinstance(h, bool) and math.isfinite(h) and 0 <= h < 360
                    # Publish the decoded hash under the same lock used by uploads. Concurrent opposite jobs can see it.
                    with _lock:
                        job["wide_scene_hash"] = scene_hash
                        db.put("scan_jobs", job_id, job)
                        earlier_jobs = db.list("scan_jobs")
                    for earlier in earlier_jobs:
                        if earlier["attempt_id"] != job["attempt_id"] or earlier["shot_code"] != opposite_code or "wide_scene_hash" not in earlier:
                            continue
                        distance = (scene_hash ^ earlier["wide_scene_hash"]).bit_count()
                        if distance <= 8:
                            job["similar_opposite_job"] = earlier["job_id"]
                            h1, h2 = hints.get("heading"), earlier.get("capture_hints", {}).get("heading")
                            if numeric_heading(h1) and numeric_heading(h2):
                                angle = abs(h1 - h2) % 360
                                if min(angle, 360 - angle) < 60: same_side = True
                    end_heading = hints.get("endHeading")
                    start_heading = hints.get("heading")
                    return_mismatch = False
                    if numeric_heading(start_heading) and numeric_heading(end_heading) and job.get("wide_return_distance", 0) > 16:
                        angle = abs(start_heading - end_heading) % 360
                        return_mismatch = min(angle, 360 - angle) > 65
                    screen_hits = 0
                    for data in raw:
                        try:
                            if fraud.moire_score(data) >= fraud.MOIRE_HIT or fraud.screen_edge(data):
                                screen_hits += 1
                        except Exception:
                            pass
                    if same_side:
                        job.update(status="retake", direction_status="retake", issues=[{"code": "REPEATED_SIDE", "text": "This looks like the same side you already recorded. Move to the opposite side and record the requested view."}])
                    elif return_mismatch:
                        job.update(status="retake", direction_status="retake", issues=[{"code": "WIDE_RETURN_MISMATCH", "text": "The final wide view does not match the starting side. Record the wide view and close-up on the same side again."}])
                    elif screen_hits >= 2:
                        # looks like a picture of a screen, not the car. Neutral wording for the customer; the fraud desk sees the flag.
                        job.update(status="retake", screen_suspect=True, screen_hits=screen_hits,
                                   issues=[{"code": "NOT_LIVE", "text": "We could not verify this video. Please record the car itself again."}])
                    elif not frames:
                        job.update(status="retake", issues=verdicts[1].issues)
                    else:
                        shot = ShotCode(job["shot_code"])
                        # Optional semantic view verification uses explicit consent and an attempt-wide
                        # budget. Client sensor labels alone can NEVER verify the requested view.
                        if job.get("consent_external_vision") and os.environ.get("PS03_EXTERNAL_VISION_ON_UPLOADS") == "1" and os.environ.get("PS03_VISION_PROVIDER") == "gemini":
                            from .pipeline import run_vision
                            from .checks import check_shot
                            wide = frames[:2]
                            with db.transaction():
                                budget = db.get("section_vision_budget", job["attempt_id"]) or {"attempt_id": job["attempt_id"], "calls": 0}
                                permitted = budget["calls"] + len(wide) <= int(os.environ.get("PS03_MAX_SECTION_VISION_CALLS", "24"))
                                if permitted:
                                    budget["calls"] += len(wide)
                                    db.put("section_vision_budget", job["attempt_id"], budget)
                            if permitted:
                                _, views, _, _, usage, prov = run_vision(wide, True, db)
                                checked = [check_shot(ShotMark(shot_code=shot, method="manual", start_offset_ms=0,
                                    capture_offset_ms=f.timestamp_ms, frame_id=f.frame_id), f.jpeg_or_png, views.get(f.frame_id), prov, []) for f in wide]
                                job["observed_views"] = [c["observed_view"] for c in checked]
                                job["view_verified"] = bool(checked) and all(c["usable"] for c in checked)
                                job["view_checks"] = checked
                                job["vision_usage"] = usage
                                if checked and all("WRONG_VIEW" in c["reasons"] for c in checked):
                                    job.update(status="retake", issues=[{"code": "WRONG_VIEW", "text": "This is not the requested view. Show the whole requested side and record it again."}])
                                    db.put("scan_jobs", job_id, job)
                                    return
                                fixable = sorted({r for c in checked for r in c["reasons"] if r in {"GLARE", "BLUR", "OCCLUDED", "PARTIAL", "DARK", "TOO_FAR"}})
                                if fixable:
                                    job.update(status="retake", issues=[{"code": fixable[0], "text": "The requested surface is unclear. Use safe, even lighting, avoid reflections and include the whole view plus a close-up."}])
                                    db.put("scan_jobs", job_id, job)
                                    return
                        photo_frames, photo_rows = model_photo_inputs_detailed(job, storage, len(raw))
                        if job.get("capture_photos") and len(photo_frames) != len(job["capture_photos"]):
                            reasons = sorted({r["reason"] for r in photo_rows if r.get("status") == "excluded"})
                            job.update(status="retake", image_outcomes=[{**r, "status": "not_run", "reason": "ANOTHER_PHOTO_UNUSABLE"} if r.get("status") == "pending" else r for r in photo_rows], issues=[{"code":"PHOTO_UNCLEAR", "text": retake_text(reasons), "reasons": reasons}])
                            db.put("scan_jobs", job_id, job)
                            return
                        if shot in (ShotCode.CHASSIS_NUMBER, ShotCode.ODOMETER):
                            for photo in job.get("capture_photos", []):
                                if photo.get("purpose") == "detail" or hints.get("captureProtocol") == "manual-single-v1":
                                    verdict = asyncio.run(photo_check(job["case_id"], job["shot_code"], UploadFile(io.BytesIO(storage.path(photo["key"]).read_bytes())), job["case_id"]))
                                    if not verdict.ok:
                                        job.update(status="retake", issues=verdict.issues)
                                        db.put("scan_jobs", job_id, job)
                                        return
                        # Is there a car in the photo at all? The damage detector cannot tell a car from a notebook, so this is checked first, for exterior views.
                        car_checks: dict[str, dict] = {}
                        if PANELS_BY_SHOT.get(shot) and carcheck.available():
                            car_checks = {f.frame_id: carcheck.check(f.jpeg_or_png) for f in photo_frames}
                            if any(c.get("present") is False for c in car_checks.values()):
                                gone = {f.capture_id for f in photo_frames if car_checks[f.frame_id].get("present") is False}
                                job.update(status="retake", car_checks=[{"capture_id": f.capture_id, **{k: v for k, v in car_checks[f.frame_id].items() if k != "boxes"}} for f in photo_frames],
                                           image_outcomes=[{**r, "status": "excluded", "reason": "NO_CAR"} if r.get("capture_id") in gone else r for r in photo_rows],
                                           issues=[{"code": "NO_CAR", "text": "I can't see a car in this photo. Stand back so the whole car is in view, then retake it.", "reasons": ["NO_CAR"]}])
                                db.put("scan_jobs", job_id, job)
                                return
                            job["car_checks"] = [{"capture_id": f.capture_id, **{k: v for k, v in car_checks[f.frame_id].items() if k != "boxes"}} for f in photo_frames]
                        # The number on a chassis or odometer photo is read once and stored with the analysis, so a reviewer can compare it with the photo.
                        # It is advisory: an OCR read is never an identity check and never clears or fails a case by itself.
                        if shot in (ShotCode.CHASSIS_NUMBER, ShotCode.ODOMETER):
                            job["identity_reads"] = read_numbers(shot, job.get("capture_photos", []), storage)
                        # Manual mode analyses exactly the clicked photos. Video is retained for integrity/view checks.
                        frames = photo_frames if hints.get("captureProtocol") == "manual-single-v1" else frames + photo_frames
                        job["photo_model_input_count"] = len(photo_frames)
                        analysis = panelpilot.analyze(frames, {shot.value: {"reasons": []}}) if PANELS_BY_SHOT.get(shot) else None
                        ai_status = analysis.status if analysis else ("unavailable" if PANELS_BY_SHOT.get(shot) else "not_applicable")
                        # Every image gets an explicit outcome: analysed, failed, excluded (with the reason) or not applicable.
                        if analysis and car_checks:   # a damage box whose centre is outside the car (wall, hand, background) is not damage
                            before = len(analysis.detections)
                            analysis.detections = [d for d in analysis.detections if carcheck.inside(d.evidence.bbox, (car_checks.get(d.evidence.frame_id) or {}).get("boxes", []))]
                            job["detections_outside_car"] = before - len(analysis.detections)
                        rows = analysis.frame_outcomes if analysis else panelpilot.not_run_outcomes(frames, "MODEL_UNAVAILABLE")
                        analysed_photos = {r.get("capture_id"): r for r in rows if r.get("capture_id")}
                        outcomes = [r for r in rows if not r.get("capture_id")] + [{**p, **analysed_photos.get(p.get("capture_id"), {"status": "failed", "reason": "NOT_RUN"})} if p["status"] == "pending" else p for p in photo_rows]
                        capture_type = {r.get("frame_id"): r.get("capture_type") for r in rows}
                        raw_detections = [{"label": d.damage_type, "confidence": d.confidence, "frame": int(str(d.evidence.frame_id).rsplit("_", 1)[-1]),
                                           "bbox": {"x": d.evidence.bbox.x, "y": d.evidence.bbox.y, "w": d.evidence.bbox.w, "h": d.evidence.bbox.h},
                                           "capture_type": capture_type.get(d.evidence.frame_id)} for d in analysis.detections] if analysis else []
                        job.update(status="complete", issues=[], ai_status=ai_status, model_id=analysis.model_id if analysis else None, frames_analyzed=analysis.frames_analyzed if analysis else 0,
                                   frames=[int(f.frame_id.rsplit("_", 1)[-1]) for f in frames], image_outcomes=outcomes, raw_detections=raw_detections,
                                   findings=associate(shot.value, raw_detections),
                                   model_info={"id": analysis.model_id, "sha256": analysis.model_sha256, "input_size": analysis.input_size,
                                               "confidence_threshold": analysis.confidence_threshold, "latency_ms": analysis.latency_ms, "processing": analysis.processing} if analysis else None)
            except Exception:
                logging.getLogger(__name__).exception("Scan analysis failed for job %s", job_id)
                job.update(status="error", issues=[{"code": "ANALYSIS_FAILED", "text": "Analysis could not finish. Retry analysis; your upload is saved."}], ai_status="error")
            route_issue = route_review_issue(job.get("capture_hints", {}))
            if route_issue and job.get("status") == "complete":
                job.setdefault("issues", []).append(route_issue)
                job["direction_status"] = "review_required"
            job["updated"] = time.time()
            db.put("scan_jobs", job_id, job)

    @api.post("/api/attempts/{attempt_id}/scans", status_code=202)
    async def upload_scan(attempt_id: str, tasks: BackgroundTasks, shot_code: str = Form(...), request_id: str = Form(...), video: UploadFile = File(...), capture_hints: str = Form("{}"), consent_external_vision: bool = Form(False), photo_metadata: str = Form("[]"), defer_analysis: bool = Form(False), reshoot_session: str = Form(""), photos: list[UploadFile] = File(default=[]), who: str = Depends(customer_case_id)):
        a = owned(attempt_id, who)
        if a.state != CaseState.CAPTURING:
            raise HTTPException(409, "This inspection has already been submitted")
        if shot_code not in [s.value for s in ShotCode] or (a.required_shots and shot_code not in a.required_shots):
            raise HTTPException(422, "Unknown or unrequested section")
        try:
            uuid.UUID(request_id)
        except ValueError:
            raise HTTPException(422, "Invalid request id")
        if len(capture_hints) > 4096:
            raise HTTPException(422, "Invalid capture hints")
        try:
            hints = json.loads(capture_hints)
            if not isinstance(hints, dict): raise ValueError()
            allowed = {"motion", "flow", "corr", "heldMs", "detailAtMs", "heading", "acceleration", "sideCheck", "returnWideAtMs", "endHeading", "wideConfirmation", "routeStatus", "routeProgressDeg", "routeReversals", "routeSensorGaps", "routeClosure", "captureProtocol"}
            hints = {k: v for k, v in hints.items() if k in allowed and (v is None or isinstance(v, (int, float, str)))}
        except (ValueError, TypeError):
            raise HTTPException(422, "Invalid capture hints")
        manual_single = hints.get("captureProtocol") == "manual-single-v1"
        captured_photos = await read_photos(photo_metadata, photos, shot_code,
            require_pair=not manual_single and (defer_analysis or hints.get("captureProtocol") == "paired-v2"), require_single=manual_single)
        photo_fingerprint = fingerprint([{**metadata, "sha256": sha} for metadata, sha, _ in captured_photos])
        data = await video.read(128 * 1024 * 1024 + 1)
        if not data or len(data) > 128 * 1024 * 1024:
            raise HTTPException(413, "Video must be under 128 MB")
        digest = hashlib.sha256(data).hexdigest()
        job_id = hashlib.sha256(f"{attempt_id}:{shot_code}:{request_id}".encode()).hexdigest()[:32]
        with _lock, db.transaction():
            old = db.get("scan_jobs", job_id)
            if old:
                if old.get("defer_analysis", False) != defer_analysis or old.get("reshoot_session", "") != reshoot_session or old["sha256"] != digest or old.get("capture_hints", {}) != hints or old.get("consent_external_vision", False) != consent_external_vision or old.get("photo_fingerprint", fingerprint([])) != photo_fingerprint:
                    raise HTTPException(409, "Request id already used for another recording")
                return public(old)
            batch = db.get("scan_batches", attempt_id)
            if batch and not defer_analysis:
                raise HTTPException(409, "Use guided capture and the batch analysis button for this inspection.")
            receipt = None
            if batch and batch.get("analysis_started"):
                earlier = [j for j in db.list("scan_jobs") if j["attempt_id"] == attempt_id]
                failed = require_retake(earlier, shot_code)
                receipt = db.get("reshoot_sessions", reshoot_session)
                require_receipt(receipt, attempt_id, shot_code, time.time())
                if receipt.get("failed_job") != failed["job_id"]:
                    raise HTTPException(409, "Restart the latest requested retake")
            elif reshoot_session:
                raise HTTPException(409, "Retakes are available only after analysis.")
            if defer_analysis and not batch:
                db.put("scan_batches", attempt_id, {"attempt_id": attempt_id, "analysis_started": False})
            if manual_single:
                hashes = {sha for _, sha, _ in captured_photos}
                if any(j["attempt_id"] == attempt_id and j["shot_code"] != shot_code and
                       any(p.get("sha256") in hashes for p in j.get("capture_photos", [])) for j in db.list("scan_jobs")):
                    raise HTTPException(422, "This photo was already used for another view. Take a new photo of the requested angle.")
            opposite = {"LEFT_SIDE": "RIGHT_SIDE", "RIGHT_SIDE": "LEFT_SIDE", "FRONT": "REAR", "REAR": "FRONT", "FRONT_LEFT_45": "FRONT_RIGHT_45", "FRONT_RIGHT_45": "FRONT_LEFT_45", "REAR_LEFT_45": "REAR_RIGHT_45", "REAR_RIGHT_45": "REAR_LEFT_45"}
            if any(j["attempt_id"] == attempt_id and j["shot_code"] == opposite.get(shot_code) and j["sha256"] == digest for j in db.list("scan_jobs")):
                raise HTTPException(422, "This recording was already used for the opposite view. Record the requested side again.")
            key = f"section-scans/{job_id}/video"
            storage.put(key, data)
            saved_photos = []
            for metadata, sha, data in captured_photos:
                photo_key = f"section-scans/{job_id}/photos/{metadata['capture_id']}.jpg"
                storage.put(photo_key, data)
                saved_photos.append({**metadata, "sha256": sha, "key": photo_key})
            job = dict(job_id=job_id, attempt_id=attempt_id, case_id=who, shot_code=shot_code, key=key, sha256=digest,
                       status="recorded" if defer_analysis else "queued", issues=[], findings=[], ai_status="pending", capture_hints=hints, capture_hints_trusted=False, updated=time.time(),
                       created=time.time(), defer_analysis=defer_analysis, reshoot_session=reshoot_session, consent_external_vision=consent_external_vision, capture_photos=saved_photos, photo_fingerprint=photo_fingerprint,
                       analysis_version={"policy": policy()["version"], "input_sha256": digest, "hints_hash": fingerprint(hints), "processor": "section-v2"})
            db.put("scan_jobs", job_id, job)
            if receipt:
                receipt["used"] = True
                db.put("reshoot_sessions", reshoot_session, receipt)
            if not defer_analysis:
                tasks.add_task(work, job_id)
            return public(job)

    @api.post("/api/attempts/{attempt_id}/scans/analyze", status_code=202)
    def analyze_all(attempt_id: str, tasks: BackgroundTasks, who: str = Depends(customer_case_id)):
        a = owned(attempt_id, who)
        if a.state != CaseState.CAPTURING:
            raise HTTPException(409, "This inspection has already been submitted")
        with _lock, db.transaction():
            jobs = batch_jobs(a, [j for j in db.list("scan_jobs") if j["attempt_id"] == attempt_id])
            db.put("scan_batches", attempt_id, {"attempt_id": attempt_id, "analysis_started": True})
            for job in jobs:
                if job["status"] == "recorded":
                    job.update(status="queued", updated=time.time())
                    db.put("scan_jobs", job["job_id"], job)
                if job["status"] == "queued":
                    tasks.add_task(work, job["job_id"])
        return [public(job) for job in jobs]

    @api.post("/api/attempts/{attempt_id}/reshoots/{shot_code}")
    def start_reshoot(attempt_id: str, shot_code: str, who: str = Depends(customer_case_id)):
        a = owned(attempt_id, who)
        if a.state != CaseState.CAPTURING:
            raise HTTPException(409, "This inspection has already been submitted")
        with _lock, db.transaction():
            jobs = [j for j in db.list("scan_jobs") if j["attempt_id"] == attempt_id]
            batch = db.get("scan_batches", attempt_id)
            if not batch or not batch.get("analysis_started"):
                raise HTTPException(409, "Finish the guided capture and batch analysis before requesting a retake.")
            failed = require_retake(jobs, shot_code)
            # Invalidate earlier unused authorizations for this same failed view.
            for previous in db.list("reshoot_sessions"):
                if previous["attempt_id"] == attempt_id and previous["shot_code"] == shot_code:
                    previous["used"] = True
                    db.put("reshoot_sessions", previous["session_id"], previous)
            sid = uuid.uuid4().hex
            db.put("reshoot_sessions", sid, {"session_id": sid, "attempt_id": attempt_id, "shot_code": shot_code,
                "failed_job": failed["job_id"], "plate_verified": False, "used": False, "expires": time.time() + 600})
        case = db.get("cases", who) or {}
        return {"session_id": sid, "target": shot_code, "plate_display": case.get("plate_declared_masked", "Registered vehicle"), "expires_in": 600}

    @api.post("/api/attempts/{attempt_id}/reshoots/{session_id}/plate")
    async def reshoot_plate(attempt_id: str, session_id: str, image: UploadFile = File(...), who: str = Depends(customer_case_id)):
        a = owned(attempt_id, who)
        if a.state != CaseState.CAPTURING:
            raise HTTPException(409, "This inspection has already been submitted")
        receipt = db.get("reshoot_sessions", session_id)
        if not receipt or receipt["attempt_id"] != attempt_id:
            raise HTTPException(404, "Not found")
        if receipt.get("used") or receipt["expires"] <= time.time():
            raise HTTPException(409, "Restart the requested retake")
        require_retake([j for j in db.list("scan_jobs") if j["attempt_id"] == attempt_id], receipt["shot_code"])
        data = await image.read(8 * 1024 * 1024 + 1)
        if not data or len(data) > 8 * 1024 * 1024:
            raise HTTPException(413, "Plate image must be under 8 MB")
        from . import identity_ocr
        try:
            observation = identity_ocr.read_plate(data)
        except Exception:
            raise HTTPException(422, "The plate could not be read. Capture remains locked; show the front number plate clearly.")
        case = db.get("cases", who) or {}
        declared = (case.get("declared") or {}).get("plate_declared")
        if not declared:
            raise HTTPException(409, "Registered plate is unavailable. This retake needs staff review.")
        if not observation.get("readable"):
            raise HTTPException(422, "The plate is unclear. Hold steady and show the complete front number plate.")
        if compare(observation.get("text"), declared) != Match.MATCH:
            raise HTTPException(409, "The vehicle could not be verified. Show the registered vehicle's front number plate.")
        with _lock, db.transaction():
            fresh = db.get("reshoot_sessions", session_id)
            if not fresh or fresh.get("used") or fresh["expires"] <= time.time():
                raise HTTPException(409, "Restart the requested retake")
            latest_failed = require_retake([j for j in db.list("scan_jobs") if j["attempt_id"] == attempt_id], fresh["shot_code"])
            if latest_failed["job_id"] != fresh["failed_job"]:
                raise HTTPException(409, "Restart the latest requested retake")
            key = f"section-scans/reshoots/{session_id}/plate.jpg"
            storage.put(key, data)
            fresh.update(plate_verified=True, plate_key=key, plate_sha256=hashlib.sha256(data).hexdigest(), plate_verified_at=time.time())
            db.put("reshoot_sessions", session_id, fresh)
        return {"status": "plate_matched", "plate_display": case.get("plate_declared_masked", "Registered vehicle"), "side_verified": False}

    @api.get("/api/attempts/{attempt_id}/scans")
    def scans(attempt_id: str, tasks: BackgroundTasks, who: str = Depends(customer_case_id)):
        owned(attempt_id, who)
        jobs = [j for j in db.list("scan_jobs") if j["attempt_id"] == attempt_id]
        for j in jobs:
            if j["status"] == "queued" or (j["status"] == "analyzing" and time.time() - j["updated"] > 900):
                tasks.add_task(work, j["job_id"])
        return [public(j) for j in jobs]

    @api.get("/api/attempts/{attempt_id}/scans/{job_id}/frame/{n}")
    def frame(attempt_id: str, job_id: str, n: int, who: str = Depends(customer_case_id)):
        owned(attempt_id, who)
        job = db.get("scan_jobs", job_id)
        if not job or job["attempt_id"] != attempt_id or n not in job.get("frames", []):
            raise HTTPException(404, "Not found")
        key = f"section-scans/{job_id}/frame{n}.jpg"
        if not storage.exists(key):
            raise HTTPException(404, "Not found")
        return FileResponse(storage.path(key), media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})

    @api.get("/api/attempts/{attempt_id}/scans/{job_id}/photos/{capture_id}")
    def capture_photo(attempt_id: str, job_id: str, capture_id: str, who: str = Depends(customer_case_id)):
        owned(attempt_id, who)
        job = db.get("scan_jobs", job_id)
        if not job or job["attempt_id"] != attempt_id:
            raise HTTPException(404, "Not found")
        photo = next((p for p in job.get("capture_photos", []) if p["capture_id"] == capture_id), None)
        if not photo:
            raise HTTPException(404, "Not found")
        return FileResponse(storage.path(photo["key"]), media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})

    @api.post("/api/attempts/{attempt_id}/scans/{job_id}/retry", status_code=202)
    def retry(attempt_id: str, job_id: str, tasks: BackgroundTasks, who: str = Depends(customer_case_id)):
        owned(attempt_id, who)
        job = db.get("scan_jobs", job_id)
        if not job or job["attempt_id"] != attempt_id:
            raise HTTPException(404, "Not found")
        if job.get("runs", 0) < 3 and (job["status"] == "error" or (job["status"] == "complete" and job["ai_status"] in ("unavailable", "error", "partial"))):
            job.update(status="queued", updated=time.time())
            db.put("scan_jobs", job_id, job)
            tasks.add_task(work, job_id)
        return public(job)

    # Startup recovery is also exposed for the periodic local worker in main.py.
    def recover():
        for j in db.list("scan_jobs"):
            if j["status"] == "queued" or (j["status"] == "analyzing" and time.time() - j["updated"] > 900):
                work(j["job_id"])
    api.recover_jobs = recover
    return api
