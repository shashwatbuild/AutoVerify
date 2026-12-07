import { describe, expect, it } from "vitest";
import { checkDaylight } from "./daylight";

describe("daylight", () => {
  it("9 pm in November is not daytime, noon is", () => {
    expect(checkDaylight(new Date(2026, 10, 11, 21, 13)).ok).toBe(false);
    expect(checkDaylight(new Date(2026, 10, 11, 12, 0)).ok).toBe(true);
    expect(checkDaylight(new Date(2026, 10, 11, 5, 30)).ok).toBe(false);
  });
});
