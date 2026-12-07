/** Where on the 3D car a real finding goes. A finding knows which view's photo it came from and where in that photo it sits (a box, as fractions 0..1);
 *  from that, a point on the car is estimated and a ray is aimed at it so the mark lands on the real surface. It is an estimate: the photo is not a measurement. */
export type Box = { x: number; y: number; w: number; h: number };
export type Aim = { from: [number, number, number]; dir: [number, number, number]; at: [number, number, number] };   // `at`: the estimated spot on the car (metres; the car faces +x, its right side is +z)
const L = 4.2, W = 1.85;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const norm = (v: [number, number, number]): [number, number, number] => { const n = Math.hypot(...v) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };

/** The spot on the car for a box seen in the photo of `shot`, or null for views that show no body panel (odometer, chassis number). */
export function aimFor(shot: string, box?: Box): Aim | null {
  const cx = clamp(box ? box.x + box.w / 2 : 0.5, 0, 1), cy = clamp(box ? box.y + box.h / 2 : 0.5, 0, 1);
  const y = clamp(0.2 + (1 - cy) * 1.3, 0.25, 1.45);   // photo height -> height on the car
  const side = (p: [number, number, number]): Aim => {   // a corner view: aim from outside along the surface normal of an ellipse around the car
    const n = norm([p[0] / (L / 2) ** 2, 0, p[2] / (W / 2) ** 2]);
    return { from: [p[0] + n[0] * 5, p[1], p[2] + n[2] * 5], dir: [-n[0], 0, -n[2]], at: p };
  };
  switch (shot) {
    case "LEFT_SIDE": { const x = L / 2 - cx * L; return { from: [x, y, -5], dir: [0, 0, 1], at: [x, y, -W / 2] }; }   // seen from the left, the front is at the left of the photo
    case "RIGHT_SIDE": { const x = -L / 2 + cx * L; return { from: [x, y, 5], dir: [0, 0, -1], at: [x, y, W / 2] }; }
    case "FRONT": { const z = (0.5 - cx) * W; return { from: [5, y, z], dir: [-1, 0, 0], at: [L / 2, y, z] }; }   // facing the front, the car's left is at the right of the photo
    case "REAR": { const z = (cx - 0.5) * W; return { from: [-5, y, z], dir: [1, 0, 0], at: [-L / 2, y, z] }; }
    case "FRONT_LEFT_45": return side([0.9 + 1.2 * cx, y, -0.9 * (1 - cx)]);
    case "FRONT_RIGHT_45": return side([2.1 - 1.2 * cx, y, 0.9 * cx]);
    case "REAR_LEFT_45": return side([-0.9 - 1.2 * cx, y, -0.9 * (1 - cx)]);
    case "REAR_RIGHT_45": return side([-2.1 + 1.2 * cx, y, 0.9 * cx]);
    case "ROOF_AND_GLASS": { const x = (0.5 - cy) * 2.4, z = (cx - 0.5) * 1.5; return { from: [x, 3, z], dir: [0, -1, 0], at: [x, 1.4, z] }; }
    case "ENGINE_BAY": { const z = (cx - 0.5) * 1.5; return { from: [1.5, 3, z], dir: [0, -1, 0], at: [1.5, 0.9, z] }; }
    default: return null;
  }
}

/** A plain name for the part of the car at a spot. */
export function partName(at: [number, number, number], from?: [number, number, number]): string {
  const [x, y, z] = at, top = from ? from[1] > 2 : false, side = z > 0 ? "Right" : "Left";
  if (top) return x > 0.9 ? "Bonnet" : x < -1.2 ? "Boot lid" : "Roof";
  if (x > 1.7) return y < 0.62 ? "Front bumper" : "Front, headlamp";
  if (x < -1.7) return y < 0.62 ? "Rear bumper" : "Rear, tail lamp";
  if (y > 1.1) return `${side} window`;
  if (x > 1.0) return `${side} front fender`;
  if (x < -1.0) return `${side} rear quarter`;
  return `${side} ${x >= 0.15 ? "front" : "rear"} door`;
}

/** How sure the model is, in words. Every finding still goes to a person. */
export function levelOf(confidence: number): "High" | "Medium" | "Low" { return confidence >= 0.8 ? "High" : confidence >= 0.5 ? "Medium" : "Low"; }

export type RealFinding = { label: string; confidence: number; shot: string; bbox?: Box };
export type Item = { id: number; kind: string; part: string; level: string; hot: boolean; score?: number; from: [number, number, number]; dir: [number, number, number] };

/** The findings of a whole inspection as marks on the car. Findings from views that show no panel are left out; the strongest come first. */
export function toItems(findings: RealFinding[]): Item[] {
  const out: Omit<Item, "id">[] = [];
  for (const f of [...findings].sort((a, b) => b.confidence - a.confidence)) {
    const aim = aimFor(f.shot, f.bbox); if (!aim) continue;
    const kind = f.label ? f.label.charAt(0).toUpperCase() + f.label.slice(1).toLowerCase() : "Damage";
    const level = levelOf(f.confidence);
    out.push({ kind, part: partName(aim.at, aim.from), level, hot: level === "High", score: f.confidence, from: aim.from, dir: aim.dir });
  }
  return out.map((o, i) => ({ ...o, id: i + 1 }));
}
