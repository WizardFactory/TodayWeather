# Mobile application and API calls

## Server1 locale handoff (#2613 step 2)

The server resolves weighted `Accept-Language` values to one of `en`, `es`, `ja`,
`de`, `pt`, `fr` and `ko`. An unsupported header, including Chinese, falls
back to English when it contains no supported preference. Malformed tags with
incomplete extension or private-use subtags are skipped during negotiation. A valid `twcookie`
catalog takes precedence on direct versioned routes. Request and response
translation use the same catalog; `localeInfo` also carries the canonical tag
and optional region. The region affects decimal separators in display text.
Weather coordinates, JSON numbers, unit queries, and the geocoded country keep
their existing contracts. For example, a French Canadian request for Seoul
receives French text and Korean weather while retaining its explicit units.

The in-process gateway sends the canonical tag to the weather backend. For
geocoder selection and cache keys it retains the existing Lambda-compatible
header value (D5, #2612). The legacy v000903 geocode redirect now forwards the
incoming language header to that geocoder. Nation forwards the incoming header
to its child weather calls, with the established child version and without the
parent cookie. The external Lambda is separately owned. If it sends only the
primary subtag, regional weather prose uses that language's default separator.

Clients show the ranked rows described below only when their display language is
Korean and the response carries them. Other languages, and Korean responses
without ranked rows, use the two localized lines shared by the hourly and daily
headers: `summaryWeather` (or the legacy `summary` when the split field is
empty), then `summaryAir` when usable air data is available. Foreign-language KMA special responses localize coded warning labels and
recognized time phrases via the seven read-only catalogs
([kmaWarning.js](../../server/lib/i18n/kmaWarning.js)). An active warning with
an unmapped provider code uses a neutral local label in the summary and retains
the original code. On `GET /v000903/kma/special` (#2612), Korean requests never
query `translation.cache` and stay byte-identical; non-Korean requests perform
one bounded (300ms app timer + once-guard) read-only `$in` lookup against
`translation.cache` ([warningTranslations.js](../../server/lib/translation/warningTranslations.js))
to substitute cached translations for formatted `comment` lines (preserving
exact Korean newline counts and HTML-escaping model output), unparsed
`weather === -1` hazard labels, and non-template `info[].timeStr` phrases.
Cache misses, DB errors, timeouts and disconnected Mongo fall back to Korean. The request makes zero outbound LLM calls. An unset `OPENAI_API_KEY` stops generation. Source-only mode also bypasses cached substitutions. `/v000903/kma/special` sets `Vary: Accept-Language`
alongside `Cache-Control: max-age=300` ([route.kma.v000903.js](../../server/routes/v000903/route.kma.v000903.js)).

Overseas weather `daily[].desc` fields are also localized across all seven
catalogs via `ControllerWeatherDesc` in
[`_makeDailyDataFromDSF`](../../server/controllers/worldWeather/controllerWorldWeather.js)
(falling back to the raw Visual Crossing English summary for unmapped strings).
For KMA `result.forecastNarrative.text` ([kmaForecastNarrativeResponse.js](../../server/lib/kmaForecastNarrativeResponse.js))
and overseas official warnings on `GET /weather/v000903/coord/:loc/warnings`
([gateway.js](../../server/routes/gateway.js); Météo-France `fr` and AEMET CAP
`es`/`en`), server1 uses active-language pre-warming (`TRANSLATION_ACTIVE_WINDOW_DAYS`,
default `28`) plus on-demand fallback
([demandTranslations.js](../../server/lib/translation/demandTranslations.js)):
requests matching the source language skip `translation.cache` with zero
synchronous DB reads, while non-source languages refresh `translation.active`
fire-and-forget on both cache hits and misses (10-minute in-process debounce,
200ms timer), perform a 300ms read-only `$in` lookup on `translation.cache`, and
enqueue misses fire-and-forget into `translation.demand` (5-minute debounce,
200ms timer). When an overseas warning snapshot carries warnings for an area,
`gateway.js` also enqueues active non-source languages from `translation.active`
into `translation.demand` fire-and-forget (debounced per area and content hash)
so `tw-gather` pre-warms updated warnings before active users return. Both paths
preserve plain text (no HTML escaping) and emit `Vary: Accept-Language`.

## Korean ranked forecast rows and annual solar terms

Server1 adds ranked rows to the Korean-language v000903 domestic KMA weather response in both DB modes. Eligible requests are `/v000903/kma/addr/:region[/:city[/:town]]` with a mapped province and resolved town grid, and coordinate requests that resolve to KR and reach that KMA pipeline. The public coordinate route is `/weather/v000903/coord/:lat,:long`. The selector requires a current record and current list, and an observation on the current Asia/Seoul date with age in `[0, 180 minutes)`. Hour 24 belongs to the following KST day. Older versions, other locales, foreign or unresolved coordinates, the separate nation response and KMA responses without eligible current data omit the ranked fields. `current.summary`, `current.summaryWeather` and the optional `current.summaryAir` retain their legacy meanings and calculations. The response omits `current.summaryForDate`. [Domestic pipeline](../../server/controllers/controllerTown24h.js) · [Ranked selector](../../server/lib/kmaRankedSummary.js)

### Native wire contract (#3469)

| Field | Contract |
| --- | --- |
| `current.summary1st`, `current.summary2nd` | Optional complete strings in server order, ready for display or sharing |
| `current.summary1stMeta`, `current.summary2ndMeta` | Objects with `kind`, `id`, `validFrom`, `expiresAt`. Each string and its metadata appear together. A second row always has a first row. |
| `kind` | `air`, `warning`, `weather`, `thermal`, `uv`, `term`, `range`, or `comparison`. Only `air` and `warning` have native actions in #3469, opening the AQI detail and the existing KMA warnings list respectively. |
| `id` | Nonempty fact ID such as `kr:20260924:comparison` or `kr:20260924:rain:start-202609241500-1`. Use as an opaque string scoped to the selected place. Equivalent facts retain their IDs across unit settings. |
| `validFrom`, `expiresAt` | Integer Unix seconds. The interval is `[validFrom, expiresAt)` and is shared by both rows. `validFrom` is the selection time rounded down to whole seconds. |

iOS and Android use the same server-ordered selection in Hourly, Daily and forecast sharing. Each row wraps independently and keeps its plain text and punctuation. The clients accept the documented kinds and nonblank text and IDs. A second row must match the first row's validity interval and have distinct text and ID. An unusable first row restores the legacy forecast header. An unusable second row leaves the first row by itself. Air and warning rows are actionable in either position. Other kinds are static. Forecast sharing reads the selection at tap time. It retains the city, current temperature, emoji and tab link, and omits the separate high/low prefix when a ranked row already has kind `range`. Air-tab sharing keeps its legacy text, link and pollutant. Widgets and Watch keep their existing structured weather and air projections. [iOS selector](../../ios/Core/Sources/TWDomain/Forecast/RankedForecast.swift) · [Android selector](../../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/forecast/RankedForecast.kt)

The selector ranks events before filling vacant rows. Two distinct events fill both rows. One event gets the first row and the complete daily high/low fills the second when available. With zero events, the first row combines the valid yesterday delta and sky, for example `어제보다 -1℃, 흐림`, and the second uses `최고 9℃, 최저 3℃`. A delta with or without sky has kind `comparison`. Sky alone has kind `weather`. A complete range has kind `range` and moves to the first row if there is no delta or sky. A missing last row and its metadata are omitted. Selection validates metric observations and daily extrema before the legacy conversion mutates them. Display uses `℃` or `℉`. A Fahrenheit delta is the Celsius difference multiplied by 1.8 and then rounded.

After ranking, each row can hold up to two facts. A single heat or cold
warning can add a valid current feels-like reading. A single fact can add a
meaningful yesterday comparison or compatible observed sky when available.
When a non-warning single fact still has no complement, it falls back in order
to a valid feels-like reading differing by at least 2°C from the current
temperature (if not already used in the pair) and then a zero-delta yesterday
comparison (`어제와 비슷`).

**Wording decision (2026-12-21).** Yesterday comparisons refer to air
temperature at the same time, even in rows such as `습도 71%, 어제와 비슷`.
Keep this wording without the `기온` prefix. Revisit it only if users
report confusion about what is being compared.

A signed comparison uses `어제보다` without a temperature prefix. A zero-change
comparison follows its companion as `어제와 비슷`. When a single future rain
period, rain forecast or air onset competes with a current temperature, the
comparison moves to that temperature if no complete pair is lost. Before a future-only precipitation onset, confirmed dry conditions and a fresh measured humidity can instead fill the separate current-temperature row when no warning or conflicting hazard is present. A comparison or sky reading
appears at most once in the pair.
The selector omits optional sky for active warnings, precipitation or
incompatible current hazards. An observed sky reading must stay valid
through the pair's existing deadline. The joined row must fit within
20 Unicode characters in the requested unit. This keeps the primary kind,
ID, action and deadline. High/low, a warning with an additional-hazard count,
and compound weather timing already occupy two facts. For example,
`약한 비, 15시까지` keeps its weather and timing together. Alerts and safety
events can stand alone.

### Eligibility and cache

The lead active local warning is chosen by severity, then weather code, with a count of other distinct hazards across matched zones. Level 4 major warnings rank highest. A typhoon suppresses redundant land wind while timed precipitation and distinct marine hazards remain eligible. Ranked Korean warning strings omit the location prefix because the forecast header supplies it. Raw warning fields retain their location, and shares and notifications use their existing location context. Severe air, dangerous weather and thermal extremes come next. Air requires a valid reading for its grade and uses the requested converted scale. AirKorea and AirKorea WHO qualify at grade 3 and enter the severe tier at grade 4. AirNow and AQICN qualify at 4 and enter the severe tier at 5. A pollutant beats the aggregate in a grade tie. Dangerous weather uses the existing KMA weather codes. Temperature thresholds are ≥33°C or ≤−12°C for the actual reading, and ≥33°C or ≤−10°C for feels-like.

Less severe bad air precedes current precipitation and timed changes.
When current air observations are fresh (within 8 hours) and `airInfoList[0]`
carries a verified hourly `pm25`/`pm10` forecast (`airkorea` ≤9h old or `kaq`
≤15h old, with `forecastStationName`), the selector can add an hourly air
onset (`kind: 'air'`, `topic: 'air'`) within the time-of-day lookahead window
(`06:00–17:59` KST: 6 hours; `18:00–23:59` KST: up to tomorrow `09:00` KST,
max 12 hours; `00:00–05:59` KST: `max(6 hours, today 09:00 KST)`) when at least
two consecutive hourly slots from the newest valid publication reach the target
grade and the immediately preceding hour is proven below that grade (preventing
one-hour quantization spikes and delayed-observation sliding). Severe/hazardous
onsets (grade > bad, including AirNow/AQICN grade 6) rank at 4.5 (below
precipitation at 5, above wind/UV at 4) and bad onsets rank at 3.5 (above
temperature delta/swing at 3), selecting highest grade → earliest onset →
`pm25` over `pm10`. When the current row is already bad on `pm25`/`pm10` and
matches `forecastStationName`, a further worsening of the same pollutant is
combined onto the current row (for example `초미세먼지 나쁨, 15시 매우나쁨`,
subject to the 20-character limit) while keeping priority 6. Forecast expiry caps
`expiresAt` at the onset time and publication freshness cutoff.
The selector uses PTY rather than amount or probability. An exact boundary
requires adjacent valid hourly slots from the same shortest issue, less than
three hours old. One dry slot followed by the same precipitation family is
a pause. Two dry slots confirm a stop or separate a later resumption. Three
or more adjacent wet/dry changes in one family are intermittent. For example,
rain at 09:00 and 10:00, a dry slot at 11:00 and drops at 12:00 produce
`비, 11시쯤 잠시 그침`. Rain, showers and drops form one family. Rain with
snow and mixed flurries form another. Snow and flurries form the third.
Missing or conflicting data breaks continuity. The outlook reaches 22:00 KST
with a minimum of six hours. At or after 18:00 it reaches 09:00 the next day,
with `내일` on next-day timing. The legacy DB 1.0 document publication
covers its six native shortest hours. DB 2.0 supplies the publication
on each shortest record.

The selector uses the latest raw short cycle less than six hours old, and
only for slots beyond shortest coverage. Legacy DB 1.0 documents without
`dailySource` rely on shortest alone. Raw short supports coarse periods,
evidence of a later return, or continuity for an all-day label. It supplies
no exact start or stop. `종일 비` requires current rain by 09:00 and
continuous same-family coverage through at least 21:00 at the available
hourly or three-hour cadence. A selected all-day label expires by
09:00:01 KST on the whole-second wire. An earlier conflicting short slot
that could be wet prevents a later coarse period from implying onset.
The period labels are `새벽` at 00–05,
`출근길` at 06–09, `오전` at 10–11, `오후` at 12–16, `퇴근길` at 17–19
and `밤` at 20–23. A morning rain phase that continues into 10:00 can use
`오전` alongside a later period, as in `오전 비, 퇴근길 다시 비`.
[Precipitation selection](../../server/lib/kmaPrecipitationSummary.js)

Ranked observation wording uses the original city-station hourly text and
its KST observation hour. The eligibility interval is `[observedAt,
observedAt + 75 minutes)`. To carry wet intensity or continuity forward,
the city station's raw minute rows must cover the interval from that hour,
with a first gap, subsequent gaps and final lag of at most five minutes.
If every minute stays wet and the sole change is a swing of at least 1 mm
in the rolling 15-minute amount, ordinary precipitation keeps its family
label. A fresh severe observation keeps priority 7 and carries `관측`,
as in `강한 비 관측`. The rolling amount establishes no intensity.
An explicit intermittent report can keep its wording when the latest
minute is wet and every dry interval is bounded by wet readings less
than 15 minutes apart. A dry interval combined with a rolling swing, or
a restart after a continuous report, falls back to the current measured
state without carrying forward the earlier intensity. Contradictory
weather or incomplete evidence also disqualifies persistence. A newer
local measurement can veto city continuity. A real district measurement
from the same time or later can contradict it, with district sky captured
before forecast fill. Dry observations use their own age and contradictions.

The existing indexed minute read covers at most the preceding 75 minutes for
an eligible ranked city observation. The original strict trailing 20 minutes still
govern legacy minute selection and its rain-sensor OR. The city timestamp
comes from whole-hour BSON UTC components representing KST. The minute
timestamp similarly uses UTC components with minute precision. The
additional evidence stays private to the request. A later minute timestamp
cannot extend the hourly observation's validity or revive an invalidated
hazard. Fallback can use a fresh measured wet/dry state or sky. An
untyped minute wet flag expires after the five-minute lag allowance
(inclusive through the last whole second). A type from the district or another
actual reading must be contemporaneous with the latest wet measurement
and still valid at selection. An expired weather fact leaves valid warnings
and other facts eligible. A blank city weather cell can use fresh measured
cloud cover with the existing sky thresholds. When that measurement is
absent, earlier fresh district sky remains eligible.

For [#3481](https://github.com/WizardFactory/TodayWeather/issues/3481),
when the header is dry, the closest AWS differs from the city station,
and neither a fresh consistent local reading nor a verified hourly wet or dry
observation is available, a remote binary flag cannot establish local wetness
or dryness. Neutral reports such as fog retain their own wording. A fresh dry
district reading can support a verified start. A fresh measured sky condition
from the district or station, including city ASOS cloud cover, can accompany it
as in `흐림, 21시부터 빗방울`. The sky observation caps the combined row's expiry.
Without local state, precipitation wording is limited to a dated forecast such
as `22시 빗방울 예보`. The dry header can still qualify the daily peak UV
advisory in that state, subject to its normal exposure window and row expiry.
After a break or missing reading invalidates a continuous report, the previous
type, intensity and duration cannot supply current wording.
With an untyped wet signal, the row can say `강수 감지, 21시 비 예보`.
These forecast-only times use an unambiguous future PTY from a fresh
shortest cycle within six hours. A conflict at the earliest candidate wet hour
suppresses the timed forecast, including any later slot in that cycle. The row
expires by the slot or cycle cutoff. An untyped wet signal retains `강수` if
there is no eligible slot or the combined wording exceeds 20 characters.
When verified minute or district observations resolve to dry (`pty === 0`)
while `current.pty > 0` still carries a stale hourly precipitation state,
`current` clears `pty`, `ptyStr`, non-kept `rn1Str`, and stale non-district
`lgt` (retaining `lgt = 1` for active dry lightning types `55` and `56`, and
clearing `lgt = 0` for thunder-ended type `57`), recomputes
`skyIcon`, and preserves any corroborated non-precipitation or ended
`observed.weather` (`황사`, `안개`, `박무`, `비 끝`, `천둥번개 끝`,
`천둥번개, 강수없음`) instead of flattening it to plain sky. Warning
precedence and row actions remain unchanged.

Verified specific current rain takes precedence over a generic all-day or
ongoing label. A Seoul replay for 2026-12-16 09:09 KST yields
`약한 비 계속, 어제보다 +1℃` and `최고 7℃, 최저 5℃` when stable minute
evidence supports the 09:00 light-rain report. The offline route test uses
the reported city and observation values and synthetic individual minutes
because the saved response contains only the final minute observation.
[Observed weather selection](../../server/lib/kmaObservedWeather.js) · [Replay](../../server/test/offline/solar-term-summary-smoke.js)

Korean ranked snow wording takes strength and continuity from the verified
hourly description. A plain `눈` report or an untimed PTY-only snow label
reads `눈`. The explicit suffixes `연속적` and `계속` render as
`눈 계속`. The suffixes `단속적` and `단속` render as `가끔 눈`.
The same rules preserve `약한`, `보통` or `강한` when stated by the
source. A later contradictory typed observation or a break in
corroboration removes the earlier qualifier. A valid specific
observation takes precedence over generic ongoing or all-day wording.
When an hourly forecast supports a stop or pause, the row can use
`강한 눈, 11시쯤 잠시 그침` within the two-fact and 20-character limits.
The strength describes the current snowfall, and the clock describes the
forecast change. A composed severe snow row keeps its hazard priority and
expires at the earliest participating deadline.

A plain city observation of `안개` describes fog without a trend. Trend
wording requires an explicit source, such as `안개 짙어짐` (also
`안개강해짐`), `안개 엷어짐` (also `안개 옅어짐`), or
`안개 변화없음` (also `안개변화무`). `안개 끝` records the end of
the phenomenon. A density code alone can describe dense or thin fog.
These wording rules apply to the Korean ranked rows. The legacy weather
label and numeric fields use their established mapping.

From 16:00 through 05:59 KST the [night outlook](../../server/lib/kmaNightOutlook.js)
may fill a vacant second row or replace the default high/low pair. Selection
and composition of existing facts finish first. The first row, actions,
ranked second facts (including solar terms), temperature warnings, discomfort,
wind chill and large daily swings keep their places. The outlook uses the
existing static `thermal` kind. It adds only a temperature forecast, never
another description of observed precipitation, fog, dust or cloud. The pair
can expire earlier at the next hour or the six-hour forecast issue cutoff.

Both storage adapters supply metric `t3h` values via the private daily short
snapshot. Use the newest nonfuture cycle, from 19:00 or the next future hour,
whichever is later, through 09:00. Reject missing, conflicting or invalid
slots at the detected hourly or three-hour cadence. Midnight and 24:00 refer
to the same instant. The coldest sampled point wins, earliest on ties.

- The [KMA tropical night definition](https://www.weather.go.kr/w/repositary/xml/wrn/pdf/fax_wcmt_202509160440_108_76.pdf#page=2)
  covers 18:01 to 09:00 at 25°C or warmer. Through the 18:00 hour, a complete
  hourly forecast at or above 25°C supports a possibility only. Before 18:00,
  a same-cycle 18:00 forecast, when present, also counts toward the minimum.
  During the 18:00 hour, the minimum includes a temperature measured at or
  after 18:00, using the measurement time of that value. From 19:00 onward,
  both the current temperature and the remaining hourly forecast must meet
  the threshold. Use the lower of the current temperature and forecast
  minimum, floored in the requested unit. Three-hour samples cannot establish
  sustained warmth.
- A point at or below −10°C, a change from above freezing to below freezing,
  or a fall of at least 7°C from current temperature qualifies for a timed
  forecast. These are product thresholds. They do not imply a
  [KMA cold wave advisory](https://www.weather.go.kr/w/hazard/coldwave/safety-guide.do)
  or road icing. Suppress the extra drop amount when the day-over-day
  comparison rounds to a nonzero value in the requested unit.
  A bare timed point may append the valid, distinct daily high for the same
  KST date if the joined text fits 20 Unicode characters. The daily high can
  include observations and is not limited to daylight. Use `최고` for the
  high. Both rows omit the same-day prefix. A leading `내일` applies to both
  facts for tomorrow. Use the compact label only as needed. Missing, invalid, contradictory, repeated or rounded-equal
  highs leave the point alone. Existing drop detail, priority and expiry remain.

The night regression matrix compares 18,432 synthetic pairs with and without
temperature forecasts. It spans every month and hour, both units, 16 weather
and warning combinations, and two air conditions. Additional probes reuse
the 45 sampled KMA expressions, including ice pellets, and two supplementary
observations.

The offline selector matrix checks 9,216 synthetic cases across 16 cities,
12 months, all 24 hours and paired normal and alert conditions. It covers
seasonal suitability, action kinds, row bounds and cache metadata. The
matrix and Seoul replay serve different purposes from the measured national
city vocabulary sample. [Selector checks](../../server/test/offline/solar-term-summary.test.js)

The next tier covers fresh dated ordinary station visibility observations,
an absolute feels-like difference of at least 3°C, wind grade ≥3
(starting at 9 m/s), eligible UV and high discomfort with valid temperature,
humidity and index. A UV row is labeled `예상 최고 자외선`. The valid current-day daily peak must be at least 6, with label changes at 8 and 11. The exposure window starts at the later of 09:00 and local sunrise and ends at the earlier of 16:00 and sunset, with no active precipitation. Precipitation, air, thermal facts and overlapping warnings are deduplicated. A wet hazard such as thunder with rain or hail occupies one row. A distinct timed precipitation change can still accompany thunder. The selector checks both rendered text and fact IDs before filling the second row. Season breaks comparable priorities. A yesterday change of at least 3°C or a daily swing of at least 12°C can rank, followed by featured and spare solar terms.

The selector pairs distinct facts within 20 Unicode characters per row, counting the separator and temperature signs in the requested units. High and low stay together, and compound warnings and compound weather timing occupy a full row. A single wind warning can take an observed sky description when dry conditions and the precipitation forecast support it. A comparison can pair with feels-like temperature when the full string fits. An unused supported pair may fill an otherwise empty row after the night outlook. Observed sky and humidity require valid measured sources. Long compound precipitation wording is shortened while retaining both events. Future pollution onset keeps its forecast wording and has no current sky or humidity suffix.

Humidity is a fallback for a comparison, feels-like temperature, measured dry sky or a single wind warning when conditions are dry and compatible. A distinct current row can also use it before selected future-only precipitation, provided no warning or conflicting hazard exists. The displayed value must match a valid reading from the original, non-overwritten district grid or a city station minute or hourly observation. The selector rounds that relative humidity to a whole percent. It uses the corroborating reading's own timestamp, rejects future observations and requires the reading to remain fresh through the pair's deadline. Sky added from district observations must also remain fresh through the existing deadline. A forecast-filled sky icon cannot supply a comparison suffix. [Ranked selector](../../server/lib/kmaRankedSummary.js) · [Offline route smoke](../../server/test/offline/solar-term-summary-smoke.js)

The pair expires at the earliest of ten minutes, KST midnight, the observation freshness cutoff, or a selected precipitation, warning, air, visibility or UV boundary when known. Selected precipitation timing includes the relevant change and the cutoff of each issuing cycle used by the label. Direct KMA and the gateway cap cache freshness at the lower of the existing freshness limit and the remaining validity, in whole seconds. Invalid, future-dated or expired ranked metadata makes the response immediately stale. Ranked responses require revalidation and do not extend stale delivery. Direct KMA varies by `Accept-Language` and `Cookie`. The gateway varies by `Accept-Language` and retains its final-JSON ETag. During rolling upgrades it removes an old origin's `summaryForDate`, preserves the legacy text and applies the upstream date cap. A malformed or expired date gives zero freshness. [Direct response handling](../../server/controllers/controllerTown24h.js) · [Weather gateway](../../server/routes/gateway.js)

Native repositories retain the request identity with KR KMA prose in memory and on disk. The identity covers the requested coordinates or address, all request units and the exact language header. `cityRecord` removes all four ranked fields and any marked legacy summary text when the identity is missing or different. A response with missing current weather can inherit structured readings from the existing cache. It drops the previous request's ranked and marked prose. A matching KMA response can supply the verified KR identity for a saved place whose country is absent. An explicit foreign identity prevents ranked presentation. [iOS repository](../../ios/Core/Sources/TWData/WeatherRepository.swift) · [Android repository](../../android/core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/WeatherRepository.kt)

Native screens re-evaluate on place, request settings, payload, tab, foreground and time changes. A usable interval lasts at most ten minutes and ends by KST midnight. A near-future first row can become visible at its stated start. A distant timestamp schedules no wakeup. Expiry restores the local fallback without a network request. Normal refresh retains the existing ten-minute gate and the KST midnight allowance. [iOS screens](../../ios/TodayWeather/Weather/WeatherScreens.swift) · [Android tab](../../android/app/src/main/java/net/wizardfactory/todayweather/ui/forecast/WeatherTab.kt)

`GET /calendar/v1/kr/solar-terms/{year}` independently returns all 24 Korean terms, the active revision, calculation or verification status and any official corrections. Ranked weather may use the in-memory annual record only after verified local warning coverage. Calendar-only terms stay in the annual resource. A lookup failure omits the term and leaves the other candidates eligible. WebApp, iOS and Android require no annual request to present weather. Public routing and deployment of the annual resource require independent verification. [Calendar route](../../server/routes/solarTerms.js) · [Korean term policy](../../server/config/solar-terms/kr.json)

See the [field usage matrix](forecast-summaries.md), [client flow diagram](diagrams/issue-3050-client.html), [delivery plan](../../plans/issue-3050.md), [calendar operations](../operations/solar-terms.md) and [illustrated forecast guide](../user/solar-terms/manual.pdf).

## Native notification registration and entry

The native push clients post registration lists at `/v000903/push-list` and use `/v000903/push` for endpoint replacement and scoped deletion. The optional v1 identity binds a server registration slot to an opaque saved-row key after local migration. It stays separate from public links and widget identity. Only opening the system notification routes through the app’s entry owner. The latest ready action resolves against enabled saved rows and can select forecast, the triggering pollutant or the matched warning snapshot. An applied action is not applied again: after a region change ends an open warning snapshot on Android ([warning detail origins](#warning-detail-origins-2613)), only a new tap opens it. Browser and PWA routes use the existing public link contract. [Push architecture](push-notifications.md#native-notification-routing-3488), [deep-link specification](../../specs/deeplink.md#64-native-notification-entry-3488).

## Regional forecast consumers (#2613)

Web (PWA and desktop), native Android and native iOS use the viewed coordinate
and its country for forecast content. Device region controls shell navigation.
See the [shell rules](service-overview.md#regional-experience-in-maintained-clients)
and the [specification](../../specs/issue-2613-regional-ux.md). The routes below
are repository contracts for server1. UI checks use fixtures and the diagram
describes client behavior rather than production rollout.

| Coordinate weather input | Client behavior |
| --- | --- |
| Base weather with optional `hourlyDetails[]` | Join details to the hourly forecast by instant. Available values enable metric controls. Viewed-country priorities and thresholds choose up to two contextual indicators. Daily rows show temperature ranges and available precipitation amounts and chances. A missing metric removes its control and resets a selection whose data disappeared. |
| `/warnings` and KMA weather-embedded warnings | Live, active warnings surface above the forecast. Selecting a warning opens issuer text, validity and the official source where available. Freshness and end-time checks update the banner, daily marker and open detail. A delayed result for the previous city cannot replace the current one. KMA coverage comes from the KMA weather payload. |
| `/air-forecast` after `airForecastAvailable` | Keep hourly coordinate forecast values and source distinct from legacy station observations. A non-Korean shell can open the same-place air detail from Hourly; a Korean shell also keeps its Air tab. Missing observations can coexist with a sourced model forecast. Coordinate forecasts have a one-hour freshness limit. |
| `/pollen-forecast` after `pollenForecastAvailable`, plus embedded KMA grades | Apply the provider's date and unit contract. CAMS Europe uses local date and daily maximum in grains/m³ with attribution. Google uses UTC date and a 0–5 index. KMA grades are 0–3. Omit unsupported, missing and expired coordinate forecasts. The pollen freshness limit is 24 hours. |

A city with no active banner can show its official warning agency link in the
forecast footer. The international side menu can also route to the viewed
country's official portal. The external Wind Map centers on the current
coordinate to two decimal places. With no selected city it opens its root.
The KR-side domestic menu rows remain controlled by device region. See the
[warning portal table](../../specs/issue-2613-regional-ux.md#42-verified-official-warning-portal-table-external-link-fallback--banner-citation).

Source entry points include the [Web fetch gates](../../web/src/use-regional-weather.ts),
[Web presentation](../../web/src/RegionalForecast.tsx),
[Android forecast loads](../../android/app/src/main/java/net/wizardfactory/todayweather/ui/forecast/RegionalForecastLoads.kt),
[iOS weather repository](../../ios/Core/Sources/TWData/WeatherRepository.swift)
and [server coordinate routes](../../server/routes/gateway.js).
The [regional diagram](diagrams/regional-ux-2613.html) shows the locale and
viewed-coordinate inputs and the client-side freshness boundary.


## Historical Cordova entry and refresh lifecycle

The main application uses Ionic/Angular controllers and services. `controller.start.js` handles initial location/weather loading; `controller.tabctrl.js` handles existing city refreshes, resume and presentation. Both call `WeatherUtil.getWeatherByGeoInfo()`.

1. Restore app settings/cities through `TwStorage` and initialize `WeatherInfo`.
2. Select a saved city or obtain current position through Cordova/browser geolocation. The geolocation options include a 60-second timeout, 60-second maximum age, and high accuracy.
3. Resolve geographic/address information when needed through `getGeoInfoByLocation()` or `getGeoInfoByAddr()`.
4. `WeatherInfo.canLoadCity()` rejects disabled cities and skips network refresh while `loadTime` is no more than 10 minutes old. Restoring a city resets its in-memory load time to null; manual reload also clears it.
5. `getWeatherByGeoInfo()` builds one weather URL, calls `_getHttp()`, and returns `$q.all()` around that request. The result is consequently an array containing `{data: responseBody}`.
6. `convertWeatherData()` selects a source parser. `WeatherInfo.updateCity()` updates current/time/day/air display data, records load time, and persists cities; the controller broadcasts `applyEvent` to update screens.

A current-position refresh can begin using the saved location while a location update runs. If coordinates change, another weather request can follow. This and the HTTP retry timer mean one user refresh does not imply exactly one network call.

Sources: [startup controller](../../client/www/js/controller.start.js), [tab controller: `loadWeatherData`, `updateWeatherData`](../../client/www/js/controller.tabctrl.js), [WeatherUtil](../../client/www/js/service.weatherutil.js), [WeatherInfo](../../client/www/js/service.weatherinfo.js), [TwStorage](../../client/www/js/service.storage.js).

## Exact client URL contract

All paths below are appended to `clientConfig.serverUrl`. The checked-in value is `https://localhost`; Gulp copies variant release configuration from files outside `client/`. The real deployed base URL is not established here.

| Call | Method and appended path | Selection / response |
| --- | --- | --- |
| Geocode coordinates | `GET /geocode/v000903/coord/:lat,:long` | `getGeoInfoByLocation`; resolves raw response body |
| Geocode address | `GET /geocode/v000903/addr/:address` | `getGeoInfoByAddr`; resolves raw response body |
| Weather by coordinates | `GET /weather/v000903/coord/:lat,:long` | Preferred when `geoInfo.location.lat` is truthy |
| Weather by free-form address | `GET /weather/v000903/addr/:address` | Used when address cannot produce Korean town components |
| Korean legacy address | `GET /v000903/kma/addr/:region[/:city[/:town]]` | Used for stored address-only cities when town parsing succeeds |
| Nation view | `GET /v000903/nation/:nationCode` | Separate country overview call |
| KMA warnings | `GET /v000903/kma/special` | Separate warning screen |
| Push registrations | `/v000902/push`, `/v000902/push-list` | Separate service with registration/update/delete operations |
| Purchase validation (retired client flow) | No call from the maintained Cordova app | Server endpoint retirement tracked separately in #2642 |

Native S10 and S11 resolve the tapped region through the existing place link and temporary preview flow. Nationwide forecast uses the Daily startup setting or opens Hourly. A selected Tomorrow date follows the Korean calendar and is applied to the forecast after layout. Nationwide air carries its explicitly selected metric through missing data and refresh. S12 warning detail follows the notice the reader chose, the area of a weather summary or a delivered notification; see [warning detail origins](#warning-detail-origins-2613) and the [user guide](../user/regional-weather/README.md).

### Warning detail origins (#2613)

The warnings page reads `GET /v000903/kma/special` again when the language, a unit or the device locale changes. What an open detail shows afterwards depends on where it came from. The WebApp, iOS and Android apply the same rules. The wire contract is unchanged.

| Origin | What it stands for | With a new answer |
| --- | --- | --- |
| A section or one of its lines chosen in the list | One KMA notice, by the raw fields below | The same notice from the new answer. If it is not found, the list with a note |
| The area of a weather summary | A hint | Looked up again in each answer: one exact supported area opens, anything else shows the list without a note |
| A delivered notification (native) | The snapshot that was delivered | Unchanged by every list answer. It ends at its known end |

**Identity of a list selection.** The clients read an optional key from the answer as sent, before any locale formatting: the bulletin's `type` (1 to 4) and `announcement`, the section's `weather` (1 to 13) and `level` (1 to 4), and the raw `location` of the line when a line was chosen. A code is a JSON number with an integral value. The announcement is an ISO 8601 instant with a zone, `YYYY-MM-DDThh:mm[:ss[.fraction]]` followed by `Z` or `±hh:mm`, on a calendar day that exists. The three clients apply this one explicit rule and not their platform date parsers, which disagree on dates such as 30 February. A location is one string, or a list of strings, with a visible character; a list never equals a single name. A match is exactly one section with the same four fields and, for a line, exactly one row of it with the same location. A row without these fields, with a code outside those ranges or with a key that names more than one section has no key. A tap carries a key only when that match, applied to the whole answer on screen, returns exactly the tapped section and, for a line, the tapped row. Two notices that share every raw field, such as two rows of one area at different times under the same codes, therefore have no key, whichever section or bulletin holds the twin. The tap still opens what was tapped. A selection without a key never gains one from a later answer or a restoration, so the twin a later answer has left is never taken for it. The server writes hazard `0` for an unknown hazard as well as for none, so `0` proves nothing. Localized words, list position, the nearest time and substrings of an area are never used.

**While the new answer is pending** the detail shows a loading state and none of the earlier answer's words. An answer to a request that is no longer the newest, or one that arrives after Back, changes nothing.

**A selection without a key** is readable in the answer it was chosen in, which an identical answer received again also is. Any other answer returns to the list.

**The note.** When a deliberate list selection is not found, the list shows with one localized sentence, "The selected warning was not found in the latest list.", in all seven catalogs, exposed to assistive technology as a polite announcement. Back, a failed request and a summary hint that finds nothing show no note.

**A failed request** shows each client's existing failure state and never the earlier detail as current. Native clients end a list selection. The WebApp shows its error state with retry and Back over a kept answer and decides a loss only from a settled successful answer.

**Summary area.** The hint is weaker than a choice. Choosing a row or receiving a notification ends it, Back clears it, and it never takes the place of a selection that was not found.

**Delivered notification.** The detail keeps the delivered title, area and issue minute and its own reference (area code, issue minute, sequence, hazard, level and command). The list carries no such reference, so no answer confirms, replaces or cancels it, and an empty or failed answer changes nothing. Its status is unverified until its known end and ended from `end <= now` on; an ended notice does not become current again. The end is judged when the detail opens, with each answer, on each return to the app and after a restoration. No timer runs between these, so an open detail changes at the next of them. The labels around the snapshot are in the app's current language.

**Android recreation.** The saved state holds the bounded display fields as before, and the origin: a list selection's key, kept whole or left out and never cut, or a notification's reference and end. A key is saved under the marker `proven`, because this build carries one only after the whole answer proved it. The build before saved the tapped section's key under `list` without that proof, so that form restores as a selection without a key, as the older eight-value form does. No list is saved. The answer a selection was chosen in is kept in memory through a configuration change and not into a new process. A selection restored without a key gives way to the list at the next successful answer that is not the one it was chosen in.

**A list selection and its page (Android).** A selection made in the list reaches the screens through the app's link queue. It is applied only while the page it was made on is open. When that page closed first, by Back, a link or the device leaving Korea, the selection is taken from the queue and opens nothing, also on a warnings page opened since. A link or a notification from outside the page opens as before.

**Leaving Korea (Android).** The shell saves the device region its pages were last shown under. When that record is `KR` and the device region is another one or none, the nationwide weather, nationwide air and warnings pages that were open are not composed again and end once: their requests and answers, the answer a selection was chosen in, the selection, the summary hint and the note. Other pages over the tabs stay, with the focus their return restores. A late answer and a return to the app reopen nothing. A link or notification that arrives with the change is applied once, after that. No other change ends a page: `KR` to `KR` with a new language keeps the rules above, and state saved without the record, by an earlier build, restores as the device's own region. The pages stay reachable by a public link outside Korea ([deep-link specification](../../specs/deeplink.md#62-navigation-overlay-cleanup-and-unsaved-places)); a page or a delivered snapshot opened there survives recreation. A notification that was already applied is not applied again. The selected city plays no part. The iOS shell closes these pages on the same change, and closing the page there clears the selection, the note, the hint, the kept answer and the pending request together.

Sources: [shared key and match](../../packages/weather-core/src/index.ts), [WebApp route](../../web/src/App.tsx), [iOS rules](../../ios/Core/Sources/TWDomain/Nation/RegionalNavigation.swift) and [screens](../../ios/TodayWeather/Nation/NationScreens.swift), [Android rules](../../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/nation/RegionalNavigation.kt), [screen](../../android/app/src/main/java/net/wizardfactory/todayweather/ui/nation/NationScreens.kt), [region rule](../../android/app/src/main/java/net/wizardfactory/todayweather/ui/nation/NationLoads.kt) and [saved state, link queue and region record](../../android/app/src/main/java/net/wizardfactory/todayweather/MainActivity.kt).

The exact coordinate condition uses truthiness, so latitude `0` does not take the normal coordinate branch. Address fallback prefixes `대한민국` when missing before extracting region/city/town. This is legacy behavior, not general worldwide address parsing. URL builders concatenate strings; they do not explicitly encode each path segment.

Sources: [builders and selection](../../client/www/js/service.weatherutil.js), [warnings](../../client/www/js/controller.kma.special.js), [push](../../client/www/js/service.push.js), [build configuration selection](../../client/gulpfile.js).

### Query parameters and headers

Weather builders append all settings from `Units.getAllUnits()` and then `airForecastSource=kaq`. The settings include `temperatureUnit`, `windSpeedUnit`, `pressureUnit`, `distanceUnit`, `precipitationUnit`, and `airUnit`. Defaults vary by locale/settings; do not assume every device requests Celsius or the same AQI standard. Server KMA query handling fills missing or literal `(null)` unit values, and defaults an absent `airForecastSource` to `airkorea`.

The weather `_retryGetHttp` wrapper specifies only `{method:'GET', url, timeout}`; it does not explicitly attach `Device-Id` or language headers. Push requests set their own headers. Server logging of `device-id` is not proof that every weather request sends it.

Sources: [Units](../../client/www/js/controller.units.js), [HTTP wrapper](../../client/www/js/service.weatherutil.js), [server defaults](../../server/controllers/controllerTown24h.js).

### Stored hourly air forecast fallback (#2770, #2831)

Installed clients still send `airForecastSource=kaq`. `getArpLtnInfo` retains the
nearest named station from its existing ordered AirKorea metadata query
(`[longitude, latitude]`, `$maxDistance: 1`, limit 6), independently of observation
availability. `getKeco` carries that name in `req.airForecastStationName`; replacing
stale observation lists in `getAirFallback` does not replace this metadata.

Both `AirForecast` and v000903 `AirForecastList` use the observation station for
AirKorea current values, or the retained metadata station for coordinate-provider
current values. A coordinate provider's own `stationName` is never treated as an
AirKorea identity. Missing metadata leaves those responses current-only. No new
metadata query, provider call or write is added to request processing.

KAQ is selected only when it has a supported pollutant with a finite numeric
concentration ≥0 at a valid KST time strictly after now and the current observation.
AirKorea observations retain the observation +24 h horizon. Coordinate-provider
observations use request current-hour +24 h, independently of stale AirKorea
observations. Empty, expired, malformed or invalid KAQ rows and read errors permit
stored AirKorea lookup for the same station. Partial usable KAQ remains KAQ;
sources are selected before insertion and never combined. Explicit AirKorea and
omitted-source requests apply the same usable-row validation. Forecast rows between
a lagging observation and now are excluded even for explicit AirKorea; source
selection and concentration/AQI calculations remain unchanged.

Enrichment keeps current `source`, `last`, readings and attribution unchanged. It
sets `forecastStationName`, actual `forecastSource` and `forecastPubDate` from a
usable displayed row; pollutant and derived AQI slots retain actual `pubDate`.
Strict KST parsing includes `24:00`. The first valid forecast is included even for
pollutants without observations. Existing pollutant/AQI conversion and KAQ daily
summary calculations remain. If neither source has usable future slots, current
values and existing daily bulletins remain without invented hourly forecasts or
new forecast attribution. Store errors remain optional middleware warnings.

See the [selection sequence](diagrams/air-forecast-selection.html),
[editable source](diagrams/air-forecast-selection.json),
[verification](../evidence/tasks/issue-2831/verification.md), and
[rollout/rollback](../operations/air-forecast-fallback.md). Source:
[`getArpLtnInfo`](../../server/controllers/kecoController.js),
[`getKeco`](../../server/controllers/controllerTown.js), and
[`_getAirForecast` / `_insertForecastPollutants`](../../server/controllers/controllerTown24h.js).

## Public API and implemented backend

### Coordinate air-quality forecast (#3072)

When enabled, server1's v000903 coordinate weather response advertises
`airForecastAvailable: true` for a non-Korean viewed location. The ordinary
weather lookup makes no additional forecast call. WebApp (desktop and PWA) and
the native repositories can then request the same viewed coordinates via
`GET /weather/v000903/coord/{lat},{lon}/air-forecast`. Keep the result outside
the saved place weather snapshot. The device country has no bearing on
forecast applicability. The Korean station and stored forecast rules above
continue to serve Korean coordinates.

The separate response sends `Cache-Control: no-store` and either
`{source, attribution, retrievedAt, rows}` or `{available: false}`. Each
`row.at` is an ISO UTC forecast-valid hour. The forecast-only `pollutants`
object holds PM2.5 and PM10 in µg/m³ and available gases in ppm. Google's
universal and named local scales and OpenWeather's 1–5 index are represented
separately under `indexes`. Format UTC values in the viewed weather's IANA
time zone where known. A failed optional read leaves current weather and its
station observation available.

The read-only 2026-11-20 AWS check reported `weather/*` targeted directly to
the server1 spot origin, `MinTTL=0`, and no cookie forwarding. The optional
data use a distinct path, so their cache key cannot alias ordinary weather.
The default server configuration leaves this product disabled. See the
[request sequence](diagrams/coordinate-air-forecast.html),
[editable source](diagrams/coordinate-air-forecast.json), and
[provider budget and rollout](../operations/air-provider-policy.md#coordinate-hourly-forecast).

### Coordinate pollen forecast (#3073)

When `CAMS_EUROPE_POLLEN_ENABLED=true` or `POLLEN_MONTHLY_REQUEST_CAP` is greater
than zero, server1 can advertise `pollenForecastAvailable: true` on an ordinary
v000903 coordinate weather reply. Both default to disabled (`false` / `0`). The
follow-up `GET /weather/v000903/coord/{lat},{lon}/pollen-forecast` resolves the
viewed coordinate's ISO country and location before selecting a provider:

1. **Nine European focus markets (`AT`, `BE`, `CH`, `DE`, `ES`, `FR`, `GB`, `IE`, `PT`) inside the CAMS Europe grid (`30.0°N–72.0°N`, `25.0°W–45.0°E`):**
   When `CAMS_EUROPE_POLLEN_ENABLED=true`, server1 reads hourly Copernicus
   Atmosphere Monitoring Service (CAMS) European pollen concentrations for six
   species (`ALDER`, `BIRCH`, `GRASS`, `MUGWORT`, `OLIVE`, `RAGWEED`) from the
   CC BY 4.0 Open-Meteo AWS Open Data `.om` time-chunk store via HTTP Range
   requests, spending zero Google Pollen reservations. The decoder uses
   server-only `@openmeteo/file-reader` (`GPL-2.0-only`, never bundled into
   WebApp or native clients). Server1 aggregates complete local calendar days
   (`hours` `23–25` across DST transitions, starting from the viewed country's
   local midnight using a 2-hour pre-00:00Z prefix when needed) as daily maximum
   `concentration` in `grains/m3` (`aggregation: "daily-max"`). Out-of-bounds
   territories (e.g. Canary Islands or western Azores) and CAMS failures fall
   back to Google Pollen only if Google is enabled (`POLLEN_MONTHLY_REQUEST_CAP > 0`
   with a valid `GOOGLE_SECRET_KEY`).

2. **Non-European Google-covered markets and fallback (`AR`, `AU`, `BR`, `CA`, `CL`, `JP`, `KR`, `MX`, `NZ`, `US`):**
   When `POLLEN_MONTHLY_REQUEST_CAP` is greater than zero and `GOOGLE_SECRET_KEY`
   is configured, server1 reserves from `pollen:google:m:YYYY-MM` (at most 4,750
   monthly reservations below the 5,000 monthly free usage threshold) and queries
   Google Pollen (`days=5`). Google returns `source: "google"`, `region`,
   `retrievedAt`, and `days` with `day.dateUtc` (the UTC date reported by Google;
   the API does not deliver intraday values for local civil-day conversion).
   Missing indices stay absent (`index` 0–5 when present). Display Google dates
   with their UTC basis. [Google's DayInfo contract](https://developers.google.com/maps/documentation/pollen/reference/rest/v1/forecast/lookup#DayInfo) ·
   [Google's country and species table](https://developers.google.com/maps/documentation/pollen/coverage)

All responses use `Cache-Control: no-store`. Retain the attribution returned by
`attribution` (CAMS/Open-Meteo CC BY 4.0 or Google Maps) at display time. A
concentration in `grains/m3`, a Google index (0–5) and a Korean KMA risk grade
are distinct scales. Colombia and Uruguay are absent from Google coverage; Korea's
existing KMA oak, pine and weed products keep their current route, dates and scale.

WebApp (PWA and desktop) and the native weather repositories read both
`source: "cams_europe"` (`dateLocal`, `hours`, `timeZone`, `unit`, `aggregation`,
`referenceTime`) and `source: "google"` (`dateUtc`) independently of saved
weather, keep provider data out of disk weather snapshots, and reject payloads
aged 24 hours or more. An unavailable response is `{available: false}`; the
normal forecast remains readable. Normal weather and other Google billing totals
have their own paths; external calls by other consumers of the same Google
project are outside the local counter. [Google Maps Platform pricing](https://developers.google.com/maps/billing-and-pricing/pricing)

Both the [standard service terms](https://cloud.google.com/maps-platform/terms/maps-service-terms)
and the [EEA service terms](https://cloud.google.com/terms/maps-platform/eea/maps-service-terms)
give future pollen forecasts a 24-hour storage limit. Retain [Google Maps
attribution](https://developers.google.com/maps/documentation/pollen/policies)
and CAMS/Open-Meteo attribution at display time. See the
[request sequence](diagrams/coordinate-pollen-forecast.html) and its
[editable source](diagrams/coordinate-pollen-forecast.json).

### Météo-France Vigilance by coordinate

`GET /weather/v000903/coord/{lat},{lon}/warnings` is a separate `no-store`
read for metropolitan land departments. Enable it with
`METEOFRANCE_VIGILANCE_ENABLED=true` and configure
`METEOFRANCE_VIGILANCE_API_KEY` on server1. The code defaults to disabled.
The coordinate is validated without rounding and the official French
[administrative API](https://geo.api.gouv.fr/decoupage-administratif/communes)
resolves the containing municipality and department. Points with no match
include ocean and points outside the territory. Four-digit coastal product
domains and overseas bulletins are outside this route's scope.

The [provider adapter](../../server/lib/warnings/franceVigilance.js)
shares one national map refresh among concurrent requests in each worker.
Successful reads are reused for up to five minutes, bounded by product
validity and a 16-hour age ceiling. Failed or regressing refreshes and conflicting snapshot IDs with equal
publication times enter a one-minute cooldown and return unavailable coverage.
Malformed color and phenomenon codes leave the affected coverage unavailable. No provider data enter
the normal weather cache. Météo-France requests have a bounded timeout and
body size. The API key is attached to the Météo-France host only.

The response is `{location, checkedAt, sources, warnings}`. A matching
department sets `location.country` to `FR`; the source reports the actual
department code and, where available, publication and freshness times.
A current source and empty warnings are a successful clear result for the
covered scope. Unsupported and unavailable coverage are explicit. One
incomplete period can produce unavailable coverage alongside independently
validated intervals from another period.

The map provides department-specific warning intervals in UTC. Upcoming
intervals carry their actual onset while `effectiveAt` records the source
product's effective time. For un-timed river-flood maxima, `timing` is
`period-maximum` and `periodStartsAt` and `expiresAt` bound the reported
window. These are summary values without a known hazard onset. French
bulletin text is optional and must match the map snapshot, department,
hazard, severity and validity. Render issuer text as text and show the
official source and publication time.

See the [request sequence](diagrams/france-vigilance.html),
[editable source](diagrams/france-vigilance.json), and
[illustrated API examples](../user/weather-api/france-vigilance/manual.pdf).
The [issuer record](../reference/regional-weather/official-warnings.md#direct-france-sample)
documents the earlier report, product reference and territory resolution.

### Current public-origin check, 2026-11-12 (#2937)

A read-only recheck found CloudFront `weather/*` and `geocode/*` targeting
`tw-svc-spot.wizardfactory.net` directly. This differs from the timestamped
2026-09-20 API Gateway observations below; those are historical, not the current
routing contract. The DNS address was an allocated but unassociated EIP, so the
public first-launch weather requests timed out before conversion or navigation.
After AK authorized attaching the existing EIP to the running service, public
health and Tokyo/Seoul coordinate weather returned HTTP 200. No client/API source,
DNS record, CloudFront behavior or consent logic changed in that recovery.

The [dated artifact and verification record](../evidence/tasks/issue-2937/README.md)
separates submitted-archive, isolated native and WKWebView evidence, with remaining
limits. Use the [first-launch procedure](../operations/ios-first-launch-weather.md)
for public-path, locale and recovery checks. This current observation does not date
or establish the cause of the historical AdMob rejection screenshots. Existing
diagrams retain their dated source/deployment scope; no request-flow redesign is
claimed by the EIP restoration.


Read-only AWS inspection and deployed Lambda code close the earlier missing-gateway gap. See [AWS/code correlation](aws-code-correlation.md) and [request diagram](diagrams/mobile-weather-request.html).

| Boundary | Verified mapping | Remaining limit |
| --- | --- | --- |
| `/weather/{version}/coord/{loc}` | CloudFront -> API Gateway -> weatherbycoord -> geocoder -> EC2 KMA address (KR) or DSF coordinates | Actual provider/EC2 response not probed |
| `/weather/{version}/addr/{address}` | API Gateway -> weatherbyaddr | Deployed handler returns application 501; free-form app fallback is unsupported |
| `/geocode/{version}/coord/{loc}`, `/geocode/{version}/addr/{address}` | API Gateway -> geoinfo Lambda, DynamoDB cache and provider adapters | Provider availability unverified |
| Direct `/v000903/kma/addr/...` | CloudFront default behavior -> service EC2; source mounts KMA pipeline | Host tree 5bca407; selected route files match local |
| Backend `/v000903/kma/coord/:loc` | Source resolves via `API_SERVER/geocode/coord/:loc`, then KMA | Host config resolves public todayweather hostname |
| Backend `/v000903/dsf/coord/:loc` | Weather Lambda selects this for non-KR v000903; source reuses v000902 pipeline | End-to-end result untested |
| Backend `/v000903/geo/:loc` | Source implements KR/world redirects | Not used by inspected weather Lambda dispatch |

Error responses on the weather and geocode paths carry `Access-Control-Allow-Origin: *` for browser (`Origin`) requests through CloudFront since 2026-09-25 (#2584); status codes and `text/plain` error bodies are unchanged. See [CORS on error responses](aws-code-correlation.md#cors-on-error-responses-2584).

Unversioned public variants are also deployed. Weather Lambda defaults them to `v000901`; versioned app requests select `v000903`. It forwards query parameters, derives language from the request header, retries the backend up to three times (3 seconds each), and enriches weather output with geographic fields. A standard Express start alone cannot provide the public Lambda paths. `route.geo.v000903` remains a separate legacy redirect that does not explicitly forward the original query string.

Sources: [server mounts](../../server/app.js), [v000903 router](../../server/routes/v000903/index.js), [geo redirect](../../server/routes/v000903/route.geo.v000903.js), [deployed Lambda excerpts](deployed-lambda-excerpts.md), [AWS evidence](aws-readonly-evidence-2026-09-20.json).

The [service-host inspection](ec2-internals.md) confirms nginx port 80 forwarding to loopback 3000 and ten PM2 API workers. The host configuration selects service mode and DB v2.0. Its deployed tree is older than the local analysis baseline; selected latest-route/Town24h files match, while DSF requester and several other files differ. No end-to-end request was issued.

## Domestic API middleware in order

The [v000903 KMA router](../../server/routes/v000903/route.kma.v000903.js) defines an order-dependent list shared by its address routes; the coordinate route prepends `coord2addr`.

| Phase | Key middleware | Result |
| --- | --- | --- |
| Validate and locate | `checkQueryValidation`, `checkParamValidation`, `getAllDataFromDb` | Unit defaults, address/grid resolution, load town and medium products |
| Short/current preparation | `getShort`, `getShortRss`, `getShortest`, `getCurrent` | Product-specific parsing into request fields |
| Observation correction | `updateCurrentListForValidation`, `mergeCurrentSkyByShortest`, `mergeCurrentByStnHourly`, `getKmaStnMinuteWeather` | Integrate grid, hourly station and minute observations |
| Time alignment / forecast merge | `convert0Hto24H`, `mergeShortWithCurrentList`, `mergeByShortest`, `adjustShort` | Align short/current series and extrema |
| Medium-range composition | `getMid`, `getMidRss`, `convertMidKorStrToSkyInfo`, `getPastMid`, `mergeMidWithShort`, `updateMidTempMaxMin` | Combine past, short and medium daily weather |
| Enrichment | `getLifeIndexKma`, `getKeco`, `getAirFallback`, `getKecoDustForecast`, `getRiseSetInfo`, `insertIndex`, `makeAirInfoList`, `AirForecastList` | UV/pollen/air/sunrise data; provider-chain air when AirKorea has no current observation (#2622, #2628) |
| Presentation | `insertSkyIconLowCase`, `setYesterday`, `getSpecialInfo`, `convertUnits`, `insertStrForData`, `getSummaryAfterUnitConverter` | Icons, comparison and warnings, canonical ranked input capture, requested units, legacy and eligible ranked text |
| Response | `makeResult`, `sendResult` | JSON containing available product fields |

`getRiseSetInfo` copies stored KASI values into `midData.dailyData`. Days without a stored row, or all days when the store lookup fails, get `sunrise`/`sunset` (`YYYY.MM.DD HH:MM`, KST) computed from the request coordinate with the NOAA solar equations; the other KASI fields (`moon*`, twilight, `suntransit`, `locationName`, `locationGeo`) appear only for stored rows. `getLifeIndexKma` adds optional `ultrv`/`ultrvGrade`/`ultrvStr` and `flowerWoody`/`flowerPine`/`flowerWeeds` with matching `Grade` and `Str` fields to `midData.dailyData`; available daily values, including grade zero, are copied to `current`. Invalid or absent grades are omitted, so older clients see their existing fields unchanged. For each day with pollen, `pollenGrade` is the maximum available type grade (0–3) and `pollenStr` is its request-local label (`LOC_LOW`, `LOC_NORMAL`, `LOC_HIGH`, `LOC_VERY_HIGH`). Both fields are also copied to `current`; days with no pollen omit both. Individual `flowerWoody` (oak), `flowerPine` (pine), `flowerWeeds` (weeds) and their `Grade`/`Str` fields appear only with data. The shared `client/www` TodayWeather and TodayAir current-conditions templates read `currentWeather.today.pollenGrade`/`pollenStr` beside UV; tapping the pollen risk button opens an Ionic popup showing only the available types with labels, seasonal explanations and precautions for each type's own grade, never particle counts. Its source is `https://apis.data.go.kr/1360000/HealthWthrIdxServiceV3/` operations `getOakPollenRiskIdxV3`, `getPinePollenRiskIdxV3` and `getWeedsPollenRiskndxV3`; [collection details](weather-collection.md) document day fields and publication timing. TodayAir remains retired; its shared template is maintained for compatibility, without a release claim. `packages/weather-core` maps them to optional `uvIndex`, `pollenOak`, `pollenPine`, `pollenWeeds`; the Web details display available species. The removed `getHealthDay` enrichment does not run, and historical KMA food-poisoning rows stay out of responses. The separate MFDS regional store restores optional `fsn`/`fsnGrade`/`fsnStr` for valid dates under [#2600](https://github.com/WizardFactory/TodayWeather/issues/2600). Activity suitability is not offered.

For administrative-area changes (#2183), the address `areaNo` remains the first
life-index lookup. A typed `LIFE_INDEX_NOT_FOUND` result, returned for missing
records or when stored rows add no valid index to a requested day (for example,
past-date rows left at a retired code), tries the existing
nearest metadata query (`[longitude, latitude]`, `$maxDistance: 0.3`, limit 3),
excludes the failed exact code, and checks each remaining candidate in order.
The first available store result enriches the response and updates
`req.params.areaNo`. Geographic lookup prefers `req.gCoord`, then the address
metadata coordinate. No provider call, metadata write or historical alias
migration occurs. A missing record is optional no-data; exhausted candidates
leave UV/pollen absent. Address-metadata, geographic and life-index store errors stop the search and remain warnings; MFDS
and the weather response still continue. Structured `life-index-area-fallback`
records include session ID, requested/resolved codes or all attempted exact/nearby codes,
cause and result. The existing three-candidate bound can still miss available
indices if old metadata crowds the nearest list; this repair does not establish
nationwide metadata freshness or read-time life-index expiry.

`ControllerTown24h` calls the base `ControllerTown` constructor and overrides selected methods. `getAllDataFromDb` performs parallel product-family loading, with serial reads inside individual groups. It tolerates some missing product reads so later middleware can decide how to proceed. There is no single all-products freshness transaction.

The important ordering constraints are documented in the router itself: current depends on short/shortest; icons precede unit conversion; descriptions and final summary follow conversion. Reordering these functions can change meaning even when the endpoint still returns 200.

KMA output includes `source: 'KMA'`, region/city/town names, publication fields, `short`, `shortest`, `current`, `midData`, `dailySummary`, `airInfoList` or `airInfo`, requested `units`, and a rounded `location` for applicable versions. `ControllerTown24h.sendResult()` applies the daily summary and eligible ranked-row cache limits before returning JSON. `/kma/special` separately sets `Cache-Control: max-age=300` and `Vary: Accept-Language`.

### Current weather text and summary (#2576)

`getKmaStnMinuteWeather` merges KMA station and city observations into
`current`. `makeWeatherType` strips whitespace from Korean source text and
maps KMA wording to existing numeric types. This includes continuous and
intermittent rain and snow, ended precipitation, fog changes, strong snow
showers and compound thunder reports. It reads the ongoing rain or snow
after an ended thunder clause. `천둥번개, 강수없음` maps to dry lightning
with PTY zero. When fog or thunder has ended (types 9 and 57), the legacy
response keeps the district PTY because the report only describes fog or
thunder. An ended thunder report clears lightning. Unknown text yields
`-1` and logs `Fail weatherStr=`.

The merged current display uses an exact observed expression if that
expression still describes the final weather type and a localized label
exists. Other cases use the existing type labels. The isolated text module
covers Korean, English, Spanish, Japanese, German, Portuguese and French.
The app's locale negotiation continues to control available languages,
and the current ranked rows remain Korean. The [KMA city-weather study](../evidence/research/kma-city-weather-2026-12-16.md)
records the source vocabulary and counts. [Text module](../../server/lib/kmaWeatherText.js)

| Existing weather type | Ranked treatment |
| --- | --- |
| 0–3 | Sky fallback |
| 4–7, 10, 11 | Ordinary visibility at priority 4 with dated, fresh station evidence |
| 8, 12 | Dense fog and yellow dust at priority 7, preserved privately when grid PTY replaces the display type |
| 16, 22, 23, 26, 30, 36, 37, 39, 43–46, 48–52, 55, 56, 58, 63 | Existing hazards at priority 7 |
| 13–15, 18–21, 24–25, 29, 32–35, 38, 42, 47, 53–54, 64–66 | Routine precipitation at priority 5 when active PTY supports it |
| 9, 17, 27, 28, 31, 40, 41, 57 | Ended observations carry no active event |
| 59–62 | Calculated wind and thermal rules |

Ranked warnings stay at priority 9 and keep family suppression. For the
legacy combined and weather lines, a nonempty type 0–3 label uses grade 2.5
and type 4 or higher uses grade 3.

`updateWeather` treats `-1` like a missing type:

- With precipitation (pty ≥ 1), types 0–12 are replaced from `pty`: 1 `비`/65, 2 `진눈깨비`/64, 3 `눈`/66, short-term 4 소나기 → `소나기`/25, and nowcast 5 빗방울 → `약한비`/19, 6 빗방울눈날림 → `약진눈깨비`/29, 7 눈날림 → `약한눈`/33.
- Without precipitation (pty 0), `sky` 0–4 gives `맑음`/`구름조금`/`구름많음`/`흐림`.
- A missing or negative pty, or pty 0 with a sky outside 0–4, leaves `-1`. A pty ≥ 1 outside the KMA codes 1–7 keeps type 0 (`맑음`).
- The same fallback applies when there is no station text at all: the city page cell is blank, or hourly station rows are missing and `hourlyMissing` is set ([#2573](#fresh-station-observations-in-current-weather-2573)). In that case `weatherType` stays undefined.

`getWeatherStr` then replaces `current.weather` with the localized label.

`getWeatherStr` returns `""`, never `undefined`, for a missing, negative or out-of-range type. As a result, `current.weather` and world `desc` can be an empty string. `makeSummary` and `makeSummaryWeather` add the weather item only when `weatherType >= 0` and the text is non-empty, so the summary cannot end in `, undefined`. The regression is `node server/test/offline/weather-desc.test.js` (also part of `npm run test:offline`). `weather-desc-response-smoke.js` drives the actual v000903 route through the observed wording and through the `-1` fallbacks via sky, pty 1 and nowcast pty 5. It also covers the case with no station text plus pty 5, and an invalid sky that gives `weather ""`. PTY 4, 6 and 7 are covered by the unit test only.

### RSS fallback contract (issue #2554 local repair)

`getShortRss` first requires an independently valid RSS publication aged 0–24 hours, then compares normalized RSS and usable base short publication timestamps before matching strictly future KST forecast slots. Older RSS is skipped; equal timestamps fill unusable base values; newer RSS replaces selected fields only when the corresponding RSS source is usable. The first RSS slot is included when it is future, including a single-slot result. Date/time matching happens before `convert0Hto24H`, so next-day midnight uses `YYYYMMDD0000` at this boundary.

Both DB versions project `ws` and `wd`. [Wind normalization](weather-collection.md#grid-rss-wind-contract-issue-2554-local-repair) takes place at the service merge boundary, before downstream unit conversion. Missing `wav`, `uuu` and `vvv` leave existing base values intact; the merge does not derive vector components. Every selected source rejects absent/null/non-numeric/nonfinite data and field-specific sentinels. Nonnegative fields accept zero, temperatures accept real negative values above `-50` (including `-1` °C) and reject `-999`, and optional vector components accept values above `-100`. At 06:00 minimum temperature checks `tmn`; at 15:00 maximum checks `tmx` itself.

Later observation and shortest-forecast merges can still supersede RSS values. `shortRssPubDate` records the accepted RSS publication, including equal publication or a result with no matching future slot; it does not prove every response field came from RSS. `currentPubDate` and `shortestPubDate` retain separate freshness meanings. This repair changes neither route ordering nor requested-unit conversion.

Local checks run with `node server/test/offline/rss-wind.test.js` (Node 18+; no DB/provider access). See the [verification record](../evidence/tasks/issue-2554/self-verification.md) for actual response-path smoke coverage and limitations. No production restart/deployment is part of this change; origin/CDN comparisons must follow a separately approved deployment. Unrelated Jeju HTTP 500 and legacy historical placeholders are not explained by this patch.

### Current air summary (issue #2578)

`getSummaryAfterUnitConverter` fills `current.summaryWeather`, `current.summaryAir` and the combined `current.summary`; the app shows the first two as the lines under the temperature. `summaryAir` is built only from pollutant and integrated-index grades in `current.arpltn`. `getKeco` leaves `arpltn` absent when no nearby AirKorea station has an observation within eight hours of the request, and every station is compared with that same threshold. The [air fallback](#domestic-air-fallback-and-the-air-provider-chain-issues-2622-2628) may then fill it; when it does not, `makeSummaryAir` returns an empty string, and `getSummaryAfterUnitConverter` (and the world-weather `ControllerWWUnits.makeSummary`) omit `summaryAir` from the response. Installed app share text checks `hasOwnProperty('summaryAir')`, so an empty string would add a blank line; the app view hides the line either way (`ng-if="summaryAir"`). Weather or life-index grades on `current` (for example `wsdGrade`) are never treated as air grades, and the combined `summary` does not write air fields onto `current`. AirKorea `dataTime` is parsed as KST (`+09:00`), including `24:00` as the following midnight; the strict elapsed window is less than eight hours on every host timezone, independent of DST. Invalid timestamps are rejected. Hourly detail charts also use the shared KST parser and fixed one-hour steps: 25 consecutive slots ending at the latest observation, with `24:00` normalized to the following midnight. Host DST gaps or repeated hours cannot drop or duplicate a KST slot. `makeAirInfo` and `makeAirInfoList` apply the same predicate to AirKorea rows used for current selection; empty or entirely stale stations are omitted when no coordinate fallback succeeds. On successful coordinate fallback, display-only historical restoration below can retain older observed values without affecting current freshness. Regional daily forecasts remain forecasts. Explicit non-AirKorea rows keep the provider chain's own timestamp validation and source attribution. Sources: [summary builders](../../server/controllers/controllerTown24h.js), [combined summary](../../server/controllers/controllerTown.js), [AirKorea merge](../../server/controllers/kecoController.js); checks: `air-summary.test.js`, `air-summary-smoke.js`, `air-freshness.test.js`, `air-freshness-route.test.js` and `air-freshness-smoke.js` under `server/test/offline`.

For an AirKorea station, both detail builders judge freshness once using its newest valid observation; exactly eight hours old is stale. A current station retains its valid retrieved observations in 25 consecutive KST slots from the latest hour minus 24 hours through the latest hour. Invalid dates are skipped and `24:00` is normalized. A stale station's observed detail is omitted. No additional retrieval is made.

### Domestic air fallback and the air provider chain (issues #2622, #2628)

`getAirFallback` runs right after `getKeco` on the v000903 KMA address and coordinate routes. It does nothing when `current.arpltn` holds any AirKorea value. Otherwise it asks the [air fallback](../../server/lib/AQI/airFallback.js) for the town coordinate (`req.gCoord`, else the `townInfo.gCoord` that `getKeco` records; `getKeco` also calls `next()` when the AirKorea lookup fails). This domestic fallback does not change older KMA paths. Overseas DSF and widget requests use the same provider service as described below.

The fallback takes its observation from the [provider chain](../../server/lib/air/providerChain.js) over four [adapters](../../server/lib/air/providers/) with one interface (`fetchCurrent(gCoord, deps, callback)`): Google Air Quality API (`google`), OpenWeather Air Pollution API (`openweather`), Visual Crossing air quality elements (`visualcrossing`) and the WAQI geo feed (`aqicn`). Policy, keys, budgets and operator prerequisites: [air provider policy](../operations/air-provider-policy.md).

- **Order:** while free budgets last, Google → OpenWeather → WAQI (Visual Crossing's free records belong to overseas weather). When every free budget is exhausted: WAQI (no cost), then — only with `AIR_PAID_PROVIDERS_ENABLED=true` — OpenWeather → Visual Crossing → Google, cheapest first. A provider without a key, marked down, or over its budget is skipped without a request. Each provider is attempted at most once per request: one that failed in the free phase is not retried in the paid phase, one that was only skipped by its free budget still is. At most four attempts (about 12 s at the default timeout, plus Mongo time). The first usable observation wins.
- **Request:** one call per provider, 3-second timeout (`AIR_PROVIDER_TIMEOUT_MS`), no retry; the key is never logged, cached or put in a reason, and provider text is not reflected either (WAQI `status` must be a string; unknown values become `status-other`; any exception while reading a body becomes one `invalid-body` failure). `401`/`403` (`auth`) and `429` (`quota`) mark the provider down for 10 minutes for all workers.
- **Acceptance:** an observation at most 8 hours old (and at most 1 hour in the future), from a station at most 30 km away for station data (WAQI; Google, OpenWeather and Visual Crossing are modeled for the requested point), with PM10 or PM2.5. An observation that fails these checks is kept for 30 minutes and re-evaluated per request, while the chain moves on to the next provider.
- **Units:** the [normalized observation](../../server/lib/air/observation.js) holds concentrations — PM in µg/m³, gases in ppm — the units of AirKorea data. Google reports gases in ppb (`ppb2ppm`), OpenWeather and Visual Crossing in µg/m³ (`um2ppm`), WAQI as US EPA sub-indices (`extractValue`). Provider indexes (UAQI, OpenWeather 1–5, `aqius`) are recorded, not used for grades. Grades, strings, `summaryAir` and the integrated index follow the requested `airUnit` as for AirKorea data.
- **Response:** `current.arpltn` in the AirKorea shape with `source` = adapter id (`google`, `openweather`, `visualcrossing`, `aqicn`), `stationName` (WAQI only), `dataTime` (KST `YYYY-MM-DD HH:mm`) and `pm10Value`, `pm25Value`, `o3Value`, `no2Value`, `coValue`, `so2Value`. The observation also replaces the (stale) AirKorea station lists, so `airInfoList` has one entry with the same `source`; its hourly chart has the current hour only, the AirKorea regional daily dust forecast is still attached, and the station-name hourly forecast lookup (`AirForecastList`) is skipped. AirKorea-derived objects are unchanged (`airInfo.source: "airkorea"`, no `arpltn.source`).
- **Budgets:** counters live in the Mongo collection `air.provider.usage` ([model](../../server/models/air.provider.usage.model.js)), shared by all API workers: Google and OpenWeather per UTC month (stop at 95 % of the free cap), OpenWeather also per rolling minute (this minute's calls plus the previous minute's weighted by the part still inside the last 60 s), paid calls per provider per month, and the down markers. A missing counter counts as zero, so a cap of 0 blocks from the first call. Visual Crossing counts its `queryCost` in `vc.usage` and respects `VC_DAILY_RECORD_LIMIT` and the `~provider` marker of #2585. Free counting is read-then-increment and the minute window remains approximate. Paid monthly admission instead reserves a slot atomically before HTTP, after all applicable policy reads succeed. Read/reservation failures deny that paid candidate; concurrent reservations cannot exceed the paid monthly cap. Reservations are not refunded or counted twice; completion accounting retains the reservation month across UTC rollover (D20).
- **Shared cache:** results live in `air.observation.caches` ([model](../../server/models/air.observation.cache.model.js)), one document per 0.01° cell of the town coordinate with the provider recorded, so a second request for the town is served without any provider by any worker. Successful fetches are kept 30 minutes, failures (every eligible provider failed) 2 minutes; a TTL index on `expireAt` removes old documents and readers ignore expired ones. A request that fetched finishes only after the cache write is acknowledged; concurrent requests for one cell in a worker share that fetch, while simultaneous first requests on different workers can each fetch. Cache errors can cause refetches; free-budget reads remain fail-open, while paid policy-read/reservation errors suppress paid HTTP; like the other Mongo reads of the route, a hung Mongo operation is not bounded by the provider timeout.
- **Failures** (no provider configured, timeout, HTTP error, malformed body, stale or distant station, no PM value) leave the response as before, without air. Provider fields of an unexpected type are ignored.

WAQI republishes AirKorea observations for Korean stations; Google, OpenWeather and Visual Crossing model their own values, so they also cover an AirKorea outage. [Sequence diagram](diagrams/domestic-air-fallback.html) · [JSON](diagrams/domestic-air-fallback.json). Checks under `server/test/offline`: `air-chain.test.js`, `air-fallback.test.js`, `air-chain-smoke.js` (v000903 routes with one loopback server playing all four providers) and `air-budget-mongo-smoke.js` (worker processes on a real mongod).

### WAQI station names (issue #2622)

WAQI station names can be full addresses, e.g. `Sasazuka, Shibuya, Tokyo, Japan (甲州街道大原渋谷区)`. A name longer than 20 characters is delivered as its smallest unit: the first comma-separated part without the parenthesized native name (`Sasazuka`, `Ido-dong`). Shorter names such as `Seoul (서울)` are unchanged. This applies to the domestic fallback (WAQI stations) and to the overseas `current.arpltn.stationName` ([helper](../../server/lib/AQI/waqiStationName.js)).

### Forecast precipitation amounts (issue #2583)

Since `VilageFcstInfoService_2.0`, `PCP`, `SNO` and forecast `RN1` are hourly values, often given as categories. The [shared parser](../../server/lib/kmaPrecipitation.js) turns each value into an amount plus bounds:

| Provider value | Stored amount | Bounds | Approximate |
| --- | --- | --- | --- |
| `강수없음` / `적설없음` | 0 | 0 | no |
| `2.0mm`, `1.2cm`, `7` | the number | the number | no |
| `1mm 미만` | 0.5 (half the threshold) | 0 to 1 | yes |
| `30.0~50.0mm` | 40 (midpoint) | 30 to 50 | yes |
| `50.0mm 이상`, `5.0cm 이상` | 50 / 5 (lower bound) | 50 / 5 and up | yes |

The collector stores the amount in `r06`/`s06`/`rn1` (legacy names) and, for a category only, the provider text in `r06Text`/`s06Text`/`rn1Text` (both DB versions). Unparseable text stays `-1`. Rows without text (for example from the older `parseFloat` gather code) are read as exact amounts. DB 1.0 keeps 192 short rows (eight days of hours) instead of 64.

Composition in the v000901–v000903 KMA chains (`ControllerTown24h`). v000705 and v000803 also use `ControllerTown24h.adjustShort`. v000001 shares steps 1, 2, 3 (without the `r06` replacement) and 5, but uses the base `adjustShort`, so it keeps `-1` amounts without `Hours`/`Approx` and has no `convert0Hto24H` (its day window follows its own slot times), and chains without `convertUnits` keep `s06` in cm:

1. `getShort` sums every stored hourly row into its 3-hour slot. Slot T holds hours T-2, T-1 and T, so the next-day 00:00 slot (`2400` after `convert0Hto24H`) holds 22h, 23h and 00h. This is the grouping already used for observations and shortest forecasts. A slot with an amount whose last hour is dry (`pty 0`) takes the precipitation type of its hours (rain + snow → 2, as for observations; otherwise the latest code, e.g. shower 4), so the stored hourly rows never produce `pty 0` with a positive amount. Later merges (RSS, shortest window) set `pty` from their own slot hour, so the combination remains possible there and clients should treat it as valid. `sky`, `pop` and temperatures stay slot-hour values.
2. `getShortRss` labels copied RSS `r06`/`s06` as six-hour amounts (`Hours 6`); the overwrite/fill policy is unchanged.
3. `mergeByShortest` keeps, for a slot with three valid hourly `rn1` values (observed for past hours, shortest forecast otherwise), their total. `ControllerTown24h.adjustShort` uses it as `r06`; it never goes to `s06`. Slots without it keep the `PCP` total. The old sampling and splitting across slot pairs is gone. Since #2620 the same merge also replaces a covered slot's `pop` with the shortest `POP` of the slot hour T, matching the slot-hour `pop` of short rows; when hour T has no valid `pop` (`-1`, or absent on rows stored before #2620) the short value stays. Today's `강수확률` summary and the daily `pop` maximum read the merged slots.
4. Every `short[]` slot leaves `adjustShort` with `r06 ≥ 0` and `s06 ≥ 0`; a slot without forecast hours is a 0 placeholder with `Hours 0`.
5. `mergeMidWithShort` sets daily `r06`/`s06` to the total of that day's slots (hours 01–24). When a six-hour RSS amount is in the day, the daily amount and its fields are omitted.
6. `convertUnits` multiplies `s06` by 10 (cm → mm) as before; it now holds snow only.
7. `insertStrForData` builds `r06Str`/`s06Str`/`rn1Str` from the bounds in the source unit (`10mm`, `~1mm`, `30~51mm`, `50~?mm`, `1cm`). The retired 1/5/10/20/40/70/100 table is removed. A zero amount gets a string only for the matching precipitation type of `pty`.

Response fields (additive; existing names and meanings of the amounts are kept):

| Location | Field | Meaning |
| --- | --- | --- |
| `short[]` | `r06`, `s06` | Forecast rain (mm) / new snow (cm before, mm after `convertUnits`) over the slot |
| `short[]` | `r06Hours`, `s06Hours` | Hourly forecasts summed: 3 for a full slot, 1–2 for a partial slot, 6 for an RSS six-hour amount, 0 for a placeholder |
| `short[]` | `r06Approx`, `s06Approx` | `true` when a category value was used |
| `short[]` | `rn1` | Unchanged: observed rain summed over the slot, on past rows |
| `shortest[]` | `rn1Hours` (1), `rn1Approx` | Hourly forecast rain |
| `shortest[]` | `pop` | Hourly probability of precipitation, % (#2620); `-1` when the row had no valid `POP`, absent on rows stored before #2620. Not copied to `current` |
| `midData.dailyData[]` | `r06`, `s06`, `r06Hours`, `s06Hours`, `r06Approx`, `s06Approx` | Day totals; `Hours` is 24 for a fully covered day |

The web PWA consumes these period/approximation fields (#2598). Observed `rn1` keeps its own period; zero-hour forecast placeholders show probability without an amount. Older responses keep 3-hour short and unqualified daily forecast labels. See [web precipitation display](web-client.md#precipitation-and-snow-d45).

Installed apps print `rn1`, then `s06`, then `r06` when truthy (`client/www/js/app.js`, `controller.forecastctrl.js`); they now show slot totals instead of halves or samples. The days beyond the 3-hour template come from daily snapshots and carry no amounts, as before. The precipitation branch of `_convertWeatherData` still passes `toWindUnit` (unchanged, see [client data contracts](../rewrite/client-data-contracts.md#missing-values-time-and-units-are-compatibility-rules)). Checks: `precipitation.test.js` and `precipitation-smoke.js` under `server/test/offline`.

## World-weather API middleware in order

The [v000902 DSF router reused by v000903](../../server/routes/v000902/route.dsf.coord.v000902.js) performs the following; v000903 mounts it through [route.dsf.coord.v000903.js](../../server/routes/v000903/route.dsf.coord.v000903.js), which only sets `req.dsfFromDayBeforeYesterday` (rows from the day before yesterday, #2585):

1. `checkQueryValidation`, then adapts parameters to `category=current`, `days=2`, `gcode=:loc`, `aqi=airUnit`, `validVersion=true`.
2. `queryTwoDaysWeatherNewForm`: overseas weather retrieval (Visual Crossing since #2585, stored in the DSF-named cache) and shared air-provider retrieval in parallel, including cache fills as described in [collection](weather-collection.md#overseas-visual-crossing-request-time-collection).
3. `convertDsfLocalTime`, `mergeDsfDailyData`, `mergeDsfCurrentDataNewForm`, `mergeDsfHourlyData`.
4. `mergeAqi`, `dataSort`, lower-case icon normalization, `convertUnits`, `makeAirInfo`, `makeSummary`, `sendResult`.

The response shape differs from KMA: world weather uses `daily`, `hourly`, `thisTime`, `pubDate`, location/time-zone context and units, with air enrichment when available. `dataSort` sets `source: "VC"` and the merges write `pubDate.VC` (formerly `DSF`/`pubDate.DSF`). Current apps show a "Weather Data Provided by Visual Crossing" text link when `source == 'VC'`. Released app versions do not recognise `VC`, so a city keeps its stored `source`: released TodayWeather iOS builds set `DSF` for every non-KR current position, and overseas cities stored before the switch keep `DSF`. Those cities show "Powered by Dark Sky" over Visual Crossing data until the app is updated; other overseas cities in released apps show no attribution. Native widgets and push messages show no attribution. Weather retrieval errors propagate to Express unless a stored current record (fresh, or up to 6 hours old) can be served; air misses/failures are tolerated without suppressing weather errors. The frontend chooses the world parser whenever `source !== 'KMA'`, so malformed non-KMA bodies are not automatically rejected at the source discriminator.

Sources: [world controller](../../server/controllers/worldWeather/controllerWorldWeather.js), [world unit conversion](../../server/controllers/worldWeather/controller.ww.units.js), [client parser selection](../../client/www/js/service.weatherutil.js).

### Overseas UV (#2634)

Visual Crossing `uvindex` is requested and carried through the converter, DSF parser
and optional `DsfForecast` current/hourly/daily `uvIndex` fields. The final overseas
`thisTime[]` and `daily[]` rows expose numeric `uvIndex` and mobile-compatible
`ultrv`, `ultrvGrade`, `ultrvStr`. Current UV is the current observation (or the
current-hour fallback); daily UV is the provider's daily maximum. A daily weather
fallback never supplies UV for a missing current/hourly observation.

Only finite nonnegative numbers are accepted, including zero. Missing, null,
non-numeric, nonfinite and negative values stay absent; old cache documents have
no UV default and remain usable until normal refresh. UV does not depend on the
requested temperature/wind units. Request-local translations and the existing
KMA UV grade boundaries/labels are reused; translated strings are not cached.

Existing mobile templates read the daily `ultrv`/grade/text fields (including the
today summary), while the web normalizer accepts both these fields and `uvIndex`.
No native widget UV display is added. The former Dark Sky path did not expose UV,
so this is an additive capability, not a restored pre-migration field. Request
range, `include`, cache policy and number of provider calls are unchanged; actual
billed cost and deployed responses still require separate live verification.

Regression: `server/test/offline/overseas-uv.test.js`; real isolated Mongo/HTTP
smoke: `server/test/offline/overseas-uv-smoke.js`. The Tokyo UV fixture was recorded on 2026-09-29; additional edge cases use
explicitly synthetic UV. A paired live Tokyo request returned queryCost 49 both
before and after adding UV (same last1days/next7days range). Local evidence does
not establish production rollout. [Updated request diagram](diagrams/mobile-weather-request.html).

### Supplemental overseas hourly forecasts (#3071)

The overseas v000903 response can include `hourlyDetails[]`. It contains
future one-hour Visual Crossing values for the viewed location in UTC order.
`at` is an ISO 8601 UTC timestamp. Each row has at least one available metric.

| Field | Unit or definition |
| --- | --- |
| `uvIndex` | UV index |
| `windGustMps` | Metres per second |
| `wbgtC` | Modeled wet-bulb globe temperature in °C |
| `solarRadiationWm2` | Irradiance in W/m² |
| `solarEnergyMjm2` | Solar energy in MJ/m² |
| `severeRisk` | Visual Crossing convective storm score on a 0–100 scale |

The solar fields express radiation and energy. Official warning and
sunshine-duration products have their own sources. Optional unavailable metrics
are omitted. A valid zero remains zero. Pre-extension cache records remain
readable and gain data on a normal refresh. The legacy overseas `hourly[]`
continues to contain three-hour chart rows with existing precipitation
totals. The desktop/PWA weather model and native iOS/Android converters expose
the supplemental series to their data consumers. [Request diagram](diagrams/mobile-weather-request.html) · [Response example](../user/weather-api/hourly-details/manual.pdf).

### Overseas request-time air provider chain (#2628 PR 2)

The active `queryTwoDaysWeatherNewForm` starts the shared [air service](../../server/lib/AQI/airFallback.js) in parallel with weather retrieval. This covers the v000901/v000902 DSF coordinate routes, v000903 (which reuses v000902), and the widget route using that query. A weather cache hit still runs the air branch. These requests no longer read/prune the old `aqi` collection or issue a second legacy WAQI request. Older collector/query methods remain for their existing callers.

Domestic fallback and overseas requests share the same `air.observation.caches` and provider budgets/order, including D20 paid reservation. Cached observations remain in normalized concentrations with their UTC observation instant, independent of response units and timezones. An optional normalized observation in the shared service callback preserves the existing domestic callback result while letting the overseas path format observation time using the response timezone.

Only current air is attached to the current weather row. It is not copied to yesterday, hourly weather, or daily forecasts. Concentrations are used directly; they are not converted to rounded WAQI indices and back. Grades, integrated index, action guides and summary follow the requested `airUnit`. DSF responses carry the actual adapter id in `current.arpltn.source` and `airInfo.source`, with optional plain-text `attribution` on both (also `airInfo.last.attribution`). The `/ww` widget route preserves raw `airSource` and `airAttribution` fields instead of DSF response shaping. Clients own display labels/links and safely render the supplied attribution, including WAQI original agencies; the server does not render branding. Modeled providers have no invented station name. Missing pollutant values remain absent.

No configured provider, unusable air or provider failure leaves the weather response usable without air summary. Weather errors still follow the existing weather error path. The complete optional-air branch, including cache/store waits, has a 4-second default deadline (`AIR_RESPONSE_DEADLINE_MS`, 500–8000 ms). Expiry releases the weather join without air; late results only finish shared-cache work and never mutate the finished request or invoke its continuation again. Early completion clears the timer. The deadline bounds air-added waiting, not geocoding or weather retrieval; per-provider HTTP timeouts remain separate. This is repository behavior, not evidence of production deployment. [Sequence diagram](diagrams/world-air-request.html) · [source](diagrams/world-air-request.json).


## Retry, caching and failure behavior

| Layer | Actual behavior | Consequence |
| --- | --- | --- |
| Client city state | Refresh only when load time is null or older than 10 minutes | Fresh memory state suppresses calls; manual reload bypasses it |
| Client HTTP | Initial request plus recursive timers after 2 seconds; three attempts maximum, default 10-second timeout per attempt | Slow requests can overlap at approximately 0, 2 and 4 seconds |
| Client completion | Success/error clears only that attempt's timer; first callback settles the shared promise | An early error is terminal even if another in-flight request may later succeed; existing requests are not cancelled |
| Backend geocode | 3 attempts with 3-second per-request timeout | Coordinate requests can spend additional time outside the weather database |
| Overseas (DSF-named) cache | Current data window 15 minutes; cached per 0.02° grid cell (about 2 km); reads limited to the last 4 days; v000903 rows from the day before yesterday (hourly through the day after tomorrow 24:00, daily to +7), other versions and `/ww` from yesterday (hourly to now + 48 h); stored yesterday used without hourly completeness checks; per-location Mongo lock; on failure a stored current record up to 6 hours old is served | A cache miss makes one Visual Crossing call (`combined` without yesterday, else `forecast`). The response waits at most 2.5 seconds from the request time, while the lock holder's call may run for 8 seconds and still store its records; lock waiters poll until 2.5 seconds after their request time. A failed fetch blocks the location for 2 seconds; a daily-limit 429 or rejected key stops calls for 10 minutes. A stale fallback is not flagged in the response: clients see its age only through `pubDate.VC` and the current row's time |
| Active overseas air cache | Shared normalized observation per 0.01° cell: 30 min observation / 2 min failure; re-evaluated each request | Independent of weather cache, units and local display time; legacy WAQI cache remains for old query methods |
| Domestic air provider chain (#2622, #2628) | Mongo `air.observation.caches`, one document per 0.01° town cell (ok 30 minutes, failure 2 minutes); budgets and down markers in `air.provider.usage`; shared by all API workers; a fetching request answers after the write | Used only when AirKorea has no current observation; one chain run per cell per period, except simultaneous first requests on different workers |
| HTTP cache | Deployed weather Lambda success max-age=300; geocode success 30 days; CloudFront weather/geocode min/default/max=0/86400/31536000; API stage cache disabled | Origin success headers differ from CDN defaults and client memory TTL; direct legacy routes use a different behavior |

The comment in the client says 1.5-second retries and a nine-second total; the executable code uses 2-second timers and a default 10-second per-request timeout. Document the code. Immediate errors clear the retry timer, so this is not a conventional retry-after-failure algorithm. The wrapper's unused-style three-argument overload also assigns `callback` after setting `timeout=null`; the inspected `_getHttp` path uses the four-argument form and avoids that branch.

On rejected loading/conversion, the controller presents a retry confirmation and records analytics. Existing city state and persistence are separate from successful freshness updates; the source does not establish a comprehensive offline synchronization contract.

## Native widget differences

TodayWeather and TodayAir widgets use Objective-C request code and their own path constants, including unversioned `weather/coord` and v000901 KMA address paths. They read shared preference data created by the app. Apple Watch contains an older extension and bundled web assets; the root README explicitly records a historical watch integration problem. Do not assume that all shipped native clients use the current Angular v000903 contract.

Sources: [weather widget](../../tw.ios/widget/TodayViewController.m), [air widget](../../ta.ios/widget/TodayViewController.m), [storage bridge](../../client/www/js/service.storage.js), [original README](../../README.md).

The TodayWeather expanded view accepts both raw `/ww` dotted dates with selected `tempMin_c/tempMax_c` or `tempMin_f/tempMax_f`, and normalized coordinate/KMA compact dates with requested-unit `tmn/tmx`. It retains six rows and guards short date substrings. The widget target no longer links the unused Cordova archive; the app link remains. See the [source-built display guide](../operations/server2-widget.md) and [#2811 evidence](../evidence/tasks/issue-2811/verification.md). On iOS 18 and later the legacy Today extension is unavailable; UIKit replay does not establish WidgetKit activation.

### Fields read by clients

The [client delivery eval](../../server2/tools/verification/kma_client_eval.py) and its
[wire contract](../../server2/config/contracts/kma-client-wire.v1.json) check these reads.
Both iOS widgets request `v000901/kma/addr`, and the app requests v000903. In
Objective-C, a JSON null becomes `NSNull`, and `intValue` on it aborts the widget,
so widget fields must never be null. The table records the TodayWeather widget lines. The
TodayAir widget has the same request constant and daily date read (`TodayWeatherUtil.m:383`);
its other reads are not mapped. Older app builds and the unidentified callers of the
unversioned path are checked only against the legacy wire profile.

| Consumer | Response path | Type | Source |
| --- | --- | --- | --- |
| ios-widget | `$.cityName` | string | [TodayViewController.m:1580](../../tw.ios/widget/TodayViewController.m#L1580) |
| ios-widget | `$.regionName` | string | [TodayViewController.m:1581](../../tw.ios/widget/TodayViewController.m#L1581) |
| ios-widget | `$.townName` | string | [TodayViewController.m:1582](../../tw.ios/widget/TodayViewController.m#L1582) |
| ios-widget | `$.current.date` | string | [TodayWeatherUtil.m:257](../../tw.ios/widget/TodayWeatherUtil.m#L257) |
| ios-widget | `$.current.time` | number or string | [TodayWeatherUtil.m:259](../../tw.ios/widget/TodayWeatherUtil.m#L259) |
| ios-widget | `$.current.skyIcon` | string | [TodayViewController.m:1603](../../tw.ios/widget/TodayViewController.m#L1603) |
| ios-widget | `$.current.t1h` | number | [TodayViewController.m:1640](../../tw.ios/widget/TodayViewController.m#L1640) |
| ios-widget | `$.short[].date` | string | [TodayWeatherUtil.m:272](../../tw.ios/widget/TodayWeatherUtil.m#L272) |
| ios-widget | `$.short[].time` | number or string | [TodayWeatherUtil.m:274](../../tw.ios/widget/TodayWeatherUtil.m#L274) |
| ios-widget | `$.midData.dailyData[].date` | string | [TodayWeatherUtil.m:383](../../tw.ios/widget/TodayWeatherUtil.m#L383) |
| ios-widget | `$.midData.dailyData[].skyIcon` | string (optional) | [TodayViewController.m:1659](../../tw.ios/widget/TodayViewController.m#L1659) |
| ios-widget | `$.midData.dailyData[].pop` | number (optional) | [TodayViewController.m:1679](../../tw.ios/widget/TodayViewController.m#L1679) |
| app | `$.short[].skyIcon` | string | [service.weatherutil.js:361](../../client/www/js/service.weatherutil.js#L361) |
| app | `$.short[].pop` | number | [service.weatherutil.js:364](../../client/www/js/service.weatherutil.js#L364) |
| app | `$.short[].pty` | number | [controller.forecastctrl.js:234](../../client/www/js/controller.forecastctrl.js#L234) |
| app | `$.short[].rn1` | number (optional) | [controller.forecastctrl.js:253](../../client/www/js/controller.forecastctrl.js#L253) |
| app | `$.short[].fromToday` | number (optional) | [service.weatherutil.js:350](../../client/www/js/service.weatherutil.js#L350) |
| app | `$.midData.dailyData[].fromToday` | number (optional) | [service.weatherutil.js:423](../../client/www/js/service.weatherutil.js#L423) |
| app | `$.midData.dailyData[].skyAm` | string (optional) | [app.js:1277](../../client/www/js/app.js#L1277) |
| app | `$.midData.dailyData[].skyPm` | string (optional) | [app.js:1298](../../client/www/js/app.js#L1298) |
| app | `$.midData.dailyData[].rn1` | number (optional) | [service.weatherutil.js:441](../../client/www/js/service.weatherutil.js#L441) |

The eval is the wire-shape check: JSON types, required wire fields, the consumer reads above
and the observed-history rules. A pass does not show that a body carries everything the client
receives today. Client validation, as AK defined it on 2026-11-07, is
[`kma_client_validation.py`](../../server2/tools/verification/kma_client_validation.py). It
compares a body row by row and field by field with a production capture of the same path and
publications, and leaves out only parts whose provider is slow: air quality, life indices (UV,
pollen, food poisoning) and the KASI extras other than `sunrise` and `sunset`.

## Daily forecast validity (issue #2560)

The mid-land/temperature collectors preserve available day-3–10 fields without
requiring day 3 or day 10. Both storage versions retain publication/region and
optional precipitation probabilities. Mid composition joins by each source's
KST target date, with independent 36-hour publication limits and no future or
mismatched identity. Short daily overlays have a 24-hour publication limit. When primary short data is stale or its publication is absent, a request-local snapshot of fields actually copied from matched short RSS slots supplies daily input. Its own KST publication determines freshness and the publication-date+4 target ceiling. Later mixed-hourly extrema cannot revive untouched stale values; incomplete RSS-only days remain unavailable. The accepted feed timestamp alone is never sufficient.
The seven-day observation history remains; unavailable days are omitted and
listed in additive `midData.dailyStatus.unavailableDates`; under ASOS-primary the list also holds omitted completed days, before the forecast days. The captured day-4
forecast remains September 28, with September 27 unavailable unless an actual
valid source supplies it. Existing v000903 `tmn`/`tmx` output conversion remains.

Legacy **mid RSS is retired**: scheduled collection/storage entry points are
disabled and `getMidRss` passes through without cached overlay. Short RSS remains
independent. No replacement feed or production recovery is claimed.

See the [daily validity diagram](diagrams/daily-forecast-validity.html),
[editable source](diagrams/daily-forecast-validity.json), and
[contract, source policy and operator checklist](../operations/daily-forecast.md).

RSS-only daily fallback omits `r06`/`s06` aggregates: accepted RSS values are overlapping six-hour amounts, not 3-hour slot totals of hourly forecasts ([amount contract](#forecast-precipitation-amounts-issue-2583)). Summing them would overstate the daily amount. Hourly precipitation remains unchanged; missing daily aggregates mean unavailable, not zero.

The daily boundary also reads raw short targets beyond the unchanged hourly41-slot template. DB2 preserves each source document's publication; DB1 stores an optional current-batch `dailySource` snapshot, replaced completely on successful saves. Legacy DB1 documents without it cannot extend daily horizons until normal collection. Each raw slot is validated independently and must provide usable daily extrema/weather; raw rain totals are omitted. Shared weather acceptance/conversion includes both shower labels using existing rain icons. Humidity is optional for short daily summaries. `dailyStatus.healthy` now rejects gaps from today through the last available forecast, with unsupported trailing dates listed separately. A sanitized degraded-health warning is limited to one per minute per process. No new public provenance fields or hourly horizon expansion is introduced.

## Historical observation composition (#2564)

When `ASOS_HISTORY_READ_ENABLED=true`, the shared station middleware also reads the new ASOS cache, independently of the grid DB version. Town coordinates map to the nearest configured city station within 100 km, with station name/ID, distance and mapping method reported. Missing station metadata, coverage or cache reads remain explicit status reasons. The seven complete KST dates end yesterday. The normalized station/time key fills missing hourly fields without requiring temperature itself to be missing; valid grid fields are retained. No provider call or historical write occurs during this read.

The daily merge runs after existing short/observation composition and before units/enrichment. An official daily record uses its own KST date and valid extrema; it survives absent hourly humidity and absent AM/PM weather text. Incomplete hourly-derived daily measurements may be replaced by the valid daily record. Valid complete existing observations/current/future forecasts remain intact. The legacy hourly daily summarizer no longer mutates source timestamps or drops a sparse first noon observation; optional missing quantities remain absent.

`historyStatus` adds D-7..D-1 bounds, missing hourly slots, missing daily dates, optional hourly-field gaps and station/read status. Partial hourly-derived daily rows remain flagged as daily gaps until a complete aggregate or official daily record exists. Existing `midData.dailyStatus` continues to describe forecast coverage; historical observation rows do not require forecast AM/PM text. Stored provenance and contributed field names remain available on recovered observations. The public 41-slot three-hour series and the client's eight-slot comparison offset remain unchanged, as AK confirmed; the visible hourly view does not expand to seven days.

[Recovery diagram](diagrams/historical-observations.html) · [Operator/test contract](../operations/historical-observations.md). Isolated local tests cover real Mongo/loopback HTTP plus actual route and shared client parsers; native mobile runtime and production recovery are separate operator checks.

Actual-data browser validation found that legacy charts print negative rain sentinels as `-1mm`. Final hourly response projection now omits invalid rain fields on rows carrying historical recovery provenance, after internal aggregation/unit conversion; valid zero/measured rain and unrelated rows are preserved. No client update is required for this correction. Internal sentinels remain unchanged, and `historyStatus` still reports missing fields.


### Exact-hour fallback and response latency (#2648)

The shared middleware starts legacy station hourly reads and the opt-in ASOS cache read concurrently after town lookup. It waits at most 250 ms for this fallback stage, then proceeds once; late callbacks cannot mutate that response. This is a scheduling budget, not a bound on total API latency or a database cancellation guarantee. Process-local caches coalesce reads and retain snapshots for 30 seconds (station metadata: 60 seconds); failed reads remain cached for 2.5 seconds. A successful DB callback after the read deadline can warm the same cache entry without re-completing waiting callers; it cannot overwrite a newer entry. Each cache is bounded to 256 entries. Worker processes have separate caches. Database execution uses `maxTimeMS` (2 seconds per legacy/metadata query; existing history-store limits remain unchanged).

Legacy BSON dates encode KST wall-clock components in UTC fields; this compatibility convention requires UTC ingestion and is pinned by a timezone-specific regression, not portable host-local parsing; ASOS history uses real UTC plus its explicit KST key. Both fill only invalid fields at an exact normalized hourly key, preserving valid grid measurements, including zero and negative temperatures. Legacy station rows are labeled `KMA_STATION_HOURLY`, rather than assumed to be validated ASOS records. Recovery contributes per-field provenance; only temperature provenance governs comparison eligibility.

Yesterday is selected from the current observation's date/hour minus 24 hours, including `2400` normalization. Missing temperatures produce an additive `missing: true, comparisonAvailable: false` object with no temperature. Valid temperatures from incompatible sources or stations, and any pair with an invalid current temperature, also set `comparisonAvailable: false` and omit `yesterday.t1h` in the response projection. Older apps compare whenever both temperature fields exist and ignore the additive flag, so omitting the field is required for compatibility. Stored/list observations and other weather fields remain intact. At duplicate `2400`/next-day `0000` identities, selection prefers a valid temperature over an invalid first row; existing weather descriptions remain available. Newer live station temperature replacements carry `KMA_STATION_LIVE` provenance, and retain the established live-current versus same-town grid-yesterday comparison when the live measurement belongs to the current hour and the grid slot is exactly 24 hours earlier. Live/live comparisons require the same station and a 24-hour separation after validating and flooring minute keys. ASOS/grid, differing station/network, stale-hour and invalid-temperature pairs remain suppressed. Hourly/live station-source equivalence is not inferred. Eligibility is computed in Celsius before requested unit conversion. This does not assert spatial equivalence of station and grid weather, change provider collection quotas, or authorize historical backfill.


## Fresh station observations in current weather (#2573)

`getKmaStnMinuteWeather` no longer depends on recent hourly station rows. When `findHourlies2` finds none, `getStnHourlyAndMinRns` marks `hourlyMissing` and still reads minute observations. If the station observation is newer than `currentPubDate`, `t1h`, `reh`, `vec` and `wsd` are replaced by values that pass `_isValidObservation` range checks. Older observations only fill missing or sentinel values, as before. `rn1`, cloud and weather handling are unchanged. The API values before the merge remain in `current.dongnae`, and `liveTime` carries the observation time. This path has no feature flag. Cached responses add delay: the CloudFront default behavior (300–600 s) for direct `/v000903/kma/...` requests, and the weather Lambda's `max-age=300` for the app's `/weather/*` path. See the [operator runbook](../operations/kma-station-observations.md).

D23 response hint: when the overseas air deadline expires with work outstanding, both DSF and `/ww` add top-level `airStatus: {"state":"pending","retryAfterSeconds":3}`. It describes the cutoff state and suggests a delay; the client decides whether to request again. It guarantees neither success nor completion within three seconds. Early success and terminal no-air failures omit it. The hint is request-local, never cached, and late callbacks cannot alter it. No automatic retry or HTTP Retry-After is added.

## Temporary overseas weather unavailability (#2635)

The repository's `tw-svc` gateway (`server/routes/gateway.js`, introduced in #2606)
returns **503 Service Unavailable** when Visual Crossing has an active provider-down
marker or the configured daily record budget prevents a fetch **and no usable
stored current weather is available**. Stored-weather fallback still succeeds.
This describes repository behavior, not a new production deployment observation;
the AWS/Lambda table above retains its 2026-09-20 historical scope.

`Retry-After` is a positive integer number of seconds, capped at **3600**. Its
absolute deadline is the provider marker's `expireAt`, or the next UTC midnight
for the usage day checked. Remaining seconds are rounded down, with a minimum of
one second for the final fractional second or a deadline crossed in transit.
The shared DSF handler passes only `EWEATHERUNAVAILABLE` and `retryAt` in its
internal 503 JSON; the gateway recomputes the delay and sends a generic text body.
It does not immediately retry this typed outage. Public 503 responses retain
`Access-Control-Allow-Origin: *` and `Cache-Control: no-store`. Unclassified
weather failures still map to 501, invalid input to 400 and `(0,0)` to 404.
Existing gateway overload 503 remains `Retry-After: 5`.

Cordova's `WeatherUtil` handles 503 through the same `$http.error` callback as
other HTTP errors; its existing overlapping attempt timers are unchanged. The
checked-in iOS widget does not branch on HTTP status, so plain-text 501 and 503
follow the same response-body parsing path. Neither client is claimed to honor
`Retry-After`. This compatibility assessment is source-based, not a mobile build
or device test. See the [pre-change issue record](https://github.com/WizardFactory/TodayWeather/issues/2635#issuecomment-5884077414).

## Cordova payment removal (#2641)

Google measurement/config follow-up (#2654): the maintained `Util.ga` facade now
sends whitelisted Ionic route screens and authorization observations through
Firebase Analytics rather than retired UA/Fabric. `Monetization` drops raw
labels/identifiers and delegates delivery to native collection/consent. Native automatic
screen reporting is disabled to avoid duplicate Ionic `screen_view`; AdMob
automatic revenue remains the sole `ad_impression` source after account linkage.
GA4 does not export that event to BigQuery, so the queries count `ad_lifecycle`
impressions and revenue comes from the AdMob report by platform and ad format (#2654).
The common weather request emits `weather_fetch` once after its existing retry
chain; the Tab parser records a separate `weather_load` result without address
or coordinate labels. Neither changes API URLs or retry semantics.

TwAds additionally applies validated Remote Config banner enable/delay parameters
over existing consent, enable and screen visibility. First display and opportunity
exposure wait for config completion/failure or the 12-second deadline; a cached
disabled policy hides immediately. Delay is measured from service creation.
Defaults preserve enable/delay policy; offline fetch retains activated cache and delayed callbacks cannot overwrite
policy after the application deadline. Orientation recreation is serialized and
stale callbacks after disabling cannot show. Native load failure releases the
one-shot adapter listeners. The adapter preserves five-second explicit-load
spacing in JS, disables the native interval that otherwise returns silently,
and cancels a scheduled load when removing a banner. See [monetization operations](../operations/monetization.md)
and the advertising diagram below. Console linkage and physical-device evidence
remain separate from these repository implementation facts.

The maintained `client/www` app no longer registers a purchase state, loads a billing controller, or offers purchase, restore, renewal or paid-app links. Both legacy app billing plugin installers were removed from the shared Gulp tasks; `cordova-plugin-inappbrowser` remains unrelated and supported. The config generator discards imported paid-app flags/URLs. AK confirmed there are no existing paid users, so there is no entitlement compatibility service.

`TwAds` enables ordinary ads when its adapter becomes ready and retains in-memory screen visibility requests. Start/guide screens directly request show/hide; native adapter consent and failure behavior are unchanged. `TwStorage` no longer migrates `purchaseInfo`, `storeReceipt` or `twAdsInfo`; existing stale keys are ignored rather than deleted. See the [advertising sequence](diagrams/cordova-advertising.html) and [source](diagrams/cordova-advertising.sequence.json).

Server receipt validation is now retired in the repository by [#2642](https://github.com/WizardFactory/TodayWeather/issues/2642); see the contract below. Historical native bundled web trees are not the modern Cordova build source and are outside this change. The legacy iOS project files still copied by Gulp have their unused StoreKit links and In-App Purchase capability removed. These are repository changes, not a deployment observation.

## Nation air recovery (#2636)

The shared `v000803/route.nation.js` router (also mounted by v000903) retains the
`air` and `weather` arrays. `lib/air/nationAir.js` first reads the latest Mongo
province aggregate for each of the 17 map labels. It uses an AirKorea row only
with valid PM, a KST observation younger than eight hours and no timestamp more
than one hour ahead. Missing/unusable rows or DB read errors invoke exactly the
same `airFallback.getArpltn()` service used by domestic weather, at each province's
fixed representative city point. **Client-requested recovery never calls the
AirKorea API.** It reuses provider order, budgets, down markers, distance/age
validation and shared observation cache without a new AirKorea write.

Up to four points run concurrently under one `AIR_RESPONSE_DEADLINE_MS` budget
(default four seconds), including Mongo reads. At expiry, no new calls start;
late in-flight work may populate the shared cache but cannot change the completed
response. Partial air remains usable and does not fail weather. Fast successful
providers can fill all missing provinces in one response; slow providers may
leave explicit gaps until later requests read the cache. No complete coverage
is inferred from HTTP 200.

Rows keep `sidoName`, `cityName`, `dataTime`, pollutant values and the requested
`airUnit` grades. Additive `source` and `coverage` distinguish `airkorea` /
`province-average` from a global-provider `representative-point`. Fallback rows
also carry `attribution`, `representativeCity` and `{lat, lon}` representative
coordinates. They are point estimates, not nationwide/provincial aggregates.
Additive `airStatus.provinces` lists all 17 names with availability, source and
reason; `airkorea: database-error` differs from `missing`, `stale`, `future`, or `invalid` stored data.
The existing native maps continue to use `air`; physical device confirmation
remains a post-rollout check.

Representative points, in map-label order: Seoul, Busan, Daegu, Incheon, Gwangju,
Daejeon, Ulsan, Suwon (Gyeonggi), Chuncheon (Gangwon), Cheongju (Chungbuk),
Hongseong (Chungnam), Jeonju (Jeonbuk), Mokpo (Jeonnam), Andong (Gyeongbuk),
Changwon (Gyeongnam), Jeju City and Sejong. Exact fixed city-centre coordinates
are in [nationAir.js](../../server/lib/air/nationAir.js). Existing map labels
are preserved. The [recovery diagram](diagrams/nation-air-recovery.html) separates
DB lookup and global-provider recovery from scheduled AirKorea collection.

### Optional measurement consent (2026-10-01 candidate)

`Monetization.init` restores a versioned explicit local grant only when the persisted native collection preference also allows it; missing, false or unreadable native state requires a fresh settings choice. Collection defaults off. Settings offer grant/refusal/withdrawal, with synchronous event-gate closure and serialized native writes that coalesce pending choices. Failed persistence invalidates the old WebView grant; bridge failures compensate with collection off and all consent modes denied before a newer choice runs. If both storage invalidation and native writes fail, the UI reports failure and cannot promise durable withdrawal. The legacy opt-out facade can withdraw but cannot grant. Advertising storage/user-data/personalization remain denied. Native install defaults and explicit iOS plist entries close fresh-install collection before JS startup; upgrade preference overrides still need device evidence. UMP ad choices remain separate from Analytics consent and provider/location/push flows. `ios-ad-privacy.js` applies the iOS ad request rule (#2945: personalized only when App Tracking Transparency is authorized and stored consent allows it; otherwise `npa=1` with the publisher first-party ID off), checks the ATT purpose strings and removes unused generated GTM linking to avoid indirect IdentitySupport. UMP raises the ATT prompt inside the plugin's `initialize`; on iOS the adapter reports ready only after that call answered. Privacy manifests mark device-linked coordinates/IDs accurately; these source constraints do not certify whole-app runtime tracking. [Operating review](../operations/store-privacy-review.md) records remaining archive/network/retention/deletion gates.

## Server payment retirement (#2642)

The repository no longer mounts `/check-purchase` in **v000705, v000803,
v000901, v000902 or v000903**. The shared receipt validator, `in-app-purchase`
SDK and obsolete live receipt test are deleted. Startup no longer configures or
initializes billing. The exclusive `config.platforms` block is removed, including
`APPLE_PASSWORD`, `GOOGLE_PUBLIC_KEY`, `PLAY_STORE_API_ACCESS_TOKEN`,
`PLAY_STORE_API_REFRESH_TOKEN`, `PLAY_STORE_API_CLIENT_ID` and
`PLAY_STORE_API_CLIENT_SECRET`. Google geocoding and push settings remain.
SDK-only XML signature/parser dependencies are removed from the lockfile; shared
HTTP and root JWT dependencies remain.

There is no replacement/tombstone route. After existing middleware continues,
GET and POST to each former URL return the existing **404 HTML** unmatched-route
response. `app.js` creates `Error('Not Found url=' + req.originalUrl)` with status
404. Its three-argument handlers are not Express error middleware, so Express's
default error handler produces the response: test/development includes the
error stack; production uses the generic `Not Found` body.

**v000803 POST authorization still precedes matching**: without a bearer token
and body ID it returns the existing 500 `Not found id.` response; valid login
credentials return a token. A request admitted by that middleware reaches the
404 fallback. OPTIONS still follows the existing CORS preflight (204). This
retirement does not change authorization, weather/geocode/push mounts, KMA
middleware order, units or response conversion.

The [sequence](diagrams/server-payment-retirement.html) and its
[Archify source](diagrams/server-payment-retirement.json) show the conditional
fallthrough. The [isolated checks](../../server/test/offline/README.md#server-payment-retirement)
compare all five GET/POST URLs with unmatched controls in test and production
modes and exercise adjacent route boundaries. These are repository/runtime
facts with offline collaborators; production deployment and store-console
changes remain operator-owned and were not executed.

See the [verification record](../evidence/tasks/server-payment-retirement/verification.md) for commands and isolation limits.

## Domestic food-poisoning forecast (#2600)

After KMA life-index enrichment, the domestic controller independently reads MFDS
regional forecasts by request province/district. Exact district values take
priority over province rows per date. The merged Gwangju/Jeonnam province resolves
by district; ambiguous merged-province requests omit the optional fields.
Only current KST today..+2 dates within the source's own three-day interval are
eligible. Old, future or malformed records remain absent. No weather row is
created for a missing date.

`midData.dailyData` receives `fsn` in percent and page-threshold `fsnGrade` (0–3);
`_appendLifeIndexToCurrent` copies today's fields and `insertStrForData` generates
localized `fsnStr` for daily/current rows. Missing stores, read errors or the
independent two-second deadline preserve weather HTTP success; late store results
cannot mutate completed responses. The request never fetches MFDS. Both domestic
storage versions use this separate region/date reader. Existing app food-poisoning
rows remain compatible. See the [operating contract](../operations/food-poisoning.md)
and [design diagram](diagrams/food-poisoning.html).

MFDS reads defensively choose the newest publication within the district or province scope, retaining district priority. Incheon old 중구/동구/서구 requests without an exact provider row use the province row; split districts are not inferred from these names alone.

The pollen popup also binds `LOC_POLLEN_{OAK,PINE,WEEDS}_INFO` and `LOC_POLLEN_ADVICE_0` through `_3` according to each present type's grade, with `LOC_POLLEN_SOURCE` attribution. These client descriptions add no response fields. All keys exist in the six client and server locales.

## AirKorea image forecast dates (#2756 local candidate)

When `airForecastSource=airkorea` selects stored image forecasts, `dataTime` and
`pubDate` remain KST display strings. New AirKorea BSON `date` fields encode the
KST frame hours as UTC instants. The characterized 05/11/17/23 image cycles start
at cycle hour plus one in KST; each pollutant uses its own decoded frame count.
Later original publications can reuse images without relabelling their dates.
Malformed or uncharacterized cycle times are rejected during collection. The app's default KAQ selection and KAQ writer
are unchanged. Local decoder/storage replay is not public API or device recovery.
See [collection](weather-collection.md#airkorea-image-derived-hourly-recovery-2756-3384)
and [operations](../operations/airkorea-image-forecast.md).

## Newly geocoded town coordinates (#2782)

Legacy `controllerTown._findTown` keeps a process-local list of plain town objects.
After the existing Korea-area check accepts a newly geocoded town, it converts
`gCoord.lat` and `gCoord.lon` to numbers before cache insertion, asynchronous save
and callback. Mongoose casts the separate saved document; it does not cast the
plain cached object. First use, cache reuse and a persisted `lean()` reload now
supply the same numeric contract to `controllerTown24h.makeResult`, which keeps
the existing v000901+ three-decimal `location: {lat, long}` rounding.

Existing cached towns are returned unchanged. Empty lists and geocoder failures
keep their errors. Invalid or out-of-area geocoder results retain their existing
uncached, unsaved return path. Save failure still logs and keeps the accepted town
in memory; the response does not wait for persistence. This change neither adds
provider calls nor changes coordinate order, schema or DB data-version behavior.

The [isolated verification record](../evidence/tasks/issue-2782/verification.md)
links the Mongoose-aware regression and local HTTP/Mongo smoke. Production
incidence and deployment remain unverified.

## Forecast narrative response extension (#2798)

Existing nationwide KR weather adds national `forecastNarrative` at the root;
representative-city items omit duplicate regional copies. Existing assembled domestic
KMA weather uses the resolved province, for both address and coordinate requests:
Seoul/Incheon/Gyeonggi share109, and other provinces use their official regional office.
The shared town sender covers v000901, v000902 and v000903; older raw formats and
foreign/unknown regions keep their existing response contracts.

The object contains `stationId`, `region`, true UTC `announcement`/`expiresAt`, original
`text`, `language:ko`, `source:KMA` and `textFormat:plain`. It is additive and optional:
missing/invalid/expired/read-failed data never fails weather, and no provider is called
during a weather request. `/kma/special` remains types1–4. Original provider prose is
untrusted plain text, not HTML, and retains its original Korean/embedded units.

No client parser, template or translations change in this server feature. Existing
mobile clients ignore the new field; displaying it requires a later app update under
[#2803](https://github.com/WizardFactory/TodayWeather/issues/2803). The current manual
shows isolated API responses, not a deployed mobile UI. See [operations and verification](../operations/kma-forecast-narrative.md)
for office mapping, cache/expiry, production readback and rollback boundaries.

### Historical air chart during coordinate fallback (#2831 extension)

After successful `getAirFallback`, both single/list builders restore the existing selected nearby station history into the preceding 24 hourly slots. This uses the already retrieved list, with no new DB/provider call. Slots strictly precede the provider current hour; invalid/non-hour KST times, unnamed/other-source rows, other stations, negative/nonfinite values and older rows are skipped. Partial pollutants and zero remain valid; duplicate hours take the first valid concentration per pollutant. The existing converter calculates indices/AQI from cloned inputs in the requested air unit. Numeric restored slots carry `source: airkorea` and their actual `stationName`; `date` is the normalized KST hour (`24:00` becomes next midnight). Minute-based provider placeholders are replaced by matching past hour, so chart indexing stays compatible. Current `last`, source/attribution and its exact-minute slot remain unchanged. Future stored forecast selection/publication is independent. Missing history remains a gap; the installed chart displays its existing 24-slot subset.

Historical restoration also retains a valid pollutant absent from provider current. Its past series has real observed values, while current remains unavailable (`-` in the existing partial-data client list); no current reading is fabricated.

## Native Android home-screen widgets

Each Android widget placement stores an automatic or manual refresh preference. Launcher events request hourly updates for places displayed by automatic widgets. A manual tap requests its own place. Both paths check access, reuse the app cache and share a persistent one-hour interval between widget attempts for the same place. Network-fetching WorkManager jobs require `NetworkType.CONNECTED` (keeping only one pending refresh while offline), while display redraws and expiry redraws remain unconstrained so offline updates still render cached readings or the expired prompt without consuming the one-hour attempt budget. Each admitted attempt issues one GET and does not emit `weather_fetch` analytics telemetry. The widget keeps cached readings after a failure, and the next main-app visit can supply newer data through the shared repository.

The four native widgets use the app's place-keyed weather repository. Each cached entry carries its retrieval time and may carry a temperature unit. The widgets can read older entries without the unit, displaying degrees without a Celsius/Fahrenheit label until a fresh response supplies it.

The clock widget reads the selected place's optional `timeZoneId` from the same cache entry. The repository stores `Asia/Seoul` for KMA and a recognized `timezone.timezoneId` from a world weather response. Older KMA entries also resolve to `Asia/Seoul` from their cached source. Android's native clocks show the time and date in that zone, including daylight-saving changes and local midnight, without a weather request. If the zone is unknown, the clock shows a dash and omits the date while the forecast stays visible. Forecast hours come from the provider. The update stamp uses the phone's time zone. [Weather repository](../../android/core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/WeatherRepository.kt) · [Widget clock](../../android/app/src/main/java/net/wizardfactory/todayweather/widget/WeatherWidgets.kt)

Only a main-activity visit renews the device-local 120-hour window. The expiry worker redraws offline; Android controls when it runs. The [access lifecycle](diagrams/android-widget-access.html) shows the product rule. See the [widget sources](../../android/app/src/main/java/net/wizardfactory/todayweather/widget/) and [launcher guide](../user/android-app/widgets/README.md).


## Apple Watch app and complications

The native Watch app and its WidgetKit complication extension (#3325, watchOS 10.0 and later) are independent clients of the same v000903 contract; the historical `applewatch/` extension described under [native widget differences](#native-widget-differences) is not used. The [iOS README](../../ios/README.md#apple-watch-3325) lists the targets and build settings, and the [specification](../../specs/issue-3325.md) defines the screens.

- **Request.** `WatchWeatherClient` builds the URL with the shared `WeatherRequests` builder: `GET {TWServerURL}/weather/v000903/coord/{lat},{long}` with the six unit query pairs and `airForecastSource=kaq`, for the Watch's own fix (normalized) and for a saved place. The phone syncs only places with coordinates, so the builder's address paths are not reached by the current sync. The request has `Accept-Language` from the Watch's languages, no URL cache and a 10-second timeout. There is no device identity header and no new endpoint. `TWServerURL` comes from the same `Private.xcconfig` as the iPhone app; empty, the Watch sends nothing.
- **Where the requests start.** The app refreshes at its first start, when it becomes active and its data needs it, on a complication route, on retry, after a place or unit change and when connectivity returns after a network failure. The complication extension fetches only for a saved place (it has no location of its own; for 현재 위치 it reads the app's cache) and asks WidgetKit to reload after 30 minutes, which the system may delay. Nothing guarantees a periodic wake-up.
- **Cache and deduplication.** The app and the extension share the App Group `group.net.wizardfactory.todayweather` on the Watch, in an isolated key space: `watch.v1.selection`, `watch.v1.units`, `watch.v1.savedPlaces`, `watch.v1.syncRevision` / `watch.v1.syncUpdatedAt`, and per place `watch.v1.snapshot.<id>`, `watch.v1.snapshotSeq.<id>` and the in-flight lease `watch.v1.inflight.<id>`. Writes hold a file lock (`watch.v1.store.lock` in the group container). A request joins a matching in-flight request in the same process; across processes a 15-second lease bound to the place, fix and units lets a peer wait for the other process's result instead of sending a second request. A snapshot records its request identity (selection, coordinates or address, units) and fetch time; a late response for another place or units is not stored as the current place's weather.
- **No phone visit limit.** The iPhone `WidgetStore` and its five-day `WidgetVisit` window do not apply: the Watch never reads the phone's visit time, and first use, 120 hours and day six follow the same rules. The iPhone widget's visit contract is unchanged.
- **Freshness.** Current temperature and air are judged by their own observation time: up to 1 hour normal, over 1 through 3 hours dated, beyond 3 hours expired (갱신 필요, the face hides the value), with 5 minutes of clock-skew tolerance. Overseas VC responses carry no observation time ([field contract](../design-system/apple-watch/qualification.md#field-to-screen-contract)), so `observedAt` stays `nil`: the face suppresses the live-looking current value (`시각 미상 · 확인 필요`), W1 shows 시각 미상, and the cached reading expires 3 hours after its fetch. Rain rows keep their source interval and expire at their own end; an attributed KMA cycle is reused for up to 12 hours after its issue time, an unattributed VC cycle only for one hour after a live fetch and never from a persisted copy.
- **Phone catalog sync.** The iPhone sends its enabled saved places with coordinates and the six units as the WatchConnectivity application context (`tw.watch.settings` payload, `tw.watch.schema` 2, `tw.watch.revision`). Revisions only increase; the Watch applies a payload only when `(revision, updatedAt)` is strictly newer, replaces the whole catalog atomically and drops cached snapshots of removed or edited places. `WatchPlaceIdentityRegistry` on the phone keeps a place's Watch identity across reorders and name or address edits; identities that leave the catalog are retired (`retiredIDs`) and never reused. The phone's selected place is not sent: a phone change never overrides the Watch's selection, and a selected place that a newer catalog removes is reported as removed (W4/W5) rather than replaced. The Watch works without any sync.

Sources: [Watch client](../../ios/Core/Sources/TWWatch/WatchWeatherClient.swift) · [store](../../ios/Core/Sources/TWWatch/WatchSnapshotStore.swift) · [freshness](../../ios/Core/Sources/TWWatch/WatchFreshness.swift) · [rain formatter](../../ios/Core/Sources/TWWatch/WatchRainFormatter.swift) · [timeline planner](../../ios/Core/Sources/TWWatch/WatchTimelinePlanner.swift) · [sync types](../../ios/Core/Sources/TWWatch/WatchPhoneSync.swift) · [phone sender](../../ios/TodayWeather/Weather/WatchSharing.swift) · [complication timeline](../../ios/TodayWeatherWatchWidget/TodayWeatherWatchWidget.swift)

## Translation coverage for weather prose (#3440, #3441)

Server1 resolves `Accept-Language` against its supported catalogs before choosing
the native response or looking up cached translations. KMA narratives use the
existing station mapping, Korean source text, publication and expiry from #2798.
France Vigilance and Spain AEMET retain their original provider tags, identifiers,
source URLs, effective times and expiry. AEMET uses its native Spanish or English
variant when available for that request. A native response keeps its original
shape and skips translation substitution.

For non-native requests, `forecastNarrative.translation` describes `text`, and
each coordinate warning may describe `headline`, `description` and `instruction`.
The warning's `language` remains the exact original tag, such as `es-ES`. The
same tag appears in `translation.sourceLanguage`, and `targetLanguage` is the
resolved base language. Example warning excerpt:

```json
{
  "language": "es-ES",
  "description": "산간 대설 경보\nCota de nieve en 1.000,5 m.",
  "translation": {
    "sourceLanguage": "es-ES",
    "targetLanguage": "ko",
    "fields": {
      "description": {"status": "partial", "renderLanguage": null}
    }
  }
}
```

| Status | Eligible prose occurrences substituted | `renderLanguage` |
| --- | --- | --- |
| `translated` | All, with at least one | Resolved target language |
| `partial` | Some | `null` |
| `fallback` | None, including an unavailable or expired lookup, timeout, or source-only mode | Exact source tag |

Coverage counts occurrences in each field. Blank, numeric-only and standalone
measurement lines do not count. Fields without eligible prose and objects
without applicable fields omit metadata. Older servers return the same
`language` and text fields without `translation`. Clients can keep reading
those fields and treat absent metadata as unknown coverage. Status reports
cache substitutions, and original-text UI remains part of #2803.

Only validated cache entries can substitute text. HTTP uses a bounded cache
read and queues misses without calling the translation provider. Narrative and
warning text remains plain with existing whitespace and line boundaries.
`/v000903/kma/special` continues to escape substituted HTML comment text and
returns its existing shape without translation coverage. Its time and weather
strings remain plain.

### Units in cached translated prose (#3446)

KMA Special, KMA `forecastNarrative`, France Vigilance and Spain AEMET apply
physical unit preferences only to lines substituted from the validated translation
cache. Native provider prose, unmatched source lines and source-only responses keep
their original text and units. KMA Special still uses its HTML comment response
without coverage metadata. Structured forecast values and warning push text use
their own existing contracts.

| Query key | Exact choices | Translated measurements |
| --- | --- | --- |
| `temperatureUnit` | `C`, `F` | Explicit Celsius and Fahrenheit readings and changes |
| `windSpeedUnit` | `m/s`, `km/h`, `mph`, `kt`, `bft` | Recognized speeds and gusts. A point speed may map to a Beaufort class. A class cannot supply an exact speed. |
| `pressureUnit` | `hPa`, `mb`, `mmHg`, `inHg` | Recognized pressure values |
| `distanceUnit` | `km`, `mi` | Explicit distance and visibility. Metric visibility may remain in metres. |
| `precipitationUnit` | `mm`, `in` | Recognized rain and snow depths or rates. Metric snow depth may remain in centimetres. |

Server1 inspects the original query before applying structured defaults. An absent,
repeated or invalid key preserves the unit for that quantity. Nation forwarding
preserves the original occurrences. Recognized rates retain their denominator.
Elevation, snow altitude and wave height retain their source units. Temperature
changes use the scale factor alone. An explicit reading uses the scale factor
and offset. An otherwise validated measurement without conclusive reading or
change context keeps its original unit. The validator recognizes attached
verbal temperature signs across the supported languages. When the translated
line spells out the sign, it keeps that wording and unit together.
Conversions round ties away from zero, to one decimal place or two for inches and
inHg, and use the request locale's decimal separator. A threshold must be exactly
representable at that precision. If rounding would turn a nonzero value into zero
or merge distinct range endpoints, the measurement keeps its original unit.

The validator binds measurements to their role, qualifier, direction, time and
identifiable location. It distinguishes a rate from an amount over a stated
time window and recognizes localized degree symbols, including AEMET's `ºC`.
Whole clauses can move with their values. If an attribution
is ambiguous, the line falls back to the source even on a cache hit. The cache
stores validated source-unit text under a validator revision and shares that text
among callers with different unit settings. The reader validates and formats each
hit once for that request. A 300 ms budget covers the cache wait and the request's
validation and formatting, including any source-language groups. Lines beyond the
time and input caps keep the original text and contribute to fallback coverage.

Android and iOS send effective warning settings on KMA Special and coordinate
warning requests. WebApp sends the five effective settings on those two warning
paths and continues to request canonical structured weather and nation values.
Warning state and delayed results are scoped to the current request locale and
preferences. Personalized server responses use `Cache-Control: private, no-store`
where they could otherwise be cached, and WebApp bypasses its service worker
cache for the warning paths. iOS bypasses its local URL cache for requests
carrying `no-store` or `no-cache`. The current CDN's production behavior requires
verification during release. Server2 parity should consume the same five original
unit keys and preserve this source and coverage contract.

[Translation unit flow](diagrams/translation-units.html) · [Diagram source](diagrams/translation-units.json)

## Spain AEMET CAP data

Server1's existing `GET /weather/v000903/coord/{lat},{lon}/warnings` route selects AEMET when the exact viewed coordinate matches a qualified Spanish Meteoalerta zone. Other points can use the existing France adapter when enabled. `AEMET_WARNINGS_ENABLED` defaults to false. The public warnings feed uses no key. The separately configured OpenData key is for authorized verification and other OpenData products.

The AEMET adapter follows the first official national Atom archive link, verifies the declared archive revision and the inventory of all 233 official zone identifiers, and atomically replaces its worker-local snapshot. A five-minute lease bounds rechecks on demand. For a selected zone, the reported lease also ends at the last surviving issuer validity boundary. An unchanged archive cannot extend that boundary. Worker requests coalesce within each process. The gateway can prewarm active non-native targets from matching Spanish prose in the same snapshot used for an English response. The alternate prose stays internal and the prewarm makes no second AEMET request. Failed refreshes return unavailable outside the lease and use a bounded cooldown. There is no intermediary caching of the coordinate response. Separate source time, effective time, onset and expiry allow consumers to distinguish upcoming warnings, current empty coverage and unavailable coverage.

WebApp desktop/PWA and native iOS/Android can read the response through their existing transport boundaries. The decoded result retains its requested coordinates. Web search and GPS keep their unrounded warning point across saved place restoration without changing ordinary weather keys. Reevaluate expiry and source freshness when consuming a retained response. The ordinary weather cache does not confer warning status. This integration adds no page or notification behavior.

[AEMET CAP request flow](diagrams/aemet-cap.html) · [Diagram source](diagrams/aemet-cap.json) · [Official warning contract](../reference/regional-weather/official-warnings.md) · [API manual](../user/weather-api/aemet-cap/manual.pdf)

## Deep links and share URLs (`link.todayweather.ai`, #3092)

Native iOS, native Android, and the Web PWA replace legacy Branch (`twa.app.link`) share URLs with canonical HTTPS deep links hosted on a dedicated static edge domain (`https://link.todayweather.ai`), governed by [specs/deeplink.md](../../specs/deeplink.md) and verified cross-platform against [specs/deeplink.golden.json](../../specs/deeplink.golden.json).

### Host isolation

- **`https://link.todayweather.ai` (deep-link host only):** serves `/.well-known/apple-app-site-association` (iOS Universal Links) and `/.well-known/assetlinks.json` (Android App Links) directly with HTTP `200` and `Content-Type: application/json` (no redirect), redirects recognized routes `302` to `https://app.todayweather.ai/...` (or OS store campaign links when `?fallback=store` is set on mobile User-Agents), and returns `404` for unknown paths ([infra/deeplink/route-request.js](../../infra/deeplink/route-request.js)).
- **`https://todayweather.ai` and `https://app.todayweather.ai` (no app-link association):** neither host serves `.well-known` app-link files, preventing in-app policy links (`/mobile/privacy.html`, `/mobile/support.html`, `/mobile/terms.html`) and deliberate PWA visits from looping back into the native apps.
- **`todayweather://` (internal widgets and Android web-fallback handoffs only):** native clients retain iOS `todayweather://widget?place={id}` ([WidgetSharing.swift](../../ios/TodayWeather/Weather/WidgetSharing.swift)) and Android `todayweather://{index}` ([Share.kt](../../android/app/src/main/java/net/wizardfactory/todayweather/Share.kt)) for home-screen widgets, and Android also accepts `todayweather://link.todayweather.ai/{pathAndQuery}` from the web fallback's "Open in app" `intent://` link ([#3219](https://github.com/WizardFactory/TodayWeather/issues/3219)) while excluding custom schemes from external share output.

### Share generation and native entry contract

- **Share output (`ShareMessage`):** iOS ([DeepLink.swift](../../ios/Core/Sources/TWDomain/Share/DeepLink.swift), [ShareMessage.swift](../../ios/Core/Sources/TWDomain/Share/ShareMessage.swift)) and Android ([DeepLink.kt](../../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/share/DeepLink.kt), [ShareMessage.kt](../../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/share/ShareMessage.kt)) emit `/place/{slug}` (Hourly or `?view=daily`) or `/air/{slug}` (optional non-default `?pollutant=...`) for catalog matches within `0.04°`, `/loc?lat=...&lon=...` with 3-decimal coordinate rounding for other finite coordinates, and `/open` as fallback. Existing Branch links are to be kept during a post-release grace period for historical shared messages (policy; their redirects were not re-checked in #3098); post-install deferred deep linking is intentionally unsupported ([D35](../rewrite/decisions-and-open-questions.md)).
- **Native entry and unsaved places:** inbound `link.todayweather.ai` links (iOS `NSUserActivityTypeBrowsingWeb` in [AppScenes.swift](../../ios/TodayWeather/AppScenes.swift) and [AppLaunch.swift](../../ios/TodayWeather/Shell/AppLaunch.swift); Android verified `https://link.todayweather.ai` `autoVerify` intent filter plus `todayweather://link.todayweather.ai/...` web-fallback handoffs in [Share.kt](../../android/app/src/main/java/net/wizardfactory/todayweather/Share.kt) with `FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY` filtering in [MainActivity.kt](../../android/app/src/main/java/net/wizardfactory/todayweather/MainActivity.kt)) close transient overlays, select a matching enabled saved place within `0.01°` (excluding the moving current position on links), or open one in-memory unsaved place ([UnsavedPlaces.swift](../../ios/Core/Sources/TWData/UnsavedPlaces.swift), [LinkPreview.kt](../../android/core-data/src/main/kotlin/net/wizardfactory/todayweather/core/data/LinkPreview.kt)) with a header star to save it. Location links arriving on `S01` temporarily bypass onboarding without writing to persisted `places[]` until saved.

### Observed rollout status (2026-11-26, #3098)

- **Verified live:** `scripts/deeplink-live-smoke.mjs` passed against `https://link.todayweather.ai` (`.well-known/*` `200` `application/json` zero-redirect, `302` content and `?fallback=store` redirects, `404`/`405`), non-association was confirmed on `todayweather.ai` and `app.todayweather.ai` (with `200` on `/mobile/{privacy,support,terms}.html` and `/`), and live browser verification on `https://app.todayweather.ai` confirmed catalog matching, `/loc` ephemeral preview with add/share/QR controls, and mobile Android (`intent://`) and iOS (`?fallback=store` + Smart App Banner) app-open links. See [web client](web-client.md) for PWA details.
- **Physical device checks (2026-11-26, [#3098](https://github.com/WizardFactory/TodayWeather/issues/3098)), builds of `master` `fb1b136ee`:**
  - iOS: TestFlight 2.0.4 (1) (App Store distribution signing with `applinks:link.todayweather.ai`) on an iPhone XR. Links opened through the system URL handler from an XCUITest runner (`XCUIDevice.shared.system.open`).
  - Android: a release build signed locally with the release key on a Galaxy S21+, installed with `adb install -r`; it was not uploaded to Play. The app is not enrolled in Play App Signing, so Play delivers the same certificate, the one in `assetlinks.json`; `adb shell pm get-app-links` reported `link.todayweather.ai: verified`. Links opened with `am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d <url>`.
  - On both: `/open`, `/place/seoul?view=daily`, `/loc?lat=37.556&lon=126.979&name=…`, `/air/seoul?pollutant=pm25`, `/nation/weather` and `/warnings` opened the app on the expected screen in cold and warm starts; `todayweather.ai/mobile/{privacy,support,terms}.html` and `app.todayweather.ai/` stayed in the browser; the share button's message carries the current place's `link.todayweather.ai` URL.
  - Fresh install (iOS on the iPhone after reinstalling from TestFlight; Android on an emulator with the same signed build): a place link opened an unsaved preview without `S01`; without an add the next start showed `S01`; `/nation/weather` kept `S01`; the star completed onboarding.
  - Widget (iOS on the iPhone; Android on the emulator): a widget set to another place than the app's selection opened the app on the widget's place.
  - Tapped in a messaging app: iMessage on the iPhone (`/air/seoul?pollutant=pm25`) opened the app directly. Samsung Messages on Android (`/warnings`) opened Samsung Internet (next item).
  - In-app browsers keep the link: KakaoTalk on Android (link tapped in a chat) and NAVER on iOS (opened with `naversearchapp://inappbrowser`) showed the web fallback, and its "앱에서 보기" opened the app on the shared screen.
  - Substitutions for the gate in #3098, not yet accepted (AK's decision before #3098 closes): a locally signed APK instead of a Play Internal Testing install, and an emulator instead of the phone for Android's fresh install and widget.
- **Browser hand-off on Android ([#3219](https://github.com/WizardFactory/TodayWeather/issues/3219)):** Samsung Messages opens a tapped link in Samsung Internet explicitly (`VIEW` with the browser's component), so App Links are not consulted and the web fallback appears. Chrome and Samsung Internet sent the original `intent://…;scheme=https;…` "앱에서 보기" link to Google Play even with the app installed. The web app now emits `scheme=todayweather` (#3220). With production web `b26ed2ce9` (live since 2026-11-26) and an Android build containing #3220, links opened in Chrome and in Samsung Internet (started explicitly, as Samsung Messages does) handed off to the app on the shared screen. In one Samsung Internet session the old service worker still served the `scheme=https` build until its update prompt was accepted. Android 2.0.1 opens the app from the new link without its route; the route needs an Android release containing #3220.
