/** The parts a customer taps on the 360 view, where each sits on a typical car, and how to put a pin on it in any frame of the spin. */
export type Part = { id: string; shot?: string; label: string; short: string; x: number; z: number; y: number; kind: "ext" | "in" | "doc"; top?: boolean };

// Car space in metres: x forward (front = +), z to the car's right (left = -), y up. A typical car is about 4.2 x 1.8 x 1.5.
export const PARTS: Part[] = [
  { id: "FRONT", shot: "FRONT", label: "Front bumper and plate", short: "Front", x: 2.1, z: 0, y: 0.5, kind: "ext" },
  { id: "ENGINE_BAY", shot: "ENGINE_BAY", label: "Bonnet and engine", short: "Bonnet", x: 1.3, z: 0, y: 0.95, kind: "ext", top: true },
  { id: "FRONT_LEFT_45", shot: "FRONT_LEFT_45", label: "Front-left corner", short: "Front left", x: 1.75, z: -0.8, y: 0.6, kind: "ext" },
  { id: "LEFT_SIDE", shot: "LEFT_SIDE", label: "Left doors", short: "Left doors", x: 0, z: -0.9, y: 0.8, kind: "ext" },
  { id: "REAR_LEFT_45", shot: "REAR_LEFT_45", label: "Back-left corner", short: "Back left", x: -1.75, z: -0.8, y: 0.7, kind: "ext" },
  { id: "REAR", shot: "REAR", label: "Boot and rear plate", short: "Back", x: -2.1, z: 0, y: 0.8, kind: "ext" },
  { id: "REAR_RIGHT_45", shot: "REAR_RIGHT_45", label: "Back-right corner", short: "Back right", x: -1.75, z: 0.8, y: 0.7, kind: "ext" },
  { id: "RIGHT_SIDE", shot: "RIGHT_SIDE", label: "Right doors", short: "Right doors", x: 0, z: 0.9, y: 0.8, kind: "ext" },
  { id: "FRONT_RIGHT_45", shot: "FRONT_RIGHT_45", label: "Front-right corner", short: "Front right", x: 1.75, z: 0.8, y: 0.6, kind: "ext" },
  { id: "ROOF_AND_GLASS", shot: "ROOF_AND_GLASS", label: "Roof and windscreen", short: "Roof", x: 0.3, z: 0, y: 1.45, kind: "ext", top: true },
  { id: "ODOMETER", shot: "ODOMETER", label: "Dashboard and kilometres", short: "Dashboard", x: 0.5, z: 0.35, y: 1.0, kind: "in" },
  { id: "CHASSIS_NUMBER", shot: "CHASSIS_NUMBER", label: "Chassis number", short: "Chassis", x: 0.9, z: -0.45, y: 0.9, kind: "in" },
  { id: "rc", label: "RC (registration)", short: "RC", x: 0, z: 0, y: 0, kind: "doc" },
  { id: "policy", label: "Previous policy", short: "Policy", x: 0, z: 0, y: 0, kind: "doc" },
];
export const REQUIRED_SHOTS = PARTS.filter((p) => p.shot).map((p) => p.shot!);

export type Box = { x: number; y: number; w: number; h: number };
export const DEFAULT_BOX: Box = { x: 0.12, y: 0.2, w: 0.76, h: 0.6 };

/** Where a part's pin sits (as fractions of the frame) when the camera is at `az` degrees round the car (0 = in front, turning towards the
 * car's left). Null when that part faces away. The car's box in the frame scales the car, so the pin lands on the car whatever its size. */
export function pinAt(p: Part, az: number, box: Box = DEFAULT_BOX): { x: number; y: number; depth: number } | null {
  if (p.kind !== "ext") return null;
  const a = (az * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
  const depth = p.x * c - p.z * s;   // how much it faces the camera
  if (!p.top && depth < 0.25) return null;
  if (p.top && depth < -1.2) return null;
  const u = -p.z * c - p.x * s;      // across the screen (right is +)
  const half = 2.1 * Math.abs(s) + 0.9 * Math.abs(c);
  const px = box.x + box.w / 2 + (u / half) * (box.w / 2);
  const py = box.y + box.h * (1 - Math.min(1, p.y / 1.5)) - (p.top ? 0 : 0);
  return { x: px, y: py, depth };
}

/** The angle on the spin at which a part faces the camera best, for turning the car to it. */
export function bestAz(p: Part): number {
  let best = 0, score = -9;
  for (let az = 0; az < 360; az += 5) { const a = (az * Math.PI) / 180, d = p.x * Math.cos(a) - p.z * Math.sin(a); if (d > score) { score = d; best = az; } }
  return best;
}
