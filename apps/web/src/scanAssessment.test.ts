import { describe, expect, it } from "vitest";
import { assessmentStatus, canSubmitEvidence } from "./scanAssessment";

describe("evidence states", () => {
  it("does not turn an old complete response into a clean panel", () => {
    expect(assessmentStatus({ status: "complete" })).toBe("HUMAN_REVIEW_REQUIRED");
  });
  it("requires both view and damage clearance for an assessed clean label", () => {
    expect(assessmentStatus({ status: "complete", assessment_status: "ASSESSED_NO_DAMAGE_OBSERVED", view_verified: false, damage_clearance: true })).toBe("HUMAN_REVIEW_REQUIRED");
    expect(assessmentStatus({ status: "complete", assessment_status: "ASSESSED_NO_DAMAGE_OBSERVED", view_verified: true, damage_clearance: true })).toBe("ASSESSED_NO_DAMAGE_OBSERVED");
  });
  it("keeps recapture and in-progress work separate", () => {
    expect(assessmentStatus({ status: "retake" })).toBe("RECAPTURE_REQUIRED");
    expect(assessmentStatus({ status: "analyzing" })).toBe("PROCESSING");
    expect(assessmentStatus()).toBe("NOT_CAPTURED");
  });
  it("lets exhausted technical analysis reach a reviewer but keeps bad captures blocked", () => {
    expect(canSubmitEvidence({ status: "error", can_submit_for_review: true })).toBe(true);
    expect(canSubmitEvidence({ status: "retake", can_submit_for_review: true })).toBe(false);
    expect(canSubmitEvidence({ status: "error" })).toBe(false);
  });
});
