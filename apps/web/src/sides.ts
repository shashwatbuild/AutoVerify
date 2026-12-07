import { requestSensorAccess, type SensorAccess } from "./sensorAccess";
/** Stops "left and right look the same" on the phone, instantly, before the customer walks on.
 *  Two independent signals: how alike the two pictures look (difference hash), and which way the phone was pointing (compass/gyro). */

/** Shots that must show DIFFERENT parts of the car. */
export const OPPOSITES: Record<string, string[]> = {
  LEFT_SIDE: ["RIGHT_SIDE"], RIGHT_SIDE: ["LEFT_SIDE"], FRONT: ["REAR"], REAR: ["FRONT"],
  FRONT_LEFT_45: ["FRONT_RIGHT_45", "REAR_RIGHT_45"], FRONT_RIGHT_45: ["FRONT_LEFT_45", "REAR_LEFT_45"],
  REAR_LEFT_45: ["REAR_RIGHT_45", "FRONT_RIGHT_45"], REAR_RIGHT_45: ["REAR_LEFT_45", "FRONT_LEFT_45"],
};
export const SAME_MAX_HAMMING = 8;      // of 64 bits. Uncalibrated: tune on real footage.
export const MIN_HEADING_DIFF = 60;     // degrees

let c: HTMLCanvasElement | null = null;
export function dhash(video: HTMLVideoElement): string {
  c ??= document.createElement("canvas");
  c.width = 9; c.height = 8;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(video, 0, 0, 9, 8);
  const d = g.getImageData(0, 0, 9, 8).data;
  const lum = (i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  let bits = "";
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += lum((y * 9 + x) * 4) > lum((y * 9 + x + 1) * 4) ? "1" : "0";
  return bits;
}
export const hamming = (a: string, b: string) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
export const circDiff = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
/** Four 16-bit numbers so the hash can travel in the (numeric) manifest. */
export const hashParts = (h: string) => [0, 1, 2, 3].map((i) => parseInt(h.slice(i * 16, i * 16 + 16), 2));

/** Direction the back camera points, from the phone's orientation sensors. Only differences between shots are used,
 *  so a constant offset (relative gyro on iPhone) does not matter. Optional: if denied or missing, the picture check still works. */
export class Heading {
  access: SensorAccess = "idle";
  private starting: Promise<void> | null = null;
  private value: number | null = null;
  private on = false;
  private updated = 0;
  private handler = (e: DeviceOrientationEvent) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    const r = Math.PI / 180, x = e.beta * r, y = e.gamma * r, z = e.alpha * r;
    const vx = -Math.cos(z) * Math.sin(y) - Math.sin(z) * Math.sin(x) * Math.cos(y);
    const vy = -Math.sin(z) * Math.sin(y) + Math.cos(z) * Math.sin(x) * Math.cos(y);
    let h = Math.atan(vx / vy);
    if (vy < 0) h += Math.PI; else if (vx < 0) h += 2 * Math.PI;
    if (!Number.isFinite(h)) return;
    this.value = (h * 180) / Math.PI; this.updated = performance.now();
  };
  /** Call from a tap: iOS only asks for permission inside a user gesture. */
  start(): Promise<void> {
    if (this.on) return Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = (async () => {
      this.access = await requestSensorAccess((window as any).DeviceOrientationEvent, window.isSecureContext);
      if (this.access !== "granted") return;
      window.addEventListener("deviceorientationabsolute" as any, this.handler as any, true);
      window.addEventListener("deviceorientation", this.handler, true);
      this.on = true;
    })().finally(() => { this.starting = null; });
    return this.starting;
  }
  get(): number | null { return performance.now() - this.updated <= 2500 ? this.value : null; }
  stop() { window.removeEventListener("deviceorientationabsolute" as any, this.handler as any, true); window.removeEventListener("deviceorientation", this.handler, true); this.on = false; }
}
