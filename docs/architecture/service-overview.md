# Overall service structure

## Product lifecycle

**2026-09-28 — TodayAir retirement confirmed by AK.** TodayAir is no longer operated. This is the confirmation date; the actual shutdown date was not provided. Retained TodayAir source, build variants and provider configuration are historical artifacts, not evidence of an active service. TodayAir is excluded from push-service restoration and credential renewal.

**2026-11-20 — TodayWeather operating scope confirmed by AK.** The maintained clients are the WebApp in PWA and desktop modes (`web/`, `packages/weather-core/`), native iOS (`ios/`) and native Android (`android/`). Server1, the legacy Node.js backend under `server/`, owns current backend delivery. Rust server2 under `server2/` is its planned successor. The Cordova client has left ongoing operations; its code and release instructions remain available for historical reference. **2026-11-26:** AK decided on 2026-11-26 that no new Cordova build will be released on any store, including a fallback or rollback build. Installed Cordova versions (Android 1.1.x, iOS 1.1.x) keep running until users update to the native apps. The earlier TodayAir retirement also applies.

The [Korean solar-term plan](../../plans/issue-3050.md) applies this scope to #3050: server1 supplies the ranked daily summary and the complete annual calendar to the maintained clients, with the same API contract planned for server2.

## System shape

The repository contains the Node.js/Express weather backend, the Ionic 1/AngularJS/Cordova app source shared by TodayWeather and TodayAir, and native client projects including the SwiftUI TodayWeather app under `ios/`. The backend contains API serving, scheduled data gathering, scraping, and push workers in one codebase. `SERVER_MODE` selects background work; it does not select which HTTP routes exist.

[Interactive overview](diagrams/service-overview.html) · [Collection detail](weather-collection.md) · [Request detail](mobile-api.md)

## Components and ownership

| Area | Responsibility and entrypoints |
| --- | --- |
| `server/bin/www`, `server/app.js` | HTTP listener; Express middleware, MongoDB connection, API mounts, mode-dependent background startup |
| `server/routes/v000001` … `v000903` | Versioned APIs; newer routers reuse selected older handlers rather than copying every endpoint |
| `server/controllers/controllerManager.js` | Domestic product scheduling, self-HTTP `/gather/*` dispatch, normalization and saving |
| `server/controllers/controllerTown.js`, `controllerTown24h.js` | Load domestic products, merge observations/forecasts, add air/life indices, convert units and summarize |
| `server/controllers/worldWeather/` | World-weather API assembly, overseas cache/fill (DSF-named; Visual Crossing since #2585), AQI and historical collection machinery |
| `server/lib/` | Provider HTTP/XML/JSON access (Visual Crossing in `lib/VC`), KMA scraping, units and image parsing |
| `server/models/` | Mongoose weather, geographic, push and purchase-related models |
| `client/www/js/` | App startup and screens; `WeatherUtil` HTTP/conversion, `WeatherInfo` city state, `TwStorage` persistence |
| `client/package.json`, `client/config.xml`, `client/scripts/` | TodayWeather build since #2605: Cordova 13 from npm scripts (`www`, `build:*`, `build:*:release`), release files fetched from S3, prepare hooks for AdMob IDs and iOS tracking settings ([client README](../../client/README.md#historical-cordova-mobile-application)) |
| `client/gulpfile.js`, `tw.*`, `ta.*` | Legacy product/platform build variants (TodayAir, widgets); copy configuration, resources and native projects. App billing installers and native purchase declarations removed in #2641 |
| `ios/TodayWeather/`, `ios/Core/` | Native TodayWeather for iPhone and iPad (iOS 17.0+). The app uses SwiftUI; the Swift package owns weather and push requests, domain logic and storage. See the [iOS README](../../ios/README.md). |
| `tw.ios/`, `ta.ios/` | TodayWeather/TodayAir native shells, Objective-C widgets, platform web assets |
| `applewatch/` | Older WatchKit application/extension and its own bundled web assets |

Sources: [server entry](../../server/app.js), [server package](../../server/package.json), [Ionic dependency](../../client/bower.json), [build variants](../../client/gulpfile.js), [Cordova build](../../client/package.json).

## Regional experience in maintained clients

The [#2613 regional UX](../../specs/issue-2613-regional-ux.md) has two inputs.
Resolved device region controls shell availability, including the Korean Air tab
and nationwide menus. A managed region comes from the device locale tags.
An absent or unmanaged region uses the international shell. The viewed city's
country and coordinates control forecast priorities, warning sources and wind
map centering. A Korean device viewing a city abroad retains its four-tab shell.

The WebApp shares its regional policy and weather adapters with
[weather-core](../../packages/weather-core/). Android uses
[core-domain and core-data](../../android/), and iOS uses
[TWDomain and TWData](../../ios/Core/). Web provides Hourly, Daily and Overview,
with Air added in Korea. Native provides Locations, Hourly and Daily, with Air
added in Korea. Outside Korea, app startup resolves a saved Air preference to
Hourly. Users can inspect available air data in place from the forecast.
Server1 supplies the base weather and optional regional data through the
[coordinate contracts](mobile-api.md#regional-forecast-consumers-2613).
Each client applies freshness and presence rules before rendering optional data.
The diagram pins Web, Android and iOS source evidence to integration
revision `f1da91e2`, which includes the iOS regional shell and forecast.

[Regional architecture diagram](diagrams/regional-ux-2613.html) ·
[Editable diagram](diagrams/regional-ux-2613.json)

## Runtime modes

In the issue-2563 checkout change, [app.js](../../server/app.js) first loads
[config/env.js](../../server/config/env.js): dotenv reads `server/.env` before
Express and configuration imports. The path is independent of the working
directory, and existing process variables take precedence. A missing file is
allowed; other read failures stop startup with a sanitized error. This is a
repository startup change, not a new observation of the deployed EC2 process.
See [server configuration](../../server/CONFIGURATION.md) for syntax, runtime compatibility,
provider-key applicability and local-file protection.

The [configuration](../../server/config/config.js) defaults to `SERVER_MODE=local`, bind address `127.0.0.1`, and port `OPENSHIFT_NODEJS_PORT`, then `PORT`, then `3000`.

| Mode | HTTP routes | Automatically started background work |
| --- | --- | --- |
| `local` (default) | All normal mounts | `startManager()` and `startScrape()` |
| `gather` | All normal mounts | `startManager()`; listener timeout extended to 24 hours; opt-in station minute/hourly collectors (`KMA_STN_MINUTE_ENABLED`, `KMA_STN_HOURLY_ENABLED`) |
| `scrape` | All normal mounts | `startScrape()` |
| `push` | All normal mounts | `ControllerPush.start()`, `AlertPush.start()` (MongoDB store; with `PUSH_STORE=sqlite` use `bin/push-worker` instead, #2626) |
| `service` | All normal mounts | None of those background loops |

[Startup conditions](../../server/app.js) and [HTTP listener](../../server/bin/www) establish these facts. The source alone does not establish process count; the [service-host snapshot](ec2-internals.md) separately observes ten API cluster workers in service mode. `local` starts two consumers of the manager's shared in-memory task array. There is no durable message broker or distributed scheduler in that path.

## API surfaces and the external boundary

`app.js` mounts `/` and `/v000001`, plus `/v000705`, `/v000803`, `/v000901`, `/v000902`, `/v000903`, `/ww`, `/req`, and `/health`. `v000903` combines current KMA handlers with reused DSF, push, purchase and summary handlers. Per-route inventory (mount map, handlers, gating, consumers and traffic): [API endpoint catalog](../rewrite/api-endpoint-catalog.md#mount-map).

The Cordova mobile source requests `/weather/v000903/coord/...` and `/geocode/v000903/coord/...`. Since #2606 the server also implements the shapes with traffic in [`server/routes/gateway.js`](../../server/routes/gateway.js), but CloudFront keeps routing them to API Gateway until the cutover ([spec](../../specs/issue-2606.md)). Authorized AWS inspection establishes CloudFront -> API Gateway production -> Lambda. Deployed weather Lambda geocodes coordinates using DynamoDB/provider adapters, then forwards KR to `/{version}/kma/addr/...` and other countries to `/{version}/dsf/coord/...` at `http://tw-svc-spot.wizardfactory.net`. That hostname resolves to the current service EC2 instance. Lambda source is outside this repository; service-host SSH now identifies nginx, ten PM2 cluster workers and checkout `5bca407` with config/logger edits; see [EC2 internals](ec2-internals.md). See [AWS/code correlation](aws-code-correlation.md) for evidence, address-route 501, cache policies and exact version handling.

The backend also calls `API_SERVER/geocode/v000903/coord/...` (unversioned before #2606) in its direct coordinate-to-KMA-address route. Its deployed configuration resolves `API_SERVER` to `http://todayweather.wizardfactory.net`; this separate call must not be confused with weather Lambda's internal geocoder.
Sources: [URL builder](../../client/www/js/service.weatherutil.js), [placeholder client config](../../client/www/client.config.example.js), [latest router](../../server/routes/v000903/index.js), [backend geocode dependency](../../server/controllers/controllerTown24h.js).

## Persistence and identity

| Data family | Representation / access |
| --- | --- |
| Domestic current, short, shortest | Legacy grid documents use `mCoord={mx,my}`, `pubDate`, and time-series arrays with sentinel values; `DB_DATA_VERSION=2.0` selects newer KMA controllers on supported reads |
| Domestic medium range, RSS, station and air products | Separate product models, region/forecast-zone/station relationships, then read-time merge |
| Overseas weather (`DsfForecast`) | Geographic `geo=[longitude,latitude]`, provider timestamps, time offset, Dark Sky-format current/hourly/daily objects converted from Visual Crossing; upsert by `geo` + `dateObj`; `vc.fetch.locks` holds short per-location fetch locks and a provider-down marker; `vc.usage` holds daily provider-call counters |
| AQI | Geographic/station data with an independent freshness check and pruning |
| Client state | In-memory cities plus JSON localStorage; Cordova app preferences mirror data for native sharing |
| Push | Device registrations/settings persisted on the server; push processes request weather and send notifications |

See [legacy model](../../server/models/modelCurrent.js), [v2 model](../../server/models/kma/kma.town.current.model.js), [DSF model](../../server/models/worldWeather/dsf.model.js), [client storage](../../client/www/js/service.storage.js) and [push controller](../../server/controllers/controllerPush.js).

App coordinates use `{lat,long}`; server geography often uses `{lat,lon}`; Mongo geospatial arrays reverse that order. Unit conversion and time-zone conversion occur at several boundaries, so neither array order nor temperature units should be inferred from UI display values.

## Other service paths

- Push registration uses versioned REST endpoints; delivery runs in `push` mode and requests weather from `SERVICE_SERVER`. Delivery uses Firebase for FCM tokens, including iOS, with legacy GCM retained for Android. Direct APNs has been removed; see the [push contract and deployment observations](push-notifications.md). [Push client](../../client/www/js/service.push.js), [scheduled push](../../server/controllers/controllerPush.js), [alerts](../../server/controllers/alert.push.controller.js).
- Purchase validation is retired (#2642): the five versioned `/check-purchase` mounts, validator, payment SDK and its six exclusive platform settings are removed. Requests follow existing unmatched-route behavior after middleware; v000803 POST authorization remains ahead of matching. The Cordova app and shared Gulp tasks removed billing (#2641). See [retirement contract](mobile-api.md#server-payment-retirement-2642), [sequence](diagrams/server-payment-retirement.html) and [build selection](../../client/gulpfile.js).
- Air forecast image processing and S3 helpers exist alongside the weather pipeline. A CloudFront invalidation helper exists, but its periodic manager dispatch is commented out; current CloudFront existence/routing is established separately by AWS evidence. [Manager](../../server/controllers/controllerManager.js), [S3 helpers](../../server/s3).
- Localization uses server `i18n` and client Angular Translate; analytics and advertising are app concerns, separate from the weather HTTP wrapper. [Client utility](../../client/www/js/service.util.js), [app](../../client/www/js/app.js).

### Native anchored banner recovery (#3529)

Android and iOS classify first-load AdMob errors by SDK domain and code. A
network error releases the strip at the shell's next stable transition. An
eligible report at least 120 seconds after failure opens one retry for that
owner and width. Android can also reopen the width on resume. The shell must
lay out the matching uncovered strip before the retry starts, subject to the
existing 5-second request spacing. No fill, other first-load failures and a
failed retry suppress that width until eligibility or the owner resets. SDK
refresh failures leave the loaded banner under the usual visibility rules.
[Android implementation](../../android/README.md#ads-usage-analytics-and-crash-reports-an-15),
[iOS implementation](../../ios/README.md#ads-analytics-consent-and-crash-reporting-in-15),
[Android ad delivery](diagrams/android-ad-delivery.html).

## Platform and deployment evidence

### Native TodayWeather for iOS

The native app in repository revision `9bc9ec8f` uses the existing TodayWeather
bundle ID and reads Cordova state from WebKit local storage and the App Group
preferences suite. It writes native state atomically and exports compatible state
to the App Group for a separately built Cordova fallback. That fallback is not to be released on any store (AK, 2026-11-26). It reuses the existing
device ID for registration. See [app startup](../../ios/TodayWeather/AppScenes.swift),
[native storage](../../ios/Core/Sources/TWStorage/AppStateStore.swift),
[device identity](../../ios/Core/Sources/TWStorage/DeviceIdentity.swift) and
[hand-back](../../ios/Core/Sources/TWStorage/HandBackWriter.swift).

The client uses the configured legacy server for versioned weather, geocode,
nation, warning and push requests. Weather coordinates and geocoding use the same
public path families as Cordova. The request test also checks the documented
exceptions, including the unsupported free-form weather address path and the
separate photo feed. The native client posts alarm settings through the existing
push API and receives notifications through Firebase Cloud Messaging. See
[weather request builder](../../ios/Core/Sources/TWDomain/Forecast/WeatherRequests.swift),
[request-path tests](../../ios/Core/Tests/TWDataTests/RequestPathsTests.swift) and
[push service](../../ios/TodayWeather/PushService.swift).

The interactive overview shows the native app's source-level weather and geocode
connection alongside the AWS routing observed on 2026-09-20. Native distribution
and the physical-iPhone release checks are tracked in the
[release issue](https://github.com/WizardFactory/TodayWeather/issues/2968).

### Legacy platform projects

The iOS widgets are independent HTTP consumers: their constants include `weather/coord`, `v000901/kma/addr`, and `ww/010000/current/2?gcode=`. They share preferences with the app but do not simply reuse the current Angular request builder. Bundled `www` trees can differ from `client/www`; treat them as platform snapshots until a build proves synchronization. [Weather widget](../../tw.ios/widget/TodayViewController.m), [air widget](../../ta.ios/widget/TodayViewController.m).

The [historical Travis configuration](../../.travis.yml) specifies Node 6.13, `cd server && npm install && npm test`, copies release configuration from S3, and configures Elastic Beanstalk deployment on `master`. [`.ebextensions`](../../server/.ebextensions/01_add_cors.config) modifies nginx CORS configuration. These are checked-in deployment recipes, not evidence of current environments. Gulp references release configuration files outside `client/` that are absent from this checkout; the checked-in client base URL is `https://localhost`.

AWS routing and deployed Lambda behavior are now documented in [AWS/code correlation](aws-code-correlation.md). [Service EC2 inspection](ec2-internals.md) now records the actual API worker inventory, service mode, DB version 2.0, remote database-target sockets and deployed source differences. Separate gather/Mongo server internals, release app configuration and provider success remain unverified.

### Optional S3 push coordinator (#2626)

With `PUSH_STORE=s3`, service workers forward push registration routes over a private
Unix socket to one `bin/push-coordinator`. It owns S3 writes, restored in-memory
minute/region indexes and bounded FCM HTTP v1 delivery. `SERVER_MODE=push` is rejected
in this mode. The existing gather warning collector exports its normalized feed only
with `PUSH_WARNING_FEED_ENABLED=true`; warning sends also require `WARNING_PUSH_ENABLED=true`.
Both flags default off. See [S3 push design](push-s3-design.md) and [operations](../operations/push-s3.md).
