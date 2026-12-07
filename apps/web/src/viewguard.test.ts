import { describe, expect, it } from "vitest";
import { framing, judge, norm, quality, setNightTest } from "./viewguard";

const box = (w: number, h: number, area = w * h) => ({ x: 0.1, y: 0.2, w, h, score: 0.9, area, edges: 0 });
describe("view guard", () => {
  it("does not record without a car, and a missing detector is not a pass", () => {
    expect(judge("FRONT", undefined, 1280, 720, null, null).msg).toBe("car-check-unavailable");
    expect(judge("ROOF_AND_GLASS", null, 1280, 720, null, null).state).toBe("bad");
    expect(judge("ODOMETER", null, 1280, 720, null, null).state).toBe("free");
  });
  it("asks for the car when none is seen", () => expect(judge("FRONT", null, 1280, 720, null, null).state).toBe("bad"));
  it("accepts the right side by heading", () => expect(judge("LEFT_SIDE", box(0.8, 0.4), 1280, 720, 270, 0).state).toBe("ok"));   // base 0, left = -90 = 270
  it("tells the customer where they seem to be", () => {
    const v = judge("FRONT", box(0.5, 0.5), 1280, 720, 180, 0);   // standing at the rear but asked for the front
    expect(v.state).toBe("bad"); expect(v.vars?.guess).toBe("rear"); expect(v.vars?.want).toBe("front");
  });
  it("without a heading, a long car is a side not a front", () => {
    expect(judge("FRONT", box(0.9, 0.3), 1280, 720, null, null).state).toBe("bad");
    expect(judge("LEFT_SIDE", box(0.9, 0.3), 1280, 720, null, null).state).toBe("ok");
  });
  it("wraps angles", () => { expect(norm(340)).toBe(-20); expect(norm(-190)).toBe(170); });
  it("blocks a dark frame and a glare frame, only warns when soft", () => {
    expect(quality("FRONT", { luma: 0.1, sharp: 80, glare: 0 }, 80).state).toBe("dark");
    expect(quality("FRONT", { luma: 0.5, sharp: 80, glare: 0.1 }, 80).state).toBe("glare");
    expect(quality("ROOF_AND_GLASS", { luma: 0.6, sharp: 80, glare: 0.3 }, 80).state).toBe("ok");
    const q = quality("REAR", { luma: 0.5, sharp: 10, glare: 0 }, 80); expect(q.state).toBe("ok"); expect(q.soft).toBe(true);
  });
  it("guides the framing", () => {
    expect(framing("FRONT", { x: 0.4, y: 0.3, w: 0.6, h: 0.4, score: 1, area: 0.24, edges: 0 })?.dir).toBe("right");   // car sits right of centre
    expect(framing("FRONT", { x: 0.35, y: 0.3, w: 0.3, h: 0.3, score: 1, area: 0.09, edges: 0 })?.dir).toBe("closer");
    expect(framing("LEFT_SIDE", { x: 0.0, y: 0.2, w: 1, h: 0.5, score: 1, area: 0.5, edges: 3 })?.dir).toBe("back");
    expect(framing("FRONT", { x: 0.2, y: 0.3, w: 0.6, h: 0.4, score: 1, area: 0.24, edges: 0 })).toBeNull();
  });
  it("refuses a car that is on a screen", () => {
    const v = judge("FRONT", { x: 0.1, y: 0.2, w: 0.6, h: 0.4, score: 0.9, area: 0.24, edges: 0, screen: true }, 1280, 720, null, null);
    expect(v.state).toBe("bad"); expect(v.msg).toContain("real car");
  });
  it("the night test switch lets a dark frame through, and only then", () => {
    expect(quality("FRONT", { luma: 0.05, sharp: 80, glare: 0 }, 80).state).toBe("dark");
    setNightTest(true);
    expect(quality("FRONT", { luma: 0.05, sharp: 80, glare: 0 }, 80).state).toBe("ok");
    setNightTest(false);
    expect(quality("FRONT", { luma: 0.05, sharp: 80, glare: 0 }, 80).state).toBe("dark");
  });
});
