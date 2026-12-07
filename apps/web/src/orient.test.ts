import { afterEach, expect, it, vi } from "vitest";
import { isLandscapeNow } from "./orient";
afterEach(() => vi.unstubAllGlobals());
it("uses the actual portrait layout even when device APIs retain a landscape reading", () => {
  vi.stubGlobal("window", {innerWidth:390,innerHeight:844,orientation:90,matchMedia:()=>({matches:true})});
  vi.stubGlobal("screen", {orientation:{type:"landscape-primary"}});
  expect(isLandscapeNow()).toBe(false);
});
it("unlocks the landscape layout after the viewport turns sideways", () => {
  vi.stubGlobal("window", {innerWidth:844,innerHeight:390});
  vi.stubGlobal("screen", {orientation:{type:"portrait-primary"}});
  expect(isLandscapeNow()).toBe(true);
});
it("falls back safely if the viewport size is unavailable", () => {
  vi.stubGlobal("window", {innerWidth:0,innerHeight:0,matchMedia:()=>({matches:true})});
  expect(isLandscapeNow()).toBe(true);
});
