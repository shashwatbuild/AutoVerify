import { describe, expect, it } from "vitest";
import { uprightRotation } from "./deviceRotation";

describe("icons turn like the phone's own camera", () => {
  it("stays upright in portrait", () => { expect(uprightRotation(90, 0)).toBe(0); expect(uprightRotation(80, 5)).toBe(0); });
  it("turns icons clockwise when the phone's top points left (page locked)", () => { expect(uprightRotation(0, -90, 0, 0)).toBe(90); });
  it("turns icons anticlockwise when the phone's top points right (page locked)", () => { expect(uprightRotation(0, 90, 0, 0)).toBe(-90); });
  it("turns icons over when the phone is upside down", () => { expect(Math.abs(uprightRotation(-90, 0, 0, 0))).toBe(180); });
  it("adds nothing when the browser already turned the page to match", () => { expect(uprightRotation(0, -90, 90, 0)).toBe(0); expect(uprightRotation(0, 90, 270, 0)).toBe(0); });
  it("keeps the last answer when flat or only slightly turned", () => {
    expect(uprightRotation(2, 3, 0, 90)).toBe(90);
    expect(uprightRotation(60, -30, 0, 0)).toBe(0);
  });
});
