"""Self-serve journey before the camera: any mobile -> OTP -> draft case -> RC photos -> confirm. Insurer cases keep their own data."""
import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import identity_ocr
from app.main import app, db, storage
from app.schemas import Case

client = TestClient(app)
LINES = [("Regn. No: MH12AB1234", .95), ("Chassis No: MA3FJEB1S00123456", .93), ("Engine No: K12MN1234567", .9), ("Maker's Name: MARUTI SUZUKI INDIA LTD", .92),
         ("Model: SWIFT VXI", .9), ("Fuel Used: PETROL", .9), ("Colour: WHITE", .9), ("Date of Regn: 15-03-2021", .9), ("Owner Name: RAHUL SHARMA", .9)]


def _jpeg(size=(640, 400)):
    b = io.BytesIO(); Image.new("RGB", size, (200, 190, 180)).save(b, "JPEG"); return b.getvalue()


def _signin(mobile: str) -> tuple[dict, dict]:
    r = client.post("/api/auth/otp", json={"mobile": mobile})
    assert r.status_code == 200
    out = client.post("/api/auth/login", json={"mobile": mobile, "otp": r.json()["demo_otp"]})
    assert out.status_code == 200, out.text
    return {"Authorization": "Bearer " + out.json()["token"]}, out.json()["case"]


def test_otp_needs_a_valid_indian_mobile_and_goes_to_any_valid_number():
    assert client.post("/api/auth/otp", json={"mobile": "5876543210"}).status_code == 400    # must start 6 to 9
    assert client.post("/api/auth/otp", json={"mobile": "98765432ab"}).status_code == 400
    assert client.post("/api/auth/otp", json={"mobile": "+91 98765 43210"}).status_code == 200


def test_a_new_number_starts_a_draft_self_serve_case_and_signs_in_again_to_the_same_one():
    h, case = _signin("9123456701")
    assert case["case_id"].startswith("SELF-") and case["state"] == "DRAFT" and case["vehicle"] == "Your car" and case["plate"] == "Pending RC"
    assert case["rc"]["state"] == "none" and case["rc"]["self_serve"] is True
    again = _signin("9123456701")[1]
    assert again["case_id"] == case["case_id"]
    stored = Case(**db.get("cases", case["case_id"]))
    assert stored.seeded is False and stored.trigger == "SELF_SERVE" and stored.mobile_masked == "91XXXXX701"


def test_rc_photos_are_stored_privately_and_read_into_fields(monkeypatch):
    monkeypatch.setattr(identity_ocr, "_rc_lines", lambda data: LINES)
    h, case = _signin("9123456702"); cid = case["case_id"]
    r = client.post(f"/api/cases/{cid}/rc", headers=h, files={"front": ("f.jpg", _jpeg(), "image/jpeg"), "back": ("b.jpg", _jpeg(), "image/jpeg")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["fields"]["registration_no"]["value"] == "MH12AB1234" and body["chassis_last6"] == "123456" and body["readable"] is True
    assert storage.exists(f"cases/{cid}/rc/front.jpg") and storage.exists(f"cases/{cid}/rc/back.jpg")
    status = client.get(f"/api/cases/{cid}/status", headers=h).json()
    assert status["rc"]["state"] == "read" and status["rc"]["fields"]["model"]["value"] == "Swift VXI"


def test_rc_endpoint_guards(monkeypatch):
    monkeypatch.setattr(identity_ocr, "_rc_lines", lambda data: LINES)
    h, case = _signin("9123456703"); cid = case["case_id"]
    other = _signin("9123456704")[1]["case_id"]
    assert client.post(f"/api/cases/{other}/rc", headers=h, files={"front": ("f.jpg", _jpeg(), "image/jpeg")}).status_code == 404    # only your own case
    assert client.post(f"/api/cases/{cid}/rc", files={"front": ("f.jpg", _jpeg(), "image/jpeg")}).status_code == 401
    assert client.post(f"/api/cases/{cid}/rc", headers=h, files={"front": ("f.jpg", b"not an image", "image/jpeg")}).status_code == 400
    assert client.post(f"/api/cases/{cid}/rc", headers=h, files={"back": ("b.jpg", _jpeg(), "image/jpeg")}).status_code == 422    # the front is required


def test_an_unreadable_photo_still_lets_the_customer_type_the_details(monkeypatch):
    monkeypatch.setattr(identity_ocr, "_rc_lines", lambda data: [])
    h, case = _signin("9123456705"); cid = case["case_id"]
    r = client.post(f"/api/cases/{cid}/rc", headers=h, files={"front": ("f.jpg", _jpeg(), "image/jpeg")})
    assert r.status_code == 200 and r.json()["readable"] is False and r.json()["fields"]["registration_no"]["value"] is None


DECLARE = {"plate": "mh12ab1234", "chassis_last6": "123456", "chassis_full": "MA3FJEB1S00123456", "make": "Maruti Suzuki", "model": "Swift VXI",
           "colour": "White", "fuel": "Petrol", "year": 2021, "edited": ["model"]}


def test_confirming_the_rc_fills_a_self_serve_case():
    h, case = _signin("9123456706"); cid = case["case_id"]
    bad = client.post(f"/api/cases/{cid}/declare", headers=h, json={**DECLARE, "plate": "12345"})
    assert bad.status_code == 422
    assert client.post(f"/api/cases/{cid}/declare", headers=h, json={**DECLARE, "chassis_last6": "12345"}).status_code == 422
    r = client.post(f"/api/cases/{cid}/declare", headers=h, json=DECLARE)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["vehicle"] == "Maruti Suzuki Swift VXI · white · 2021" and out["plate"] == "MH 12 ** 1234" and out["rc"]["state"] == "confirmed"
    stored = Case(**db.get("cases", cid))
    assert stored.declared["plate_declared"] == "MH 12 AB 1234" and stored.declared["chassis_last6"] == "123456" and stored.declared["rc_source"] == "RC_OCR"
    assert stored.declared["rc_edited"] == ["model"] and stored.declared["fuel"] == "Petrol"


def test_an_insurer_case_keeps_its_own_data_and_a_difference_is_only_flagged():
    cid = "INS-RCTEST1"
    db.put("cases", cid, Case(case_id=cid, invite_code="inv-rctest1", plate_declared_masked="KA 05 ** 4821", vehicle_label="Honda City · white", seeded=False, trigger="NEW_BUSINESS",
                              mobile="9123456707", mobile_masked="91XXXXX707", declared={"plate_declared": "KA 05 MN 4821", "chassis_last6": "318254", "make": "Honda", "model": "City"}).model_dump(mode="json"))
    h, case = _signin("9123456707")
    assert case["case_id"] == cid and case["rc"]["state"] == "none"
    r = client.post(f"/api/cases/{cid}/declare", headers=h, json={**DECLARE, "plate": "KA05MN4822", "chassis_last6": "318254", "chassis_full": None, "make": "Honda", "model": "City"})
    assert r.status_code == 200
    out = r.json()
    assert out["plate"] == "KA 05 ** 4821" and out["vehicle"] == "Honda City · white"           # nothing overwritten
    assert "mismatch" not in str(out)                                                         # neutral for the customer
    stored = Case(**db.get("cases", cid))
    assert stored.declared["plate_declared"] == "KA 05 MN 4821" and stored.rc["mismatch"] == ["registration"]
    assert any(e["event"] == "RC_DIFFERS" for e in stored.timeline)
