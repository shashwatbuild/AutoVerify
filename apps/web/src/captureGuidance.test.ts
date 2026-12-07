import { describe, it, expect } from "vitest";
import { repeatedOpposite, needsDetailPass, confirmWideView } from "./captureGuidance";
const hash = "01".repeat(32), different = "10".repeat(32);
describe("opposite-side capture guard", () => {
 it("requests the opposite side when both visual and heading hints repeat", () => {
  expect(repeatedOpposite("RIGHT_SIDE", { hash, heading: 20 }, { LEFT_SIDE: { hash, heading: 25 } })).toBe("repeat");
 });
 it("accepts opposite headings with distinct wide views", () => {
  expect(repeatedOpposite("RIGHT_SIDE", { hash: different, heading: 200 }, { LEFT_SIDE: { hash, heading: 20 } })).toBe("clear");
 });
 it("keeps missing sensors and weak single hints uncertain", () => {
  expect(repeatedOpposite("RIGHT_SIDE", { hash, heading: null }, { LEFT_SIDE: { hash, heading: 20 } })).toBe("uncertain");
  expect(repeatedOpposite("RIGHT_SIDE", { hash, heading: 200 }, { LEFT_SIDE: { hash, heading: 20 } })).toBe("uncertain");
 });
 it("handles compass wraparound", () => {
  expect(repeatedOpposite("RIGHT_SIDE", { hash, heading: 359 }, { LEFT_SIDE: { hash, heading: 1 } })).toBe("repeat");
 });
 it("does not demand a distant pass for close-up identity readings", () => {
  expect(needsDetailPass("CHASSIS_NUMBER")).toBe(false); expect(needsDetailPass("ODOMETER")).toBe(false); expect(needsDetailPass("LEFT_SIDE")).toBe(true);
 });
});

describe("wide view re-anchor", () => {
 it("asks the user to return when the heading changed to another side", () => {
  expect(confirmWideView({hash,heading:0},{hash:different,heading:180})).toBe("mismatch");
  expect(confirmWideView({hash,heading:0},{hash,heading:180})).toBe("uncertain");
 });
 it("recognizes matching wide views without claiming physical verification", () => {
  expect(confirmWideView({hash,heading:355},{hash,heading:5})).toBe("consistent");
 });
 it("keeps sensor loss and changed image context uncertain", () => {
  expect(confirmWideView({hash,heading:0},{hash,heading:null})).toBe("uncertain");
  expect(confirmWideView({hash,heading:0},{hash:different,heading:5})).toBe("uncertain");
 });
});
