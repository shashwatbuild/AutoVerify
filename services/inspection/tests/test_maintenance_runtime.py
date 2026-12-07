from datetime import datetime, timedelta, timezone
import pytest
from app.storage import JsonStore, PrivateStorage
from app import maintenance, runtime, notifications


def test_full_backup_restore_and_retention_preview_respect_legal_hold(tmp_path):
    store = JsonStore(tmp_path / 'live'); files = PrivateStorage(tmp_path / 'live')
    old = (datetime.now(timezone.utc) - timedelta(days=400)).isoformat()
    for cid in ['held', 'expired']:
        store.put('cases', cid, {'case_id': cid, 'created_at': old, 'state': 'DECIDED'})
        store.put('attempts', 'a-' + cid, {'case_id': cid, 'attempt_id': 'a-' + cid})
        files.put('a-' + cid + '/video', b'private video')
    store.put('holds', 'held', {'case_id': 'held', 'active': True})
    plan = maintenance.retention(store, files, 365)
    assert plan == {'apply': False, 'case_ids': ['expired']}
    assert files.exists('a-expired/video') and store.get('cases', 'expired')
    backup = tmp_path / 'backup'; maintenance.backup(store, files, backup)
    maintenance.restore(backup, tmp_path / 'restored')
    assert JsonStore(tmp_path / 'restored').get('cases', 'expired')
    assert PrivateStorage(tmp_path / 'restored').path('a-held/video').read_bytes() == b'private video'
    with pytest.raises(ValueError): maintenance.restore(backup, tmp_path / 'restored')
    maintenance.retention(store, files, 365, apply=True)
    assert not store.get('cases', 'expired') and not files.exists('a-expired/video')
    assert store.get('cases', 'held') and files.exists('a-held/video')


def test_production_refuses_demo_flags_and_temporary_storage(monkeypatch, tmp_path):
    monkeypatch.setenv('PS03_ENV', 'production'); monkeypatch.setenv('PS03_DEMO_MODE', '1')
    monkeypatch.setenv('PS03_OPEN_REVIEWER', '1'); monkeypatch.setenv('PS03_DATA_DIR', str(tmp_path))
    with pytest.raises(RuntimeError, match='Unsafe production'): runtime.validate_startup()


def test_gateway_is_opt_in_signed_and_retries_saved_customer_safe_messages(monkeypatch, tmp_path):
    import httpx
    monkeypatch.setenv('PS03_GATEWAY_DELIVERY_ENABLED', '1')
    monkeypatch.setenv('PS03_MESSAGE_GATEWAY_URL', 'https://gateway.example.test/send')
    monkeypatch.setenv('PS03_MESSAGE_GATEWAY_SECRET', 'a' * 32)
    store = JsonStore(tmp_path)
    store.put('cases', 'c', {'case_id': 'c', 'mobile': '9876500001'})
    store.put('outbox', 'event', {'id': 'event', 'case_id': 'c', 'channel': 'gateway', 'status': 'queued', 'customer_category': 'action_needed', 'text': 'Please record the right side again.'})
    calls = []
    def send(url, **kwargs):
        calls.append(kwargs)
        return httpx.Response(200, request=httpx.Request('POST', url))
    monkeypatch.setattr(httpx, 'post', send)
    notifications.drain(store); notifications.drain(store)
    assert len(calls) == 1 and calls[0]['headers']['X-Event-Id'] == 'event'
    assert len(calls[0]['headers']['X-Signature']) == 64
    assert store.get('outbox', 'event')['status'] == 'delivered'
    monkeypatch.setenv('PS03_MESSAGE_GATEWAY_URL', 'http://insecure.test')
    assert not notifications.configured()
