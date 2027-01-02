# Optional one-hour weather measurements for v000903

The v000903 overseas forecast preserves the difference between an explicit zero and missing data through the existing cache and response. This extends the [supplemental hourly contract](issue-3071.md) alongside the [three-hour chart and six existing supplemental metrics](../docs/architecture/mobile-api.md#supplemental-overseas-hourly-forecasts-3071).

## Evidence and boundaries

The [Timeline request](../server/lib/VC/vcRequester.js) already asks for temperature, feels-like, precipitation and probability. In a synthetic Node 16.20.2 check, [toDarkSkyHour](../server/lib/VC/vcConverter.js) returned an intensity of zero for both an absent amount and an explicit zero. It intentionally adjusted 0 °F to 0.01 °F for compatibility. The [legacy parser](../server/controllers/worldWeather/dsf.controller.js) handles falsy numbers as missing for several fields. These observations concern the converter, not a measured production incident.

Take optional values directly from finite original provider numbers in the forecast-hour path. Follow the existing UTC detail path through [storage](../server/models/worldWeather/dsf.model.js) and [assembly](../server/controllers/worldWeather/controllerWorldWeather.js). Do not infer new values from chart rows, legacy defaults, icons or the current observation. No new request, date range, provider or chart sampling change.

## Producer contract

For overseas v000903, keep the optional `hourlyDetails[]` series ordered by unique UTC `at`. Use the provider's absolute timestamp before local chart alignment. A row needs at least one accepted measurement. Keep the existing selection rules for future hours. No default values or backfill for old cache entries.

| Optional field | Meaning | Input with the current US unit group |
| --- | --- | --- |
| `temperatureC` | Signed air temperature in °C | Finite `temp`, converted once using (°F − 32) × 5/9 |
| `feelsLikeC` | Signed apparent temperature in °C | Same conversion of `feelslike` |
| `precipAmountMm` | Liquid-equivalent precipitation in mm for the hour ending at `at` | Finite, nonnegative `precip` in inches × 25.4 |
| `precipProbabilityPct` | Probability of measurable precipitation in percent for the same interval | Reserved for independently verified bounds and `precipprob` from 0 through 100. The current adapter omits it. |

Retain a finite zero. Omit absent, null, nonnumeric, nonfinite or out-of-domain fields independently. Apply provider-specific missing sentinels only where documented. Use fixed units regardless of requested chart units and retain conversion precision in the wire values. Round for presentation in the consumer.

Visual Crossing gives the example of 5 mm at 01:00 covering 00:00 to 01:00. Server1 preserves `at` for instantaneous measurements and emits UTC bounds named `precipFrom` and `precipUntil` for the half-open interval `[at − 3600 seconds, at)`. Either precipitation field requires both bounds. Missing or inconsistent bounds suppress period metrics. Orphan bounds are omitted. A probability can share those bounds only after independent verification of the same interval. Forecast responses repeat one probability over six-hour windows in most regions, so the current values do not qualify. [Probability evidence](../docs/evidence/visual-crossing-precip-probability-2027-01-02.md) · [Hourly accumulation example](https://support.visualcrossing.com/hc/en-us/community/posts/6727993547661-Exact-periods-ranges-of-hourly-weather-timeline) · [Timeline field definitions](https://www.visualcrossing.com/resources/documentation/weather-api/timeline-weather-api/)

The overseas v000903 response includes `timezone.timezoneId` only when the provider zone is recognized by the runtime. A missing zone leaves the forecast's UTC instants usable and the legacy chart's stored numeric offset available. A period total does not resolve a precipitation onset or an instantaneous rate. Keep retrieval, observation, publication and valid times separate.

## Acceptance

| ID | Reproducible check | Expected result |
| --- | --- | --- |
| E1 | Feed absent, null, negative, zero and positive precipitation, 0 °F, 32 °F and an old cache row through the converter, persistence and v000903 assembly. | Missing stays absent. Preserve 0 mm, 0%, 0 °C and the signed conversion of 0 °F. With verified bounds, 0.125 in yields 3.175 mm and 35% remains 35%. A rejected metric leaves its valid siblings intact. |
| E2 | Replay the repeated New York hour on 2026-11-01, a non-integral offset zone and an invalid epoch. | Both 05:00Z and 06:00Z survive the repeated hour. Never round epoch hours to UTC clock hours. Invalid timestamps produce no row. A time-zone ID must validate before any civil-time claim. |
| E3 | Compare legacy three-hour and daily output, domestic responses, older versions, missing old fields, request count and upstream range before and after. | Existing consumers keep their inputs. No additional provider call. Optional detail fields may arrive on normal refresh. Reverting the producer or reader independently leaves old responses readable. |
| E4 | Read the same valid, mixed-invalid and pre-change fixtures in [weather-core](../packages/weather-core/src/index.ts), [Swift](../ios/Core/Sources/TWDomain/WeatherConverter.swift) and [Kotlin](../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/WeatherConverter.kt). | All three expose the same instants, units, intervals and missing fields, retain rows containing only a valid new metric, ignore unknown fields and never add duplicate chart points. |

The [shared JSON response fixture](../server/test/offline/fixtures/overseas-hourly-evidence.json) contains compact server-response samples. `default` uses the current adapter. `qualified` injects an independent probability interval for testing. `mixedInvalid` deliberately corrupts selected wire rows to exercise consumer validation. `legacy` represents a cache before hourly details. `fractionalOffset` preserves the Kathmandu hour at 04:15 UTC. Every sample retains chart rows for compatibility checks. [Isolated Node 16.20.2 tests](../server/test/offline/overseas-hourly-evidence.test.js)
