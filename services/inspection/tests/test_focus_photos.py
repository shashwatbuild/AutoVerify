import asyncio
import io
import json
import uuid

import pytest
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from PIL import Image

from app import auth
from app.focus_photos import read_photos
from app.main import app, db
from app.schemas import Case, ShotMark, ShotCode


def jpeg():
    out = io.BytesIO(); Image.new("RGB", (64, 48), (120, 140, 160)).save(out, "JPEG"); return out.getvalue()


def metadata(**overrides):
    return dict(capture_id=str(uuid.uuid4()), requested_shot="FRONT", target_id="FRONT:overview", classification="overview", purpose="overview",
        panel=None, captured_at="2026-11-14T10:00:00Z", video_offset_ms=1200, section_offset_ms=1000, width=64, height=48,
        quality={"luma": .5, "sharp": 90, "glare": .01, "clipped": .01, "dark": 0, "flow": .01}, quality_passed=True,
        verification_method="user_confirmed", heuristic_view_match=None, trigger="auto", source="video_frame",
        region={"x": .04, "y": .12, "w": .92, "h": .8}, replaces_capture_id=None, model_id=None) | overrides


def parse(m, data=None):
    return asyncio.run(read_photos(json.dumps([m]), [UploadFile(io.BytesIO(data or jpeg()), filename=m["capture_id"] + ".jpg")], "FRONT"))


def test_metadata_matches_decoded_image_and_preserves_manual_confirmation():
    m = metadata(); parsed = parse(m)
    assert parsed[0][0]["verification_method"] == "user_confirmed" and parsed[0][0]["width"] == 64
    assert len(parsed[0][1]) == 64
    assert "video_source_crop" not in parsed[0][0]


@pytest.mark.parametrize("change", [
    {"requested_shot": "REAR"}, {"width": 999}, {"verification_method": "model_verified", "model_id": "fake-model"},
    {"target_id": "REAR:overview"}, {"classification": "detail"}, {"section_offset_ms": float("nan")},
    {"region": {"x": .9, "y": .1, "w": .5, "h": .5}},
])
def test_rejects_wrong_shot_false_model_claims_and_invalid_image_metadata(change):
    with pytest.raises(HTTPException) as e: parse(metadata(**change))
    assert e.value.status_code == 422


def test_upload_photo_idempotency_ownership_and_private_download(monkeypatch):
    # Do not run video decoding or any model; this test checks the upload contract only.
    from fastapi import BackgroundTasks
    monkeypatch.setattr(BackgroundTasks, "add_task", lambda *args, **kwargs: None)
    client = TestClient(app)
    cid = "focus-" + uuid.uuid4().hex
    db.put("cases", cid, Case(case_id=cid, invite_code=cid, plate_declared_masked="MH ** 1234", vehicle_label="Test").model_dump(mode="json"))
    headers = {"Authorization": "Bearer " + auth.make_case_token(cid)}
    aid = client.post(f"/api/cases/{cid}/attempts", headers=headers).json()["attempt_id"]
    path = f"/api/attempts/{aid}/scans"; m = metadata(); request_id = str(uuid.uuid4())
    def send(meta, paired=False):
        return client.post(path, headers=headers, data={"shot_code": "FRONT", "request_id": request_id, "photo_metadata": json.dumps([meta]), "capture_hints": json.dumps({"captureProtocol": "paired-v2"} if paired else {})},
            files=[("video", ("clip.webm", b"synthetic video")), ("photos", (meta["capture_id"] + ".jpg", jpeg(), "image/jpeg"))])
    assert send(m, paired=True).status_code == 422  # new app cannot omit its close-up
    first = send(m); assert first.status_code == 202, first.text
    assert not first.json()["capture_photo_hints_trusted"] and not first.json()["view_verified"]
    assert "key" not in first.json()["capture_photos"][0]
    assert send(m).json()["job_id"] == first.json()["job_id"]
    assert send(m | {"trigger": "manual"}).status_code == 409
    photo_path = f"{path}/{first.json()['job_id']}/photos/{m['capture_id']}"
    assert client.get(photo_path, headers=headers).content == jpeg()
    assert client.get(photo_path, headers={"Authorization": "Bearer " + auth.make_case_token("another-case")}).status_code == 404
    assert client.get(photo_path).status_code in (401, 403)


def test_focus_mark_is_not_treated_as_a_calibrated_legacy_hold(monkeypatch):
    from app.checks import check_shot
    monkeypatch.setattr("app.checks.frame_metrics", lambda _: {"luma": .5, "sharpness": 100})
    mark = ShotMark(shot_code=ShotCode.FRONT, method="focus_assist", start_offset_ms=0, capture_offset_ms=800, frame_id="frame")
    check = check_shot(mark, jpeg(), None, "UNVERIFIED", [])
    assert "SHORT_HOLD" not in check["reasons"]
    assert "FOCUS_ASSIST_REVIEW_REQUIRED" in check["unverified"]


def test_close_then_overview_keep_separate_ids_offsets_and_bytes():
    close = metadata(target_id="FRONT:detail:0", classification="detail", purpose="detail", panel="FRONT_BUMPER", section_offset_ms=800)
    wide = metadata(section_offset_ms=2400)
    image = io.BytesIO(); Image.new("RGB", (64, 48), (80, 120, 160)).save(image, "JPEG")
    parsed = asyncio.run(read_photos(json.dumps([close, wide]), [
        UploadFile(io.BytesIO(image.getvalue()), filename=close["capture_id"] + ".jpg"),
        UploadFile(io.BytesIO(jpeg()), filename=wide["capture_id"] + ".jpg"),
    ], "FRONT"))
    assert [m["purpose"] for m, _, _ in parsed] == ["detail", "overview"]
    assert parsed[0][0]["capture_id"] != parsed[1][0]["capture_id"]
    assert parsed[0][0]["section_offset_ms"] < parsed[1][0]["section_offset_ms"]
    assert parsed[0][1] != parsed[1][1]


def test_same_image_cannot_complete_both_captures():
    close = metadata(target_id="FRONT:detail:0", classification="detail", purpose="detail", panel="FRONT_BUMPER")
    wide = metadata()
    with pytest.raises(HTTPException) as exc:
        asyncio.run(read_photos(json.dumps([close, wide]), [
            UploadFile(io.BytesIO(jpeg()), filename=close["capture_id"] + ".jpg"),
            UploadFile(io.BytesIO(jpeg()), filename=wide["capture_id"] + ".jpg"),
        ], "FRONT"))
    assert exc.value.status_code == 422


def test_paired_video_sampling_puts_actual_overview_before_closeups():
    from app.focus_photos import paired_sample_times
    photos = [{"purpose": "detail", "section_offset_ms": 800}, {"purpose": "overview", "section_offset_ms": 3000}]
    assert paired_sample_times(photos, 4000) == [2900, 3100, 700, 900]
    assert paired_sample_times([], 4000) is None
    assert paired_sample_times([photos[0], {"purpose": "overview", "section_offset_ms": float("nan")}], 4000) is None
    assert paired_sample_times([photos[0], {"purpose": "overview", "section_offset_ms": 5000}], 4000) is None


def test_screen_filling_capture_records_crop_and_rejects_out_of_bounds_crop():
    crop = {"x": .35, "y": 0, "w": .3, "h": 1}
    assert parse(metadata(video_source_crop=crop))[0][0]["video_source_crop"] == crop
    with pytest.raises(HTTPException):
        parse(metadata(video_source_crop={"x": .9, "y": 0, "w": .3, "h": 1}))


def test_paired_protocol_requires_close_and_context_for_identity_and_engine():
    from fastapi import HTTPException
    for code in ("CHASSIS_NUMBER", "ODOMETER", "ENGINE_BAY", "FRONT", "ROOF_AND_GLASS"):
        wide = metadata(requested_shot=code, target_id=code + ":overview")
        close = metadata(requested_shot=code, target_id=code + ":detail:0", classification="detail", purpose="detail")
        def parse(items):
            uploads = []
            for i, m in enumerate(items):
                data = io.BytesIO()
                Image.new("RGB", (64, 48), (20 + i * 40, 80, 100)).save(data, "JPEG")
                uploads.append(UploadFile(io.BytesIO(data.getvalue()), filename=m["capture_id"] + ".jpg"))
            return asyncio.run(read_photos(json.dumps(items), uploads, code, require_pair=True))
        for incomplete in ([], [wide], [close]):
            with pytest.raises(HTTPException) as caught:
                parse(incomplete)
            assert caught.value.status_code == 422
        parsed = parse([close, wide])
        assert [item[0]["purpose"] for item in parsed] == ["detail", "overview"]


def test_stored_close_and_wide_are_model_inputs_without_verified_video_timestamps(tmp_path, monkeypatch):
    import hashlib
    from app.focus_photos import model_photo_inputs
    class Storage:
        def path(self,key): return tmp_path/key
        def put(self,key,data):
            path=self.path(key); path.parent.mkdir(parents=True,exist_ok=True); path.write_bytes(data)
    storage=Storage(); photos=[]
    for i in range(2):
        key=f"private/photo{i}.jpg"; data=jpeg(); storage.put(key,data)
        photos.append({"key":key,"sha256":hashlib.sha256(data).hexdigest()})
    monkeypatch.setattr("app.checks.frame_metrics",lambda data:{"luma":.5,"sharpness":100})
    frames=model_photo_inputs({"job_id":"j","attempt_id":"a","shot_code":"LEFT_SIDE","capture_photos":photos},storage,6)
    assert len(frames)==2 and [f.frame_id for f in frames]==["j_6","j_7"]
    assert all(f.still_image and not f.timestamp_verified for f in frames)
    assert all(storage.path(f"section-scans/j/frame{i}.jpg").read_bytes()==jpeg() for i in (6,7))
    photos[0]["sha256"]="corrupt"
    assert len(model_photo_inputs({"job_id":"j","attempt_id":"a","shot_code":"LEFT_SIDE","capture_photos":photos},storage,6))==1


def test_manual_protocol_requires_exactly_one_manual_overview():
    m = metadata(trigger="manual")
    def send(values):
        return asyncio.run(read_photos(json.dumps(values), [UploadFile(io.BytesIO(jpeg()), filename=v["capture_id"] + ".jpg") for v in values], "FRONT", require_single=True))
    assert len(send([m])) == 1
    for invalid in ([], [m | {"trigger": "auto"}], [m | {"width":48,"height":64}], [m | {"purpose": "detail", "classification": "detail"}], [m, metadata(trigger="manual", target_id="FRONT:detail:0", classification="detail", purpose="detail")]):
        with pytest.raises(HTTPException):
            send(invalid)
