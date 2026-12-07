import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { useLanguage } from "./i18n";
import "./shot-brief.css";
import { ShotExample } from "./ShotExample";
import { SHOT_EXAMPLES } from "./shotExamples";
import { needsDetailPass } from "./captureGuidance";

/** A clean top-down car (front is up, so the car's left is the left of the drawing) with the part to record painted on it,
 *  where to stand, and a plain list of what one video must cover. */
type Rect = [number, number, number, number];
type Spot = { main: Rect; also?: Rect; from: [number, number]; to: [number, number]; where: string; cover: string[]; skip?: string };

const SPOTS: Record<string, Spot> = {
  FRONT: { main: [66, 46, 68, 38], also: [70, 84, 60, 24], from: [100, 32], to: [100, 62], where: "Stand in front of the car",
    cover: ["Bumper and grille", "Both headlamps", "Number plate"], skip: "The bonnet top may be in the frame, that is fine. The engine bay is a separate view at the end." },
  FRONT_LEFT_45: { main: [66, 46, 38, 52], from: [30, 36], to: [80, 72], where: "Stand at the front-left corner",
    cover: ["Front bumper corner", "Left headlamp", "Left front door"], skip: "Stay at the corner. The full side comes next." },
  LEFT_SIDE: { main: [66, 84, 30, 136], from: [22, 160], to: [68, 160], where: "Stand beside the left of the car",
    cover: ["Both left doors", "Left mirror", "Whole body line, front to rear"], skip: "Walk slowly along the car, keep the whole side in the frame." },
  REAR_LEFT_45: { main: [66, 202, 38, 52], from: [30, 264], to: [80, 228], where: "Stand at the rear-left corner",
    cover: ["Rear bumper corner", "Left tail lamp", "Left rear door"] },
  REAR: { main: [66, 214, 68, 40], also: [70, 190, 60, 24], from: [100, 270], to: [100, 240], where: "Stand behind the car",
    cover: ["Boot and bumper", "Both tail lamps", "Number plate"] },
  REAR_RIGHT_45: { main: [96, 202, 38, 52], from: [170, 264], to: [120, 228], where: "Stand at the rear-right corner",
    cover: ["Rear bumper corner", "Right tail lamp", "Right rear door"] },
  RIGHT_SIDE: { main: [104, 84, 30, 136], from: [178, 160], to: [132, 160], where: "Stand beside the right of the car",
    cover: ["Both right doors", "Right mirror", "Whole body line, front to rear"], skip: "Walk slowly along the car, keep the whole side in the frame." },
  FRONT_RIGHT_45: { main: [96, 46, 38, 52], from: [170, 36], to: [120, 72], where: "Stand at the front-right corner",
    cover: ["Front bumper corner", "Right headlamp", "Right front door"], skip: "Stay at the corner. The full side comes next." },
  ROOF_AND_GLASS: { main: [74, 98, 52, 104], from: [166, 40], to: [112, 104], where: "Stand a little away, camera held high",
    cover: ["Roof", "Windscreen", "Rear glass"], skip: "Only from a safe, raised spot. Never climb on the car." },
  ODOMETER: { main: [100, 102, 28, 24], from: [114, 160], to: [114, 118], where: "Sit in the driver's seat",
    cover: ["Instrument cluster", "Reading clearly visible"], skip: "Ignition on, car parked." },
  CHASSIS_NUMBER: { main: [80, 94, 40, 16], from: [100, 32], to: [100, 100], where: "Stand at the front, bonnet side",
    cover: ["Engraved chassis number", "Every digit readable"] },
  ENGINE_BAY: { main: [72, 50, 56, 52], from: [100, 30], to: [100, 66], where: "Stand in front, bonnet open",
    cover: ["Open bonnet", "Whole engine area", "Battery and fluid caps"], skip: "Open the bonnet only if it is safe." },
};

/** The drawing is a little shorter and wider than the raw outline, so the car looks like a real car (about 2.2 : 1 from above). */
const SX = 1.22, SY = 0.88;
const mp = ([x, y]: [number, number]): [number, number] => [100 + (x - 100) * SX, 150 + (y - 150) * SY];
const BODY = "M100 48C118 48 128 54 131 70L133 100C134 130 134 170 133 200L130 228C128 244 116 252 100 252C84 252 72 244 70 228L67 200C66 170 66 130 67 100L69 70C72 54 82 48 100 48Z";

export function ShotBrief({ code, title, instruction, acceptance, index, total, onOk, requireAcknowledgement = false, continuousEvidence = false }: { code: string; title: string; instruction: string; acceptance?: string; index: number; total: number; onOk: () => void; requireAcknowledgement?: boolean; continuousEvidence?: boolean }) {
  const { t } = useLanguage();
  const uid = useId().replace(/:/g, "");
  const paint = (name: string) => `url(#${uid}-${name})`;
  const card = useRef<HTMLDivElement>(null);
  const accept = useRef(onOk); accept.current = onOk;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    card.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); if (!requireAcknowledgement) accept.current(); }
      if (e.key === "Tab") {
        const buttons = card.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
        if (!buttons?.length) return;
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === card.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || document.activeElement === card.current)) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", key);
    return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", key); previous?.focus({ preventScroll: true }); };
  }, []);
  const sp = SPOTS[code] ?? SPOTS.FRONT;
  const [fx, fy] = mp(sp.from), [tx, ty] = mp(sp.to);
  const dx = tx - fx, dy = ty - fy, len = Math.hypot(dx, dy) || 1, px = -dy / len, py = dx / len, w = 24;
  const cone = `${fx},${fy} ${tx + px * w},${ty + py * w} ${tx - px * w},${ty - py * w}`;
  const R = (r: Rect) => ({ x: r[0], y: r[1], width: r[2], height: r[3] });
  return createPortal(
    <div className="as-brief" role="dialog" aria-modal="true" aria-label={title} onClick={requireAcknowledgement ? undefined : onOk}>
      <div className="as-brief-card brief-premium" ref={card} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <i className="as-brief-grab" aria-hidden />
        <header className="as-brief-head"><span>{t("View")} {index} {t("of")} {total}</span><h2>{title}</h2><div className="brief-progress" aria-hidden="true"><i style={{ width: `${index / Math.max(total, 1) * 100}%` }} /></div></header>
        <div className="as-brief-scroll">
        {continuousEvidence && <p className="as-brief-foot">{t("The inspection recording stays on while you read this guide. Keep the camera on the same car.")}</p>}
        {SHOT_EXAMPLES[code] ? <figure className="brief-example">
          <ShotExample key={code} code={code} title={title} />
          <figcaption>{t("Example angle · Match the view using your own car.")}</figcaption>
          {code === "ROOF_AND_GLASS" && <p>{t("Include the roof, windscreen and rear glass. Stay on the ground; never climb on the car.")}</p>}
        </figure> : <div className="brief-visual">
        <svg className="as-brief-map" viewBox="-12 15 224 270" aria-hidden="true">
        <defs>
          <linearGradient id={`${uid}-body`} x1="0" y1="0" x2="1" y2=".3"><stop stopColor="#7087a1" /><stop offset=".18" stopColor="#dce7f1" /><stop offset=".44" stopColor="#f4f8fc" /><stop offset=".7" stopColor="#b5c8dc" /><stop offset="1" stopColor="#647d99" /></linearGradient>
          <linearGradient id={`${uid}-glass`} x1="0" y1="0" x2=".8" y2="1"><stop stopColor="#12304c" /><stop offset=".5" stopColor="#345d7b" /><stop offset="1" stopColor="#0f223a" /></linearGradient>
          <linearGradient id={`${uid}-beam`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#4285f4" stopOpacity=".22" /><stop offset="1" stopColor="#4285f4" stopOpacity="0" /></linearGradient>
          <radialGradient id={`${uid}-ground`}><stop stopColor="#a9c7fa" stopOpacity=".3" /><stop offset="1" stopColor="#b8d5ff" stopOpacity="0" /></radialGradient>
          <pattern id={`${uid}-grid`} width="12" height="12" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r=".45" fill="currentColor" /></pattern>
          <clipPath id={`${uid}-clip`}><path d={BODY} /></clipPath>
        </defs>
          <rect x="-12" y="15" width="224" height="270" fill={paint("grid")} className="brief-grid" />
          <ellipse cx="100" cy="150" rx="96" ry="125" fill={paint("ground")} />
          <ellipse cx="100" cy="150" rx="78" ry="115" className="brief-orbit" />
          <polygon points={cone} fill={paint("beam")} />
        <g className="rt-vehicle" transform={`translate(100 150) scale(${SX} ${SY}) translate(-100 -150)`} aria-hidden="true">
          <g className="rt-wheels">{[80, 198].map(y => <g key={y}><rect x="61" y={y} width="12" height="28" rx="4" /><rect x="127" y={y} width="12" height="28" rx="4" /><path d={`M63 ${y+5}v18M137 ${y+5}v18`} stroke="#65738a" strokeWidth="1" /></g>)}</g>
          <path d={BODY} fill={paint("body")} className="rt-body" />
          <path d="M75 77Q100 65 125 77L122 105Q100 97 78 105Z" className="rt-bonnet" />
          <path d="M76 112Q100 99 124 112L126 133Q100 126 74 133ZM76 186Q100 194 124 186L121 207Q100 217 79 207Z" fill={paint("glass")} />
          <path d="M75 136L73 181L79 185L80 135ZM125 136L127 181L121 185L120 135Z" fill={paint("glass")} />
          <rect x="81" y="135" width="38" height="53" rx="10" fill={paint("glass")} stroke="#a3b7cd" strokeWidth=".7" />
          <path d="M85 143L114 138M85 147L114 142M81 166H119" stroke="#cee9ff" strokeOpacity=".2" strokeWidth=".7" />
          <path d="M70 117L68 195M130 117L132 195M69 158H75M125 158H131M77 221Q100 229 123 221" className="rt-seam" />
          <path d="M72 65Q78 59 88 60M112 60Q122 59 128 65" className="rt-headlight" />
          <path d="M74 236Q82 241 91 240M109 240Q118 241 126 236" className="rt-taillight" />
          <path d="M87 54H113M86 246H114" className="rt-grille" />
          <path d="M68 119L60 123Q58 129 67 127M132 119L140 123Q142 129 133 127" fill="#8199b1" stroke="#dbe7f2" strokeWidth=".6" />
          {sp.also && <rect {...R(sp.also)} className="bf-also" clipPath={paint("clip")} />}
          <rect {...R(sp.main)} className="bf-zone" clipPath={paint("clip")} />
        </g>
          <g className="bf-you"><circle cx={fx} cy={fy} r="12" className="bf-pulse" /><circle cx={fx} cy={fy} r="7" /><circle cx={fx} cy={fy} r="2.5" className="bf-dot" /></g>
          <text x="100" y="28" className="bf-lbl" textAnchor="middle">{t("Front")}</text>
          <text x="100" y="281" className="bf-lbl" textAnchor="middle">{t("Rear")}</text>
        </svg>
        <ul className="as-brief-legend" aria-hidden>
          <li><i className="you" />{t("You stand here")}</li>
          <li><i className="rec" />{t("Record this")}</li>
          {sp.also && <li><i className="also" />{t("Fine if in frame")}</li>}
        </ul>
        </div>
        }
        {needsDetailPass(code) && <p className="as-brief-foot">{t("First record the whole view from a few steps back. Then move closer on the same side for scratches, dents and surface details. You control Start and Stop.")}</p>}
        <section className="as-brief-group brief-position">
          <div className="as-brief-row"><b>{t(sp.where)}</b><span>{instruction}</span></div>
        </section>
        <section className="as-brief-group">
          <h3>{t("One video should show")}</h3>
          <ul>{sp.cover.map((c) => <li key={c}><i><Icon n="check" size={13} stroke={3.2} /></i>{t(c)}</li>)}</ul>
        </section>
        {(acceptance || sp.skip) && <p className="as-brief-foot">{[acceptance, sp.skip ? t(sp.skip) : ""].filter(Boolean).join(" ")}</p>}
        </div>
        <div className="as-brief-actions"><button className="as-brief-btn" onClick={onOk}>{t("Okay, got it")}</button></div>
      </div>
    </div>,
    document.body,
  );
}
