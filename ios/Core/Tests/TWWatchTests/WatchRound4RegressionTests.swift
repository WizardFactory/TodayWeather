import Foundation
import Testing
import TWModel
import TWWatch

private final class Round4Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    func increment() -> Int {
        lock.withLock {
            value += 1
            return value
        }
    }
    var current: Int {
        lock.withLock { value }
    }
}

private final class Round4BoolBox: @unchecked Sendable {
    private let lock = NSLock()
    private var flag = false
    var value: Bool {
        get { lock.withLock { flag } }
        set { lock.withLock { flag = newValue } }
    }
}

@MainActor
private final class Round4SessionBox {
    weak var session: WatchAppSession?
}

struct WatchRound4RegressionTests {
    private func makeIsolatedDefaults() -> (UserDefaults, String, URL) {
        let suite = "net.wizardfactory.todayweather.watchtests.r4.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let lockURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("tw-watch-r4-\(UUID().uuidString).lock")
        return (defaults, suite, lockURL)
    }

    private func cleanup(defaults: UserDefaults, suite: String, lockURL: URL) {
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: lockURL)
        try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
    }

    private func isoDate(_ string: String) -> Date {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: string)!
    }

    private var imperialUnits: WatchUnits {
        WatchUnits(
            temperatureUnit: "F",
            windSpeedUnit: "mph",
            pressureUnit: "inHg",
            distanceUnit: "mi",
            precipitationUnit: "in",
            airUnit: "airnow"
        )
    }

    // MARK: - 1. CODEX-B-18: Fail-closed when shared store lock cannot be opened

    @Test func storeLockFailureFailsClosedWithoutMutatingState() throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        let blockingFile = FileManager.default.temporaryDirectory
            .appendingPathComponent("tw-watch-r4-file-\(UUID().uuidString)")
        FileManager.default.createFile(atPath: blockingFile.path, contents: Data("block".utf8))
        let invalidLockURL = blockingFile
            .appendingPathComponent("nested")
            .appendingPathComponent("watch.v1.store.lock")
        defer {
            cleanup(defaults: defaults, suite: suite, lockURL: lockURL)
            try? FileManager.default.removeItem(at: blockingFile)
        }

        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let initialSnap = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "initial-snap",
            fetchedAt: obsAt
        )
        let newerSnap = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "newer-snap",
            fetchedAt: obsAt.addingTimeInterval(300)
        )

        // Seed existing data through a valid store first.
        let validStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        validStore.saveUnits(.mobileDefault)
        #expect(validStore.saveSnapshot(initialSnap) == true)

        // Broken lock path under a regular file must fail closed without mutating stored data.
        let brokenStore = WatchSnapshotStore(defaults: defaults, lockFileURL: invalidLockURL)
        #expect(brokenStore.saveSnapshot(newerSnap) == false)
        #expect(brokenStore.saveUnits(imperialUnits) == false)
        #expect(
            brokenStore.tryAcquireInFlightLease(for: "current", identity: "newer-snap", now: obsAt)
                == .lockUnavailable
        )
        #expect(FileManager.default.fileExists(atPath: invalidLockURL.path) == false)

        // Existing data remains intact.
        #expect(validStore.units() == .mobileDefault)
        #expect(validStore.snapshot(for: "current") == initialSnap)
    }

    // MARK: - 2. CODEX-B-5: Bidirectional app <-> widget cross-process lease deduplication & consumption

    @Test @MainActor func bidirectionalAppAndWidgetRefreshDeduplicatesToSingleNetworkCallAndSharesResult() async throws {
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let savedSeoul = WatchPlaceSelection.saved(id: "seoul", name: "서울", lat: 37.56, long: 126.98, address: nil)

        // Direction A: Widget acquires lease first -> App waits and consumes widget's result (1 HTTP request total).
        do {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

            let appStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            let widgetStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            appStore.saveSelectedPlace(savedSeoul)
            appStore.saveUnits(.mobileDefault)

            let gate = TransportGate()
            let transport = gate.transport(seoulData)
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
            let widgetCoordinator = WatchRefreshCoordinator(client: client, store: widgetStore, now: { baseNow })
            let appCoordinator = WatchRefreshCoordinator(
                client: client,
                store: appStore,
                now: { baseNow },
                sleep: gate.peerSleep,
                maxPeerWaitAttempts: 100_000
            )

            let appSession = WatchAppSession(
                store: appStore,
                now: { baseNow },
                sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                coordinator: appCoordinator,
                serverConfigured: true
            )

            let widgetTask = Task {
                await WatchTimelinePlanner.buildTimeline(
                    store: widgetStore,
                    coordinator: widgetCoordinator,
                    serverURL: "https://weather.example",
                    now: { baseNow }
                )
            }
            // Deterministic: the widget's request is held until the app is confirmed polling its lease.
            await gate.sendStarted.wait()
            let appTask = Task { @MainActor in
                await appSession.refresh()
            }
            #expect(await TransportGate.waitUntil { await gate.peerPolls.value >= 1 })
            await gate.release()
            await appTask.value
            let widgetEntries = await widgetTask.value

            let requests = await transport.recordedRequests()
            #expect(requests.count == 1)
            #expect(widgetEntries.first?.presentation?.detailTemperatureText == "3.3°")
            #expect(appSession.snapshot?.departure.currentTemperature == 3.3)
            #expect(appSession.failure == nil)
        }

        // Direction B: App acquires lease first -> Widget waits and consumes app's result (1 HTTP request total).
        do {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

            let appStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            let widgetStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            appStore.saveSelectedPlace(savedSeoul)
            appStore.saveUnits(.mobileDefault)

            let gate = TransportGate()
            let transport = gate.transport(seoulData)
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
            let appCoordinator = WatchRefreshCoordinator(client: client, store: appStore, now: { baseNow })
            let widgetCoordinator = WatchRefreshCoordinator(
                client: client,
                store: widgetStore,
                now: { baseNow },
                sleep: gate.peerSleep,
                maxPeerWaitAttempts: 100_000
            )

            let appSession = WatchAppSession(
                store: appStore,
                now: { baseNow },
                sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                coordinator: appCoordinator,
                serverConfigured: true
            )

            let appTask = Task { @MainActor in
                await appSession.refresh()
            }
            // Deterministic: the app's request is held until the widget is confirmed polling its lease.
            await gate.sendStarted.wait()
            let widgetTask = Task {
                await WatchTimelinePlanner.buildTimeline(
                    store: widgetStore,
                    coordinator: widgetCoordinator,
                    serverURL: "https://weather.example",
                    now: { baseNow }
                )
            }
            #expect(await TransportGate.waitUntil { await gate.peerPolls.value >= 1 })
            await gate.release()
            let widgetEntries = await widgetTask.value
            await appTask.value

            let requests = await transport.recordedRequests()
            #expect(requests.count == 1)
            #expect(appSession.snapshot?.departure.currentTemperature == 3.3)
            #expect(widgetEntries.first?.presentation?.detailTemperatureText == "3.3°")
        }

        // Direction C: Concurrent atomic `tryAcquireInFlightLease` across two WatchSnapshotStore instances
        // sharing the same lock file yields exactly 1 `.acquired` and all others `.heldByOther`.
        do {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

            let storeA = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            let storeB = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            let identity = savedSeoul.requestIdentity(resolvedFix: savedSeoul.savedCoordinate, units: .mobileDefault)

            let acquisitions = await withTaskGroup(of: WatchInFlightLeaseAcquisition.self) { group in
                for index in 0..<8 {
                    let targetStore = (index % 2 == 0) ? storeA : storeB
                    group.addTask {
                        targetStore.tryAcquireInFlightLease(for: savedSeoul.id, identity: identity, now: baseNow, ttl: 15)
                    }
                }
                var results: [WatchInFlightLeaseAcquisition] = []
                for await result in group {
                    results.append(result)
                }
                return results
            }

            var acquiredTokens: [String] = []
            var heldByOtherCount = 0
            for result in acquisitions {
                switch result {
                case .acquired(let token, _):
                    acquiredTokens.append(token)
                case .heldByOther:
                    heldByOtherCount += 1
                case .lockUnavailable:
                    Issue.record("Unexpected lockUnavailable during concurrent lease acquisition")
                }
            }
            #expect(acquiredTokens.count == 1)
            #expect(heldByOtherCount == 7)
            if let token = acquiredTokens.first {
                #expect(storeA.endInFlightLease(for: savedSeoul.id, token: token) == true)
            }
        }
    }

    // MARK: - 3. CODEX-B-17: Unit switch immediately hides stale-unit snapshot across store, session, and widget

    @Test @MainActor func unitSwitchHidesStaleUnitCacheAcrossStoreSessionAndWidgetBeforeNewFetch() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let now = obsAt.addingTimeInterval(300)
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let celsiusSnap = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-c",
            fetchedAt: obsAt
        )
        store.saveUnits(.mobileDefault)
        #expect(store.saveSnapshot(celsiusSnap) == true)

        let existingSession = WatchAppSession(
            store: store,
            now: { now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) }
        )
        #expect(existingSession.presentation?.detailTemperatureText == "3.3°")

        // Switch units to Fahrenheit before any F network response arrives.
        store.saveUnits(imperialUnits)

        #expect(store.snapshot(for: "current") == nil)

        let freshSession = WatchAppSession(
            store: store,
            now: { now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) }
        )
        #expect(freshSession.presentation == nil)

        _ = existingSession.sceneDidBecomeActive()
        #expect(existingSession.presentation == nil)

        let decision = WatchTimelinePlanner.snapshotDecision(store: store, isPreview: false, now: now)
        #expect(decision == .emptyNeedsRefresh(.currentLocation, WatchRoute.today(placeID: "current", metric: .temperature)))

        let timeline = await WatchTimelinePlanner.buildTimeline(
            store: store,
            coordinator: nil,
            serverURL: nil,
            now: { now }
        )
        #expect(timeline.first?.presentation == nil)
    }

    // MARK: - 4. CODEX-B-16: Midnight DST transition in America/Santiago schedules exact local midnight

    @Test @MainActor func midnightDstStartInAmericaSantiagoSchedulesExactLocalMidnight() {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        // America/Santiago springs forward from 00:00 -> 01:00 on 2026-09-06 (CLST = UTC-3).
        // Therefore 2026-09-07 00:00 CLST is 2026-09-07T03:00:00Z (NOT 04:00:00Z).
        // 23:00 CLST, fetched 30 minutes earlier: the VC unknown-time reading expires three hours after
        // its fetch (04:30:01Z, #3339), after local midnight, so midnight stays the next boundary.
        let lateEveningSantiagoUTC = isoDate("2026-09-07T02:00:00Z")
        let fetchedSantiagoUTC = isoDate("2026-09-07T01:30:00Z")
        let expectedNextMidnightUTC = isoDate("2026-09-07T03:00:00Z")

        let santiagoSnap = WatchWeatherSnapshot(
            placeID: "santiago",
            selection: .saved(id: "santiago", name: "산티아고", lat: -33.45, long: -70.66, address: nil),
            requestIdentity: "santiago-dst",
            resolvedName: "산티아고",
            resolvedAddress: nil,
            country: "CL",
            coordinate: WatchCoordinate(lat: -33.45, long: -70.66),
            timeZoneID: "America/Santiago",
            units: .mobileDefault,
            source: .vc,
            fetchedAt: fetchedSantiagoUTC,
            departure: WatchDepartureReading(
                currentTemperature: 15,
                temperatureUnit: "C",
                temperatureObservedAt: nil,
                observationSource: nil,
                observationStationID: nil,
                yesterdayComparison: nil,
                dailyRange: WatchDailyTemperatureRange(low: 5, high: 18, civilDate: "2026-09-06"),
                skyIcon: nil,
                weatherSummary: nil
            )
        )
        store.saveSelectedPlace(santiagoSnap.selection)
        #expect(store.saveSnapshot(santiagoSnap) == true)

        let session = WatchAppSession(
            store: store,
            now: { lateEveningSantiagoUTC },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) }
        )

        #expect(session.nextDisplayTransition == expectedNextMidnightUTC)
    }

    // MARK: - 5. CLAUDE-B-13: Late auth grant arriving while timeout refresh is still unwinding auto-recovers

    @Test @MainActor func lateAuthorizationDuringInFlightTimeoutRefreshTriggersDeferredRecovery() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let transport = RecordingWatchTransport { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { baseNow })

        let calls = Round4Counter()
        let lateAccepted = Round4BoolBox()
        let sessionBox = Round4SessionBox()

        let session = WatchAppSession(
            store: store,
            now: { baseNow },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: {
                let attempt = calls.increment()
                if attempt == 1 {
                    // Simulate late `.authorized` arriving right as timeout completes,
                    // while `session.isRefreshing` is STILL true before `refresh()` finishes.
                    if let s = sessionBox.session {
                        lateAccepted.value = s.handleLateLocationAuthorizationGranted()
                    }
                    return .failure(.authorizationTimedOut)
                }
                return .success(WatchCoordinate(lat: 37.56, long: 126.98))
            },
            coordinator: coordinator,
            serverConfigured: true
        )
        sessionBox.session = session

        await session.refresh()
        for _ in 0..<200 {
            if session.snapshot != nil && !session.isRefreshing {
                break
            }
            try await Task.sleep(for: .milliseconds(10))
        }

        #expect(lateAccepted.value == true)
        #expect(calls.current == 2)
        #expect(session.failure == nil)
        #expect(session.snapshot?.departure.currentTemperature == 3.3)
    }

    // MARK: - 6. CLAUDE-B-14: Lowercase temperature unit normalization & coordinator.refresh == nil handling

    @Test @MainActor func lowercaseTemperatureUnitNormalizesAndNilCoordinatorRefreshHandlesCacheAndLockFailure() async throws {
        // Part A: Lowercase "c" / "f" normalization in WatchUnits and projector.
        #expect(WatchUnits(temperatureUnit: "c").temperatureUnit == "C")
        #expect(WatchUnits(temperatureUnit: "f").temperatureUnit == "F")

        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        store.saveUnits(.mobileDefault)

        let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let rawKMA = try WatchTestCorpus.read("inputs/kma-seoul.json")
        var lowercaseRoot = rawKMA.objectValue!
        var unitsObj = lowercaseRoot["units"]!.objectValue!
        unitsObj["temperatureUnit"] = .string("c")
        lowercaseRoot["units"] = .object(unitsObj)

        let projected = try WatchSnapshotProjector.project(
            raw: .object(lowercaseRoot),
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "lowercase-c",
            fetchedAt: baseNow
        )
        #expect(projected.units.temperatureUnit == "C")
        #expect(projected.units == .mobileDefault)
        #expect(store.saveSnapshot(projected) == true)

        // Part B: When coordinator.refresh returns nil because a peer committed a newer matching snapshot
        // while this refresh was in flight (same requestIdentity + incremented sequence),
        // WatchAppSession adopts the peer's newly stored snapshot and clears failure.
        let expectedIdentity = WatchPlaceSelection.currentLocation.requestIdentity(
            resolvedFix: WatchCoordinate(lat: 37.56, long: 126.98),
            units: .mobileDefault
        )
        let newerPeerSnap = try WatchSnapshotProjector.project(
            raw: rawKMA,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: expectedIdentity,
            fetchedAt: baseNow.addingTimeInterval(600)
        )

        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let olderTransport = RecordingWatchTransport { request in
            // Simulate a peer committing a newer snapshot with the same requestIdentity while this request is in flight.
            _ = store.saveSnapshot(newerPeerSnap)
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let olderClient = WatchWeatherClient(baseURL: "https://weather.example", transport: olderTransport)
        // Coordinator clock is earlier than newerPeerSnap.fetchedAt -> saveSnapshot rejects and returns nil.
        let olderCoordinator = WatchRefreshCoordinator(client: olderClient, store: store, now: { baseNow })
        let adoptSession = WatchAppSession(
            store: store,
            now: { baseNow },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: { .success(WatchCoordinate(lat: 37.56, long: 126.98)) },
            coordinator: olderCoordinator,
            serverConfigured: true
        )
        adoptSession.snapshot = nil
        await adoptSession.refresh()
        #expect(adoptSession.snapshot == newerPeerSnap)
        #expect(adoptSession.failure == nil)

        // Part C: When coordinator.refresh returns nil due to broken store lock, WatchAppSession surfaces .networkUnavailable.
        let blockingFile = FileManager.default.temporaryDirectory
            .appendingPathComponent("tw-watch-r4-c14-file-\(UUID().uuidString)")
        FileManager.default.createFile(atPath: blockingFile.path, contents: Data("block".utf8))
        let invalidLockURL = blockingFile.appendingPathComponent("sub/watch.lock")
        let (defaults2, suite2, _) = makeIsolatedDefaults()
        defer {
            defaults2.removePersistentDomain(forName: suite2)
            try? FileManager.default.removeItem(at: blockingFile)
        }

        let brokenStore = WatchSnapshotStore(defaults: defaults2, lockFileURL: invalidLockURL)
        let brokenCoordinator = WatchRefreshCoordinator(client: olderClient, store: brokenStore, now: { baseNow })
        let brokenSession = WatchAppSession(
            store: brokenStore,
            now: { baseNow },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: { .success(WatchCoordinate(lat: 37.56, long: 126.98)) },
            coordinator: brokenCoordinator,
            serverConfigured: true
        )
        await brokenSession.refresh()
        #expect(brokenSession.failure == .networkUnavailable)
    }
}
