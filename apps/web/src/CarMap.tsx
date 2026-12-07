import { ZONE_CENTER, ZONE_LABEL, type Severity, type Zone } from "./damageModel";
import { PANEL_CENTERS, PANEL_PATHS } from "./reportPanels";

/** Top-down car with the parts we can check. A part is coloured by its worst estimated severity; untouched parts stay neutral.
 *  With `counts`, a dot sits on every part that has damage and can be tapped to pick that part. */
const ZONES: { zone: Zone; d: string }[] = [
  { zone: "front", d: "M52 34 Q100 10 148 34 L146 58 Q100 46 54 58 Z" },
  { zone: "hood", d: "M54 62 Q100 50 146 62 L142 128 L58 128 Z" },
  { zone: "roof", d: "M58 132 L142 132 L140 226 L60 226 Z" },
  { zone: "rear", d: "M60 230 L140 230 L144 296 Q100 316 56 296 Z" },
  { zone: "left_front", d: "M26 62 L50 62 L54 128 L24 124 Q18 92 26 62 Z" },
  { zone: "left_side", d: "M24 132 L54 132 L56 226 L24 226 Z" },
  { zone: "left_rear", d: "M24 230 L56 230 L52 292 L28 292 Q18 262 24 230 Z" },
  { zone: "right_front", d: "M174 62 L150 62 L146 128 L176 124 Q182 92 174 62 Z" },
  { zone: "right_side", d: "M176 132 L146 132 L144 226 L176 226 Z" },
  { zone: "right_rear", d: "M176 230 L144 230 L148 292 L172 292 Q182 262 176 230 Z" },
];

const ART = 244 / 1024;   // the report illustration is 1024 wide, drawn here 244 units wide
const ART_TRANSFORM = `scale(${ART})`;
type Props = { variant?: "blueprint" | "pattern"; severity: Partial<Record<Zone, Severity>>; label: string; counts?: Partial<Record<Zone, number>>; selected?: Zone | null; onSelect?: (zone: Zone) => void };

export function CarMap({ variant, severity, label, counts, selected, onSelect }: Props) {
  return <svg className={`dm-map ${variant ? `dm-map-${variant}` : ""}`} viewBox={variant ? "0 0 244 366" : "0 0 200 330"} role={onSelect ? "group" : "img"} aria-label={label}>
    <rect className="dm-wheel" x="12" y="78" width="14" height="40" rx="6" /><rect className="dm-wheel" x="174" y="78" width="14" height="40" rx="6" />
    <rect className="dm-wheel" x="12" y="238" width="14" height="40" rx="6" /><rect className="dm-wheel" x="174" y="238" width="14" height="40" rx="6" />
    {variant && <image className="dm-panel-art" href="/images/report-car-illustration.webp" x="0" y="0" width="244" height="366" preserveAspectRatio="none" aria-hidden="true" />}
    {ZONES.map(z => <g key={z.zone}>
      <path d={variant ? PANEL_PATHS[z.zone] : z.d} transform={variant ? ART_TRANSFORM : undefined} className={`dm-zone ${severity[z.zone] ? `sev-${severity[z.zone]}` : ""} ${selected === z.zone ? "picked" : ""}`}><title>{ZONE_LABEL[z.zone]}</title></path>
      {variant === "pattern" && <path className={`dm-panel-edge ${severity[z.zone] ? `sev-${severity[z.zone]}` : ""}`} d={PANEL_PATHS[z.zone]} transform={ART_TRANSFORM} vectorEffect="non-scaling-stroke" />}
    </g>)}
    <path className="dm-glass" d="M70 142 L130 142 L126 176 L74 176 Z" /><path className="dm-glass" d="M72 190 L128 190 L130 218 L70 218 Z" />
    {counts && ZONES.filter(z => counts[z.zone]).map(z => { const [x, y] = variant ? [PANEL_CENTERS[z.zone][0] * ART, PANEL_CENTERS[z.zone][1] * ART] : ZONE_CENTER[z.zone]; return <g key={z.zone} className={`dm-dot ${selected === z.zone ? "picked" : ""}`} tabIndex={onSelect ? 0 : undefined} role={onSelect ? "button" : undefined} aria-label={`${ZONE_LABEL[z.zone]}: ${counts[z.zone]}`}
      onClick={() => onSelect?.(z.zone)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect?.(z.zone); } }}>
      <circle className="dm-dot-ring" cx={x} cy={y} r="13" /><circle className="dm-dot-core" cx={x} cy={y} r="7" />
    </g>; })}
  </svg>;
}
