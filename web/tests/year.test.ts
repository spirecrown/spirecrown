import { expect, it } from "vitest";
import { copyrightYear } from "../src/year";

it("12: copyrightYear is the four-digit year of now, in UTC", () => {
  expect(copyrightYear(new Date("2026-10-10T12:00:00Z"))).toBe("2026");
  expect(copyrightYear(new Date("2031-01-01T00:00:00Z"))).toBe("2031");
  expect(copyrightYear(new Date("2026-12-31T23:30:00Z"))).toBe("2026");
  expect(copyrightYear(new Date("2027-01-01T00:30:00Z"))).toBe("2027");
});
