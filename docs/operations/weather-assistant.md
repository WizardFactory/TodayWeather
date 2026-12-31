# Weather assistant verification and rollback

Treat every host, build, language and data source as a separate release
qualification. The software defaults to disabled assistant routes and native
registration. A local test may opt in to an isolated fixture. Record the exact
source commit, build digest, toolchain, host and OS versions, enabled switches,
and evidence for every required cell before enabling it. Use a separately
authorized account for registration and rights checks.
[Architecture](../architecture/weather-assistant.md)

## Verification tiers

| Tier | Required checks |
| --- | --- |
| Pull request | [Assistant offline](../../.github/workflows/weather-assistant.yml) verifies the lockfile, both Node runtimes, protocol and budget tests, shared fixture behavior, locale assets and local HTTP rollback. Its Node 16.20.2 job verifies the server1 hourly producer and legacy responses. The [iOS](../../.github/workflows/ios.yml) Swift suite, [Android](../../.github/workflows/android.yml) JVM suite and [WebApp](../../.github/workflows/web.yml) unit suite exercise the same shared weather, time, decision or preview inputs where applicable. |
| Exact revision | [Assistant release verification](../../.github/workflows/weather-assistant-release.yml) reruns the assistant PR jobs on the requested SHA. It adds offline desktop and standalone Chromium preview, iOS hosted simulator intent and source approval tests and a default build, and Android enabled/default APK inspection. Run the native release workflows on that SHA as well. Verify Android indexing and execution on a compatible offline emulator and startup on the supported older image. |
| Independent qualification | Record the exact eligible host account, build identity, registration and tool availability. Observe natural-language selection, direct execution, final response, optional card or snippet, and installed or web destination. Approval for every source, attribution, ingress and egress redaction, measured timing and quotas, and rollback are part of this tier. |

Use the named commit as the workflow ref and as the input to the release
verification. Attach the completed runs to the corresponding build record.
Record simulator, APK and browser checks separately from target qualification.
A hosted intent test exercises intent execution and rendering. A framework
index and execution test exercises registration on that image. Each target's
host discovery and speech selection need their own observations.

### Reproduce the offline checks

From the repository root with the listed toolchains:

```sh
# Node 22.12.0 or 24.19.0
npm --prefix services/weather-assistant ci --ignore-scripts
npm --prefix services/weather-assistant test
npm --prefix services/weather-assistant run smoke
node ios/tools/import_assistant_assets.mjs --check
python3 scripts/verification/weather-assistant-locales.py
npm run typecheck
npm test

# Node 16.20.2
npm --prefix server ci --ignore-scripts
sh scripts/verification/weather-assistant-hourly.sh

# Swift toolchain and JDK 17
swift test --package-path ios/Core
android/gradlew -p android :assistant-domain:test :core-domain:test
```

For the browser exercise, use the release workflow's ad-free static build,
Playwright version from the root lockfile, and loopback-only network
configuration. The suite activates catalog and verified public point links
with fixture responses and checks the displayed tab or pollutant and preserved
favorites. Review desktop, standalone PWA and installed app navigation
individually. Verify that declining the detail action leaves the answer usable.

The [iOS release runner](../../scripts/verification/weather-assistant-ios.sh)
uses the pinned Xcode 26.6 CI image and separate unsigned Debug
simulator builds. The intent suite enables fixture transport. The source
approval suite enables registration with an empty server URL and without the
fixture define or fixture resource. It checks that registration grants no
weather access, blocked sources do no work, and the transport requires explicit
approval.

The [bundle checker](../../ios/tools/check_assistant_bundle.swift) compares
the seven assistant language tables in both enabled builds with the source
tables. The fixture build also checks the extracted intent and entity
metadata. The clean default build omits assistant registration and language
tables. It retains the existing iOS localization list (`en`, `ja`, `ko`,
`zh-Hans`, `zh-Hant`), permission strings and language fallback.

Use the iOS release artifact for the matching SHA and run attempt. It includes
`hosted.json` and `hosted.xcresult` for fixture intents, `approval.json` and
`approval.xcresult` for source approval, `enabled.actionsdata` for fixture
registration, and build and localization logs for the enabled and default
bundles.

The [Android APK inspector](../../scripts/verification/weather-assistant-apk.py)
finds an executable `build-tools/*/aapt` under `ANDROID_HOME` or
`ANDROID_SDK_ROOT` and prefers the latest installed stable version. It checks
the enabled APK's manifest, six-function inventory and bundled assistant
resources, including the Android summary phrases. It checks that the default
APK omits the assistant declarations and resources. The release artifact
includes both APKs, the enabled test APK and `verdict.txt` with both app APK
digests.

For an Android framework replay, use the opt-in Debug and test APKs from the
same build and the `WeatherAppFunctionsDeviceTest` instrumentation class on
a compatible disposable emulator. Keep networking disabled and check the
instrumentation verdict including skipped tests. Build with an empty
`twWeatherAppFunctionSources` and an empty `TW_SERVER_URL`. Verify the
framework discovers all six read methods and that denied or unapproved
weather stays unavailable. Repeat base startup without the assistant surface,
on the lowest OS in the release matrix.

## Qualification matrix

| Surface | Disabled state | Evidence to clear the hold |
| --- | --- | --- |
| General MCP in ChatGPT, Claude and other standard clients | `mcp.enabled` off | Qualify each host and profile separately. Verify credentials, audience, supported binding, language, discovery, selection, text-only correctness and optional rendering. |
| Google MCP in Gemini | `mcp.googleEnabled` off | Verify the distinct connected-app registration and its chosen endpoint. Confirm the eligible account receives parseable serialized JSON and completes representative requests. |
| MCP card | `mcp.cards` false | Confirm the host declares the capability and can render the result. Verify click-to-open and zero additional weather reads. |
| Native public lookup | Separate endpoint and verifier off; default apps have no configured adapter | Verify the approved HTTPS authority, app grant, selection expiry, allowed provider use, closed-network behavior and absence of logging. |
| iOS App Shortcuts and Siri | Build with empty `TW_ASSISTANT_SWIFT_FLAGS` | Qualify supported OS and language, signed build, account eligibility, cold and locked launches, app-name and generic phrases, spoken result and detail navigation. Verify that an enabled build with no approved sources returns no weather facts or source requests. Qualify each source configured for the release. |
| Android AppFunctions and Gemini | `twWeatherAppFunctions=false`, source list empty | Verify real framework indexing and execution, older startup, Play/Connected Apps eligibility, matching build identity and a separate Gemini selection and speech result. |
| WebApp detail | Assistant supplies no external navigation when the public destination is unverified | Verify production-equivalent link routing, desktop/PWA behavior, installed handoff and scope of available data. |

For each supported language, record a domestic and an overseas prompt,
including an ambiguous public name and a request whose answer should abstain.
Record application-name and generic phrasing as separate attempts. Store the
fixture identifier, expected goal, eligible advertised surface, selected
operation, execution result, observed text or speech verdict, optional card
verdict and destination verdict. Assign a reason and owner to missing,
unsupported or failed cells. Record localized discovery metadata separately
from response text. Static discovery examples and localized answers each need their own coverage. Confirm the host can discover and select the advertised operation in each eligible locale.

Reject false clearance, invented zero, wrong place, exact private link, an
unauthorized write or an unsupported ranking. Record source and approved use,
the seen attribution, throttling and fan-out usage, and request timing for
each enabled route and credential type. Record aggregate status and timing
only in operational telemetry. Keep raw prompts, points, headers, result
bodies and path segments containing coordinates out of ingress, egress and
analytics logs. Fixture defaults and test budgets do not establish host
quotas. The independent check must inspect redaction at deployed boundaries
and collect latency and rate evidence on the qualified build.

## Rollback

Start with the affected surface. Keep the other device or service entry points
where their own checks remain green. Retain the last qualified artifact
identity and configuration inventory for repeatable recovery.

| Change | Revert and verify |
| --- | --- |
| MCP access or host incident | Disable the affected profile. When withdrawing general access, disable MCP and invalidate its selections and legacy sessions with `invalidateAssistant()`. Stop and close the limited listener if access needs to end immediately. Retry an existing session and reference, confirm refusal and zero new upstream weather reads. |
| Native lookup incident | Disable the native route and revoke its verified grants. Use `invalidateNative()` to invalidate native selections. Retest catalog resolution, local clarification and independent MCP access. |
| UI or link incident | Recompose with `mcp.cards: false` to drop resource discovery and access. Verify complete text without the card. Withdraw the affected public preview origin, route or target at its configuration boundary when safety cannot be verified. Confirm the answer remains usable and an unsafe destination never opens. |
| Data source or rules | Withdraw the source approvals or disable weather fetch. Keep the conformance policy off outside fixture mode. Verify approved independent facts survive and affected reads or recommendations abstain. |
| iOS or Android feature incident | Return to the default build gate. Verify the disabled artifact and regular weather and saved-place navigation. Keep saved-place storage intact. Test an existing shortcut after re-enabling a qualified compatible build; a shortcut to a removed action can be unavailable while that action is absent. |
| Additive hourly fields | Roll back the optional producer fields with the previous compatible server artifact if the enrichment is at fault. New readers must accept the older chart-only payload. Verify the legacy weather rows and existing cache read path with the Node 16.20.2 replay. Do not fabricate replacement hourly facts or clear the existing cache for this rollback. |

The automated replay covers MCP card withdrawal, independent route disablement,
selection and legacy-session invalidation, source denial and the hourly
wire rollback. The package checks exercise native registration presence and
absence. Before qualifying a channel, repeat recovery on its exact artifact
and record shortcut behavior, retained favorites, detail action behavior and
read counts. A missing rollback observation holds that channel.
