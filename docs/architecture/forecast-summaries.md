# Forecast summary consumers

Use this table to check which clients are affected before changing a field in `current`. It describes the source tree. Installed builds and cached responses may predate these changes.

## Which fields reach each surface?

| Consumer | `summary1st` and `summary2nd` | `summary` | `summaryWeather` | `summaryAir` | `summaryForDate` |
| --- | --- | --- | --- | --- | --- |
| [iOS Hourly and Daily](../../ios/Core/Sources/TWDomain/Forecast/ForecastScope.swift) | First and second rows | Legacy combined or fallback text | Legacy first row | Legacy second row | Checks older combined text |
| [Android Hourly and Daily](../../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/forecast/ForecastScope.kt) | First and second rows | Legacy combined or fallback text | Legacy first row | Legacy second row | Checks older combined text |
| [iOS](../../ios/Core/Sources/TWDomain/Share/ShareMessage.swift) and [Android](../../android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/share/ShareMessage.kt) forecast sharing | Recheck both rows on tap | Fallback if weather text is absent | Legacy weather text | Optional line with legacy weather | Checks older combined text |
| Native air tab sharing | — | Fallback if weather text is absent | Weather text | Optional line with weather | No ranked selection |
| [Android air widget](../../android/app/src/main/java/net/wizardfactory/todayweather/widget/WeatherWidgets.kt) | — | — | — | Wide layout with room for text | — |
| [Android weather widgets](../../android/app/src/main/java/net/wizardfactory/todayweather/widget/WidgetReadings.kt) and [iOS widgets](../../ios/WeatherWidget/) | — | — | — | — | — |
| [Apple Watch snapshot](../../ios/Core/Sources/TWWatch/WatchSnapshotProjector.swift) | — | — | `weatherSummary` payload, falling back to `weather` | — | — |
| [WebApp weather header](../../web/src/Weather.tsx) on desktop and PWA | First and second rows | Valid dated fallback only | — | — | Checks older combined text |
| [WebApp weather and air panels](../../web/src/Weather.tsx) | — | — | — | Provider note when station readings are absent | — |
| [Server air notifications](../../server/controllers/controllerPush.js) | — | — | — | Current air message | — |
| Installed Cordova [forecast](../../client/www/js/controller.forecastctrl.js) and [share](../../client/www/js/controller.tabctrl.js) | — | Fallback | First row | Optional second row | — |
| [KMA origin](../../server/controllers/controllerTown24h.js) and [gateway](../../server/routes/gateway.js) caches | Metadata bounds freshness | Legacy text | Legacy weather | Optional air | Gateway consumes and strips older markers |

A dash means the consumer does not use that field for the indicated purpose. Widget forecasts use structured readings. The Watch projection describes what the phone sends and does not imply that a complication displays the text. The Android air widget can use `aqiActionGuide` when the air summary is absent.

## How clients choose rows

[Server1](../../server/lib/kmaRankedSummary.js) owns ranking and fills vacancies for eligible Korean-language domestic KMA v000903 requests. With one event, the daily high and low fill the second row. With no events, the server uses yesterday’s temperature difference and sky, then the high and low, subject to available data. The second row can carry any eligible fact. Keep `summaryAir` dedicated to air quality.

The server can append a compatible fact to either single-fact row within
20 characters in the requested unit. A daily high/low, multi-hazard count
or two-part timing such as `비, 11시쯤 잠시 그침` already fills the row.
The forecast header supplies the place name above the location-free ranked
warning, and native shares supply it in their city line. Clients display
each complete string and use its primary metadata for expiry and actions.
[Observation and timing rules](mobile-api.md#eligibility-and-cache)

Each string travels with its own `summary1stMeta` or `summary2ndMeta`. Clients check the fact ID, kind, request context and validity interval. Show the first row alone if the second is missing, duplicated or incompatible. Never add a legacy air line to a ranked first row. In either position, air opens air details and a warning opens the warnings list. Other kinds are plain text. Native forecast sharing avoids repeating the daily range when a row already contains it.

When the first row is unusable or has expired, the header follows the client’s legacy rules.

- **Native** uses a valid dated Korean KMA `summary` alone. Otherwise it uses `summaryWeather` (or an unmarked `summary` when weather text is missing) and optional `summaryAir`. An invalid dated string cannot become undated fallback text.
- **Web** accepts legacy combined text only for its marked KST day. Without valid rows or a valid dated message, the header omits the summary. The separate air panel still works.

The #3464 forecast presentation uses the selection result for both Hourly and Daily. An eligible Korean pair keeps its original wording, order, actions and expiry. Otherwise, eligible structured rows use canonical values and their own time and source proof. The compatibility path handles older responses. The display uses civil dates for daily ranges and reference-time labels for readings whose instant has a reference basis. Native forecast share evaluates the same presentation again on tap, including a verified warning when current weather is unavailable.

Supplement eligibility is scoped to the viewed place, request and source receipt. The foreground deadline includes the next decision boundary and supporting-evidence expiry. Resume, route return and source replacement can also change the result. The weather and air panels continue to expose the underlying time, station, model and warning intervals.

## Rollout and compatibility

Deploy the backend first and verify public coordinate responses before releasing clients. The backend retains [the combined summary](../../server/controllers/controllerTown.js), weather and air calculations and omits the old date marker. Older native clients ignore the additional rows. The WebApp before #3473 needs the date marker and can temporarily lose the header summary. An updated client can still read older dated responses. The annual solar-term endpoint is independent.

See the [API and lifetime rules](mobile-api.md#korean-ranked-forecast-rows-and-annual-solar-terms) and [web client](web-client.md) for details.
