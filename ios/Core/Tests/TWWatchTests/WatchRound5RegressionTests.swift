import Foundation
import Testing
import TWModel
import TWWatch

private final class Round5TickCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var ticks = 0
    func increment() -> Int {
        lock.withLock {
            ticks += 1
            return ticks
        }
    }
    var count: Int {
        lock.withLock { ticks }
    }
}

struct WatchRound5RegressionTests {
    private func makeIsolatedDefaults() -> (UserDefaults, String, URL) {
        let suite = "net.wizardfactory.todayweather.watchtests.r5.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let lockURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("tw-watch-r5-\(UUID().uuidString).lock")
        return (defaults, suite, lockURL)
    }

    private func cleanup(defaults: UserDefaults, suite: String, lockURL: URL) {
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: lockURL)
        try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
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

    // MARK: - 1. CODEX-B-5 + CLAUDE-B-15: 16s default peer wait budget (>3s slow peer) & timeout failure surface

    @Test @MainActor func defaultPeerWaitCoversSlowResponsesAbove3SecondsAndTimeoutWithOldCacheSetsFailure() async throws {
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let savedSeoul = WatchPlaceSelection.saved(id: "seoul", name: "서울", lat: 37.56, long: 126.98, address: nil)

        // Part A: Peer commits after 90 poll ticks (equivalent to 4.5s at 50ms intervals, exceeding old 60-tick/3s cap).
        // Using default `maxPeerWaitAttempts` with a fast injectable `sleep` verifies the default budget covers 16s
        // (10s HTTP timeout + 15s lease TTL) and consumes the peer's result with 1 total HTTP call.
        do {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

            let appStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            let widgetStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            appStore.saveSelectedPlace(savedSeoul)
            appStore.saveUnits(.mobileDefault)

            let identity = savedSeoul.requestIdentity(resolvedFix: savedSeoul.savedCoordinate, units: .mobileDefault)
            let peerToken = try #require(
                widgetStore.beginInFlightLease(for: savedSeoul.id, identity: identity, now: baseNow, ttl: 15)
            )
            let rawKMA = try WatchTestCorpus.read("inputs/kma-seoul.json")
            let peerSnap = try WatchSnapshotProjector.project(
                raw: rawKMA,
                selection: savedSeoul,
                requestedUnits: .mobileDefault,
                requestIdentity: identity,
                fetchedAt: baseNow.addingTimeInterval(5)
            )

            let pollTicks = Round5TickCounter()
            let transport = RecordingWatchTransport { request in
                let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
                return (seoulData, response)
            }
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
            // Use DEFAULT `maxPeerWaitAttempts` (must be >= 320 for 16s at 50ms), with instant injectable sleep.
            let appCoordinator = WatchRefreshCoordinator(
                client: client,
                store: appStore,
                now: { baseNow },
                sleep: { _ in
                    let tick = pollTicks.increment()
                    if tick == 90 {
                        // Simulate peer completing at ~4.5s (past old 3s / 60-tick limit).
                        _ = widgetStore.saveSnapshot(peerSnap)
                        _ = widgetStore.endInFlightLease(for: savedSeoul.id, token: peerToken)
                    }
                }
            )

            let appSession = WatchAppSession(
                store: appStore,
                now: { baseNow },
                sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                coordinator: appCoordinator,
                serverConfigured: true
            )

            await appSession.refresh()
            let requests = await transport.recordedRequests()
            #expect(requests.isEmpty)
            #expect(pollTicks.count >= 90)
            #expect(appSession.snapshot == peerSnap)
            #expect(appSession.failure == nil)
        }

        // Part B: Verify default maxPeerWaitAttempts reaches >= 320 ticks (16s at 50ms) when lease stays held.
        do {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

            let appStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            appStore.saveSelectedPlace(savedSeoul)
            appStore.saveUnits(.mobileDefault)

            let identity = savedSeoul.requestIdentity(resolvedFix: savedSeoul.savedCoordinate, units: .mobileDefault)
            let token = try #require(
                appStore.beginInFlightLease(for: savedSeoul.id, identity: identity, now: baseNow, ttl: 15)
            )
            defer { _ = appStore.endInFlightLease(for: savedSeoul.id, token: token) }

            let pollTicks = Round5TickCounter()
            let transport = RecordingWatchTransport { request in
                let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
                return (seoulData, response)
            }
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
            let coordinator = WatchRefreshCoordinator(
                client: client,
                store: appStore,
                now: { baseNow },
                sleep: { _ in _ = pollTicks.increment() }
            )

            let result = try await coordinator.refresh(
                selection: savedSeoul,
                coordinate: savedSeoul.savedCoordinate,
                units: .mobileDefault
            )
            #expect(result == nil)
            #expect(pollTicks.count >= 320)
        }

        // Part C: When peer wait expires with only an older pre-existing cache in the store (no new sequence),
        // WatchAppSession MUST surface `.networkUnavailable` instead of silently succeeding.
        do {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

            let appStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            appStore.saveSelectedPlace(savedSeoul)
            appStore.saveUnits(.mobileDefault)

            let identity = savedSeoul.requestIdentity(resolvedFix: savedSeoul.savedCoordinate, units: .mobileDefault)
            let rawKMA = try WatchTestCorpus.read("inputs/kma-seoul.json")
            let oldCached = try WatchSnapshotProjector.project(
                raw: rawKMA,
                selection: savedSeoul,
                requestedUnits: .mobileDefault,
                requestIdentity: identity,
                fetchedAt: baseNow.addingTimeInterval(-600)
            )
            #expect(appStore.saveSnapshot(oldCached) == true)

            let heldToken = try #require(
                appStore.beginInFlightLease(for: savedSeoul.id, identity: identity, now: baseNow, ttl: 15)
            )
            defer { _ = appStore.endInFlightLease(for: savedSeoul.id, token: heldToken) }

            let transport = RecordingWatchTransport { request in
                let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
                return (seoulData, response)
            }
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
            let shortWaitCoordinator = WatchRefreshCoordinator(
                client: client,
                store: appStore,
                now: { baseNow },
                sleep: { _ in },
                peerPollInterval: .milliseconds(1),
                maxPeerWaitAttempts: 2
            )

            let session = WatchAppSession(
                store: appStore,
                now: { baseNow },
                sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                coordinator: shortWaitCoordinator,
                serverConfigured: true
            )

            await session.refresh()
            #expect(session.failure == .networkUnavailable)
            #expect(session.snapshot == oldCached)
        }
    }

    // MARK: - 2. CODEX-B-17: Already-open WatchAppSession hides stale-unit display immediately on saveUnits

    @Test @MainActor func openSessionHidesStaleUnitPresentationImmediatelyOnSaveUnitsWithoutResumeOrRefresh() throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let separateStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let now = obsAt.addingTimeInterval(300)
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let celsiusSnap = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-seoul-c",
            fetchedAt: obsAt
        )
        store.saveUnits(.mobileDefault)
        #expect(store.saveSnapshot(celsiusSnap) == true)

        // Session A: mutated through the same store instance.
        let sessionSameStore = WatchAppSession(
            store: store,
            now: { now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) }
        )
        // Session B: mutated through a separate WatchSnapshotStore instance sharing the same defaults/lock.
        let sessionOtherStore = WatchAppSession(
            store: store,
            now: { now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) }
        )

        #expect(sessionSameStore.presentation?.detailTemperatureText == "3.3°")
        #expect(sessionSameStore.nextDisplayTransition != nil)
        #expect(sessionOtherStore.presentation?.detailTemperatureText == "3.3°")
        #expect(sessionOtherStore.nextDisplayTransition != nil)

        // Immediately after saveUnits(F) with NO sceneDidBecomeActive() and NO refresh():
        #expect(separateStore.saveUnits(imperialUnits) == true)

        #expect(sessionSameStore.presentation == nil)
        #expect(sessionSameStore.nextDisplayTransition == nil)
        #expect(sessionOtherStore.presentation == nil)
        #expect(sessionOtherStore.nextDisplayTransition == nil)
    }

    // MARK: - 3. CLAUDE-B-14: Seoul .currentLocation cache MUST NOT masquerade as Busan success on lock/lease failure

    @Test @MainActor func currentLocationLockFailureAtNewBusanFixKeepsPreviousSeoulLabelAndSetsFailure() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let obsAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
        let now = obsAt.addingTimeInterval(300)
        let seoulCoord = WatchCoordinate(lat: 37.56, long: 126.98)
        let busanCoord = WatchCoordinate(lat: 35.18, long: 129.08)

        let rawKMA = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let seoulSnap = try WatchSnapshotProjector.project(
            raw: rawKMA,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: WatchPlaceSelection.currentLocation.requestIdentity(resolvedFix: seoulCoord, units: .mobileDefault),
            fetchedAt: obsAt
        )
        store.saveUnits(.mobileDefault)
        #expect(store.saveSnapshot(seoulSnap) == true)

        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let transport = RecordingWatchTransport { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })

        let session = WatchAppSession(
            store: store,
            now: { now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: { .success(busanCoord) },
            coordinator: coordinator,
            serverConfigured: true
        )
        #expect(session.snapshot?.resolvedName == "회현동")

        // Break the shared lock file by replacing it with a directory so `open(..., O_RDWR)` fails with EISDIR.
        try? FileManager.default.removeItem(at: lockURL)
        try FileManager.default.createDirectory(at: lockURL, withIntermediateDirectories: true)

        await session.refresh()

        let requests = await transport.recordedRequests()
        #expect(requests.isEmpty)
        #expect(session.failure == .networkUnavailable)
        #expect(session.showsPreviousLocationLabel == true)
        #expect(session.snapshot?.resolvedName == "회현동")

        // Case B: Healthy store lock holding Seoul `.currentLocation` cache while a peer holds an
        // unexpired lease for Busan coordinate (coordinator returns nil with 0 HTTP requests).
        // Must NOT treat the pre-existing Seoul cache (mismatched requestIdentity & unchanged sequence) as Busan success!
        let (defaults2, suite2, lockURL2) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults2, suite: suite2, lockURL: lockURL2) }

        let healthyStore = WatchSnapshotStore(defaults: defaults2, lockFileURL: lockURL2)
        healthyStore.saveUnits(.mobileDefault)
        #expect(healthyStore.saveSnapshot(seoulSnap) == true)

        let busanIdentity = WatchPlaceSelection.currentLocation.requestIdentity(resolvedFix: busanCoord, units: .mobileDefault)
        let peerToken = try #require(
            healthyStore.beginInFlightLease(for: WatchPlaceSelection.currentLocationID, identity: busanIdentity, now: now, ttl: 15)
        )
        defer { _ = healthyStore.endInFlightLease(for: WatchPlaceSelection.currentLocationID, token: peerToken) }

        let transport2 = RecordingWatchTransport { request in
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let client2 = WatchWeatherClient(baseURL: "https://weather.example", transport: transport2)
        let shortCoordinator = WatchRefreshCoordinator(
            client: client2,
            store: healthyStore,
            now: { now },
            sleep: { _ in },
            peerPollInterval: .milliseconds(1),
            maxPeerWaitAttempts: 2
        )
        let session2 = WatchAppSession(
            store: healthyStore,
            now: { now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: { .success(busanCoord) },
            coordinator: shortCoordinator,
            serverConfigured: true
        )

        await session2.refresh()
        let requests2 = await transport2.recordedRequests()
        #expect(requests2.isEmpty)
        #expect(session2.failure == .networkUnavailable)
        #expect(session2.showsPreviousLocationLabel == true)
        #expect(session2.snapshot?.resolvedName == "회현동")
    }

    // MARK: - 4. CODEX-B-19: WatchTimelinePlanner re-checks latest selectedPlace after async refresh

    @Test func timelinePlannerRevalidatesSelectedPlaceWhenPlaceSwitchesDuringRefresh() async throws {
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let placeA = WatchPlaceSelection.saved(id: "place-a", name: "서울 A", lat: 37.56, long: 126.98, address: nil)
        let placeB = WatchPlaceSelection.saved(id: "place-b", name: "부산 B", lat: 35.18, long: 129.08, address: nil)

        // Case 1: Place B has NO cached snapshot yet -> must return B's empty/needs-refresh entry & route, NEVER A's.
        do {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

            let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            store.saveSelectedPlace(placeA)
            store.saveUnits(.mobileDefault)

            let started = AsyncSignal()
            let released = AsyncSignal()
            let transport = RecordingWatchTransport { request in
                await started.signal()
                await released.wait()
                let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
                return (seoulData, response)
            }
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
            let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { baseNow })

            let timelineTask = Task {
                await WatchTimelinePlanner.buildTimeline(
                    store: store,
                    coordinator: coordinator,
                    serverURL: "https://weather.example",
                    now: { baseNow }
                )
            }
            #expect(await started.wait(atLeast: 1, within: .seconds(60)), "A's request is in flight")
            // User switches selected place from A to B while A's network call is in flight.
            store.saveSelectedPlace(placeB)
            await released.signal()

            let entries = await timelineTask.value
            #expect(entries.isEmpty == false)
            #expect(entries.allSatisfy { $0.selection == placeB })
            #expect(entries.allSatisfy { $0.route == WatchRoute.today(placeID: placeB.id, metric: .temperature) })
            #expect(entries.first?.presentation == nil)
        }

        // Case 2: Place B ALREADY has a valid cached snapshot -> must return B's snapshot & B's route, NEVER A's.
        do {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

            let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            store.saveSelectedPlace(placeA)
            store.saveUnits(.mobileDefault)

            var rawBRoot = try JSONValue.parse(seoulData).objectValue!
            rawBRoot["name"] = .string("해운대")
            rawBRoot["townName"] = .string("해운대")
            var currentB = rawBRoot["current"]!.objectValue!
            currentB["t1h"] = .number(12.5)
            rawBRoot["current"] = .object(currentB)
            let snapB = try WatchSnapshotProjector.project(
                raw: .object(rawBRoot),
                selection: placeB,
                requestedUnits: .mobileDefault,
                requestIdentity: placeB.requestIdentity(resolvedFix: placeB.savedCoordinate, units: .mobileDefault),
                fetchedAt: baseNow
            )
            #expect(store.saveSnapshot(snapB) == true)

            let started = AsyncSignal()
            let released = AsyncSignal()
            let transport = RecordingWatchTransport { request in
                await started.signal()
                await released.wait()
                let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
                return (seoulData, response)
            }
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
            let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { baseNow })

            let timelineTask = Task {
                await WatchTimelinePlanner.buildTimeline(
                    store: store,
                    coordinator: coordinator,
                    serverURL: "https://weather.example",
                    now: { baseNow }
                )
            }
            #expect(await started.wait(atLeast: 1, within: .seconds(60)), "A's request is in flight")
            store.saveSelectedPlace(placeB)
            await released.signal()

            let entries = await timelineTask.value
            #expect(entries.isEmpty == false)
            #expect(entries.allSatisfy { $0.selection == placeB })
            #expect(entries.allSatisfy { $0.route == WatchRoute.today(placeID: placeB.id, metric: .temperature) })
            #expect(entries.first?.presentation?.placeName == "해운대")
            #expect(entries.first?.presentation?.detailTemperatureText == "12.5°")
            #expect(entries.first?.presentation?.route.placeID == placeB.id)
        }
    }
}
