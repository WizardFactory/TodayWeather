# Apple Watch qualification · slice A

[#3336](https://github.com/WizardFactory/TodayWeather/issues/3336) · [Spec](../../../specs/issue-3325.md) · [Delivery plan](../../../plans/issue-3325.md)

## Deployment candidate

Use **watchOS 10.0** as the candidate deployment floor for the native iOS 17 generation. The iPhone project and Core package already target iOS 17. Apple lists iPhone XS or later with iOS 17 for Series 9 and Ultra 2 on watchOS 10. Compatibility depends on the installed watchOS and iPhone OS as well as the model. For example, Series 10 starts at watchOS 11 and iOS 18. This candidate preserves the iOS 17 generation and supports configurable WidgetKit complications. TodayWeather's watchOS installed-base distribution is unmeasured. [iPhone deployment settings](../../../ios/TodayWeather.xcodeproj/project.pbxproj) · [Apple pairing table](https://support.apple.com/en-ie/118490) · [Apple configurable complications](https://developer.apple.com/documentation/widgetkit/making-a-configurable-widget)

Reuse the **TWModel → TWDomain** dependency chain. It builds `JSONValue`, `WeatherRequests`, `WeatherConverter`, `ForecastText` and `AirQuality` directly from the iOS sources. Keep response metadata available before conversion. `TWStorage` uses `UIDevice` and is an unsuitable Watch dependency. `TWData` in turn depends on that storage; a Watch client needs its own transport and snapshot lifetime. The phone widget projection collapses readings and its refresh path uses the phone visit gate. [Core manifest](../../../ios/Core/Package.swift) · [Phone identity](../../../ios/Core/Sources/TWStorage/DeviceIdentity.swift) · [Widget projection](../../../ios/WidgetShared/WidgetWeatherProjection.swift) · [Phone refresh](../../../ios/WidgetRefresh/WidgetRefresh.swift)

## Field-to-screen contract

| Screen | Available wire data and fixture observations | Required handling |
| --- | --- | --- |
| F1 / W1 · current temperature and time | KMA `current.t1h` and `current.fieldObservations.t1h.{source,key,stationId}` when identified. Seoul has 3.3 °C from `KMA_STATION_LIVE` at KST `202611080039`. VC `thisTime[1].t1h` has 9.7 °C and local `dateObj`/ `stnDateTime` at 15:41, with no field-level observation record. | Prefer verified provenance for the temperature itself. Domestic `stnDateTime`/ `dateObj` may describe the merged current row and `currentPubDate` is a publication marker. The London timestamp labels the VC current record. Its status as a physical observation is unconfirmed. An unattributed time gets the unknown state and suppresses a current-looking face value. Keep a separate local fetch instant. |
| F1 / W1 · yesterday and daily range | KMA `current.yesterday` has `t1h`, date/hour and `comparisonAvailable`. The server can omit its temperature and set `missing` or `comparisonAvailable: false`. VC `thisTime[0]` becomes `currentWeather.yesterday`; London has the preceding local date at 15:00 and omits the flag. `currentWeather.today.tmn/tmx` comes from the `fromToday: 0` row in `midData.dailyData` or `daily`. | Check the previous civil date and same local hour using the location zone. KMA `24:00` rolls into the next local date. Use the native rounding rules only after eligibility checks. KMA uses `-50` for missing temperatures and skips converting that sentinel to Fahrenheit. A legitimate converted Fahrenheit reading can also equal `-50`; require source or eligibility evidence for the ambiguous value and suppress it if unresolved. Reject missing/null/nonfinite values. The captured pairs compare to −2.3 °C for Seoul, −1.2 °C for London and −5 °F for the separate Seoul imperial capture. |
| F2 / W2 · probability and valid time | Prefer raw KMA `shortest[].{dateObj,pop,pubDate}`: Seoul has 0% at 01:00 and 20% at 02:00. Use raw VC `shortest[].{dateObj,precProb}`: London has 3% at 16:00 and omits `pop`. The coarser KMA `short` and VC `hourly` use `pop`. The native converter retains a chart-oriented slice and drops `shortest`. | Keep source cadence and future coverage; an absent row, invalid/out-of-range probability or unqualified interval is unknown. Keep explicit zero where provenance supports it. KMA `adjustShort` normalizes absent/−1 `short.pop` to zero, losing the distinction in that response path. VC coarse rows can aggregate several hourly inputs. Amount windows such as `rn1Hours`/ `r06Hours` describe accumulation and cannot establish probability coverage. |
| F2 / W2 · forecast issue/expiry | KMA exposes row `shortest[].pubDate` and optional top-level `shortestPubDate` / `shortPubDate` in KST. VC London exposes `pubDate.VC` (15:41:38Z), but omits row publication and explicit interval end/validity. The server's VC response marker can come from the stored current record. | Retain attributable issue time and actual forecast valid slot separately. Preserve an unknown VC forecast cycle and avoid persistent fallback until the cycle, coverage bounds and maximum reuse can be verified. Show a time-point forecast label when only its slot is known. |
| F3 / W3 · pollutant, grade and time | KMA station rows in `airInfoList[].last`, or `current.arpltn` as a distinct reading/source. Seoul list's station is 중구. Its shared `last.dataTime` is midnight KST and `last.date` is 15:00Z on the preceding UTC date. VC uses `airInfo.last` (or the corresponding current air payload); London Google data has local `dataTime` 15:00 with no absolute `date` or station. Both carry `pm25Value/Grade/Str` and `pm10Value/Grade/Str`; London grades are 3 and 2 under `units.airUnit=airkorea`. | Read values, source and time from the same record. The selected station and `current.arpltn` can differ. Shared `last.dataTime` can apply to both constituents of that reading; independent pollutant observation times are absent in these captures. Keep PM10 and PM2.5 independent, concentration in µg/m³, and label grades under the response's validated standard. Missing timestamp gives 시각 미상 in W3 and suppresses a live glance. Missing grade gives 자료 없음; preserve a valid sibling and never remap a provider index using an unrelated standard. Air `forecastPubDate` and forecast series dates describe forecasts. |
| W1–W5 · zone, unit, place and freshness | Top-level `name/address/country/location.{lat,long}` labels the resolved area, with no catalog ID. VC provides `timezone.timezoneId` and offset, while the Seoul capture has no top-level `timezone`; use Asia/Seoul for verified KMA. The top-level `units` echoes the six request units. `WeatherConverter` copies area fields and removes the raw timezone, units and forecast cycle metadata from its projection. | Preserve requested coordinates and units with the request, validate echoed units, and use a validated IANA zone for DST and midnight. A single offset cannot prove an unambiguous instant at a DST fold. Bind cache and in-flight fetches to Watch selection, stable saved ID or current fix identity, and units. Label the actual resolved area. Receive/fetch time belongs to diagnostics and cache bookkeeping. |

Sources: [KMA route and processing order](../../../server/routes/v000903/route.kma.v000903.js) · [KMA current, short, air and result assembly](../../../server/controllers/controllerTown24h.js) · [KMA comparison eligibility](../../../server/lib/history/observations.js) · [VC current and air assembly](../../../server/controllers/worldWeather/controllerWorldWeather.js) · [VC response timestamp origin](../../../server/controllers/worldWeather/dsf.controller.js) · [Native converter](../../../ios/Core/Sources/TWDomain/WeatherConverter.swift) · [Native air standards](../../../ios/Core/Sources/TWDomain/AirQuality.swift)

## Handoff to B–D

- **B — departure and live location.** Add the Watch app and complication targets. Implement a Watch foreground Core Location adapter that requests when-in-use access, requires a fresh fix, and passes it to the coordinate request. The repo's live adapter is the phone's `CoreLocationAccess`; the server location describes the response, and the existing widget receives a prepared URL. Neither supplies a Watch fix. Give the extension a Watch-local snapshot. Test the authorized fix, refusal/no fix and phone absent with real Watch hardware when available. Cover KMA without per-field provenance, overseas with unknown observation provenance, yesterday missing/mismatched and absent/exactly 120 hours/six days since phone use. [Phone location adapter](../../../ios/TodayWeather/Start/CoreLocationAccess.swift) · [Native request construction](../../../ios/Core/Sources/TWDomain/Forecast/WeatherRequests.swift)
- **C — rain and air.** Retain raw rain rows and explicit optional source metadata before conversion. Validate present zero, absent probability, irregular spacing, uncovered hours, midnight and DST. Restrict qualified rain fallback to source/cycle coverage that can be proved. Preserve per-pollutant values, optional time and stated standard, with no time borrowed from the sibling or conditions record. If the approved experience requires distinguishing coerced KMA zeroes, guaranteed interval ends, an attributable VC issuance/observation time or separate air observation times, bring the missing metadata to AK for a release-scope or additive backend decision before claiming those behaviors.
- **D — selection and recovery.** Give Watch selections stable identities and a generation so superseded responses cannot populate the new place or units. Keep paired settings/catalog sync optional and versioned. Cover cold start without sync, removed saved places, same-place dated cache, denied/no fix, expiry, retry, and phone out of range with Watch Wi-Fi or cellular. Check DST gaps/folds using a verified zone. None of those runtime behaviors is exercised by the fixture suite.

## Reproduction and results

Source base `32d0b0bc597fa45d9de8bc2a5c3660692a58c70a`. Tested on 2026-12-05 with Xcode 27.2 (27B52), Swift 6.4.2 and watchOS SDK 27.2. The bundled Seoul and London responses are existing 2026-11-08 v000903 captures from public-coordinate requests with the private API origin omitted. The imperial capture uses a separate request. Missing-air, missing-publication and sentinel cases are corpus mutations. Tests read the bundled JSON through the production parser and converter with no network, credentials or phone state. [Fixture origin](../../../android/tools/corpus/README.md#inputs) · [Copy provenance](../../../ios/provenance/corpus.json) · [Qualification tests](../../../ios/Core/Tests/TWDomainTests/WatchWeatherContractTests.swift)

From the repository root, `swift test --package-path ios/Core --scratch-path /tmp/tw3336-host-build --jobs 6` passed 731 tests, including six qualification cases. Use the package directory for the two build commands:

```sh
cd ios/Core
xcodebuild build -scheme TWDomain -destination 'generic/platform=watchOS' \
  -derivedDataPath /tmp/tw3336-watch-dd CODE_SIGNING_ALLOWED=NO WATCHOS_DEPLOYMENT_TARGET=10.0
xcodebuild build -scheme TWDomain -destination 'generic/platform=watchOS Simulator' \
  -derivedDataPath /tmp/tw3336-watch-sim-dd CODE_SIGNING_ALLOWED=NO WATCHOS_DEPLOYMENT_TARGET=10.0
```

Both builds succeeded. `xcrun vtool -show-build` on the linked TWDomain product reports watchOS minimum 10.0 on device `arm64_32` and simulator `arm64` / `x86_64`. The generic device's additional `arm64` slice reports minimum 26.0; Xcode emits the Swift compile invocation with a 10.0 target, but binary metadata is authoritative for install compatibility. Validate the app and widget bundles on an iOS 17/watchOS 10 pair before claiming deployment support. The coordinator checked availability on this Mac: `xcodebuild -downloadPlatform watchOS -buildVersion 10.5` returned exit 70, “watchOS 10.5 is not available for download.” No watchOS 10 runtime or physical pairing was exercised.

### Isolated Watch runtime test

`xcodebuild test -scheme Core-Package` for the Watch simulator reached the build step and failed because `TWStorage.DeviceIdentity` references `UIDevice`. The TWDomain product scheme in Core has no test action. The scratch package below builds the same TWModel/TWDomain source and test suite with the same corpus and its bundle reader. It excludes the unrelated products.

From the repository root, set `WATCH_SIMULATOR_ID` to an available watchOS simulator UUID. The recorded run used the booted Apple Watch SE 3 (40 mm) on watchOS 27.2 (24S118).

```sh
probe=$(mktemp -d /tmp/tw3336-watch-probe.XXXXXX)
mkdir -p "$probe/Sources" "$probe/Tests/TWDomainTests"
cp -R ios/Core/Sources/TWModel ios/Core/Sources/TWDomain "$probe/Sources/"
cp ios/Core/Tests/TWDomainTests/WatchWeatherContractTests.swift "$probe/Tests/TWDomainTests/"
sed -n '1,/^}/p' ios/Core/Tests/TWDomainTests/CorpusSupport.swift > "$probe/Tests/TWDomainTests/CorpusSupport.swift"
cp -R ios/Core/Tests/TWDomainTests/Corpus "$probe/Tests/TWDomainTests/"
cat > "$probe/Package.swift" <<'SWIFT'
// swift-tools-version: 6.0
import PackageDescription
let package = Package(
    name: "WatchQualification",
    platforms: [.watchOS(.v10)],
    products: [.library(name: "TWDomain", targets: ["TWDomain"])],
    targets: [
        .target(name: "TWModel"),
        .target(name: "TWDomain", dependencies: ["TWModel"]),
        .testTarget(name: "TWDomainTests", dependencies: ["TWModel", "TWDomain"],
                    resources: [.copy("Corpus")]),
    ]
)
SWIFT
cd "$probe"
xcodebuild test -scheme WatchQualification \
  -destination "platform=watchOS Simulator,id=$WATCH_SIMULATOR_ID" \
  -derivedDataPath "$probe/DerivedData" -resultBundlePath "$probe/qualification.xcresult" \
  -only-testing:TWDomainTests/WatchWeatherContractTests \
  -parallel-testing-enabled NO WATCHOS_DEPLOYMENT_TARGET=10.0
```

The simulator run succeeded as `arm64-apple-watchos10.0-simulator`, with six Swift Testing cases and zero failures. The result covers decoding and request construction. The deployment target and the executing runtime are separate evidence. App installation, WidgetKit, pairing, background refresh and location remain downstream checks.
