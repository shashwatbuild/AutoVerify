import { describe, expect, it } from "vitest";
import { retakeNavigation } from "./retakeNavigation";
const route = { blocked: false, message: "", status: "monitored", closed: false, directionRecovered:false, progress: 0, reversals: 0, gaps: 0, samples: 4 };
describe("plate-bound retake navigation", () => {
  it("stays grey and locked until plate and sensor checks pass", () => {
    expect(retakeNavigation("LEFT_SIDE", false, {...route, progress:90}).aligned).toBe(false);
    expect(retakeNavigation("LEFT_SIDE", true, {...route, status:"unavailable", progress:90}).aligned).toBe(false);
    expect(retakeNavigation("LEFT_SIDE", true, {...route, gaps:1, progress:90}).aligned).toBe(false);
  });
  it("uses the user's right to reach vehicle left and fills arrows in order", () => {
    expect(retakeNavigation("LEFT_SIDE", true, {...route, progress:45})).toMatchObject({target:90, aligned:false, arrows:[{green:true},{green:false}]});
    expect(retakeNavigation("LEFT_SIDE", true, {...route, progress:90})).toMatchObject({aligned:true, arrows:[{green:true},{green:true}]});
  });
  it("does not claim compass verification for an interior panel", () => {
    expect(retakeNavigation("ODOMETER", true, {...route,status:"unavailable"})).toMatchObject({exterior:false,aligned:false,message:"Show the requested panel · keep the live camera on"});
  });
  it("never unlocks for the opposite side, reversals, or wrapped extra circuits", () => {
    for (const change of [{progress:270},{progress:450},{progress:90,reversals:1},{progress:90,blocked:true}]) {
      expect(retakeNavigation("LEFT_SIDE", true, {...route,...change}).aligned).toBe(false);
    }
  });
});

it("resumes a recovered heading without erasing the reversal review flag", () => {
  expect(retakeNavigation("LEFT_SIDE",true,{...route,status:"review_required",progress:90,reversals:1,directionRecovered:true}).aligned).toBe(true);
  expect(retakeNavigation("LEFT_SIDE",true,{...route,status:"review_required",progress:90,reversals:1,directionRecovered:true,gaps:1}).aligned).toBe(false);
});
