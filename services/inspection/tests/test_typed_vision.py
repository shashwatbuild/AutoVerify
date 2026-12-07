import json
import httpx
from app.schemas import DamageType, ObservationState, ShotCode
from app.vision.gemini import GeminiProvider
from app.vision.base import FrameInput


def run(monkeypatch, panels):
    monkeypatch.setenv('GEMINI_API_KEY', 'not-a-real-key')
    payload = {'frame_id': 'f', 'view': 'LEFT_SIDE', 'view_confidence': .95, 'whole_target_visible': True,
               'visible_panels': ['LEFT_FRONT_DOOR', 'LEFT_REAR_DOOR'], 'panels': panels}
    response = httpx.Response(200, json={'candidates': [{'content': {'parts': [{'text': json.dumps(payload)}]}}]}, request=httpx.Request('POST', 'https://example.test'))
    monkeypatch.setattr(httpx, 'post', lambda *a, **kw: response)
    return GeminiProvider().analyze_frame(FrameInput('f', ShotCode.LEFT_SIDE, b'image', 'image/jpeg', 'a', 'm', 1000, True))


def test_scratch_findings_are_typed_and_glare_is_preserved(monkeypatch):
    r = run(monkeypatch, [{'panel': 'LEFT_FRONT_DOOR', 'damage_type': 'SCRATCH', 'state': 'DAMAGE_FOUND', 'visibility': 'ASSESSABLE',
        'severity_proposal': 1, 'confidence': .94, 'bbox': {'x': .1, 'y': .1, 'w': .1, 'h': .2}},
        {'panel': 'LEFT_REAR_DOOR', 'damage_type': 'SCRATCH', 'state': 'UNABLE_TO_VERIFY', 'visibility': 'GLARE'}])
    f = next(f for f in r.findings if f.panel.value == 'LEFT_FRONT_DOOR' and f.damage_type == DamageType.SCRATCH)
    assert f.state == ObservationState.DAMAGE_FOUND and f.evidence[0].timestamp_verified
    assert r.view.panel_assessability['LEFT_REAR_DOOR'] == 'GLARE'


def test_legacy_no_dent_cannot_clear_a_scratch_and_duplicates_fail_closed(monkeypatch):
    bad = {'panel': 'LEFT_FRONT_DOOR', 'damage_type': 'SCRATCH', 'state': 'NO_DENT_VISIBLE'}
    r = run(monkeypatch, [bad])
    assert next(f for f in r.findings if f.damage_type == DamageType.SCRATCH).state == ObservationState.UNABLE_TO_VERIFY
    clear = dict(bad, state='NO_DAMAGE_VISIBLE')
    r = run(monkeypatch, [clear, clear])
    assert next(f for f in r.findings if f.damage_type == DamageType.SCRATCH).state == ObservationState.UNABLE_TO_VERIFY
