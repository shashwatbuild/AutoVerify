from assessment_benchmark import score


def row(vehicle='v1', **overrides):
    return dict(vehicle_id=vehicle, split='scored', provenance='REAL_MODEL', real_capture=True, consent=True,
        annotators=['a', 'b'], adjudicated=True, evidence_sha256='a'*64, panel='LEFT_FRONT_DOOR', damage_type='SCRATCH',
        gold='DAMAGE', predicted='NO_DAMAGE', score=.99, surface='shiny', colour='white', lighting='day', **overrides)


def test_empty_real_benchmark_is_pending_not_perfect():
    assert score([])['status'] == 'PENDING'


def test_high_score_miss_is_reported_as_unsafe_clearance():
    r = score([row()])
    assert r['unsafe_clearances'] == 1 and r['damage_recall'] == 0
    assert r['slices']['surface']['shiny']['unsafe_clearances'] == 1
    assert r['score_buckets'][0]['accuracy'] == 0


def test_same_vehicle_cannot_leak_from_calibration_into_scoring():
    a = row(); b = dict(a, split='calibration', evidence_sha256='b'*64)
    assert score([a, b])['status'] == 'PENDING'
