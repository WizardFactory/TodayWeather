# What a forecast tells the reader

This inventory supports [#3464](https://github.com/WizardFactory/TodayWeather/issues/3464). It separates [the pre-integration baseline](https://github.com/WizardFactory/TodayWeather/tree/e70fe43e7df2e52f224fffcbc08f66684e964afb) from [the #3374 candidate](https://github.com/WizardFactory/TodayWeather/tree/2630b4f46a168fab634737b041b0255f9eafd301). The last section proposes checks for a future design. No display policy changed in this review.

**Revision boundary, 2026-12-16.** The inventory below predates server1 0.9.1. [Master at 85b6c7ef1](https://github.com/WizardFactory/TodayWeather/blob/85b6c7ef1bbbef05ef7b61f794710eaae46b085d/docs/architecture/mobile-api.md#korean-ranked-forecast-rows-and-annual-solar-terms) adds optional ranked Korean rows with validity metadata. For the combined candidate use [the updated selection review](../../specs/issue-3464.md#what-master-already-decides) and [market examples](../../specs/issue-3464-markets.md). The earlier captures document the older response only.

## How the native screens fit together

- Choose a location. Hourly and Daily share the current sky, temperature and summary for that location.
  - **Hourly** → pan the three-hour chart → expand wind and humidity without changing its time axis. Scroll down for the short air outlook and current details.
  - **Daily** → pan the date chart → compare low and high temperatures. Scroll down for available air forecasts and the separate yesterday, today and tomorrow comparison.
  - **Air**, when available → choose a station and pollutant → inspect the [hourly observation and forecast slots](../../ios/Core/Sources/TWDomain/Air/AirScope.swift) and the scale.
  - **Menu**, where available → examine warnings by area or compare places on national weather and air maps. A summary can point to this information without repeating a bulletin.
- In the candidate, the regional strip appears between the shared summary and each chart. A control in that strip may open detail, while an identically shaped label may only describe conditions. The Hourly metric selector changes the view inside the tab.

## Where to look

| Question | First answer | How to get more detail | What stays fixed |
| --- | --- | --- | --- |
| What is happening here? | Both native weather tabs show current temperature, sky and a ranked summary. | Scroll down Hourly for current conditions, the same-hour change since yesterday, humidity, wind, visibility, pressure, feels-like and precipitation when available. | Scrolling the chart never turns the header into a historical observation. |
| When does it change? | Hourly places sky, precipitation chance and amount in the interval ending at each time mark. | Pan horizontally. Expand the chart for direction arrows, wind speed and humidity on that same axis. | Only temperature has a previous-day curve. |
| Is this unusually warm? | Each time column compares that time with the same hour one day earlier. | Compare the two curves. The current observation can also appear between forecast points. | The current difference uses the observation pair, independently of rounded chart labels. |
| Which day is better? | Daily shows weekday, date, one or two sky icons, precipitation, a low–high bar and today's current point. | Pan for earlier or later dates. Read the separate three-day detail for humidity, wind, rain, UV and available food safety information. | The detail dates remain yesterday, today and tomorrow. The chart hides past probabilities but can show amounts. The detail probability row can include yesterday. |
| Is the air a concern? | The separate air summary is conditional. Hourly offers up to four AQI slots from the latest station time, or available current particle and AQI values when fewer than two slots qualify. | Open Air, select pollutant and station, then inspect the scale, advice, dates and source. Daily can show a separate air forecast. | Air uses its own observation and issue times. Its 24 hourly slots place 12 before the reference slot and 11 after it. |
| What else matters today? | Hourly detail includes available UV, pollen, food poisoning risk and sun times for today. | Open pollen details, warning bulletins or the national weather and air maps. | A map compares places. An hourly curve compares times for one place. |

The [iOS manual](../user/ios-app/README.md) and [Android manual](../user/android-app/README.md) illustrate these paths. Web uses a [local time lookup](../../packages/weather-core/src/charts.ts) and offers a selected-column readout and table.

## How far back the reader can go

[Native conversion](../../ios/Core/Sources/TWDomain/WeatherConverter.swift) pairs rows eight positions apart on a regular three-hour grid. The first eight rows supply the comparison for yesterday. In the Seoul sample, yesterday at 06:00 showed 2.7°C against 0.4°C the day before. Today at 06:00 showed 6.0°C against yesterday’s 2.7°C. Tomorrow compares with today. Only the [temperature line](../../ios/Core/Sources/TWDomain/Chart/HourlyChart.swift) reaches back that extra day. The wind and humidity rows start with yesterday.

The 48 coordinate responses captured on 2026-12-14 KST each contained 41 points, leaving 33 visible positions from yesterday at local midnight through the end of the day after tomorrow. The [daily chart](../../ios/Core/Sources/TWDomain/Chart/DailyChart.swift) had a longer history. The three Korean KMA samples spanned days −7 through +9, and the 45 Visual Crossing samples spanned −2 through +7. Only the Korean samples included an `airInfoList` station series. A current air value can exist independently. These ranges describe this sample and may change with provider coverage.

A past probability does not establish measured rainfall. [Domestic history](../../server/lib/history/policy.js) can fill missing fields from observations. Preserve the distinction between missing and zero. A historical daily total does not supply the hourly sequence that produced it.

## What gets the reader's attention

[iOS](../../ios/Core/Sources/TWDomain/Forecast/ForecastScope.swift) and [Android](../../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/forecast/ForecastScope.kt) select a summary based on its origin and date. Line wrapping in a translation does not create another priority.

| Path | First visible message | Following message |
| --- | --- | --- |
| General | [The server](../../server/controllers/controllerTown24h.js) can combine up to two ranked weather facts in `summaryWeather`. When absent, the app can fall back to `summary` only if the date marker is absent. | Show `summaryAir` when present. |
| Korean KMA with a nonempty `summary` and a valid `summaryForDate` for today in Seoul | Show the combined `summary`. [Server ranking](../../server/lib/solarTerms/summary.js) selects up to two distinct topics, including eligible air or active warning information. | Suppress the separate air line. Never reuse an expired dated summary as the fallback. |
| [Web header](../../web/src/Weather.tsx) without that valid combined summary | Show change since yesterday and today's range. | Check web air content separately. |

Earlier review builds promoted up to two regional items independently of the server summary. The #3464 presentation uses one selected set of forecast messages for Hourly and Daily. The hourly plot remains visible through metric disclosures. Accessible time and date choices reach the same detail as chart actions. Daily shows a comparison for yesterday, today and tomorrow, with missing data called out and an on-demand view for other dates.

The hourly detail uses the viewed city's clock. Exact readings at a repeated local hour carry distinct UTC offsets. Native details can look up earlier rows already preserved in the historical chart series while regional metrics still use their forecast window. Same-hour comparisons use matching readings from consecutive civil dates.

## Regional presentation correction for #3563

WebApp and native clients consume the same B forecast selection through presentation adapters. An independently authorized warning can open before the first weather response. A stored preview cannot supply live evidence. Same-scope weather failure keeps an eligible independent bulletin on its original clock, while compatibility prose that depends on the failed weather is suppressed through retry.

Hourly offers a dated reading for each supported instant and keeps the temperature plot when wind and humidity are expanded. Daily keeps a three-day comparison and opens a detail for the chosen civil date. Each populated forecast section or native page provides a compact Air action. The full Air details retain source, basis and supported separate measurements. This changes consumption and rendering within clients while retaining the existing request routes and field contracts.

## What travels with a forecast fact

Keep the place or warning footprint, phenomenon, observation or forecast status, local instant or interval, publication time, source, measurement scale, units and any detail action together. A translated label loses most of this context. An interval amount and a point temperature can occupy adjacent positions without sharing a time basis.

| Content | Read as | Detail to preserve |
| --- | --- | --- |
| Sky and precipitation | Conditions over the preceding interval in Hourly, morning and afternoon in Daily | One icon when both halves agree. Keep probability, accumulated amount, and their periods separate. |
| Air temperature and feels-like | A point on the chart or the current observation | A forecast with the largest air/feels-like difference is not necessarily the coldest point. Keep date and local hour. |
| Wind and humidity | Direction, sustained speed and relative humidity at a time | Distinguish peak gusts and their interval. A wind advisory applies to an area for a duration. |
| Air | A particular pollutant or index at a station or model location | A station observation, a forecast issue and a validity slot can have three different clocks. |
| Daily context | A local day, sometimes a shorter window within it | UV peak and exposure window, pollen source, heat stress, sun times and available food safety advice. |
| Official bulletin | A time-limited event covering a particular area | Issuer, affected area, effective period, revisions, other active events and access to the original report. |

## Review cases and proposed checks

See [selected dated comparisons](../evidence/ux/forecast-review-2026-12-14/README.md) and the [consumer specification](../../specs/issue-3464.md). The table below preserves the observations that prompted the change.

Examples are observations from 2026-12-14 iOS hosted views using saved coordinate responses. They illustrate review scenarios. Current forecasts and actual user behavior may differ. Use equivalent fixtures rather than expecting these values on another day.

| Case | Distinction to preserve | Proposed check |
| --- | --- | --- |
| Busan | The same strong-wind advisory appears twice. Area and access to the bulletin add value. | Announce the event once, retain area and access to all active warnings, and replace expired information. |
| Berlin and Recife | A decimal separator or language change can disguise a repeated current feels-like value. | Compare normalized facts before formatting. Preserve a single local rendering per summary. |
| Dallas | The current 35.2°F and the 28.2°F forecast have the same label. The regional item selects the largest absolute air/feels-like gap among current and next 12 hours, which need not be the coldest hour. | Identify the forecast hour and retain its relationship to the current reading. |
| Sydney | A daily UV grade and a protection window answer different questions. | Keep the time window and peak accessible from the related day or hours. |
| Madrid | The air message and the air action can look like competing assessments. | Keep the pollutant, basis, time and route to detail together. Distinguish an observation from a modeled forecast. |
| Seoul | A daily range may appear in the current summary, the chart and the list. | Retain day-to-day comparison and observed versus forecast amounts. Check whether the added row contributes a new answer. |

Compare place or affected area, phenomenon, observation or forecast provenance, validity interval, aggregation and units before deciding two reports refer to the same fact. Preserve distinct events, sources and actions. A numeric match alone cannot establish identity. Validate missing, stale and changed-city cases separately. Native screenshot review cannot establish assistive technology behavior or user findability.
