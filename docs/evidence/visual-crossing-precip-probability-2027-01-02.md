# Visual Crossing hourly precipitation probability · 2027-01-02

**Finding.** The period of an hourly `precipprob` in a forecast row is unverified. Neither the documentation nor the responses establish one hour. At the ten sampled places outside mainland North America with usable rows, the provider repeated one value over six hours, in windows that start at 00, 06, 12 and 18 UTC. Server1 should keep omitting `hourlyDetails[].precipProbabilityPct` with one-hour bounds.

## Provider documentation

Read on 2027-01-02.

| Statement | Source |
| --- | --- |
| The value is the "probability of measurable precipitation for the applicable period". | [Metrics over time periods](https://www.visualcrossing.com/resources/documentation/weather-data/how-are-weather-metrics-calculated-over-various-time-periods-in-different-weather-queries/) |
| The chance applies to "the given time period". Historical values are 0% or 100%. "Daily values are the maximum of the hourly percentage chance." | [Weather data documentation](https://www.visualcrossing.com/resources/documentation/weather-data/weather-data-documentation/) |
| Hourly precipitation is the sum for the hour ending at the row's time. | [Support answer](https://support.visualcrossing.com/hc/en-us/community/posts/6727993547661-Exact-periods-ranges-of-hourly-weather-timeline) |

None of these pages states that forecast probabilities can have a coarser period than the row.

## Provider responses

The sample contains five recorded fixtures and 13 live Timeline responses from 2027-01-02, all from server1-style hourly requests. The live responses use the current server1 element list. The older fixtures carry fewer fields.

| Rows | Result |
| --- | --- |
| Observed (`source: obs`), 469 rows | `precipprob` is 100 exactly when the same row has at least 0.01 in: 469 of 469. Shifting by one hour lowers this to 400 of 452. Rows with 0.002–0.008 in carry 0%. |
| Forecast, London, Paris, Bergen, Nairobi, Kathmandu, Singapore, Tokyo, Sydney, São Paulo and Hilo | All complete 00/06/12/18 UTC windows hold one constant value: 248 of 248. Other alignments reach at most 30%. |
| Forecast, New York, Toronto, Chicago, Miami and Seattle | 84 of 120 windows are constant. Values change hourly in the first one to three days, then follow the six-hour pattern. |

Kathmandu rows fall at 15 minutes past a UTC hour and are assigned to the nearest whole hour, so its boundaries are known only to within 15 minutes.

Windows that are 0% or 100% throughout are excluded because they cannot show a change. Mumbai had no other windows. `vc-tokyo-forecast.json` repeats the forecast in `vc-tokyo-combined.json` and is not counted again. `vc-tokyo-last1days.json` was checked later, is outside these totals, and shows the same pattern in 30 of 30 windows.

## Interpretation and limits

- The sample covers 16 places, with captures from September 2026 or 2027-01-02. It does not show how the provider behaves elsewhere or at other times.
- Observed rows confirm the row's own hour. They do not carry over to forecast rows.
- The repetition shows a six-hour resolution. That the value is the chance of precipitation at some time within those six hours is an inference. The provider has not confirmed it.
- Hourly changes in North America do not establish a one-hour period either.
- The response has no field that identifies the period of a probability.

## Use

| Use | Status |
| --- | --- |
| Probability for a single hour, such as 15:00–16:00 | Not supported |
| Local-day value | Supported as the provider's highest hourly chance of that day. It is not the chance of rain at any time that day. |
| Six-hour value with its real UTC bounds | Needs the provider's confirmation and a contract that carries those bounds |
| Existing three-hour chart | Unchanged. It shows the maximum of its rows. |

## Reproduce

```sh
node scripts/verification/vc-precip-probability.mjs server/test/offline/fixtures/vc-*-combined.json server/test/offline/fixtures/vc-tokyo-uv.json
```

The committed fixtures reproduce the same-row match and the London, Tokyo and New York patterns. The live bodies stay outside Git. The live check used 206 provider records, including one response lost to a local script error.
