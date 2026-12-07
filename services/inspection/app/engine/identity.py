"""Identity comparison. Observed text is kept apart from the declaration.

A *substitution* is exactly one differing character between strings of the same length.
Insertions, deletions, transpositions and blanket 0/O style folding are NOT safe matches.
Unreadable values are never compared (a missing read is not a mismatch).
"""
from __future__ import annotations

import re
from enum import StrEnum
from typing import Optional

from ..schemas import IdentityObservations


class Match(StrEnum):
    MATCH = "MATCH"
    SLIP = "SLIP"  # exactly one substituted character
    DIFFER = "DIFFER"
    UNREADABLE = "UNREADABLE"


def normalize(value: Optional[str]) -> Optional[str]:
    """Strip whitespace/punctuation and upper-case. Never coerces to numbers (keeps leading zeros)."""
    if value is None:
        return None
    text = re.sub(r"[\s\-\.]+", "", str(value)).upper()
    return text or None


def compare(read: Optional[str], declared: Optional[str]) -> Match:
    r, d = normalize(read), normalize(declared)
    if r is None or d is None:
        return Match.UNREADABLE
    if r == d:
        return Match.MATCH
    if len(r) == len(d) and sum(a != b for a, b in zip(r, d)) == 1:
        return Match.SLIP
    return Match.DIFFER


class IdentityOutcome(StrEnum):
    NOT_CHECKED = "NOT_CHECKED"  # identity pass did not run. Routes to human review, never a reshoot.
    VERIFIED = "VERIFIED"
    OCR_SLIP_TOLERATED = "OCR_SLIP_TOLERATED"  # plate slip + matching chassis. No reshoot, no fraud.
    PLATE_UNREADABLE = "PLATE_UNREADABLE"
    CHASSIS_UNREADABLE = "CHASSIS_UNREADABLE"
    BOTH_UNREADABLE = "BOTH_UNREADABLE"
    PLATE_OK_CHASSIS_DIFFERS = "PLATE_OK_CHASSIS_DIFFERS"  # identity reviewer
    PLATE_DIFFERS_CHASSIS_OK = "PLATE_DIFFERS_CHASSIS_OK"  # identity reviewer (provisional, owner sign-off)
    PLATE_CONFLICT = "PLATE_CONFLICT"  # front vs rear readable reads disagree -> identity reviewer
    BOTH_DIFFER = "BOTH_DIFFER"  # wrong-vehicle suspicion -> fraud desk


def resolve(obs: IdentityObservations) -> tuple[IdentityOutcome, Match, Match]:
    if not obs.checked:
        return IdentityOutcome.NOT_CHECKED, Match.UNREADABLE, Match.UNREADABLE
    if obs.plate_conflict:
        return IdentityOutcome.PLATE_CONFLICT, Match.DIFFER, Match.UNREADABLE
    plate = compare(obs.plate_read, obs.plate_declared)
    chassis = compare(obs.chassis_read, obs.chassis_declared)

    if plate is Match.UNREADABLE and chassis is Match.UNREADABLE:
        return IdentityOutcome.BOTH_UNREADABLE, plate, chassis
    if chassis is Match.UNREADABLE:
        return IdentityOutcome.CHASSIS_UNREADABLE, plate, chassis
    if plate is Match.UNREADABLE:
        return IdentityOutcome.PLATE_UNREADABLE, plate, chassis

    if chassis is Match.DIFFER:
        # Chassis is the strongest check; a plate slip cannot rescue it.
        if plate is Match.DIFFER:
            return IdentityOutcome.BOTH_DIFFER, plate, chassis
        return IdentityOutcome.PLATE_OK_CHASSIS_DIFFERS, plate, chassis
    # chassis MATCH from here (a chassis "SLIP" is not an allowed tolerance: treat as differ)
    if chassis is Match.SLIP:
        return (
            IdentityOutcome.BOTH_DIFFER if plate is Match.DIFFER else IdentityOutcome.PLATE_OK_CHASSIS_DIFFERS,
            plate,
            chassis,
        )
    if plate is Match.MATCH:
        return IdentityOutcome.VERIFIED, plate, chassis
    if plate is Match.SLIP:
        return IdentityOutcome.OCR_SLIP_TOLERATED, plate, chassis
    return IdentityOutcome.PLATE_DIFFERS_CHASSIS_OK, plate, chassis
