"""Client motion hints can add review reasons, never verify a physical walk."""

def route_review_issue(hints):
    status = hints.get("routeStatus")
    if status is None:
        return None  # older clients remain subject to normal direction review
    if status == "review_required":
        return {"code": "ROUTE_MOVEMENT_FLAG", "text": "Phone movement included a reverse turn or sensor gap. Review the continuous video and requested sides."}
    if status != "monitored":
        return {"code": "ROUTE_UNVERIFIED", "text": "Phone movement was unavailable or simulated. Verify the route and vehicle sides from the recorded evidence."}
    if hints.get("routeClosure") == "unverified":
        return {"code": "ROUTE_CLOSURE_UNVERIFIED", "text": "The final return to the front could not be measured. Review the continuous recording for complete coverage."}
    return None  # 'monitored' is still advisory; direction_status stays review_required
