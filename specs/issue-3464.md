# Hourly and Daily information priorities

**Stage 3 proposal, pending AK review on 2026-12-15.** [Intent](../intent/issue-3464.md) · [Issue](https://github.com/WizardFactory/TodayWeather/issues/3464) · [City comparisons](../docs/evidence/ux/forecast-review-2026-12-14/README.md) · [Delivery plan](../plans/issue-3464.md)

## Scope and precedence

Apply the [two priorities](https://github.com/WizardFactory/TodayWeather/issues/2613#issuecomment-7026780963) to the WebApp in PWA and desktop modes, iOS and Android. The [current contract](issue-2613-regional-ux.md) explicitly calls for a separate warning banner and regional highlights. That explains why removing one duplicate at a time cannot resolve the issue.

After acceptance, revise MN-5 through MN-8 and section 5.2 where they specify placement, plus affected FC and SC expectations including SC-3. Preserve existing country eligibility, SI thresholds, source validity, warning expiry, native navigation and the unrelated advertising strip. The [regional fixtures](regional-ux-2613.golden.json) describe regional eligibility. They do not by themselves determine the final two messages. Until approval, the existing contract stands.

## Required results from #3464

| ID | Reader-visible result | Acceptance example |
| --- | --- | --- |
| S1 | At most two ordered messages below current temperature and sky. Same facts and order across both tabs at the same place and instant. No additional highlight strip or empty placeholder. | With zero, one and three eligible messages, count zero, one and two. Wrap long text within its message and preserve reading order at larger sizes. |
| S2 | Merge matching facts before ranking. Group related facts when they jointly answer one question. Keep added context, source and action. | Berlin −4.9°C and −4,9°C appear once. Recife changes language without creating another reading. Equal temperatures at two different times do not establish a match. |
| S3 | A selected official warning opens details. Other active events remain reachable. Recompute on updates and expiry. | Busan has one strong-wind advisory with its area. Add a distinct event and open both. Expire one, then the other. The next eligible message moves up without a reload. |
| S4 | Retain relevant details when a summary candidate loses. Distinguish time, period, forecast and observation. | Show the Sydney UV protection window with peak, and label Dallas 28.2°F with tomorrow at 06:00 wherever shown. Keep peak gusts distinct from sustained wind. |
| S5 | Preserve the existing fallback when regional information is unavailable. Keep ranking stable across formatting changes. | Verify unmarked and expired Korean summaries, older server responses, a missing station, a city change during a fetch, unit changes, long translations and enlarged text. |

## Recommended selection for review

1. Start from the [existing selection](../docs/architecture/forecast-information.md#what-gets-the-readers-attention). Collect eligible regional facts **before** the current regional top-two cut. Otherwise two repeated topics can hide the next eligible candidate. Keep the viewed-city profile as a tie-breaker within the same class, then use existing source order and a stable fact identifier.
2. Reject expired, invalid, unsupported and wrong-place items. Match events by issuer, identity or revision lineage, affected area and validity. For measurements compare phenomenon, geographic scope, observation versus forecast, time or period, aggregation, index scale and canonical units at the source precision. Different wording, source or formatting alone does not create a second fact. Preserve genuine conflicts in detail with provenance. Never deduplicate by matching a translated substring or rounded number alone.
3. Choose in the order below. One selected event family uses one position. A higher entry displaces the lowest selected message to its appropriate detail. Keep the existing local-day checks for Korean summaries and solar terms. Reserve no vacant positions.
4. Localize and format after ranking. Keep the city's local day and time, including midnight changes. A tap target has a visible cue, an accessible name, and a specific destination. Static text has no disclosure indicator. Re-evaluate on place, payload, alert, validity boundary or local day change. Discard late results from earlier places. A failed warning refresh cannot extend an expired warning.

| Proposed order | What can take the next position | When it leaves the header |
| --- | --- | --- |
| 1 | Active official warnings for this location. Use one lead with area and an additional count when needed. Preserve the upstream event ordering. | Keep active events in the list. Remove expired events from the active count. |
| 2 | Elevated **current** air risk, ongoing precipitation or a relevant UV exposure window today, in that order. Pair related amount and condition, or UV interval and peak. | Use pollutant details, the precipitation interval or today's UV timeline. Avoid a past daylight window at night. |
| 3 | Leading weather fact from the existing ranking, including a meaningful current feels-like value or change since yesterday. | Keep the current observation, historical comparison and daily range accessible. |
| 4 | A time-specific regional forecast under the country rules, then remaining useful ranked weather facts and optional air. A future feels-like reading with the same displayed value as now stays in detail unless its time adds a distinct decision. When no distinct reading displaces the existing Korean range, retain the range. Prefer a distinct subject. | Keep the selected hour or day, sources, scales, and validity on the appropriate detail view. |

**Open exception.** In Dallas the US profile puts feels-like ahead of gusts. The mock permits the current reading and a distinct forecast chosen by the largest absolute temperature gap in the next 12 hours to occupy both positions when the latter has a clear date and time. It is not a forecast minimum. An alternative keeps future feels-like in Hourly detail and uses the next distinct subject. AK chooses at review.

## Where supporting information goes

- **Hourly proposal.** Put the chart immediately after the summary. Preserve the eight-step previous-day comparison on the regular native grid, sky and precipitation intervals, and the wind/humidity expander. Place metric controls below the chart. Keep the selected time in view while supplemental gust, WBGT, feels-like, UV, air or pollen information opens. Do not silently replace a three-hour point with an hourly maximum.
- **Daily proposal.** Keep the comparative bars, current marker, available air forecast and yesterday/today/tomorrow comparison. Open precipitation basis, UV, pollen and warning details from the matching date using an accessible alternative to tapping the chart. Remove the intervening repeated range list only when this path exists. Historical precipitation amounts remain distinguishable from probability and missing data.
- **Compatibility.** A valid current Korean combined summary suppresses the separate air line. An unmarked missing weather summary can use the legacy summary. Never reuse an expired dated fallback. Preserve Web's existing change/range fallback when regional inputs are absent. Keep the weather and air API contracts, caches and request cadence compatible.

## Data decision before implementation

In [all 48 samples](../docs/evidence/ux/forecast-review-2026-12-14/README.md#what-the-api-preserves), the summary fields contain precomposed strings without stable fact identities. The mock uses editorial examples and cannot prove that a client can reconstruct those facts. Before coding, verify coverage of structured inputs across KMA and overseas responses. Prefer existing fields when sufficient. If identities are missing, propose additive, optional ranked fact metadata in server1 while retaining legacy strings and old-client behavior. This would require a separate contract review. Never recover semantics by parsing translations. With opaque legacy text and no reliable match, retain the existing summary, avoid a competing strip, and keep warnings reachable through the existing list or an accessible entry in detail. Test this path with legacy payloads.

## AK decisions

Confirm or change (1) the priority order including warnings and elevated air, (2) the Dallas exception, (3) the chart-first Hourly placement and (4) the date-bound Daily detail. The last two extend the header work and can be deferred independently. Confirm the data strategy against real field coverage before implementation. No mock is a behavioral test or approval.
