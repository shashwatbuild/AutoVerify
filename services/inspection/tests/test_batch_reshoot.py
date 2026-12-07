import hashlib
import io
import json
import time
import uuid
from PIL import Image
from fastapi import BackgroundTasks
from test_scan_jobs import setup, client
from test_focus_photos import metadata
from app.main import db


def pair(code):
    entries, files = [], []
    for kind, colour in (("detail", (40,90,140)), ("overview", (140,90,40))):
        m = metadata(requested_shot=code, target_id=code + (":detail:0" if kind == "detail" else ":overview"), purpose=kind, classification=kind)
        data = io.BytesIO(); Image.new("RGB",(64,48),colour).save(data,"JPEG")
        entries.append(m); files.append(("photos",(m["capture_id"]+".jpg",data.getvalue(),"image/jpeg")))
    return entries, files


def send(headers, aid, code, sid="", request=None):
    meta, files = pair(code)
    data = {"shot_code":code,"request_id":request or str(uuid.uuid4()),"defer_analysis":"true","reshoot_session":sid,"photo_metadata":json.dumps(meta)}
    return client.post(f"/api/attempts/{aid}/scans",headers=headers,data=data,files=[("video",("test.webm",b"test-video-"+code.encode()))]+files)


def prepare(monkeypatch):
    scheduled=[]
    monkeypatch.setattr(BackgroundTasks,"add_task",lambda self, fn, *args, **kw: scheduled.append(args))
    headers, aid = setup()
    attempt=db.get("attempts",aid); attempt["required_shots"]=["FRONT","LEFT_SIDE"]; db.put("attempts",aid,attempt)
    case=db.get("cases",attempt["case_id"]); case["declared"]={"plate_declared":"MH01AB1234"}; db.put("cases",case["case_id"],case)
    return headers, aid, scheduled


def test_uploads_wait_for_one_explicit_complete_batch_analysis(monkeypatch):
    h,aid,scheduled=prepare(monkeypatch); path=f"/api/attempts/{aid}/scans"
    first=send(h,aid,"FRONT"); assert first.status_code==202 and first.json()["status"]=="recorded"
    assert not scheduled
    bypass=client.post(path,headers=h,data={"shot_code":"LEFT_SIDE","request_id":str(uuid.uuid4())},files={"video":("v.webm",b"unbatched")})
    assert bypass.status_code==409 and not scheduled
    assert client.get(path,headers=h).json()[0]["status"]=="recorded" and not scheduled
    assert client.post(path+"/analyze",headers=h).status_code==409 and not scheduled
    assert client.post(f"/api/attempts/{aid}/reshoots/FRONT",headers=h).status_code==409
    second=send(h,aid,"LEFT_SIDE"); assert second.status_code==202 and not scheduled
    other,_=setup(); assert client.post(path+"/analyze",headers=other).status_code==404
    result=client.post(path+"/analyze",headers=h)
    assert result.status_code==202 and len(scheduled)==2
    assert all(j["status"]=="queued" for j in result.json())


def test_only_failed_view_accepts_fresh_plate_bound_single_use_retake(monkeypatch):
    h,aid,_=prepare(monkeypatch)
    front=send(h,aid,"FRONT").json(); left=send(h,aid,"LEFT_SIDE").json()
    client.post(f"/api/attempts/{aid}/scans/analyze",headers=h)
    for job,status in ((front,"complete"),(left,"retake")):
        saved=db.get("scan_jobs",job["job_id"]); saved.update(status=status); db.put("scan_jobs",job["job_id"],saved)
    base=f"/api/attempts/{aid}/reshoots"
    assert client.post(base+"/FRONT",headers=h).status_code==409
    auth=client.post(base+"/LEFT_SIDE",headers=h); assert auth.status_code==200
    sid=auth.json()["session_id"]
    assert send(h,aid,"LEFT_SIDE",sid).status_code==409  # no plate receipt
    _,files=pair("FRONT"); image=files[0][1]
    monkeypatch.setattr("app.identity_ocr.read_plate",lambda data:{"readable":False})
    assert client.post(base+f"/{sid}/plate",headers=h,files={"image":image}).status_code==422
    monkeypatch.setattr("app.identity_ocr.read_plate",lambda data:{"readable":True,"text":"MH01AB9999"})
    assert client.post(base+f"/{sid}/plate",headers=h,files={"image":image}).status_code==409
    monkeypatch.setattr("app.identity_ocr.read_plate",lambda data:{"readable":True,"text":"MH 01 AB 1234"})
    matched=client.post(base+f"/{sid}/plate",headers=h,files={"image":image})
    assert matched.status_code==200 and matched.json()["side_verified"] is False
    other,_=setup(); assert client.post(base+f"/{sid}/plate",headers=other,files={"image":image}).status_code==404
    # A passed view cannot be changed through direct upload either.
    assert send(h,aid,"FRONT",sid).status_code==409
    new=send(h,aid,"LEFT_SIDE",sid); assert new.status_code==202 and new.json()["status"]=="recorded"
    assert db.get("reshoot_sessions",sid)["used"] is True
    assert send(h,aid,"LEFT_SIDE",sid).status_code==409
    assert db.get("scan_jobs",left["job_id"])["status"]=="retake"  # original evidence retained
    result=client.post(f"/api/attempts/{aid}/scans/analyze",headers=h).json()
    assert {j["shot_code"]:j["status"] for j in result}=={"FRONT":"complete","LEFT_SIDE":"queued"}
    assert len([j for j in db.list("scan_jobs") if j["attempt_id"]==aid])==3


def test_receipts_expire_and_cannot_cross_view_or_attempt():
    import pytest
    from fastapi import HTTPException
    from app.reshoot_guard import require_receipt
    receipt={"attempt_id":"a","shot_code":"LEFT_SIDE","expires":time.time()+60,"plate_verified":True,"used":False}
    for attempt,code,change in (("b","LEFT_SIDE",{}),("a","RIGHT_SIDE",{}),("a","LEFT_SIDE",{"used":True}),("a","LEFT_SIDE",{"expires":0}),("a","LEFT_SIDE",{"plate_verified":False})):
        with pytest.raises(HTTPException): require_receipt(receipt|change,attempt,code,time.time())


def test_batch_button_sends_both_saved_jpegs_to_local_model(clip, monkeypatch):
    from app.schemas import PanelPilotAnalysis
    from app.vision import panelpilot
    monkeypatch.setattr("app.checks.frame_metrics",lambda data:{"luma":.5,"sharpness":100})
    monkeypatch.setattr("app.fraud.moire_score",lambda data:0)
    monkeypatch.setattr("app.fraud.screen_edge",lambda data:False)
    seen=[]
    def model(frames, checks):
        seen.append(frames)
        stills=[f for f in frames if f.still_image]
        assert len(stills)==2 and all(not f.timestamp_verified for f in stills)
        assert len([f for f in frames if f.timestamp_verified])==4
        return PanelPilotAnalysis(model_id="test",status="complete",frames_analyzed=len(frames))
    monkeypatch.setattr(panelpilot,"analyze",model)
    h,aid=setup(); attempt=db.get("attempts",aid); attempt["required_shots"]=["LEFT_SIDE"]; db.put("attempts",aid,attempt)
    meta,files=pair("LEFT_SIDE")
    uploaded=client.post(f"/api/attempts/{aid}/scans",headers=h,data={"shot_code":"LEFT_SIDE","request_id":str(uuid.uuid4()),"defer_analysis":"true","photo_metadata":json.dumps(meta)},files=[("video",("clip.mp4",clip.read_bytes()))]+files)
    assert uploaded.status_code==202 and uploaded.json()["status"]=="recorded" and not seen
    analyzed=client.post(f"/api/attempts/{aid}/scans/analyze",headers=h)
    assert analyzed.status_code==202 and len(seen)==1
    result=client.get(f"/api/attempts/{aid}/scans",headers=h).json()[0]
    assert result["status"]=="complete" and result["photo_model_input_count"]==2
