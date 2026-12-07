import { expect, it } from "vitest";
import { startInspectionSensors } from "./sensorSetup";

it("requests both permissions in the original tap without waiting for either popup", async () => {
  const calls: string[] = [];
  let allow!: () => void;
  const pending = new Promise<void>(resolve => { allow = resolve; });
  const ready = startInspectionSensors(
    { start: () => { calls.push("heading"); return pending; } },
    { start: () => { calls.push("motion"); return Promise.resolve(); } },
  );
  expect(calls).toEqual(["heading", "motion"]);
  allow(); await ready;
});

it("still requests the other sensor when one is denied or unsupported", async () => {
  for (const start of [() => { throw new Error("unsupported"); }, () => Promise.reject(new Error("denied"))]) {
    let called = false;
    await expect(startInspectionSensors({ start }, { start: async () => { called = true; } })).resolves.toBeUndefined();
    expect(called).toBe(true);
  }
});
