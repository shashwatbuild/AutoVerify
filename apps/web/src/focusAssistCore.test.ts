import { describe, expect, it } from "vitest";
import { CaptureController, capturePlan, captureProgress, containedRect, daylightAllowed, VIEW_ORBIT, captureDirection, coverCrop, composeRegions, angleAccepted, nextCaptureIndex, withoutCapture, readiness, framingCheck, duplicateCapture, cameraPresentation, measurePixels, qualityChecks } from "./focusAssistCore";
import type { ShotCfg } from "./api";

describe("automatic capture lifecycle", () => {
  it("holds for 800ms and resets completely after failed quality", () => {
    const m = new CaptureController();
    m.tick(0, true); m.tick(300, true); expect(m.progress).toBeCloseTo(.375);
    m.tick(600, false); expect(m.progress).toBe(0);
    m.tick(800, true); m.tick(1200, true); expect(m.tick(1599, true)).toBeNull();
    expect(m.tick(1600, true)).toBeTypeOf("number");
  });
  it("does not count long pauses, background time or a clock moving backwards", () => {
    const m = new CaptureController(); m.tick(100, true); m.tick(5000, true); expect(m.progress).toBe(0);
    m.tick(5100, true); m.tick(500, true); expect(m.progress).toBe(0);
  });
  it("locks the shutter while capture and validation are pending", () => {
    const m = new CaptureController(), ticket = m.begin()!;
    expect(m.begin()).toBeNull(); expect(m.tick(9999, true)).toBeNull();
    m.validating(ticket); expect(m.phase).toBe("validating"); expect(m.begin()).toBeNull();
    m.finish(ticket, true); expect(m.phase).toBe("saved"); expect(m.begin()).toBeNull();
  });
  it("retries failed validation without accepting the old image", () => {
    const m = new CaptureController(), ticket = m.begin()!; expect(m.finish(ticket, false)).toBe(true);
    expect(m.phase).toBe("adjusting"); expect(m.progress).toBe(0);
    expect(m.begin()).not.toBe(ticket);
  });
  it("requires explicit retry after a capture exception", () => {
    const m = new CaptureController(); m.fail(m.begin()!); expect(m.phase).toBe("error");
    expect(m.begin()).toBeNull(); m.reset(); expect(m.begin()).toBeTypeOf("number");
  });
  it("invalidates late results after retake, exit and cleanup", () => {
    const m = new CaptureController(), old = m.begin()!; m.stop();
    expect(m.valid(old)).toBe(false); expect(m.finish(old, true)).toBe(false); expect(m.phase).toBe("stopped");
    m.reset(); const current = m.begin()!; expect(m.finish(old, true)).toBe(false); expect(m.valid(current)).toBe(true);
  });
});
describe("shot mapping and truthful progress", () => {
  const shot = (code: string) => ({ code, title: code, kind: "exterior" }) as ShotCfg;
  it("preserves required identity and engine steps and original walking order", () => {
    const p = capturePlan([shot("ODOMETER"), shot("RIGHT_SIDE"), shot("FRONT"), shot("CHASSIS_NUMBER"), shot("ENGINE_BAY")]);
    expect(p.filter(x => x.kind === "overview").map(x => x.shot.code)).toEqual(["FRONT", "RIGHT_SIDE", "ENGINE_BAY", "CHASSIS_NUMBER", "ODOMETER"]);
    expect(p.filter(x => ["CHASSIS_NUMBER", "ODOMETER"].includes(x.shot.code))).toHaveLength(4);
  });
  it("does not count a close-up or return-wide as a completed overview", () => {
    const p = capturePlan([shot("LEFT_SIDE"), shot("REAR")]);
    const done = new Set(["LEFT_SIDE:detail:0", "LEFT_SIDE:anchor"]);
    expect(captureProgress(p, done)).toMatchObject({ overview: 0, overviewTotal: 2, detail: 1 });
    done.add("LEFT_SIDE:overview"); expect(captureProgress(p, done).overview).toBe(1);
  });
  it("cannot invent a requested shot in a targeted recapture", () => {
    expect(new Set(capturePlan([shot("REAR")]).map(x => x.shot.code))).toEqual(new Set(["REAR"]));
  });
  it("requires both readable detail and wider context for identity shots", () => {
    for (const code of ["CHASSIS_NUMBER", "ODOMETER"]) {
      const p = capturePlan([{ ...shot(code), kind: "closeup" }]);
      expect(p.map(x => x.kind)).toEqual(["overview", "detail"]);
      expect(angleAccepted(p, code, new Set([p[0].id]))).toBe(false);
      expect(angleAccepted(p, code, new Set([p[1].id]))).toBe(false);
      expect(angleAccepted(p, code, new Set(p.map(x => x.id)))).toBe(true);
    }
  });
  it("provides an away-first and close-up-second capture for every one of the 12 views", () => {
    const codes = ["FRONT", "FRONT_LEFT_45", "LEFT_SIDE", "REAR_LEFT_45", "REAR", "REAR_RIGHT_45", "RIGHT_SIDE", "FRONT_RIGHT_45", "ENGINE_BAY", "CHASSIS_NUMBER", "ODOMETER", "ROOF_AND_GLASS"];
    const p = capturePlan(codes.map(shot));
    expect(p).toHaveLength(26); // two extra door-panel close-ups retained
    for (const code of codes) {
      const group = p.filter(x => x.shot.code === code);
      expect(group[0]).toMatchObject({ kind: "overview", required: true });
      expect(group.slice(1).every(x => x.kind === "detail")).toBe(true);
      expect(angleAccepted(p, code, new Set(group.slice(0, 1).map(x => x.id)))).toBe(false);
    }
  });
  it("measures overlay geometry without cropping landscape source on a portrait phone", () => {
    expect(containedRect(1920, 1080, 390, 600)).toEqual({ x: 0, y: 190.3125, w: 390, h: 219.375 });
    expect(containedRect(0, 0, 390, 600).w).toBe(0);
  });
});
describe("quality gates are hints rather than panel verification", () => {
  const clear = { luma: .6, sharp: 150, glare: .2, clipped: .01, dark: 0, flow: .001 };
  it("allows the existing demo night test without disabling real image quality checks", () => {
    expect(daylightAllowed(false, false, true, true)).toBe(true);
    expect(qualityChecks({ ...clear, luma: .03 }, null).light).toBe(false);
  });
  it("does not allow a night-test flag to override daylight for real customers", () => {
    expect(daylightAllowed(false, false, false, true)).toBe(false);
  });
  it("does not reject white paint based only on its highlight fraction", () => {
    expect(qualityChecks(clear, null)).toMatchObject({ light: true, sharp: true, glareWarning: false });
  });
  it("rejects underexposure, clipping and loss of detail", () => {
    expect(qualityChecks({ ...clear, luma: .08 }, null).light).toBe(false);
    expect(qualityChecks({ ...clear, clipped: .5 }, null).light).toBe(false);
    expect(qualityChecks({ ...clear, clipped: .2, sharp: 10 }, null).glareWarning).toBe(true);
  });
  it("requires an available stable frame comparison, even without motion sensors", () => {
    expect(qualityChecks({ ...clear, flow: null }, null).steady).toBe(false);
    expect(qualityChecks(clear, null).steady).toBe(true);
    expect(qualityChecks(clear, 45).steady).toBe(false);
  });
  it("does not start the hold timer for an unconfirmed requested view", () => {
    const m = new CaptureController(); const confirmed = false;
    for (const t of [0, 300, 600, 900]) expect(m.tick(t, confirmed && qualityChecks(clear, null).light)).toBeNull();
    expect(m.phase).toBe("adjusting");
  });
  it("measures actual image brightness and visual motion", () => {
    const pixels = new Uint8ClampedArray(8 * 8 * 4).fill(128);
    const a = measurePixels(pixels, 8, 8); expect(a.quality.luma).toBeCloseTo(128 / 255);
    expect(a.quality.sharp).toBe(0); expect(a.quality.flow).toBeNull();
    expect(measurePixels(pixels, 8, 8, a.grey).quality.flow).toBeCloseTo(0);
  });
});

describe("camera orientation and distance guidance", () => {
  it("keeps front on the right and rear on the left without swapping vehicle sides", () => {
    const at = (code: string) => VIEW_ORBIT.find(x => x.code === code)!;
    expect(at("FRONT").x).toBeGreaterThan(at("REAR").x);
    expect(at("FRONT_LEFT_45").x).toBeGreaterThan(50);
    expect(at("FRONT_LEFT_45").y).toBeLessThan(50);
    expect(at("FRONT_RIGHT_45").x).toBeGreaterThan(50);
    expect(at("FRONT_RIGHT_45").y).toBeGreaterThan(50);
    expect(at("REAR_LEFT_45").x).toBeLessThan(50);
    expect(at("REAR_RIGHT_45").x).toBeLessThan(50);
  });
  it("guides the away photo first, then the close-up", () => {
    const plan = capturePlan([{ code: "FRONT_RIGHT_45", title: "Front-right corner", kind: "exterior" } as ShotCfg]);
    expect(plan.map(x => x.kind)).toEqual(["overview", "detail"]);
    expect(plan[1].panel).toBe("RIGHT_FRONT_DOOR");
    expect(captureDirection(plan[1])).toContain("Move closer");
    expect(captureDirection(plan[0])).toContain("step back");
  });
});

describe("paired guided capture", () => {
  const plan = capturePlan(["FRONT", "LEFT_SIDE", "REAR"].map(code => ({ code, title: code, kind: "exterior" }) as ShotCfg));
  it("does not complete an angle with only one capture, and retains extra side-panel coverage", () => {
    const done = new Set(["FRONT:overview"]);
    expect(angleAccepted(plan, "FRONT", done)).toBe(false);
    done.add("FRONT:detail:0"); expect(angleAccepted(plan, "FRONT", done)).toBe(true);
    expect(captureProgress(plan, done).angles).toBe(1);
    expect(plan.filter(x => x.shot.code === "LEFT_SIDE").map(x => x.panel)).toEqual([undefined, "LEFT_FRONT_DOOR", "LEFT_REAR_DOOR"]);
  });
  it("retakes only the selected photo and resumes at the missing paired stage", () => {
    const retained = withoutCapture(new Map([["FRONT:detail:0", "close"], ["FRONT:overview", "wide"]]), "FRONT:detail:0");
    expect([...retained.values()]).toEqual(["wide"]);
    expect(angleAccepted(plan, "FRONT", new Set(retained.keys()))).toBe(false);
    expect(nextCaptureIndex(plan, 0, new Set(retained.keys()))).toBe(1);
    retained.set("FRONT:detail:0", "new-close");
    expect(nextCaptureIndex(plan, 1, new Set(retained.keys()))).toBe(2);
  });
  it("only advances after all captures of the current view are retained", () => {
    expect(nextCaptureIndex(plan, 0, new Set(["FRONT:overview"]))).toBe(1);
    expect(nextCaptureIndex(plan, 1, new Set(["FRONT:detail:0", "FRONT:overview"]))).toBe(2);
  });
  it("drives ticks with real hold progress, resets on failed gates and respects Pause", () => {
    expect(readiness("holding", .5, false, true)).toEqual({ state: "ready", filled: .5 });
    expect(readiness("adjusting", .5, false, true)).toEqual({ state: "adjust", filled: 0 });
    expect(readiness("holding", .9, true, true)).toEqual({ state: "waiting", filled: 0 });
    expect(readiness("holding", .9, false, false)).toEqual({ state: "waiting", filled: 0 });
    expect(readiness("saved", 0, false, true)).toEqual({ state: "saved", filled: 1 });
  });
  it("uses different coarse size checks for close versus full view", () => {
    const small = { x: .2, y: .2, w: .4, h: .4, area: .16 };
    expect(framingCheck("overview", small).pass).toBe(true);
    expect(framingCheck("detail", small).pass).toBe(false);
    expect(framingCheck("overview", { ...small, x: 0 }).pass).toBe(false);
    expect(framingCheck("detail", null).available).toBe(true);
    expect(framingCheck("overview", null).pass).toBe(false);
    expect(framingCheck("overview", undefined).available).toBe(false);
    expect(framingCheck("detail", { ...small, screen: true }).pass).toBe(false);
  });
  it("keeps a close-up going when the car was seen moments ago but the detector loses it up close", () => {
    expect(framingCheck("detail", null).pass).toBe(false);
    expect(framingCheck("detail", null, false, true).pass).toBe(true);
    expect(framingCheck("detail", undefined, false, true).pass).toBe(false);
    expect(framingCheck("overview", null, false, true).pass).toBe(false);
    expect(framingCheck("detail", { x: .3, y: .3, w: .2, h: .2, area: .04 }, false, true).pass).toBe(false);
  });
  it("accepts a whole car that touches the sides when upright, but still rejects clipping top or bottom", () => {
    const wide = { x: 0, y: .1, w: 1, h: .6, area: .6 };
    expect(framingCheck("overview", wide).pass).toBe(false);
    expect(framingCheck("overview", wide, true).pass).toBe(true);
    expect(framingCheck("overview", { ...wide, y: 0 }, true).pass).toBe(false);
    expect(framingCheck("overview", { ...wide, h: .95, y: .03 }, true).pass).toBe(false);
  });
  it("rejects an exact repeated capture rather than treating it as a new paired photo", () => {
    expect(duplicateCapture("same-sha", ["same-sha"])).toBe(true);
    expect(duplicateCapture("new-sha", ["same-sha"])).toBe(false);
    expect(duplicateCapture("", [undefined])).toBe(false);
  });
});


describe("screen-filling camera geometry and car requirement", () => {
  it("fills a tall phone from a landscape stream with a centered source crop", () => {
    const crop = coverCrop(1920, 1080, 390, 844);
    expect(crop.h).toBe(1); expect(crop.w).toBeCloseTo((390 / 844) / (1920 / 1080));
    expect(crop.x).toBeCloseTo((1 - crop.w) / 2);
    expect((crop.w * 1920) / (crop.h * 1080)).toBeCloseTo(390 / 844);
  });
  it("fills landscape from a portrait stream and never stretches the picture", () => {
    const crop = coverCrop(1080, 1920, 844, 390);
    expect(crop.w).toBe(1); expect(crop.y).toBeCloseTo((1 - crop.h) / 2);
    expect((crop.w * 1080) / (crop.h * 1920)).toBeCloseTo(844 / 390);
    expect(coverCrop(0, 0, 0, 0)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
  it("does not auto-clear a laptop or no-car frame even during a close-up", () => {
    expect(framingCheck("detail", null).pass).toBe(false);
    expect(framingCheck("overview", null).pass).toBe(false);
  });
  it("does not allow automatic or manual capture to bypass an unavailable car check", () => {
    expect(framingCheck("detail", undefined).pass).toBe(false);
    expect(framingCheck("overview", undefined).pass).toBe(false);
  });
});


describe("continuous camera acknowledgements", () => {
  it("keeps the live camera after saving with no photo review or proceed action", () => {
    expect(cameraPresentation("holding", false, false)).toEqual({ stage: "capture", quality: true, thumbnails: false, route: false, continue: false });
    expect(cameraPresentation("saved", false, false)).toEqual({ stage: "capture", quality: false, thumbnails: false, route: false, continue: false });
    expect(cameraPresentation("saved", true, false)).toEqual({ stage: "capture", quality: false, thumbnails: false, route: false, continue: false });
  });
  it("returns to capture-only controls for an independent retake", () => {
    const photos = withoutCapture(new Map([["FRONT:detail:0", "close"], ["FRONT:overview", "wide"]]), "FRONT:detail:0");
    expect(photos.get("FRONT:overview")).toBe("wide");
    const plan = capturePlan([{ code: "FRONT", title: "Front", kind: "exterior" } as ShotCfg]);
    expect(cameraPresentation("aiming", angleAccepted(plan, "FRONT", new Set(photos.keys())), false).stage).toBe("capture");
  });
  it("finishes the final group without inventing a next angle", () => {
    const plan = capturePlan([{ code: "FRONT", title: "Front", kind: "exterior" } as ShotCfg]);
    expect(nextCaptureIndex(plan, plan.length - 1, new Set(plan.map(x => x.id)))).toBe(-1);
    expect(cameraPresentation("saved", true, true)).toEqual({ stage: "complete", quality: false, thumbnails: false, route: false, continue: false });
  });
});


describe("framed image alignment", () => {
  it("maps the screen guide through the cover crop into the exact video pixels saved", () => {
    const cover = coverCrop(1280, 720, 390, 608);
    const guide = { x: 16 / 390, y: 190 / 608, w: 358 / 390, h: 279 / 608 };
    const source = composeRegions(cover, guide);
    expect(source.x).toBeCloseTo(cover.x + cover.w * 16 / 390);
    expect(source.y).toBeCloseTo(190 / 608);
    expect((source.w * 1280) / (source.h * 720)).toBeCloseTo(358 / 279);
    expect(source.x + source.w).toBeLessThanOrEqual(1);
    expect(source.y + source.h).toBeLessThanOrEqual(1);
  });
});

describe("manual one-photo journey", () => {
  it("never fires a shutter from stable live samples, but accepts one explicit click", () => {
    const machine = new CaptureController(800, 650, false);
    for (let ms = 0; ms <= 10000; ms += 250) expect(machine.tick(ms, true)).toBeNull();
    expect(machine.phase).toBe("holding");
    const ticket = machine.begin()!;
    expect(machine.begin()).toBeNull();
    expect(machine.finish(ticket, true)).toBe(true);
    expect(machine.tick(10250, true)).toBeNull();
  });
  it("requires one photo per requested view in walking order, including all supporting evidence", async () => {
    const { manualCapturePlan } = await import("./focusAssistCore");
    const { WALK_ORDER } = await import("./walkrules");
    const plan = manualCapturePlan([...WALK_ORDER].reverse().map(code => ({code, title:code}) as ShotCfg));
    expect(plan.map(t => t.shot.code)).toEqual(WALK_ORDER);
    expect(plan).toHaveLength(12);
    for (const target of plan) {
      expect(angleAccepted(plan, target.shot.code, new Set())).toBe(false);
      expect(angleAccepted(plan, target.shot.code, new Set([target.id]))).toBe(true);
    }
  });
});


import { guideInFrame } from "./focusAssistCore";
describe("guide box in frame coordinates (whole frame shown, never cropped)", () => {
  const guide = (stage: { w: number; h: number }) => ({ left: stage.w * .05, top: stage.h * .15, right: stage.w * .95, bottom: stage.h * .7 });
  it("is the same fractions when the preview has the camera frame's own proportions", () => {
    const r = guideInFrame({ w: 1920, h: 1080 }, { w: 800, h: 450 }, guide({ w: 800, h: 450 }));
    expect(r.x).toBeCloseTo(.05, 6); expect(r.y).toBeCloseTo(.15, 6); expect(r.w).toBeCloseTo(.9, 6); expect(r.h).toBeCloseTo(.55, 6);
  });
  it("accounts for margins: a portrait frame shown in a landscape preview is pillarboxed, so the guide covers only part of the frame", () => {
    const stage = { w: 800, h: 400 }, r = guideInFrame({ w: 1080, h: 1920 }, stage, { left: 0, top: 0, right: 800, bottom: 400 });   // guide = the whole preview
    expect(r).toEqual({ x: 0, y: 0, w: 1, h: 1 });                           // the whole frame is visible, so a whole-preview guide is the whole frame
    const inner = guideInFrame({ w: 1080, h: 1920 }, stage, { left: 300, top: 100, right: 500, bottom: 300 });   // frame is 225 px wide, centred (x 287.5..512.5)
    expect(inner.x).toBeCloseTo((300 - 287.5) / 225, 6); expect(inner.w).toBeCloseTo(200 / 225, 6); expect(inner.y).toBeCloseTo(.25, 6); expect(inner.h).toBeCloseTo(.5, 6);
  });
  it("stays inside the frame for a rotated, letterboxed preview and for an unusable guide", () => {
    const r = guideInFrame({ w: 1920, h: 1080 }, { w: 400, h: 800 }, { left: -50, top: 0, right: 450, bottom: 800 });
    for (const v of [r.x, r.y, r.x + r.w, r.y + r.h]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    expect(guideInFrame({ w: 0, h: 0 }, { w: 1, h: 1 }, { left: 0, top: 0, right: 1, bottom: 1 })).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});


import { closingLoopHolds, LOOP_WAIT_MS } from "./focusAssistCore";
describe("closing-loop check never strands the customer after the last photo", () => {
  const base = { closingLoop: true, relaxed: false, simulated: false, blocked: true, released: false };
  it("holds a real customer on the last view while the walk-back check is open", () => { expect(closingLoopHolds(base)).toBe(true); });
  it("never holds in demo / model-test mode or the simulation", () => {
    expect(closingLoopHolds({ ...base, relaxed: true })).toBe(false); expect(closingLoopHolds({ ...base, simulated: true })).toBe(false);
  });
  it("lets go after the wait, and when the check is not blocking or this is not the closing view", () => {
    expect(closingLoopHolds({ ...base, released: true })).toBe(false); expect(closingLoopHolds({ ...base, blocked: false })).toBe(false); expect(closingLoopHolds({ ...base, closingLoop: false })).toBe(false);
    expect(LOOP_WAIT_MS).toBeGreaterThan(0); expect(LOOP_WAIT_MS).toBeLessThanOrEqual(30000);
  });
});
