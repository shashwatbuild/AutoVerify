import { circDiff, hamming, OPPOSITES, SAME_MAX_HAMMING, MIN_HEADING_DIFF } from "./sides";
export type WideView = { hash: string; heading: number | null };
/** Two agreeing hints can request a retake; neither proves physical vehicle position. */
export function repeatedOpposite(code: string, current: WideView, previous: Record<string, WideView>): "repeat" | "uncertain" | "clear" {
  let uncertain = current.heading === null || !Number.isFinite(current.heading) || !/^[01]{64}$/.test(current.hash);
  for (const other of OPPOSITES[code] ?? []) {
    const p = previous[other]; if (!p) continue;
    const alike = /^[01]{64}$/.test(current.hash) && /^[01]{64}$/.test(p.hash) && hamming(current.hash, p.hash) <= SAME_MAX_HAMMING;
    const sameHeading = current.heading !== null && p.heading !== null && circDiff(current.heading, p.heading) < MIN_HEADING_DIFF;
    if (alike && sameHeading) return "repeat";
    if (alike || sameHeading || p.heading === null) uncertain = true;
  }
  return uncertain ? "uncertain" : "clear";
}
export const needsDetailPass = (code: string) => !["CHASSIS_NUMBER", "ODOMETER", "ENGINE_BAY"].includes(code);
export function captureHint(code: string, detail: boolean): string {
  if (code === "CHASSIS_NUMBER") return "Keep every chassis digit sharp and readable. Stop when you have captured it clearly.";
  if (code === "ODOMETER") return "Show the complete reading clearly. Keep the car parked.";
  if (code === "ENGINE_BAY") return "Show the whole engine bay, then any visible damage. Open the bonnet only when safe.";
  return detail ? "Move closer on the same side. Sweep slowly across scratches, dents and the panel surface." : "Show the whole panel from a few steps back. Then tap Close-up.";
}
/** End-of-clip re-anchor. Different headings request repositioning; weak evidence stays uncertain. */
export function confirmWideView(start: WideView, end: WideView): "mismatch" | "consistent" | "uncertain" {
  const validHash = /^[01]{64}$/.test(start.hash) && /^[01]{64}$/.test(end.hash);
  if (start.heading === null || end.heading === null) return "uncertain";
  const angle = circDiff(start.heading, end.heading);
  if (angle > 65) return validHash && hamming(start.hash, end.hash) > 16 ? "mismatch" : "uncertain";
  return validHash && hamming(start.hash, end.hash) <= 16 && angle <= 35 ? "consistent" : "uncertain";
}
