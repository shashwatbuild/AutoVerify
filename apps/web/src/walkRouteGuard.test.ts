import { describe, expect, it } from "vitest";
import { WalkRouteGuard } from "./walkRouteGuard";

describe("advisory continuous walk guard", () => {
  it("does not claim sensor verification without fresh readings or front calibration", () => {
    const g = new WalkRouteGuard(); g.sample(null, 0);
    expect(g.check("LEFT_SIDE")).toMatchObject({ blocked: false, status: "unavailable", closed: false });
    g.sample(180, 200); expect(g.check("LEFT_SIDE").status).toBe("unavailable");
  });
  it("unwraps north and checks requested angle while tolerating small panning", () => {
    const g = new WalkRouteGuard(); g.calibrate(20, 0); g.sample(335, 200);
    expect(g.check("FRONT_LEFT_45")).toMatchObject({ blocked: false, progress: 45 });
    expect(g.check("RIGHT_SIDE").blocked).toBe(true);
    g.sample(345, 400); expect(g.check("FRONT_LEFT_45").blocked).toBe(false);
  });
  it("requires sustained reverse movement, then unblocks only after recovery", () => {
    const g = new WalkRouteGuard(); g.calibrate(180, 0);
    g.sample(135, 200); g.sample(90, 300); g.sample(155, 400);
    expect(g.check("FRONT_LEFT_45").reversals).toBe(0);
    g.sample(155, 1400); expect(g.check("FRONT_LEFT_45")).toMatchObject({ blocked: true, reversals: 1 });
    g.sample(90, 1600); expect(g.check("LEFT_SIDE")).toMatchObject({ blocked: false, status: "review_required" });
  });
  it("recovers from a reverse turn after walking the right way again, without retracing every degree", () => {
    const g = new WalkRouteGuard(); g.calibrate(180, 0);
    g.sample(135, 200); g.sample(90, 300); g.sample(155, 400); g.sample(155, 1400);
    expect(g.check("FRONT_LEFT_45").blocked).toBe(true);
    g.sample(125, 1600); g.sample(110, 1800);
    expect(g.check("LEFT_SIDE")).toMatchObject({ blocked: false, reversals: 1 });
  });
  it("lets a stuck customer continue from here, and keeps that on the evidence record", () => {
    const g = new WalkRouteGuard(); g.calibrate(180, 0); g.sample(135, 200);
    expect(g.check("RIGHT_SIDE").blocked).toBe(true);
    g.rebase("RIGHT_SIDE");
    expect(g.check("RIGHT_SIDE")).toMatchObject({ blocked: false, status: "review_required" });
  });
  it("allows panel close-up panning while still requiring the correct wide view", () => {
    const g = new WalkRouteGuard(); g.calibrate(180, 0); g.sample(135, 200); g.sample(90, 400);
    expect(g.check("FRONT_LEFT_45", false, true).blocked).toBe(false);
    expect(g.check("FRONT_LEFT_45").blocked).toBe(true);
    g.sample(135, 600); g.sample(135, 1800);
    expect(g.check("FRONT_LEFT_45")).toMatchObject({ blocked: false, reversals: 0 });
  });
  it("never counts missing intervals or large jumps as measured coverage", () => {
    const g = new WalkRouteGuard(); g.calibrate(180, 0); g.sample(135, 200);
    g.sample(null, 400); g.sample(45, 600); expect(g.progress).toBe(45);
    g.sample(220, 800); expect(g.progress).toBe(45);
    expect(g.check("LEFT_SIDE").status).toBe("review_required");
    g.sample(200, 5000); expect(g.progress).toBe(45);
  });
  it("does not report closure at the eighth corner and requires a return to front", () => {
    const g = new WalkRouteGuard(); g.calibrate(180, 0);
    for (let i = 1; i <= 7; i++) g.sample((180 - 45*i + 720)%360, i*200);
    expect(g.check("FRONT_RIGHT_45", true)).toMatchObject({ closed: false, blocked: true, progress: 315 });
    g.sample(180, 1600); expect(g.check("FRONT_RIGHT_45", true)).toMatchObject({ closed: true, blocked: false, progress: 360 });
    g.sample(120, 1800); expect(g.check("FRONT_RIGHT_45", true).closed).toBe(false);
  });
});

it("unblocks the correct angle on the next fresh recovery sample while retaining review history", () => {
  const g=new WalkRouteGuard();g.calibrate(180,0);
  g.sample(135,100);g.sample(90,200);g.sample(155,300);g.sample(155,1300);
  expect(g.check("LEFT_SIDE").blocked).toBe(true);
  g.sample(120,1400);
  expect(g.check("LEFT_SIDE")).toMatchObject({blocked:false,directionRecovered:true,reversals:1,status:"review_required"});
});
