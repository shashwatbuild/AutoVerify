import { requestSensorAccess, type SensorAccess } from "./sensorAccess";
/** Phone senses for the guided video: how clear the picture is, how steady the hands are, and the friendly voice. */
export type Look = { luma: number; sharp: number; glare: number };
const cv = document.createElement("canvas");

/** Brightness, sharpness (variance of the Laplacian) and glare (share of near-white, colourless pixels) of the current video frame. */
export function look(v: HTMLVideoElement): Look {
  const w = 160, h = 120;
  cv.width = w; cv.height = h;
  const g = cv.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(v, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const y = new Float32Array(w * h);
  let sum = 0, glare = 0;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const r = d[i], gg = d[i + 1], b = d[i + 2], lum = 0.299 * r + 0.587 * gg + 0.114 * b;
    y[p] = lum; sum += lum;
    if (Math.max(r, gg, b) >= 250 && Math.max(r, gg, b) - Math.min(r, gg, b) < 20) glare++;
  }
  let s1 = 0, s2 = 0, n = 0;
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
    const p = j * w + i, l = 4 * y[p] - y[p - 1] - y[p + 1] - y[p - w] - y[p + w];
    s1 += l; s2 += l * l; n++;
  }
  const mean = s1 / n;
  return { luma: sum / (w * h) / 255, sharp: s2 / n - mean * mean, glare: glare / (w * h) };
}

/** How fast the phone is turning (degrees per second, smoothed). Null when the phone gives no motion sensor. */
export class Motion {
  access: SensorAccess = "idle";
  private starting: Promise<void> | null = null;
  rate: number | null = null;
  acceleration: number | null = null;
  private on = false;
  private h = (e: DeviceMotionEvent) => {
    const a = e.acceleration;
    if (a && a.x != null && a.y != null && a.z != null) this.acceleration = Math.hypot(a.x, a.y, a.z);
    const r = e.rotationRate;
    if (!r || r.alpha == null) return;
    const mag = Math.hypot(r.alpha ?? 0, r.beta ?? 0, r.gamma ?? 0);
    this.rate = this.rate === null ? mag : this.rate * 0.7 + mag * 0.3;
  };
  /** Call from a tap: iOS only asks for permission inside a user gesture. */
  start(): Promise<void> {
    if (this.on) return Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = (async () => {
      this.access = await requestSensorAccess((window as any).DeviceMotionEvent, window.isSecureContext);
      if (this.access !== "granted") return;
      window.addEventListener("devicemotion", this.h, true);
      this.on = true;
    })().finally(() => { this.starting = null; });
    return this.starting;
  }
  stop() { window.removeEventListener("devicemotion", this.h, true); this.on = false; this.rate = null; this.acceleration = null; }
}

/** The friendly guide. Speaks one line at a time; the caption on screen is always the same line. */
export class Voice {
  enabled = true;
  lang: "en" | "hi" = "en";
  /** Must run inside a tap so the phone lets us talk later. */
  unlock() { try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; window.speechSynthesis.speak(u); } catch { /* optional */ } }
  say(text: string) {
    if (!this.enabled || !text) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = this.lang === "hi" ? "hi-IN" : "en-IN"; u.rate = 0.98; u.pitch = 1.05;
      const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(this.lang === "hi" ? "hi" : "en"));
      const pick = voices.find((v) => /female|samantha|veena|lekha|heera|google/i.test(v.name)) ?? voices[0];
      if (pick) u.voice = pick;
      window.speechSynthesis.cancel(); window.speechSynthesis.speak(u);
    } catch { /* optional */ }
  }
  stop() { try { window.speechSynthesis.cancel(); } catch { /* optional */ } }
}

/** Signed shortest turn from a to b in degrees (positive = clockwise on the compass). */
export const turn = (a: number, b: number) => { let d = (b - a) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; };
