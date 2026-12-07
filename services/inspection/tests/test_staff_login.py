from fastapi.testclient import TestClient
from app.main import app, db
from app import staff

client = TestClient(app)


def test_demo_reviewer_signs_in_and_the_session_opens_the_review_api():
    r = client.post('/api/auth/staff-login', json={'email': 'Reviewer@Demo.in', 'password': staff.DEMO_PASSWORD})
    assert r.status_code == 200
    body = r.json()
    assert body['role'] == 'reviewer' and body['email'] == 'reviewer@demo.in' and body['token']
    me = client.get('/api/review/whoami', headers={'Authorization': 'Bearer ' + body['token']})
    assert me.status_code == 200 and me.json()['role'] == 'reviewer'
    assert client.get('/api/review/cases', headers={'Authorization': 'Bearer ' + body['token']}).status_code == 200


def test_wrong_password_and_unknown_email_look_the_same_and_nothing_is_opened():
    a = client.post('/api/auth/staff-login', json={'email': 'reviewer@demo.in', 'password': 'nope'})
    b = client.post('/api/auth/staff-login', json={'email': 'nobody@demo.in', 'password': 'nope'})
    assert a.status_code == b.status_code == 401 and a.json() == b.json()
    assert client.get('/api/review/cases', headers={'Authorization': 'Bearer garbage'}).status_code == 401
    assert client.get('/api/review/cases').status_code == 401


def test_password_is_stored_only_as_a_salted_hash_and_the_account_locks_after_five_tries():
    staff.create_staff(db, 'lock@demo.in', 'Lock Test', 'reviewer', 'Correct-1')
    stored = db.get('staff', staff._id('lock@demo.in'))['password']
    assert 'Correct-1' not in stored and stored.startswith('pbkdf2$')
    for _ in range(5):
        assert client.post('/api/auth/staff-login', json={'email': 'lock@demo.in', 'password': 'bad'}).status_code == 401
    assert client.post('/api/auth/staff-login', json={'email': 'lock@demo.in', 'password': 'Correct-1'}).status_code == 401   # locked, even with the right one
    staff._fails.pop('lock@demo.in', None)
    assert client.post('/api/auth/staff-login', json={'email': 'lock@demo.in', 'password': 'Correct-1'}).status_code == 200


def test_a_customer_token_is_not_a_staff_session():
    from app import auth
    assert client.get('/api/review/cases', headers={'Authorization': 'Bearer ' + auth.make_case_token('x')}).status_code == 401


def test_fraud_desk_account_has_its_own_role_and_demo_hint_is_dev_only():
    r = client.post('/api/auth/staff-login', json={'email': 'fraud@demo.in', 'password': staff.DEMO_PASSWORD})
    assert r.json()['role'] == 'fraud_desk'
    assert client.get('/api/auth/staff-demo').status_code == 200   # dev machine


def test_reviewer_can_be_seeded_from_environment_without_overwriting(tmp_path, monkeypatch):
    import pytest
    from app import staff
    from app.storage import JsonStore
    monkeypatch.setenv("PS03_ENV", "staging")
    db = JsonStore(tmp_path / "db")
    staff.seed_demo(db)
    assert db.get("staff", staff._id("reviewer@demo.in")) is None            # no demo accounts outside dev/test
    monkeypatch.setenv("PS03_SEED_REVIEWER_EMAIL", "boss@example.com"); monkeypatch.setenv("PS03_SEED_REVIEWER_PASSWORD", "short")
    with pytest.raises(RuntimeError):
        staff.seed_from_env(db)
    monkeypatch.setenv("PS03_SEED_REVIEWER_PASSWORD", "a-long-password-1")
    staff.seed_from_env(db)
    assert staff.login(db, "boss@example.com", "a-long-password-1")
    monkeypatch.setenv("PS03_SEED_REVIEWER_PASSWORD", "another-long-pass-2")
    staff.seed_from_env(db)                                                    # existing account is kept as is
    assert staff.login(db, "boss@example.com", "a-long-password-1")


def test_open_reviewer_desk_is_demo_only(monkeypatch):
    def open_(env, flag=None, demo="1"):
        monkeypatch.setenv("PS03_ENV", env); monkeypatch.setenv("PS03_DEMO_MODE", demo)
        monkeypatch.delenv("PS03_OPEN_REVIEWER", raising=False)
        if flag is not None:
            monkeypatch.setenv("PS03_OPEN_REVIEWER", flag)
        return client.get('/api/auth/staff-open')
    r = open_("dev")                                         # a dev machine: open by default
    assert r.status_code == 200 and r.json()['role'] == 'reviewer'
    assert client.get('/api/review/cases', headers={'Authorization': 'Bearer ' + r.json()['token']}).status_code == 200
    assert client.get('/api/auth/staff-open?role=fraud').json()['role'] == 'fraud_desk'
    assert open_("staging").status_code == 404                # a hosted demo must switch it on on purpose
    assert open_("staging", "1").status_code == 200
    assert open_("staging", "1", demo="0").status_code == 404 # demo mode off: closed
    assert open_("prod", "1").status_code == 404              # never in production


def test_review_demo_cases_wait_for_a_reviewer_and_can_be_decided(monkeypatch):
    from app import demo_review
    from app.main import storage
    monkeypatch.setenv("PS03_DEMO_MODE", "1")
    done = demo_review.seed(db, storage)
    assert sorted(done) == ["DEMO-0004", "DEMO-0006"]
    assert demo_review.seed(db, storage) == []                       # running it again changes nothing
    tok = client.post('/api/auth/staff-login', json={'email': 'reviewer@demo.in', 'password': staff.DEMO_PASSWORD}).json()['token']
    h = {'Authorization': 'Bearer ' + tok}
    rows = {r['case_id']: r for r in client.get('/api/review/cases', headers=h).json()}
    assert rows['DEMO-0004']['state'] == 'REVIEW_PENDING' and rows['DEMO-0004']['workflow'] == 'HUMAN_REVIEW'
    a = client.get('/api/review/attempts/' + rows['DEMO-0004']['attempt_id'], headers=h).json()
    assert a['inference_label'].startswith('FIXTURE') and a['recording_media_id'] and len(a['frame_media_ids']) == 5
    r = client.post(f"/api/review/attempts/{a['attempt_id']}/decision", headers=h,
                    json={'decision': 'APPROVE_WITH_EXCLUSIONS', 'reason': 'Small dent, exclude the left front door.', 'expected_revision': a['case_revision'],
                          'identity_verified': True, 'dismiss_fraud_flag': False})
    assert r.status_code == 200, r.text
