from app.association import associate


def d(label, conf, frame, x=0.1, y=0.1, kind=None):
    return {"label": label, "confidence": conf, "frame": frame, "bbox": {"x": x, "y": y, "w": 0.1, "h": 0.1}, "capture_type": kind}


def test_one_damage_seen_in_a_close_up_and_a_full_view_is_one_finding_with_both_images_as_evidence():
    out = associate("FRONT", [d("scratch", 0.62, 3, kind="full_view"), d("scratch", 0.81, 7, x=0.5, y=0.4, kind="close_up")])
    assert len(out) == 1
    f = out[0]
    assert f["confidence"] == 0.81 and f["frame"] == 7 and f["merged_from"] == 2
    assert {e["frame"] for e in f["evidence"]} == {3, 7} and {e["capture_type"] for e in f["evidence"]} == {"full_view", "close_up"}
    assert f["verified_correspondence"] is False and f["needs_review"] is True and "LOW_MODEL_CONFIDENCE" in f["review_reasons"]


def test_two_separate_damages_in_one_image_stay_two_findings():
    out = associate("LEFT_SIDE", [d("dent", 0.7, 2, x=0.1), d("dent", 0.6, 2, x=0.7)])
    assert len(out) == 2 and all(f["merged_from"] == 1 for f in out)


def test_the_count_is_never_lower_than_the_busiest_image_and_uncertain_pairings_are_flagged():
    out = associate("REAR", [d("scratch", 0.9, 1), d("scratch", 0.5, 1, x=0.6), d("scratch", 0.7, 4)])
    assert len(out) == 2                     # two scratches in frame 1, so at least two exist
    merged = [f for f in out if f["merged_from"] == 2]
    assert len(merged) == 1 and merged[0]["needs_review"] is True and "order only" in merged[0]["reasoning"]


def test_different_damage_types_never_merge_and_ids_are_stable():
    first = associate("FRONT", [d("dent", 0.8, 1), d("scratch", 0.8, 1)])
    again = associate("FRONT", [d("dent", 0.8, 1), d("scratch", 0.8, 1)])
    assert sorted(f["label"] for f in first) == ["dent", "scratch"]
    assert [f["finding_id"] for f in first] == [f["finding_id"] for f in again]
    assert associate("FRONT", []) == []


def test_below_ninety_requires_review_and_boundary_is_not_rounded_up():
    for confidence in (0.25, 0.89999):
        finding = associate("FRONT", [d("dent", confidence, 6)])[0]
        assert finding["needs_review"] and "LOW_MODEL_CONFIDENCE" in finding["review_reasons"]
    finding = associate("FRONT", [d("dent", 0.9, 6)])[0]
    assert not finding["needs_review"] and not finding["review_reasons"]
