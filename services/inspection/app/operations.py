"""Staff-only aggregate operations data; no evidence, customer identifiers or secrets."""
import os
from collections import Counter


def summary(db):
    calls = [c for r in db.list("usage") for c in r.get("calls", [])]
    calls += [c for j in db.list("scan_jobs") for c in j.get("vision_usage", [])]
    billed = [c for c in calls if not c.get("cached") and c.get("provenance") == "REAL_MODEL"]
    tokens_in = sum(c.get("promptTokenCount", 0) for c in billed)
    tokens_out = sum(c.get("candidatesTokenCount", 0) + c.get("thoughtsTokenCount", 0) for c in billed)
    price = None
    if os.environ.get("PS03_PRICE_IN_PER_M") and os.environ.get("PS03_PRICE_OUT_PER_M"):
        price = {"amount": round((tokens_in*float(os.environ["PS03_PRICE_IN_PER_M"]) + tokens_out*float(os.environ["PS03_PRICE_OUT_PER_M"]))/1_000_000, 6),
                 "currency": os.environ.get("PS03_PRICE_CURRENCY", "unspecified")}
    return {"case_states": dict(Counter(c["state"] for c in db.list("cases"))),
            "analysis_jobs": dict(Counter(j["status"] for j in db.list("analysis_jobs"))),
            "section_jobs": dict(Counter(j["status"] for j in db.list("scan_jobs"))),
            "message_delivery": dict(Counter(j["status"] for j in db.list("outbox"))),
            "usage": {"provider_calls": len(billed), "cache_hits": sum(bool(c.get("cached")) for c in calls),
                      "fixture_calls": sum(c.get("provenance") == "FIXTURE" and not c.get("cached") for c in calls),
                      "legacy_calls_unclassified": sum("provenance" not in c and not c.get("cached") for c in calls), "input_tokens": tokens_in,
                      "output_and_thinking_tokens": tokens_out, "configured_token_cost": price,
                      "note": "Token cost excludes storage, decoding, egress and human review. Fixture calls do not establish real-car latency or accuracy."}}
