# Push notifications

[Open the interactive push diagram](diagrams/push-notifications.html) · [Editable JSON](diagrams/push-notifications.json) · [Monthly request report](../evidence/aws/api-traffic-2026-09-22.md)

The app stores alarm/alert settings through a REST API. Independent background workers later select due settings, request weather, and submit a notification to a provider. The diagram's app-settings and notification-handling boxes represent two roles of the same mobile application.

Repository baseline: `c9220de35fe31838e10e692494731b90106b0f65` plus the issue #2565 working-tree compatibility changes below. Source behavior is distinct from production observations. CloudFront push routing was checked on 2026-09-22; read-only follow-up on 2026-09-24 found historical push checkouts on the gather host but no running push process in the inspected inventory. Provider acceptance and actual device delivery remain unverified. Repository content and diagram UI are in English.

Credential-free module loading (#2589): requiring and constructing `controllerPush.js` needs neither an APNs certificate nor Firebase service-account JSON. Direct APNs is removed; `pushProviders.firebase()` reads Firebase credentials and initializes an app only when FCM delivery uses it. The [offline load regression and real-dependency smoke](../../server/test/offline/README.md#credential-free-controller-loading-2589) enforce this loading contract. Successful loading does not establish notification delivery or a gather-host update.

## App settings and API contracts

Native iOS and Android post to `/v000903/push-list` and use `/v000903/push` for token replacement and deletion. Each app reads the registration list from its local app state. The older Cordova [Push service](../../client/www/js/service.push.js) used version v000902 and local `pushData2`. [Swift registration](../../ios/Core/Sources/TWStorage/PushRegistration.swift), [Kotlin registration](../../android/core-storage/src/main/kotlin/net/wizardfactory/todayweather/core/storage/PushRegistration.kt).

| Request | Purpose | Relevant input and behavior |
| --- | --- | --- |
| `POST /v000902/push-list` | Save a batch of settings | Array of records: `category=alarm` or `alert`, token, device type, city/id, location/town, units, language, enable flag and time settings. The client requires an FCM token before submitting; the server also accepts legacy registration IDs. |
| `PUT /v000902/push` | Replace an existing device token | Requires truthy `newToken` + `oldToken`, or `newRegId` + `oldRegId`; otherwise 403. The [route](../../server/routes/v000705/routePushNotification.js) calls the selected store once per collection (alarm and alert), in parallel. Since #2626 the [Mongo store](../../server/lib/pushStore/mongo.js) runs each as one `update` with `multi: true`, on every record holding the old token or registration ID; a record moved onto a key that another record already has stays beside it. It does not create a new alarm. The stores differ: see [registration semantics per store](#registration-semantics-per-store-checked-2026-11-15). |
| `DELETE /v000902/push` | Remove settings | Token identifies the device. Since #2626 `cityIndex` narrows the query whenever it is given (0 included), and `id` narrows it inside that branch whenever it is given (0 included). An absent or null `cityIndex` removes by token within the selected category; an omitted category targets both collections, and an unknown one returns 403. |
| `POST /v000902/push` | Legacy single-record registration | Reused older handler writes an alarm record through `ControllerPush.updatePushInfo`. The current shared app uses the batch route. |

The [v000902 router](../../server/routes/v000902/index.js) mounts [the reused push handler](../../server/routes/v000705/routePushNotification.js) and [the batch handler](../../server/routes/v000902/route.push.update.list.js). The [v000903 router](../../server/routes/v000903/index.js) reuses the same handlers. `POST /push-list` is an upload operation despite its name; it is not a list-read endpoint.

[Current CloudFront evidence](../evidence/tasks/push-diagram/aws-routing.json) shows `/*/push` and `/*/push-list` targeting `tw-svc-spot.wizardfactory.net` directly, with HTTP port 80 to the origin. PUT, POST and DELETE are among the allowed methods; only GET and HEAD are configured as cached methods. This branch bypasses the API Gateway/Lambda path used for public weather and geocoding. The checked-in client base URL is a placeholder, so repository source alone does not establish every shipped app's host.

Before #2626 the DELETE selector used truthiness, so `{fcmToken, cityIndex: 0, id: 1}` removed by token alone. [`makeRemoveSelector`](../../server/controllers/controllerPush.js) now tests for `undefined` and `null`, and both controllers use it. An `id` without a `cityIndex` still does not narrow the query. Source reading at `434ec250`; no deletion was executed.

## Historical token refresh and the 403 branch

1. `Firebase.init()` registers the native `onTokenRefresh` callback. The app initially defines `pushData.fcmToken = null`, with persisted state restored if available.
2. Non-string, empty and whitespace-only callbacks are ignored before Push-service logging, token assignment, HTTP, storage or alarm-list fallback. The last valid token remains available during native token deletion/reissue. When a valid callback token differs, `Push._updateFcmToken()` submits `{newToken: token, oldToken: previousToken}` to `PUT /push`.
3. The app immediately replaces its in-memory token after submitting the request. It does not await HTTP success; the error callback logs failure without rolling that assignment back. This function does not itself persist `pushData2` or retry.
4. The server accepts a complete FCM token pair or legacy registration-ID pair. Otherwise it returns **HTTP 403, `invalid body`**. Accepted pairs call updates against both Mongo models; database errors return 500.

A first-token callback with an absent old token can therefore reach the 403 branch in this source. This is a code-supported failure scenario, **not proof of the cause of the logged 403 responses**. No client body or origin response body was correlated with those requests. The presence of PUT in CloudFront's allowed-method list is not evidence that every request passes every edge/origin check.

An [isolated source check](../evidence/tasks/pr2552-review-assessment/token-reproduction.json), with HTTP, storage and Firebase stubbed, confirmed that a repeated callback with the same token in one session sends no additional PUT. A new service instance without a persisted token can again send `oldToken=null`; after an explicit `savePushInfo()`, the same token does not trigger replacement on initialization. The relevant condition is a missing persisted token, not simply whether a user currently has alarms. This check did not reproduce production requests or device behavior.

The server's invalid-pair branch sends `invalid body` as an HTTP response without explicitly logging that message. A count of that string in server logs alone therefore cannot establish this cause. An origin investigation must first confirm deployed code/logging and correlate token-presence indicators with request/status timestamps; raw token-bearing bodies should not be copied into reports. A separate fix should distinguish initial token acquisition from replacement and preserve persistence and failed-replacement retry semantics. The empty-callback guard does not change these initial-acquisition, persistence or failed-replacement behaviors.

The October 16 simulator run observed native `A → null → B` callbacks before the guard: both incomplete PUTs returned 403, and an existing full-list POST recovered B. A scheduled notification reached the simulator through FCM/APNs. This is pre-fix evidence, not a post-fix native result. After the guard, [callback regressions](../../client/test/push-token-refresh.test.cjs) verify that A is retained until B, with exactly one complete replacement PUT. The [real loopback HTTP smoke](../../client/test/push-token-refresh-smoke.cjs) runs the client factories, IPC middleware, coordinator and HTTP-v1 transport and confirms PUT 200, one B submission and zero A submissions using memory storage and a local provider peer. A subsequent October 16 post-fix native retry used the installed CoreSimulator tool without global changes and confirmed real A→null→B callbacks, one complete PUT200, preserved settings, B1/A0 scheduled selection and matching native FCM/APNs receipt; see [verification evidence and limits](../evidence/tasks/issue-2626-null-token/verification.md).

## Persistence and scheduling

Alarm records use the [push model](../../server/models/modelPush.js); conditional alerts use the [AlertPush model](../../server/models/alert.push.model.js). Settings include device tokens, city/id, units, package (`todayWeather`/`todayAir`), enable flags and times. Mongo coordinates are `[longitude, latitude]`; the app supplies `{lat, long}`. Alarm writes use upsert; alert writes find an existing record then save or update.

With MongoDB, only [the `SERVER_MODE=push` startup branch](../../server/app.js) starts both workers; with the SQLite store, [`bin/push-worker`](../../server/bin/push-worker) does (see below). Mode selects background execution, not HTTP route availability. The [2026-09-20 service-host inspection](ec2-internals.md) observed `service` mode. A 2026-09-24 read-only follow-up found separate `tw-push` (alarms) and `tw-alert-push` (alerts) checkouts on the gather host, both at `6ee558da` with local changes splitting the startup roles. The current ec2-user PM2/process inventory contained only the gather application, with neither push checkout running. No message broker is required by this code path: workers poll persisted settings.

| Worker | Trigger | Selection and send decision |
| --- | --- | --- |
| Scheduled alarm: `ControllerPush` | A 60-second interval | Match UTC seconds-of-day `pushTime`; exclude explicitly disabled records; filter local weekday using `timezoneOffset`; build a daily weather/air notification. Processing uses concurrency 6. |
| Conditional alert: `AlertPushController` | A 60-second interval, running work at UTC minutes **7, 17, 35, 50** | Enabled records inside their time window, including overnight windows. Recent-send gates, precipitation state or forecast, and the current air-quality grade against the record's break point determine whether to send weather, air, both, or nothing. Only precipitation forecasts can trigger an alert; an air forecast is computed at :35/:50 but discarded before the send decision. |

These are intervals, not durable scheduler guarantees. The alert database prefilter skips records when either recorded weather or air send falls within the preceding six hours; the later per-category comparison also checks six-hour limits. Do not infer independent unrestricted hourly delivery from the four polling minutes.

Workers fetch weather from configured `SERVICE_SERVER`: `/v000902/kma/coord/...`, `/v000902/kma/addr/...` or `/v000902/dsf/coord/...`, with units and language. Records with `source` `VC` (Visual Crossing, #2585) or legacy `DSF` use the overseas `/dsf/coord` route; alarm fallback can geocode a record before choosing KMA or overseas. They format localized notification text after obtaining weather. The diagram's `weather GET` represents a request/response dependency, not a separate scheduled collector.

Text assembly, alert parse/send rules and worked examples: [server push text and purchase validation](../rewrite/server-push-and-purchase.md).

Sources: [alarm controller](../../server/controllers/controllerPush.js), especially `getPushByTime`, `requestDailySummary`, `_filterByDayOfWeek`, `sendPush` and `start`; [alert controller](../../server/controllers/alert.push.controller.js), especially `_makeRequestUrl`, `_getAlertPushByTime`, `_compareWithLastInfo`, `_sendAlertPush` and `start`.

### Registration and formatting locale (#2613 step 2)

Both POST routes derive primary `lang` and nullable `region` from the
`Accept-Language` header and override same-named body fields. This includes the
S3 IPC path. A primary-only POST clears the old region. The token-only PUT
preserves settings. Same-key registration without `units` keeps the
saved settings in all three stores. Defaults are assigned when an omitted
units object belongs to a new record. MongoDB and SQLite accept the additive field without a
registration migration or SQLite schema version change. S3 retains the current
device object version. In historical records an absent `lang` still means
Korean; unsupported or malformed stored values resolve to English. Stored
primary and regional tags are both accepted. Units stay in registration
settings and location/provider selection stays independent of locale region.
Alarm and conditional workers send the reconstructed tag and unit queries to
weather and format notifications with a per-recipient catalog.

For the optional regional KMA warning campaign, see the
[source-first admission and dependency](push-s3-design.md#localized-warning-admission-2613)
in the S3 design.

## SQLite store on tw-svc

Issue [#2626](https://github.com/WizardFactory/TodayWeather/issues/2626). With `PUSH_STORE=sqlite` and `PUSH_DB_PATH`, the push routes and workers use a SQLite file on tw-svc instead of MongoDB. The default (unset) stays MongoDB and is the rollback path. [Store selection](../../server/lib/pushStore/index.js) is resolved on first use.

- [SQLite store](../../server/lib/pushStore/sqlite.js): tables `alarms` and `alerts` (`user_version` 1). Each record is JSON in `doc` with the former model fields; `rec_key` is the former upsert key (token, type, cityIndex, id).
- [Shared file store](../../server/lib/sqliteFileStore.js): `sql.js` 1.8.0 (WebAssembly; tw-svc runs Node 10.15.3). A write takes `<file>.lock` without blocking the event loop, re-reads the file, applies the change and replaces the file (temp file, fsync, rename). A lock whose owner is gone, or older than 30 s, is removed by one waiter under `<file>.lock.takeover`. Readers reload when the file changes.
- [Push worker](../../server/bin/push-worker): one PM2 fork process on tw-svc runs both schedulers without an HTTP listener or MongoDB connection. It creates `global.manager` as `app.js` does, because date formatting in `kmaTimeLib` uses it.
- Both stores: a token change (`PUT`) updates every record of the old token; FCM disabling applies to every record of the token; `DELETE` with `cityIndex: 0` removes only city 0; an unknown `category` returns 403. The alert 60-day cleanup still removes nothing (the Mongo query uses `updateAt`).
- Existing MongoDB records are not imported. Apps with a token re-post their full list 3 s after launch.

Operations: [push store runbook](../operations/push-sqlite.md). Checks: [offline README](../../server/test/offline/README.md#push-store-2626).

## Provider submission and app handling

[Provider selection](../../server/controllers/controllerPush.js) first checks for `fcmToken`: Firebase Admin submits a message using the TodayWeather or TodayAir configuration. An iOS record without `fcmToken` returns `FCM token is required for iOS notifications`; it is neither sent nor reported as successful. Legacy Android registrations retain the GCM branch. The direct APNs fallback and its SDK, credentials configuration and unused feedback hook have been removed. FCM-mediated iOS delivery is unchanged; Firebase handles its APNs integration. Stored registrations are not deleted or disabled by this removal.

The FCM payload contains notification title/body and a string `cityIndex`, with the optional native navigation group described below. An unregistered FCM token sets `enable:false` on every record with that token (since #2626 `update({fcmToken})` with `multi: true` in the [Mongo store](../../server/lib/pushStore/mongo.js), through `disableAlarmsByFcm` and `disableAlertsByFcm`; source reading, not executed), not only on the record being sent. Alert state is updated asynchronously before submission, so state persistence and provider acceptance are not one transaction. Alarm batch handling logs per-record send errors and continues. FCM callbacks report SDK acceptance or an error; SDK acceptance does not establish device delivery.

[Push providers](../../server/lib/pushProviders.js) initialize Firebase on first send. Constructing service routers no longer reads Firebase service-account files. FCM retains Firebase Admin 5.13.1 and its two named apps; its installed Firestore dependency brings native grpc even though this application uses messaging, not Firestore. The Node 16 lock overrides grpc to 1.24.11. The application no longer reads `APN_*` settings or local APNs certificate/key files.

Historical source introduced FCM preference in May 2018, including iOS. On 2026-09-24 both old push checkouts still contained Firebase credentials and an APNs certificate/key pair; those certificates expired on 2019-07-17. The API checkout's default APNs files were absent. These are distinct host observations and do not establish Firebase credential validity, a successful past delivery or when the workers stopped. Local compatibility tests do not verify any production credential.

Issue #2565 removes the New Relic import, package and agent configuration while retaining application logging. [Offline runtime checks](../../server/test/offline/README.md#node-16-runtime-and-push-compatibility-2565) exercise the real FCM HTTPS transport against a local synthetic peer, plus isolated app startup; they do not test Apple/Google credentials, delivery or the production OS. The older deployed service still imports APNs 1.7.8; remove its direct APNs call sites together with the package in a narrow compatibility patch, preserving its private configuration, credentials and logging instead of deploying full current master. Before downtime, back up the old runtime/dependencies, PM2 dump, nvm default and init script, and verify native imports on Amazon Linux 1. During approved maintenance, move PM2 6.0.14 and all 10 workers to the actual Node 16 executable, align the saved interpreter/nvm default/SysV paths, perform one final service stop/start, then check health, the same baseline weather request and logs/restart counts for five minutes. Operational completion remains separate from these local compatibility checks.

On a notification tap, [the app](../../client/www/js/service.push.js) parses `cityIndex`, selects that city, and broadcasts `reloadEvent`. A foreground notification broadcasts `notificationEvent`. Provider acceptance, a 200 settings response, and a displayed or opened device notification are separate outcomes.

## Native notification routing (#3488)

Native app state stores one opaque key per saved row and stores its server registration slot separately. The store updates the mapping with each place edit. Upgrade binding matches all supplied legacy identity evidence against a unique enabled place before repair changes that evidence. A24 preserves surviving slots across deletion and reorder. Explicit S09 edits resolve the row key from the time the editor opened. Deleting a place retires its key at once. Turning off the current position in Locations or choosing Search in O03 also retires its bound slot, including disabled records. With a saved credential, the state writer queues the scoped deletion and holds the slot through a successful response. A saved legacy registration ID and a saved FCM token address distinct server selectors and each must be acknowledged when both exist. Local-only records release the slot immediately. Normal registration sync retries pending deletes. Managed first enrollment saves its sending credential before posting the current list. Ambiguous legacy slot-zero records require explicit removal in S09. Token-only updates preserve identity. The current-location version is client-owned and distinct from the coordinator’s internal location counter. [Swift row ownership](../../ios/Core/Sources/TWStorage/PushPlaces.swift), [Android row ownership](../../android/core-storage/src/main/kotlin/net/wizardfactory/todayweather/core/storage/PushPlaces.kt).

The single and list handlers accept the optional v1 identity group. Invalid optional data is dropped while the established registration rules apply. Mongo alarm and alert updates explicitly unset omitted navigation fields on full replacement. SQLite’s document allowlist and the S3 registry apply the same group replacement. Registration logs and error responses record operation outcomes without dumping values. Normal app sync backfills eligible registrations. [Wire validator](../../server/lib/pushNavigation.js), [Mongo](../../server/lib/pushStore/mongo.js), [SQLite](../../server/lib/pushStore/sqlite.js), [S3 registry](../../server/lib/pushCoordinator/registry.js).

The alert controller and coordinator pass the actual conditional decision to their FCM serializers. Scheduled forecasts and weather-only alerts open weather. Air and combined decisions carry the selected pollutant. The existing parser still discards forecast-only air candidates. The coordinator retains the original warning snapshot for each grouped zone, merges late zone snapshots into the same campaign and revalidates the matched active zone before submission. An unrelated active bulletin cannot replace the selected notice. Both senders omit the optional navigation group if the final text and data would exceed its byte budget. The coordinator applies the 3,584-byte warning limit after localization: it drops the whole navigation group first and rejects the message only if the notice alone is still too large. The coordinator copies the existing warning heading and body into Android’s recognized data text fields so a system-handled tap can render the original notice. [Legacy cause](../../server/controllers/alert.push.controller.js), [campaign](../../server/lib/pushCoordinator/engine.js), [HTTP v1 transport](../../server/lib/pushCoordinator/transport.js).

Since #3502, the operating system presents visible foreground notifications on both native clients according to the user’s settings. Android posts visible messages FCM hands to the app on its existing channel. FCM still posts background notification messages itself. iOS requests banner and list presentation for visible alert content, with separate sound and badge options when present. A system notification open submits the payload and receipt to the entry consumer. It waits for migration and onboarding, resolves a current key and moving version, and deduplicates event plus target or the platform receipt. Foreground dismissal and passive receipt leave navigation unchanged. The Android detail saver stores bounded view fields across Activity recreation, with the notice's delivered reference and known end. The KMA notice uses the original area and issue time, with ended or unverified status when appropriate. Both native clients judge the known end again with each list answer and each return to the app, and no list answer replaces or cancels the delivered snapshot ([warning detail origins](mobile-api.md#warning-detail-origins-2613)). There is no new KMA status endpoint. [iOS handler](../../ios/TodayWeather/Alarms/AlarmsScreens.swift), [Android handler](../../android/app/src/main/java/net/wizardfactory/todayweather/notify/Notifications.kt), [client contract](../../specs/deeplink.md#64-native-notification-entry-3488).

Future server2 parity should retain the same optional registration and payload contracts, including legacy eligibility, validation and original warning identity. The source and offline test evidence here cover server1 only. [Offline regression](../../server/test/offline/push-navigation.test.js).

## Observed request errors and boundaries

In the [30-day CloudFront report](../evidence/aws/api-traffic-2026-09-22.md), covering **2026-08-23 19:53:45 UTC through 2026-09-22 19:53:45 UTC**:

| Operation | Requests | Observed responses |
| --- | ---: | --- |
| `PUT /v000902/push` | 18,872 | 16,337 HTTP 403; 1,834 HTTP 502; 694 HTTP 200; 7 status `000` |
| `POST /v000902/push-list` | 2,525 | 2,313 HTTP 200; 209 HTTP 502; 1 HTTP 408; 2 status `000` |
| `DELETE /v000902/push` | 2 | Both HTTP 200 |
| `POST /v000705/push` | 12 | All HTTP 500 |

PUT's monthly HTTP 403-only rate is **86.57%** (16,337 / 18,872); its combined HTTP 4xx/5xx rate is **96.29%**. Daily 403 rates vary: September 21 is 96.43%, while the partial September 22 window is 92.80%. These denominators must not be interchanged. Status `000` is a client disconnect before a response, not an HTTP status. These are incoming API requests, not notifications sent. The logs do not establish whether a token changed, a database write completed or a provider delivered a message.

The batch settings handler logs individual alarm/alert persistence errors and passes those callbacks onward without an error, so HTTP 200 is not proof that every submitted setting was saved. This and the token-refresh scenario are relevant source limitations, not fixes implemented in this documentation task.

## Artifact verification

[Delivery receipt](../evidence/tasks/push-diagram/diagram-delivery.json) records **9/9 showcase checks, zero errors and warnings**, with 14 revision-pinned repository references. Browser evidence (local-only `reports/sdlc/push-diagram/diagram-browser.json`) records containment at 1440×900, 1600×1000, 1920×1080 and 2048×1320. [Visual review](../evidence/tasks/push-diagram/visual-review.md) separately records actual light/dark screenshot inspection. Independent source verification is recorded in the task's verification report.

The #2626 update of the diagram (SQLite store and push worker) is pinned to `125e821b`. Archify `validate --quality showcase --repo-root` passed 9/9 checks with zero errors and warnings. `deliver` passed (specification sha256 `4788b69d…c542`, artifact sha256 `ccb5e613…9aa6`). `visual-check` passed containment and readability at 1440×900 and 2048×1320, light and dark. The light 1440×900 and dark 1440×900 and 2048×1320 screenshots were also inspected by eye. The receipts are local-only under `reports/sdlc/issue-2626/design/final/`.

## S3 coordinator option (#2626, 2026-09-28)

The opt-in `PUSH_STORE=s3` path now forwards registration requests to one private
Unix-socket coordinator on tw-svc. S3 persists per-device objects and batched delivery
checkpoints; memory minute/zone indexes serve burst selection. Current city uses the
last accepted location with no age cutoff and a final pre-send version check.
`bin/push-coordinator` replaces the old sender loops in this mode and requires no Mongo
connection. `SERVER_MODE=push` is rejected with S3. Default Mongo and optional SQLite
behavior remain available; they must not send concurrently with the S3 coordinator.

The existing KMA collector can export a private S3 feed. Enabled regional alerts inside
their configured windows receive region-matching warnings with reserved priority,
without the conditional precipitation/air cooldown. Warning flags default off.
See the [S3 design/implementation](push-s3-design.md), [interactive diagram](diagrams/push-s3-proposal.html)
and [rollout/failure contract](../operations/push-s3.md). This is repository behavior,
not evidence of deployment or actual provider delivery.

### Coordinator startup after Spot replacement (#3066)

The coordinator opens its private socket with registration readiness off. It waits for the
service origin's `/health`, restores the S3 registry, retries unresolved coordinate lookups
with capped backoff, then restores the delivery checkpoints. Town-only registrations
use the bundled map. A valid town outside its coverage has no regional warning
membership and remains eligible for scheduled alarms. The scheduler starts only after these
steps succeed. During recovery, a socket health probe and valid registration commands both
receive HTTP 503. Once ready, the socket returns HTTP 200 to health probes. The fixed-IP,
geocoder and delivery checks are described in the [operations guide](../operations/push-s3.md#spot-replacement-and-recovery).

### Regional warning languages (#2612)

The opt-in S3 coordinator polls the raw regional warning feed and a separate
translation readiness manifest. Korean content can enter dispatch as soon as
the raw campaign is eligible. A foreign-language job waits for an acknowledged
complete Mongo bundle exported by the collector. The in-memory lookup uses the
matching event, zone, source hash, and recipient catalog. If the recipient
matches multiple places or zones, the coordinator coalesces them into one job
per endpoint within the campaign. A ready matching bundle can release that job.
If FCM accepts the send and the worker exits before recording acceptance, the
restored job can submit again before the original deadline.
[Checkpoint recovery](push-s3-design.md#9-checkpoints-recovery-and-failures)
describes this replay window.

An in-flight checkpoint retains the selected catalog for reselection after
restart. Each zone expires independently within the original five-minute
publication window. The send transport applies a 3,584-byte UTF-8 limit to the
serialized warning content and platform fields before handing the message to FCM.
[Durable warning readiness](push-s3-design.md#durable-warning-readiness-2612)
covers publication, recovery and configuration.

### Scheduled alarm preparation retry (#2677, 2026-10-04)

A rejected weather fetch used to end alarm preparation as a terminal failure although
the five-minute campaign deadline was still open. Preparation now goes through a bounded,
shared weather source (`PUSH_WEATHER_CONCURRENCY`, default 16). A typed retryable failure
is retried with backoff before any FCM call until `PUSH_PREPARE_ATTEMPTS` (default 4)
preparations of that recipient have failed, counted apart from transport attempts. The counts
are checkpointed while a job is in flight, so a coordinator restart cannot reset the bound.
Retries repeat the registration revision and eligibility checks. A running coordinator
treats ambiguous or failed FCM sends as terminal for the original job. Each campaign
job stores a `stage` (`preparation` or `transport`), a reason from a closed list of codes,
and both attempt counts, and the
campaign manifest carries a `summary` built from the same part snapshot. Tokens,
credentials, positions and provider payloads are never persisted. The origin-side cause
of the 2026-10-02 cancelled weather requests is not established; this change bounds
fan-out and recovers, it does not prove a root cause. See the
[operations contract](../operations/push-s3.md#delivery-and-failure-contract).

The #2677 update of [the S3 diagram](diagrams/push-s3-proposal.html) (weather source retry, scheduled alarm view and preparation card) passed Archify `finalize` (validate, deliver, strict check and real-browser check, zero diagnostics) and `visual-check`; the light 1440×900 and dark 2048×1320 captures were inspected by eye. Receipts are local-only under `.archify/`.

## Transport recovery (#2683, 2026-10-06)

The S3 coordinator distinguishes registration readiness from transport readiness.
A running coordinator treats ambiguous sends as terminal for the original job and keeps
their unfinished physical slots charged. New eligible jobs probe recovery after 30s,
with eligible same-project warning preference and at most two probes while ambiguous
requests remain unresolved. HTTP abort/close at 15s precedes
the 20s watchdog. Bounded queue cleanup expires or supersedes unsent work independently
of occupied physical slots, preserving live FIFO order and submitted requests.
Late auth/429 still protects project admission; authentication never
auto-recovers. See [S3 failure contract](push-s3-design.md#bounded-transport-recovery-2683),
[operations](../operations/push-s3.md#transport-recovery--2683) and
[verification](../evidence/tasks/push-reliability-2683/verification.md).

AK reports receipt on the older iOS app early last week (exact timestamp/version
unknown); an app update is not an established repair requirement. Current enabled
registrations with disabled matching generations remain an unresolved token/receipt
investigation under #2626, separate from this reproduced transport defect.

## Registration semantics per store (checked 2026-11-15)

Source reading at `434ec250` for the iOS re-registration design
([record](../evidence/tasks/ios-in-04-design-review/README.md)). The three stores
answer the same routes with different rules, so a client must be reasoned about on
each of them, not on the Mongo store alone. `T` is a token; `U` is the device UUID
(`uuid` in a posted record; the S3 middleware also takes it from the `Device-Id` header).

| Operation | S3 coordinator (`PUSH_STORE=s3`) | Mongo store (unset, the default) | SQLite store (`PUSH_STORE=sqlite`) |
| --- | --- | --- | --- |
| Identity of a record | One device object per `(product, type, U)`, with one endpoint token; inside it one record per `(category, cityIndex, id)`. Without `U`: the device already holding the token, else a token-keyed device. | One document per `(type, cityIndex, id, registrationId or else fcmToken)`; alarms and alerts are separate collections. | `rec_key`, the same key, unique per table. |
| `POST /push-list` with token `T` | Sets the device's endpoint to `T` and merges the posted records into it. Other device objects holding `T` are merged into it. | Upserts each record by its key: creates documents under `T` when none exist and leaves documents under other tokens. An alert is found, then saved or updated (two steps). | Upsert by `rec_key`. |
| Answer of `POST /push-list` | 200 with one `{n:1, nModified:1, ok:1}` per record; 403 for an invalid list; 503 when the store fails or times out. | 200 with one item per record. **An item whose save failed is `null`**: the route logs the error and continues. | As the Mongo store. |
| `PUT /push {newToken, oldToken}` | Every device whose endpoint is `oldToken` gets `newToken`; a device already holding `newToken` is merged. No device holds `oldToken`: 200, nothing changes. | Every document holding `oldToken` gets `newToken` (`multi`). A document moved onto another document's key stays beside it: two documents, two notifications. | Every record of `oldToken`; on a key collision the newer record is kept. |
| Duplicate cleanup | Not needed. | `removeDuplicateAlarms` groups by `registrationId` and skips records without one, so FCM-only duplicates stay. | No duplicates by construction. |
| Requests applied out of order | The last applied request decides the endpoint token, until the next list post. | A late list post creates documents under its token; a late `PUT` can move documents onto documents. | As the Mongo store, without duplicates. |

What follows for clients:

- A list post with the current token leaves every posted record registered under that token in all three stores, when requests are applied one at a time. The token `PUT` has no such property.
- A 200 answer of the list post proves the registration only together with its body (an array without `null`).
- In the Mongo store two overlapping list posts can both create the same alert: the save is `find` then `save`, the alert schema has no unique index on the key, and the route runs the items of one list concurrently.
- A coordinator merge of two device objects writes them one after the other; a failure between them can leave partial objects, so a 503 does not prove that nothing was written.

Limits: the coordinator's [registry](../../server/lib/pushCoordinator/registry.js) was run in Node with in-memory storage on six requests (last applied request wins; a `PUT` from an unknown token answers `{n:0}`). The Mongo and SQLite stores were read, not run, in this check. Which store production uses is a dated observation ([2026-10-06 verification](../evidence/tasks/push-reliability-2683/verification.md)), not re-checked on 2026-11-15.
