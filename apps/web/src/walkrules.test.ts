import { describe, expect, it } from "vitest";
import { isEven, judgeMotion, orderShots, pearson, turnHint, wrongWay } from "./walkrules";

describe("one-take walk rules", () => {
  it("walks round the car first and takes the chassis number later", () => {
    const o = orderShots([{ code: "FRONT" }, { code: "ODOMETER" }, { code: "CHASSIS_NUMBER" }, { code: "LEFT_SIDE" }, { code: "FRONT_LEFT_45" }]).map((s) => s.code);
    expect(o).toEqual(["FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "CHASSIS_NUMBER", "ODOMETER"]);
  });
  it("a phone resting on a stand is not a person walking", () => {
    expect(judgeMotion([0.05, 0.1, 0.02, 0.08, 0.04, 0.06], [3, 4, 5, 3, 4, 5]).reason).toBe("still");
  });
  it("a moving phone looking at a frozen picture is rejected", () => {
    expect(judgeMotion([12, 15, 14, 13, 16, 12], [0.1, 0.1, 0.2, 0.1, 0.1, 0.1]).reason).toBe("frozen");
  });
  it("normal hands pass, and no sensor does not block", () => {
    expect(judgeMotion([2, 3, 2.5, 4, 3, 2], [4, 5, 4, 6, 5, 4]).ok).toBe(true);
    expect(judgeMotion([null, null, null, null], [4, 5, 4, 6]).ok).toBe(true);
  });
  it("correlates", () => { expect(pearson([1, 2, 3, 4, 5, 6], [2, 4, 6, 8, 10, 12])).toBeCloseTo(1); });
  it("tells which way to turn", () => {
    expect(turnHint(0, 0, "FRONT")).toBeNull();
    expect(turnHint(90, 0, "FRONT")).toEqual({ dir: "left", deg: 90 });     // front is at 0, the phone is at +90, so turn left
    expect(turnHint(0, 0, "RIGHT_SIDE")?.dir).toBe("right");
  });
  it("spots a car half in shade", () => { expect(isEven(0.55, 0.5)).toBe(true); expect(isEven(0.62, 0.2)).toBe(false); });
  it("catches walking the wrong way round the car", () => {
    expect(wrongWay(60, 0, 0)).toBe(true);        // after the front, turned to the right instead of the left
    expect(wrongWay(-40, 0, 0)).toBe(false);      // towards the front-left corner: right
    expect(wrongWay(140, 0, 180)).toBe(false);    // rear to rear-right goes down by 45: fine
    expect(wrongWay(-120, 0, -90)).toBe(false);
    expect(wrongWay(null, 0, 0)).toBe(false);
  });
});
