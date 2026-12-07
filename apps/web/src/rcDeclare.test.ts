import { describe, expect, it } from "vitest";
import { rcToDeclaration } from "./rcDeclare";
import type { RcResult } from "./api";

const f = (value: string, extra = {}) => ({ value, confidence: 0.9, source: "front" as const, ...extra });
const rc = (over: Partial<RcResult["fields"]> = {}, last6: string | null = "123456"): RcResult => ({ fields: { registration_no: f("UP14 AB 0000"), chassis_no: f("MA3ABCDE1F0123456", { full: true }), maker: f("KIA Motors India"), model: f("Sonet"), fuel: f("Petrol"), ...over }, chassis_last6: last6, chassis_masked: false, readable: true });

describe("rcToDeclaration", () => {
  it("turns a good scan into a declaration with no edits", () => {
    const d = rcToDeclaration(rc())!;
    expect(d.plate).toBe("UP14AB0000"); expect(d.chassis_last6).toBe("123456"); expect(d.chassis_full).toBe("MA3ABCDE1F0123456"); expect(d.make).toBe("KIA Motors India"); expect(d.model).toBe("Sonet"); expect(d.fuel).toBe("Petrol"); expect(d.colour).toBeNull(); expect(d.edited).toEqual([]);
  });
  it("gives nothing when the registration, chassis, make or model cannot be read", () => {
    expect(rcToDeclaration(null)).toBeNull();
    expect(rcToDeclaration(rc({ registration_no: f("??") }))).toBeNull();
    expect(rcToDeclaration(rc({}, null))).toBeNull();
    expect(rcToDeclaration(rc({ model: undefined }))).toBeNull();
  });
});
