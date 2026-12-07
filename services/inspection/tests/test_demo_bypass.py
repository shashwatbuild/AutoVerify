"""Demo only: views 9 to 12 can be skipped with `demo_bypass`, and only while demo mode is on."""
from app import insurer
from test_api import FRD, detail, fresh_case, submit

BYPASS = {"ROOF_AND_GLASS", "ODOMETER", "CHASSIS_NUMBER", "ENGINE_BAY"}


def _reasons(clip, **kw):
    cid, hdr = fresh_case("demo-clean-0001")
    a, r = submit(clip, cid, hdr, skip=BYPASS, **kw)
    assert r.status_code == 200, r.text
    return " ".join(detail(a["attempt_id"], FRD)["decision"]["reasons"])


def test_demo_bypass_views_are_not_counted_as_missing(clip):
    reasons = _reasons(clip, skip_reason="demo_bypass")
    assert "MISSING_SHOTS" not in reasons, reasons


def test_an_ordinary_skip_of_the_same_views_is_still_missing(clip):
    assert "MISSING_SHOTS" in _reasons(clip, skip_reason="customer_cannot_capture")


def test_the_bypass_does_nothing_outside_demo_mode(clip, monkeypatch):
    monkeypatch.setattr(insurer, "demo_mode", lambda: False)
    assert "MISSING_SHOTS" in _reasons(clip, skip_reason="demo_bypass")


def _final(cid, hdr):
    import time
    from test_api import client
    for _ in range(90):
        j = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
        if j.get("state") != "ANALYZING":
            return j
        time.sleep(1)
    raise AssertionError("analysis did not finish")


def test_demo_bypass_end_to_end_does_not_ask_for_the_chassis_or_the_other_left_out_views(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    submit(clip, cid, hdr, skip=BYPASS, skip_reason="demo_bypass")
    final = _final(cid, hdr)
    assert not (set(final["reshoot_shots"]) & BYPASS), final
    assert final["state"] == "REVIEW_PENDING", final


def test_an_ordinary_chassis_skip_still_asks_for_the_chassis(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    submit(clip, cid, hdr, skip=BYPASS, skip_reason="customer_cannot_capture")
    assert "CHASSIS_NUMBER" in _final(cid, hdr)["reshoot_shots"]
