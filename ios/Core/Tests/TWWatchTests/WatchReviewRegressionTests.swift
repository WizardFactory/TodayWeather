import Foundation
import Testing
import TWModel
import TWWatch

private final class MutableTestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date
    init(_ initial: Date) { self.current = initial }
    var now: Date {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }
}

@MainActor
private final class FakeWatchLocationDriver: WatchLocationDriver {
    var authorizationStatus: WatchLocationAuthorization = .authorized
    var servicesEnabled = true
    var cached: WatchLocationFixSample?
    var requestAuthorizationCount = 0
    var requestLocationCount = 0
    var onRequestAuthorization: (() -> Void)?
    var onRequestLocation: (() -> Void)?

    func locationServicesEnabled() async -> Bool { servicesEnabled }

    func requestWhenInUseAuthorization() {
        requestAuthorizationCount += 1
        onRequestAuthorization?()
    }

    func cachedLocation() -> WatchLocationFixSample? { cached }

    func requestLocation() {
        requestLocationCount += 1
        onRequestLocation?()
    }
}

struct WatchReviewRegressionTests {
    private let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 8, minute: 0)

    private func makeIsolatedDefaults() -> (UserDefaults, String) {
        let suite = "net.wizardfactory.todayweather.watchtests.r2.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return (defaults, suite)
    }

    // MARK: - Fix 1: Location concurrency, timeout cancellation & auth safety

    @Test @MainActor func locationCoalescesConcurrentFixCallersAndNeverCancelsEarlierWaiters() async {
        let driver = FakeWatchLocationDriver()
        let fixedNow = baseNow
        let session = WatchLocationSession(
            driver: driver,
            now: { fixedNow },
            fixTimeout: .seconds(5)
        )
        let expected = WatchCoordinate(lat: 37.5665, long: 126.978)

        driver.onRequestLocation = {
            Task { @MainActor in
                // Wide enough that the second caller has joined on a loaded host (fix timeout 5 s).
                try? await Task.sleep(for: .milliseconds(500))
                session.handleLocations([
                    WatchLocationFixSample(coordinate: expected, timestamp: fixedNow, horizontalAccuracy: 25)
                ])
            }
        }

        async let first = session.requestCurrentCoordinate()
        async let second = session.requestCurrentCoordinate()
        let (r1, r2) = await (first, second)

        #expect(r1 == .success(expected))
        #expect(r2 == .success(expected))
        #expect(driver.requestLocationCount == 1)
    }

    @Test @MainActor func locationCancelledTimeoutNeverResumesSubsequentRequest() async {
        let driver = FakeWatchLocationDriver()
        let fixedNow = baseNow
        let session = WatchLocationSession(
            driver: driver,
            now: { fixedNow },
            // The fixes arrive after 15 and 40 ms; a 5 s timeout keeps a loaded host from timing out first.
            fixTimeout: .seconds(5)
        )
        let firstCoord = WatchCoordinate(lat: 37.56, long: 126.98)
        let secondCoord = WatchCoordinate(lat: 35.17, long: 129.07)

        var call = 0
        driver.onRequestLocation = {
            call += 1
            let currentCall = call
            Task { @MainActor in
                if currentCall == 1 {
                    try? await Task.sleep(for: .milliseconds(15))
                    session.handleLocations([
                        WatchLocationFixSample(coordinate: firstCoord, timestamp: fixedNow, horizontalAccuracy: 10)
                    ])
                } else {
                    try? await Task.sleep(for: .milliseconds(40))
                    session.handleLocations([
                        WatchLocationFixSample(coordinate: secondCoord, timestamp: fixedNow, horizontalAccuracy: 10)
                    ])
                }
            }
        }

        let r1 = await session.requestCurrentCoordinate()
        #expect(r1 == .success(firstCoord))

        // Immediately start a second request before the first timeout duration would have elapsed.
        let r2 = await session.requestCurrentCoordinate()
        #expect(r2 == .success(secondCoord))
    }

    @Test @MainActor func locationAuthTimeoutStaysDistinctFromDenied() async {
        let driver = FakeWatchLocationDriver()
        driver.authorizationStatus = .notDetermined
        let session = WatchLocationSession(
            driver: driver,
            now: { self.baseNow },
            // Both callers must join one prompt before it times out, also on a loaded host.
            authorizationTimeout: .milliseconds(500)
        )

        async let first = session.requestCurrentCoordinate()
        async let second = session.requestCurrentCoordinate()
        let (r1, r2) = await (first, second)

        #expect(r1 == .failure(.authorizationTimedOut))
        #expect(r2 == .failure(.authorizationTimedOut))
        #expect(r1 != .failure(.denied))
        #expect(driver.requestAuthorizationCount == 1)
    }

    // MARK: - Fix 2: W1 freshness re-evaluation on resume & boundary crossing

    @Test @MainActor func appSessionReevaluatesFreshnessAcrossBoundaryAndResume() throws {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let store = WatchSnapshotStore(defaults: defaults)
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let snapshot = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: WatchPlaceSelection.currentLocation.requestIdentity(
                resolvedFix: WatchCoordinate(lat: 37.56, long: 126.98),
                units: .mobileDefault
            ),
            fetchedAt: obsAt
        )
        store.saveSnapshot(snapshot)

        let clock = MutableTestClock(obsAt.addingTimeInterval(600)) // +10 min (.normal)
        let session = WatchAppSession(store: store, now: { clock.now })
        #expect(session.presentation?.freshness == .normal)
        #expect(session.presentation?.detailTemperatureText == "3.3°")

        // Advance past 3 hours (>10800s) -> boundary check must hide live-looking temperature.
        clock.now = obsAt.addingTimeInterval(10_801)
        session.recheckFreshness()
        #expect(session.presentation?.freshness == .expired)
        #expect(session.presentation?.detailTemperatureText == nil)
        #expect(session.presentation?.suppressesLiveValue == true)

        // Scene becomes active -> advances clock and requests refresh.
        clock.now = obsAt.addingTimeInterval(12_000)
        let shouldRefresh = session.sceneDidBecomeActive()
        #expect(shouldRefresh == true)
        #expect(session.now == clock.now)
    }

    // MARK: - Fix 3 & 10: Widget .currentLocation no stale-echo refetch & non-preview empty snapshot

    @Test func widgetCurrentLocationDoesNotRefetchEchoedSnapshotCoordinateAndNonPreviewEmptyShowsNeedsRefresh() async throws {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let store = WatchSnapshotStore(defaults: defaults)

        // Fix 10: non-preview empty snapshot returns emptyNeedsRefresh (NOT sample preview), while preview returns previewPlaceholder.
        let nonPreview = WatchTimelinePlanner.snapshotDecision(store: store, isPreview: false, now: baseNow)
        #expect(nonPreview == .emptyNeedsRefresh(.currentLocation, WatchRoute.today(placeID: "current", metric: .temperature)))
        let preview = WatchTimelinePlanner.snapshotDecision(store: store, isPreview: true, now: baseNow)
        #expect(preview == .previewPlaceholder)

        // Fix 3: .currentLocation with cached snapshot carrying echoed coordinate MUST NOT issue a network request.
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let cached = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "current-cached",
            fetchedAt: obsAt
        )
        #expect(cached.coordinate != nil)
        store.saveSnapshot(cached)

        let transport = RecordingWatchTransport { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (Data("{}".utf8), response)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { obsAt })

        #expect(WatchTimelinePlanner.shouldRefreshInWidget(selection: .currentLocation, serverURL: "https://weather.example") == false)
        let entries = await WatchTimelinePlanner.buildTimeline(
            store: store,
            coordinator: coordinator,
            serverURL: "https://weather.example",
            now: { obsAt }
        )
        let requests = await transport.recordedRequests()
        #expect(requests.isEmpty)
        // Timeline still schedules normal -> dated (+3601s) -> expired (+10801s) entries from local cache.
        #expect(entries.count == 3)
        #expect(entries[0].presentation?.freshness == .normal)
        #expect(entries[1].presentation?.freshness == .dated)
        #expect(entries[2].presentation?.freshness == .expired)
    }

    // MARK: - Fix 4: F1 -> W1 navigation reset, unknown saved place -> W4, overlapping isRefreshing

    @Test @MainActor func routeResetsNavigationOpensW4ForUnknownPlaceAndTracksOverlappingRefreshTokens() {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let store = WatchSnapshotStore(defaults: defaults)
        let busan = WatchSavedPlace(id: "busan", name: "부산", lat: 35.179, long: 129.075, address: "부산광역시")
        store.applyPhoneSync(WatchSettingsSyncPayload(updatedAt: baseNow, units: nil, savedPlaces: [busan]))

        let session = WatchAppSession(store: store, now: { self.baseNow })
        session.navigationPath = [.rain()]
        session.showPlaces = true

        // Known saved place: clears navigation stack, closes W4 sheet, selects busan, triggers refresh.
        let startedKnown = session.handleRoute(WatchRoute.today(placeID: "busan", metric: .temperature))
        #expect(startedKnown == true)
        #expect(session.navigationPath.isEmpty)
        #expect(session.showPlaces == false)
        #expect(session.selection == busan.selection)
        #expect(session.unknownPlaceNotice == nil)

        // Unknown/deleted saved place: does NOT silently fall back to .currentLocation, opens W4 instead.
        session.navigationPath = [.air()]
        let startedUnknown = session.handleRoute(WatchRoute.today(placeID: "deleted-city", metric: .temperature))
        #expect(startedUnknown == false)
        #expect(session.navigationPath.isEmpty)
        #expect(session.showPlaces == true)
        #expect(session.selection == busan.selection)
        #expect(session.unknownPlaceNotice != nil)

        // Overlapping refresh tokens: finishing an earlier token must NOT clear isRefreshing while newer token runs.
        let t1 = session.beginRefreshToken()
        #expect(session.isRefreshing == true)
        let t2 = session.beginRefreshToken()
        #expect(session.isRefreshing == true)
        session.finishRefreshToken(t1)
        #expect(session.isRefreshing == true)
        session.finishRefreshToken(t2)
        #expect(session.isRefreshing == false)
    }

    // MARK: - Fix 5: Superseded fetch returns nil & cross-process store monotonicity

    @Test func supersededCoordinatorFetchReturnsNilAndStoreRejectsOlderFetchedAt() async throws {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let store = WatchSnapshotStore(defaults: defaults)
        let now = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let imperialData = try WatchTestCorpus.readData("inputs/kma-seoul-imperial.json")
        let imperialUnits = WatchUnits(
            temperatureUnit: "F",
            windSpeedUnit: "mph",
            pressureUnit: "inHg",
            distanceUnit: "mi",
            precipitationUnit: "in",
            airUnit: "airnow"
        )

        let metricStarted = AsyncSignal()
        let metricReleased = AsyncSignal()
        let transport = RecordingWatchTransport { request in
            let url = request.url!
            let isMetric = url.absoluteString.contains("temperatureUnit=C")
            if isMetric {
                // The metric response arrives only after the imperial refresh finished.
                await metricStarted.signal()
                await metricReleased.wait()
            }
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (isMetric ? seoulData : imperialData, response)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })

        let slowTask = Task {
            try await coordinator.refresh(
                selection: .currentLocation,
                coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
                units: .mobileDefault
            )
        }
        #expect(await metricStarted.wait(atLeast: 1, within: .seconds(60)), "the metric request is in flight")

        store.saveUnits(imperialUnits)
        let newer = try await coordinator.refresh(
            selection: .currentLocation,
            coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
            units: imperialUnits
        )
        #expect(newer != nil)

        // Superseded fetch MUST return nil instead of returning stale snapshot.
        await metricReleased.signal()
        let staleResult = try await slowTask.value
        #expect(staleResult == nil)

        // Cross-process store monotonicity: refuse to overwrite same place+units with older fetchedAt.
        store.saveUnits(.mobileDefault)
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let newerSnap = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-new",
            fetchedAt: now.addingTimeInterval(300)
        )
        let olderSnap = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-old",
            fetchedAt: now
        )
        #expect(store.saveSnapshot(newerSnap) == true)
        #expect(store.saveSnapshot(olderSnap) == false)
        #expect(store.snapshot(for: "current")?.fetchedAt == newerSnap.fetchedAt)
    }

    // MARK: - Fix 6: Partial echoed units validation

    @Test func partialEchoedUnitsRejectsMismatchedTemperatureUnit() throws {
        let imperial = try WatchTestCorpus.read("inputs/kma-seoul-imperial.json")
        var root = imperial.objectValue!
        var unitsObj = root["units"]!.objectValue!
        unitsObj["airUnit"] = nil // Strip one of the 6 keys
        root["units"] = .object(unitsObj)

        #expect(throws: WatchProjectionError.self) {
            _ = try WatchSnapshotProjector.project(
                raw: .object(root),
                selection: .currentLocation,
                requestedUnits: .mobileDefault,
                requestIdentity: "id-partial-units",
                fetchedAt: baseNow
            )
        }
    }

    // MARK: - Fix 7 & 8: DST spring-forward non-existent hour, 24:30, and extreme numeric hour

    @Test func rejectsDstSpringForwardGapNonZero24HourAndExtremeNumericHour() throws {
        // 1. Europe/London DST spring-forward: 2026-03-29 01:00 does NOT exist (clocks jump 00:59 -> 02:00 BST).
        let londonBase = try WatchTestCorpus.read("inputs/vc-london.json")
        var gapRoot = londonBase.objectValue!
        var thisTime = gapRoot["thisTime"]!.arrayValue!
        var yObj = thisTime[0].objectValue!
        yObj["date"] = .string("20260329")
        yObj["time"] = .number(1)
        yObj["dateObj"] = .string("2026.03.29 01:00")
        yObj["t1h"] = .number(8.0)
        thisTime[0] = .object(yObj)

        var cObj = thisTime[1].objectValue!
        cObj["date"] = .string("20260330")
        cObj["time"] = .number(1)
        cObj["dateObj"] = .string("2026.03.30 01:10")
        cObj["t1h"] = .number(10.0)
        thisTime[1] = .object(cObj)
        gapRoot["thisTime"] = .array(thisTime)

        let gapSnap = try WatchSnapshotProjector.project(
            raw: .object(gapRoot),
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: nil),
            requestedUnits: .mobileDefault,
            requestIdentity: "id-dst-gap",
            fetchedAt: baseNow
        )
        #expect(gapSnap.departure.yesterdayComparison == nil)

        // 2. Reject 24:30 (only exact 24:00 may roll over to next day 00:00).
        let kmaBase = try WatchTestCorpus.read("inputs/kma-seoul.json")
        var bad24Root = kmaBase.objectValue!
        var bad24Current = bad24Root["current"]!.objectValue!
        var bad24Yesterday = bad24Current["yesterday"]!.objectValue!
        bad24Yesterday["time"] = .string("2430")
        bad24Current["yesterday"] = .object(bad24Yesterday)
        bad24Root["current"] = .object(bad24Current)

        let bad24Snap = try WatchSnapshotProjector.project(
            raw: .object(bad24Root),
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-bad24",
            fetchedAt: baseNow
        )
        #expect(bad24Snap.departure.yesterdayComparison == nil)

        // 3. Extreme finite numeric hour (1e30) must return nil comparison without runtime trap.
        var extremeRoot = kmaBase.objectValue!
        var extremeCurrent = extremeRoot["current"]!.objectValue!
        var extremeYesterday = extremeCurrent["yesterday"]!.objectValue!
        extremeYesterday["time"] = .number(1e30)
        extremeCurrent["yesterday"] = .object(extremeYesterday)
        extremeRoot["current"] = .object(extremeCurrent)

        let extremeSnap = try WatchSnapshotProjector.project(
            raw: .object(extremeRoot),
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-extreme-hour",
            fetchedAt: baseNow
        )
        #expect(extremeSnap.departure.yesterdayComparison == nil)
    }

    // MARK: - Fix 9 & 11: W1 detailVoiceOverText & typed comparisonDirection

    @Test func detailVoiceOverSpeaksVisibleW1ContentIncludingUnknownTimeAndDailyRange() throws {
        // Domestic KMA normal: speaks place, temp, comparison, observation time, daily low/high, and sets typed direction.
        let kmaRaw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let kmaSnap = try WatchSnapshotProjector.project(
            raw: kmaRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-kma-vo",
            fetchedAt: obsAt
        )
        let kmaPres = WatchDepartureFormatter.format(snapshot: kmaSnap, now: obsAt.addingTimeInterval(300))
        #expect(kmaPres.comparisonDirection == .colder)
        #expect(!kmaPres.voiceOverText.contains("구름많음"))
        #expect(kmaPres.detailVoiceOverText.contains("회현동"))
        #expect(kmaPres.detailVoiceOverText.contains("현재 3.3도, 구름많음, 어제 이맘때보다 2.3도 낮음"))
        #expect(kmaPres.detailVoiceOverText.contains("최저 2도"))
        #expect(kmaPres.detailVoiceOverText.contains("최고 8도"))

        // Overseas VC unknownTime: F1 voiceOver suppresses temp, while W1 detailVoiceOverText speaks visible temp, sky condition, comparison, 관측 시각 미상, and daily range.
        // Note: London 2026-11-07 15:39 GMT == 2026-11-08 00:39 KST (matching vc-london today civilDate 2026-11-07).
        let vcRaw = try WatchTestCorpus.read("inputs/vc-london.json")
        let vcSnap = try WatchSnapshotProjector.project(
            raw: vcRaw,
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: "영국 런던"),
            requestedUnits: .mobileDefault,
            requestIdentity: "id-vc-vo",
            fetchedAt: obsAt
        )
        let vcPres = WatchDepartureFormatter.format(snapshot: vcSnap, now: obsAt)
        #expect(vcPres.suppressesLiveValue == true)
        #expect(!vcPres.voiceOverText.contains("9.7"))
        #expect(!vcPres.voiceOverText.contains("구름적음"))
        #expect(vcPres.voiceOverText.contains("시각 미상"))
        #expect(vcPres.detailVoiceOverText.contains("런던"))
        #expect(vcPres.detailVoiceOverText.contains("현재 9.7도, 구름적음, 어제 이맘때보다 1.2도 낮음"))
        #expect(vcPres.detailVoiceOverText.contains("관측 시각 미상"))
        #expect(vcPres.detailVoiceOverText.contains("최저 4.7도"))
        #expect(vcPres.detailVoiceOverText.contains("최고 10.3도"))
    }
}
