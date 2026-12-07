import uuid
from fastapi.testclient import TestClient
from app.main import app, db
from app import auth, assessment
from app.schemas import Attempt, Case, CaseState, Decision, Workflow

client = TestClient(app)
REV = {'Authorization': 'Bearer test-reviewer-token-not-real'}


def setup(bad=False, number=1):
    cid = 'review-' + uuid.uuid4().hex[:12]; aid = 'a-' + uuid.uuid4().hex[:12]
    d = Decision(recommendation=None, workflow=Workflow.HUMAN_REVIEW, reasons=['UNVERIFIED:ASSESSMENT:LEFT_FRONT_DOOR'], customer_message='Your inspection is being reviewed.')
    a = Attempt(attempt_id=aid, case_id=cid, number=number, state=CaseState.REVIEW_PENDING, recording_media_id='m', inference_status='real', decision=d,
        shot_checks={'LEFT_SIDE': {'usable': not bad, 'reasons': ['GLARE'] if bad else []}},
        timestamp_checks={'f': {'verified': True, 'verified_offset_ms': 3000}},
        panel_assessments=[{'panel': 'LEFT_FRONT_DOOR', 'status': 'HUMAN_REVIEW_REQUIRED', 'damage_types': {t: 'NOT_ASSESSED' for t in assessment.policy()['required_damage_types']},
            'sources': [{'shot_code': 'LEFT_SIDE', 'attempt_id': aid, 'frame_id': 'f', 'timestamp_ms': 3000, 'timestamp_verified': True, 'visibility': 'UNKNOWN'}]}])
    from app.vision.base import PANELS_BY_SHOT
    # All other panels represent existing, completed human reviews; this test resolves one remaining panel.
    for panel in {p for ps in PANELS_BY_SHOT.values() for p in ps}:
        if panel.value != 'LEFT_FRONT_DOOR':
            a.panel_assessments.append({'panel': panel.value, 'status': 'ASSESSED_NO_DAMAGE_OBSERVED',
                'damage_types': {t: 'ASSESSED_NO_DAMAGE_OBSERVED' for t in assessment.required_types(panel)},
                'sources': [], 'reviewed_evidence': [{'frame_id': 'previously-reviewed-evidence'}]})
    c = Case(case_id=cid, invite_code=cid, plate_declared_masked='MH ** 1234', vehicle_label='Test', state=a.state, attempts=[aid])
    db.put('cases', cid, c.model_dump(mode='json')); db.put('attempts', aid, a.model_dump(mode='json'))
    return cid, aid


def request(aid, **kwargs):
    body = {'request_id': uuid.uuid4().hex, 'expected_revision': 0, 'reason': 'Surface cannot be verified under this reflection.', 'action': 'ASSESS_PANEL',
        'panel': 'LEFT_FRONT_DOOR', 'outcome': 'NO_DAMAGE_OBSERVED', 'frame_ids': ['f'], 'view_confirmed': True, 'visibility_confirmed': True,
        'assessed_damage_types': assessment.policy()['required_damage_types'], **kwargs}
    return client.post(f'/api/review/attempts/{aid}/evidence-review', headers=REV, json=body)


def test_customer_cannot_review_and_unresolved_panels_cannot_be_approved():
    cid, aid = setup()
    h = {'Authorization': 'Bearer ' + auth.make_case_token(cid)}
    assert client.post(f'/api/review/attempts/{aid}/evidence-review', headers=h, json={'request_id': 'abcdefgh', 'expected_revision': 0, 'action': 'SURVEYOR', 'reason': 'Not enough evidence.'}).status_code == 401
    r = client.post(f'/api/review/attempts/{aid}/decision', headers=REV, json={'decision': 'APPROVE', 'reason': 'Looks fine to me.', 'expected_revision': 0})
    assert r.status_code == 422 and 'unresolved' in r.json()['detail']


def test_reviewer_cannot_clear_glare_or_skip_damage_types_or_use_foreign_frame():
    _, aid = setup(bad=True)
    assert request(aid).status_code == 422
    _, aid = setup()
    assert request(aid, assessed_damage_types=['DENT']).status_code == 422
    assert request(aid, frame_ids=['unrelated-frame']).status_code == 422
    assert request(aid, visibility_confirmed=False).status_code == 422


def test_review_clearance_is_evidence_linked_and_allows_a_separate_final_decision():
    cid, aid = setup()
    r = request(aid); assert r.status_code == 200, r.text
    a = db.get('attempts', aid)
    assert a['panel_assessments'][0]['status'] == 'ASSESSED_NO_DAMAGE_OBSERVED'
    assert a['evidence_reviews'][0]['frame_ids'] == ['f'] and not a['confirmed']
    r = client.post(f'/api/review/attempts/{aid}/decision', headers=REV, json={'decision': 'APPROVE', 'reason': 'Reviewed the original evidence.', 'expected_revision': 1})
    assert r.status_code == 200


def test_targeted_recapture_is_idempotent_and_second_failure_becomes_survey():
    cid, aid = setup(); rid = uuid.uuid4().hex
    body = {'request_id': rid, 'expected_revision': 0, 'action': 'REQUEST_RECAPTURE', 'shots': ['RIGHT_SIDE'], 'reason': 'Right side remains hidden by glare.'}
    path = f'/api/review/attempts/{aid}/evidence-review'
    r = client.post(path, headers=REV, json=body); assert r.status_code == 200, r.text
    assert client.post(path, headers=REV, json=body).json() == r.json()
    assert db.get('attempts', aid)['decision']['reshoot_items'] == ['SHOT:RIGHT_SIDE']
    assert len([m for m in db.list('outbox') if m['case_id'] == cid]) == 1
    _, second = setup(number=2)
    r = client.post(f'/api/review/attempts/{second}/evidence-review', headers=REV, json=body)
    assert r.status_code == 200 and r.json()['state'] == 'SURVEY_REQUIRED'


def test_confirmed_damage_keeps_other_types_unresolved_until_assessed():
    _, aid = setup()
    r = request(aid, outcome='DAMAGE_CONFIRMED', damage_type='SCRATCH', severity=1, bbox={'x': .1, 'y': .1, 'w': .2, 'h': .2}, assessed_damage_types=['SCRATCH'])
    assert r.status_code == 200, r.text
    a = db.get('attempts', aid)
    assert a['decision']['damage_register'][0]['damage_type'] == 'SCRATCH'
    assert a['panel_assessments'][0]['status'] == 'HUMAN_REVIEW_REQUIRED'


def test_manual_photos_reach_reviewer_and_require_explicit_signoff_before_approval():
    from app.main import storage
    cid, aid = setup()
    assert request(aid).status_code == 200
    jid = uuid.uuid4().hex
    db.put('scan_jobs',jid,{'job_id':jid,'attempt_id':aid,'shot_code':'LEFT_SIDE','created':1,'status':'complete','ai_status':'complete',
        'capture_hints':{'captureProtocol':'manual-single-v1'},'frames':[6],'findings':[{'label':'dent','confidence':.65,'needs_review':True}],
        'image_outcomes':[{'status':'analysed','source':'photo'}], 'model_id':'test-detector'})
    storage.put(f'section-scans/{jid}/frame6.jpg',b'private-captured-photo')
    detail = client.get(f'/api/review/attempts/{aid}',headers=REV)
    assert detail.status_code == 200 and detail.json()['photo_review_required']
    assert detail.json()['manual_photo_results'][0]['findings'][0]['confidence'] == .65
    path=f'/api/review/attempts/{aid}/scans/{jid}/frame/6'
    assert client.get(path,headers=REV).content == b'private-captured-photo'
    assert client.get(path,headers={'Authorization':'Bearer '+auth.make_case_token(cid)}).status_code == 401
    _, other = setup()
    assert client.get(f'/api/review/attempts/{other}/scans/{jid}/frame/6',headers=REV).status_code == 404
    decision={'decision':'APPROVE','reason':'Reviewed the original evidence.','expected_revision':1}
    blocked=client.post(f'/api/review/attempts/{aid}/decision',headers=REV,json=decision)
    assert blocked.status_code == 422 and 'photo_findings_reviewed' in blocked.json()['detail']
    done=client.post(f'/api/review/attempts/{aid}/decision',headers=REV,json=decision|{'photo_findings_reviewed':True})
    assert done.status_code == 200, done.text
    assert db.get('attempts',aid)['confirmed']['photo_findings_reviewed'] is True


def test_reviewer_queue_lists_the_newest_submission_first():
    import datetime
    older, newer, unsent = setup(), setup(), setup()
    base = datetime.datetime(2026, 11, 17, 9, 0, tzinfo=datetime.timezone.utc)
    for (cid, aid), when in ((older, base), (newer, base + datetime.timedelta(minutes=30)), (unsent, None)):
        a = db.get('attempts', aid); a['finalized_at'] = when.isoformat() if when else None; db.put('attempts', aid, a)
    rows = client.get('/api/review/cases', headers=REV).json()
    order = [r['case_id'] for r in rows if r['case_id'] in (older[0], newer[0], unsent[0])]
    assert order == [newer[0], older[0], unsent[0]]
