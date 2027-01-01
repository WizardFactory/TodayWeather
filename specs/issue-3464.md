# Hourly and Daily information priorities

**Stage 3 design, with C implementation authorized January 1, 2027.** [Intent](../intent/issue-3464.md) · [Issue](https://github.com/WizardFactory/TodayWeather/issues/3464) · [21 countries and DEFAULT](issue-3464-markets.md) · [Master review and country checks](issue-3464-master-delta.md) · [Earlier city comparisons](../docs/evidence/ux/forecast-review-2026-12-14/README.md) · [Delivery plan](../plans/issue-3464.md)

[December 19 full-page decisions and T1–T10](issue-3464-page-review.md) · [Stage 3 review sequence](../plans/issue-3464.md#stage-3-review-sequence--december-19)

## Scope and precedence

See the [accepted B selection and evidence contract](issue-3464-selection.md) for the dated timing decision, source limits and the C handoff.

Apply the [two priorities](https://github.com/WizardFactory/TodayWeather/issues/2613#issuecomment-7026780963) to the WebApp in PWA and desktop modes, iOS and Android. The [current contract](issue-2613-regional-ux.md) explicitly calls for a separate warning banner and regional highlights. That explains why removing one duplicate at a time cannot resolve the issue.

After acceptance, revise MN-5 through MN-8 and section 5.2 where they specify placement, plus affected FC and SC expectations including SC-3. Preserve country eligibility, SI thresholds, source validity, warning expiry, native navigation and the unrelated advertising strip. Review the extra time-evidence requirements for UV and overnight lows below. The [regional fixtures](regional-ux-2613.golden.json) describe regional eligibility. They do not by themselves determine the final two messages. Until approval, the existing contract stands.

## Required results from #3464

| ID | Reader-visible result | Acceptance example |
| --- | --- | --- |
| S1 | At most two ordered messages below current temperature and sky. Same facts and order across both tabs at the same place and instant. No additional highlight strip or empty placeholder. | With zero, one and three independent eligible messages including fallbacks, count zero, one and two. Wrap long text within its message and preserve reading order at larger sizes. |
| S2 | Merge matching facts before ranking. Group related facts when they jointly answer one question. Keep added context, source and action. | Berlin −4.9°C and −4,9°C appear once. Recife changes language without creating another reading. Equal temperatures at two different times do not establish a match. |
| S3 | A selected official warning opens details. Other active events remain reachable. Recompute on updates and expiry. | Busan has one strong-wind advisory with its area. Add a distinct event and open both. Expire one, then the other. The next eligible message moves up without a reload. |
| S4 | Retain relevant details when a summary candidate loses. Distinguish time, period, forecast and observation. | Show the Sydney UV protection window with peak, and label the original Dallas 28.2°F with tomorrow at 06:00 wherever shown. Keep peak gusts distinct from sustained wind. |
| S5 | Preserve the existing fallback when regional information is unavailable. Keep ranking stable across formatting changes. | Verify unmarked and expired Korean summaries, older server responses, a missing station, a city change during a fetch, unit changes, long translations and enlarged text. |

## What master already decides

[#3480](https://github.com/WizardFactory/TodayWeather/pull/3480) records the server1 0.9.1 release. The underlying changes include [server ranking](https://github.com/WizardFactory/TodayWeather/pull/3471), [native presentation](https://github.com/WizardFactory/TodayWeather/pull/3472), [Web](https://github.com/WizardFactory/TodayWeather/pull/3474) and [precipitation timing](https://github.com/WizardFactory/TodayWeather/pull/3479). Use the [contract at 85b6c7ef1](https://github.com/WizardFactory/TodayWeather/blob/85b6c7ef1bbbef05ef7b61f794710eaae46b085d/docs/architecture/mobile-api.md#korean-ranked-forecast-rows-and-annual-solar-terms) and its [selector](https://github.com/WizardFactory/TodayWeather/blob/85b6c7ef1bbbef05ef7b61f794710eaae46b085d/server/lib/kmaRankedSummary.js#L261-L442) as the historical baseline. Apply the [December 18 changes through 8f7cb5f69](issue-3464-master-delta.md#what-to-preserve-from-master) on top. This is a source review. Production rollout is unverified.

Korean-language v000903 KMA requests need a resolved domestic coordinate or mapped town, a current record and list, and today's KST observation aged 0 to under 180 minutes. Other locales, older versions, the nation endpoint and overseas responses cannot rely on these optional fields.

| Rank | Eligible Korean evidence | Consequence |
| --- | --- | --- |
| 9 | Active matched warning, highest level then weather code | Lead plus count of additional distinct hazards. Suppress covered topics such as land wind during a typhoon. Keep independent marine hazards or rain timing eligible. |
| 7 | Severe air, dangerous observed weather or thermal extremes | AirKorea/WHO grade 4, AirNow/AQICN grade 5–6. Prefer a specific pollutant on a tie. Apparent ≥33°C or ≤−10°C, otherwise actual ≥33°C or ≤−12°C. |
| 6 | Other qualifying poor air | AirKorea/WHO grade 3, AirNow/AQICN grade 4. |
| 5 | Current precipitation or supported change | State the phenomenon and useful timing together. |
| 4.5 | Verified severe hourly air onset | Below precipitation, above ordinary wind and UV. |
| 4 | Visibility, apparent gap ≥3°C, wind ≥9 m/s (very strong ≥14), high discomfort or eligible dry daylight UV ≥6 | Use the server's own freshness, daylight and input checks. |
| 3.5 | Verified bad hourly air onset | Above a comparison. Keep current and matching deterioration together when supported. |
| 3 | Absolute change from yesterday ≥3°C or daily spread ≥12°C | Avoid a second lead for the same temperature family. |
| 2, 1 | Featured, then spare Korean solar term | Require confirmed warning coverage and a matching KST date. |

Equal scores use Korean seasonal weighting then insertion order. Keep that calendar logic scoped to this selector. Discard repeated IDs, text and families. With no event, use supported observed conditions or comparison with sky where available. With a vacant position, use today's complete high then low. The server can add short context such as apparent temperature with a heat warning or yesterday's change to a compatible row within its 20-character composition limit. A range, count or compound message already uses that space. A row's metadata identifies only its lead. Preserve both server strings intact. After composition a compatible night forecast can replace a range or vacant second position. Honor the shortened expiry.

For Korean precipitation use the [timing selector](https://github.com/WizardFactory/TodayWeather/blob/85b6c7ef1bbbef05ef7b61f794710eaae46b085d/server/lib/kmaPrecipitationSummary.js). Adjacent PTY slots from one shortest issue under three hours old can support precise timing. One dry slot with a same-family return is a pause, two establish a break, three or more wet/dry transitions indicate intermittent conditions. Gaps break continuity. Look through 22:00 KST with at least six hours, or through tomorrow 09:00 from 18:00. Short forecasts under six hours old can extend coverage coarsely. Probability and amount alone cannot establish a start or end time.

## One selection per place and instant

Use the same result for Hourly, Daily and the forecast portion of sharing. Current temperature and sky remain above it. No separate warning banner, regional chip row, duplicate summary or spacer. Choose **one** path per render.

1. **Ranked domestic response.** Honor `current.summary1st` and `summary2nd` with their respective `Meta` records. Require nonblank text and opaque place-scoped ID, a recognized kind and a valid shared half-open interval in integer Unix seconds. The ceiling is ten minutes, shortened by midnight, observation and fact deadlines. Reject a repeated text or ID or a mismatched interval on row two. A bad second leaves only the first. A bad first restores the existing domestic fallback. Never fill a vacant position from another selector. Only warning and air open their respective detail views. Keep extra #2613 facts in detail, including pollen. A future Korean promotion must happen upstream before composition.
2. **Structured selection.** For overseas locations and non-Korean UI in KR, use the next two tables when usable qualified regional or event data exist. One shared specification and common test vectors govern the web, Swift and Kotlin implementations. Server1 owns source validity and weather interpretation. Clients assemble existing typed weather and place-bound supplementary responses before the regional top-two cut. For KR in another language use validated KMA inputs and localized resources. Never translate opaque Korean prose on device. Keep localized warning detail and the original bulletin with its issuer and language where needed.
3. **Compatibility.** For a legacy Korean response, invalid first domestic row, or absent usable regional inputs, keep the platform's validated existing summary path. Retain `summaryWeather`, `summary` and optional `summaryAir` semantics. Check older `summaryForDate` when supplied and never revive an expired combined message. Preserve Web's comparison/range fallback. Keep an independent active warning reachable in the warning list even when the legacy header is opaque. When a structured selection applies, exclude opaque legacy prose entirely. Do not mix two owners, split on punctuation or infer identity from translated strings.

**Freshness and identity.** Match the location, request generation, provider scope, language, units and validity before admitting a response. Match warning revisions by issuer, event lineage, area and interval. For readings compare phenomenon, scope, observation versus forecast, time span, statistic, scale and canonical value at source precision. Merge equivalent reports and retain their provenance. Preserve conflicting readings in detail. Then group related topics before selecting two. A heat warning covers apparent heat and overnight heat, a wind warning covers its gusts. Keep all active warnings discoverable even if classified together. Recompute on arrival, update, place or preference change, expiration, local midnight, wake and share. Reject late responses. Failed refreshes never renew an expired event.

## Proposed order outside a valid Korean pair

| In order | What can win a position | Example of displacement |
| --- | --- | --- |
| 1 | Verified active local warning. One lead and additional distinct hazards, using the issuer's order. | Madrid heat alert moves heat readings to detail. A link alone never qualifies. |
| 2 | An independently verified immediate hazard with an explicit supported severity mapping. | Until a source has such a mapping, skip this class. Do not export Korean thermal cutoffs or turn a raw number into an official alert. |
| 3 | Elevated current air on a recognized scale. | Current air precedes ordinary regional signals even where forecast air is low in the profile. |
| 4 | Ongoing precipitation, otherwise the next evidenced local change today or within 12 hours overnight. | Use one message for rain and its supported change. Keep intervals, probability and accumulation in Hourly. A coarse forecast gets a coarse label. |
| 5 | Eligible regional signals in [viewed-city order](issue-3464-markets.md#eligibility-and-tie-order). | Take the next distinct topic even when the first two raw readings match. |
| 6 | Significant same-hour change since yesterday, then a large daily spread, using 3°C and 12°C as proposed comparison thresholds. | Use at most one temperature comparison and skip it when thermal information leads. Keep both endpoints on Daily. |

With no winner, prefer a reliable same-local-hour comparison with sky or an informative observation. Do not repeat the standalone sky label. With fewer than two winners append today's complete high/low once if distinct and no spread is already shown. With insufficient evidence show fewer rows. Avoid routine “good” air filler. Use one lead per row with at most one clarifier that changes its meaning, such as timing, amount or peak. Do not apply the Korean composition limit to translations.

| Regional input | Qualification and representative fact |
| --- | --- |
| Air | Current AirKorea grade 3–4, US EPA AQI ≥101 or OWM grade 4–5. Forecast within 24h on those supported scales, including labelled US EPA/NowCast local AQI ≥101, or UAQI 0–39 within 12h. Use the source's scale and direction. Current outranks forecast. A single eligible forecast supports a point only. Require a preceding below-threshold hour and two elevated hours for an onset. Keep ordinary forecast air in the regional tier. |
| Feels and WBGT | Absolute apparent gap ≥3°C now or in 12h. Prefer now, otherwise largest absolute gap with its local time. This is not a daily minimum. Japan can use peak WBGT ≥25°C in 24h. Present one thermal lead per decision, retaining the other readings in detail. |
| Wind | Qualifying gust ≥10.8 m/s in 24h, otherwise sustained ≥10.8 m/s only at hours missing a valid gust. Use peak and time, label the measurement explicitly. |
| UV | AU, NZ and CL use the first remaining contiguous daylight interval ≥3 today, with peak if ≥6. Preserve gaps. Elsewhere require current or evidenced remaining daylight ≥6. An untimed daily peak alone stays in Daily. |
| Pollen | Local KMA grade ≥2 of 3, CAMS local daily species maximum ≥10 grains/m³, or Google index ≥3 of 5 on its UTC date. Keep date basis, species, scale, source and required attribution. No concentration-to-grade invention. |
| Night | In an enabled profile, require low ≥20°C for a [verified local overnight interval](issue-3464-master-delta.md#what-would-change-outside-the-korean-pair). A calendar-day minimum alone belongs to Daily. |

A fresh current event outranks an equivalent forecast. Use the earliest occurrence for equal peaks, then stable source order and ID. Thresholds are evaluated before unit conversion. The city's country controls eligibility. Device region retains its tab and default-unit roles. The chosen UI language (ko, en, ja, de, fr, es, pt, otherwise en) controls presentation. A change that crosses the Korean ranked-response boundary can change the available evidence. Re-fetch and validate the new owner before rendering. Test this transition separately from reformatting identical evidence. Respect explicit units. Use city-local dates and daylight transitions. Missing time zones suppress relative and calendar claims. Country ranks never change with month. Neither provider coverage nor hazard severity follows from language.

## Where the rest goes

| Reader's question | Primary view and detail |
| --- | --- |
| What matters here now? | Temperature and sky → same ordered messages → chart. Provide an accessible route to all warnings including area, issuer and validity, and to pollutant, scale, station and timestamp even without an Air tab. Only interactive text gets a cue. |
| What changes next? | Hourly keeps time, sky, temperature, precipitation probability and interval amount. Keep yesterday's own prior-day comparison. On a regular three-hour grid the eight preceding points supply that curve. Match by local time on irregular days and break gaps. Keep wind direction, sustained speed, gust and humidity aligned to the selected time. |
| When is exposure relevant? | Put a compact comparison of adjacent hours below the chart. Keep the selected hour while inspecting apparent temperature, WBGT, UV or air. Distinguish station time, forecast issue and valid time. Keep daily pollen on its own date. |
| Which day should I choose? | Daily retains date, day/night conditions, probability or amount, low/high bars, today's position and available air outlook. Keep yesterday/today/tomorrow comparison and an accessible date detail with UV, pollen, precipitation basis and relevant bulletin periods. Remove the repeated range list only after equivalent access exists. |
| What happened earlier? | Show dated observations and measured totals where identified. Label archived forecasts as forecasts. Never replace absent history with today's warning, zero rain or forecast probability. Panning dates does not change the current header. |

## Decisions for AK

1. Keep the Korean pair intact and use the proposed common order plus 21 profiles and DEFAULT elsewhere. Confirm the tighter time evidence for rain, air changes, remaining UV and night heat. Keep FR and ES night priority only with full interval evidence.
2. Prefer distinct topics in Dallas. On a dry fixture keep tomorrow's apparent value at 06:00 in Hourly and show a qualifying gust or the range second. On the [saved rainy fixture](issue-3464-markets.md#recheck-against-saved-inputs-december-18), show the qualifying rain forecast and current apparent reading. Retain the 07:00 gust in Hourly. This supersedes the earlier two-apparent-temperature mock.
3. Review chart-first Hourly and date-bound Daily independently. Decide the air and return paths separately. A deferral preserves the existing access path. Remove a duplicated action only after an equivalent route exists.

Before implementation, prove the necessary typed identity, time, source and action fields with fixtures. If a gap remains, review an optional additive server1 contract preserving old clients. No new provider calls or wire changes are implied by this design. The [combined delivery plan](../plans/issue-3464.md) keeps the stage 4 gate closed.

## Full-page review, 2026-12-16

This stage 3 revision follows the [earlier findings](../docs/evidence/ux/forecast-review-2026-12-14/README.md#design-findings-from-the-candidate). It changes the proposed location of metric controls. The current #2613 requirements still govern the app pending AK review.

### Proposed paths and labels

| Starting question | First answer | Next action and return point |
| --- | --- | --- |
| What should I act on now? | Current conditions and at most two messages shared across Hourly and Daily | Open the warning list or air evidence. Return to the same place, tab and chart position. A single notice must still lead to its area and issuer. |
| What changes around my departure time? | Hourly chart with the previous-day curve. Move its legend off the plotted values. | Keep direction, sustained wind and humidity on the existing expandable axis. Keep the plot in view and show supported temperature, apparent temperature, gust, UV and WBGT at the selected time. Include adjacent times in the picker. Place a time-specific marker between grid points for a qualifying gust. See the [Dallas example](issue-3464-page-review.md#two-interactions-to-review-first). |
| What was measured here? | Current conditions, including observation time and same-hour comparison. Separate today's exposure and daylight information. | Keep air outlook or current pollutant summary adjacent to air details. Retain station, scale, observation time and model issue time. Put the relevant timestamp on the closed summary to avoid hiding freshness. |
| How do yesterday, today and tomorrow compare? | Daily chart followed immediately by the three dates as columns, with one label per metric row | Include missing cells explicitly. Separate measured precipitation from forecast amounts and probabilities. Preserve missing days, distinguish rain and snow, match underlying precision and provide a large-text alternative. |
| What about a different date? | Trial a date dialog from the chart or date picker. Compare inline detail below the three-day comparison. | Keep the comparison fixed. Allow adjacent dates inside detail. Preserve date validity, evidence type, air forecast where available, source and applicable warning link. Close back to the same trigger and chart position. See the [Seoul example](issue-3464-page-review.md#two-interactions-to-review-first). |
| How can I find the source? | Keep weather attribution and the applicable official portal at the end | Keep a direct path to the KR Air tab or in-place detail elsewhere. Do not require a fourth tab to reach the evidence. |

### Evidence and open decisions

A local iOS 27.2 hosted replay of 2630b4f46 used 393 × 852 pt, default text, seven UI languages, 48 saved places in 21 countries and the December 14 09:20 KST reference clock. Both tabs were scrolled vertically to their measured bottom at the initial horizontal offset. Each composite keeps the first header and last bottom navigation. The comparison includes 96 candidate screens, 96 isolated SwiftUI mock screens and 18 expanded mock screens for nine cities. The full-page lengths below include fixed chrome once.

| Median height across 48 cities, rounded to 0.1 pt | Candidate | Proposed initial state |
| --- | ---: | ---: |
| Hourly | 1,612.3 pt | 1,615.7 pt |
| Daily | 1,868.7 pt | 1,096.3 pt |

The Daily difference includes collapsed content. Hourly keeps roughly the same length while prioritizing comparisons. The full scroll exposed an additional obstacle in Dallas. Even after passing the repeated daily ranges, a reader must scroll horizontally to reach tomorrow. In Montréal, one precipitation amount appears as 24 mm in the comparison and 24.1 mm in the expanded list. Align rounding before release.

The mock shows the next three available grid times. It does not implement selection, cross-midnight synchronization, a complete ranked provider, new routing or new translations throughout the app. The date disclosure demonstrates the expanded list with repeated temperature bars removed. Closed air evidence can still hide freshness, and old historical probabilities do not prove observed totals. The mock does not establish that every non-KR Daily view can reach air detail. Verify these gaps before accepting replacement paths. No supplementary provider requests, user studies, interaction recovery, large text, screen reader, Android or Web checks were performed in this replay.

Review the initial time table, the three-day comparison and the default disclosure states separately. Test finding a Busan warning area, a Dallas apparent temperature at 06:00 tomorrow, yesterday's Seoul humidity and Berlin air reference time. Record first choice, completion and backtracking before claiming improved findability.
