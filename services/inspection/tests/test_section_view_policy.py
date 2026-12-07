import uuid
from fastapi.testclient import TestClient
from app import auth
from app.main import app, db
from app.schemas import Case, PanelPilotAnalysis
from app.vision.base import ViewCheck


def test_section_semantic_view_checks_are_consented_budgeted_and_cannot_clear_damage(clip, monkeypatch):
    monkeypatch.setenv('PS03_VISION_PROVIDER', 'gemini')
    monkeypatch.setenv('PS03_EXTERNAL_VISION_ON_UPLOADS', '1')
    monkeypatch.setattr('app.checks.frame_metrics', lambda _: {'luma': .5, 'sharpness': 100})
    monkeypatch.setattr('app.fraud.moire_score', lambda _: 0)
    monkeypatch.setattr('app.fraud.screen_edge', lambda _: False)
    monkeypatch.setattr('app.identity_ocr.read_plate', lambda _: {'readable': True, 'text': 'MH01AB1234'})
    monkeypatch.setattr('app.vision.panelpilot.analyze', lambda frames, _: PanelPilotAnalysis(model_id='test', status='complete', frames_analyzed=len(frames)))
    calls = []
    def observe(frames, consent, db):
        calls.append(consent)
        return [], {f.frame_id: ViewCheck('FRONT', .99, True, visible_panels=['FRONT_BUMPER', 'BONNET', 'HEADLAMPS']) for f in frames}, 'real', '', [], 'REAL_MODEL'
    monkeypatch.setattr('app.pipeline.run_vision', observe)
    client = TestClient(app)
    def attempt():
        cid = 'views-' + uuid.uuid4().hex[:10]
        db.put('cases', cid, Case(case_id=cid, invite_code=cid, plate_declared_masked='MH ** 1234', vehicle_label='Test').model_dump(mode='json'))
        headers = {'Authorization': 'Bearer ' + auth.make_case_token(cid)}
        aid = client.post(f'/api/cases/{cid}/attempts', headers=headers).json()['attempt_id']
        return aid, headers
    def send(aid, headers, consent):
        path = f'/api/attempts/{aid}/scans'
        r = client.post(path, headers=headers, data={'shot_code': 'REAR', 'request_id': uuid.uuid4().hex, 'consent_external_vision': str(consent).lower()}, files={'video': ('v.mp4', clip.read_bytes())})
        assert r.status_code == 202, r.text
        return client.get(path, headers=headers).json()[0]
    aid, headers = attempt()
    j = send(aid, headers, False)
    assert not calls and j['assessment_status'] == 'HUMAN_REVIEW_REQUIRED' and not j['damage_clearance']
    aid, headers = attempt()
    j = send(aid, headers, True)
    assert calls == [True] and j['status'] == 'retake' and j['issues'][0]['code'] == 'WRONG_VIEW'
    assert j['observed_views'] == ['FRONT', 'FRONT'] and not j['damage_clearance']
    monkeypatch.setenv('PS03_MAX_SECTION_VISION_CALLS', '1')
    aid, headers = attempt(); j = send(aid, headers, True)
    assert calls == [True] and not j['view_verified'] and j['assessment_status'] == 'HUMAN_REVIEW_REQUIRED'
