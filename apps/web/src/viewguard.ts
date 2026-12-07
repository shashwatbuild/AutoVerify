/** Is the camera really looking at the part the customer was asked for? Two independent signals, both on the phone:
 *  1) the car detector (COCO-SSD) says whether a car is in view and how wide it looks: a whole side is long, a front or rear is squarer;
 *  2) the compass/gyro heading, compared with where the FRONT was recorded, says which side of the car the phone faces.
 *  The numbers are first guesses and need calibration on real footage. */
import type { CarBox } from "./detect";
import { circDiff } from "./sides";

type Kind = "end" | "side" | "corner";
/** rel = how far (degrees, clockwise) the phone's heading is from the heading it had when filming the FRONT. */
export const EXPECT: Record<string, { kind: Kind; rel: number; name: string }> = {
  FRONT: { kind: "end", rel: 0, name: "front" },
  FRONT_LEFT_45: { kind: "corner", rel: -45, name: "front-left corner" },
  LEFT_SIDE: { kind: "side", rel: -90, name: "left side" },
  REAR_LEFT_45: { kind: "corner", rel: -135, name: "rear-left corner" },
  REAR: { kind: "end", rel: 180, name: "rear" },
  REAR_RIGHT_45: { kind: "corner", rel: 135, name: "rear-right corner" },
  RIGHT_SIDE: { kind: "side", rel: 90, name: "right side" },
  FRONT_RIGHT_45: { kind: "corner", rel: 45, name: "front-right corner" },
};
export const NO_CAR = "I cannot see the car. Point the camera at the car";
export const SCREEN_MSG = "Please show the real car, not a screen or a photo";
export const HEADING_TOL = 35;   // degrees
export const MIN_CAR_AREA = 0.1;
export const norm = (d: number) => ((d % 360) + 540) % 360 - 180;

export type Verdict = { state: "free" | "ok" | "bad"; msg?: string; vars?: { guess?: string; want?: string } };

/** Views where a car must be in the picture. Odometer and chassis plate are close-ups of a part, so no car is expected there. */
export const NEEDS_CAR = ["ROOF_AND_GLASS", "ENGINE_BAY"];
export const needsCar = (code: string) => !!EXPECT[code] || NEEDS_CAR.includes(code);

/** box: undefined = the detector is not available on this phone, null = it ran and saw no car. Both block recording: no car, no recording. */
export function judge(code: string, box: CarBox | null | undefined, vw: number, vh: number, heading: number | null, base: number | null): Verdict {
  const ex = EXPECT[code];
  if (!needsCar(code)) return { state: "free" };
  if (box === undefined) return { state: "bad", msg: "car-check-unavailable" };
  if (!box) return { state: "bad", msg: NO_CAR };
  if (box.screen) return { state: "bad", msg: SCREEN_MSG };
  if (box.area < MIN_CAR_AREA) return { state: "bad", msg: "Step closer so the car fills the frame" };
  if (!ex) return { state: "ok" };
  if (heading != null && base != null) {
    const d = norm(heading - base);
    if (circDiff(d, ex.rel) <= HEADING_TOL) return { state: "ok" };
    let guess = "", best = 999;
    for (const e of Object.values(EXPECT)) { const g = circDiff(d, e.rel); if (g < best) { best = g; guess = e.name; } }
    return { state: "bad", msg: "wrong-place", vars: { guess, want: ex.name } };
  }
  const aspect = (box.w * vw) / Math.max(1, box.h * vh);
  const shapeOk = ex.kind === "side" ? aspect >= 1.8 : ex.kind === "end" ? aspect <= 1.75 : aspect >= 1.25 && aspect <= 2.4;
  if (shapeOk) return { state: "ok" };
  return { state: "bad", msg: ex.kind === "side" ? "Show the whole side of the car" : ex.kind === "end" ? "Stand square to the car, so the end fills the frame" : "Stand at the corner so you see the end and the side", vars: { want: ex.name } };
}

/** Light and clarity of the live frame. Dark and glare block recording; softness only warns. Same first-guess limits as the 360 scan. */
export const DARK_LUMA = 0.2, GLARE_SHARE = 0.06;
/** Testing only: lets the camera test run at night. The daytime, darkness, shade and glare checks step aside; everything else still runs. */
export const testMode = { night: (() => { try { return sessionStorage.getItem("nightTest") === "1"; } catch { return false; } })() };
export function setNightTest(on: boolean) { testMode.night = on; try { sessionStorage.setItem("nightTest", on ? "1" : "0"); } catch { /* optional */ } }
export type Quality = { state: "ok" | "dark" | "glare"; soft: boolean };
export function quality(code: string, L: { luma: number; sharp: number; glare: number }, maxSharp: number): Quality {
  const soft = L.sharp < Math.max(30, 0.5 * maxSharp);
  if (testMode.night) return { state: "ok", soft };
  if (L.luma < DARK_LUMA) return { state: "dark", soft };
  if (EXPECT[code] && L.glare >= GLARE_SHARE) return { state: "glare", soft };   // sky in roof shots and bright dials would false-alarm, so only the exterior walk-around
  return { state: "ok", soft };
}

/** Live framing help from where the car sits in the picture: which way to turn the phone, and whether to step closer or back.
 *  Advice only, it never blocks recording. */
export type Dir = "left" | "right" | "up" | "down" | "closer" | "back";
export function boxArrow(box: CarBox | null | undefined, lo = 0.4, hi = 0.88): { dir: Dir; msg: string } | null {
  if (!box) return null;
  if (box.w < lo) return { dir: "closer", msg: "Step a little closer" };
  if (box.w > hi || box.edges >= 3) return { dir: "back", msg: "Step back a little" };
  const cx = box.x + box.w / 2 - 0.5, cy = box.y + box.h / 2 - 0.5;
  if (cx > 0.12) return { dir: "right", msg: "Turn the phone a little to the right" };
  if (cx < -0.12) return { dir: "left", msg: "Turn the phone a little to the left" };
  if (cy > 0.16) return { dir: "down", msg: "Tilt the phone down a little" };
  if (cy < -0.16) return { dir: "up", msg: "Tilt the phone up a little" };
  return null;
}
export function framing(code: string, box: CarBox | null | undefined): { dir: Dir; msg: string } | null {
  const ex = EXPECT[code];
  if (!ex) return null;
  return boxArrow(box, ex.kind === "side" ? 0.62 : 0.4, ex.kind === "side" ? 0.97 : 0.88);
}
