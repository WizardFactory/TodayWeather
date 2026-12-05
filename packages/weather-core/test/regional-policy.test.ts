import { describe, expect, it } from "vitest";
import fixture from "../../../specs/regional-ux-2613.golden.json";
import * as core from "../src/index";

describe("RX-1 regional policy parity", () => {
  it.each(fixture.regions)("$id", ({ tags, expected }) => {
    expect(typeof core.detectRegion, "weather-core exports the nullable region resolver").toBe("function");
    expect(core.detectRegion(tags)).toBe(expected);
  });

  it("uses the complete 21-market portal and forecast tables (MN-4, FC-9)", () => {
    expect([...core.MANAGED_REGIONS]).toEqual(fixture.managedRegions);
    for (const [country, url] of Object.entries(fixture.portals)) {
      expect(core.officialWarningPortal(country), country).toBe(url);
    }
    for (const [country, priority] of Object.entries(fixture.profiles)) {
      expect(core.viewedCityProfile(country === "DEFAULT" ? null : country).priority, country).toEqual(priority);
    }
    expect(core.officialWarningPortal("SG")).toBeNull();
  });

  it.each(fixture.shell)("$id", (row) => {
    const shell = core.shellCapabilities(row.region);
    expect(shell.hasAirTab).toBe(row.hasAirTab);
    expect(shell.visibleTabs).toEqual(row.tabs);
    expect(shell.visibleMenuRows(row.country)).toEqual(row.menu);
    expect(shell.startupOptions).toEqual(row.options);
    expect(core.resolveStartupTab(row.stored, row.region)).toBe(row.resolved);
    expect(core.officialWarningLinks(row.region, row.country, row.activeWarning))
      .toEqual({ side: row.side, footer: row.footer });
  });

  it.each(fixture.wind)("$id", ({ lat, lon, expected }) => {
    expect(core.nullschoolUrl(lat, lon)).toBe(expected);
  });

  it.each(fixture.forecasts)("$id", (row) => {
    for (const country of row.country === "*" ? fixture.managedRegions : [row.country]) {
      const profile = core.viewedCityProfile(country);
      const result = profile.evaluate(row);
      if (row.displayUnits) {
        const { wind, temperature, precipitation } = row.displayUnits;
        const display = {
          wind: core.convertValue(row.hourly?.[0].windMps ?? null, "wind", "m/s", wind),
          feels: core.convertValue(row.current?.feelsLikeC ?? null, "temperature", "C", temperature),
          rain: core.convertValue(25.4, "precipitation", "mm", precipitation),
        };
        if (wind === "bft") expect(display.wind).toBe(6);
        expect(display.feels).toBe(temperature === "C" ? 25 : 77);
        expect(display.rain).toBe(precipitation === "mm" ? 25.4 : 1);
      }
      expect(result.tier1Keys, country).toEqual(row.keys);
      expect(result.pills, country).toEqual(row.pills);
      expect(result.windKind).toBe(row.windKind ?? null);
      expect(result.uvWindow).toEqual(row.uvWindow ?? null);
    }
  });

  it.each(fixture.pollen)("$id", (row) => {
    const nowMs = fixture.pollenRetrievedAtMs + row.ageMs;
    const pollen = { available: row.available, payload: row.payload, todayLocal: row.todayLocal, todayUtc: row.todayUtc };
    const result = core.viewedCityProfile(row.country).evaluate({ nowMs, pollen, kmaGrades: row.kmaGrades });
    expect(result.coordinatePollen).toEqual(row.expected);
    expect(result.kmaGrades).toEqual(row.kmaGrades);
    expect(result.tier1Keys).toEqual(row.keys);
    expect(result.pills).toEqual(row.pills);
  });
});
