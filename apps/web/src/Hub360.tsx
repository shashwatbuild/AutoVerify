import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { Box, DEFAULT_BOX, PARTS, Part, bestAz, pinAt } from "./parts";

export type SpinFrame = { url: string; az: number; box: Box | null; w: number; h: number };
export type PartState = "todo" | "done" | "retake" | "skipped";

/** The customer's own 360 scan, turned with a finger, with glowing pins on every part still to photograph. A part turns green once its photo passed. */
export default function Hub360({ frames, states, justDone, focus, onPick, onClose }: {
  frames: SpinFrame[]; states: Record<string, PartState>; justDone?: string | null; focus?: { id: string; n: number } | null;
  onPick: (p: Part) => void; onClose?: () => void;
}) {
  const n = frames.length;
  const [pos, setPos] = useState(0);
  const [hint, setHint] = useState(true);
  const [size, setSize] = useState({ w: 360, h: 220 });
  const posRef = useRef(0), vel = useRef(0), dragging = useRef(false), auto = useRef(true), last = useRef({ x: 0, t: 0 }), moved = useRef(0), goal = useRef<number | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = stage.current!; const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
    let prev = performance.now(), raf = 0;
    const loop = (t: number) => {
      const dt = Math.min(0.05, (t - prev) / 1000); prev = t;
      if (goal.current !== null) {   // glide to a part chosen from the list
        let d = goal.current - posRef.current; d = ((d + n / 2) % n + n) % n - n / 2;
        posRef.current += d * Math.min(1, dt * 5); if (Math.abs(d) < 0.02) goal.current = null;
      } else if (!dragging.current) {
        if (Math.abs(vel.current) > 0.03) { posRef.current += vel.current * dt; vel.current *= Math.pow(0.05, dt); }
        else if (auto.current) posRef.current += 0.22 * dt;
      }
      setPos(posRef.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [n]);
  useEffect(() => { if (focus && n) { const az = bestAz(PARTS.find((p) => p.id === focus.id)!); goal.current = (az / 360) * n; auto.current = false; } }, [focus?.n]);   // eslint-disable-line react-hooks/exhaustive-deps

  const down = (e: React.PointerEvent) => { dragging.current = true; auto.current = false; goal.current = null; vel.current = 0; moved.current = 0; setHint(false); last.current = { x: e.clientX, t: performance.now() }; };
  const move = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    const now = performance.now(), dx = e.clientX - last.current.x; moved.current += Math.abs(dx);
    const df = (dx / size.w) * n * 0.7;
    posRef.current += df; vel.current = df / Math.max(0.016, (now - last.current.t) / 1000); last.current = { x: e.clientX, t: now };
  };
  const up = () => { dragging.current = false; if (Math.abs(vel.current) < 0.25) { vel.current = 0; window.setTimeout(() => { if (!dragging.current) auto.current = true; }, 4000); } };

  const mod = (v: number) => ((v % n) + n) % n;
  const base = Math.floor(pos), f = pos - base, i0 = mod(base), i1 = mod(base + 1), cur = mod(Math.round(pos));
  const fr = frames[cur];
  // where the picture sits inside the stage (object-fit: contain), so pins land on the car
  const sc = Math.min(size.w / fr.w, size.h / fr.h), iw = fr.w * sc, ih = fr.h * sc, ox = (size.w - iw) / 2, oy = (size.h - ih) / 2;
  const az = fr.az;
  const pins = PARTS.map((p) => ({ p, at: pinAt(p, az, fr.box ?? DEFAULT_BOX) })).filter((x) => x.at);
  const doneAll = PARTS.filter((p) => p.shot).every((p) => states[p.id] === "done");
  return (
    <div className={`g-hub ${doneAll ? "alldone" : ""}`}>
      <div className="g-hub-stage" ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <img className="a" src={frames[i0].url} alt="" draggable={false} style={{ width: iw, height: ih, left: ox, top: oy }} />
        <img className="b" src={frames[i1].url} alt="" draggable={false} style={{ width: iw, height: ih, left: ox, top: oy, opacity: f }} />
        <i className="g-hub-grid" aria-hidden /><i className="g-hub-scan" aria-hidden />
        {pins.map(({ p, at }) => {
          const st = states[p.id] ?? "todo";
          return (
            <button key={p.id} className={`g-pin ${st} ${justDone === p.id ? "pop" : ""}`} style={{ left: ox + at!.x * iw, top: oy + at!.y * ih }}
              onPointerDown={(e) => e.stopPropagation()} onClick={() => onPick(p)} aria-label={`${p.label}, ${st === "done" ? "done" : "tap to photograph"}`}>
              <span className="g-pin-dot">{st === "done" ? <Icon n="check" size={14} stroke={3} /> : st === "retake" ? <Icon n="refresh" size={13} stroke={2.6} /> : null}</span>
              <span className="g-pin-label">{p.short}</span>
            </button>
          );
        })}
        {hint && <div className="g-360hint"><Icon n="drag" size={18} />Drag to turn · tap a glowing part</div>}
      </div>
      <div className="g-hub-dial" aria-hidden><svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="26" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="3" /><circle cx="30" cy="30" r="26" fill="none" stroke={doneAll ? "#34e0a1" : "#5cd0ff"} strokeWidth="3" strokeLinecap="round" strokeDasharray="163" strokeDashoffset={163 * (1 - az / 360)} transform="rotate(-90 30 30)" /></svg><b>{Math.round(az)}°</b></div>
      {onClose && <button className="g-cbtn g-hub-x" onClick={onClose} aria-label="Close"><Icon n="close" size={22} /></button>}
    </div>
  );
}
