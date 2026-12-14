import type { Units } from "@todayweather/core";

/** Physical preferences for warning prose. The air-quality standard is independent. */
export function warningUnitQuery(units: Units): string {
  const { temperatureUnit, windSpeedUnit, pressureUnit, distanceUnit, precipitationUnit } = units;
  return new URLSearchParams({ temperatureUnit, windSpeedUnit, pressureUnit, distanceUnit, precipitationUnit }).toString();
}
