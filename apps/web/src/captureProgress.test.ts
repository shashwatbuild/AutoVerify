import { describe, expect, it } from "vitest";
import { fanPath, locatorDot, windowStart } from "./CaptureProgress";

describe("capture progress", () => {
  it("places the locator dot round a car seen from above with its front to the left", () => {
    const front = locatorDot("FRONT")!, right = locatorDot("RIGHT_SIDE")!, rear = locatorDot("REAR")!, left = locatorDot("LEFT_SIDE")!;
    expect(front.x).toBeLessThan(20); expect(front.y).toBeCloseTo(50);
    expect(rear.x).toBeGreaterThan(140); expect(rear.y).toBeCloseTo(50);
    expect(right.y).toBeLessThan(20); expect(right.x).toBeCloseTo(80);
    expect(left.y).toBeGreaterThan(80);
    expect(front.outside).toBe(true);
  });
  it("opens the light fan from the standing spot towards the car", () => {
    const rear = locatorDot("REAR")!;
    const path = fanPath(rear);
    expect(path.startsWith(`M${rear.x.toFixed(1)} ${rear.y.toFixed(1)}`)).toBe(true);
    const ends = [...path.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].slice(1, 3).map(m => Number(m[1]));
    expect(ends.every(x => x < rear.x)).toBe(true);
  });
  it("places close-up views on the car itself and gives no dot for unknown views", () => {
    expect(locatorDot("ODOMETER")!.outside).toBe(false);
    expect(locatorDot("NOT_A_VIEW")).toBeNull();
  });
  it("keeps the current view inside the five-item window", () => {
    expect(windowStart(0, 12)).toBe(0);
    expect(windowStart(5, 12)).toBe(4);
    expect(windowStart(11, 12)).toBe(7);
    expect(windowStart(2, 3)).toBe(0);
  });
});
