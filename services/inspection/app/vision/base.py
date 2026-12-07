"""Vision provider interface. Providers return *observations only* (VisionFinding)."""
from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass, field
from typing import Optional, Protocol

from ..schemas import (
    BBox, EvidenceRef, ObservationState, Panel, Provenance, ShotCode, VisionFinding, DamageType,
)

# Panels a given exterior shot can legitimately speak about. Anything else a model returns is rejected.
PANELS_BY_SHOT: dict[ShotCode, list[Panel]] = {
    ShotCode.FRONT: [Panel.FRONT_BUMPER, Panel.BONNET, Panel.HEADLAMPS],
    ShotCode.FRONT_LEFT_45: [Panel.FRONT_BUMPER, Panel.BONNET, Panel.HEADLAMPS, Panel.LEFT_FRONT_DOOR],
    ShotCode.LEFT_SIDE: [Panel.LEFT_FRONT_DOOR, Panel.LEFT_REAR_DOOR],
    ShotCode.REAR_LEFT_45: [Panel.LEFT_REAR_DOOR, Panel.REAR_BUMPER, Panel.TAIL_LAMPS],
    ShotCode.REAR: [Panel.REAR_BUMPER, Panel.BOOT_TAILGATE, Panel.TAIL_LAMPS],
    ShotCode.REAR_RIGHT_45: [Panel.RIGHT_REAR_DOOR, Panel.REAR_BUMPER, Panel.TAIL_LAMPS],
    ShotCode.RIGHT_SIDE: [Panel.RIGHT_FRONT_DOOR, Panel.RIGHT_REAR_DOOR],
    ShotCode.FRONT_RIGHT_45: [Panel.FRONT_BUMPER, Panel.BONNET, Panel.HEADLAMPS, Panel.RIGHT_FRONT_DOOR],
    ShotCode.ROOF_AND_GLASS: [Panel.ROOF, Panel.WINDSHIELD],
    ShotCode.ENGINE_BAY: [],  # no dent panels; sent only for the view check
}

# Shots that may go to the external vision model. CHASSIS_NUMBER and ODOMETER are read locally and never leave.
VISION_SHOTS = set(PANELS_BY_SHOT)


@dataclass
class FrameInput:
    """One stored still handed to a provider."""

    frame_id: str
    shot_code: ShotCode
    jpeg_or_png: bytes
    mime_type: str
    attempt_id: str
    media_id: str  # the *recording* the timestamp belongs to
    timestamp_ms: int
    timestamp_verified: bool = False
    still_image: bool = False  # server-stored JPEG; does not verify a video timestamp
    capture_id: Optional[str] = None  # the customer's photo this came from, if it is a stored capture
    capture_type: str = "video_frame"  # video_frame | close_up | full_view | supporting_evidence


@dataclass
class ViewCheck:
    """What the model says the frame actually shows. The selected UI step is only a hint."""

    view: str  # a ShotCode value, or UNKNOWN
    confidence: Optional[float] = None
    whole_target_visible: Optional[bool] = None
    cues: str = ""
    visible_panels: list[str] = field(default_factory=list)
    panel_assessability: dict[str, str] = field(default_factory=dict)


@dataclass
class ProviderResult:
    findings: list[VisionFinding]
    provider: str
    model_id: str
    provenance: Provenance
    usage: dict = field(default_factory=dict)
    note: str = ""
    view: Optional[ViewCheck] = None
    raw_text: Optional[str] = None  # kept only in protected storage, never returned to customers


class VisionProvider(Protocol):
    name: str
    model_id: str
    provenance: Provenance

    def analyze_frame(self, frame: FrameInput) -> ProviderResult: ...


class ProviderUnavailable(RuntimeError):
    """Raised when a provider cannot run. `needed` names the exact env var or login."""

    def __init__(self, message: str, needed: str):
        super().__init__(message)
        self.needed = needed


def new_finding_id(frame_id: str, panel: Panel) -> str:
    return "f_" + hashlib.sha1(f"{frame_id}:{panel.value}:{uuid.uuid4().hex[:6]}".encode()).hexdigest()[:10]


def build_finding(
    frame: FrameInput,
    *,
    provider: str,
    model_id: str,
    provenance: Provenance,
    panel: Panel,
    state: ObservationState,
    confidence: Optional[float],
    bbox: Optional[dict],
    rationale: str,
    severity: Optional[int] = None,
    damage_type: Optional[DamageType] = None,
) -> VisionFinding:
    ev: list[EvidenceRef] = []
    if state in (ObservationState.DENT_FOUND, ObservationState.POSSIBLE_DENT, ObservationState.DAMAGE_FOUND, ObservationState.POSSIBLE_DAMAGE):
        ev = [
            EvidenceRef(
                attempt_id=frame.attempt_id,
                media_id=frame.media_id,
                shot_code=frame.shot_code,
                timestamp_ms=frame.timestamp_ms,
                timestamp_verified=frame.timestamp_verified,
                frame_id=frame.frame_id,
                bbox=BBox(**bbox) if bbox else None,
            )
        ]
    return VisionFinding(
        finding_id=new_finding_id(frame.frame_id, panel),
        panel=panel,
        state=state,
        damage_type=damage_type or (DamageType.DENT if ev else None),
        severity_proposal=severity if ev else None,
        confidence=confidence,
        rationale=rationale[:500],
        evidence=ev,
        provenance=provenance,
        provider=provider,
        model_id=model_id,
        frame_id=frame.frame_id,
        shot_code=frame.shot_code,
    )
