import { afterEach, describe, expect, it, vi } from "vitest";
import { lockLandscape, needsRotation, suggestRotation, unlockLandscape } from "./landscapeLock";

afterEach(() => vi.unstubAllGlobals());
describe("camera orientation", () => {
  it("never blocks or prompts: portrait and landscape both work, in real and demo mode", () => {
    for (const landscape of [true, false]) for (const simulated of [true, false]) {
      expect(needsRotation(landscape, simulated)).toBe(false);
      expect(suggestRotation(landscape, simulated)).toBe(false);
    }
    expect(needsRotation(false, false, true)).toBe(false);
  });
  it("does not lock orientation or request fullscreen any more", async () => {
    const lock = vi.fn(), requestFullscreen = vi.fn();
    vi.stubGlobal("screen", { orientation: { lock } });
    vi.stubGlobal("document", { documentElement: { requestFullscreen } });
    await lockLandscape();
    expect(lock).not.toHaveBeenCalled(); expect(requestFullscreen).not.toHaveBeenCalled();
  });
  it("still releases a lock an older version may have taken", () => {
    const calls: string[] = [];
    vi.stubGlobal("screen", { orientation: { unlock: () => calls.push("unlock") } });
    vi.stubGlobal("document", { fullscreenElement: null });
    unlockLandscape();
    expect(calls).toEqual(["unlock"]);
  });
});
