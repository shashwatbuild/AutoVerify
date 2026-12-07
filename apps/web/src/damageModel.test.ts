import { describe, expect, it } from "vitest";
import { buildShoots, photoReviewKind, countByDecision, describePattern, estimateSeverity, findingsOf, groupByPart, zoneSeverity, type Finding } from "./damageModel";

const f = (id: string, shotCode: string, w: number, h: number, confidence = 0.7): Finding => ({ id, shotCode, shotTitle: shotCode, label: "DENT", confidence, bbox: { x: 0.1, y: 0.1, w, h }, jobId: "j", sample: false });

describe("damage model", () => {
  it("estimates severity from marked area and confidence, never high without a box", () => {
    expect(estimateSeverity(0.99, undefined)).toBe("low");
    expect(estimateSeverity(0.5, { x: 0, y: 0, w: 0.1, h: 0.1 })).toBe("low");
    expect(estimateSeverity(0.5, { x: 0, y: 0, w: 0.2, h: 0.2 })).toBe("medium");
    expect(estimateSeverity(0.9, { x: 0, y: 0, w: 0.3, h: 0.25 })).toBe("high");
    expect(estimateSeverity(0.9, { x: 0, y: 0, w: 0.3, h: 0.2 })).toBe("high");
    expect(estimateSeverity(0.5, { x: 0, y: 0, w: 0.4, h: 0.4 })).toBe("high");
  });
  it("groups findings by car part and keeps the worst severity", () => {
    const groups = groupByPart([f("a", "FRONT", 0.1, 0.1), f("b", "FRONT", 0.4, 0.4), f("c", "LEFT_SIDE", 0.1, 0.1)]);
    expect(groups.map(g => [g.part, g.findings.length, g.severity])).toEqual([["Front bumper", 2, "high"], ["Left doors", 1, "low"]]);
  });
  it("leaves rejected findings off the car map", () => {
    const list = [f("a", "FRONT", 0.4, 0.4), f("b", "REAR", 0.2, 0.2)];
    expect(zoneSeverity(list, { a: "rejected" })).toEqual({ rear: "medium" });
    expect(zoneSeverity(list, {})).toEqual({ front: "high", rear: "medium" });
  });
  it("counts confirmed, rejected and still-open findings", () => {
    const list = [f("a", "FRONT", 0.1, 0.1), f("b", "REAR", 0.1, 0.1), f("c", "ROOF_AND_GLASS", 0.1, 0.1)];
    expect(countByDecision(list, { a: "confirmed", b: "rejected" })).toEqual({ confirmed: 1, rejected: 1, open: 1 });
  });
  it("keeps every analysed view in order, with findings only where something was noticed", () => {
    const shoots = buildShoots([
      { code: "FRONT", title: "Front", jobId: "j1", sample: false, frames: [3, 5, 8], findings: [{ label: "SCRATCH", confidence: 0.9, frame: 5, bbox: { x: 0.3, y: 0.3, w: 0.1, h: 0.1 } }] },
      { code: "REAR", title: "Rear", jobId: "j2", sample: false, frames: [2, 4, 6], findings: [] },
      { code: "ROOF_AND_GLASS", title: "Roof", sample: false, findings: [] },
    ]);
    expect(shoots.map(x => x.shotCode)).toEqual(["FRONT", "REAR"]);
    expect(shoots[0].findings).toHaveLength(1);
    expect(shoots[0].frame).toBe(5);
    expect(shoots[1].findings).toHaveLength(0);
    expect(shoots[1].frame).toBe(4);
    expect(findingsOf(shoots)).toHaveLength(1);
  });
  it("keeps two separate damages of the same type on one view as two findings, with their own ids", () => {
    const shoots = buildShoots([{ code: "LEFT_SIDE", title: "Left", jobId: "j", sample: false, findings: [
      { finding_id: "f_a", label: "DENT", confidence: 0.7, frame: 1, bbox: { x: 0.1, y: 0.4, w: 0.1, h: 0.1 } },
      { finding_id: "f_b", label: "DENT", confidence: 0.6, frame: 1, bbox: { x: 0.7, y: 0.4, w: 0.1, h: 0.1 } }] }]);
    expect(shoots[0].findings.map(x => x.id)).toEqual(["f_a", "f_b"]);
  });
  it("does not count the same damage twice when it is seen from a corner and from the rear, and says the match is uncertain", () => {
    const shoots = buildShoots([
      { code: "REAR", title: "Rear", jobId: "j1", sample: false, findings: [{ label: "SCRATCH", confidence: 0.8, frame: 2 }] },
      { code: "REAR_RIGHT_45", title: "Rear right", jobId: "j2", sample: false, findings: [{ label: "SCRATCH", confidence: 0.6, frame: 4 }] },
    ]);
    const all = findingsOf(shoots);
    expect(all).toHaveLength(1);                                  // one scratch, not a corner scratch plus a rear-bumper scratch
    expect(all[0].shotCode).toBe("REAR_RIGHT_45");                // kept on the more specific part
    expect(all[0].uncertain).toBe(true);
    expect(all[0].alsoSeen).toEqual([{ shotCode: "REAR", frame: 2 }]);
    expect(all[0].evidence).toHaveLength(2);                      // both pictures stay as evidence
  });
  it("leaves different damage types and unrelated views alone", () => {
    const shoots = buildShoots([
      { code: "REAR", title: "Rear", jobId: "j1", sample: false, findings: [{ label: "DENT", confidence: 0.8, frame: 2 }] },
      { code: "REAR_RIGHT_45", title: "Rear right", jobId: "j2", sample: false, findings: [{ label: "SCRATCH", confidence: 0.6, frame: 4 }] },
      { code: "FRONT_LEFT_45", title: "Front left", jobId: "j3", sample: false, findings: [{ label: "DENT", confidence: 0.6, frame: 1 }] },
    ]);
    expect(findingsOf(shoots)).toHaveLength(3);
  });
  it("counts findings once at their exact part and never invents adjacent rear or side damage", () => {
    const list = [f("a", "FRONT_LEFT_45", 0.2, 0.2), f("b", "REAR_RIGHT_45", 0.1, 0.1), f("c", "FRONT", 0.4, 0.4), f("d", "ROOF_AND_GLASS", 0.1, 0.1)];
    const p = describePattern(list, {d:"rejected"});
    expect(p.parts).toEqual([{zone:"left_front",count:1},{zone:"right_rear",count:1},{zone:"front",count:1}]);
    expect(p.parts.reduce((sum, part) => sum + part.count, 0)).toBe(p.total);
    expect(p.parts.some(part => part.zone === "rear" || part.zone === "right_side" || part.zone === "left_side")).toBe(false);
    expect(zoneSeverity([list[1]], {})).toEqual({right_rear:"low"});
    expect(p.severity).toEqual({low:1,medium:1,high:1});
    expect(describePattern([])).toEqual({total:0,parts:[],severity:{low:0,medium:0,high:0}});
  });
});

it("treats odometer and chassis as reading checks rather than damage-clearance checks", () => {
  expect(photoReviewKind("ODOMETER")).toBe("reading");
  expect(photoReviewKind("CHASSIS_NUMBER")).toBe("reading");
  for (const code of ["FRONT", "ROOF_AND_GLASS", "ENGINE_BAY"]) expect(photoReviewKind(code)).toBe("body");
});

it("carries the photo's evidence limitations through to the review, and nothing when there are none", () => {
  const shoots = buildShoots([
    { code: "LEFT_SIDE", title: "Left", jobId: "j1", sample: false, findings: [], limits: ["LOW_LIGHT", "BRIGHT_AREAS"] },
    { code: "RIGHT_SIDE", title: "Right", jobId: "j2", sample: false, findings: [] },
  ]);
  expect(shoots.find(s => s.shotCode === "LEFT_SIDE")?.limits).toEqual(["LOW_LIGHT", "BRIGHT_AREAS"]);
  expect(shoots.find(s => s.shotCode === "RIGHT_SIDE")?.limits).toBeUndefined();
});
