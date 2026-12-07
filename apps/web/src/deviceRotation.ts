import { useEffect, useState } from "react";

/** Like the phone's own camera: when the phone is turned, the buttons turn in place (the picture stays).
 *  Works even when the page itself cannot rotate (rotation lock, iPhone Safari). Returns the CSS rotation, in degrees, that makes icons look upright. */
const norm = (a: number) => { const n = ((a % 360) + 540) % 360 - 180; return n === -180 ? 180 : n; };   // (-180, 180]

/** `beta`/`gamma` come from the phone's tilt sensor (same on iPhone and Android), `pageAngle` is how far the browser itself has turned the page (CCW degrees). */
export function uprightRotation(beta: number, gamma: number, pageAngle = 0, previous = 0): number {
  const r = Math.PI / 180;
  const gx = Math.cos(beta * r) * Math.sin(gamma * r), gy = -Math.sin(beta * r), gz = -Math.cos(beta * r) * Math.cos(gamma * r);
  if (Math.abs(gz) > 0.85) return previous;                  // lying flat: no sideways, keep what we had
  const phoneCw = Math.atan2(gx, -gy) / r;                  // how far the phone is turned clockwise from upright portrait
  const pageCw = phoneCw + pageAngle;                       // minus what the browser already turned the page by
  const target = norm(-pageCw);
  if (Math.abs(norm(target - previous)) < 55) return previous;   // stay put until clearly turned
  return norm(Math.round(target / 90) * 90);
}

const pageAngle = () => { try { const a = screen.orientation?.angle ?? (window as any).orientation ?? 0; return ((a % 360) + 360) % 360; } catch { return 0; } };

export function useDeviceRotation(enabled: boolean): number {
  const [rotation, setRotation] = useState(0);
  useEffect(() => {
    if (!enabled) { setRotation(0); return; }
    let last = 0, tilt: { beta: number; gamma: number } | null = null;
    const apply = () => { if (!tilt) return; const next = uprightRotation(tilt.beta, tilt.gamma, pageAngle(), last); if (next !== last) { last = next; setRotation(next); } };
    const onTilt = (e: DeviceOrientationEvent) => { if (e.beta == null || e.gamma == null) return; tilt = { beta: e.beta, gamma: e.gamma }; apply(); };
    window.addEventListener("deviceorientation", onTilt, true);
    window.addEventListener("orientationchange", apply); window.addEventListener("resize", apply);
    return () => { window.removeEventListener("deviceorientation", onTilt, true); window.removeEventListener("orientationchange", apply); window.removeEventListener("resize", apply); };
  }, [enabled]);
  return rotation;
}
