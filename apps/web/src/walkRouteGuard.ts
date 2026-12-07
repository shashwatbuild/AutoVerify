import { EXPECT, norm } from "./viewguard";

/** Advisory phone-heading checks, never proof of position or vehicle-side identity.
 * Clockwise walking while facing the car decreases camera heading in this route.
 * Thresholds allow panning/jitter and require device calibration on real walks. */
export class WalkRouteGuard {
  private previous: number | null = null;
  private lastAt: number | null = null;
  private calibrated = false;
  private available = false;
  private reverseSince: number | null = null;
  private reversing = false;
  private low: number | null = null;
  rebases = 0;
  private missing = false;
  progress = 0;
  peak = 0;
  reversals = 0;
  gaps = 0;
  samples = 0;
  calibrate(heading: number | null, now: number) {
    if (this.calibrated || heading === null || !Number.isFinite(heading)) return;
    this.calibrated = true; this.available = true; this.previous = heading; this.lastAt = now;
    this.progress = this.peak = 0;
  }
  sample(heading: number | null, now: number) {
    if (heading === null || !Number.isFinite(heading)) {
      if (this.available && !this.missing) this.gaps++;
      this.available = false; this.missing = true; this.reverseSince = null; return;
    }
    this.available = true;
    if (!this.calibrated) return;
    const delta = this.previous === null ? 0 : -norm(heading - this.previous);
    // An unobserved interval or implausible compass jump cannot count as coverage.
    if (this.missing || this.lastAt === null || now - this.lastAt > 3000 || now < this.lastAt || Math.abs(delta) > 70) {
      if (!this.missing) this.gaps++;
    } else {
      this.progress += delta; this.peak = Math.max(this.peak, this.progress); this.samples++;
    }
    this.previous = heading; this.lastAt = now; this.missing = false;
    // Walking the right way again for a short stretch ends a reverse turn; it need not retrace the exact lost degrees.
    if (this.peak - this.progress > 60) this.low = Math.min(this.low ?? this.progress, this.progress);
    if (this.reversing && this.low !== null && this.progress - this.low > 25) this.recover();
    if (this.peak - this.progress > 60) {
      this.reverseSince ??= now;
      if (!this.reversing && now - this.reverseSince >= 900) { this.reversing = true; this.reversals++; }
    } else if (this.peak - this.progress < 20) { this.reverseSince = null; this.reversing = false; this.low = null; }
  }
  private recover() { this.peak = this.progress; this.reverseSince = null; this.reversing = false; this.low = null; }
  /** Escape hatch when the customer is stuck: continue from here as the requested view. The reversal stays on the evidence record. */
  rebase(code: string) {
    const expected = EXPECT[code];
    if (!this.calibrated || !expected) return;
    this.progress = this.peak = (-expected.rel + 360) % 360;
    this.rebases++; this.reverseSince = null; this.reversing = false; this.low = null;
  }
  check(code: string, closeLoop = false, panelDetail = false) {
    const expected = EXPECT[code];
    const status = !this.calibrated || !this.available ? "unavailable" : this.gaps || this.reversals || this.rebases ? "review_required" : "monitored";
    const closed = this.calibrated && this.available && !this.gaps && this.progress >= 350 && this.progress <= 385 && Math.abs(norm(this.progress)) <= 20;
    let message = "", blocked = false;
    if (expected && this.calibrated && this.available && !this.gaps) {
      if (this.reversing) { blocked = true; message = "Reverse turn detected · capture paused. Follow the same route."; }
      else if (closeLoop && !closed) { blocked = true; message = "Return to the front · continue around the car in the same direction."; }
      else if (!closeLoop && !panelDetail && Math.abs(norm(this.progress - ((-expected.rel + 360) % 360))) > 35) {
        blocked = true; message = "Wrong angle · return to the requested view to capture.";
      }
    }
    return { blocked, message, status, closed, directionRecovered: this.reversals > 0 && !this.reversing && this.available && this.gaps === 0 && this.rebases === 0, progress: Math.round(this.progress), reversals: this.reversals, gaps: this.gaps, samples: this.samples };
  }
}
