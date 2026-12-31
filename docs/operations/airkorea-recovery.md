# Controlled operation and rollback

Maintained operating checklist migrated from a dated task record. Recheck deployment and provider status before use; historical observations retain their stated dates.
## Current evidence and boundaries

[December 12 incident (#3448)](../../intent/issue-3448.md). At 23:06 KST the two keys had opposite availability for station and city data. The shared client could skip a usable key after a quota response from another service, leaving older observations in place. The quota increase was already requested separately. Check each service independently after rollout.

2026-10-14 evening ([#2745](https://github.com/WizardFactory/TodayWeather/issues/2745)): a live check reported in the issue found the third key (the one collection selects first) at its daily limit while the first and second keys answered normally. Collection stopped on quota at that time; it now moves to the next key (step 2). Live confirmation at 2026-10-14 23:56 KST (3 calls, local process only): the third key answered HTTP 429 with the JSON gateway envelope `OpenAPI_ServiceResponse.cmmMsgHeader` (`returnReasonCode "22"`, `errMsg LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR`); the #2745 client logged `KEY_QUOTA` for key position 2 and the second key returned 40 Seoul station rows for 23:00.

2026-10-14: the operator key lists now hold three keys from three data.go.kr accounts. Unregistered and expired entries were removed, and both `AIRKOREA_SECRET_KEYS` and `DONGNAE_SECRET_KEYS` list the same three keys. After AK completed the missing service applications, read-only checks returned result code `00` for every key on all five AirKorea operations (station realtime, sido, station list, forecast, nearby). The gather host's key lists were not observed.

2026-10-13 (#2636 follow-up): a read-only check of the locally configured `AIRKOREA_SECRET_KEYS` list found one valid key, the one AK identified (fourth of five entries; the same value is also in `DONGNAE_SECRET_KEYS`). Of the other four entries, the last one returns `DEADLINE_HAS_EXPIRED_ERROR` and three return `SERVICE_KEY_IS_NOT_REGISTERED_ERROR`. The valid key returned result code `00` for station, sido, station-list, forecast and nearby-station operations. Collection had used only the last (expired) entry; it now skips rejected credentials. An isolated run against the real provider and an in-memory MongoDB stored and read back fresh data. The gather host's key list, deployment and scheduled runs were not observed.

User confirmed 2026-09-29: the AirKorea operating key has expired and will be renewed separately. This is an operator-confirmed cause, not a live entitlement probe. This environment has no repository SSH key or operator environment file. No real provider request, production write, collection endpoint, restart, deployment or physical mobile build was performed by this task. The prior failure evidence is [issue 2581 operations](../evidence/tasks/issue-2581/operations.md).

Pre-merge scope includes offline implementation and global-air request recovery. It does not close live/device acceptance or authorize rollout. The nation fallback is independent of AirKorea key renewal and never calls AirKorea. Global providers must already have valid keys and sufficient budget; absence of these leaves explicit coverage gaps.

## Before separately authorized rollout
1. Record candidate and known-good revisions, target process/runtime, rollback package and current non-secret configuration names through the existing private operator process. Never put keys, SSH details, raw logs, provider request URLs or connection strings in public evidence.
2. Configure the gather host's `AIRKOREA_SECRET_KEYS` (JSON array) with the same three account keys as the verified local list. Confirm privately that it contains a valid key and that it is entitled to the observation (`15073861`), statistics (`15073855`) and station-information services. Each service starts with its last successful key or the last configured entry. Credential rejections skip the key for that request. HTTP 429 or code 22 triggers rotation and excludes the key for that service until midnight KST. Check the operation, key position and UTC expiry in `KEY_QUOTA`. Parallel calls may record the same rejection. `QUOTA_EXHAUSTED` means the requested service ran out of usable keys and at least one hit quota. Verify that other services keep collecting and that exhausted pairs become eligible at midnight. See [service grouping](../architecture/weather-collection.md#supported-airkorea-observations-and-nation-recovery-2636). Do not keep expired or unregistered entries: each one costs one rejected call per operation after a process start and a `KEY_REJECTED` warning (done for the local list on 2026-10-14). The compatibility URL helper reads the first element, so put the valid key first for manual checks. Bound validation to a single Seoul request for each service; record timestamp, result code, observation time and count only. `NO_VALID_KEY` in the collection log is a stop condition for claiming AirKorea recovery. One of the three keys has been in this public repository's Git history since 2016 (legacy test fixtures, redacted in the working tree on 2026-10-13), so anyone can spend its quota; the other two are not in the history. Whether to reissue it is an operator decision; a reissued key must replace the value in both `AIRKOREA_SECRET_KEYS` and `DONGNAE_SECRET_KEYS`.
3. Check existing global provider configuration and free/paid policy. No new paid tier is enabled. Check Mongo observation-cache/budget indexes and representative-point interpretation with the operator.
4. Inspect actual deployment coupling before any later merge/deployment. GitHub workflows here test code; legacy `.travis.yml` contains a master-only Elastic Beanstalk deployment recipe whose current activation is unverified. This task neither triggers master nor assumes that legacy integration is disabled.
5. Scope deployment to an agreed canary process. No schema migration or record deletion is required. Preserve private host configuration and previous release. Do not use `/gather/*` as health probes; `/health` is basic health only.

## After authorized canary and scheduled collection
- Observe a normal scheduled station and city collection. Record UTC startedAt/finishedAt, successful or failed provinces, safe codes, saved counts, unavailable stations, KST observationTime, revision and runtime. Success stdout is intentional because production Winston console suppresses info/warn. A provider response alone is not success; station and aggregate writes must be acknowledged.
- Read back expected station documents and `SidoArpltnKeco` province documents with `cityName: ""`. Compare BSON UTC Date to KST dataTime. Report missing station metadata/closed stations separately; expired keys do not establish a metadata cause.
- Read Seoul coordinate weather and `/v000903/nation/KR?airUnit=airkorea`. Record returned sources, observation times, PM10/PM25 values/grades and every unavailable label against all 17 map labels. Empty `air` is not recovery. A Google/WAQI/etc point result proves fallback, never successful AirKorea collection. DB read errors must remain distinguishable from no records.
- Repeat nation read and check shared-cache reuse; inspect provider budget increments and ensure no AirKorea API call originates from client recovery. Provider chains may finish after the response deadline; later requests can use cache, but completed responses must remain immutable.
- Test physical iOS and Android nation maps for readings/colors on available provinces, retain sanitized screenshots and versions. Do not equate a browser/controller fixture with physical-device verification.
- Link remaining coverage failures to this issue or specific causes (key renewal, provider unavailability/budget, station metadata/closure, malformed provider data, DB error). Record honest partial coverage.

## Rollback
Rollback the exact canary service/collector revision using the private release procedure; preserve environment and Mongo records. No automatic data migration or new AirKorea fallback records need reversal. If a valid stored value is wrong, stop and investigate before deleting or rewriting production data. Legacy provider rollback does not restore AirKorea service; it returns the known failure behavior until renewal/migration is resolved.

For request-path rollback, restore the nation route/service revision; shared global-air cache remains valid for domestic/overseas weather. For collector rollback, restore the requester revision and review scheduled activity with the operator; existing gather flags do not include station/sido kill switches, so do not claim one exists. Stop only the agreed collection process/schedule through the private procedure with separate production authority. Do not disable unrelated weather ingestion.

## Evidence checklist (not yet executed)
- [x] Valid key and service entitlements (2026-10-13, locally configured operator list; read-only, no key values published).
- [x] Three account keys, each entitled to all five AirKorea operations (2026-10-14, local operator list).
- [ ] The gather host's `AIRKOREA_SECRET_KEYS` and `DONGNAE_SECRET_KEYS` hold the same three keys.
- [ ] Authorized deployed revision/runtime and normal scheduled successful timestamp.
- [ ] Fresh station and province-aggregate DB readback, unavailable stations accounted for.
- [ ] Seoul coordinate and 17-label nationwide response, source and partial gaps recorded.
- [ ] Physical iOS and Android values/grade colors.
- [ ] Canary/rollback outcome and remaining causes linked.

## Review dispositions and rollout stop signals
- Shared Google budget: with all 17 AirKorea labels missing, continuous cold-cache demand at the existing 30-minute cache TTL could consume 17 × 48 × 30 = 24,480 calls/month. The default 10,000 cap with 5% reserve admits about 9,500, roughly 11.6 days at that upper demand rate. This is a policy calculation, not measured traffic or a provider-price claim. Existing shared caps and provider order remain unchanged; no extra paid access or quota is authorized. Before rollout, the operator must accept the shared-budget effect on domestic/overseas callers. Monitor projected monthly consumption and fallback-provider availability; a projection above the usable cap or loss of required coverage stops the canary pending a separate budget/TTL decision or request-path rollback.
- A missing Mongo write acknowledgement keeps the scheduled overlap lock held. Do not blindly expire that lock: a buffered write may still finish and allowing new runs would overlap writes. Alert on repeated `ALREADY_RUNNING` or a missing expected periodic success record. A five-minute missing-completion alarm requires externally instrumented scheduling; there is no dedicated start log. Diagnose Mongo connectivity/buffering and quiesce the affected worker through the private procedure before an authorized restart. This limitation is explicitly retained; it does not affect the bounded request-time fallback.
- Stored AirKorea status distinguishes `missing`, `stale`, `future`, `invalid`, and `database-error`; provider/deadline failure is separate. Accepted shared global observations retain the exact domestic freshness policy, including the eight-hour/minute-truncation boundary.
- Air lookup precedes the existing weather stage and can add up to the default four-second air deadline on a cold/failing cache. Accept or reject this latency during canary measurements; route sequencing is unchanged in this change.
- After key renewal, explicitly verify response labels for all 17 provinces, particularly 강원 and 전북. A changed full provider label must be investigated against the supported contract before adding an alias; do not silently mix provinces.
- Different observation hours for the same station are intentional history keys. The province aggregate selects only the newest urban-station time.

## Map compatibility and attribution release gates (review 5357566512)
The existing nation-map clients do not render `coverage`, `representativeCity`, or provider `attribution`. Server metadata alone therefore does not establish correct user-visible provenance: a Suwon point can look like a Gyeonggi province average. Before production rollout, the operator must explicitly decide whether existing clients may receive representative-point fallback values, or require a client release that labels those points first. This PR does not silently decide that release policy or claim the old map displays it.

Before enabling this path in production, verify each reachable provider's attribution/display requirements against the actual iOS/Android nation screens (including WAQI), implement any required client attribution, and record device evidence. Returning attribution in JSON is not proof of on-screen compliance. No provider-terms conclusion or device verification was performed in this server change. An unresolved provenance or attribution decision stops rollout; it does not require a live AirKorea call during request recovery.

## Observation/page repair rollout gate (#2758)

The [2026-10-16 diagnosis and isolated checks](../evidence/tasks/issue-2758/verification.md)
confirm null-observation station rows and zero-total nonempty pages. This repair
requires its own operator-authorized rollout; no service restart, collection
activation or deployment is implied by a merged collector change.

Before rollout, run `airkorea-rejections.test.js` and the distinct real local
`airkorea-rejections-smoke.js` as documented in the [offline suite](../../server/test/offline/README.md).
The latter must produce 17 persisted province averages with zero external fallback
calls and reject city-only rows. It uses recorded affected-region inputs plus
synthetic controls; it is not a nationwide live-provider audit.

After separately authorized rollout, observe one scheduled station collection
without calling `/gather/*`. Reconcile all 17 province identities against aggregate
rows (`cityName: ""`) and the public nation response, checking PM2.5/PM10,
requested grades and fresh observation times. For the eight affected provinces,
explicitly record accepted station counts and unavailable station identities.
The provider's all-null row only establishes no observation; it does not establish
maintenance, closure or lack of a station. Investigate a fully unavailable province
and record its source reason; do not label the map recovered based on city rows,
HTTP 200 or representative-point fallback. A provider/quota/terminal-page failure
leaves that live gate blocked.

The zero-total path consumes one empty terminal-page probe beyond nonempty pages,
under the existing province budget. If a predicate still rejects, use the bounded
`diagnostic` reason/field/index/counts to identify it; never log provider bodies,
keys or URLs. Keep the prior collector revision for rollback. No schema migration,
data deletion or new runtime setting is required.
