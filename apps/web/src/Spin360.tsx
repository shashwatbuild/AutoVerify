import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

/** A 360° turntable made from the customer's own photos taken round the car. Drag or swipe sideways to turn it; it turns slowly by itself
 * until touched, keeps spinning a little after a flick, and blends between neighbouring angles so it feels continuous. */
export default function Spin360({ frames, labels, title, onClose }: { frames: string[]; labels: string[]; title: string; onClose: () => void }) {
  const n = frames.length;
  const [pos, setPos] = useState(0);
  const [hint, setHint] = useState(true);
  const posRef = useRef(0), vel = useRef(0), dragging = useRef(false), auto = useRef(true), last = useRef({ x: 0, t: 0 });
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let prev = performance.now(), raf = 0;
    const loop = (t: number) => {
      const dt = Math.min(0.05, (t - prev) / 1000); prev = t;
      if (!dragging.current) {
        if (Math.abs(vel.current) > 0.03) { posRef.current += vel.current * dt; vel.current *= Math.pow(0.05, dt); }
        else if (auto.current) posRef.current += 0.32 * dt;
      }
      setPos(posRef.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    try { document.documentElement.requestFullscreen?.().then(() => (screen.orientation as any)?.lock?.("landscape")).catch(() => {}); } catch { /* optional */ }
    return () => { cancelAnimationFrame(raf); try { document.fullscreenElement && document.exitFullscreen?.(); (screen.orientation as any)?.unlock?.(); } catch { /* optional */ } };
  }, []);

  const down = (e: React.PointerEvent) => { dragging.current = true; auto.current = false; vel.current = 0; setHint(false); last.current = { x: e.clientX, t: performance.now() }; (e.target as Element).setPointerCapture?.(e.pointerId); };
  const move = (e: React.PointerEvent) => {
    if (!dragging.current) return;
    const w = stage.current?.clientWidth ?? 360, now = performance.now();
    const df = ((e.clientX - last.current.x) / w) * n * 0.75;   // a swipe across the screen turns the car about three quarters of the way round
    posRef.current += df; vel.current = df / Math.max(0.016, (now - last.current.t) / 1000);
    last.current = { x: e.clientX, t: now };
  };
  const up = () => { dragging.current = false; if (Math.abs(vel.current) < 0.2) { vel.current = 0; setTimeout(() => { auto.current = true; }, 2500); } };

  const mod = (v: number) => ((v % n) + n) % n;
  const base = Math.floor(pos), f = pos - base;
  const i0 = mod(base), i1 = mod(base + 1), cur = mod(Math.round(pos));
  return (
    <div className="g-360" role="dialog" aria-label={title}>
      <header className="g-360top">
        <button className="g-cbtn" onClick={onClose} aria-label="Close"><Icon n="close" size={22} /></button>
        <div className="g-step"><b>{title}</b><span>{labels[cur]}</span></div>
        <span style={{ width: 44 }} />
      </header>
      <div className="g-360stage" ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <img className="a" src={frames[i0]} alt="" draggable={false} />
        <img className="b" src={frames[i1]} alt="" draggable={false} style={{ opacity: f }} />
        {hint && <div className="g-360hint"><Icon n="drag" size={18} />Drag to turn</div>}
      </div>
      <footer className="g-360foot">
        <div className="g-360ring" aria-hidden>{frames.map((_, k) => <i key={k} className={k === cur ? "on" : ""} />)}</div>
        <span className="g-360tip">360° · from your own photos</span>
      </footer>
    </div>
  );
}
