import { useEffect, useRef } from "react";
import { useLanguage } from "./i18n";
import { MASK, MASK_W, MASK_H, ALPHA, WHEELS, WHEEL_R, REAR_LAMP, FRONT_LAMP, DETAIL } from "./porscheMask";
import "./ascii-hero.css";

/** The hero of the first screen: a Porsche 911 in profile, written in blue characters that flow. No picture and no box: a small density map of the car
 *  (porscheMask.ts) is turned into characters, a wave of change runs along the body, the wheels are redrawn so they turn, and the road slides by underneath. */
const RAMP = " .:-=+*#%@";
const inLamp = (ux: number, uy: number, l: [number, number, number, number]) => ((ux - l[0]) / l[2]) ** 2 + ((uy - l[1]) / l[3]) ** 2 <= 1;

export default function AsciiHero() {
  const { t } = useLanguage();
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = box.current, cv = canvas.current; if (!el || !cv) return;
    const ctx = cv.getContext("2d"); if (!ctx) return;
    const reduced = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let cols = 0, rows = 0, cw = 5, ch = 9, s = 1, dpr = 1, base = new Float32Array(0), frame = new Uint8Array(0), cuts = new Uint8Array(0), raf = 0, visible = true, lastT = 0;
    const layout = () => {
      const w = el.getBoundingClientRect().width; if (w < 10) return;
      dpr = Math.min(window.devicePixelRatio || 1, 3); cw = w < 420 ? 3.4 : 4.4; ch = cw * 1.8;
      cols = Math.floor(w / cw); s = (cols * cw) / MASK_W; rows = Math.max(1, Math.round((MASK_H * s) / ch), Math.ceil((((WHEELS[0][1] + WHEEL_R + 17) * s)) / ch));   // room for the road under the wheels
      el.style.height = rows * ch + "px";
      cv.width = Math.round(w * dpr); cv.height = Math.round(rows * ch * dpr); cv.style.width = w + "px"; cv.style.height = rows * ch + "px";
      base = new Float32Array(cols * rows); frame = new Uint8Array(cols * rows); cuts = new Uint8Array(cols * rows);
      const val = (i: number) => ALPHA.indexOf(MASK[i]);
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {   // the average of the map under each character cell
        const x0 = Math.floor((x * cw) / s), x1 = Math.max(x0 + 1, Math.ceil(((x + 1) * cw) / s)), y0 = Math.floor((y * ch) / s), y1 = Math.max(y0 + 1, Math.ceil(((y + 1) * ch) / s));
        let sum = 0, n = 0, fr = 0; for (let j = y0; j < Math.min(y1, MASK_H); j++) for (let i = x0; i < Math.min(x1, MASK_W); i++) { const v = val(j * MASK_W + i); sum += (v % 16) / 15; if (v >= 16) fr++; n++; }
        base[y * cols + x] = n ? sum / n : 0; frame[y * cols + x] = n && fr / n > 0.25 ? 1 : 0;
      }
    };
    const markCuts = () => {   // the door cuts, window frame, pillar, sill and handle: every character cell a traced line passes through
      for (const line of DETAIL) for (let i = 1; i < line.length; i++) {
        const [x0, y0] = line[i - 1], [x1, y1] = line[i], steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.35));
        for (let k = 0; k <= steps; k++) { const cx = Math.floor((((x0 + ((x1 - x0) * k) / steps)) * s) / cw), cy = Math.floor((((y0 + ((y1 - y0) * k) / steps)) * s) / ch); if (cx >= 0 && cx < cols && cy >= 0 && cy < rows) cuts[cy * cols + cx] = 1; }
      }
    };
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (!visible || !cols || (now - lastT < 33 && !reduced)) return;
      lastT = now; const time = now / 1000, spin = reduced ? 0 : time * 3.2;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.font = `800 ${ch * 0.96}px "Geist Mono", ui-monospace, Menlo, Consolas, monospace`; ctx.textBaseline = "top";
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        const ux = ((x + 0.5) * cw) / s, uy = ((y + 0.5) * ch) / s;
        let b = base[y * cols + x], tyre = false, hub = false;
        for (const [wx, wy] of WHEELS) {   // the wheels are drawn here, so they can turn
          const dx = ux - wx, dy = uy - wy, r = Math.hypot(dx, dy);
          if (r > WHEEL_R * 1.04) continue;
          const f = r / WHEEL_R, a = ((((Math.atan2(dy, dx) - spin) * 5) / (Math.PI * 2)) % 1 + 1) % 1, spoke = Math.min(a, 1 - a) < 0.1 + 0.08 * (1 - f);
          b = f > 0.8 ? 0.95 : f < 0.17 ? 0.95 : spoke ? 0.85 : 0.18;
          tyre = f > 0.72 || f < 0.17; hub = !tyre;
        }
        const rear = inLamp(ux, uy, REAR_LAMP), front = inLamp(ux, uy, FRONT_LAMP), edge = frame[y * cols + x] === 1 || cuts[y * cols + x] === 1;
        if (rear || front) b = Math.max(b, 0.85); else if (edge) b = Math.max(b, 0.96);   // lamps and window frames stand out
        if (b < 0.07) continue;
        const wave = reduced ? 0 : Math.sin(x * 0.22 - time * 2.4 + y * 0.35) * 0.5 + Math.sin(x * 0.09 + time * 1.3) * 0.3;   // change runs along the car
        b = Math.max(0.08, Math.min(1, b + wave * (rear || front || edge ? 0.01 : 0.025)));
        let idx = Math.max(1, Math.min(RAMP.length - 1, Math.floor(b * RAMP.length)));
        if (!reduced) idx = Math.max(1, Math.min(RAMP.length - 1, idx + (Math.sin(x * 0.5 - time * 4 + y) > 0.92 ? 1 : 0) - (Math.sin(x * 0.4 + time * 3 - y * 2) > 0.94 ? 1 : 0)));
        const k = Math.min(1, b + 0.2);   // dense = deep blue, light = a bright blue; never near-black
        const rim = [x > 0 ? base[y * cols + x - 1] : 0, x < cols - 1 ? base[y * cols + x + 1] : 0, y > 0 ? base[(y - 1) * cols + x] : 0].some(v => v < 0.07) && base[y * cols + x] >= 0.07;   // the outline of the car is inked darkest, so its shape reads at once
        ctx.fillStyle = rear ? "hsl(2 88% 43%)" : front ? "hsl(40 96% 42%)" : edge || rim || tyre ? "hsl(222 82% 25%)" : hub ? `hsl(218 90% ${b > 0.5 ? 46 : 68}%)` : `hsl(220 ${74 + k * 12}% ${60 - k * 28}%)`; ctx.fillText(RAMP[idx], x * cw, y * ch);
      }
      road(time);
    };
    const road = (time: number) => {   // a soft shadow under the car, a firm kerb line the tyres sit on, and lane marks that run back; all fade out at both ends
      const w = cols * cw, y = (WHEELS[0][1] + WHEEL_R + 0.6) * s + ch * 0.55, run = reduced ? 0 : time * 70;
      const fade = (rgb: string, a: number) => { const g = ctx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(0.14, `rgba(${rgb},${a})`); g.addColorStop(0.86, `rgba(${rgb},${a})`); g.addColorStop(1, `rgba(${rgb},0)`); return g; };
      const cx = ((WHEELS[0][0] + WHEELS[1][0]) / 2) * s, half = ((WHEELS[1][0] - WHEELS[0][0]) / 2 + WHEEL_R * 2) * s;
      ctx.save(); ctx.translate(cx, y + 2); ctx.scale(1, 0.05);
      const sh = ctx.createRadialGradient(0, 0, 0, 0, 0, half); sh.addColorStop(0, "rgba(30,64,150,.28)"); sh.addColorStop(1, "rgba(30,64,150,0)");
      ctx.fillStyle = sh; ctx.beginPath(); ctx.arc(0, 0, half, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      ctx.fillStyle = fade("26,62,140", 1); ctx.fillRect(0, y, w, 1.5);
      const lane = (top: number, h: number, len: number, gap: number, speed: number, alpha: number) => { ctx.fillStyle = fade("26,62,140", alpha); const step = len + gap; for (let x = -((run * speed) % step); x < w; x += step) ctx.fillRect(x, top, len, h); };
      lane(y + 6 * s, 2.5, 26, 20, 1, 0.8);
      lane(y + 11 * s, 1, 3, 17, 1.6, 0.35);   // grit near the camera moves faster
    };
    const layoutAll = () => { layout(); if (cols) markCuts(); };
    layoutAll(); const ro = new ResizeObserver(layoutAll); ro.observe(el);
    const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; }); io.observe(el);
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }, []);
  return <div className="ah" ref={box} role="img" aria-label={t("A car drawn in flowing blue characters")}><canvas ref={canvas} /></div>;
}
