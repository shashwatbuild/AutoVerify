"""Customer report: retake/ok per angle, noticed items with the customer's own photo, nothing for escalated cases."""
import json

from test_api import FRD, REV, client, detail, fresh_case, submit


def report(cid, hdr):
    r = client.get(f"/api/cases/{cid}/report", headers=hdr)
    assert r.status_code == 200, r.text
    return r.json()


def test_report_shows_the_noticed_dent_with_the_customers_own_photo(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    rep = report(cid, hdr)
    assert rep["car"] == {"body": "hatch", "colour": "red"}   # the demo car has no model name, so no model year is shown
    assert [v["shot"] for v in rep["views"]] == ["FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45"]
    assert client.get(f"/api/cases/{cid}/attempts/{rep['views'][0]['attempt_id']}/frames/{rep['views'][0]['frame_id']}", headers=hdr).status_code == 200
    assert set(rep["shots"].values()) == {"ok"} and len(rep["shots"]) == 12
    n = rep["noticed"][0]
    assert n["title"] == "Possible dent" and n["where"] == "left front door" and n["shot"] == "LEFT_SIDE" and n["demo_sample"] is True
    assert n["box"] and n["attempt_id"] == a["attempt_id"]
    img = client.get(f"/api/cases/{cid}/attempts/{n['attempt_id']}/frames/{n['frame_id']}", headers=hdr)
    assert img.status_code == 200 and img.content[:4] == b"\x89PNG"
    blob = json.dumps(rep).lower()
    for bad in ("fraud", "media_id", "storage_key", "reasons", "confidence", "score", "fixture", "panelpilot"):
        assert bad not in blob


def test_missing_angles_are_marked_retake_and_noticed_items_on_them_are_dropped(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    submit(clip, cid, hdr, skip={"LEFT_SIDE", "REAR"})
    rep = report(cid, hdr)
    assert rep["shots"]["LEFT_SIDE"] == "retake" and rep["shots"]["REAR"] == "retake" and rep["shots"]["FRONT"] == "ok"
    assert not [n for n in rep["noticed"] if n["shot"] in ("LEFT_SIDE", "REAR")]
    assert "LEFT_SIDE" not in [v["shot"] for v in rep["views"]] and len(rep["views"]) == 6


def test_escalated_cases_show_nothing_that_hints_at_the_reason(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, front="HR 00 AB 4508", rear="HR 00 AB 4508", chassis="281296")
    assert detail(a["attempt_id"], FRD)["decision"]["workflow"] == "FRAUD_DESK"
    rep = report(cid, hdr)
    assert rep["noticed"] == [] and set(rep["shots"].values()) == {"ok"}


def test_a_customer_cannot_read_frames_or_reports_of_another_case_or_the_recording(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr)
    cid2, hdr2 = fresh_case("demo-dent-0002")
    d = detail(a["attempt_id"])
    fid = next(iter(d["frame_media_ids"]))
    assert client.get(f"/api/cases/{cid}/attempts/{a['attempt_id']}/frames/{fid}", headers=hdr2).status_code == 404
    assert client.get(f"/api/cases/{cid2}/attempts/{a['attempt_id']}/frames/{fid}", headers=hdr2).status_code == 404
    assert client.get(f"/api/cases/{cid}/report", headers=hdr2).status_code == 404
    assert client.get(f"/api/cases/{cid}/attempts/{a['attempt_id']}/frames/{fid}").status_code == 401
    assert client.get(f"/api/cases/{cid}/attempts/{a['attempt_id']}/frames/nope", headers=hdr).status_code == 404
    assert client.get(f"/api/evidence/{d['recording_media_id']}", headers=hdr).status_code == 403


def test_noticed_items_can_be_switched_off(clip, monkeypatch):
    monkeypatch.setenv("PS03_CUSTOMER_FINDINGS", "0")
    cid, hdr = fresh_case("demo-clean-0001")
    submit(clip, cid, hdr)
    assert report(cid, hdr)["noticed"] == []


def test_body_type_comes_from_the_declared_vehicle():
    from app.main import car_info
    from app.schemas import Case
    mk = lambda label, declared=None: car_info(Case(case_id="x", invite_code="y", plate_declared_masked="z", vehicle_label=label, declared=declared or {}))
    assert mk("Mahindra Scorpio · white")["body"] == "suv" and mk("Honda City · silver") == {"body": "sedan", "colour": "silver", "year": 2022}
    assert mk("Something Unknown · blue")["body"] == "hatch"
    assert mk("A B · red", {"model": "X1", "colour": "Black", "segment": "Compact SUV"}) == {"body": "suv", "colour": "black"}
