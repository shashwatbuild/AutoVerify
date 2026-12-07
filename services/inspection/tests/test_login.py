"""Customer sign-in: mobile number + one-time code, then straight to the inspection."""
from fastapi.testclient import TestClient

from app.main import app, db
from app.schemas import Case

client = TestClient(app)


def _customer(cid: str, mobile: str) -> None:
    """Other tests may reset the store, so each test makes its own customer."""
    db.put("cases", cid, Case(case_id=cid, invite_code=f"inv-{cid}", plate_declared_masked="MH 53 ** 3282", vehicle_label="Hyundai i20 · white",
                              customer_name="A**** V****", mobile=mobile, mobile_masked=mobile[:2] + "XXXXX" + mobile[-3:]).model_dump(mode="json"))


def test_login_returns_the_car_and_a_working_token():
    _customer("DEMO-0001", "9876500001")
    r = client.post("/api/auth/otp", json={"mobile": "9876500001"})
    assert r.status_code == 200 and r.json()["sent"] is True
    otp = r.json().get("demo_otp")
    assert otp  # demo mode shows the code so a tester can sign in
    r = client.post("/api/auth/login", json={"mobile": "+91 98765 00001", "otp": otp})
    assert r.status_code == 200
    body = r.json()
    assert body["case"]["case_id"] == "DEMO-0001" and body["case"]["car"]["body"] == "hatch"
    assert client.get("/api/cases/DEMO-0001/status", headers={"Authorization": f"Bearer {body['token']}"}).status_code == 200


def test_wrong_code_and_unknown_number():
    _customer("DEMO-0002", "9876500002")
    client.post("/api/auth/otp", json={"mobile": "9876500002"})
    assert client.post("/api/auth/login", json={"mobile": "9876500002", "otp": "000000"}).status_code == 401
    # a number that has no case gets exactly the same answer as a known one (a code is sent to any valid mobile)
    r = client.post("/api/auth/otp", json={"mobile": "9000000000"})
    assert r.status_code == 200 and r.json()["sent"] is True
    assert client.post("/api/auth/login", json={"mobile": "9000000000", "otp": "000000"}).status_code == 401   # still needs the right code


def test_code_is_single_use_and_locks_after_five_tries():
    _customer("DEMO-0003", "9876500003"); _customer("DEMO-0004", "9876500004")
    client.post("/api/auth/otp", json={"mobile": "9876500003"})
    for _ in range(5):
        client.post("/api/auth/login", json={"mobile": "9876500003", "otp": "111111"})
    assert client.post("/api/auth/login", json={"mobile": "9876500003", "otp": "123456"}).status_code == 401
    r = client.post("/api/auth/otp", json={"mobile": "9876500004"})
    assert client.post("/api/auth/login", json={"mobile": "9876500004", "otp": r.json()["demo_otp"]}).status_code == 200
    assert client.post("/api/auth/login", json={"mobile": "9876500004", "otp": r.json()["demo_otp"]}).status_code == 401


def test_demo_reset_lets_a_finished_case_start_again():
    _customer("DEMO-0005", "9876500005")
    r = client.post("/api/auth/otp", json={"mobile": "9876500005"})
    tok = client.post("/api/auth/login", json={"mobile": "9876500005", "otp": r.json()["demo_otp"]}).json()["token"]
    c = Case(**db.get("cases", "DEMO-0005")); c.state = "REVIEW_PENDING"; c.rc = {"confirmed": True, "fields": {"make": {"value": "X"}}}; db.put("cases", "DEMO-0005", c.model_dump(mode="json"))
    out = client.post("/api/demo/case/DEMO-0005/reset", headers={"Authorization": f"Bearer {tok}"})
    assert out.status_code == 200 and out.json()["state"] == "DRAFT"
    assert out.json()["rc"]["state"] == "none"   # every demo run starts at the RC photo
    r2 = client.post("/api/auth/otp", json={"mobile": "9876500005"})   # the reset case must still be loadable: signing in lists and parses every case
    assert client.post("/api/auth/login", json={"mobile": "9876500005", "otp": r2.json()["demo_otp"]}).status_code == 200
    row = db.get("cases", "DEMO-0005"); row["rc"] = None; db.put("cases", "DEMO-0005", row)   # an already-stored null (as written by the earlier bug) is repaired on read
    r3 = client.post("/api/auth/otp", json={"mobile": "9876500005"})
    assert client.post("/api/auth/login", json={"mobile": "9876500005", "otp": r3.json()["demo_otp"]}).status_code == 200
    assert client.post("/api/demo/case/DEMO-0001/reset", headers={"Authorization": f"Bearer {tok}"}).status_code == 404   # only your own case


def _jpeg(color=(120, 120, 120), noise=False):
    import io, random
    from PIL import Image
    im = Image.new("RGB", (320, 240), color)
    if noise:
        px = im.load()
        for x in range(320):
            for y in range(240):
                px[x, y] = tuple((c + random.randint(-60, 60)) % 256 for c in color)
    b = io.BytesIO(); im.save(b, "JPEG"); return b.getvalue()


def test_check_photo_says_what_to_fix_without_leaking_anything():
    _customer("DEMO-0006", "9876500006")
    r = client.post("/api/auth/otp", json={"mobile": "9876500006"})
    h = {"Authorization": "Bearer " + client.post("/api/auth/login", json={"mobile": "9876500006", "otp": r.json()["demo_otp"]}).json()["token"]}
    dark = client.post("/api/cases/DEMO-0006/check-photo", headers=h, data={"shot_code": "LEFT_SIDE"}, files={"image": ("a.jpg", _jpeg((5, 5, 5)), "image/jpeg")}).json()
    assert dark["ok"] is False and dark["issues"][0]["code"] == "DARK"
    flat = client.post("/api/cases/DEMO-0006/check-photo", headers=h, data={"shot_code": "LEFT_SIDE"}, files={"image": ("a.jpg", _jpeg(), "image/jpeg")}).json()
    assert flat["ok"] is False and flat["issues"][0]["code"] == "BLURRY"
    assert client.post("/api/cases/DEMO-0001/check-photo", headers=h, data={"shot_code": "LEFT_SIDE"}, files={"image": ("a.jpg", _jpeg(), "image/jpeg")}).status_code == 404
    odo = client.post("/api/cases/DEMO-0006/check-photo", headers=h, data={"shot_code": "ODOMETER"}, files={"image": ("a.jpg", _jpeg(noise=True), "image/jpeg")}).json()
    assert odo["ok"] is False and odo["issues"][0]["code"] == "ODOMETER_UNREADABLE"   # a noisy picture with no digits is not an odometer


def test_car_photo_is_found_for_any_model_without_the_network(tmp_path, monkeypatch):
    from app import car_photos
    monkeypatch.setenv("PS03_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(car_photos, "cutout", lambda data: b"RIFFxxxxWEBP")   # the real cut-out model is not downloaded in tests
    import io
    from PIL import Image
    buf = io.BytesIO(); Image.new("RGB", (1300, 800), (90, 90, 90)).save(buf, "JPEG")
    calls = []
    def fake_search(q):
        calls.append(q)
        return [
            {"title": "File:BMW 3 Series interior.jpg", "w": 3000, "h": 2000, "thumb": "x", "license": "CC BY-SA 4.0", "author": "A", "source": "s"},
            {"title": "File:BMW 3 Series (F30) rally.jpg", "w": 3000, "h": 2000, "thumb": "x", "license": "CC BY-SA 4.0", "author": "A", "source": "s"},
            {"title": "File:2019 BMW 3 Series front view.jpg", "w": 3000, "h": 2000, "thumb": "x", "license": "CC BY-SA 4.0", "author": "Ann", "source": "http://src"},
            {"title": "File:BMW 3 Series nonfree front.jpg", "w": 3000, "h": 2000, "thumb": "x", "license": "All rights reserved", "author": "B", "source": "s"},
        ]
    r = car_photos.lookup("BMW 3 Series · black", search=fake_search, download=lambda u: buf.getvalue())
    assert r["url"] == "/api/car-photos/bmw-3-series.webp" and r["cutout"] is False and r["author"] == "Ann" and r["license"].startswith("CC BY")
    again = car_photos.lookup("BMW 3 Series · black", search=lambda q: 1 / 0, download=lambda u: 1 / 0)   # second time: from disk, no network
    assert again["url"] == r["url"] and len(calls) == 1
    assert car_photos.lookup("Hyundai Creta · grey")["url"].startswith("/cars/creta")   # popular Indian models ship with the app
    none = car_photos.lookup("Zzz Nothing · red", search=lambda q: [], download=lambda u: b"")
    assert none == {}


def test_car_photo_endpoint_is_private_and_file_route_is_safe():
    _customer("DEMO-0007", "9876500007")
    r = client.post("/api/auth/otp", json={"mobile": "9876500007"})
    h = {"Authorization": "Bearer " + client.post("/api/auth/login", json={"mobile": "9876500007", "otp": r.json()["demo_otp"]}).json()["token"]}
    assert client.get("/api/cases/DEMO-0007/car-photo").status_code == 401
    assert client.get("/api/cases/DEMO-0001/car-photo", headers=h).status_code == 404
    assert client.get("/api/car-photos/..%2f..%2fetc.jpg").status_code in (404, 422)
    assert client.get("/api/car-photos/not-there.jpg").status_code == 404


def test_car_photo_prefers_the_customers_model_year():
    from app import car_photos
    mk = lambda t: {"title": t, "w": 3000, "h": 2000, "thumb": "x", "license": "CC BY-SA 4.0", "author": "A", "source": "s"}
    res = [mk("File:2008 Toyota Fortuner front.jpg"), mk("File:2021 Toyota Fortuner front.jpg"), mk("File:Toyota Fortuner front.jpg")]
    assert car_photos.pick_best("Toyota Fortuner", res, 2021)["title"].startswith("File:2021")
    assert car_photos.pick_best("Toyota Fortuner", res, 2008)["title"].startswith("File:2008")
    assert car_photos.pick_best("Toyota Fortuner", res) is not None   # no year given: still works


def test_mobile_lookup_shows_the_car_only_in_demo_mode(monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app)
    db.put("cases", "LOOKUP-1", Case(case_id="LOOKUP-1", invite_code="inv-lookup-1", plate_declared_masked="KA 05 ** 4821", vehicle_label="Honda City \u00b7 white",
                                     customer_name="Imran Sheikh", mobile="9876500777", mobile_masked="98XXXXX777",
                                     declared={"plate_declared": "KA 05 MN 4821"}).model_dump(mode="json"))
    monkeypatch.setenv("PS03_ENV", "test"); monkeypatch.setenv("PS03_DEMO_MODE", "1")
    r = c.get("/api/auth/lookup?mobile=98765 00777").json()
    assert r["found"] and r["vehicle"] == "Honda City" and r["plate"] == "KA 05 MN 4821" and r["name"] == "Imran Sheikh" and r["colour"] == "white"
    assert c.get("/api/auth/lookup?mobile=9000000000").json() == {"found": False}
    monkeypatch.setenv("PS03_ENV", "prod")                      # a real deployment never tells who owns which car before sign-in
    assert c.get("/api/auth/lookup?mobile=9876500777").status_code == 404
