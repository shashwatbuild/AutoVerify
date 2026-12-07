"""Typed contracts for PS-03.

Layering (kept deliberately separate):
  * Evidence        - what was captured (media, shot marks, frames).
  * Observations    - what was *seen*: model findings, identity reads, fraud signals.
                      Produced by vision/OCR/metadata code. Never decides anything.
  * Decision        - what rules *do* with observations (app/engine/decision.py).

Models can only emit `VisionFinding`. They cannot emit a `Decision`.
"""
from __future__ import annotations

from datetime import datetime, timezone
from enum import StrEnum
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SCHEMA_VERSION = "ps03.schema.v1"


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------------------- enums
class ShotCode(StrEnum):
    FRONT = "FRONT"
    FRONT_LEFT_45 = "FRONT_LEFT_45"
    LEFT_SIDE = "LEFT_SIDE"
    REAR_LEFT_45 = "REAR_LEFT_45"
    REAR = "REAR"
    REAR_RIGHT_45 = "REAR_RIGHT_45"
    RIGHT_SIDE = "RIGHT_SIDE"
    FRONT_RIGHT_45 = "FRONT_RIGHT_45"
    ROOF_AND_GLASS = "ROOF_AND_GLASS"
    ODOMETER = "ODOMETER"
    CHASSIS_NUMBER = "CHASSIS_NUMBER"
    ENGINE_BAY = "ENGINE_BAY"


class Panel(StrEnum):
    FRONT_BUMPER = "FRONT_BUMPER"
    BONNET = "BONNET"
    HEADLAMPS = "HEADLAMPS"
    WINDSHIELD = "WINDSHIELD"
    ROOF = "ROOF"
    LEFT_FRONT_DOOR = "LEFT_FRONT_DOOR"
    LEFT_REAR_DOOR = "LEFT_REAR_DOOR"
    RIGHT_FRONT_DOOR = "RIGHT_FRONT_DOOR"
    RIGHT_REAR_DOOR = "RIGHT_REAR_DOOR"
    REAR_BUMPER = "REAR_BUMPER"
    BOOT_TAILGATE = "BOOT_TAILGATE"
    TAIL_LAMPS = "TAIL_LAMPS"


class DamageType(StrEnum):
    SCRATCH = "SCRATCH"
    DENT = "DENT"
    CRACK = "CRACK"
    BROKEN = "BROKEN"
    MISSING = "MISSING"
    PAINT_MISMATCH = "PAINT_MISMATCH"


class ObservationState(StrEnum):
    """Per-panel dent observation. UNABLE_TO_VERIFY is the default for any gap."""

    DENT_FOUND = "DENT_FOUND"
    NO_DENT_VISIBLE = "NO_DENT_VISIBLE"
    POSSIBLE_DENT = "POSSIBLE_DENT"
    UNABLE_TO_VERIFY = "UNABLE_TO_VERIFY"
    DAMAGE_FOUND = "DAMAGE_FOUND"
    POSSIBLE_DAMAGE = "POSSIBLE_DAMAGE"
    NO_DAMAGE_VISIBLE = "NO_DAMAGE_VISIBLE"


class ShotQuality(StrEnum):
    OK = "OK"
    DARK = "DARK"
    BLURRY = "BLURRY"
    OBSTRUCTED = "OBSTRUCTED"
    TOO_FAR = "TOO_FAR"
    PARTIAL = "PARTIAL"
    NOT_CAPTURED = "NOT_CAPTURED"


class Provenance(StrEnum):
    """Every observation says where it came from. FIXTURE is never real."""

    REAL_MODEL = "REAL_MODEL"
    HUMAN_REVIEW = "HUMAN_REVIEW"
    FIXTURE = "FIXTURE"
    GOLD_INPUT = "GOLD_INPUT"  # supplied by the oracle replay only
    METADATA = "METADATA"
    MANUAL_TAG = "MANUAL_TAG"  # customer/phone tagged, not verified by the server
    LOCAL_ANALYSIS = "LOCAL_ANALYSIS"  # computed by our own local image/video code
    STAGING_FIXTURE = "STAGING_FIXTURE"  # controlled staging data only (never live capture)
    BLIND_TEXT = "BLIND_TEXT"  # extracted by the blind evaluator from text and metadata


class FraudPattern(StrEnum):
    VEHICLE_MISMATCH = "VEHICLE_MISMATCH"
    OLD_VIDEO = "OLD_VIDEO"
    SCREEN_RECORDING = "SCREEN_RECORDING"
    DAMAGE_CONCEALED = "DAMAGE_CONCEALED"


class DecisionLabel(StrEnum):
    APPROVE = "APPROVE"
    APPROVE_WITH_EXCLUSIONS = "APPROVE_WITH_EXCLUSIONS"
    RESHOOT = "RESHOOT"
    REJECT = "REJECT"


class Workflow(StrEnum):
    """Workflow states are not decisions. `NONE` means the label may stand alone."""

    NONE = "NONE"
    FRAUD_DESK = "FRAUD_DESK"
    IDENTITY_REVIEW = "IDENTITY_REVIEW"
    REVIEWER_CONFIRM_REJECT = "REVIEWER_CONFIRM_REJECT"
    HUMAN_REVIEW = "HUMAN_REVIEW"
    SURVEYOR = "SURVEYOR"
    TECHNICAL_REVIEW = "TECHNICAL_REVIEW"


class CaseState(StrEnum):
    DRAFT = "DRAFT"
    CAPTURING = "CAPTURING"
    UPLOADING = "UPLOADING"
    ANALYZING = "ANALYZING"
    DECIDED = "DECIDED"
    RESHOOT_REQUIRED = "RESHOOT_REQUIRED"
    REVIEW_PENDING = "REVIEW_PENDING"
    SURVEY_REQUIRED = "SURVEY_REQUIRED"


class ReadStatus(StrEnum):
    READABLE = "READABLE"
    UNREADABLE = "UNREADABLE"  # missing, cropped or illegible. Never compared.


# ------------------------------------------------------------------------ evidence
class BBox(Strict):
    """Normalised 0..1 box in the stored frame's pixel space, origin top-left."""

    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def _inside(self) -> "BBox":
        if self.x + self.w > 1.0001 or self.y + self.h > 1.0001:
            raise ValueError("bbox extends outside the frame")
        return self


class EvidenceRef(Strict):
    """Points from a finding to exact stored evidence."""

    attempt_id: str
    media_id: str  # the recording the timestamp belongs to
    shot_code: ShotCode
    timestamp_ms: int = Field(ge=0)  # offset into that recording
    frame_id: str  # stored still, resolvable via the evidence API
    bbox: Optional[BBox] = None
    coord_space: Literal["normalized_frame_v1"] = "normalized_frame_v1"
    timestamp_verified: bool = False  # True only when decoded video at timestamp_ms matches the stored still


class MediaAsset(Strict):
    media_id: str
    attempt_id: str
    kind: Literal["recording", "frame", "playback"]
    content_type: str
    size_bytes: int
    sha256: str
    storage_key: str  # private; never returned to customers
    created_at: datetime = Field(default_factory=utcnow)


class ShotMark(Strict):
    """A marked shot inside the one continuous recording."""

    shot_code: ShotCode
    method: Literal["auto_hold", "manual", "focus_assist", "skipped"]
    start_offset_ms: int = Field(ge=0)  # when the shot step began (recorder clock)
    capture_offset_ms: int = Field(ge=0)  # when the still was taken (recorder clock)
    frame_id: Optional[str] = None  # None only when skipped
    skip_reason: Optional[str] = None
    client_quality: Optional[dict[str, float]] = None  # phone hints: luma, sharpness

    @model_validator(mode="after")
    def _coherent(self) -> "ShotMark":
        if self.method == "skipped":
            if not self.skip_reason:
                raise ValueError("skipped shots need a reason")
        elif not self.frame_id:
            raise ValueError("captured shots need a frame_id")
        return self


class RecordingGap(Strict):
    """A break in recording continuity. Never stitched over: shots touching a gap are not accepted."""

    start_offset_ms: int = Field(ge=0)
    end_offset_ms: Optional[int] = Field(default=None, ge=0)  # None = never resumed
    reason: Literal["page_hidden", "recorder_error", "track_ended", "recorder_stopped", "recorder_paused", "screen_locked"]


class CaptureManifest(Strict):
    """Sealed by the phone at stop-recording. The server verifies it, it is not trusted."""

    case_id: str
    attempt_id: str
    nonce: str
    mime_type: str
    recording_duration_ms: int = Field(ge=0)
    recording_started_at_client_ms: Optional[int] = None  # hint only
    marks: list[ShotMark]
    device: dict[str, str | int | float | bool | None] = Field(default_factory=dict)
    generic_guide: bool = True
    consent_external_vision: bool = False  # customer ticked: frames may go to the configured AI provider
    gaps: list[RecordingGap] = Field(default_factory=list)


# -------------------------------------------------------------------- observations
class VisionFinding(Strict):
    """What a vision model *saw* on a panel. It is an observation, not a decision."""

    finding_id: str
    panel: Panel
    state: ObservationState
    damage_type: Optional[DamageType] = None
    severity_proposal: Optional[int] = Field(default=None, ge=1, le=3)
    confidence: Optional[float] = Field(default=None, ge=0, le=1)  # NOT calibrated
    rationale: str = ""
    evidence: list[EvidenceRef] = Field(default_factory=list)
    provenance: Provenance
    provider: str
    model_id: str
    frame_id: Optional[str] = None  # the still this observation came from (set for every finding)
    shot_code: Optional[ShotCode] = None
    schema_version: str = SCHEMA_VERSION

    @model_validator(mode="after")
    def _evidence_rules(self) -> "VisionFinding":
        needs_evidence = self.state in (ObservationState.DENT_FOUND, ObservationState.POSSIBLE_DENT, ObservationState.DAMAGE_FOUND, ObservationState.POSSIBLE_DAMAGE)
        if needs_evidence and not self.evidence:
            raise ValueError(f"{self.state} requires at least one evidence reference")
        if self.state in (ObservationState.DENT_FOUND, ObservationState.POSSIBLE_DENT, ObservationState.NO_DENT_VISIBLE):
            if self.damage_type not in (None, DamageType.DENT):
                raise ValueError("dent states must carry damage_type DENT")
        if self.state in (ObservationState.DAMAGE_FOUND, ObservationState.POSSIBLE_DAMAGE, ObservationState.NO_DAMAGE_VISIBLE) and self.damage_type is None:
            raise ValueError("generic damage states require an explicit damage_type")
        return self


class PanelPilotDetection(Strict):
    damage_type: Literal["dent", "scratch", "crack", "shattered_glass", "broken_lamp", "flat_tire"]
    confidence: float = Field(ge=0, le=1)
    evidence: EvidenceRef


class PanelPilotAnalysis(Strict):
    model_id: str
    status: Literal["complete", "partial", "error", "no_usable_frames"]
    frames_analyzed: int = Field(default=0, ge=0)
    detections: list[PanelPilotDetection] = Field(default_factory=list)
    # What actually ran, so every image has a recorded outcome and a result can be traced to a model version.
    model_sha256: Optional[str] = None
    input_size: Optional[int] = None
    confidence_threshold: Optional[float] = None
    latency_ms: Optional[float] = None
    processing: Optional[dict] = None   # tiling / flip / enhancement / threshold switches that produced these boxes
    frame_outcomes: list[dict] = Field(default_factory=list)


class IdentityRead(Strict):
    """Observed text kept separate from the declaration."""

    field: Literal["plate_front", "plate_rear", "chassis_last6"]
    status: ReadStatus
    observed: Optional[str] = None
    provenance: Provenance
    confidence: Optional[float] = None


class FraudSignal(Strict):
    pattern: FraudPattern
    credible: bool  # a single weak visual signal is not credible
    provenance: Provenance
    detail: str = ""  # restricted: staff only, never in customer projections
    evidence: list[EvidenceRef] = Field(default_factory=list)


class DamageFinding(Strict):
    """A rule-ready damage entry for the register (after model proposal + review)."""

    panel: Panel
    damage_type: DamageType
    severity: int = Field(ge=1, le=3)
    provenance: Provenance
    evidence: list[EvidenceRef] = Field(default_factory=list)


# ------------------------------------------------------------------ rule engine IO
class CaptureObservations(Strict):
    lighting_score: Optional[float] = None
    blur_score: Optional[float] = None
    capture_age_hours: Optional[float] = None
    shot_quality: dict[ShotCode, ShotQuality] = Field(default_factory=dict)
    missing_shots: list[ShotCode] = Field(default_factory=list)
    # Server-verified problems with a shot that WAS recorded (wrong side, blur, partial, short hold, gap).
    # Separate from shot_quality so the gold-input replay is unaffected. Value = reason code.
    unusable_shots: dict[ShotCode, str] = Field(default_factory=dict)
    interrupted: bool = False


class IdentityObservations(Strict):
    checked: bool = True  # False = identity pass has not run (e.g. OCR not wired yet). Never "unreadable".
    plate_declared: str
    plate_read: Optional[str] = None  # None = unreadable / missing
    chassis_declared: str
    chassis_read: Optional[str] = None
    # Independent front/rear observations (pipeline only; the gold replay uses plate_read).
    plate_unreadable: list[Literal["FRONT", "REAR"]] = Field(default_factory=list)
    plate_conflict: bool = False  # front and rear both readable but disagree


class CaseContext(Strict):
    case_id: str
    idv_inr: Optional[int] = None
    commercial: bool = False
    prior_failed_submissions: int = Field(default=0, ge=0)  # reshoot_rounds so far


class Observations(Strict):
    context: CaseContext
    capture: CaptureObservations
    identity: IdentityObservations
    fraud_signals: list[FraudSignal] = Field(default_factory=list)
    damage: list[DamageFinding] = Field(default_factory=list)
    uncertain_findings: list[Panel] = Field(default_factory=list)  # POSSIBLE_DENT etc.
    unverified_checks: list[str] = Field(default_factory=list)  # blocking checks not yet verified
    integrity_failure: Optional[str] = None  # corrupt media, exhausted retries, etc.


class RuleHit(Strict):
    priority: int
    rule: str
    detail: str = ""


class Decision(Strict):
    """Result of the rules. `recommendation` is never a confirmed outcome."""

    recommendation: Optional[DecisionLabel]  # None for pure workflow states
    workflow: Workflow
    reasons: list[str]  # internal, SOP terms. Staff only.
    customer_message: str  # neutral. Never exposes fraud or internal reasons.
    message_after_confirmation: Optional[str] = None  # released only after a human confirms
    reshoot_items: list[str] = Field(default_factory=list)
    damage_register: list[DamageFinding] = Field(default_factory=list)
    annotations: list[str] = Field(default_factory=list)  # e.g. OCR_SLIP_TOLERATED
    advisories: list[str] = Field(default_factory=list)  # e.g. ODOMETER_UNVERIFIED
    trace: list[RuleHit] = Field(default_factory=list)
    confirmed: bool = False  # always False from the engine; humans confirm
    config_versions: dict[str, str] = Field(default_factory=dict)


# --------------------------------------------------------------- case / attempt
class Attempt(Strict):
    attempt_id: str
    case_id: str
    number: int = 1
    technical_replacement: bool = False  # replacement capture requested because processing failed, not a customer failure
    state: CaseState = CaseState.CAPTURING
    manifest: Optional[CaptureManifest] = None
    recording_media_id: Optional[str] = None
    playback_media_id: Optional[str] = None  # lossless remux for reviewer seeking; the original stays untouched
    frame_media_ids: dict[str, str] = Field(default_factory=dict)  # frame_id -> media_id
    findings: list[VisionFinding] = Field(default_factory=list)
    panelpilot: Optional[PanelPilotAnalysis] = None  # advisory detections, outside the decision engine
    decision: Optional[Decision] = None
    required_shots: list[ShotCode] = Field(default_factory=list)  # targeted re-shoot scope (empty = all 12)
    carried_from: Optional[str] = None  # previous attempt whose usable shots are merged in
    decoded_duration_ms: Optional[int] = None
    timestamp_checks: dict[str, dict] = Field(default_factory=dict)  # frame_id -> verification result
    shot_checks: dict[str, dict] = Field(default_factory=dict)  # shot_code -> what was actually filmed (view, light, blur, hold, gaps)
    panel_assessments: list[dict] = Field(default_factory=list)
    analysis_version: dict = Field(default_factory=dict)
    evidence_reviews: list[dict] = Field(default_factory=list)
    identity_reads: dict[str, dict] = Field(default_factory=dict)  # plate_front, plate_rear, chassis, odometer (staff only)
    upload_id: Optional[str] = None
    fraud_signals: list[FraudSignal] = Field(default_factory=list)  # restricted: fraud desk only
    capture_metadata: dict = Field(default_factory=dict)  # trusted timing used for the old-video check
    replaces: dict[str, dict] = Field(default_factory=dict)  # shot -> the earlier frame/recording this attempt replaces
    carried_shots: dict[str, str] = Field(default_factory=dict)  # shot -> attempt whose evidence was kept
    confirmed: Optional[dict] = None  # human-confirmed outcome (label, by, role, at, reason)
    audit: list[dict] = Field(default_factory=list)
    inference_status: Literal["not_run", "fixture", "real", "blocked", "error", "unavailable"] = "not_run"
    inference_note: str = ""
    created_at: datetime = Field(default_factory=utcnow)
    finalized_at: Optional[datetime] = None


class Case(Strict):
    case_id: str
    invite_code: str
    plate_declared_masked: str
    vehicle_label: str
    seeded: bool = True  # seeded demo case, simulated policy state
    state: CaseState = CaseState.DRAFT
    attempts: list[str] = Field(default_factory=list)
    revision: int = 0
    created_at: datetime = Field(default_factory=utcnow)
    # --- set when the inspection was requested by an insurer system (middleware flow) ---
    policy_no: Optional[str] = None
    customer_name: Optional[str] = None  # masked for display
    mobile: Optional[str] = None  # demo data only; a real deployment keeps this in the insurer or SMS system
    mobile_masked: Optional[str] = None
    trigger: Optional[str] = None
    declared: dict = Field(default_factory=dict)  # plate_declared, chassis_last6, idv_inr, make, model, colour
    invite_expires_at: Optional[float] = None
    rc: dict = Field(default_factory=dict)  # self-serve RC step: fields read, stored file keys, confirmation, mismatch flags (staff only for flags)

    @field_validator("rc", mode="before")
    @classmethod
    def _rc_never_none(cls, value):
        return {} if value is None else value   # repairs a stored null instead of failing every sign-in that lists cases
    timeline: list[dict] = Field(default_factory=list)  # neutral events, safe to show the insurer
