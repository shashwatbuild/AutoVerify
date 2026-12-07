import json
import sqlite3
import threading
from app.storage import JsonStore
from app import jobs


def test_legacy_migration_is_once_only_and_deleted_records_do_not_return(tmp_path):
    old = tmp_path / 'docs/cases'; old.mkdir(parents=True)
    (old / 'c.json').write_text(json.dumps({'case_id': 'c'}))
    store = JsonStore(tmp_path)
    assert store.get('cases', 'c') == {'case_id': 'c'}
    store.delete('cases', 'c')
    assert JsonStore(tmp_path).get('cases', 'c') is None


def test_atomic_transaction_rollback_restart_and_database_backup(tmp_path):
    store = JsonStore(tmp_path / 'live')
    try:
        with store.transaction():
            store.put('cases', 'c', {'state': 'DECIDED'})
            store.put('attempts', 'a', {'state': 'DECIDED'})
            raise RuntimeError('interrupted commit')
    except RuntimeError: pass
    assert not store.list('cases') and not store.list('attempts')
    store.put('cases', 'c', {'state': 'REVIEW_PENDING'})
    assert JsonStore(tmp_path / 'live').get('cases', 'c')['state'] == 'REVIEW_PENDING'
    backup = tmp_path / 'backup.sqlite3'; store.backup(backup)
    with sqlite3.connect(backup) as conn:
        assert conn.execute('select count(*) from documents').fetchone()[0] == 1


def test_cross_thread_transaction_does_not_lose_updates(tmp_path):
    store = JsonStore(tmp_path); store.put('counters', 'n', {'value': 0})
    def add():
        other = JsonStore(tmp_path)
        for _ in range(15):
            with other.transaction():
                d = other.get('counters', 'n'); d['value'] += 1; other.put('counters', 'n', d)
    ts = [threading.Thread(target=add) for _ in range(3)]
    for t in ts: t.start()
    for t in ts: t.join()
    assert store.get('counters', 'n')['value'] == 45


def test_analysis_lease_prevents_duplicate_work_and_recovers_expired_job(tmp_path):
    store = JsonStore(tmp_path); jobs.enqueue(store, 'a')
    store.compare_and_set('analysis_jobs', 'a', {'status': 'queued'}, {'status': 'running', 'lease_until': 1})
    calls = []
    jobs.run(store, 'a', lambda: calls.append(1)); jobs.run(store, 'a', lambda: calls.append(2))
    assert calls == [1] and store.get('analysis_jobs', 'a')['status'] == 'complete'


def test_failed_job_can_retry_but_is_not_marked_complete(tmp_path):
    store = JsonStore(tmp_path); jobs.enqueue(store, 'a')
    def crash(): raise RuntimeError('offline')
    try: jobs.run(store, 'a', crash)
    except RuntimeError: pass
    assert store.get('analysis_jobs', 'a')['status'] == 'queued'
    jobs.run(store, 'a', lambda: None)
    assert store.get('analysis_jobs', 'a')['runs'] == 2
