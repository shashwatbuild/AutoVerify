import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SilentRecorder } from "./recorder";
class FakeRecorder {
 static latest: FakeRecorder;
 static isTypeSupported() { return true; }
 state: RecordingState = "inactive"; mimeType = "video/webm";
 onstart?: () => void; onstop?: () => void; onpause?: () => void; onerror?: () => void;
 constructor() { FakeRecorder.latest = this; }
 start() { this.state = "recording"; this.onstart?.(); }
 pause() { this.state = "paused"; this.onpause?.(); }
 resume() { this.state = "recording"; }
 stop() { this.state = "inactive"; this.onstop?.(); }
}
const stream = { getAudioTracks: () => [], getVideoTracks: () => [{ addEventListener() {} }] } as unknown as MediaStream;
beforeEach(() => { vi.stubGlobal("navigator", { userAgent: "test" }); vi.stubGlobal("MediaRecorder", FakeRecorder); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("continuous master evidence recording", () => {
 it("returns one stop promise and removes the track listener when a section ends", async () => {
  const track = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const s = { getAudioTracks: () => [], getVideoTracks: () => [track] } as unknown as MediaStream;
  const r = new SilentRecorder(s); await r.start();
  const first = r.stop(), second = r.stop(); expect(first).toBe(second); await first;
  expect(track.removeEventListener).toHaveBeenCalledWith("ended", expect.any(Function));
 });
 it("allows setup pause but cannot pause after evidence capture starts", async () => {
  const r = new SilentRecorder(stream); await r.start(); r.pause(); expect(r.isPaused).toBe(true);
  r.requireContinuity(); expect(r.state).toBe("recording");
  r.pause(); expect(r.dead).toBe("recorder_paused"); expect(r.ensureRunning()).toBe(false);
 });
 it("detects an OS pause instead of silently resuming it", async () => {
  const r = new SilentRecorder(stream); await r.start(); r.requireContinuity();
  FakeRecorder.latest.pause(); expect(r.dead).toBe("recorder_paused");
 });
 it("also catches a paused state when no pause event arrives", async () => {
  const r = new SilentRecorder(stream); await r.start(); r.requireContinuity();
  FakeRecorder.latest.state = "paused"; expect(r.ensureRunning()).toBe(false); expect(r.dead).toBe("recorder_paused");
 });
 it("stopping a section recorder does not stop the master", async () => {
  const master = new SilentRecorder(stream); await master.start(); master.requireContinuity();
  const section = new SilentRecorder(stream); await section.start(); await section.stop();
  expect(master.state).toBe("recording"); expect(master.dead).toBeNull();
 });
 it("freezes evidence clocks when the recording ends, regardless of later upload delay", async () => {
  let time = 1000; vi.spyOn(performance, "now").mockImplementation(() => time);
  const r = new SilentRecorder(stream); await r.start(); r.requireContinuity(); time = 6000;
  await r.stop(); time = 20000;
  expect(r.now()).toBe(5000); expect(r.continuityElapsedMs).toBe(5000);
 });
});
