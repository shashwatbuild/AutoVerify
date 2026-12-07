import { describe, expect, it } from "vitest";
import { translate } from "./i18n";
import { shotHindi } from "./shotHindi";
import { REQUIRED_SHOTS } from "./parts";

describe("inspection language", () => {
  it("translates app controls and keeps English available", () => {
    expect(translate("Before you start", "hi")).toBe("शुरू करने से पहले");
    expect(translate("Analyze with AI", "hi")).toBe("AI से जाँच करें");
    expect(translate("Analyze with AI", "en")).toBe("Analyze with AI");
    expect(translate("MH 12 AB 0123", "hi")).toBe("MH 12 AB 0123");
  });
  it("provides Hindi instructions and acceptance criteria for all 12 SOP views", () => {
    expect(Object.keys(shotHindi).sort()).toEqual([...REQUIRED_SHOTS].sort());
    Object.values(shotHindi).forEach(shot => {
      expect(shot.title).toMatch(/[\u0900-\u097f]/);
      expect(shot.instruction).toMatch(/[\u0900-\u097f]/);
      expect(shot.acceptance).toMatch(/[\u0900-\u097f]/);
    });
  });
});


describe("paired camera guidance language", () => {
  it("translates new capture, pause, step-back and upload instructions used for captions and voice", () => {
    for (const text of ["Close-up saved", "Full-view photo saved", "Step back for the full view", "Capture paused", "Resume", "Car detected", "Car not seen", "Confirm this view", "Both photos saved", "All requested photos captured", "Next: close-up, then full view", "Move to the next named panel.", "Captured locally · keep this page open until upload"]) {
      expect(translate(text, "hi")).toMatch(/[\u0900-\u097f]/);
      expect(translate(text, "en")).toBe(text);
    }
  });
});
