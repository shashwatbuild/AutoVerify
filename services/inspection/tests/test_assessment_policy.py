from app import assessment, checks
from app.schemas import Attempt, DamageType, ObservationState, Panel, Provenance, ShotCode, ShotMark
from app.pipeline import EffectiveShot
from app.vision.base import FrameInput, ViewCheck, build_finding


def capture(code=ShotCode.LEFT_SIDE):
    mark = ShotMark(shot_code=code, method='manual', start_offset_ms=0, capture_offset_ms=4000, frame_id='frame')
    a = Attempt(attempt_id='a', case_id='c', recording_media_id='media')
    a.shot_checks[code.value] = {'usable': True, 'reasons': [], 'panel_assessability': {'LEFT_FRONT_DOOR': 'ASSESSABLE', 'LEFT_REAR_DOOR': 'ASSESSABLE'}}
    a.timestamp_checks['frame'] = {'verified': True, 'verified_offset_ms': 4000}
    return mark, a


def finding(kind=DamageType.DENT, state=ObservationState.NO_DAMAGE_VISIBLE):
    f = FrameInput('frame', ShotCode.LEFT_SIDE, b'x', 'image/jpeg', 'a', 'media', 4000, True)
    return build_finding(f, provider='test', model_id='test', provenance=Provenance.REAL_MODEL,
        panel=Panel.LEFT_FRONT_DOOR, state=state, damage_type=kind, confidence=.95, rationale="test observation",
        bbox={'x': .1, 'y': .2, 'w': .1, 'h': .1} if state in assessment.FOUND | assessment.POSSIBLE else None, severity=1)


def test_no_dent_does_not_clear_a_scratch_or_unseen_panel():
    mark, a = capture()
    rows = assessment.ledger({ShotCode.LEFT_SIDE: EffectiveShot(mark, a)}, [finding()])
    row = next(r for r in rows if r['panel'] == 'LEFT_FRONT_DOOR')
    assert row['damage_types']['DENT'] == 'ASSESSED_NO_DAMAGE_OBSERVED'
    assert row['damage_types']['SCRATCH'] == 'NOT_ASSESSED' and row['status'] == 'HUMAN_REVIEW_REQUIRED'
    assert next(r for r in rows if r['panel'] == 'RIGHT_FRONT_DOOR')['status'] == 'NOT_CAPTURED'


def test_clear_frame_cannot_erase_unable_frame_or_positive_scratch(monkeypatch):
    monkeypatch.setattr(assessment, "automation_ready", lambda: True)
    mark, a = capture(); shots = {ShotCode.LEFT_SIDE: EffectiveShot(mark, a)}
    fs = [finding(DamageType(t)) for t in assessment.policy()['required_damage_types']]
    assert next(r for r in assessment.ledger(shots, fs) if r['panel'] == 'LEFT_FRONT_DOOR')['status'] == 'ASSESSED_NO_DAMAGE_OBSERVED'
    fs.append(finding(DamageType.SCRATCH, ObservationState.UNABLE_TO_VERIFY))
    assert next(r for r in assessment.ledger(shots, fs) if r['panel'] == 'LEFT_FRONT_DOOR')['status'] == 'HUMAN_REVIEW_REQUIRED'
    fs.append(finding(DamageType.SCRATCH, ObservationState.DAMAGE_FOUND))
    assert next(r for r in assessment.ledger(shots, fs) if r['panel'] == 'LEFT_FRONT_DOOR')['status'] == 'DAMAGE_SUSPECTED'


def test_rear_evidence_never_counts_as_front():
    mark, a = capture(ShotCode.REAR)
    rows = assessment.ledger({ShotCode.REAR: EffectiveShot(mark, a)}, [])
    assert next(r for r in rows if r['panel'] == 'FRONT_BUMPER')['status'] == 'NOT_CAPTURED'


def test_real_view_requires_score_coverage_and_assessability(monkeypatch):
    monkeypatch.setattr(checks, 'frame_metrics', lambda _: {'luma': .5, 'sharpness': 100, 'highlight_fraction': 1.0})
    mark, _ = capture()
    view = ViewCheck('FRONT_LEFT_45', .99, True, visible_panels=['LEFT_FRONT_DOOR'], panel_assessability={'LEFT_FRONT_DOOR': 'ASSESSABLE'})
    result = checks.check_shot(mark, b'x', view, 'REAL_MODEL', [])
    assert not result['usable'] and 'PANEL_COVERAGE_NOT_VERIFIED' in result['unverified']
    view.view = 'LEFT_SIDE'; view.visible_panels += ['LEFT_REAR_DOOR']; view.panel_assessability['LEFT_REAR_DOOR'] = 'ASSESSABLE'
    assert checks.check_shot(mark, b'x', view, 'REAL_MODEL', [])['usable']
    view.confidence = .2
    assert 'LOW_VIEW_CONFIDENCE' in checks.check_shot(mark, b'x', view, 'REAL_MODEL', [])['unverified']
    view.confidence = .99; view.panel_assessability['LEFT_FRONT_DOOR'] = 'GLARE'
    assert 'GLARE' in checks.check_shot(mark, b'x', view, 'REAL_MODEL', [])['reasons']


def test_unvalidated_scores_never_enable_automation(monkeypatch):
    p = dict(assessment.policy(), automation_enabled=True, calibration={'validated': False, 'report': 'some-file'})
    monkeypatch.setattr(assessment, 'policy', lambda: p)
    assert not assessment.automation_ready()


def test_real_pipeline_keeps_automation_hold_even_for_clean_typed_findings():
    from app.pipeline import build_observations
    mark, a = capture(); a.inference_status = 'real'
    obs = build_observations(a, {ShotCode.LEFT_SIDE: EffectiveShot(mark, a)}, [finding(DamageType(t)) for t in assessment.policy()['required_damage_types']],
        {'plate_declared': 'MH01AB1234', 'chassis_last6': '123456'}, None)
    assert 'AUTOMATION_NOT_VALIDATED' in obs.unverified_checks and a.panel_assessments


def test_automation_approval_requires_a_real_matching_report(monkeypatch, tmp_path):
    import json
    from app.vision.gemini import DEFAULT_MODEL, PROMPT_VERSION
    p = dict(assessment.policy(), automation_enabled=True, calibration={'validated': True, 'report': str(tmp_path / 'approval.json')})
    monkeypatch.setattr(assessment, 'policy', lambda: p)
    assert not assessment.automation_ready()
    report = {'approved': True, 'independent_evaluation': True, 'model_id': DEFAULT_MODEL, 'prompt_version': PROMPT_VERSION,
              'policy_version': p['version'], 'routing_policy_hash': assessment.routing_policy_hash(p)}
    (tmp_path / 'approval.json').write_text(json.dumps(report))
    monkeypatch.setenv('PS03_GEMINI_MODEL', DEFAULT_MODEL)
    assert assessment.automation_ready()
    monkeypatch.setenv('PS03_GEMINI_MODEL', 'different-model')
    assert not assessment.automation_ready()


def test_low_score_clean_claim_is_not_an_assessed_clean_panel():
    mark, a = capture(); f = finding(DamageType.SCRATCH); f.confidence = .1
    row = next(r for r in assessment.ledger({ShotCode.LEFT_SIDE: EffectiveShot(mark, a)}, [f]) if r['panel'] == 'LEFT_FRONT_DOOR')
    assert row['damage_types']['SCRATCH'] == 'HUMAN_REVIEW_REQUIRED'


def test_glass_and_lights_do_not_require_a_dent_assessment():
    assert 'DENT' not in assessment.required_types(Panel.WINDSHIELD)
    assert 'DENT' not in assessment.required_types(Panel.HEADLAMPS)
    assert 'DENT' in assessment.required_types(Panel.LEFT_FRONT_DOOR)
    assert 'SCRATCH' in assessment.required_types(Panel.WINDSHIELD)


def test_one_resolved_panel_or_unreviewed_model_clearance_cannot_clear_the_vehicle():
    _, a = capture(); a.inference_status = 'real'
    a.panel_assessments = [{'panel': 'LEFT_FRONT_DOOR', 'status': 'ASSESSED_NO_DAMAGE_OBSERVED',
        'damage_types': {t: 'ASSESSED_NO_DAMAGE_OBSERVED' for t in assessment.required_types(Panel.LEFT_FRONT_DOOR)}}]
    assert 'RIGHT_FRONT_DOOR' in assessment.approval_blockers(a)
    assert 'LEFT_FRONT_DOOR' in assessment.approval_blockers(a)
