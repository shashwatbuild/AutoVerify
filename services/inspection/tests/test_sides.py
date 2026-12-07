"""Left and right must never be the same side twice."""
import io
import random

import pytest
from PIL import Image

from app import checks
from app.schemas import ShotCode
from test_api import client, detail, fresh_case, submit


def blocks(seed: int) -> bytes:
    """A distinctive synthetic 'scene': random coloured blocks. Different seeds look different; the same seed is identical."""
    rnd = random.Random(seed)
    im = Image.new("RGB", (640, 480))
    px = im.load()
    cells = {(x, y): tuple(rnd.randint(0, 255) for _ in range(3)) for x in range(16) for y in range(12)}
    for x in range(640):
        for y in range(480):
            px[x, y] = cells[(x // 40, y // 40)]
    b = io.BytesIO(); im.save(b, "PNG")
    return b.getvalue()


SEEDS = {c.value: 100 + i for i, c in enumerate(ShotCode)}


def scene(code):
    return blocks(SEEDS[code])


@pytest.fixture(autouse=True)
def side_check_on(monkeypatch):
    monkeypatch.setenv("PS03_SIDE_CHECK", "1")


def reasons(aid, shot):
    return detail(aid)["shot_checks"][shot]["reasons"]


def test_the_same_side_shot_twice_is_flagged_on_the_later_shot_and_asks_for_the_other_side(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    same = blocks(7)
    a, _ = submit(clip, cid, hdr, exterior=lambda c: same if c in ("LEFT_SIDE", "RIGHT_SIDE") else scene(c))
    d = detail(a["attempt_id"])
    assert "SAME_SIDE" in reasons(a["attempt_id"], "RIGHT_SIDE") and "SAME_SIDE" not in reasons(a["attempt_id"], "LEFT_SIDE")
    assert d["shot_checks"]["RIGHT_SIDE"]["same_side_as"] == "LEFT_SIDE" and d["shot_checks"]["RIGHT_SIDE"]["same_side_hash_distance"] <= 8
    assert d["decision"]["recommendation"] == "RESHOOT" and "UNUSABLE_SHOT:RIGHT_SIDE:SAME_SIDE" in d["decision"]["reasons"]
    st = client.get(f"/api/cases/{cid}/status", headers=hdr).json()
    assert st["reshoot_shots"] == ["RIGHT_SIDE"] and "other side" in st["message"]
    assert "SAME_SIDE" not in str(d["decision"]["reasons"]).replace("UNUSABLE_SHOT:RIGHT_SIDE:SAME_SIDE", "")


def test_two_genuinely_different_sides_are_not_flagged(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, exterior=scene)
    assert not any("SAME_SIDE" in c["reasons"] for c in detail(a["attempt_id"])["shot_checks"].values())


def test_compass_alone_keeps_different_scenes_uncertain_instead_of_claiming_same_side(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    a, _ = submit(clip, cid, hdr, exterior=scene, headings={"LEFT_SIDE": 90, "RIGHT_SIDE": 100})
    chk = detail(a["attempt_id"])["shot_checks"]["RIGHT_SIDE"]
    assert "SAME_SIDE" not in chk["reasons"] and "SIDE_IDENTITY_UNCERTAIN" in chk["unverified"] and not chk["usable"]
    cid2, hdr2 = fresh_case("demo-dent-0002")
    b, _ = submit(clip, cid2, hdr2, exterior=scene, headings={"LEFT_SIDE": 90, "RIGHT_SIDE": 270})     # a proper half turn
    assert "SAME_SIDE" not in reasons(b["attempt_id"], "RIGHT_SIDE")


def test_heading_wraps_around_north():
    assert checks.circ_diff(350, 10) == 20 and checks.circ_diff(0, 180) == 180 and checks.circ_diff(90, 270) == 180


def test_synthetic_streams_are_not_checked(clip):
    cid, hdr = fresh_case("demo-clean-0001")
    same = blocks(7)
    a, _ = submit(clip, cid, hdr, exterior=lambda c: same, device={"synthetic_stream": True})
    assert not any("SAME_SIDE" in c["reasons"] for c in detail(a["attempt_id"])["shot_checks"].values())


def test_the_check_can_be_switched_off(clip, monkeypatch):
    monkeypatch.setenv("PS03_SIDE_CHECK", "0")
    cid, hdr = fresh_case("demo-clean-0001")
    same = blocks(7)
    a, _ = submit(clip, cid, hdr, exterior=lambda c: same if c in ("LEFT_SIDE", "RIGHT_SIDE") else scene(c))
    assert "SAME_SIDE" not in reasons(a["attempt_id"], "RIGHT_SIDE")


def test_dhash_is_stable_for_the_same_picture_and_far_apart_for_different_ones():
    assert checks.hamming(checks.dhash(blocks(1)), checks.dhash(blocks(1))) == 0
    assert checks.hamming(checks.dhash(blocks(1)), checks.dhash(blocks(2))) > 16
