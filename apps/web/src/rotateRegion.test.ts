import { describe, expect, it } from "vitest";
import { rotateRegion } from "./focusAssistCamera";

describe("rotateRegion", () => {
  it("maps a region of an upright photo onto the same area after a clockwise quarter turn", () => {
    const r = rotateRegion({ x: .1, y: .2, w: .3, h: .5 });
    expect(r.x).toBeCloseTo(.3); expect(r.y).toBeCloseTo(.1); expect(r.w).toBeCloseTo(.5); expect(r.h).toBeCloseTo(.3);
  });
  it("four turns return the same region", () => {
    const a = { x: .05, y: .15, w: .9, h: .55 }; let r = a;
    for (let i = 0; i < 4; i++) r = rotateRegion(r);
    expect(r.x).toBeCloseTo(a.x); expect(r.y).toBeCloseTo(a.y); expect(r.w).toBeCloseTo(a.w); expect(r.h).toBeCloseTo(a.h);
  });
});
