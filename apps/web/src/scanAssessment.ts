export type AssessmentJob = { status: string; assessment_status?: string; view_verified?: boolean; damage_clearance?: boolean; can_submit_for_review?: boolean };

export function canSubmitEvidence(job?: AssessmentJob): boolean {
  return !!job && (job.status === "complete" || (job.status === "error" && job.can_submit_for_review === true));
}

/** Processing success is never evidence of a clean vehicle. Older API responses fail closed. */
export function assessmentStatus(job?: AssessmentJob): string {
  if (!job) return "NOT_CAPTURED";
  if (job.status === "retake") return "RECAPTURE_REQUIRED";
  if (!canSubmitEvidence(job)) return "PROCESSING";
  if (job.status === "complete" && job.assessment_status === "ASSESSED_NO_DAMAGE_OBSERVED" && job.view_verified === true && job.damage_clearance === true) return "ASSESSED_NO_DAMAGE_OBSERVED";
  return job.assessment_status === "DAMAGE_SUSPECTED" ? "DAMAGE_SUSPECTED" : "HUMAN_REVIEW_REQUIRED";
}
