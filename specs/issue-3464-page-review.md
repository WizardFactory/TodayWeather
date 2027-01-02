# How a reader gets from a headline to its evidence

**Stage 3 review · December 19, 2026.** Proposed scope for [#3464](issue-3464.md). The [delivery plan](../plans/issue-3464.md) owns sequencing. The current [#2613 contract](issue-2613-regional-ux.md#5-dynamic-hourly-and-daily-forecast-surfacing-fc-1fc-10) remains in force until AK reviews the changes. This brief addresses the journey below the two messages. The [country order](issue-3464-markets.md), [master review](issue-3464-master-delta.md) and existing server eligibility rules still apply.

## What the evidence changes

A reader leaving soon needs to know when conditions change. A reader choosing a day needs to compare equivalent values and inspect a date. A person returning from a bulletin or air detail needs the original city and time. These are task hypotheses. The study below tests them.

| Evidence | What it answers | What remains open |
| --- | --- | --- |
| December 15 three-way comparison | The second warning in Busan and the repeated range list in Seoul can be removed visually. | The first viewport cannot establish where displaced facts went. |
| December 16 [full-page replay](issue-3464.md#full-page-review-2026-12-16) | 96 candidate, 96 proposed and 18 expanded iOS screens. A shared chart and a comparison below it fit at standard size. | The three times, summary copy and expanded states were fixed. Selecting a time, finding a missing day, moving horizontally and returning were never demonstrated. |
| December 18–19 source review | Later master adds time-sensitive messages, date routes and search behavior. | Replaying the December 14 responses does not exercise a combined release or prove translation, provider coverage or comprehension. |

In the **December 16 mock**, 20 of 48 cities showed a timed gust in the two messages. Only Tokyo's peak appeared in the first three future chart times. Two others were later on the three-hour grid. **Seventeen were between grid points.** Simply scrolling that grid cannot find a 07:00 gust. These are properties of the saved examples, not traffic estimates. To repeat the comparison, match the earliest highest gust in the first 24 hourly detail records to the forecast city's clock at December 14 00:20 UTC. Keep only locations where the timed gust survived the mock's two-message cut. Compare the full date and hour against the first three future chart times, then all remaining chart times. Retain the time zone and absolute instant for production.

All 48 saved responses carried a probability on yesterday's daily record, 21 above zero. It may be useful as an archived prediction. None of those percentages proves how much fell. The [native day cells](../ios/Core/Sources/TWDomain/Forecast/ForecastPage.swift#L553-L585) can include yesterday's probability and test wind and humidity by truthiness. Include valid zero and unknown as distinct test inputs.

### Findings to resolve

| ID | What was difficult in the December 16 screens | Proposed check |
| --- | --- | --- |
| F1 | A time in the summary was usually absent from the three visible hours. | T2. Try the high gust between two points. Keep the event reachable even when it loses a summary spot. |
| F2 | The same probability row spanned history and forecasts in Seoul. | T4. Ask for the amount and its evidence. An earlier forecast cannot supply a measurement. |
| F3 | Berlin hid the air clock when collapsed. Dallas Daily had no apparent air entry. | T6 and T10. Locate the reference time and source, then reach the pollutant without a fourth tab. |
| F4 | An arrow in Busan did not name the rows it would open. | T2 and T10. Try a label naming wind, gust and humidity when present. Ask where to find them before opening. |
| F5 | Expanded Seoul detail ended with six headings for Dec 18–23 without supporting facts. | T4 and T8. Open one supported day. When a requested detail is missing, name the day and missing fact, and keep navigation. |
| F6 | Montréal showed 24 and 24.1 mm in two views of the same prediction. | T5. Agree on the source statistic and precision. Apply them across entry, detail, spoken label and share. |

## Proposed same-city air review matrix · December 28

Freeze city, instant, units, language and provider scope across both tabs. Keep air in a stable place after the Hourly chart and wind expansion and after the Daily three-day comparison. Vary density and emphasis with valid evidence. Use one detail route and no extra summary strip. This is a proposal pending AK review.

| Input | Review expectation |
| --- | --- |
| Normal current | Show a compact line with current value, source, scale and reference time. Make details accessible on demand. |
| Poor current | Make eligible current deterioration available to the existing summary order and retain the same detail place. |
| Future worsening | Show only supported forecast instants and issue time. Claim onset only with the required comparable consecutive evidence. |
| Current only | Label current separately from selected daily facts. Do not manufacture an outlook. |
| Unavailable, expired or missing | Omit an empty section in ordinary browsing. Direct entry explains missing data and retains the requested metric. Never imply safe air. |
| Concurrent alert | Preserve alert priority and its action. Air remains reachable without a second banner. |
| Past days | Show dated observations where available and gaps otherwise. Never substitute current air or forecast for history. |

Check station or model, location, pollutant, scale and direction, observation or forecast status, reference and valid times, and expiry before comparing. A provider label does not prove the index scale. Keep the existing national tie order without new air weighting. For the existing proposal, use the fourth Air tab for the KR device region and in-place detail for non-KR device regions. Test return to the originating city, tab, selected time and scroll position in both paths. Compare alternatives and accessible paths before acceptance.

The Madrid saved-response control used Web regional selection only. At 00:20 UTC on December 14, 2026, Google source with `airnow` scale and AQI 122 yielded no regional keys. Changing only the source label in memory produced `aqi`. This does not establish a native parity result, all summary paths or forecast availability. Compare actual platform behavior later using the same input. See [Web selection](../web/src/regional-weather.ts) and [world response assembly](../server/controllers/worldWeather/controllerWorldWeather.js).

## Content and navigation model

Both tabs start with city, current temperature and sky, and **zero to two messages** in the same order. Visual wrapping leaves priorities unchanged. One registered fact can appear as a brief answer and as a contextual comparison. It cannot take two summary positions. No extra warning strip, rank badges or empty spacer. Keep the [three response paths](issue-3464.md#one-selection-per-place-and-instant). A valid Korean pair keeps its exact wording, lead actions and expiry. Never add a district by rewriting that text. Open the matching area, issuer, validity and other active warnings from the warning action.

| Level and purpose | Hourly, in reading order | Daily, in reading order |
| --- | --- | --- |
| Global | Saved places, Hourly, Daily and the Air tab where enabled. Search starts from the current tab. | Same navigation. Preserve entry from a selected regional date, widget or notification. |
| Main comparison | H1 · Time, sky, probability and amount by period, temperature and its prior-day line, current marker, legend outside plot. | D1 · Weekday and date, day or night sky as supplied, probability or actual amount as appropriate, daily low–high bar, current marker on today. |
| Local exploration | H2 · Named wind and humidity expansion on H1. H3 · Linked time detail for the selected instant and neighboring readings. | D2 · Yesterday, today and tomorrow with shared row labels. D3 · One date in a dialog opened from a chart column or the date picker. Compare inline expansion as a separate variant. |
| Independent air clock | A · Compact current air with source and valid time plus available hourly outlook. | A · Available daily outlook. When only current data exist, name it as current and keep it outside the selected day's facts. |
| Supporting detail | H4 · Current conditions with observation or model time, same-hour change, visibility, pressure, humidity, wind, apparent temperature and recent amounts. Today's daylight and date-bound indices follow. | Within D3 · Precipitation basis, daily UV and pollen, daylight, food safety and intersecting bulletins when verified. An exact hourly value is reached through the matching day. |
| Source and utilities | Attribution, applicable agency portal, and existing utility notices. Keep menu, settings and sharing available. | Same. The agency portal never asserts an active warning. |

Tab switches, time or date selection, and opening a detail are distinct actions. Panning changes the visible range only. Hourly selection updates the time detail. Daily selection opens the dated facts and preserves the three comparison columns. Neither changes the current header. Return restores the viewed place, active tab, selected instant or date, expanded sections, scroll position and focus where still valid. On city change drop stale data, selection and old navigation targets. On refresh keep a valid selection by identity, otherwise state that the time expired and offer the nearest supported choice. Keep yesterday's date fixed if still selected across local midnight. Relabel its day role and recompute the comparison. Give the same transitions to keyboard and assistive actions. No new request solely to switch a metric that is already loaded.

## Seven placement decisions

| Question | Keep and why | Change and how to tell it worked |
| --- | --- | --- |
| Q1 · Another metric selector? | Keep H1 in view so comparing times requires no memory of a vanished curve. | Trial one labelled expansion, `바람·습도 보기`, with gusts named when present. Remove chart-replacing pills only after H2, H3, D3 and A cover every previously reachable series. A static badge never impersonates a button. |
| Q2 · Gusts versus wind? | Direction, sustained speed and humidity belong on their original axis. | Show gusts beside wind with their own valid time. For a peak between ticks, mark its actual position and provide a named time in the wind detail list. A dated shortcut opens the exact record. Never give a 07:00 event the 06:00 or 09:00 label. |
| Q3 · Apparent temperature? | Preserve the two temperature lines and the distinction between current and selected values. | Pair temperature and apparent temperature of the same instant in H3. Avoid a third overlaid line. Use previous and next controls and a time picker. Preserve each supported value when one is missing. |
| Q4 · Probability and amount? | A reader asks both how likely and how much. Preserve each when supplied. | Give each statistic its period, unit and evidence type. Name rain and snow separately. Expose point and period in accessible text. Do not infer onset, duration or rate from an amount. |
| Q5 · UV, WBGT and pollen? | UV exposure windows and heat stress vary by hour. Pollen is dated in the available feeds. | H3 shows timed UV and WBGT when supplied. D3 owns the daily UV peak and dated pollen with species, scale, date basis and attribution. Today's H4 link goes to the same fact. Never copy a daily high into each hour. |
| Q6 · Why have Air as well? | Both forecast pages must answer whether and when air changes. | A keeps a compact answer and its clock visible. Open the detailed station or model, pollutant, scale and time series via the fourth tab or a sheet. Three-tab readers must have a direct path even when air loses the summary. |
| Q7 · Past dates? | Keep the matching date, recorded temperatures, humidity, wind and supported amounts. | Put verified measurements in the past column. Label archived or modeled values by origin. Keep unknowns distinct. Never use yesterday's probability for a measured amount or today's warning for a past date. |

## Conditions for replacing a view

- **H1–H3.** The first detail defaults to the next valid forecast point, explicitly dated. Allow selection from either the chart or a chronological list of available times. Previous and next move through valid instants, including off-grid records. A partial record shows only supported metrics with its timestamp. A typed summary shortcut can select the matching time when the response owner supports it. A non-actionable summary must still have a visible route through the labelled section. Do not create actions from prose. Let readers return to now. A comparison line uses the same local hour on the previous calendar date, including the day before yesterday for yesterday's curve. Omit unmatched points and break discontinuities. Handle repeated hours by offset and never synthesize a skipped hour.
- **D1–D3.** Keep the three comparison dates fixed to the city calendar. Select a chart date or use `날짜 선택`. Open one dated detail with the city, local date, observation or forecast basis and an accessible heading. Move focus into the dialog. Provide previous and next supported dates, explicit Close, platform Back or Escape and a safe dismissal. Keep modal focus inside. On dismissal restore the original trigger, viewport and chart position. Preserve the last viewed date as the selection when still valid. On days outside the three columns, do not silently shift the comparison. Show explicit unavailable information for a requested missing day. Skip empty sections and avoid lists of dates with no facts. If three columns do not fit, stack three named dates in reading order, retaining labels, units and tomorrow. Preserve the exact low and high with an accessible chart readout before dropping duplicate bars. Offer a path to Hourly only for a covered date. Do not extrapolate a daily total into hours.
- **A.** Keep valid time, source and observed versus modeled status visible before expansion. A future slot has a separate issue and valid time. If the source provides only a reference time, say so. Keep a station's clock independent from the current weather observation. A selected historical date gets no current-air substitution. No data means no invented index. A deep link with missing data retains the requested metric and an explanation.
- **Stable identities.** Key a value by place or footprint, metric, source, evidence type, local date or absolute instant, interval, statistic, scale and unit. Never join rows on translated labels. Compare in the canonical unit before formatting. Choose one precision and conversion path for the same statistic across summary, chart detail, table, accessibility and share. A rounded graphic may use a compact tick if the exact labelled detail is reachable.
- **Access.** Support large text, high contrast, noncolor cues, forward and reverse focus order, and a list equivalent for chart selection. Follow FC-10 target sizes and supported modes. Use the same information destinations on Web desktop and PWA, iOS and Android. Preserve the existing [Web time comparison](../packages/weather-core/src/charts.ts), [iOS blocks](../ios/TodayWeather/Weather/WeatherPageView.swift) and [Android forecast navigation](../android/app/src/main/java/net/wizardfactory/todayweather/ui/forecast/WeatherTab.kt) until their replacements are verified.

## Two interactions to review first

These are focused, Korean-language examples using the same captured instant in each city's local clock. The controls compare ideas. The grid-only control is a deliberately simplified alternative, not a replay of the shipping app. The initial selections are walkthrough starting points, not new default dates or hours. A production design must still handle the entire window, provider attribution, long labels, unsupported times and the remaining H4 and A sections.

**Dallas, December 13 at 18:20.** Show the same two illustrative messages in both variants, assuming the forecast rain qualifies. Start the comparison at 06:00 on December 14. The grid-only next control goes to 09:00. In the proposal a short marker at one third of the 06:00–09:00 interval names the 07:00 gust. The marker, wind expansion, time picker and Next all reach that instant. Keep the chart scale and the previous day's line fixed. Show the peak once in the selected detail. The marker then names the event. Do not add another message to the current summary.

| Local time | Temperature and apparent | Wind | Gust | Meaning |
| --- | --- | --- | --- | --- |
| 06:00 | 38°F and 28.2°F using the Celsius field | 18.3 mph | 35.4 mph | Both sources cover the instant. |
| 07:00 | No sample | No sample | 35.9 mph | The hourly record also supplies UV and WBGT. Offer 06:00 and 09:00 temperatures under their own labels. |
| 09:00 | 40.8°F and 31.8°F using the Celsius field | 18.5 mph | 35.3 mph | The next temperature sample is separate from the next hourly detail. |

For several nearby peaks, label only the strongest within the visible interval. Break ties by earliest instant. Preserve every supported time in the ordered list. Reserve the marker for qualifying signals. Use a dedicated time list if labels collide. An old or unsupported signal cannot become a zero. Validate the threshold and window before production.

**Seoul, December 14 at 09:20.** Keep the summary and yesterday, today and tomorrow in place. Select December 16 to open a dialog with morning and afternoon sky, extremes, rain probability 60%, roughly 6 mm for the day, wind, humidity, UV and daylight. Advance to December 17. Probability is still 60% but the amount is unavailable. On December 13 the [hourly observation summary](../server/controllers/controllerTown.js#L5620-L5651) supplies `rn1 = 0` with 24 observed hours and no reported gaps. Use that separate evidence to display 0 mm. The 30% field on the past record does not establish an observed amount or by itself establish a forecast issue time. Without coverage evidence leave an explicit gap.

**January 1, 2027 decision.** Use a dialog for the C implementation. The trial proposed a dialog first for keeping the base page short and returning to the original chart position. Its cost is hiding the comparison while the dialog is open. Inline lets users view the comparison and detail together, at the cost of scrolling. In a 426 CSS pixel wide illustration the panel measured about 703 px closed and 1,190 px with the same December 16 detail inline. These dimensions describe only the illustration. Compare time to check two dates, mistaken date changes and successful return before preferring a layout across screen sizes. Test large text and a missing middle date in both. Keep a larger or full-screen dialog when space is limited, with an always reachable close action. Verify a direct date entry without an invoking chart button has a logical fallback focus target.

## Evidence checks and path tests

Give participants only the prompt in the second column. Record what they choose before helping. The route is a hypothesis. Keep first choice, taps, horizontal and vertical scrolls, wrong turns, answer, return destination and confidence separate. Count from the named starting page. Test direct visibility or one or two deliberate actions for the primary answer. More actions require an explicit rationale. Never convert a path count into a claim about human success.

| ID and start | Prompt | Expected evidence or safe failure |
| --- | --- | --- |
| T1 · Busan, either tab | Which district is covered and when does the advisory end? | One warning action opens the district, available validity and all active events. Missing end stays unknown. Dismiss back to the same view. Recheck after expiry. |
| T2 · Dallas, Hourly | How cold will it feel at 06:00 tomorrow and when is the strongest gust? | H3 finds 06:00 and H2 or H3 finds 07:00 at 35.9 mph. The original regional reading converts −2.1°C to 28.2°F while the source display field is 28.3°F. Agree a common source before signing off. Avoid making 07:00 a temperature sample. |
| T3 · Seoul, Hourly | Yesterday at 06:00, which two days are compared? | H1 compares Dec 13 with Dec 12, 2.7°C with 0.4°C before display rounding. Today's equivalent is 6.0°C against 2.7°C. Wind and humidity do not extend the earlier curve. |
| T4 · Seoul, Daily | What was yesterday's humidity? Can you tell how much rain fell? | D2 shows 68%. Open Dec 13 for the separate observed 0 mm. Yesterday's 30% cannot answer the second question. From Dec 16 move to Dec 17, then close and return to the original position. D3 must distinguish verified zero, trace, missing, forecast and observation. Test a missing middle date without shifting labels. |
| T5 · Montréal, Daily | What is forecast for Dec 14 and what is the amount? | D2 and D3 agree on 100% and 24.1 mm using French Canadian formatting. Keep day 14 even if the device is already on another date. |
| T6 · Berlin, both tabs | How recent is the air value and who supplied it? | A exposes Google and 01:00 local in the stored sample. Avoid calling this station observation time. Open a pollutant and return on three-tab and four-tab devices. |
| T7 · Sydney and Recife, Hourly | Is any of today's high UV period still ahead? | Sydney shows the remaining noon–19:00 interval with peak 9, assuming valid inputs. Recife after sunset retains the daily peak only in dated detail. Check weather and UV as independent facts. |
| T8 · Tokyo and Berlin, both tabs | Where would you check heat stress and tomorrow's pollen? | H3 keeps WBGT separate from feels. D3 preserves the relevant CAMS local date or Google UTC date. Use explicit pollen fixtures, never an invented value in a captured city. |
| T9 · Madrid then London, Daily | Does the warning apply after you change location? | Never show a late Madrid answer in London. Test unsupported, failed and expired responses. Use the appropriate agency route, without implying an all-clear. |
| T10 · Singapore or unknown country | Where can you check wind and air without a fourth tab? | DEFAULT uses supported readings, no invented national link, no assumed pollen. A missing zone prevents relative-time claims. Test portal, menu and search behavior separately from country rank. |

Use [the country cases](issue-3464-master-delta.md#country-checks-for-the-combined-revision) to extend the ten tasks to every profile. Keep common places for each topic. Country-specific priority and evidence change the winners. They do not move a subject to a different tab.
