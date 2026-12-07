import { describe, expect, it } from "vitest";
import { clampView, fitSize, fromStage, reserveRatio, toStage, validBox, zoomAbout, MAX_SCALE } from "./photoGeometry";

const stage = { w: 400, h: 800 };
describe("photo geometry", () => {
  it("fits portrait and landscape photos inside the stage without stretching", () => {
    const land = fitSize(stage, { w: 4000, h: 3000 }), port = fitSize(stage, { w: 3000, h: 4000 }), tall = fitSize({ w: 800, h: 400 }, { w: 3000, h: 4000 });
    expect(land.w / land.h).toBeCloseTo(4 / 3, 6); expect(land.w).toBeLessThanOrEqual(400); expect(land.h).toBeLessThanOrEqual(800);
    expect(port.w / port.h).toBeCloseTo(3 / 4, 6); expect(port.w).toBeLessThanOrEqual(400);
    expect(tall.w / tall.h).toBeCloseTo(3 / 4, 6); expect(tall.h).toBeLessThanOrEqual(400);
    expect(fitSize({ w: 0, h: 10 }, { w: 1, h: 1 })).toEqual({ w: 0, h: 0 });
  });
  it("lands the four corners and the centre of the photo exactly on the corners and centre of the fitted image", () => {
    const fit = fitSize(stage, { w: 4000, h: 3000 }), v = { scale: 1, tx: 0, ty: 0 };
    expect(toStage({ x: 0, y: 0 }, fit, v)).toEqual({ x: -fit.w / 2, y: -fit.h / 2 });
    expect(toStage({ x: 1, y: 1 }, fit, v)).toEqual({ x: fit.w / 2, y: fit.h / 2 });
    expect(toStage({ x: 1, y: 0 }, fit, v)).toEqual({ x: fit.w / 2, y: -fit.h / 2 });
    expect(toStage({ x: .5, y: .5 }, fit, v)).toEqual({ x: 0, y: 0 });
  });
  it("round-trips a point through zoom and pan, so markers stay on the same pixels", () => {
    const fit = fitSize(stage, { w: 3000, h: 4000 });
    for (const v of [{ scale: 1, tx: 0, ty: 0 }, { scale: 2.5, tx: 40, ty: -30 }, { scale: 8, tx: -120, ty: 200 }]) {
      for (const p of [{ x: .1, y: .9 }, { x: .5, y: .5 }, { x: .97, y: .03 }]) {
        const back = fromStage(toStage(p, fit, v), fit, v);
        expect(back.x).toBeCloseTo(p.x, 9); expect(back.y).toBeCloseTo(p.y, 9);
      }
    }
  });
  it("zooms about the touch point: the pixel under the finger does not move", () => {
    const fit = fitSize(stage, { w: 4000, h: 3000 }), start = { scale: 1, tx: 0, ty: 0 }, finger = { x: 60, y: -20 };
    const photoPoint = fromStage(finger, fit, start), zoomed = zoomAbout(start, 3, finger, fit, stage);
    const after = toStage(photoPoint, fit, zoomed);
    expect(after.x).toBeCloseTo(finger.x, 6); expect(after.y).toBeCloseTo(finger.y, 6); expect(zoomed.scale).toBe(3);
  });
  it("clamps pan so the photo cannot leave the stage, centres it when smaller, and caps the zoom", () => {
    const fit = fitSize(stage, { w: 4000, h: 3000 });                 // 400 x 300 inside 400 x 800
    expect(clampView({ scale: 1, tx: 90, ty: 90 }, fit, stage)).toEqual({ scale: 1, tx: 0, ty: 0 });
    const z = clampView({ scale: 4, tx: 9999, ty: -9999 }, fit, stage);
    expect(z.tx).toBe((fit.w * 4 - stage.w) / 2); expect(z.ty).toBe(-(fit.h * 4 - stage.h) / 2);   // 1200 px of photo in an 800 px stage: it can pan 200 px each way
    expect(clampView({ scale: 99, tx: 0, ty: 0 }, fit, stage).scale).toBe(MAX_SCALE);
    expect(clampView({ scale: .2, tx: 0, ty: 0 }, fit, stage).scale).toBe(1);
  });
  it("draws only real geometry", () => {
    expect(validBox({ x: .1, y: .2, w: .3, h: .4 })).toBe(true);
    for (const bad of [null, undefined, {}, { x: .9, y: .1, w: .3, h: .2 }, { x: .1, y: .1, w: 0, h: .2 }, { x: NaN, y: 0, w: .1, h: .1 }, { x: -.2, y: 0, w: .3, h: .3 }]) expect(validBox(bad as never)).toBe(false);
  });
  it("reserves the photo's own proportions, and a neutral default before they are known", () => {
    expect(reserveRatio(3000, 4000)).toBeCloseTo(.75); expect(reserveRatio(4000, 3000)).toBeCloseTo(4 / 3); expect(reserveRatio()).toBeCloseTo(4 / 3);
  });
});
