import { expect, it, vi } from "vitest";
import { requestSensorAccess } from "./sensorAccess";

it("starts on event-based browsers without asking for an unsupported permission popup", async () => {
  expect(await requestSensorAccess({}, true)).toBe("granted");
});
it("requests access on browsers that require an explicit permission", async () => {
  const requestPermission = vi.fn(async () => "granted");
  expect(await requestSensorAccess({ requestPermission }, true)).toBe("granted");
  expect(requestPermission).toHaveBeenCalledOnce();
});
it("distinguishes denied access from absent sensors and insecure links", async () => {
  expect(await requestSensorAccess({requestPermission: async () => "denied"}, true)).toBe("denied");
  expect(await requestSensorAccess(undefined, true)).toBe("unsupported");
  const requestPermission = vi.fn(async () => "granted");
  expect(await requestSensorAccess({requestPermission}, false)).toBe("insecure");
  expect(requestPermission).not.toHaveBeenCalled();
});
it("handles blocked browser permission requests without crashing camera startup", async () => {
  expect(await requestSensorAccess({requestPermission: async () => {throw new Error("blocked");}}, true)).toBe("error");
});
