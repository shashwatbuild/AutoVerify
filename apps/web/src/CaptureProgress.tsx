import { Icon } from "./icons";
import { EXPECT } from "./viewguard";
import { useLanguage } from "./i18n";
import "./capture-progress.css";

export type ProgressView = { code: string; title: string; thumb?: string; complete?: boolean };
/** Close-up views sit on the car itself, as fractions of the car's length (x, front is left) and width (y). */
const INNER: Record<string, [number, number]> = { ENGINE_BAY: [-0.3, 0], ROOF_AND_GLASS: [0, 0], ODOMETER: [-0.12, 0.18], CHASSIS_NUMBER: [-0.2, -0.16] };
const CX = 80, CY = 50, RX = 68, RY = 40, FAN = 52;

/** Where the phone should be, drawn on a car seen from above with its front to the left (viewBox 160 x 100).
 *  `rel` is how far round the car, clockwise from the front, the view sits: front = left, rear = right, the car's right side = top. */
export function locatorDot(code: string): { x: number; y: number; outside: boolean } | null {
  const ex = EXPECT[code];
  if (ex) { const a = (ex.rel * Math.PI) / 180; return { x: CX - RX * Math.cos(a), y: CY - RY * Math.sin(a), outside: true }; }
  const inner = INNER[code];
  return inner ? { x: CX + inner[0] * 100, y: CY + inner[1] * 60, outside: false } : null;
}

/** A soft fan of light from the standing spot, opening towards the car. */
export function fanPath(dot: { x: number; y: number }, length = FAN, spread = 0.62): string {
  const th = Math.atan2(CY - dot.y, CX - dot.x), at = (t: number) => `${(dot.x + length * Math.cos(t)).toFixed(1)} ${(dot.y + length * Math.sin(t)).toFixed(1)}`;
  return `M${dot.x.toFixed(1)} ${dot.y.toFixed(1)} L${at(th - spread)} A${length} ${length} 0 0 1 ${at(th + spread)} Z`;
}

/** Up to five views down the left edge (complete = green frame, current = white frame) and a small car showing where to stand. */
const WINDOW = 5;
export function windowStart(index: number, total: number, size = WINDOW) { return Math.max(0, Math.min(index - 1, total - size)); }

export default function CaptureProgress({ views, currentCode, uploaded = 0 }: { views: ProgressView[]; currentCode: string; uploaded?: number }) {
  const { t } = useLanguage();
  const index = Math.max(0, views.findIndex(v => v.code === currentCode));
  const start = windowStart(index, views.length);
  const dot = locatorDot(currentCode);
  return <>
    <div className="cp-rail l" aria-hidden="true" /><div className="cp-rail r" aria-hidden="true" />
    <ol className="cp-strip" aria-label={t("Views to capture")}>
      {views.slice(start, start + WINDOW).map((v, i) => { const n = start + i; return <li key={v.code} className={v.code === currentCode ? "now" : v.complete ? "done" : ""} aria-current={v.code === currentCode ? "step" : undefined} title={t(v.title)}>
        {v.thumb && <img src={v.thumb} alt="" />}<b>{n + 1}</b>{v.complete && <span className="cp-complete" aria-label={t("Photos captured")}><Icon n="check" size={12} /></span>}
      </li>; })}
    </ol>
    <div className="cp-count">{uploaded}/{views.length} {t("saved")}</div>
    {dot && <div className="cp-locator" role="img" aria-label={`${t("Where to stand")}: ${t(views[index]?.title ?? "")}`}>
      <svg viewBox="0 0 160 100" aria-hidden="true">
        <defs>
          <radialGradient id="cp-glow" gradientUnits="userSpaceOnUse" cx={dot.x} cy={dot.y} r={FAN}><stop offset="0%" stopColor="#3dff8a" stopOpacity=".95" /><stop offset="55%" stopColor="#05e660" stopOpacity=".45" /><stop offset="100%" stopColor="#05e660" stopOpacity="0" /></radialGradient>
          <filter id="cp-grain" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="4" result="n" /><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 2.2 -0.55" result="a" /><feComposite in="SourceGraphic" in2="a" operator="in" /></filter>
        </defs>
        {dot.outside && <g><path d={fanPath(dot)} fill="url(#cp-glow)" opacity=".55" /><path d={fanPath(dot)} fill="url(#cp-glow)" filter="url(#cp-grain)" /></g>}
        <image className="cp-car" href="/images/inspection-top-car.webp" x="55.75" y="-2" width="48.5" height="104" preserveAspectRatio="xMidYMid meet" transform="rotate(-90 80 50)" />
        <circle className={`cp-dot ${dot.outside ? "" : "in"}`} cx={dot.x} cy={dot.y} r={dot.outside ? 5.5 : 4} />
      </svg>
    </div>}
  </>;
}
