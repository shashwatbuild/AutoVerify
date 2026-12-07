"""FIXTURE provider. Deterministic, offline, and always labelled FIXTURE.

Its output is NOT a model result. It exists so capture -> upload -> rules -> reviewer UI can be
exercised without credentials. LEFT_SIDE returns one POSSIBLE_DENT so the reviewer path has
something to open; every other panel is NO_DENT_VISIBLE.
"""
from __future__ import annotations

from ..schemas import ObservationState, Provenance, ShotCode
from .base import PANELS_BY_SHOT, FrameInput, ProviderResult, ViewCheck, build_finding


class FixtureProvider:
    name = "fixture"
    model_id = "fixture-v1"
    provenance = Provenance.FIXTURE

    def analyze_frame(self, frame: FrameInput) -> ProviderResult:
        findings = []
        for panel in PANELS_BY_SHOT.get(frame.shot_code, []):
            if frame.shot_code is ShotCode.LEFT_SIDE and panel.value == "LEFT_FRONT_DOOR":
                state, conf, bbox = ObservationState.POSSIBLE_DENT, 0.5, {"x": 0.30, "y": 0.45, "w": 0.18, "h": 0.14}
                why = "FIXTURE: scripted possible dent for pipeline testing. Not a model observation."
            else:
                state, conf, bbox = ObservationState.NO_DENT_VISIBLE, None, None
                why = "FIXTURE: scripted clean panel. Not a model observation."
            findings.append(
                build_finding(frame, provider=self.name, model_id=self.model_id, provenance=self.provenance,
                              panel=panel, state=state, confidence=conf, bbox=bbox, rationale=why,
                              severity=1 if bbox else None)
            )
        view = ViewCheck(view=frame.shot_code.value, confidence=None, whole_target_visible=True, cues="FIXTURE: assumes the selected step is correct")
        return ProviderResult(findings, self.name, self.model_id, self.provenance, view=view, note="FIXTURE RESPONSE: not a real model result")
