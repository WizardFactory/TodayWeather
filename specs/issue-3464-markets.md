# Which two messages would a reader see?

[Selection and detail rules](issue-3464.md) · [December 18 review](issue-3464-master-delta.md) · [Integration plan](../plans/issue-3464.md) · [Existing regional requirements](issue-2613-regional-ux.md#51-country-priority-profiles-viewed-city-country--allow-list--priority-rank)

**Stage 3 design for #3464 · revised 2026-12-18 · pending AK review.** Each example in the original 22-city table uses invented inputs to exercise a choice. The copy is for editorial review in one supported UI language per city. It is neither an observed forecast nor final translation approval. Assume valid inputs for the named facts and no unmentioned higher-priority event. A city represents its profile, never a fixed forecast or a claim about residents' preferences.

## Read the tables in order

1. Resolve the viewed city's country. Select the message owner and apply the common urgency rules in [the spec](issue-3464.md#one-selection-per-place-and-instant). A valid Korean server pair takes precedence. For other cases use the profile below to filter regional topics and break ties **within the same priority**. A qualifying current air reading already wins over ordinary regional forecasts. Air in the tie list can therefore stand for forecast air.
2. The first table reproduces the keys in [Web](../packages/weather-core/src/regionalPolicy.ts), [Swift](../ios/Core/Sources/TWDomain/RegionalProfile.swift) and [Kotlin](../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/RegionalProfile.kt) at 2630b4f46. Alert is always first when eligible. Wind includes separately labelled sustained fallback. Feels means apparent temperature, WBGT means heat stress, Night means an evidenced overnight minimum. The second table shows what actually wins in one scenario per profile.
3. Source columns describe potential paths in [the gateway](../server/routes/gateway.js) and [coordinate pollen service](../server/lib/pollen/coordinateForecast.js). An asterisk requires enabled service, matching scope and valid data. The table uses #2613 product choices as defaults. The saved weather responses do not establish which topics residents prefer. Validate comprehension and relevance with local readers before retuning the order. Portal means an agency link in detail where configured. It cannot assert an active event or an all-clear. C is CAMS Europe, G is Google. Prefer a valid C forecast window over G for the same day and keep source attribution. A dash means no assumed feed. Recheck capabilities on the combined revision.

## Eligibility and tie order

| City country | Eligible topics, in order | Official warning path | Pollen |
| --- | --- | --- | --- |
| KR | Alert → Air → Wind → UV → Feels → Pollen | KMA | KMA + G* |
| JP | Alert → Pollen → WBGT → UV → Wind → Air → Feels | Portal | G* |
| US | Alert → Feels → UV → Air → Wind → Pollen → Night | Portal | G* |
| GB | Alert → Wind → Pollen → UV → Air → Feels | Portal | C* / G* |
| CA | Alert → Feels → Air → Wind → UV → Pollen | Portal | G* |
| IE | Alert → Wind → Pollen → UV → Air → Feels | Portal | C* / G* |
| DE | Alert → Pollen → Wind → Air → UV → Feels → Night | Portal | C* / G* |
| CH | Alert → Pollen → Wind → UV → Feels → Air | Portal | C* / G* |
| AT | Alert → Wind → Pollen → Feels → UV → Air | Portal | C* / G* |
| FR | Alert → Night → Feels → Air → Wind → Pollen → UV | Vigilance* | C* / G* |
| BE | Alert → Pollen → Wind → Air → UV → Feels | Portal | C* / G* |
| ES | Alert → Night → Feels → UV → Air → Wind → Pollen | AEMET* | C* / G* |
| AU | Alert → UV → Wind → Feels → Pollen → Air | Portal | G* |
| NZ | Alert → UV → Wind → Feels → Pollen → Air | Portal | G* |
| CL | Alert → Air → UV → Wind → Feels → Pollen | Portal | G* |
| BR | Alert → Feels → UV → Air → Wind → Pollen | Portal | G* |
| MX | Alert → Air → UV → Feels → Wind → Pollen | Portal | G* |
| CO | Alert → Feels → UV → Wind → Air | Portal | — |
| PT | Alert → Wind → UV → Feels → Air → Pollen | Portal | C* / G* |
| AR | Alert → Wind → Feels → UV → Air → Pollen | Portal | G* |
| UY | Alert → Wind → Feels → UV → Air | Portal | — |
| DEFAULT | Alert → Feels → Wind → UV → Air → Pollen → Night | — | — |

## Message examples and displaced facts

| City and example locale | First message | Second message | Reason and destination |
| --- | --- | --- | --- |
| KR · Busan (ko-KR) | 강풍주의보, 어제보다 +2℃ | 최고 10℃, 최저 7℃ | Active wind advisory, same wind, 2°C delta and range. Keep the district and validity in warning detail. Honor the KMA pair verbatim. |
| JP · Tokyo (ja-JP) | 花粉指数 4/5（4月8日 UTC） | 13時の予想暑さ指数（WBGT）28°C | Valid Google pollen 4, WBGT 28 at 13:00, UV 7. Keep the UTC pollen date visible and UV on the time axis. |
| US · Dallas (en-US) | Feels like 35°F now | Gusts to 36 mph at 7 AM tomorrow | 44°F now, feels like 35°F, 28°F apparent tomorrow at 06:00 and gusts at 07:00. Keep the later apparent value in Hourly. |
| GB · London (en-GB) | Rain now | Gusts to 32 mph at 4 pm | Rain now, afternoon gusts, 60% interval probability. Use the interval and amount in Hourly. Do not infer a stopping time. |
| CA · Montréal (fr-CA) | Qualité de l’air mauvaise · PM2,5 | Ressenti de −8 °C | Current elevated PM2.5, −3°C actual and −8°C apparent. Current air outranks comfort. Keep source and scale in detail. Check en-CA too. |
| IE · Dublin (en-IE) | Rain expected this afternoon | Gusts to 47 km/h at 5 pm | Coarse afternoon rain type, gust and pollen. Keep the broad period and put pollen in Daily. A dry interval needs direct evidence. |
| DE · Berlin (de-DE) | Birke · Tagesmaximum 85 Körner/m³ | Böen bis 46 km/h um 15 Uhr | CAMS birch 85 grains/m³ daily maximum, gusts and thermal gap. Preserve concentration. Keep feels-like in current details. |
| CH · Zürich (de-CH) | Gräser · Tagesmaximum 32 Körner/m³ | Böen bis 51 km/h um 14 Uhr | CAMS grass, gusts and UV 7. Show the date-specific UV in detail. Keep the selected location's scope. |
| AT · Wien (de-AT) | Böen bis 54 km/h um 16 Uhr | Birke · Tagesmaximum 28 Körner/m³ | Gusts, CAMS birch and thermal gap. Wind leads the tie. Retain sustained wind and direction at the matching hour. |
| FR · Paris (fr-FR) | Vigilance orange · Orages | 22 °C au minimum cette nuit | Active Météo-France alert plus an explicit overnight minimum. Keep area and issuer in detail. A calendar low alone cannot justify tonight. |
| BE · Bruxelles (fr-BE) | Graminées · maximum de 40 grains/m³ | Rafales à 45 km/h à 15 h | CAMS grass and a local gust. Open daily exposure and hourly wind separately. A French UI cannot confer French warning coverage. |
| ES · Madrid (es-ES) | Aviso naranja por calor | PM2,5 · Aire desfavorable | Active AEMET heat warning, elevated PM2.5 and warm night. Keep overnight low and feels-like in detail. Preserve the official level. |
| AU · Sydney (en-AU) | UV 3+ noon–7 pm · peak 9 | Gusts to 50 km/h at 5 pm | One remaining UV window, peak 9 and 17:00 gusts. One UV fact with a window and peak. Retire it when the window ends. |
| NZ · Auckland (en-NZ) | UV 3+ from 10 am to noon · peak 7 | Gusts to 48 km/h at 1 pm | Two UV windows 10–12 (peak 7) and 14–16, plus gusts. Show only the first remaining segment. Re-evaluate at noon. |
| CL · Santiago (es-CL) | PM2,5 · Calidad del aire mala | UV 3+ de 11 a 16 h · máximo 8 | Elevated air, UV window and a large temperature swing. Retain the swing and its endpoints on Daily. |
| BR · Recife (pt-BR) | Sensação térmica de 31,2 °C | Máxima de 32 °C, mínima de 24 °C | Nighttime 27.9°C, apparent 31.2°C, completed UV window. Use the range for row two and retain interval rainfall in the chart. |
| MX · Ciudad de México (es-MX) | Ozono · Mala calidad del aire | Índice UV máximo previsto de 8 | Current elevated ozone, upcoming UV 8 and thermal gap. Name the pollutant only with direct evidence. Retain air scale and time. |
| CO · Bogotá (es-CO) | Lluvia por la tarde | Sensación térmica de 12 °C | Afternoon rain forecast and 4°C thermal gap. Keep amounts and probabilities separate. No coordinate pollen. |
| PT · Lisboa (pt-PT) | Rajadas de 55 km/h às 15 h | Índice UV máximo previsto de 7 | Gusts, remaining UV 7 and thermal gap. Keep wind direction and sustained speed on the same hour. |
| AR · Buenos Aires (es-AR) | Ráfagas de 58 km/h a las 18 h | Sensación térmica de 30 °C | Gusts and a 4°C thermal gap. Show direction changes only with adjacent valid samples. Do not infer a front. |
| UY · Montevideo (es-UY) | Viento de 43 km/h a las 16 h | Sensación térmica de 11 °C | No gust evidence, sustained wind 43 km/h and thermal gap. Name sustained wind only. No coordinate pollen. |
| DEFAULT · Singapore (en-SG) | Rain this afternoon | Feels like 32°C now | Non-focus city, supported afternoon rain type and thermal gap. Use local time. Unknown country also uses this profile, with no invented agency or pollen. |

## Recheck against saved inputs, December 18

These proposed outcomes use the December 14 inputs at 00:20 UTC, assuming valid issue times, support for each named forecast and no higher event. The invented cases above isolate individual choices. The actual app has not been changed.

| City and local clock | First | Second | Reason |
| --- | --- | --- | --- |
| Dallas · Dec 13, 18:20 | Light rain forecast for 7 PM | Feels like 35°F now | Rain type at 19:00 and 20:00. Avoid promising an exact start or stop. Keep the 07:00 gust in Hourly tomorrow. |
| Sydney · Dec 14, 11:20 | Light rain forecast for noon | UV 3+ noon–7 pm · peak 9 | Three upcoming rain samples. Keep the 19:00 gust in Hourly. The hourly UV index falls from 3 at 18:00 to 2 at 19:00. |
| Miami · Dec 13, 19:20 | Gusts to 34 mph at 2 AM tomorrow | Use the next eligible fact or fallback | A 23.7°C calendar minimum cannot establish the remaining night. Test without other regional triggers. |
| Recife · Dec 13, 21:20 | Sensação térmica de 31,2 °C | Use the next eligible fact or fallback | Today's UV peak of 10 is past. A repeated 23:00 cannot supply tomorrow's midnight. |

## Hold the weather constant

At 10:00 local, assume dry weather, ordinary air, no alert or pollen, 12°C measured and 8°C apparent, gusts of 14 m/s at 15:00 and a single daylight UV window peaking at 7. The three qualifying topics share the same priority. Measure these outcomes by semantic identity before formatting.

| Viewed city | First | Second | Remains in detail |
| --- | --- | --- | --- |
| Dallas, US | Feels | UV | Wind |
| London, GB | Wind | UV | Feels |
| Sydney, AU | UV | Wind | Feels |
| Singapore or missing country | Feels | Wind | UV |

If rain starts in London, show rain then wind. If both current elevated air and rain are present, show air then rain. In Madrid, add a valid official heat alert to those conditions and show alert then air. When it expires show air then rain again. Switching the UI to Japanese, the units to US customary, or the device region to Korea must not change the selected events for that city and evidence.

## Outside the focus countries

Use DEFAULT for a missing, malformed or unlisted country. Keep ordinary weather, chart, local comparison and date navigation. Offer only verified providers. Neither a nearby country's warning portal nor the phone's country fills missing coverage. A new provider needs explicit scope and validity before its signals qualify. With a known zone and no event, show the same-hour comparison with sky, then today's high and low if complete. With no reliable zone use an independently fresh current reading, omit relative days, local windows and calendar claims, and leave missing positions absent. If all that is known is the temperature and sky already in the header, start the chart there.

## Evidence limits

The [December comparison](../docs/evidence/ux/forecast-review-2026-12-14/README.md) predates the Korean ranked response. The 48 saved responses cover all 21 countries. Three are KMA and 45 are VC. Each VC sample has a time zone, air information, shortest, hourly and daily data, plus at least one numeric hourly gust, WBGT and UV value. This checks shape only. It cannot establish freshness, eligibility, a contiguous window or an overnight minimum. The capture did not independently exercise the coordinate warnings, pollen or air forecast services. The French and Spanish alert examples require verified fixtures or enabled providers. DEFAULT needs a dedicated fixture. Keep the nine-city comparison as historical layout evidence. Apply this proposal to new captures only after review.
