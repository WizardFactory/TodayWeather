# Weather assistant architecture

TodayWeather implements six read operations for location resolution, weather,
precipitation, air quality, activity advice and location comparison. The
standalone service and the native engines use the same synthetic data, civil-time
vectors and decision oracles. Each reads and validates the Weather API response
independently. WebApp and installed app links offer an optional detail view
after the answer. [Request sequence](diagrams/weather-assistant.html) ·
[Release verification](../operations/weather-assistant.md)

## Entry points and access

| Entry | Request and response |
| --- | --- |
| General MCP | `/mcp/v1` supports the 2026-07-28 request metadata binding and the 2025-11-25 session binding. Tool results include localized text and structured data. The optional MCP Apps resource requires both server configuration and the host's declared capability. |
| Google MCP profile | `/mcp/google/v1` uses a separate opt-in, stateless 2025-11-25 binding with a stable tool list. The entire result is serialized JSON in TextContent. |
| Native public-name fallback | `POST /v1/places/resolve` requires a configured HTTPS authority and a separate short-lived app grant. An explicit public-name miss can use this route when the adapter is configured. The body contains language and a public query with optional hints, or one scoped reference. An exact authenticated catalog match can include a separate public catalog point. |
| iOS | With `TW_WEATHER_ASSISTANT` compiled in, `WeatherReadIntent` and the App Shortcuts provider request an on-device read using a local entity or an explicit public place. The app target omits assistant registration by default. |
| Android | With `twWeatherAppFunctions=true`, six AppFunctions and their generated inventory are packaged. Their service and private preview are enabled on API 36 and later. The default APK omits the assistant service, inventory and resources. |
| WebApp | Existing catalog and verified public point links open the weather or air view after an explicit action. The desktop and standalone PWA exercise the same detail contract. |

The Node service binds to loopback. The default entry point has no active
routes. A trusted HTTPS ingress must preserve the configured authority and
route. The service requires an independent, audience-bound, expiring bearer
grant. The two MCP profiles and the native lookup have separate access checks.
Place selection references are short-lived and scoped. A caller-provided
coordinate label cannot establish sharing permission. The service requires
independently verified sharing or a verified public catalog point.

Native saved places and current fixes resolve inside the app. The on-device
path revalidates saved identity, permission, lock state and fix freshness.
The default native compositions have no authenticated remote place lookup.
The optional native transport sends explicit public queries only. It accepts a
point only from a validated exact catalog envelope, and falls back to
clarification if the lookup has no usable match.

## Weather evidence and answers

The service reads a fixed Weather API origin and allows only the versioned
coordinate route and supported supplemental paths. Disabled providers,
unapproved use or attribution, invalid places and unresolved times stop the
affected read. Time resolution uses one request instant, IANA local calendars
and half-open windows. Repeated times can prompt for an offset. Missing or
reversed intervals do not produce a substitute forecast.

Facts carry a source, time span, coverage, retrieval time and verified expiry.
A missing issue or observation timestamp remains a typed gap. Retrieval time
cannot replace it. The overseas supplemental hourly array preserves real
temperature, apparent temperature and bounded precipitation accumulation. Zero
and missing values have different meanings. The current producer omits
unqualified precipitation probability. Legacy chart clients still receive
their existing series. [Hourly wire contract](mobile-api.md#supplemental-overseas-hourly-forecasts-3071)

A decision requires eligible facts and a policy approved for the criterion.
The bundled policy is a conformance policy. User-facing advice and rankings
remain withheld without an approved policy. A gap in required weather, time
or terrain evidence suppresses the affected decision. The known facts and
reasons remain available.

Answers support Korean, English, Japanese, Spanish, Portuguese, German and
French. Discovery metadata and host-language availability have their own
scope. Output can contain an allowlisted public preview. Details for a saved
place use an in-process action and require the appropriate local authorization.
Private point coordinates, labels and app identifiers are excluded from
external links and service observations. Opening an existing link leaves
saved places and settings intact.

## Source

- [HTTP composition and access](../../services/weather-assistant/src/http) and [standalone listener](../../services/weather-assistant/src/standalone.ts).
- [Wire contract and shared fixtures](../../services/weather-assistant/README.md).
- [iOS intent and runtime](../../ios/TodayWeather/Assistant) and [Swift evaluator](../../ios/Core/Sources/TWDomain/Assistant).
- [Android AppFunctions](../../android/app/src/assistant) and [Kotlin evaluator](../../android/assistant-domain).
- [Deep-link edge routing](deeplink-edge.md) and [WebApp](web-client.md).
