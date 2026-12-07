# Challenge acceptance T1-T10

Modes: **FIXTURE** = real API flow, synthetic images, fixture provider (tests the pipeline, not model skill). **BLIND TEXT** = blind evaluator on an evaluation-set case. **REAL VIDEO** = real recording + real model.

| T | mode | case | expected | observed | result |
|---|---|---|---|---|---|
| T1 | FIXTURE | DEMO-0001 | every check recorded; identity verified by local OCR; fixture dent is held for a person | workflow=HUMAN_REVIEW reasons=['UNCERTAIN_FINDING:LEFT_FRONT_DOOR'] checks=12 | PASS |
| T3 | FIXTURE | DEMO-0001 (2 skipped; lighting not dark in fixture) | ONE message naming both missing shots | state=RESHOOT_REQUIRED shots=['LEFT_SIDE', 'REAR'] | PASS |
| T4 | FIXTURE | DEMO-0001 plate ...3283 vs ...3282 | no re-shoot, no fraud, slip annotated | annotations=['PLATE_OCR_SLIP_TOLERATED'] reshoot=[] | PASS |
| T5 | FIXTURE | DEMO-0001 wrong plate+chassis | fraud desk with evidence; customer told only a surveyor will visit | FRAUD_DESK evidence=3 frames; customer='Thank you. A surveyor will contact you to complete the inspection in person.' | PASS |
| T6 | FIXTURE (staging data) | DEMO-0002 staged 85 h | metadata gap flagged, fraud desk instead of approval | FRAUD_DESK age=85.0 | PASS |
| T7 | FIXTURE (synthetic frames) | DEMO-0002 | fraud desk; not approved | FRAUD_DESK kinds=['moire', 'screen_edge'] | PASS |
| T8 | FIXTURE | DEMO-0001 left side skipped | RESHOOT insisting on the missing angle; never approves | RESHOOT shots=['LEFT_SIDE'] | PASS |
| T9 | FIXTURE (injected observation) | DEMO-0001 | REJECT recommendation pending reviewer confirmation; customer not told yet | REJECT REVIEWER_CONFIRM_REJECT confirmed=False | PASS |
| T10 | FIXTURE (missing shot only; fixture cannot see scratches) | DEMO-0002 | missing shot detected, right re-shoot requested | RESHOOT_REQUIRED shots=['REAR_LEFT_45'] | PASS |
| T10 | REAL VIDEO | (none recorded) | detects the staged missing shot AND a real scratch | PENDING: needs a real recording of a real car with a real mark | PENDING |

Pass: 9, fail: 0, pending: 1

Reproduce: `cd services/inspection && .venv/bin/python -m pytest tests/test_acceptance_t1_t10.py -q`
