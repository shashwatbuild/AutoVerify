import type { ShotCfg } from "./api";
import { orderShots } from "./walkrules";
import { EXPECT } from "./viewguard";

export type CapturePhase = "aiming" | "adjusting" | "holding" | "capturing" | "validating" | "saved" | "error" | "stopped";
export type CaptureKind = "overview" | "detail" | "anchor";
export type VerificationMethod = "user_confirmed" | "heuristic" | "unverified" | "model_verified";
export type Target = { id: string; shot: ShotCfg; kind: CaptureKind; title: string; panel?: string; required?: boolean };
export type Region = { x: number; y: number; w: number; h: number };
/** Vehicle faces right. Left/right always mean the vehicle's own sides. */
export const VIEW_ORBIT = [
  { code: "FRONT", x: 98, y: 50 }, { code: "FRONT_LEFT_45", x: 86, y: 10 },
  { code: "LEFT_SIDE", x: 50, y: 4 }, { code: "REAR_LEFT_45", x: 14, y: 10 },
  { code: "REAR", x: 2, y: 50 }, { code: "REAR_RIGHT_45", x: 14, y: 90 },
  { code: "RIGHT_SIDE", x: 50, y: 96 }, { code: "FRONT_RIGHT_45", x: 86, y: 90 },
] as const;
export function captureDirection(target: Target): string {
  if (target.kind === "anchor") return "Step back to your starting position. Keep the same angle and the whole view visible.";
  if (target.kind === "detail" && !target.required) return "Move closer to the named panel. Keep its edges visible and hold steady for a close-up.";
  if (target.kind === "overview") return "Now step back until the whole requested view fits inside the guide. Keep the same angle.";
  return target.shot.instruction;
}
export type PixelQuality = { luma: number; sharp: number; glare: number; clipped: number; dark: number; flow: number | null };
export const FOCUS_DEFAULTS = {
  version: "focus-assist-v1", holdMs: 800, sampleMs: 250, maxSampleGapMs: 650,
  minLuma: .18, maxLuma: .92, minSharp: 28, maxClipped: .34,
  glareClippedMin: .12, glareSharpMax: 36, maxFlow: .055, maxRotation: 18, closeSavedMs: 900, angleSavedMs: 1500,
  overviewMinArea: .1, overviewMaxWidth: .95, overviewMaxHeight: .95, closeMinArea: .22, detectorFreshMs: 5000,
};
export type FocusConfig = typeof FOCUS_DEFAULTS;
export function daylightAllowed(day: boolean, simulated: boolean, demo: boolean, nightTest: boolean) {
  return day || simulated || (demo && nightTest);
}
export type Checks = { light: boolean; sharp: boolean; steady: boolean; framing: boolean; confirmed: boolean; message: string; glareWarning: boolean };

export const detailParts: Record<string, { title: string; panel?: string }[]> = {
  FRONT: [{ title: "Front bumper detail", panel: "FRONT_BUMPER" }],
  FRONT_LEFT_45: [{ title: "Left front door detail", panel: "LEFT_FRONT_DOOR" }],
  LEFT_SIDE: [{ title: "Left front door detail", panel: "LEFT_FRONT_DOOR" }, { title: "Left rear door detail", panel: "LEFT_REAR_DOOR" }],
  REAR_LEFT_45: [{ title: "Left rear door detail", panel: "LEFT_REAR_DOOR" }],
  REAR: [{ title: "Rear bumper detail", panel: "REAR_BUMPER" }],
  REAR_RIGHT_45: [{ title: "Right rear door detail", panel: "RIGHT_REAR_DOOR" }],
  RIGHT_SIDE: [{ title: "Right rear door detail", panel: "RIGHT_REAR_DOOR" }, { title: "Right front door detail", panel: "RIGHT_FRONT_DOOR" }],
  FRONT_RIGHT_45: [{ title: "Right front door detail", panel: "RIGHT_FRONT_DOOR" }],
  ENGINE_BAY: [{ title: "Engine bay close-up" }],
  CHASSIS_NUMBER: [{ title: "Chassis number digits close-up" }],
  ODOMETER: [{ title: "Odometer reading close-up" }],
  ROOF_AND_GLASS: [{ title: "Roof and glass detail" }],
};
/** Required shots are authoritative. Detail targets supplement, never complete, their overview. */
export function capturePlan(shots: ShotCfg[]): Target[] {
  return orderShots(shots).flatMap(shot => {
    const overview: Target = { id: `${shot.code}:overview`, shot, kind: "overview", title: shot.title, required: true };
    const details = detailParts[shot.code] ?? [];
    const closeups = details.map((d, i): Target => ({ id: `${shot.code}:detail:${i}`, shot, kind: "detail", ...d }));
    return [overview, ...closeups];   // away (whole view) first, then the close-ups
  });
}
/** Manual journey: exactly one requested photo, including identity/supporting views. */
export function manualCapturePlan(shots: ShotCfg[]): Target[] {
  return orderShots(shots).map(shot => ({ id: `${shot.code}:overview`, shot, kind: "overview", title: shot.title, required: true }));
}

export function captureProgress(plan: Target[], accepted: Set<string>) {
  const overview = plan.filter(x => x.required && x.kind === "overview");
  const detail = plan.filter(x => x.kind === "detail");
  return { overview: overview.filter(x => accepted.has(x.id)).length, overviewTotal: overview.length,
    detail: detail.filter(x => accepted.has(x.id)).length, detailTotal: detail.length,
    orbitTotal: overview.filter(x => !!EXPECT[x.shot.code]).length,
    angles: overview.filter(x => !!EXPECT[x.shot.code] && angleAccepted(plan, x.shot.code, accepted)).length };
}

/** Both captures (including configured extra panels) are needed for angle completion. */
export function angleAccepted(plan: Target[], code: string, accepted: Set<string>) {
  const stages = plan.filter(x => x.shot.code === code);
  return stages.length > 0 && stages.every(x => accepted.has(x.id));
}
export function nextCaptureIndex(plan: Target[], index: number, accepted: Set<string>) {
  const code = plan[index]?.shot.code;
  const missing = plan.findIndex(x => x.shot.code === code && !accepted.has(x.id));
  if (missing >= 0) return missing;
  return plan.findIndex((x, i) => i > index && x.shot.code !== code);
}

/** Presentation belongs to one persistent camera, never simultaneous panels. */
export function cameraPresentation(phase: CapturePhase, _groupComplete: boolean, finished: boolean) {
  const stage = finished ? "complete" : "capture";
  return { stage, quality: stage === "capture" && phase !== "saved", thumbnails: false, route: false, continue: false } as const;
}

export function duplicateCapture(hash: string, existing: (string | undefined)[]) { return !!hash && existing.includes(hash); }
export function withoutCapture<T>(photos: Map<string, T>, targetId: string) {
  const remaining = new Map(photos); remaining.delete(targetId); return remaining;
}
export function readiness(phase: CapturePhase, progress: number, paused: boolean, confirmed: boolean) {
  if (phase === "saved") return { state: "saved", filled: 1 } as const;
  if (paused || !confirmed || phase === "aiming") return { state: "waiting", filled: 0 } as const;
  if (["holding", "capturing", "validating"].includes(phase)) return { state: "ready", filled: phase === "holding" ? Math.max(0, Math.min(1, progress)) : 1 } as const;
  return { state: "adjust", filled: 0 } as const;
}
/** COCO checks whole-car size, not angle or panel coverage. Missing model uses explicit confirmation. */
export function framingCheck(kind: CaptureKind, box: { x: number; y: number; w: number; h: number; area: number; screen?: boolean } | null | undefined, portrait = false, carSeenRecently = false) {
  if (box === undefined) return { pass: false, message: "Car check unavailable. Retry the car check.", available: false };
  // Close-ups: the whole-car detector often loses the car once you are near a panel. If it saw the car moments ago, keep going.
  if (!box && kind === "detail" && carSeenRecently) return { pass: true, message: "", available: true };
  if (!box) return { pass: false, message: kind === "detail" ? "Include more of the car" : "Point the camera at the car", available: true };
  if (box.screen) return { pass: false, message: "Show the real car, not a screen", available: true };
  if (kind === "detail") return { pass: box.area >= FOCUS_DEFAULTS.closeMinArea, message: "Move closer, keeping the named panel and its edges visible", available: true };
  if (box.area < FOCUS_DEFAULTS.overviewMinArea) return { pass: false, message: "Move closer to the car", available: true };
  // Upright phones: the frame is narrow, so a whole car is often wider than the frame. Allow side clipping there
  // (the hint still asks for landscape); top and bottom must still fit.
  const sideClipped = !portrait && (box.x < .015 || box.x + box.w > .985);
  const clipped = sideClipped || box.y < .015 || box.y + box.h > .985;
  const maxWidth = portrait ? 1.01 : FOCUS_DEFAULTS.overviewMaxWidth;
  return { pass: !clipped && box.w < maxWidth && box.h < FOCUS_DEFAULTS.overviewMaxHeight, message: "Step back to fit the whole view", available: true };
}

export function targetRegion(kind: CaptureKind, code: string): Region {
  if (code === "CHASSIS_NUMBER") return { x: .1, y: .28, w: .8, h: .44 };
  if (code === "ODOMETER") return { x: .08, y: .2, w: .84, h: .6 };
  return kind === "detail" ? { x: .08, y: .08, w: .84, h: .84 } : { x: .04, y: .08, w: .92, h: .84 };
}
/** Full source is shown with object-fit contain; the overlay maps into this exact rectangle. */
export function containedRect(sw: number, sh: number, width: number, height: number): Region {
  if (Math.min(sw, sh, width, height) <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const scale = Math.min(width / sw, height / sh), w = sw * scale, h = sh * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

/** Normalized source crop shown by object-fit:cover, centered and never stretched. */
export function composeRegions(outer: Region, inner: Region): Region {
  return { x: outer.x + inner.x * outer.w, y: outer.y + inner.y * outer.h, w: outer.w * inner.w, h: outer.h * inner.h };
}
/** Where the on-screen guide box sits, as a fraction of the camera FRAME, when the preview shows the whole frame (object-fit: contain) and so may have margins.
 * stage = the preview box, guide = the guide box, both in px relative to the same origin. Portrait and landscape frames both work; the result is clamped to the frame. */
export function guideInFrame(video: { w: number; h: number }, stage: { w: number; h: number }, guide: { left: number; top: number; right: number; bottom: number }): Region {
  if (Math.min(video.w, video.h, stage.w, stage.h) <= 0) return { x: 0, y: 0, w: 1, h: 1 };
  const scale = Math.min(stage.w / video.w, stage.h / video.h), dw = video.w * scale, dh = video.h * scale, ox = (stage.w - dw) / 2, oy = (stage.h - dh) / 2;
  const x0 = Math.max(0, (guide.left - ox) / dw), y0 = Math.max(0, (guide.top - oy) / dh), x1 = Math.min(1, (guide.right - ox) / dw), y1 = Math.min(1, (guide.bottom - oy) / dh);
  return x1 - x0 > .05 && y1 - y0 > .05 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 1, h: 1 };
}
export function coverCrop(sw: number, sh: number, width: number, height: number): Region {
  if (Math.min(sw, sh, width, height) <= 0) return { x: 0, y: 0, w: 1, h: 1 };
  const scale = Math.max(width / sw, height / sh), w = width / scale / sw, h = height / scale / sh;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

export function measurePixels(rgba: ArrayLike<number>, width: number, height: number, previous?: Float32Array): { quality: PixelQuality; grey: Float32Array } {
  const n = width * height, grey = new Float32Array(n);
  let sum = 0, white = 0, clipped = 0, dark = 0, difference = 0;
  for (let p = 0; p < n; p++) {
    const r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2];
    const y = .299 * r + .587 * g + .114 * b; grey[p] = y; sum += y;
    if (y >= 250) clipped++;
    if (y <= 12) dark++;
    if (Math.min(r, g, b) >= 245 && Math.max(r, g, b) - Math.min(r, g, b) < 20) white++;
    if (previous?.length === n) difference += Math.abs(y - previous[p]);
  }
  let lap = 0, lap2 = 0, samples = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x, v = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - width] - grey[i + width];
    lap += v; lap2 += v * v; samples++;
  }
  return { grey, quality: { luma: sum / n / 255, sharp: samples ? Math.max(0, lap2 / samples - (lap / samples) ** 2) : 0,
    glare: white / n, clipped: clipped / n, dark: dark / n, flow: previous?.length === n ? difference / n / 255 : null } };
}
export function qualityChecks(q: PixelQuality, motion: number | null, config = FOCUS_DEFAULTS): Pick<Checks, "light" | "sharp" | "steady" | "message" | "glareWarning"> {
  // Bright white paint alone does not imply glare: clipping AND lost texture are needed for this warning.
  const glareWarning = q.clipped > config.glareClippedMin && q.sharp < config.glareSharpMax;
  const light = q.luma >= config.minLuma && q.luma <= config.maxLuma && q.clipped < config.maxClipped;
  const sharp = q.sharp >= config.minSharp;
  const steady = q.flow !== null && q.flow <= config.maxFlow && (motion === null || motion <= config.maxRotation);
  const message = !light ? (q.luma < config.minLuma ? "Move into better light" : "Reduce bright reflections") : glareWarning ? "Change angle to reduce the reflection" : !sharp ? "Bring the surface into focus" : !steady ? "Hold the phone steady" : "Hold steady — capturing";
  return { light, sharp, steady, message, glareWarning };
}

/** Pure controller: monotonic sampling, stale-sample reset, single lock, invalidation token for async work. */
export class CaptureController {
  phase: CapturePhase = "aiming";
  progress = 0;
  private since: number | null = null;
  private last: number | null = null;
  private generation = 0;
  private locked = false;
  constructor(readonly holdMs = FOCUS_DEFAULTS.holdMs, readonly maxGapMs = FOCUS_DEFAULTS.maxSampleGapMs, readonly automatic = true) {}
  tick(now: number, pass: boolean): number | null {
    if (this.locked || ["saved", "error", "stopped"].includes(this.phase)) return null;
    if (!pass || (this.last !== null && (now - this.last > this.maxGapMs || now < this.last))) this.since = null;
    this.last = now;
    if (!pass) { this.phase = "adjusting"; this.progress = 0; return null; }
    this.since ??= now; this.phase = "holding"; this.progress = Math.min(1, (now - this.since) / this.holdMs);
    return this.automatic && this.progress >= 1 ? this.begin() : null;
  }
  begin(): number | null {
    if (this.locked || ["saved", "error", "stopped"].includes(this.phase)) return null;
    this.locked = true; this.phase = "capturing"; return ++this.generation;
  }
  valid(ticket: number) { return ticket === this.generation && this.locked && this.phase !== "stopped"; }
  validating(ticket: number) { if (this.valid(ticket)) this.phase = "validating"; }
  finish(ticket: number, accepted: boolean) {
    if (!this.valid(ticket)) return false;
    this.locked = false; this.phase = accepted ? "saved" : "adjusting"; this.since = this.last = null; this.progress = 0; return true;
  }
  fail(ticket: number) { if (!this.valid(ticket)) return; this.locked = false; this.phase = "error"; this.since = this.last = null; this.progress = 0; }
  reset() { this.generation++; this.locked = false; this.phase = "aiming"; this.since = this.last = null; this.progress = 0; }
  stop() { this.reset(); this.phase = "stopped"; }
}


/** How long the last view waits for the walk-back-to-the-front check before it goes on without it. */
export const LOOP_WAIT_MS = 15000;
/** Does the closing-loop check still hold the customer on the last view? It never holds in demo / model-test mode, in the simulation, or for longer than LOOP_WAIT_MS:
 * a compass that never reports a closed loop must not leave a customer stuck after their last photo. A skipped check is recorded as `unverified` and goes to a person. */
export function closingLoopHolds(o: { closingLoop: boolean; relaxed: boolean; simulated: boolean; blocked: boolean; released: boolean }): boolean {
  return o.closingLoop && !o.relaxed && !o.simulated && o.blocked && !o.released;
}
