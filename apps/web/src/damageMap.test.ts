import { describe, expect, it } from "vitest";
import { aimFor, partName, levelOf, toItems } from "./damageMap";

describe("damageMap", () => {
  it("puts a left-side finding on the left of the car, and the front of the photo at the front of the car", () => {
    const a = aimFor("LEFT_SIDE", { x: 0.05, y: 0.4, w: 0.1, h: 0.1 })!;
    expect(a.at[2]).toBeLessThan(0); expect(a.at[0]).toBeGreaterThan(1.5);   // left of the photo = front
    const b = aimFor("RIGHT_SIDE", { x: 0.9, y: 0.4, w: 0.1, h: 0.1 })!;
    expect(b.at[2]).toBeGreaterThan(0); expect(b.at[0]).toBeGreaterThan(1.5);   // right of the photo = front, on the right side
  });
  it("names the part from where it is", () => {
    expect(partName([2.1, 0.4, 0])).toBe("Front bumper");
    expect(partName([-2.1, 0.4, 0])).toBe("Rear bumper");
    expect(partName([0.6, 0.8, 0.92])).toBe("Right front door");
    expect(partName([-0.6, 0.8, -0.92])).toBe("Left rear door");
    expect(partName([1.5, 1.4, 0.2], [1.5, 3, 0.2])).toBe("Bonnet");
  });
  it("has no spot for views that show no panel", () => { expect(aimFor("ODOMETER")).toBeNull(); expect(aimFor("CHASSIS_NUMBER")).toBeNull(); });
  it("words the model score and orders the marks strongest first", () => {
    expect(levelOf(0.9)).toBe("High"); expect(levelOf(0.6)).toBe("Medium"); expect(levelOf(0.3)).toBe("Low");
    const items = toItems([{ label: "scratch", confidence: 0.55, shot: "FRONT" }, { label: "dent", confidence: 0.92, shot: "REAR" }, { label: "dent", confidence: 0.9, shot: "ODOMETER" }]);
    expect(items.map(i => i.kind)).toEqual(["Dent", "Scratch"]); expect(items[0].id).toBe(1); expect(items[0].hot).toBe(true);
  });
  it("makes no marks when nothing was found", () => { expect(toItems([])).toEqual([]); });
});
