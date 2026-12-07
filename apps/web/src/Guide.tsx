import type { ShotCfg } from "./api";

/** Car seen from above, facing UP. Left of the car is on the LEFT of the picture, so left/right can never be confused. */
const POS: Record<string, [number, number]> = {
  front: [80, 14], front_left: [28, 40], left: [18, 100], rear_left: [28, 160], rear: [80, 186],
  rear_right: [132, 160], right: [142, 100], front_right: [132, 40], roof: [80, 100], closeup: [80, 100],
};

export function CarMap({ shot, size = 96 }: { shot: ShotCfg; size?: number }) {
  const [cx, cy] = POS[shot.orientation] ?? POS.closeup;
  const left = ["front_left", "left", "rear_left"].includes(shot.orientation);
  const right = ["front_right", "right", "rear_right"].includes(shot.orientation);
  return (
    <svg viewBox="0 0 160 200" width={size} height={(size * 200) / 160} role="img" aria-label={`Stand at the ${shot.title.toLowerCase()} of the car`} className="cx-map">
      <defs>
        <marker id="arr" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="#6fd8ff" /></marker>
      </defs>
      {/* the walk: front -> left side -> back -> right side (anticlockwise from above) */}
      <path d="M80 14 C 20 14, 14 60, 18 100 C 20 150, 40 186, 80 186 C 120 186, 140 150, 142 100 C 146 60, 140 14, 80 14" fill="none" stroke="#6fd8ff" strokeOpacity=".28" strokeWidth="2" strokeDasharray="3 5" markerEnd="url(#arr)" />
      <rect x="52" y="44" width="56" height="112" rx="22" className="cx-car" />
      <rect x="60" y="58" width="40" height="22" rx="8" className="cx-glass" />
      <rect x="60" y="120" width="40" height="18" rx="7" className="cx-glass" />
      <circle cx="52" cy="66" r="5" className="cx-wheel" /><circle cx="108" cy="66" r="5" className="cx-wheel" />
      <circle cx="52" cy="134" r="5" className="cx-wheel" /><circle cx="108" cy="134" r="5" className="cx-wheel" />
      <text x="80" y="38" textAnchor="middle" className="cx-maplabel">FRONT</text>
      <text x="38" y="104" textAnchor="middle" className={`cx-mapside ${left ? "on" : ""}`}>L</text>
      <text x="122" y="104" textAnchor="middle" className={`cx-mapside ${right ? "on" : ""}`}>R</text>
      <circle cx={cx} cy={cy} r="14" className="cx-ping" />
      <circle cx={cx} cy={cy} r="7" className="cx-you" />
    </svg>
  );
}

/** Soft outline showing roughly how the frame should look. Screen only: never recorded. */
export function Viewfinder({ shot }: { shot: ShotCfg }) {
  const o = shot.orientation;
  let shape: JSX.Element;
  if (o === "left" || o === "right") shape = <rect x="8" y="34" width="84" height="32" rx="8" />;
  else if (o === "front" || o === "rear") shape = <rect x="22" y="28" width="56" height="44" rx="10" />;
  else if (o === "roof") shape = <path d="M20 70 L34 30 L66 30 L80 70 Z" />;
  else if (shot.kind === "closeup") shape = <rect x="26" y="34" width="48" height="32" rx="6" />;
  else shape = <path d="M10 66 L30 34 L88 34 L88 66 Z" />;
  return (
    <svg className="cx-guide" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <g fill="none" stroke="#6fd8ff" strokeWidth="1" strokeDasharray="3 3" opacity=".85">{shape}</g>
    </svg>
  );
}
export const TopDownMap = CarMap;
