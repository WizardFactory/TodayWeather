# Forecast hierarchy review · 2026-12-14 inputs

[Information inventory](../../../architecture/forecast-information.md) · [Design under review](../../../../specs/issue-3464.md) · [Owner gate](../../../../plans/issue-3464.md)

## Selected screenshots

On December 15 we compared nine cities in both Hourly and Daily, using the same saved December 14 coordinate response per city. The table retains one representative tab per city. Only the first two image columns show existing behavior. The **mock** column contains fixed copy for owner review. Arrow affordances illustrate intended destinations without implementing taps or ranking. [Manifest](manifest.json) records dimensions and hashes for the original, unmodified PNGs and input identities.

| City and requested locale | Tab | Before #2613 | #3374 | Proposal | What to look for |
| --- | --- | --- | --- | --- | --- |
| 부산 · ko-KR | hourly | [baseline](busan-hourly-baseline.png) | [candidate](busan-hourly-candidate.png) | [mock](busan-hourly-mock.png) | F1 · Keep the affected area and the bulletin action once. |
| 서울 · ko-KR | daily | [baseline](seoul-daily-baseline.png) | [candidate](seoul-daily-candidate.png) | [mock](seoul-daily-mock.png) | F5 · Return to three-day detail without passing a second range list. |
| Berlin · de-DE | hourly | [baseline](berlin-hourly-baseline.png) | [candidate](berlin-hourly-candidate.png) | [mock](berlin-hourly-mock.png) | F1 · The decimal separator does not create another reading. |
| Dallas · en-US | hourly | [baseline](dallas-hourly-baseline.png) | [candidate](dallas-hourly-candidate.png) | [mock](dallas-hourly-mock.png) | F2 · Distinguish 35.2°F now from 28.2°F tomorrow at 06:00. |
| Sydney · en-AU | hourly | [baseline](sydney-hourly-baseline.png) | [candidate](sydney-hourly-candidate.png) | [mock](sydney-hourly-mock.png) | F4 · Preserve noon–19:00 at UV ≥3 and a peak of 9. |
| Madrid · es-ES | hourly | [baseline](madrid-hourly-baseline.png) | [candidate](madrid-hourly-candidate.png) | [mock](madrid-hourly-mock.png) | F4 · Link the Spanish air message to its evidence. |
| 東京 · ja-JP | hourly | [baseline](tokyo-hourly-baseline.png) | [candidate](tokyo-hourly-candidate.png) | [mock](tokyo-hourly-mock.png) | F3 · Keep the rain amount and place the gust at noon. |
| Montréal · fr-CA | hourly | [baseline](montreal-hourly-baseline.png) | [candidate](montreal-hourly-candidate.png) | [mock](montreal-hourly-mock.png) | F2 · Use the city’s local tomorrow, 19:00. |
| Recife · pt-BR | hourly | [baseline](recife-hourly-baseline.png) | [candidate](recife-hourly-candidate.png) | [mock](recife-hourly-mock.png) | F1 · Show one current 31.2°C reading in Portuguese. |

## Method and boundaries

- **Baseline.** [master e70fe43e7](https://github.com/WizardFactory/TodayWeather/tree/e70fe43e7df2e52f224fffcbc08f66684e964afb), rendered on December 15 in an isolated source export. Injected the December 14, 09:20 KST replay time at both tab-open and refresh checks and the expiry wait. This keeps the Korean summary valid without changing the saved payload. Existing localization fallbacks remain visible.
- **Candidate.** [Integration 2630b4f46](https://github.com/WizardFactory/TodayWeather/tree/2630b4f46a168fab634737b041b0255f9eafd301), captured on December 14. The new regional list appears before the chart in Hourly. On Daily it adds highlights before the chart and date rows after it.
- **Mock.** A separate export of the same integration revision with a fixed summary refresh time and illustrative text independent of the date check. Fixed illustrative copy replaces the summary. The chart precedes the metric selector, with no separate strip or extended date rows. Existing chart and navigation styles remain in place. Mock copy is an editorial proposal, not output from a new locale catalog. Only the visible state is evaluated.
- **Capture procedure.** iOS 27.2 simulator, light theme, hosted 393 × 852 pt view. Inject the saved, localized coordinate body through the test HTTP double, set the saved place and preferred language and use regional default units. Return 404 for other requests, including the separate warning endpoint. Wait for forecast content, capture Hourly, then tap Daily and capture that tab. Busan uses domestic warning data. The replay does not exercise live bulletin retrieval, device services, translation delivery, expiry or interaction recovery.
- **Verification.** The local capture-only extensions ran with `xcodebuild -project TodayWeather.xcodeproj -scheme TodayWeather -destination 'platform=iOS Simulator,id=<simulator>' CODE_SIGNING_ALLOWED=NO "-only-testing:TodayWeatherTests/HostedShellTests/AirLiveTests/stageThreeReview()" test`. The original candidate run used `RegionalWeatherTests/cityReview()`. These temporary methods and raw coordinate bodies are not in Git. Staging a new run requires equivalent fixture injection. The hashes support attribution, not reconstruction of a historical provider response from a fresh request.
- **Limitations.** A full-city screen audit and testing with users remain separate. The chart legend can cover temperature points in some languages and some three-day rows extend beyond the viewport. Neither condition is fixed by this mock. The requested locale and the actual text sometimes differ, especially with older language support and server fallback.

## Design findings from the candidate

Information Architecture mapped the question, time basis, primary answer and route to detail. Impeccable's native assessment used iOS screenshots and source inspection. Its 23/40 rating is an individual design judgment, not a release threshold or a measured success rate. Scores in heuristic order were 2, 2, 3, 2, 2, 2, 3, 2, 3 and 2. No web detector, assistive technology study or independent user study contributed to that score.

| ID | Priority | Observation | How to check an improvement |
| --- | --- | --- | --- |
| F1 | P1 | Two selectors emphasize one fact twice. | Read one advisory and open affected areas. Change language and temperature units without duplicating the reading. |
| F2 | P1 | Two apparent temperatures lack an explicit distinction in time. | Identify the current value and local forecast hour without guessing. |
| F3 | P2 | Switching to a metric list removes the temperature comparison. | Compare humidity, gust and temperature without losing the selected hour. |
| F4 | P2 | Passive labels and controls look similar. | Identify an actionable air or warning message by sight and with a screen reader. |
| F5 | P2 | An additional list precedes the familiar three-day comparison. | Reach yesterday and tomorrow without traversing every forecast date. |

The original 48 saved responses included three KMA and 45 Visual Crossing locations. All had 41 three-hour points, with the previous-day comparison consuming eight leading points. This sample does not establish future coverage. Read the [inventory](../../../architecture/forecast-information.md) for date ranges, observation clocks and platform differences.


## What the API preserves

All 48 responses had string-valued `summary`, `summaryWeather` and `summaryAir` on the current row. Only the three domestic responses had `summaryForDate`, also a string. The sample used KMA `current` and the last VC `thisTime` row. This does not make the optional air string mandatory.

The [domestic producer](../../../../server/controllers/controllerTown24h.js) assigns the formatted fields. The [Korean selector](../../../../server/lib/solarTerms/summary.js) compares topic identifiers internally and finally joins the selected strings. The [overseas producer](../../../../server/controllers/worldWeather/controller.ww.units.js) calls the shared formatters. These fields alone cannot identify the selected facts or which warning revision they describe. Individual readings remain available outside the prose. For example, both the current Seoul apparent temperature and its noon forecast were 4°C. Matching a number without a time would discard that distinction.
