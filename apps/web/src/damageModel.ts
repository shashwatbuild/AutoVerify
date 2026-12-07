/** Turns the AI's possible findings into something a customer can review: which car part, how serious it looks, and a count per part.
 *  Severity here is an estimate from the size of the marked area and the model's confidence. It is not a repair assessment,
 *  and a person still checks every finding before anything is decided. */
export type Box = { x: number; y: number; w: number; h: number };
export type Zone = "front" | "hood" | "roof" | "rear" | "left_front" | "left_side" | "left_rear" | "right_front" | "right_side" | "right_rear";
export type Severity = "low" | "medium" | "high";
export type Decision = "confirmed" | "rejected";

export const SHOT_PART: Record<string, { zone: Zone; label: string }> = {
  FRONT: { zone: "front", label: "Front bumper" },
  ENGINE_BAY: { zone: "hood", label: "Bonnet" },
  FRONT_LEFT_45: { zone: "left_front", label: "Left front corner" },
  LEFT_SIDE: { zone: "left_side", label: "Left doors" },
  REAR_LEFT_45: { zone: "left_rear", label: "Left rear corner" },
  REAR: { zone: "rear", label: "Rear bumper and boot" },
  REAR_RIGHT_45: { zone: "right_rear", label: "Right rear corner" },
  RIGHT_SIDE: { zone: "right_side", label: "Right doors" },
  FRONT_RIGHT_45: { zone: "right_front", label: "Right front corner" },
  ROOF_AND_GLASS: { zone: "roof", label: "Roof and windscreen" },
};

export type Evidence = { frame: number; bbox?: Box; confidence?: number; capture_type?: string | null };
export type Finding = {
  id: string; shotCode: string; shotTitle: string; label: string; confidence: number; frame?: number; bbox?: Box; jobId: string; sample: boolean;
  evidence?: Evidence[]; reviewRequired?: boolean; uncertain?: boolean; note?: string; alsoSeen?: { shotCode: string; frame?: number }[];
};
export type PartGroup = { zone: Zone; part: string; findings: Finding[]; severity: Severity };

const RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2 };
export const maxSeverity = (a: Severity, b: Severity): Severity => (RANK[a] >= RANK[b] ? a : b);

/** Larger marked areas and higher confidence read as more serious. A missing box is treated as low, never high. */
export function estimateSeverity(confidence: number, bbox?: Box): Severity {
  if (!bbox) return "low";
  const area = Math.max(0, bbox.w) * Math.max(0, bbox.h);
  if (area >= 0.12 || (area >= 0.06 && confidence >= 0.8)) return "high";
  if (area >= 0.03) return "medium";
  return "low";
}

export const partFor = (shotCode: string) => SHOT_PART[shotCode] ?? { zone: "front" as Zone, label: "Other" };

export function groupByPart(findings: Finding[]): PartGroup[] {
  const groups = new Map<string, PartGroup>();
  for (const f of findings) {
    const { zone, label } = partFor(f.shotCode);
    const severity = estimateSeverity(f.confidence, f.bbox);
    const group = groups.get(label);
    if (group) { group.findings.push(f); group.severity = maxSeverity(group.severity, severity); }
    else groups.set(label, { zone, part: label, findings: [f], severity });
  }
  return [...groups.values()];
}

/** Worst severity per car zone, ignoring findings the customer marked as not damage. */
export function zoneSeverity(findings: Finding[], decisions: Record<string, Decision | undefined>): Partial<Record<Zone, Severity>> {
  const out: Partial<Record<Zone, Severity>> = {};
  for (const f of findings) {
    if (decisions[f.id] === "rejected") continue;
    const zone = partFor(f.shotCode).zone, severity = estimateSeverity(f.confidence, f.bbox);
    out[zone] = out[zone] ? maxSeverity(out[zone]!, severity) : severity;
  }
  return out;
}

export const countByDecision = (findings: Finding[], decisions: Record<string, Decision | undefined>) => ({
  confirmed: findings.filter(f => decisions[f.id] === "confirmed").length,
  rejected: findings.filter(f => decisions[f.id] === "rejected").length,
  open: findings.filter(f => !decisions[f.id]).length,
});

/** One picture the customer took (a view), with whatever the AI noticed in it. A picture with no findings is still part of the swipe. */
export type Shoot = { id: string; shotCode: string; shotTitle: string; jobId: string; sample: boolean; frame?: number; thumb?: string; findings: Finding[]; limits?: string[] };
export type RawFinding = { finding_id?: string; label: string; confidence: number; frame?: number; bbox?: Box; evidence?: Evidence[]; needs_review?: boolean; reasoning?: string };
export type ShootInput = { code: string; title: string; jobId?: string; sample: boolean; frames?: number[]; thumb?: string; findings: RawFinding[]; limits?: string[] };

/** Corner views and the views next to them. A damage near a corner can be seen from both, so it must not be counted twice. */
const CORNER_NEIGHBOURS: Record<string, string[]> = {
  FRONT_LEFT_45: ["FRONT", "LEFT_SIDE"], FRONT_RIGHT_45: ["FRONT", "RIGHT_SIDE"],
  REAR_LEFT_45: ["REAR", "LEFT_SIDE"], REAR_RIGHT_45: ["REAR", "RIGHT_SIDE"],
};

/** The same kind of damage found in a corner view and in a neighbouring view is treated as one finding, kept on the corner (the more specific part).
 *  Pairs are matched by type and rank only, since the views differ, so every merged finding is marked uncertain and stays reviewable.
 *  If the two views really show different damages, the count is one too low and the note says so; it is never one too high. */
export function mergeNeighbouringViews(shoots: Shoot[]): Shoot[] {
  const byCode = new Map(shoots.map(s => [s.shotCode, s]));
  const absorbed = new Set<string>();
  for (const [corner, neighbours] of Object.entries(CORNER_NEIGHBOURS)) {
    const cornerShoot = byCode.get(corner); if (!cornerShoot) continue;
    for (const code of neighbours) {
      const other = byCode.get(code); if (!other) continue;
      for (const mine of cornerShoot.findings) {
        const twin = other.findings.filter(f => f.label === mine.label && !absorbed.has(f.id)).sort((a, b) => b.confidence - a.confidence)[0];
        if (!twin || (mine.alsoSeen ?? []).some(x => x.shotCode === code)) continue;
        absorbed.add(twin.id);
        mine.alsoSeen = [...(mine.alsoSeen ?? []), { shotCode: code, frame: twin.frame }];
        mine.uncertain = true;
        mine.note = "May also be visible from another view. A person will check.";
        mine.evidence = [...(mine.evidence ?? (mine.frame !== undefined ? [{ frame: mine.frame, bbox: mine.bbox, confidence: mine.confidence }] : [])), ...(twin.evidence ?? (twin.frame !== undefined ? [{ frame: twin.frame, bbox: twin.bbox, confidence: twin.confidence }] : []))];
      }
    }
  }
  return shoots.map(s => ({ ...s, findings: s.findings.filter(f => !absorbed.has(f.id)) }));
}

/** One entry per analysed view, in capture order. Each finding is a separate physical damage (the server has already merged the images of one view);
 *  two damages of the same type on one view stay two. Neighbouring views are merged afterwards so one damage is not counted twice. */
export function buildShoots(inputs: ShootInput[]): Shoot[] {
  const shoots = inputs.filter(i => !!i.jobId).map(i => {
    const findings: Finding[] = i.findings.map((f, n) => ({ id: f.finding_id ?? `${i.code}:${f.label}:${n}`, shotCode: i.code, shotTitle: i.title, label: f.label, confidence: f.confidence, frame: f.frame, bbox: f.bbox,
      jobId: i.jobId!, sample: i.sample, evidence: f.evidence, reviewRequired: f.confidence < .9 || f.needs_review, uncertain: f.needs_review || undefined, note: f.confidence < .9 ? "Model confidence below 90% · human review required" : f.needs_review ? f.reasoning ?? "Evidence matching needs human review" : undefined }));
    const middle = i.frames?.length ? i.frames[Math.floor(i.frames.length / 2)] : undefined;
    return { id: i.code, shotCode: i.code, shotTitle: i.title, jobId: i.jobId!, sample: i.sample, frame: findings[0]?.frame ?? middle, thumb: i.thumb, findings, limits: i.limits };
  });
  return mergeNeighbouringViews(shoots);
}
export const findingsOf = (shoots: Shoot[]): Finding[] => shoots.flatMap(s => s.findings);

/** Each finding belongs to one exact schematic part. A corner must never also
 * add phantom damage to its neighbouring bumper or side. */
export type Pattern = { total: number; parts: { zone: Zone; count: number }[]; severity: Record<Severity, number> };
export function describePattern(findings: Finding[], decisions: Record<string, Decision | undefined> = {}): Pattern {
  const kept = findings.filter(f => decisions[f.id] !== "rejected");
  const byPart = new Map<Zone, number>();
  const severity: Record<Severity, number> = { low: 0, medium: 0, high: 0 };
  for (const f of kept) {
    const zone = partFor(f.shotCode).zone;
    byPart.set(zone, (byPart.get(zone) ?? 0) + 1);
    severity[estimateSeverity(f.confidence, f.bbox)]++;
  }
  return { total: kept.length, parts: [...byPart].map(([zone, count]) => ({zone, count})), severity };
}

/** Centre of each part on the car map, for the dots (map is 200 x 330). */
export const ZONE_CENTER: Record<Zone, [number, number]> = {
  front: [100, 40], hood: [100, 95], roof: [100, 180], rear: [100, 268],
  left_front: [38, 95], left_side: [40, 180], left_rear: [38, 262], right_front: [162, 95], right_side: [160, 180], right_rear: [162, 262],
};
export const ZONE_LABEL: Record<Zone, string> = {
  front: "Front bumper", hood: "Bonnet", roof: "Roof and windscreen", rear: "Rear bumper and boot",
  left_front: "Left front corner", left_side: "Left doors", left_rear: "Left rear corner",
  right_front: "Right front corner", right_side: "Right doors", right_rear: "Right rear corner",
};

/** Reading an identifier is different from grading a body panel. */
export function photoReviewKind(code: string): "reading" | "body" {
  return ["ODOMETER", "CHASSIS_NUMBER"].includes(code) ? "reading" : "body";
}
