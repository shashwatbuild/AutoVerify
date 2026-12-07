from fastapi.testclient import TestClient
from app.main import app, db
from app import insurer


def test_real_inspection_is_not_seeded_and_missing_insurer_endpoint_never_activates_cover(monkeypatch):
    monkeypatch.setenv('PS03_DEMO_MODE', '0')
    monkeypatch.delenv('PS03_INSURER_WEBHOOK_URL', raising=False)
    body = {'policy_no': 'POL-REAL-BOUNDARY', 'customer_name': 'Test Owner', 'mobile': '9876500001', 'trigger': 'BREAK_IN',
        'vehicle': {'make': 'Test', 'model': 'Car', 'colour': 'white', 'registration_no': 'MH01AB1234',
                    'chassis_last6': '123456', 'segment': 'Hatchback', 'declared_value_inr': 500000}}
    r = TestClient(app).post('/api/insurer/inspections', json=body, headers={'X-Insurer-Key': 'test-insurer-key-not-real'})
    assert r.status_code == 200, r.text
    cid = r.json()['inspection_id']
    assert db.get('cases', cid)['seeded'] is False
    row = {'event_id': 'unconfigured-real-insurer', 'case_id': cid, 'type': 'INSPECTION_APPROVED',
           'payload': {}, 'signature': 'unused-without-endpoint', 'attempts': 0, 'status': 'PENDING'}
    db.put('webhooks', row['event_id'], row)
    insurer.deliver(row['event_id'])
    assert db.get('webhooks', row['event_id'])['status'] == 'FAILED'
    assert insurer.policy_get(body['policy_no'])['own_damage'] == 'ON_HOLD'


def test_real_otp_without_gateway_is_unavailable_and_never_logged(monkeypatch, caplog):
    monkeypatch.setattr(insurer, 'demo_mode', lambda: False)
    monkeypatch.setenv('PS03_GATEWAY_DELIVERY_ENABLED', '0')
    response = TestClient(app).post('/api/auth/otp', json={'mobile': '9876500001'})
    assert response.status_code == 503
    assert 'OTP for' not in caplog.text


def test_production_requires_named_staff_sessions_instead_of_shared_tokens(monkeypatch):
    from app import auth
    monkeypatch.setenv('PS03_ENV', 'production')
    monkeypatch.delenv('PS03_LEGACY_STAFF_TOKENS', raising=False)
    assert auth.staff_role('Bearer test-reviewer-token-not-real') is None
    token = auth.make_staff_token('reviewer@example.test', 'reviewer')
    assert auth.staff_role('Bearer ' + token) == 'reviewer'
    assert auth.staff_identity('Bearer ' + token) == 'reviewer@example.test'


def test_operations_endpoint_is_staff_only_and_counts_thinking_tokens(monkeypatch, tmp_path):
    from app.operations import summary
    from app.storage import JsonStore
    store = JsonStore(tmp_path)
    store.put('usage', 'a', {'calls': [{'provenance': 'REAL_MODEL', 'promptTokenCount': 100, 'candidatesTokenCount': 20, 'thoughtsTokenCount': 30}, {'cached': True, 'original_usage': {'promptTokenCount': 100}}]})
    monkeypatch.setenv('PS03_PRICE_IN_PER_M', '1'); monkeypatch.setenv('PS03_PRICE_OUT_PER_M', '2')
    r = summary(store)
    assert r['usage']['provider_calls'] == 1 and r['usage']['cache_hits'] == 1
    assert r['usage']['output_and_thinking_tokens'] == 50
    assert r['usage']['configured_token_cost']['amount'] == .0002
    assert TestClient(app).get('/api/review/operations').status_code == 401


def test_concurrent_start_requests_share_one_attempt():
    import threading
    import uuid
    from app import auth
    from app.schemas import Case
    cid = 'concurrent-' + uuid.uuid4().hex[:10]
    db.put('cases', cid, Case(case_id=cid, invite_code=cid, plate_declared_masked='MH ** 1234', vehicle_label='Test').model_dump(mode='json'))
    headers = {'Authorization': 'Bearer ' + auth.make_case_token(cid)}
    gate = threading.Barrier(2); results = []
    def start():
        gate.wait()
        results.append(TestClient(app).post(f'/api/cases/{cid}/attempts', headers=headers))
    threads = [threading.Thread(target=start) for _ in range(2)]
    for t in threads: t.start()
    for t in threads: t.join()
    assert all(r.status_code == 200 for r in results)
    assert len({r.json()['attempt_id'] for r in results}) == 1
    assert len(db.get('cases', cid)['attempts']) == 1


def test_one_missing_attempt_does_not_break_the_entire_reviewer_queue():
    import uuid
    from app.schemas import Case
    cid = 'missing-' + uuid.uuid4().hex[:10]
    db.put('cases', cid, Case(case_id=cid, invite_code=cid, plate_declared_masked='MH ** 1234', vehicle_label='Test', attempts=['unavailable-attempt']).model_dump(mode='json'))
    r = TestClient(app).get('/api/review/cases', headers={'Authorization': 'Bearer test-reviewer-token-not-real'})
    assert r.status_code == 200
    row = next(c for c in r.json() if c['case_id'] == cid)
    assert row['workflow'] == 'TECHNICAL_REVIEW' and row['attempt_id'] is None and row['record_issue']
    db.delete('cases', cid)
