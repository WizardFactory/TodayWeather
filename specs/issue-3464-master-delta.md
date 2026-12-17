# Forecast decisions after the December 18 master review

**#3464, stage 3, pending AK review.** [Two messages](issue-3464.md) · [Country order and examples](issue-3464-markets.md) · [Integration plan](../plans/issue-3464.md)

[Master changes from #3480 through #3511](https://github.com/WizardFactory/TodayWeather/compare/85b6c7ef1bbbef05ef7b61f794710eaae46b085d...8f7cb5f69af276578a8de3c573104eba0ef197f7) cover 21 first-parent merges. The regional baseline remains [#2613 at 2630b4f46](https://github.com/WizardFactory/TodayWeather/blob/2630b4f46a168fab634737b041b0255f9eafd301/packages/weather-core/src/regionalPolicy.ts#L269-L295). This review does not establish deployment or change the current shipping contract.

## What to preserve from master

Read the [mobile API contract](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/docs/architecture/mobile-api.md) alongside the following source. Keep the optional Korean pair intact, including lead action and shared expiry. These changes did not extend the world weather controller.

| Change | Domestic behavior | Decision for structured overseas messages |
| --- | --- | --- |
| [#3485 precipitation](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/server/lib/kmaPrecipitationSummary.js) | Separate local wetness, type and a future forecast. A distant station cannot prove a local transition. | Use place, timestamp and type. A timed prediction can stand on its own. Reserve “starts” or “ends” for adjacent unambiguous states with adequate coverage. A probability or accumulation cannot establish either. |
| [#3497–99 current conditions](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/server/lib/kmaObservedWeather.js) | Verified dry evidence can clear stale rain and lightning while preserving observed fog, dust, dry lightning or ended thunder. | Derive the current label and icon from the same resolved state. Keep future rain in the forecast. Dry weather alone cannot establish clear skies. Retain supported conditions even when the summary changes. |
| [#3495 complements](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/server/lib/kmaRankedSummary.js#L475-L516) | When compatible, a single fact can gain a spare apparent gap ≥2°C or a zero-delta comparison after higher choices. The server controls the 20-character limit. | Keep the standalone ≥3°C trigger. Give a lead one useful qualifier such as time. Leave a small gap, redundant sky or zero change in detail. Do not fill space with a third topic. |
| [#3490 night](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/server/lib/kmaNightOutlook.js) | 16:00–05:59 KST. Newest qualifying cycle under six hours old. Continuous hourly warmth ≥25°C with opening checks, or a timed ≤−10°C, crossing from positive to negative or ≥7°C drop. A three-hour series supports only point claims. A qualifying second row replaces only a range or vacancy after a compatible lead. | Keep the distinction between a point and an interval. Retain profile order for a verified night, particularly FR and ES. Avoid applying Korean time, thresholds or named phenomena to other markets. |
| [#3500 air](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/server/lib/kmaAirForecastSummary.js) | Fresh current air, identified station, latest eligible AirKorea or KAQ publication. Below threshold in the preceding hour then two consecutive elevated hours. Highest grade, earliest onset, then PM2.5. Severe onset scores 4.5 and bad onset 3.5. A matching worsening can join the current row at 6. | Keep current and forecast distinct. Apply the evidence test below before claiming a change. Retain the country's normal air order unless severity has a reviewed mapping. |

## What would change outside the Korean pair

Use the [common order](issue-3464.md#proposed-order-outside-a-valid-korean-pair) before taking two. Apply the profile only to eligible facts of equal urgency. When a higher class already covers a topic, continue through the remaining list. Never append regional winners to an existing pair.

1. **Time and rain.** Validate issue, location and absolute valid times before deriving local dates. Collapse identical duplicates. A repeated clock label without distinct verified instants cannot count twice. Conflicting values at the first relevant time block precise timing. Do not bridge a missing hour, infer a stop from an isolated dry slot or treat a three-hour chart point as an onset. Keep a credible timed forecast even when the current measurement is unknown. Preserve chart probability and amount independently.
2. **Tonight.** For US, DE, FR, ES and DEFAULT only, require an explicit source interval covering the named local night or an uninterrupted hourly series for it from one fresh issue. Use the city's time zone and real elapsed hours across daylight changes. Proposed review window runs from 19:00 to 09:00 local, surfaced from 16:00 to before 06:00. Once underway, use the current reading and complete remaining period and say “through morning”. Keep the existing 20°C product threshold for the verified minimum. A partial series can show a timed point in Hourly. A daily low stays on its date. A heat alert covers the same risk. Between qualifying night and feels, take the first in the country's order. Recheck at the next hour, source expiry or change of day, whichever comes first.
3. **Air.** Require a named scale, direction, source, compatible location and valid issue. A single qualifying point can support a labelled forecast at that time in the regional tier. An onset needs a comparable preceding hour below threshold and two consecutive qualifying hourly samples from one forecast. Compare by severity on that scale, never by raw index across scales. Lower UAQI and higher US EPA values can signal poorer air. Keep incompatible stations, models and pollutants separate in detail. Combine a further worsening only for the same scope, pollutant and scale, preserving forecast wording. End the change claim at onset or earlier expiry. No overseas severity mapping is assumed here. No inferred PM2.5 or default Korean freshness limits.
4. **Daylight.** Use remaining daylight only. For AU, NZ and CL keep one uninterrupted UV ≥3 window with its peak when ≥6. Refresh at its end. A daily maximum cannot prove remaining exposure. Elsewhere keep ≥6 for supported current or remaining daylight. Preserve daily peaks on their dates.
5. **Reading order.** Hourly and Daily share the two facts at the same instant. Keep yesterday's temperature curve, per-period sky, temperature, rain probability and amount, wind direction, sustained speed, gust and humidity on the time axis. Keep air's own clock and daily pollen date. Daily keeps ranges, past observations and selected-date detail. A missing past observation cannot become zero rain or a forecast. Switching date in detail must not relabel the current header.

## Country checks for the combined revision

These are proposed acceptance cases, alongside the [22 localized examples](issue-3464-markets.md#message-examples-and-displaced-facts). Use the viewed country independently of interface language, device region and units. The ordering reflects product choices. The samples cannot measure preferences.

| Country | Test a distinction that affects selection or navigation |
| --- | --- |
| KR | Switch Busan between Korean and English. Revalidate ownership, keep the warning area and avoid a duplicate wind row. |
| JP | With rain, pollen and WBGT, show rain and eligible pollen. Keep the timed WBGT and its units in Hourly. |
| US | Dallas rain forecast displaces gusts ahead of feels. Miami's calendar low alone cannot trigger Night. Render °F after selecting. |
| GB | Manchester 10.77 m/s stays below 10.8 even if rounded display matches. Keep London rain ahead of qualifying wind. |
| CA | Test Montréal in French and English. Keep current elevated air over feels, and preserve the pollutant through navigation. |
| IE | A Dublin gust outranks pollen in a dry tie. A broad rain period stays broad. |
| DE | Berlin pollen precedes gusts. A missing pollen feed allows wind or feels to advance. Preserve the concentration unit. |
| CH | Keep Zürich's country when switching to French. Do not inherit French warning coverage or Night. |
| AT | Reverse the pollen and wind tie relative to DE. Keep sustained speed separate from a gust in Vienna. |
| FR | Keep a valid Vigilance alert. A verified warm night can follow an unrelated alert. A heat alert absorbs the night risk. |
| BE | Check Brussels in French. Pollen can lead wind. Do not infer Vigilance from the language. |
| ES | Check AEMET scope and expiry. A heat warning and current elevated air leave night and apparent temperature in detail. |
| AU | With typed rain at noon, retain Sydney's remaining UV window second. Gusts stay on their hour. |
| NZ | With a gap in Auckland UV, show only the first remaining window. Recompute before showing the next. |
| CL | Current elevated air leads. Expire Santiago UV after daylight. Keep evening precipitation distinct from a future dry reading. |
| BR | Recife after sunset retains feels. Keep yesterday's UV and tomorrow's UV off the current rows. No Night from the daily low. |
| MX | Name ozone only with evidence. Keep the Mexican air source and scale when using Spanish. Never borrow an AEMET alert. |
| CO | Bogotá rain can lead feels. Omit unsupported pollen. Never infer a rain end from a missing sample. |
| PT | In Lisbon prefer wind over eligible UV. Test Portuguese formatting without inheriting Brazil's profile. |
| AR | Prefer qualifying gusts over feels. Duplicate 23:00 samples cannot establish continuity into tomorrow. |
| UY | Test sustained wind when gust is unavailable. Avoid pollen and keep midnight ambiguity visible in the forecast. |
| DEFAULT | Use Singapore and an unknown country as fixtures. Keep feels before wind at equal priority. Suppress relative times without a zone and require explicit provider coverage. |

## Evidence and navigation

The December 14 review sample covers three domestic and 45 overseas places across all 21 focus countries. At the fixed 00:20 UTC review clock all 45 overseas responses had three-hour chart temperatures and no temperature in the absolute-time hourly detail array. The weather response supplied current air only. Separate provider calls were outside this sample. Among five daily lows ≥20°C only Miami had a Night profile. Six places repeated a 23:00 key in their short forecasts. Nine had a daily UV peak ≥6 without a remaining daylight sample ≥6. Missing samples do not prove low exposure. These are input checks, not measured effects of the new code. DEFAULT still needs fixtures.

- **Search and regional links (#3483, #3489).** Preserve the originating forecast tab for search previews and require explicit saving. Keep the [stable day key](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/ios/Core/Sources/TWDomain/Forecast/ForecastPage.swift#L123-L128) alongside the localized title. Restore the requested day and pollutant after load. Keep the KST national picker scoped to Korea. Localize the unavailable-date message in all seven UI languages on [iOS](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/ios/TodayWeather/Weather/WeatherPageView.swift#L215) and [Android](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/android/app/src/main/java/net/wizardfactory/todayweather/ui/forecast/WeatherPage.kt#L178).
- **[Widgets and notifications](https://github.com/WizardFactory/TodayWeather/blob/8f7cb5f69af276578a8de3c573104eba0ef197f7/specs/deeplink.md#63-native-widget-taps-3487) (#3496, #3501, #3506).** Resolve the original place and supported view on tap. Never silently retarget an event after deletion. Foreground receipt alone must not navigate or add a banner. Check Air through the fourth tab or in-place detail on a three-tab device. Keep web public links separate.
- **Other changes.** #3505 revises iPad test measurement. Verify actual layouts separately. Retain #3492, #3509 and #3510 CI changes, #3507 and #3508 version metadata and #3476, #3504 and #3511 measurement, testing and analytics records. None supplies a new overseas weather feed.
