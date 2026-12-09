import Foundation
import Testing
import TWModel
import TWWatch

private final class Round3BoolFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var flag: Bool
    init(_ initial: Bool) { self.flag = initial }
    var value: Bool {
        get { lock.withLock { flag } }
        set { lock.withLock { flag = newValue } }
    }
}

private final class Round3TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date
    init(_ initial: Date) { self.current = initial }
    var now: Date {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }
    func advance(by seconds: TimeInterval) {
        lock.withLock { current = current.addingTimeInterval(seconds) }
    }
}

@MainActor
private final class Round3LocationDriver: WatchLocationDriver {
    var authorizationStatus: WatchLocationAuthorization = .notDetermined
    var servicesEnabled = true
    var cached: WatchLocationFixSample?
    var onRequestLocation: (() -> Void)?
    var requestAuthorizationCount = 0

    func locationServicesEnabled() async -> Bool { servicesEnabled }
    func requestWhenInUseAuthorization() { requestAuthorizationCount += 1 }
    func cachedLocation() -> WatchLocationFixSample? { cached }
    func requestLocation() { onRequestLocation?() }
}

struct WatchRound3RegressionTests {
    private func makeIsolatedDefaults() -> (UserDefaults, String, URL) {
        let suite = "net.wizardfactory.todayweather.watchtests.r3.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let lockURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("tw-watch-lock-\(UUID().uuidString).lock")
        return (defaults, suite, lockURL)
    }

    // MARK: - 1. CLAUDE-B-12 / CODEX-B-14: Single navigation owner & dismissal cleanup

    @Test @MainActor func refreshResumeAndTimerPreserveNavigationWhileExplicitRouteResetsAndDismissClearsNotice() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: lockURL)
            try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
        }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let busan = WatchSavedPlace(id: "busan", name: "부산", lat: 35.179, long: 129.075, address: "부산광역시")
        let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        store.applyPhoneSync(WatchSettingsSyncPayload(updatedAt: baseNow, units: nil, savedPlaces: [busan]))

        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let clock = Round3TestClock(baseNow)
        let shouldFail = Round3BoolFlag(false)
        let transport = RecordingWatchTransport { request in
            let code = shouldFail.value ? 503 : 200
            let response = HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { clock.now })

        let session = WatchAppSession(
            store: store,
            now: { clock.now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: { .success(WatchCoordinate(lat: 37.56, long: 126.98)) },
            coordinator: coordinator,
            serverConfigured: true
        )

        // User pushes W2 (.rain) and opens W4 (showPlaces = true): refresh (success & failure),
        // sceneDidBecomeActive, and boundary recheck MUST preserve user navigation.
        session.navigationPath = [.rain()]
        await session.refresh()
        #expect(session.navigationPath == [.rain()])
        #expect(session.snapshot != nil)

        shouldFail.value = true
        await session.refresh()
        #expect(session.navigationPath == [.rain()])

        _ = session.sceneDidBecomeActive()
        session.recheckFreshness()
        #expect(session.navigationPath == [.rain()])

        // Unknown place F1 route opens W4 with notice; dismissing W4 clears unknownPlaceNotice
        // and subsequent refresh/resume/timer must NOT reopen W4.
        let startedUnknown = session.handleRoute(WatchRoute.today(placeID: "deleted-city", metric: .temperature))
        #expect(startedUnknown == false)
        #expect(session.navigationPath.isEmpty)
        #expect(session.showPlaces == true)
        #expect(session.unknownPlaceNotice != nil)

        session.showPlaces = false
        #expect(session.unknownPlaceNotice == nil)

        shouldFail.value = false
        await session.refresh()
        _ = session.sceneDidBecomeActive()
        session.recheckFreshness()
        #expect(session.showPlaces == false)
        #expect(session.unknownPlaceNotice == nil)

        // Known place F1 route explicitly resets navigationPath & closes W4.
        session.navigationPath = [.air()]
        session.showPlaces = true
        let startedKnown = session.handleRoute(WatchRoute.today(placeID: "busan", metric: .temperature))
        #expect(startedKnown == true)
        #expect(session.navigationPath.isEmpty)
        #expect(session.showPlaces == false)
        #expect(session.selection == busan.selection)
    }

    // MARK: - 2. CODEX-B-4: Failed refresh advances now to completion time for boundary scheduling

    @Test @MainActor func failedRefreshAdvancesNowToCompletionTimeAndSchedulesRemainingBoundaryDelay() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: lockURL)
            try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
        }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let cached = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "current-cached",
            fetchedAt: obsAt
        )
        store.saveSnapshot(cached)

        // Expiry boundary is obsAt + 10801. Start 30s before expiry.
        let expiryBoundary = obsAt.addingTimeInterval(10_801)
        let start = expiryBoundary.addingTimeInterval(-30)
        let clock = Round3TestClock(start)

        let session = WatchAppSession(
            store: store,
            now: { clock.now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: {
                // Simulate 10 seconds passing before failing.
                clock.advance(by: 10)
                return .failure(.noFix)
            },
            coordinator: nil,
            serverConfigured: true
        )

        await session.refresh()
        #expect(session.now == start.addingTimeInterval(10))
        let delay = try #require(session.lastScheduledBoundaryDelay)
        #expect(abs(delay - 20) < 0.5)

        // Now simulate a refresh that crosses past expiry before failing -> immediately expired.
        let crossingSession = WatchAppSession(
            store: store,
            now: { clock.now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: {
                clock.advance(by: 25) // now 5s past expiry boundary
                return .failure(.noFix)
            },
            coordinator: nil,
            serverConfigured: true
        )
        await crossingSession.refresh()
        #expect(crossingSession.presentation?.freshness == .expired)
        #expect(crossingSession.presentation?.suppressesLiveValue == true)
    }

    // MARK: - 3. CODEX-B-5: Unit-mismatched stale write rejection, cross-instance lock, and cross-process lease

    @Test func storeRejectsStaleUnitWriteAcrossInstancesAndWidgetRespectsCrossProcessLease() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: lockURL)
            try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
        }

        let appStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let widgetStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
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

        // User switches selected units to F and saves imperial snapshot at now + 60.
        appStore.saveUnits(imperialUnits)
        let imperialSnap = try WatchSnapshotProjector.project(
            raw: try JSONValue.parse(imperialData),
            selection: .currentLocation,
            requestedUnits: imperialUnits,
            requestIdentity: "id-f",
            fetchedAt: now.addingTimeInterval(60)
        )
        #expect(appStore.saveSnapshot(imperialSnap) == true)

        // Older C snapshot from another store instance (simulating another process) MUST be rejected.
        let olderMetricSnap = try WatchSnapshotProjector.project(
            raw: try JSONValue.parse(seoulData),
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-c",
            fetchedAt: now
        )
        #expect(widgetStore.saveSnapshot(olderMetricSnap) == false)
        #expect(appStore.snapshot(for: "current")?.units == imperialUnits)

        // Coordinator receiving a rejected metric response MUST return nil rather than returning stale C snapshot.
        let metricTransport = RecordingWatchTransport { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let metricClient = WatchWeatherClient(baseURL: "https://weather.example", transport: metricTransport)
        let metricCoordinator = WatchRefreshCoordinator(client: metricClient, store: widgetStore, now: { now })
        let rejected = try await metricCoordinator.refresh(
            selection: .currentLocation,
            coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
            units: .mobileDefault
        )
        #expect(rejected == nil)
        #expect(appStore.snapshot(for: "current")?.units == imperialUnits)

        // Active cross-process lease prevents WatchTimelinePlanner from sending duplicate HTTP request.
        let savedSeoul = WatchPlaceSelection.saved(id: "seoul", name: "서울", lat: 37.56, long: 126.98, address: nil)
        appStore.saveSelectedPlace(savedSeoul)
        appStore.saveUnits(.mobileDefault)
        let identity = savedSeoul.requestIdentity(resolvedFix: savedSeoul.savedCoordinate, units: .mobileDefault)
        let leaseToken = try #require(appStore.beginInFlightLease(for: savedSeoul.id, identity: identity, now: now, ttl: 15))

        let widgetTransport = RecordingWatchTransport { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let widgetClient = WatchWeatherClient(baseURL: "https://weather.example", transport: widgetTransport)
        let widgetCoordinator = WatchRefreshCoordinator(
            client: widgetClient,
            store: widgetStore,
            now: { now.addingTimeInterval(2) },
            peerPollInterval: .milliseconds(5),
            maxPeerWaitAttempts: 5
        )

        _ = await WatchTimelinePlanner.buildTimeline(
            store: widgetStore,
            coordinator: widgetCoordinator,
            serverURL: "https://weather.example",
            now: { now.addingTimeInterval(2) }
        )
        let widgetRequests = await widgetTransport.recordedRequests()
        #expect(widgetRequests.isEmpty)

        appStore.endInFlightLease(for: savedSeoul.id, token: leaseToken)
        #expect(widgetStore.hasActiveInFlightLease(for: savedSeoul.id, identity: identity, now: now.addingTimeInterval(2)) == false)
    }

    // MARK: - 4. CODEX-B-15: A -> B -> A overlapping refresh coalescing

    @Test func overlappingABARefreshReturnsNilForA1AndBAndPersistsLatestA2() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: lockURL)
            try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
        }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let coordA = WatchCoordinate(lat: 37.56, long: 126.98)
        let coordB = WatchCoordinate(lat: 35.18, long: 129.08)

        // Each send waits for its own release, so the order is set by the test, not by timing:
        // A1 starts, then B, then A2; B answers first, then the slow A1, then A2.
        let counter = Round3CallCounter()
        let started = AsyncSignal()
        let releases = [AsyncSignal(), AsyncSignal(), AsyncSignal()]
        let transport = RecordingWatchTransport { request in
            let seq = counter.next()
            await started.signal()
            if seq <= releases.count { await releases[seq - 1].wait() }
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }

        let clock = Round3TestClock(baseNow)
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: {
            clock.advance(by: 1)
            return clock.now
        })

        let taskA1 = Task {
            try await coordinator.refresh(selection: .currentLocation, coordinate: coordA, units: .mobileDefault)
        }
        #expect(await started.wait(atLeast: 1, within: .seconds(60)))

        let taskB = Task {
            try await coordinator.refresh(selection: .currentLocation, coordinate: coordB, units: .mobileDefault)
        }
        #expect(await started.wait(atLeast: 2, within: .seconds(60)))

        let taskA2 = Task {
            try await coordinator.refresh(selection: .currentLocation, coordinate: coordA, units: .mobileDefault)
        }
        #expect(await started.wait(atLeast: 3, within: .seconds(60)), "A2 sends its own request")

        await releases[1].signal()
        _ = try await taskB.value
        await releases[0].signal()
        _ = try await taskA1.value
        await releases[2].signal()

        let resultA1 = try await taskA1.value
        let resultB = try await taskB.value
        let resultA2 = try await taskA2.value

        #expect(resultA1 == nil)
        #expect(resultB == nil)
        let finalA2 = try #require(resultA2)
        let expectedIdentityA = WatchPlaceSelection.currentLocation.requestIdentity(resolvedFix: coordA, units: .mobileDefault)
        #expect(finalA2.requestIdentity == expectedIdentityA)
        #expect(store.snapshot(for: "current") == finalA2)
    }

    // MARK: - 5. CODEX-B-7: Minute-precision DST gap (Australia/Lord_Howe 30-min spring-forward)

    @Test func rejects30MinuteDstGapOnLordHoweAndAcceptsValidMinuteAfterJump() throws {
        // Australia/Lord_Howe springs forward 30 minutes on 2026-10-04: 01:59 -> 02:30.
        // Therefore 2026-10-04 02:15 does NOT exist, while 2026-10-04 02:45 DOES exist.
        let londonBase = try WatchTestCorpus.read("inputs/vc-london.json")
        let fetchedAt = WatchTestCorpus.kstDate(year: 2026, month: 10, day: 5, hour: 12, minute: 0)

        func makeLordHowe(
            yesterdayDate: String?,
            yesterdayTime: JSONValue?,
            yesterdayDateObj: String?,
            currentDateObj: String = "2026.10.05 02:45"
        ) -> JSONValue {
            var root = londonBase.objectValue!
            var tz = root["timezone"]!.objectValue!
            tz["timezoneId"] = .string("Australia/Lord_Howe")
            root["timezone"] = .object(tz)

            var thisTime = root["thisTime"]!.arrayValue!
            var yObj = thisTime[0].objectValue!
            yObj["date"] = yesterdayDate.map(JSONValue.string)
            yObj["time"] = yesterdayTime
            yObj["dateObj"] = yesterdayDateObj.map(JSONValue.string)
            yObj["t1h"] = .number(16.0)
            thisTime[0] = .object(yObj)

            var cObj = thisTime[1].objectValue!
            cObj["date"] = .string("20261005")
            cObj["time"] = .number(2)
            cObj["dateObj"] = .string(currentDateObj)
            cObj["t1h"] = .number(18.0)
            thisTime[1] = .object(cObj)
            root["thisTime"] = .array(thisTime)
            return .object(root)
        }

        // Case A: via dateObj only ("2026.10.04 02:15") -> rejected
        let viaDateObj = try WatchSnapshotProjector.project(
            raw: makeLordHowe(yesterdayDate: nil, yesterdayTime: nil, yesterdayDateObj: "2026.10.04 02:15"),
            selection: .saved(id: "lh", name: "Lord Howe", lat: -31.55, long: 159.08, address: nil),
            requestedUnits: .mobileDefault,
            requestIdentity: "lh-1",
            fetchedAt: fetchedAt
        )
        #expect(viaDateObj.departure.yesterdayComparison == nil)

        // Case B: via 4-digit "0215" string time -> rejected
        let viaHHmm = try WatchSnapshotProjector.project(
            raw: makeLordHowe(yesterdayDate: "20261004", yesterdayTime: .string("0215"), yesterdayDateObj: nil),
            selection: .saved(id: "lh", name: "Lord Howe", lat: -31.55, long: 159.08, address: nil),
            requestedUnits: .mobileDefault,
            requestIdentity: "lh-2",
            fetchedAt: fetchedAt
        )
        #expect(viaHHmm.departure.yesterdayComparison == nil)

        // Case C: via date + numeric time 2 + dateObj "2026.10.04 02:15" -> rejected
        let viaCombined = try WatchSnapshotProjector.project(
            raw: makeLordHowe(yesterdayDate: "20261004", yesterdayTime: .number(2), yesterdayDateObj: "2026.10.04 02:15"),
            selection: .saved(id: "lh", name: "Lord Howe", lat: -31.55, long: 159.08, address: nil),
            requestedUnits: .mobileDefault,
            requestIdentity: "lh-3",
            fetchedAt: fetchedAt
        )
        #expect(viaCombined.departure.yesterdayComparison == nil)

        // Case D: valid post-jump minute 02:45 -> accepted!
        let validAfterJump = try WatchSnapshotProjector.project(
            raw: makeLordHowe(yesterdayDate: "20261004", yesterdayTime: .number(2), yesterdayDateObj: "2026.10.04 02:45"),
            selection: .saved(id: "lh", name: "Lord Howe", lat: -31.55, long: 159.08, address: nil),
            requestedUnits: .mobileDefault,
            requestIdentity: "lh-4",
            fetchedAt: fetchedAt
        )
        #expect(validAfterJump.departure.yesterdayComparison?.delta == 2.0)
        #expect(validAfterJump.departure.yesterdayComparison?.direction == .warmer)
    }

    // MARK: - 6. CODEX-B-8: .dated + nil temperature + known observation time VoiceOver

    @Test func datedMissingTemperatureIncludesObservationTimeInFaceAndDetailVoiceOver() {
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let snapshot = WatchWeatherSnapshot(
            placeID: "current",
            selection: .currentLocation,
            requestIdentity: "dated-nil-temp",
            resolvedName: "회현동",
            resolvedAddress: "서울특별시 중구 회현동",
            country: "KR",
            coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
            timeZoneID: "Asia/Seoul",
            units: .mobileDefault,
            source: .kma,
            fetchedAt: obsAt,
            departure: WatchDepartureReading(
                currentTemperature: nil,
                temperatureUnit: "C",
                temperatureObservedAt: obsAt,
                observationSource: "KMA_STATION_LIVE",
                observationStationID: "108",
                yesterdayComparison: nil,
                dailyRange: WatchDailyTemperatureRange(low: 2, high: 8, civilDate: "2026-11-08"),
                skyIcon: nil,
                weatherSummary: nil
            )
        )

        let pres = WatchDepartureFormatter.format(snapshot: snapshot, now: obsAt.addingTimeInterval(7_200))
        #expect(pres.freshness == .dated)
        #expect(pres.detailTemperatureText == nil)
        #expect(pres.rectangularSecondary?.contains("오전 12시 39분 관측") == true)
        #expect(pres.detailObservationTimeText.contains("오전 12시 39분 관측"))
        #expect(pres.voiceOverText.contains("오전 12시 39분 관측"))
        #expect(pres.detailVoiceOverText.contains("오전 12시 39분 관측"))
    }

    // MARK: - 7. CODEX-B-16: Daily low/high civilDate match & next-day / midnight hiding

    @Test @MainActor func dailyRangeShowsOnlyOnMatchingCivilDateAndHidesAtLocalMidnight() throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: lockURL)
            try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
        }

        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let snapshot = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-range-date",
            fetchedAt: obsAt
        )
        #expect(snapshot.departure.dailyRange?.civilDate == "2026-11-08")

        // Same civil date (2026-11-08 23:55 KST) -> range shown & spoken.
        let lateSameDay = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 23, minute: 55)
        let sameDayPres = WatchDepartureFormatter.format(snapshot: snapshot, now: lateSameDay)
        #expect(sameDayPres.detailRangeText == "최저 2° / 최고 8°")
        #expect(sameDayPres.detailVoiceOverText.contains("최저 2도"))

        // Next civil date (2026-11-09 00:00 KST) & +2 days -> range hidden & excluded from VoiceOver.
        let nextDayMidnight = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 9, hour: 0, minute: 0)
        let nextDayPres = WatchDepartureFormatter.format(snapshot: snapshot, now: nextDayMidnight)
        #expect(nextDayPres.detailRangeText == nil)
        #expect(!nextDayPres.detailVoiceOverText.contains("최저"))
        #expect(!nextDayPres.detailVoiceOverText.contains("최고"))

        let twoDaysLater = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 10, hour: 10, minute: 0)
        let twoDaysPres = WatchDepartureFormatter.format(snapshot: snapshot, now: twoDaysLater)
        #expect(twoDaysPres.detailRangeText == nil)

        // WatchAppSession schedules local midnight transition (5 minutes from 23:55 KST) even when freshness is already expired.
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        store.saveSnapshot(snapshot)
        let clock = Round3TestClock(lateSameDay)
        let session = WatchAppSession(
            store: store,
            now: { clock.now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) }
        )
        #expect(session.presentation?.detailRangeText == "최저 2° / 최고 8°")
        let midnightDelay = try #require(session.lastScheduledBoundaryDelay)
        #expect(abs(midnightDelay - 300) < 1.0)

        clock.now = nextDayMidnight
        session.recheckFreshness()
        #expect(session.presentation?.detailRangeText == nil)
    }

    // MARK: - 8. CLAUDE-B-13: Late authorization grant after 30s timeout triggers auto-refresh

    @Test @MainActor func lateAuthorizationGrantAfterTimeoutTriggersAutoRefreshWithoutDuplicateDuringInFlightPrompt() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: lockURL)
            try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
        }

        let driver = Round3LocationDriver()
        let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let locationSession = WatchLocationSession(
            driver: driver,
            now: { baseNow },
            authorizationTimeout: .milliseconds(30)
        )

        var lateGrantCalls = 0
        locationSession.onLateAuthorizationGranted = {
            lateGrantCalls += 1
        }

        // First: authorization times out (.notDetermined -> .authorizationTimedOut).
        let firstResult = await locationSession.requestCurrentCoordinate()
        #expect(firstResult == .failure(.authorizationTimedOut))
        #expect(lateGrantCalls == 0)

        // Wire into WatchAppSession that recorded .locationAuthorizationTimedOut.
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let transport = RecordingWatchTransport { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { baseNow })

        driver.onRequestLocation = {
            Task { @MainActor in
                locationSession.handleLocations([
                    WatchLocationFixSample(
                        coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
                        timestamp: baseNow,
                        horizontalAccuracy: 15
                    )
                ])
            }
        }

        let appSession = WatchAppSession(
            store: store,
            now: { baseNow },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: { await locationSession.requestCurrentCoordinate() },
            coordinator: coordinator,
            serverConfigured: true
        )
        await appSession.refresh()
        #expect(appSession.failure == .locationAuthorizationTimedOut)

        locationSession.onLateAuthorizationGranted = {
            lateGrantCalls += 1
            _ = appSession.handleLateLocationAuthorizationGranted()
        }

        // User grants permission after the 30s timeout -> triggers onLateAuthorizationGranted and auto-refreshes!
        driver.authorizationStatus = .authorized
        locationSession.handleAuthorizationChange(.authorized)
        #expect(lateGrantCalls == 1)

        // The grant starts the recovery refresh in a task of its own; wait for its result, not a fixed time.
        #expect(await TransportGate.waitUntil { @MainActor in appSession.snapshot != nil && !appSession.isRefreshing })
        #expect(appSession.snapshot != nil)
        #expect(appSession.failure == nil)

        // Contrast: during an in-flight authorization prompt, granting permission must NOT fire onLateAuthorizationGranted.
        let driver2 = Round3LocationDriver()
        driver2.authorizationStatus = .notDetermined
        let locationSession2 = WatchLocationSession(
            driver: driver2,
            now: { baseNow },
            authorizationTimeout: .seconds(5)
        )
        var inFlightLateCalls = 0
        locationSession2.onLateAuthorizationGranted = { inFlightLateCalls += 1 }
        driver2.onRequestLocation = {
            Task { @MainActor in
                locationSession2.handleLocations([
                    WatchLocationFixSample(
                        coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
                        timestamp: baseNow,
                        horizontalAccuracy: 10
                    )
                ])
            }
        }
        let inFlightTask = Task { @MainActor in
            await locationSession2.requestCurrentCoordinate()
        }
        // Grant only once the prompt is actually in flight.
        #expect(await TransportGate.waitUntil { @MainActor in driver2.requestAuthorizationCount == 1 })
        driver2.authorizationStatus = .authorized
        locationSession2.handleAuthorizationChange(.authorized)
        let inFlightResult = await inFlightTask.value
        #expect(inFlightResult == .success(WatchCoordinate(lat: 37.56, long: 126.98)))
        #expect(inFlightLateCalls == 0)
    }
}

private final class Round3CallCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0
    func next() -> Int {
        lock.withLock {
            count += 1
            return count
        }
    }
}
