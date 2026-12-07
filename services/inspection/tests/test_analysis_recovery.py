import uuid
from app.main import db, storage, _run_analysis_job
from app import pipeline
from app.schemas import Attempt, Case, CaseState, CaptureManifest


def setup():
    cid = 'recovery-' + uuid.uuid4().hex[:10]; aid = 'a-' + uuid.uuid4().hex[:10]
    case = Case(case_id=cid, invite_code=cid, plate_declared_masked='MH ** 1234', vehicle_label='Test',
                state=CaseState.ANALYZING, attempts=[aid], declared={'plate_declared': 'MH01AB1234', 'chassis_last6': '123456'})
    attempt = Attempt(attempt_id=aid, case_id=cid, state=CaseState.ANALYZING, recording_media_id='m-' + aid,
        manifest=CaptureManifest(case_id=cid, attempt_id=aid, nonce='n', mime_type='video/mp4', recording_duration_ms=10000, marks=[]))
    db.put('cases', cid, case.model_dump(mode='json')); db.put('attempts', aid, attempt.model_dump(mode='json'))
    db.put('media', attempt.recording_media_id, {'storage_key': aid + '/video', 'sha256': 'test'})
    storage.put(aid + '/video', b'synthetic')
    return cid, aid


def test_exhausted_processing_routes_to_technical_review_not_customer_failure():
    cid, aid = setup()
    db.put('analysis_jobs', aid, {'attempt_id': aid, 'status': 'running', 'runs': 3, 'lease_until': 0})
    _run_analysis_job(aid)
    attempt = db.get('attempts', aid)
    assert attempt['state'] == 'REVIEW_PENDING' and attempt['decision']['workflow'] == 'TECHNICAL_REVIEW'
    assert attempt['decision']['recommendation'] is None and attempt['number'] == 1


def test_stale_analysis_cannot_overwrite_a_new_attempt_or_send_messages(monkeypatch):
    cid, aid = setup()
    db.put('attempts', 'new-attempt', Attempt(attempt_id='new-attempt', case_id=cid).model_dump(mode='json'))
    case = db.get('cases', cid); case.update(attempts=['new-attempt'], state='CAPTURING'); db.put('cases', cid, case)
    monkeypatch.setattr(pipeline, 'verify_media', lambda *a: None)
    monkeypatch.setattr(pipeline, 'make_playback_derivative', lambda *a: None)
    monkeypatch.setattr(pipeline, '_identity_reads', lambda *a: None)
    monkeypatch.setattr(pipeline, 'vision_frames', lambda *a: [])
    monkeypatch.setattr(pipeline, 'run_vision', lambda *a: ([], {}, 'fixture', '', [], 'FIXTURE'))
    monkeypatch.setattr(pipeline, 'run_shot_checks', lambda *a: None)
    monkeypatch.setattr(pipeline, 'compute_fraud', lambda *a: ([], None))
    monkeypatch.setattr(pipeline.panelpilot, 'analyze', lambda *a: None)
    pipeline.process_attempt(aid, db, storage, lambda _: {'plate_declared': 'MH01AB1234', 'chassis_last6': '123456'})
    assert db.get('cases', cid)['state'] == 'CAPTURING'
    assert not [m for m in db.list('outbox') if m['case_id'] == cid]
    assert db.get('attempts', aid)['audit'][-1]['event'] == 'STALE_ANALYSIS_NOT_PUBLISHED'


def test_reviewer_replacement_after_technical_failure_preserves_customer_attempt_count():
    from fastapi.testclient import TestClient
    from app.main import app
    from app import auth
    cid, aid = setup()
    db.put('analysis_jobs', aid, {'attempt_id': aid, 'status': 'running', 'runs': 3, 'lease_until': 0})
    _run_analysis_job(aid)
    client = TestClient(app)
    case = db.get('cases', cid)
    r = client.post(f'/api/review/attempts/{aid}/evidence-review', headers={'Authorization': 'Bearer test-reviewer-token-not-real'},
        json={'request_id': uuid.uuid4().hex, 'expected_revision': case['revision'], 'action': 'REQUEST_RECAPTURE', 'shots': ['RIGHT_SIDE'],
              'reason': 'The original file could not be processed. Please record it again.'})
    assert r.status_code == 200 and r.json()['state'] == 'RESHOOT_REQUIRED'
    assert db.get('attempts', aid)['technical_replacement'] is True
    h = {'Authorization': 'Bearer ' + auth.make_case_token(cid)}
    r = client.post(f'/api/cases/{cid}/attempts', headers=h)
    assert r.status_code == 200 and r.json()['number'] == 1 and not r.json()['required_shots']
