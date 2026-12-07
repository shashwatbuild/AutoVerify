/** Rules of the one-take guided recording: the order of the steps, how long each is held, and the checks that the phone was really
 *  in someone's hands moving round a real car (gyro against what the picture does). All limits are first guesses to be calibrated on real footage. */
import { EXPECT, HEADING_TOL, norm } from "./viewguard";

/** The walk round the car comes first, then the engine bay and the chassis number (under the bonnet), the odometer inside, and last the roof from a safe raised spot. */
export const WALK_ORDER = ["FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45", "ENGINE_BAY", "CHASSIS_NUMBER", "ODOMETER", "ROOF_AND_GLASS"];
export const READ_STEPS = ["CHASSIS_NUMBER", "ODOMETER"];   // a number must be read from the picture before the step starts
export const HOLD_MS: Record<string, number> = { CHASSIS_NUMBER: 4500, ODOMETER: 4500, LEFT_SIDE: 8000, RIGHT_SIDE: 8000, ROOF_AND_GLASS: 6000, ENGINE_BAY: 6000 };
export const holdMs = (code: string) => HOLD_MS[code] ?? 5000;
export const MAX_STEP_MS = 30000;
export const MIN_HAND_MOTION = 0.35;   // degrees per second, average. A phone resting on a stand or table reads about zero.

export function orderShots<T extends { code: string }>(shots: T[]): T[] {
  const rank = (c: string) => { const i = WALK_ORDER.indexOf(c); return i < 0 ? 99 : i; };
  return [...shots].sort((a, b) => rank(a.code) - rank(b.code));
}

export function pearson(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 6) return null;
  const ma = a.slice(0, n).reduce((s, v) => s + v, 0) / n, mb = b.slice(0, n).reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

export type MotionVerdict = { ok: boolean; reason?: "still" | "frozen"; mean: number | null; flow: number; corr: number | null };
/** rates: gyro rotation speed samples (null when the phone has no sensor). flows: how much the picture changed between samples (0..255). */
export function judgeMotion(rates: (number | null)[], flows: number[]): MotionVerdict {
  const r = rates.filter((v): v is number => v != null);
  const mean = r.length >= 4 ? r.reduce((s, v) => s + v, 0) / r.length : null;
  const flow = flows.length ? flows.reduce((s, v) => s + v, 0) / flows.length : 0;
  const corr = r.length === rates.length ? pearson(r, flows) : null;
  if (mean != null && mean < MIN_HAND_MOTION) return { ok: false, reason: "still", mean, flow, corr };
  if (mean != null && mean > 6 && flow < 0.4) return { ok: false, reason: "frozen", mean, flow, corr };   // the phone moves but the picture does not
  return { ok: true, mean, flow, corr };
}

/** Which way, and how far, the phone still has to turn to face the part that is asked for. */
export function turnHint(heading: number | null, base: number | null, code: string): { dir: "left" | "right"; deg: number } | null {
  const ex = EXPECT[code];
  if (!ex || heading == null || base == null) return null;
  const d = norm(ex.rel - norm(heading - base));
  if (Math.abs(d) <= HEADING_TOL) return null;
  return { dir: d > 0 ? "right" : "left", deg: Math.round(Math.abs(d)) };
}

/** Shade on the car: how alike the left and right thirds of the car are in brightness (1 = same). Under this the light is uneven. */
export const EVEN_MIN = 0.5;
export function evenness(left: number, right: number): number {
  const hi = Math.max(left, right);
  return hi <= 0 ? 1 : Math.min(left, right) / hi;
}
export const isEven = (left: number, right: number) => evenness(left, right) >= EVEN_MIN;

/** The walk goes one way round the car: the heading of each next view is LOWER than the last (front, front-left, left, rear-left, rear, ...).
 *  Turning the other way, past WRONG_WAY_DEG from the last finished view, is the wrong direction. */
export const WRONG_WAY_DEG = 30;
export function wrongWay(heading: number | null, base: number | null, lastRel: number | null): boolean {
  if (heading == null || base == null || lastRel == null) return false;
  return norm(norm(heading - base) - lastRel) > WRONG_WAY_DEG;
}
