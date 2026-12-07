import { describe, expect, it } from "vitest";
import { OPPOSITES, circDiff, hamming, hashParts } from "./sides";

describe("left/right guard helpers", () => {
  it("measures how many bits differ", () => {
    expect(hamming("0".repeat(64), "0".repeat(64))).toBe(0);
    expect(hamming("0".repeat(64), "1".repeat(64))).toBe(64);
    expect(hamming("1010", "1001")).toBe(2);
  });
  it("wraps compass differences around north", () => {
    expect(circDiff(350, 10)).toBe(20);
    expect(circDiff(0, 180)).toBe(180);
    expect(circDiff(90, 270)).toBe(180);
    expect(circDiff(40, 60)).toBe(20);
  });
  it("splits a 64-bit hash into four 16-bit numbers that fit the manifest", () => {
    const parts = hashParts("1".repeat(16) + "0".repeat(16) + "1010101010101010" + "0000000000000001");
    expect(parts).toEqual([65535, 0, 43690, 1]);
  });
  it("every shot that has an opposite is listed as the opposite of that opposite", () => {
    for (const [a, others] of Object.entries(OPPOSITES)) for (const b of others) expect(OPPOSITES[b]).toContain(a);
  });
  it("left and right sides, and front and back, are opposites", () => {
    expect(OPPOSITES.LEFT_SIDE).toEqual(["RIGHT_SIDE"]);
    expect(OPPOSITES.FRONT).toEqual(["REAR"]);
  });
});
