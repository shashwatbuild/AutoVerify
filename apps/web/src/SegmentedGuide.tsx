import { readiness, type CapturePhase } from "./focusAssistCore";

// A responsive UI overlay, not an image asset or a representation of vehicle surface coverage.
export function SegmentedGuide({ width, height, phase, progress, paused, confirmed }: {
  width: number; height: number; phase: CapturePhase; progress: number; paused: boolean; confirmed: boolean;
}) {
  const { state, filled } = readiness(phase, progress, paused, confirmed);
  const w = Math.max(32, width), h = Math.max(32, height), inset = 7;
  const radius = Math.min(40, w / 5, h / 5), horizontal = w - 2 * inset - 2 * radius, vertical = h - 2 * inset - 2 * radius;
  const arc = Math.PI * radius / 2, perimeter = 2 * horizontal + 2 * vertical + 4 * arc, count = 72;
  const point = (distance: number) => {
    const lengths = [horizontal, arc, vertical, arc, horizontal, arc, vertical, arc];
    let part = 0, d = distance;
    while (part < 7 && d > lengths[part]) d -= lengths[part++];
    const a = d / radius;
    switch (part) {
      case 0: return [inset + radius + d, inset];
      case 1: return [w - inset - radius + radius * Math.sin(a), inset + radius - radius * Math.cos(a)];
      case 2: return [w - inset, inset + radius + d];
      case 3: return [w - inset - radius + radius * Math.cos(a), h - inset - radius + radius * Math.sin(a)];
      case 4: return [w - inset - radius - d, h - inset];
      case 5: return [inset + radius - radius * Math.sin(a), h - inset - radius + radius * Math.cos(a)];
      case 6: return [inset, h - inset - radius - d];
      default: return [inset + radius - radius * Math.cos(a), inset + radius - radius * Math.sin(a)];
    }
  };
  return <><svg className={`fa-segments ${state}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" data-filled-ticks={Math.floor(filled * count)}>
    {Array.from({ length: count }, (_, i) => {
      const at = perimeter * i / count, center = point(at), nearby = point((at + 1) % perimeter);
      const dx = nearby[0] - center[0], dy = nearby[1] - center[1], length = Math.hypot(dx, dy) || 1;
      const nx = dy / length * 0.01, ny = -dx / length * 0.01;   // a dot, not a dash
      const start = [center[0] - nx, center[1] - ny], end = [center[0] + nx, center[1] + ny];
      return <path key={i} d={`M${start[0]} ${start[1]}L${end[0]} ${end[1]}`} className={i < Math.floor(filled * count) ? "filled" : ""} />;
    })}
  </svg>
    <svg className={`fa-horizon ${state}`} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <line className="fa-horizon-thread" x1={w * .12} y1={h / 2} x2={w * .88} y2={h / 2} />
      {Array.from({ length: 25 }, (_, i) => <circle key={i}
        cx={w * (.12 + .76 * i / 24)} cy={h / 2}
        r={i === 12 ? 3 : i % 6 === 0 ? 2.2 : 1.4}
        opacity={.35 + .65 * (1 - Math.abs(i - 12) / 12)} />)}
      <circle className="fa-horizon-center" cx={w / 2} cy={h / 2} r={8} />
    </svg>
  </>;
}
