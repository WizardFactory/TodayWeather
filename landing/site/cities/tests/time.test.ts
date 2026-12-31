import { describe, expect, it } from "vitest";
import { CityError } from "../policy.ts";
import { assertNotAhead, inTimeZone, isoInstant, localInstant } from "../time.ts";

const text = (wall: string | null, zone = "Asia/Seoul") => localInstant(wall, zone).text;
const reason = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof CityError ? error.reason : error;
  }
};

describe("localInstant", () => {
  it.each([
    ["2026-09-24 08:50", "2026-09-24T08:50:00+09:00", "2026-09-23T23:50:00.000Z"],
    ["2026-09-24T09:00", "2026-09-24T09:00:00+09:00", "2026-09-24T00:00:00.000Z"],
    ["2026-09-24 08:50:37", "2026-09-24T08:50:37+09:00", "2026-09-23T23:50:37.000Z"],
    ["2026-12-31 24:00", "2027-01-01T00:00:00+09:00", "2026-12-31T15:00:00.000Z"],
  ])("reads the Korean wall time %s", (wall, expected, utc) => {
    const instant = localInstant(wall, "Asia/Seoul");
    expect(instant.text).toBe(expected);
    expect(new Date(instant.ms).toISOString()).toBe(utc);
    expect(Date.parse(instant.text)).toBe(instant.ms);
  });

  it("follows daylight saving, half-hour and negative offsets", () => {
    expect(text("2026-07-01 12:00", "Europe/Berlin")).toBe("2026-07-01T12:00:00+02:00");
    expect(text("2026-12-01 12:00", "Europe/Berlin")).toBe("2026-12-01T12:00:00+01:00");
    expect(text("2026-07-01 12:00", "Asia/Kolkata")).toBe("2026-07-01T12:00:00+05:30");
    expect(text("2026-07-01 12:00", "America/New_York")).toBe("2026-07-01T12:00:00-04:00");
  });

  it("takes the earlier instant of a repeated hour and refuses a skipped one", () => {
    expect(text("2026-11-01 01:30", "America/New_York")).toBe("2026-11-01T01:30:00-04:00");
    expect(text("2026-10-25 02:30", "Europe/Berlin")).toBe("2026-10-25T02:30:00+02:00");
    expect(text("2026-04-05 02:30", "Australia/Sydney")).toBe("2026-04-05T02:30:00+11:00");
    expect(reason(() => text("2026-03-08 02:30", "America/New_York"))).toBe("data-time");
    expect(text("2026-03-08 03:00", "America/New_York")).toBe("2026-03-08T03:00:00-04:00");
  });

  it.each([
    null, "", "soon", "2026-09-24", "2026-02-30 08:50", "2026-13-01 08:50", "2026-09-24 25:00", "2026-09-24 24:01",
    "2026-09-24 08:60", "2026-09-24 08:50Z", "2026-09-24 08:50\n",
  ])("refuses %j", (wall) => {
    expect(reason(() => localInstant(wall, "Asia/Seoul"))).toBe("data-time");
  });
});

describe("instants of the answer", () => {
  it("reads only complete ISO instants with an offset", () => {
    const utc = Date.UTC(2026, 8, 24);
    for (const value of ["2026-09-24T00:00:00Z", "2026-09-24T00:00:00.000Z", "2026-09-24T09:00:00+09:00"])
      expect(isoInstant(value)).toBe(utc);
    for (const value of ["2026-09-24T09:00:00", "2026-09-24", "2026-02-30T00:00:00Z", "2026-09-24T25:00:00Z", 0, null, undefined])
      expect(isoInstant(value)).toBeUndefined();
  });

  it("writes an instant in the city's zone", () => {
    expect(inTimeZone(Date.UTC(2026, 8, 24, 0, 0, 5), "Asia/Seoul")).toBe("2026-09-24T09:00:05+09:00");
    expect(inTimeZone(Date.UTC(2026, 8, 24), "America/New_York")).toBe("2026-09-23T20:00:00-04:00");
  });

  it("allows ten minutes ahead of the run and no more", () => {
    const now = Date.UTC(2026, 8, 24);
    expect(reason(() => assertNotAhead(now + 600_000, now))).toBeUndefined();
    expect(reason(() => assertNotAhead(now + 601_000, now))).toBe("data-time");
  });
});
