import uuid

from app import pipeline
from app.main import db
from app.schemas import Case


def case(seeded):
    """A complete, valid case record (the test database is shared, and other tests list every case)."""
    cid = "iso-" + uuid.uuid4().hex[:8]
    db.put("cases", cid, {**Case(case_id=cid, invite_code=cid, plate_declared_masked="MH ** 1234", vehicle_label="Test car").model_dump(mode="json"), "seeded": seeded})
    return cid


def test_fixture_output_is_allowed_only_on_seeded_demo_cases_in_demo_mode(monkeypatch):
    monkeypatch.setenv("PS03_DEMO_MODE", "1"); monkeypatch.setenv("PS03_ENV", "dev")
    assert pipeline.fixture_not_allowed(db, case(True)) is False
    assert pipeline.fixture_not_allowed(db, case(False)) is True           # a real customer's case
    monkeypatch.setenv("PS03_DEMO_MODE", "0")
    assert pipeline.fixture_not_allowed(db, case(True)) is True            # demo mode off: never
    monkeypatch.setenv("PS03_DEMO_MODE", "1"); monkeypatch.setenv("PS03_ENV", "prod")
    assert pipeline.fixture_not_allowed(db, case(True)) is True            # production: never


def test_a_case_with_no_record_is_treated_as_seeded_only_when_the_old_default_applies(monkeypatch):
    monkeypatch.setenv("PS03_DEMO_MODE", "1"); monkeypatch.setenv("PS03_ENV", "dev")
    assert pipeline.fixture_not_allowed(db, "no-such-case") is False       # unchanged legacy behaviour for demo data


def test_allow_fixture_zero_turns_fixtures_off_even_for_seeded_demo_cases(monkeypatch):
    monkeypatch.setenv("PS03_DEMO_MODE", "1"); monkeypatch.setenv("PS03_ENV", "dev"); monkeypatch.setenv("PS03_ALLOW_FIXTURE", "0")
    assert pipeline.fixture_not_allowed(db, case(True)) is True


def test_health_reports_whether_the_detector_is_installed(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient
    from app.main import app
    monkeypatch.setenv("PS03_PANELPILOT_MODEL", str(tmp_path / "missing.onnx")); monkeypatch.setenv("PS03_ALLOW_FIXTURE", "0")
    body = TestClient(app).get("/api/health").json()
    assert body["detector"]["installed"] is False and body["detector"]["ready"] is False
    assert body["fixtures_allowed"] is False
