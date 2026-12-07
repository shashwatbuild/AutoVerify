from app.route_hints import route_review_issue


def test_absent_legacy_hints_add_no_new_reason():
    assert route_review_issue({}) is None


def test_missing_and_simulated_sensors_are_never_verified():
    for status in ("unavailable", "simulated", "verified", "anything"):
        assert route_review_issue({"routeStatus": status})["code"] == "ROUTE_UNVERIFIED"


def test_recovered_reverse_still_requires_review():
    assert route_review_issue({"routeStatus": "review_required", "routeReversals": 1})["code"] == "ROUTE_MOVEMENT_FLAG"


def test_missing_closure_is_recorded_even_when_other_readings_were_available():
    assert route_review_issue({"routeStatus": "monitored", "routeClosure": "unverified"})["code"] == "ROUTE_CLOSURE_UNVERIFIED"


def test_heading_return_is_not_claimed_as_physical_route_verification():
    assert route_review_issue({"routeStatus": "monitored", "routeClosure": "heading_return_observed"}) is None
