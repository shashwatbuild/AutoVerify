import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import { clampView, fitSize, toStage, validBox, zoomAbout, MAX_SCALE, type Box, type View } from "./photoGeometry";
import "./photo-viewer.css";

export type Mark = { id: string; box: Box; label: string; confidence?: number; review?: boolean };
const typeText = (label: string) => label.replace(/_/g, " ").toLowerCase().replace(/^./, c => c.toUpperCase());
const HOME: View = { scale: 1, tx: 0, ty: 0 };

/** Near-full-screen viewer: complete photo first, pinch/drag/wheel zoom, +/- buttons, reset, show/hide markers, keyboard.
 * The image and its markers share ONE transform, so markers cannot drift. Markers show the model's approximate area, never a verified spot. */
export default function PhotoViewer({ src, state = "ready", title, marks, onClose }: { src: string | null; state?: "loading" | "ready" | "error"; title: string; marks: Mark[]; onClose: () => void }) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null), stageEl = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null), [failed, setFailed] = useState(false);
  const [stage, setStage] = useState({ w: 0, h: 0 }), [view, setView] = useState<View>(HOME), [showMarks, setShowMarks] = useState(true), [picked, setPicked] = useState<string | null>(null);
  const fit = useMemo(() => natural ? fitSize(stage, natural) : { w: 0, h: 0 }, [stage, natural]);
  const drawn = useMemo(() => marks.filter(m => validBox(m.box)).map((m, i) => ({ ...m, n: i + 1 })), [marks]);
  const pointers = useRef(new Map<number, { x: number; y: number }>()), pinch = useRef(0), moved = useRef(false);

  useEffect(() => {   // modal: focus moves in and is restored on close; the page behind does not scroll
    const opener = document.activeElement as HTMLElement | null, d = dialog.current, previous = document.body.style.overflow;
    d?.showModal(); document.body.style.overflow = "hidden";
    return () => { d?.close(); document.body.style.overflow = previous; opener?.focus?.(); };
  }, []);
  useEffect(() => {
    const el = stageEl.current; if (!el) return;
    const measure = () => { const r = el.getBoundingClientRect(); setStage({ w: r.width, h: r.height }); };
    measure(); const o = new ResizeObserver(measure); o.observe(el); return () => o.disconnect();
  }, []);
  useEffect(() => { setView(v => clampView(v, fit, stage)); }, [fit, stage]);   // rotation or resize: keep the same view, kept inside bounds

  const zoomTo = useCallback((scale: number, at = { x: 0, y: 0 }) => setView(v => zoomAbout(v, scale, at, fit, stage)), [fit, stage]);
  const rel = (e: { clientX: number; clientY: number }) => { const r = stageEl.current!.getBoundingClientRect(); return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 }; };

  const down = (e: React.PointerEvent) => { stageEl.current?.setPointerCapture(e.pointerId); pointers.current.set(e.pointerId, rel(e)); moved.current = false; if (pointers.current.size === 2) { const [a, b] = [...pointers.current.values()]; pinch.current = Math.hypot(a.x - b.x, a.y - b.y); } };
  const move = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId); if (!prev) return;
    const now = rel(e); pointers.current.set(e.pointerId, now);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()], dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current > 0 && dist > 0) setView(v => zoomAbout(v, v.scale * dist / pinch.current, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, fit, stage));
      pinch.current = dist; moved.current = true;
    } else if (pointers.current.size === 1) {
      const dx = now.x - prev.x, dy = now.y - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 0) { moved.current = true; setView(v => v.scale > 1 ? clampView({ ...v, tx: v.tx + dx, ty: v.ty + dy }, fit, stage) : v); }
    }
  };
  const up = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); pinch.current = 0; if (!moved.current && e.target === e.currentTarget) setPicked(null); };
  const wheel = (e: React.WheelEvent) => { e.preventDefault(); zoomTo(view.scale * Math.exp(-e.deltaY * .0025), rel(e)); };
  const key = (e: React.KeyboardEvent) => {
    const step = 40;
    if (e.key === "+" || e.key === "=") zoomTo(view.scale * 1.4);
    else if (e.key === "-" || e.key === "_") zoomTo(view.scale / 1.4);
    else if (e.key === "0") setView(HOME);
    else if (e.key.startsWith("Arrow") && view.scale > 1) { e.preventDefault(); setView(v => clampView({ ...v, tx: v.tx + (e.key === "ArrowLeft" ? step : e.key === "ArrowRight" ? -step : 0), ty: v.ty + (e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0) }, fit, stage)); }
  };
  const chosen = drawn.find(m => m.id === picked);

  return <dialog ref={dialog} className="pv" aria-label={title} onCancel={e => { e.preventDefault(); onClose(); }} onKeyDown={key}>
    <div className="pv-head"><b>{title}</b><button type="button" className="pv-close" autoFocus aria-label={t("Close")} onClick={onClose}><Icon n="close" size={24} /></button></div>
    <div ref={stageEl} className="pv-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}
      onDoubleClick={e => zoomTo(view.scale > 1.2 ? 1 : 2.5, rel(e))} role="img" aria-label={t("Photo. Pinch or use the buttons to zoom.")}>
      {failed || state === "error" ? <p className="pv-error" role="alert">{t("This photo could not be loaded.")}</p> : <>
        {!natural && <span className="pv-loading" role="status">{t("Loading photo…")}</span>}
        <div className="pv-content" style={{ width: fit.w, height: fit.h, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`, ["--inv" as string]: 1 / view.scale, visibility: natural ? "visible" : "hidden" }}>
          {src && <img src={src} alt="" draggable={false} onLoad={e => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} onError={() => setFailed(true)} />}
          {showMarks && drawn.map(m => <button type="button" key={m.id} className={`pv-mark${m.id === picked ? " on" : ""}${m.review ? " review" : ""}`} aria-label={`${m.n}. ${t(typeText(m.label))}`} aria-pressed={m.id === picked}
            style={{ left: `${m.box.x * 100}%`, top: `${m.box.y * 100}%`, width: `${m.box.w * 100}%`, height: `${m.box.h * 100}%` }}
            onPointerDown={e => e.stopPropagation()} onClick={() => setPicked(m.id === picked ? null : m.id)}><i>{m.n}</i></button>)}
        </div></>}
    </div>
    {chosen && <p className="pv-info" role="status"><b>{chosen.n} · {t(typeText(chosen.label))}</b>{Number.isFinite(chosen.confidence) && <span>{t("Model score")} {Math.round(chosen.confidence! * 100)}%</span>}<span>{t("Needs human review")}</span><em>{t("Approximate area marked by the model, not a verified location.")}</em></p>}
    <div className="pv-bar" role="toolbar" aria-label={t("Photo controls")}>
      <button type="button" aria-label={t("Zoom out")} disabled={view.scale <= 1} onClick={() => zoomTo(view.scale / 1.5)}>−</button>
      <button type="button" aria-label={t("Zoom in")} disabled={view.scale >= MAX_SCALE} onClick={() => zoomTo(view.scale * 1.5)}>+</button>
      <button type="button" onClick={() => setView(HOME)} disabled={view.scale === 1 && !view.tx && !view.ty}>{t("Fit to screen")}</button>
      {drawn.length > 0 && <button type="button" aria-pressed={showMarks} onClick={() => setShowMarks(s => !s)}><Icon n="eye" size={18} />{t(showMarks ? "Hide markers" : "Show markers")}</button>}
    </div>
  </dialog>;
}
export { toStage };
