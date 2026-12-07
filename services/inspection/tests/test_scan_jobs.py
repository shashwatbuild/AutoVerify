import uuid
import json
from fastapi.testclient import TestClient
from app.main import app, db
from app.schemas import Case, PanelPilotAnalysis
from app import auth
from app.vision import panelpilot

client = TestClient(app)


def setup():
    cid = 'scan-' + uuid.uuid4().hex[:12]
    db.put('cases', cid, Case(case_id=cid, invite_code=cid, plate_declared_masked='MH ** 1234', vehicle_label='Test car').model_dump(mode='json'))
    h = {'Authorization': 'Bearer ' + auth.make_case_token(cid)}
    aid = client.post(f'/api/cases/{cid}/attempts', headers=h).json()['attempt_id']
    return h, aid


def test_ownership_validation_and_idempotency():
    h, aid = setup(); other, _ = setup(); path = f'/api/attempts/{aid}/scans'
    assert client.get(path, headers=other).status_code == 404
    assert client.get(path).status_code in (401, 403)
    assert client.post(path, headers=h, data={'shot_code': 'INVALID', 'request_id': str(uuid.uuid4())}, files={'video': ('x', b'x')}).status_code == 422
    req = {'shot_code': 'LEFT_SIDE', 'request_id': str(uuid.uuid4())}
    r = client.post(path, headers=h, data=req, files={'video': ('x', b'invalid')})
    assert r.status_code == 202
    jid = r.json()['job_id']; jobs = client.get(path, headers=h).json()
    assert jobs[0]['status'] in ('error', 'retake')
    assert 'key' not in jobs[0] and 'case_id' not in jobs[0]
    again = client.post(path, headers=h, data=req, files={'video': ('x', b'invalid')})
    assert again.json()['job_id'] == jid and len(client.get(path, headers=h).json()) == 1
    assert client.post(path, headers=h, data=req, files={'video': ('x', b'different')}).status_code == 409
    assert client.post(path + '/' + jid + '/retry', headers=other).status_code == 404


def test_decoded_video_runs_model_and_retakes_stay_separate(clip, monkeypatch, tmp_path):
    import subprocess
    from app.media import FFMPEG
    short = tmp_path / 'short.mp4'
    subprocess.run([FFMPEG, '-v', 'error', '-i', str(clip), '-t', '5', '-c', 'copy', str(short)], check=True)
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda data: 0.0)      # the synthetic test clip is not a screen recording
    monkeypatch.setattr('app.fraud.screen_edge', lambda data: False)
    calls = []
    def model(frames, checks):
        calls.append(frames)
        assert len(frames) == 6 and all(f.timestamp_verified for f in frames)
        return PanelPilotAnalysis(model_id='test', status='complete', frames_analyzed=6)
    monkeypatch.setattr(panelpilot, 'analyze', model)
    h, aid = setup(); path = f'/api/attempts/{aid}/scans'
    def send(hints=None):
        return client.post(path, headers=h, data={'shot_code': 'LEFT_SIDE', 'request_id': str(uuid.uuid4()), 'capture_hints': json.dumps(hints or {})}, files={'video': ('scan.mp4', short.read_bytes())})
    first = send({'routeStatus': 'unavailable', 'routeSensorGaps': 1}); assert first.status_code == 202
    result = client.get(path, headers=h).json()[0]
    assert result['status'] == 'complete' and result['ai_status'] == 'complete' and len(calls) == 1
    assert result['route_hints_trusted'] is False and result['direction_status'] == 'review_required'
    assert result['route_monitoring']['routeStatus'] == 'unavailable'
    assert any(issue['code'] == 'ROUTE_UNVERIFIED' for issue in result['issues'])
    second = send({'routeStatus': 'monitored', 'routeClosure': 'heading_return_observed'})
    observed = client.get(path, headers=h).json()
    assert all(j['direction_status'] == 'review_required' for j in observed)
    assert second.json()['job_id'] != first.json()['job_id']
    assert len(client.get(path, headers=h).json()) == 2


def test_targeted_reshoot_rejects_other_sections():
    h, aid = setup()
    a = db.get('attempts', aid); a['required_shots'] = ['REAR']; db.put('attempts', aid, a)
    assert client.post(f'/api/attempts/{aid}/scans', headers=h, data={'shot_code': 'FRONT', 'request_id': str(uuid.uuid4())}, files={'video': ('x', b'x')}).status_code == 422


def test_finished_attempt_rejects_new_uploads():
    h, aid = setup()
    a = db.get('attempts', aid); a['state'] = 'ANALYZING'; db.put('attempts', aid, a)
    assert client.post(f'/api/attempts/{aid}/scans', headers=h, data={'shot_code': 'REAR', 'request_id': str(uuid.uuid4())}, files={'video': ('x', b'x')}).status_code == 409


def test_unavailable_ai_can_retry_saved_upload_without_claiming_clean(clip, monkeypatch, tmp_path):
    import subprocess
    from app.media import FFMPEG
    short = tmp_path / 'short.mp4'
    subprocess.run([FFMPEG, '-v', 'error', '-i', str(clip), '-t', '5', '-c', 'copy', str(short)], check=True)
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda data: 0.0)
    monkeypatch.setattr('app.fraud.screen_edge', lambda data: False)
    monkeypatch.setattr(panelpilot, 'analyze', lambda *args: None)
    h, aid = setup(); path = f'/api/attempts/{aid}/scans'
    r = client.post(path, headers=h, data={'shot_code': 'LEFT_SIDE', 'request_id': str(uuid.uuid4())}, files={'video': ('scan.mp4', short.read_bytes())})
    result = client.get(path, headers=h).json()[0]
    assert result['status'] == 'complete' and result['ai_status'] == 'unavailable'
    monkeypatch.setattr(panelpilot, 'analyze', lambda *args: PanelPilotAnalysis(model_id='test', status='complete', frames_analyzed=6))
    assert client.post(path + '/' + r.json()['job_id'] + '/retry', headers=h).status_code == 202
    assert client.get(path, headers=h).json()[0]['ai_status'] == 'complete'
    # A new bad capture receives a retake, separate from the previous good result.
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .01, 'sharpness': 100})
    r2 = client.post(path, headers=h, data={'shot_code': 'LEFT_SIDE', 'request_id': str(uuid.uuid4())}, files={'video': ('scan.mp4', short.read_bytes())})
    result = next(j for j in client.get(path, headers=h).json() if j['job_id'] == r2.json()['job_id'])
    assert result['status'] == 'retake' and result['issues'][0]['code'] == 'DARK'


def test_preview_session_is_isolated_and_cannot_finalize(monkeypatch):
    monkeypatch.setattr('app.insurer.demo_mode', lambda: False)
    assert client.post('/api/demo/scan-session').status_code == 404
    monkeypatch.setattr('app.insurer.demo_mode', lambda: True)
    first = client.post('/api/demo/scan-session'); second = client.post('/api/demo/scan-session')
    assert first.status_code == second.status_code == 200
    s = first.json(); assert s['preview_only'] is True and s['attempt_id'] != second.json()['attempt_id']
    h = {'Authorization': 'Bearer ' + s['token']}
    assert client.get(f"/api/attempts/{s['attempt_id']}/scans", headers=h).status_code == 200
    assert client.get(f"/api/attempts/{second.json()['attempt_id']}/scans", headers=h).status_code == 404
    result = client.post(f"/api/attempts/{s['attempt_id']}/finalize", headers=h, data={'manifest': '{}'})
    assert result.status_code == 409 and 'Camera tests' in result.json()['detail']


def test_picture_of_a_screen_is_not_marked_complete(clip, monkeypatch, tmp_path):
    import subprocess, time
    from app.media import FFMPEG
    short = tmp_path / 'screen.mp4'
    subprocess.run([FFMPEG, '-v', 'error', '-i', str(clip), '-t', '5', '-c', 'copy', str(short)], check=True)
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda data: 1.0)
    monkeypatch.setattr('app.fraud.screen_edge', lambda data: True)
    ran = []
    monkeypatch.setattr(panelpilot, 'analyze', lambda frames, checks: ran.append(1))
    h, aid = setup(); path = f'/api/attempts/{aid}/scans'
    r = client.post(path, headers=h, data={'shot_code': 'LEFT_SIDE', 'request_id': str(uuid.uuid4())}, files={'video': ('scan.mp4', short.read_bytes())})
    assert r.status_code == 202
    for _ in range(100):
        job = client.get(path, headers=h).json()[0]
        if job['status'] not in ('queued', 'analyzing'):
            break
        time.sleep(0.1)
    assert job['status'] == 'retake' and job['issues'][0]['code'] == 'NOT_LIVE' and not ran
    assert 'screen' not in str(job).lower().replace('could not verify', '')   # the customer is never told why


def test_findings_say_where_and_the_customer_can_fetch_only_their_own_frame(clip, monkeypatch, tmp_path):
    import subprocess, time
    from app.media import FFMPEG
    from app.schemas import BBox, EvidenceRef, PanelPilotDetection, ShotCode
    short = tmp_path / 'where.mp4'
    subprocess.run([FFMPEG, '-v', 'error', '-i', str(clip), '-t', '5', '-c', 'copy', str(short)], check=True)
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda data: 0.0)
    monkeypatch.setattr('app.fraud.screen_edge', lambda data: False)
    def model(frames, checks):
        f = frames[1]
        d = PanelPilotDetection(damage_type='scratch', confidence=0.6, evidence=EvidenceRef(
            attempt_id=f.attempt_id, media_id=f.media_id, shot_code=ShotCode.LEFT_SIDE, timestamp_ms=f.timestamp_ms, frame_id=f.frame_id,
            timestamp_verified=True, bbox=BBox(x=0.2, y=0.3, w=0.1, h=0.05)))
        return PanelPilotAnalysis(model_id='test', status='complete', frames_analyzed=6, detections=[d])
    monkeypatch.setattr(panelpilot, 'analyze', model)
    h, aid = setup(); other, _ = setup(); path = f'/api/attempts/{aid}/scans'
    client.post(path, headers=h, data={'shot_code': 'LEFT_SIDE', 'request_id': str(uuid.uuid4())}, files={'video': ('scan.mp4', short.read_bytes())})
    for _ in range(100):
        job = client.get(path, headers=h).json()[0]
        if job['status'] not in ('queued', 'analyzing'):
            break
        time.sleep(0.1)
    assert job['status'] == 'complete' and job['frames'] == [0, 1, 2, 3, 4, 5]
    f = job['findings'][0]
    assert f['label'] == 'scratch' and f['frame'] == 1 and f['bbox'] == {'x': 0.2, 'y': 0.3, 'w': 0.1, 'h': 0.05}
    ok = client.get(f"{path}/{job['job_id']}/frame/1", headers=h)
    assert ok.status_code == 200 and ok.headers['content-type'] == 'image/jpeg' and ok.content[:2] == b'\xff\xd8'
    assert client.get(f"{path}/{job['job_id']}/frame/1", headers=other).status_code == 404
    assert client.get(f"{path}/{job['job_id']}/frame/9", headers=h).status_code == 404


def test_live_chassis_reading_is_kept_for_a_person_and_never_told_to_the_customer(monkeypatch):
    import io
    from PIL import Image
    from app import identity_ocr
    cid = 'chs-' + uuid.uuid4().hex[:12]
    db.put('cases', cid, Case(case_id=cid, invite_code=cid, plate_declared_masked='MH ** 1234', vehicle_label='Test car', declared={'chassis_last6': '817621'}).model_dump(mode='json'))
    h = {'Authorization': 'Bearer ' + auth.make_case_token(cid)}
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr(identity_ocr, 'read_chassis_last6', lambda data: {'readable': True, 'text': '123456', 'full_text': 'MA3ABC123456'})
    b = io.BytesIO(); Image.new('RGB', (64, 64), 'white').save(b, 'JPEG')
    r = client.post(f'/api/cases/{cid}/check-photo', headers=h, data={'shot_code': 'CHASSIS_NUMBER'}, files={'image': ('f.jpg', b.getvalue(), 'image/jpeg')})
    assert r.status_code == 200 and r.json()['ok'] is True and 'match' not in str(r.json()).lower()
    kept = db.get('chassis_live_reads', cid)
    assert kept['reads'][0]['read_last6'] == '123456' and kept['reads'][0]['matches_declared'] is False


def test_opposite_view_rejects_same_video_bytes_and_bad_hints():
    h, aid = setup(); path = f"/api/attempts/{aid}/scans"
    def send(code, data=b"same-recording", hints="{}"):
        return client.post(path, headers=h, data={"shot_code": code, "request_id": str(uuid.uuid4()), "capture_hints": hints}, files={"video": ("scan.mp4", data)})
    assert send("LEFT_SIDE").status_code == 202
    result = send("RIGHT_SIDE")
    assert result.status_code == 422 and "opposite" in result.json()["detail"]
    assert send("RIGHT_SIDE", b"new-recording", "[]").status_code == 422
    assert send("RIGHT_SIDE", b"new-recording", '{"sideCheck":"uncertain","heading":null}').json()["direction_status"] == "review_required"


def test_long_manual_clip_samples_both_capture_passes(clip, monkeypatch):
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda data: 0.0)
    monkeypatch.setattr('app.fraud.screen_edge', lambda data: False)
    stamps = []
    def model(frames, checks):
        stamps.extend(f.timestamp_ms for f in frames)
        return PanelPilotAnalysis(model_id='test', status='complete', frames_analyzed=len(frames))
    monkeypatch.setattr(panelpilot, 'analyze', model)
    h, aid = setup(); path = f"/api/attempts/{aid}/scans"
    r = client.post(path, headers=h, data={"shot_code": "LEFT_SIDE", "request_id": str(uuid.uuid4()), "capture_hints": '{"detailAtMs":20000,"heading":30,"sideCheck":"uncertain"}'}, files={"video": ("scan.mp4", clip.read_bytes())})
    assert r.status_code == 202
    job = client.get(path, headers=h).json()[0]
    assert job['status'] == 'complete' and job['frames_analyzed'] == 6
    assert len([t for t in stamps if t < 20000]) == 3
    assert len([t for t in stamps if t > 20000]) == 3
    stored = db.get('scan_jobs', job['job_id'])
    assert stored['capture_hints_trusted'] is False


def test_decoded_opposite_scene_plus_heading_requests_retake(clip, monkeypatch):
    import json
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda data: 0.0)
    monkeypatch.setattr('app.fraud.screen_edge', lambda data: False)
    monkeypatch.setattr('app.scan_jobs.dhash', lambda data: 123)
    monkeypatch.setattr(panelpilot, 'analyze', lambda frames, checks: PanelPilotAnalysis(model_id='test', status='complete', frames_analyzed=len(frames)))
    h, aid = setup(); path = f"/api/attempts/{aid}/scans"
    for code, heading, tail in [('LEFT_SIDE', 10, b''), ('RIGHT_SIDE', 15, b'new-container-tail')]:
        r = client.post(path, headers=h, data={'shot_code': code, 'request_id': str(uuid.uuid4()), 'capture_hints': json.dumps({'heading': heading})}, files={'video': ('scan.mp4', clip.read_bytes() + tail)})
        assert r.status_code == 202
    jobs = client.get(path, headers=h).json()
    opposite = next(j for j in jobs if j['shot_code'] == 'RIGHT_SIDE')
    assert opposite['status'] == 'retake'
    assert opposite['issues'][0]['code'] == 'REPEATED_SIDE'
    assert opposite['direction_status'] == 'retake'


def test_return_wide_sampling_never_marks_client_hints_verified(clip, monkeypatch):
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda data: 0.0)
    monkeypatch.setattr('app.fraud.screen_edge', lambda data: False)
    stamps = []
    def model(frames, checks):
        stamps.extend(f.timestamp_ms for f in frames)
        return PanelPilotAnalysis(model_id='test', status='complete', frames_analyzed=len(frames))
    monkeypatch.setattr(panelpilot, 'analyze', model)
    h, aid = setup(); path = f"/api/attempts/{aid}/scans"
    client.post(path, headers=h, data={'shot_code': 'LEFT_SIDE', 'request_id': str(uuid.uuid4()), 'capture_hints': '{"detailAtMs":20000,"returnWideAtMs":45000,"sideCheck":"clear","wideConfirmation":"consistent"}'}, files={'video': ('scan.mp4', clip.read_bytes())})
    job = client.get(path, headers=h).json()[0]
    assert job['status'] == 'complete' and job['direction_status'] == 'review_required'
    assert len(stamps) == 6 and stamps[-1] > 45000
    assert all(20000 < t < 45000 for t in stamps[3:5])


def test_manual_photo_batch_runs_model_on_clicked_image_only_and_flags_low_confidence(clip, monkeypatch, tmp_path):
    import io, subprocess
    from PIL import Image
    from app.media import FFMPEG
    from app.schemas import BBox, EvidenceRef, PanelPilotDetection
    short = tmp_path / 'manual.mp4'
    subprocess.run([FFMPEG, '-v', 'error', '-i', str(clip), '-t', '1', '-c', 'copy', str(short)], check=True)
    monkeypatch.setattr('app.checks.frame_metrics', lambda _: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda _: 0.)
    monkeypatch.setattr('app.fraud.screen_edge', lambda _: False)
    b = io.BytesIO(); Image.new('RGB', (64, 48), (120, 140, 160)).save(b, 'JPEG'); photo = b.getvalue()
    capture_id = str(uuid.uuid4())
    metadata = dict(capture_id=capture_id, requested_shot='LEFT_SIDE', target_id='LEFT_SIDE:overview', classification='overview', purpose='overview', panel=None,
        captured_at='2026-11-15T10:00:00Z', video_offset_ms=500, section_offset_ms=500, width=64, height=48,
        quality={'luma':.5,'sharp':100,'glare':0,'clipped':0,'dark':0,'flow':.01}, quality_passed=True,
        verification_method='user_confirmed', heuristic_view_match=None, trigger='manual', source='video_frame',
        region={'x':0,'y':0,'w':1,'h':1}, replaces_capture_id=None, model_id=None)
    seen = []
    def model(frames, checks):
        seen.extend(frames)
        assert len(frames) == 1 and frames[0].jpeg_or_png == photo and frames[0].capture_id == capture_id
        f = frames[0]
        detection = PanelPilotDetection(damage_type='dent', confidence=.8999, evidence=EvidenceRef(
            attempt_id=f.attempt_id, media_id=f.media_id, shot_code=f.shot_code, frame_id=f.frame_id, timestamp_ms=0, timestamp_verified=False,
            bbox=BBox(x=.2,y=.2,w=.1,h=.1)))
        return PanelPilotAnalysis(model_id='test-manual', status='complete', frames_analyzed=1, detections=[detection],
            frame_outcomes=[{'source':'photo','frame_id':f.frame_id,'capture_id':capture_id,'capture_type':'full_view','status':'analysed'}])
    monkeypatch.setattr(panelpilot, 'analyze', model)
    h, aid = setup(); path = f'/api/attempts/{aid}/scans'
    attempt = db.get('attempts', aid); attempt['required_shots'] = ['LEFT_SIDE']; db.put('attempts', aid, attempt)
    response = client.post(path, headers=h, data={'shot_code':'LEFT_SIDE','request_id':str(uuid.uuid4()),'defer_analysis':'true',
        'photo_metadata':json.dumps([metadata]),'capture_hints':json.dumps({'captureProtocol':'manual-single-v1'})},
        files=[('video',('scan.mp4',short.read_bytes())),('photos',(capture_id+'.jpg',photo,'image/jpeg'))])
    assert response.status_code == 202, response.text
    assert not seen and response.json()['status'] == 'recorded'
    other_meta = metadata | {'capture_id':str(uuid.uuid4()),'requested_shot':'REAR','target_id':'REAR:overview'}
    attempt['required_shots'] = ['LEFT_SIDE','REAR']; db.put('attempts', aid, attempt)
    reused = client.post(path,headers=h,data={'shot_code':'REAR','request_id':str(uuid.uuid4()),'defer_analysis':'true',
        'photo_metadata':json.dumps([other_meta]),'capture_hints':'{"captureProtocol":"manual-single-v1"}'},
        files=[('video',('scan.mp4',b'different-video')),('photos',(other_meta['capture_id']+'.jpg',photo,'image/jpeg'))])
    assert reused.status_code == 422 and 'already used' in reused.json()['detail']
    attempt['required_shots'] = ['LEFT_SIDE']; db.put('attempts', aid, attempt)
    response = client.post(path+'/analyze',headers=h)
    assert response.status_code == 202, response.text
    job = client.get(path,headers=h).json()[0]
    assert job['status'] == 'complete' and job['photo_model_input_count'] == 1 and len(seen) == 1
    assert job['frames'] == [6] and job['low_confidence_findings'] == 1
    assert job['findings'][0]['needs_review'] and job['human_review_threshold'] == .9
    assert job['assessment_status'] == 'HUMAN_REVIEW_REQUIRED' and not job['damage_clearance']
    assert client.get(path+'/'+job['job_id']+'/frame/6',headers=h).content == photo


def test_demo_exterior_model_test_skips_four_supporting_views(monkeypatch):
    monkeypatch.setattr('app.insurer.demo_mode',lambda:True)
    response=client.post('/api/demo/scan-session?exterior_only=true')
    assert response.status_code == 200
    session=response.json()
    assert session['preview_only'] and session['model_test']
    assert len(session['required_shots']) == 8
    assert not {'CHASSIS_NUMBER','ODOMETER','ENGINE_BAY','ROOF_AND_GLASS'} & set(session['required_shots'])
    assert {'FRONT','REAR','LEFT_SIDE','RIGHT_SIDE'} <= set(session['required_shots'])
    normal=client.post('/api/demo/scan-session').json()
    assert len(normal['required_shots']) == 12 and not normal['model_test']
    monkeypatch.setattr('app.insurer.demo_mode',lambda:False)
    assert client.post('/api/demo/scan-session?exterior_only=true').status_code == 404


def test_manual_photo_accepts_portrait_and_landscape_and_keeps_the_stored_original(tmp_path):
    """Both orientations are accepted; the stored file is the uploaded file byte for byte (no crop, no resize)."""
    import hashlib, io
    from PIL import Image
    for size in ((64, 48), (48, 64), (60, 60)):
        h, aid = setup(); path = f'/api/attempts/{aid}/scans'
        attempt = db.get('attempts', aid); attempt['required_shots'] = ['LEFT_SIDE']; db.put('attempts', aid, attempt)
        b = io.BytesIO(); Image.new('RGB', size, (120, 140, 160)).save(b, 'JPEG'); photo = b.getvalue(); cid = str(uuid.uuid4())
        meta = dict(capture_id=cid, requested_shot='LEFT_SIDE', target_id='LEFT_SIDE:overview', classification='overview', purpose='overview', panel=None, captured_at='2026-11-15T10:00:00Z',
            video_offset_ms=500, section_offset_ms=500, width=size[0], height=size[1], quality={'luma': .5, 'sharp': 100, 'glare': 0, 'clipped': 0, 'dark': 0, 'flow': .01}, quality_passed=True,
            verification_method='user_confirmed', heuristic_view_match=None, trigger='manual', source='image_capture', region={'x': .1, 'y': .2, 'w': .8, 'h': .5}, video_source_crop={'x': 0, 'y': 0, 'w': 1, 'h': 1},
            replaces_capture_id=None, model_id=None)
        r = client.post(path, headers=h, data={'shot_code': 'LEFT_SIDE', 'request_id': str(uuid.uuid4()), 'defer_analysis': 'true', 'photo_metadata': json.dumps([meta]), 'capture_hints': json.dumps({'captureProtocol': 'manual-single-v1'})},
                        files=[('video', ('scan.mp4', b'v' * 2048)), ('photos', (cid + '.jpg', photo, 'image/jpeg'))])
        assert r.status_code == 202, (size, r.text)
        job = db.get('scan_jobs', r.json()['job_id'])
        stored = open(__import__('app.main', fromlist=['storage']).storage.path(job['capture_photos'][0]['key']), 'rb').read()
        assert hashlib.sha256(stored).hexdigest() == hashlib.sha256(photo).hexdigest()
        assert Image.open(io.BytesIO(stored)).size == size


def test_chassis_photo_number_is_read_stored_and_shown_to_the_reviewer_next_to_the_declared_one(monkeypatch):
    """The number OCR read from the chassis photo travels with the analysis. A reviewer sees it, the declared last six and whether they match: advisory only."""
    import io
    from PIL import Image
    from app import identity_ocr
    seen = []
    def fake_read(data):
        seen.append(len(data))
        return {'readable': True, 'text': '817621', 'full_text': 'MA3EWB81S00817621', 'confidence': 0.97, 'sharpness': 300, 'candidates': [{'text': 'MA3EWB81S00817621', 'confidence': 0.97}]}
    monkeypatch.setattr(identity_ocr, 'read_chassis_last6', fake_read)
    monkeypatch.setattr('app.checks.frame_metrics', lambda data: {'luma': .5, 'sharpness': 100, 'width': 640, 'height': 480})
    monkeypatch.setattr('app.fraud.moire_score', lambda data: 0.0); monkeypatch.setattr('app.fraud.screen_edge', lambda data: False)
    h, aid = setup(); path = f'/api/attempts/{aid}/scans'
    attempt = db.get('attempts', aid); attempt['required_shots'] = ['CHASSIS_NUMBER']; db.put('attempts', aid, attempt)
    case = db.get('cases', attempt['case_id']); case['declared'] = {'chassis_last6': '817621'}; db.put('cases', attempt['case_id'], case)
    b = io.BytesIO(); Image.new('RGB', (640, 480), (120, 140, 160)).save(b, 'JPEG'); photo = b.getvalue(); cid = str(uuid.uuid4())
    meta = dict(capture_id=cid, requested_shot='CHASSIS_NUMBER', target_id='CHASSIS_NUMBER:overview', classification='overview', purpose='overview', panel=None, captured_at='2026-11-15T10:00:00Z',
        video_offset_ms=500, section_offset_ms=500, width=640, height=480, quality={'luma': .5, 'sharp': 100, 'glare': 0, 'clipped': 0, 'dark': 0, 'flow': .01}, quality_passed=True,
        verification_method='user_confirmed', heuristic_view_match=None, trigger='manual', source='image_capture', region={'x': 0, 'y': 0, 'w': 1, 'h': 1}, replaces_capture_id=None, model_id=None)
    import subprocess
    from app.media import FFMPEG
    clip = io.BytesIO()
    video = subprocess.run([FFMPEG, '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:size=320x240:rate=5:d=3', '-pix_fmt', 'yuv420p', '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov', '-'], capture_output=True).stdout
    r = client.post(path, headers=h, data={'shot_code': 'CHASSIS_NUMBER', 'request_id': str(uuid.uuid4()), 'defer_analysis': 'true', 'photo_metadata': json.dumps([meta]), 'capture_hints': json.dumps({'captureProtocol': 'manual-single-v1'})},
                    files=[('video', ('scan.mp4', video)), ('photos', (cid + '.jpg', photo, 'image/jpeg'))])
    assert r.status_code == 202, r.text
    client.post(path + '/analyze', headers=h)
    job = client.get(path, headers=h).json()[0]
    assert job['status'] == 'complete', job['issues']
    read = job['identity_reads'][0]
    assert read['capture_id'] == cid and read['kind'] == 'chassis' and read['text'] == '817621' and read['full_text'] == 'MA3EWB81S00817621' and read['readable'] is True
    REV = {'Authorization': 'Bearer test-reviewer-token-not-real'}
    a = client.get(f'/api/review/attempts/{aid}', headers=REV).json()
    mine = next(j for j in a['manual_photo_results'] if j['shot_code'] == 'CHASSIS_NUMBER')
    assert mine['declared_chassis_last6'] == '817621' and mine['identity_reads'][0]['matches_declared'] == 'MATCH' and mine['identity_reads'][0]['text'] == '817621'
    case['declared'] = {'chassis_last6': '999999'}; db.put('cases', attempt['case_id'], case)
    a = client.get(f'/api/review/attempts/{aid}', headers=REV).json()
    assert next(j for j in a['manual_photo_results'] if j['shot_code'] == 'CHASSIS_NUMBER')['identity_reads'][0]['matches_declared'] == 'DIFFER'
