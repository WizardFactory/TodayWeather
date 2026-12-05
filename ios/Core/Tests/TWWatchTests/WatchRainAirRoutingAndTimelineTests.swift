import Foundation
import Testing
import TWModel
@testable import TWWatch

/// Slice C (#3338): snapshot compatibility, F2/F3 routes, W2/W3 navigation, shared refreshes and no visit gate.
struct WatchRainAirRoutingAndTimelineTests {
    private let baseNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
    private let serverURL = "https://weather.example"

    private func makeIsolatedDefaults() -> (UserDefaults, String, URL) {
        let suite = "net.wizardfactory.todayweather.watchtests.c.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let lockURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("tw-watch-c-\(UUID().uuidString).lock")
        return (defaults, suite, lockURL)
    }

    private func cleanup(defaults: UserDefaults, suite: String, lockURL: URL) {
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: lockURL)
        try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
    }

    // MARK: - Snapshot schema compatibility

    @Test func legacyVersionOneSnapshotDecodesWithoutRainOrAir() throws {
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let current = try RainAirFixture.project(raw, fetchedAt: baseNow)
        #expect(current.schemaVersion == 2)
        #expect(current.rain != nil)
        #expect(current.air != nil)

        let encoded = try JSONEncoder().encode(current)
        #expect(try JSONDecoder().decode(WatchWeatherSnapshot.self, from: encoded) == current)

        var object = try #require(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        object["schemaVersion"] = 1
        object.removeValue(forKey: "rain")
        object.removeValue(forKey: "air")
        let legacyData = try JSONSerialization.data(withJSONObject: object)
        let legacy = try JSONDecoder().decode(WatchWeatherSnapshot.self, from: legacyData)
        #expect(legacy.schemaVersion == 1)
        #expect(legacy.rain == nil)
        #expect(legacy.air == nil)
        #expect(legacy.departure == current.departure)
        #expect(legacy.placeID == current.placeID)

        // A cached v1 snapshot stays readable from the store and formats rain/air as missing.
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }
        defaults.set(legacyData, forKey: "watch.v1.snapshot.current")
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let stored = try #require(store.snapshot(for: "current"))
        #expect(stored == legacy)
        #expect(WatchRainFormatter.format(snapshot: stored, now: baseNow).status == .empty)
        #expect(WatchAirFormatter.format(snapshot: stored, primaryPollutant: .pm25, now: baseNow).rectangularPrimary == "초미세 자료 없음")
    }

    // MARK: - Routes

    @Test func rainAndAirRoutesRoundTripAndRejectMalformedPollutant() throws {
        let rain = WatchRoute.rain(placeID: "saved:성수동 1&2", intervalID: "1762531200-hourly")
        #expect(rain.screen == .rain)
        #expect(rain.metric == .rain)
        #expect(rain.url.host == "rain")
        #expect(WatchRoute(url: rain.url) == rain)
        #expect(WatchRoute(url: rain.url)?.intervalID == "1762531200-hourly")

        let rainWithoutInterval = WatchRoute.rain(placeID: "current", intervalID: nil)
        #expect(WatchRoute(url: rainWithoutInterval.url) == rainWithoutInterval)

        for pollutant in WatchPollutant.allCases {
            let air = WatchRoute.air(placeID: "busan", pollutant: pollutant)
            #expect(air.screen == .air)
            #expect(air.metric == .air)
            #expect(WatchRoute(url: air.url) == air)
            #expect(WatchRoute(url: air.url)?.pollutant == pollutant)
        }

        #expect(WatchRoute(url: URL(string: "todayweather-watch://air?place=busan&metric=air&pollutant=pm1")!) == nil)
        #expect(WatchRoute(url: URL(string: "todayweather-watch://air?place=busan&metric=air&pollutant=")!) == nil)

        // Slice B departure URLs keep their exact shape.
        let today = WatchRoute.today(placeID: "current", metric: .temperature)
        #expect(today.url.absoluteString == "todayweather-watch://today?place=current&metric=temperature")
        #expect(today.intervalID == nil)
        #expect(today.pollutant == nil)
    }

    @Test @MainActor func f2AndF3RoutesOpenW2AndW3DirectlyAndRemovedPlaceOpensW4() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let seoul = WatchSavedPlace(id: "seoul", name: "서울", lat: 37.56, long: 126.98, address: nil)
        store.applyPhoneSync(WatchSettingsSyncPayload(updatedAt: baseNow, units: nil, savedPlaces: [seoul]))
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let snapshot = try WatchSnapshotProjector.project(
            raw: raw,
            selection: seoul.selection,
            requestedUnits: .mobileDefault,
            requestIdentity: seoul.selection.requestIdentity(resolvedFix: seoul.selection.savedCoordinate, units: .mobileDefault),
            fetchedAt: baseNow
        )
        #expect(store.saveSnapshot(snapshot))

        let session = WatchAppSession(
            store: store,
            now: { self.baseNow },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) }
        )

        let intervalID = try #require(WatchRainFormatter.format(snapshot: snapshot, now: baseNow).slots[2].intervalID)
        #expect(session.handleRoute(.rain(placeID: "seoul", intervalID: intervalID)))
        #expect(session.selection == seoul.selection)
        #expect(session.navigationPath == [.rain(focusedIntervalID: intervalID)])
        #expect(session.showPlaces == false)
        #expect(session.rainPresentation(focusedIntervalID: intervalID)?.focusedSlotID == intervalID)

        #expect(session.handleRoute(.air(placeID: "seoul", pollutant: .pm10)))
        #expect(session.navigationPath == [.air(primaryPollutant: .pm10)])
        #expect(session.airPresentation(primaryPollutant: .pm10)?.orderedDetails.first?.pollutant == .pm10)

        #expect(session.handleRoute(WatchRoute(screen: .air, placeID: "seoul", metric: .air)))
        #expect(session.navigationPath == [.air(primaryPollutant: .pm25)])

        #expect(session.handleRoute(.today(placeID: "seoul")))
        #expect(session.navigationPath.isEmpty)

        // Refresh, resume and boundary rechecks never alter the opened destination.
        session.handleRoute(.rain(placeID: "seoul", intervalID: nil))
        session.sceneDidBecomeActive()
        session.recheckFreshness()
        await session.refresh()
        #expect(session.navigationPath == [.rain(focusedIntervalID: nil)])
        #expect(session.showPlaces == false)

        // Removed saved place: no push, W4 with an explicit notice.
        #expect(session.handleRoute(.air(placeID: "deleted", pollutant: .pm25)) == false)
        #expect(session.navigationPath.isEmpty)
        #expect(session.showPlaces)
        #expect(session.unknownPlaceNotice != nil)
        #expect(session.selection == seoul.selection)
    }

    @Test @MainActor func sessionPresentationsRespectUnitsAndScheduleRainAirBoundaries() throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let snapshot = try RainAirFixture.project(WatchTestCorpus.read("inputs/kma-seoul.json"), fetchedAt: baseNow)
        #expect(store.saveSnapshot(snapshot))

        let session = WatchAppSession(
            store: store,
            now: { self.baseNow },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) }
        )
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .normal)
        #expect(session.airPresentation(primaryPollutant: .pm25)?.rectangularPrimary == "초미세 좋음")
        // The 00-03 rain row's coverage ending (01:00) precedes air (01:00:01) and departure (01:39:01).
        #expect(session.nextDisplayTransition == WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 1, minute: 0))

        store.saveUnits(WatchUnits(temperatureUnit: "F"))
        #expect(session.rainPresentation(focusedIntervalID: nil) == nil)
        #expect(session.airPresentation(primaryPollutant: .pm25) == nil)
    }

    // MARK: - Shared refresh and no phone-visit gate

    /// CODEX-C-9: deterministic. F1 holds the only HTTP request open until F2 and F3 are confirmed
    /// to be awaiting the same in-flight request, then the response is released.
    @Test func f1F2F3ShareOneInFlightHTTPRequestWhenSimultaneous() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let seoul = WatchPlaceSelection.saved(id: "seoul", name: "서울", lat: 37.56, long: 126.98, address: nil)
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        store.saveSelectedPlace(seoul)
        store.saveUnits(.mobileDefault)

        let gate = TransportGate()
        let transport = gate.transport(try WatchTestCorpus.readData("inputs/kma-seoul.json"))
        let client = WatchWeatherClient(baseURL: serverURL, transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { self.baseNow })
        let now = baseNow
        let url = serverURL

        let departure = Task { await WatchTimelinePlanner.buildTimeline(store: store, coordinator: coordinator, serverURL: url, now: { now }) }
        await gate.sendStarted.wait()
        let rain = Task { await WatchTimelinePlanner.buildRainTimeline(store: store, coordinator: coordinator, serverURL: url, now: { now }) }
        let air = Task {
            await WatchTimelinePlanner.buildAirTimeline(store: store, coordinator: coordinator, serverURL: url, pollutant: .pm10, now: { now })
        }
        #expect(await TransportGate.waitUntil { await coordinator.joinedWaiterCount == 2 })
        await gate.release()
        let departureEntries = await departure.value
        let rainEntries = await rain.value
        let airEntries = await air.value

        #expect(await transport.recordedRequests().count == 1)
        #expect(departureEntries.first?.presentation?.detailTemperatureText == "3.3°")
        let rainFirst = try #require(rainEntries.first)
        #expect(rainFirst.selection == seoul)
        #expect(rainFirst.presentation?.status == .normal)
        #expect(rainFirst.route == rainFirst.presentation?.route)
        #expect(rainFirst.route.placeID == "seoul")
        let airFirst = try #require(airEntries.first)
        #expect(airFirst.presentation?.compactCircular.label == "미세")
        #expect(airFirst.route == WatchRoute.air(placeID: "seoul", pollutant: .pm10))

        // Timeline entries stay chronological and bounded.
        #expect(zip(rainEntries, rainEntries.dropFirst()).allSatisfy { $0.date < $1.date })
        #expect(rainEntries.count <= WatchTimelinePlanner.maximumEntries)
        #expect(airEntries.map(\.presentation?.freshness) == [.normal, .dated, .expired])
    }

    @Test @MainActor func appRefreshAndWidgetF2F3AcrossTwoCoordinatorsShareOneRequest() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }

        let seoul = WatchPlaceSelection.saved(id: "seoul", name: "서울", lat: 37.56, long: 126.98, address: nil)
        let appStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let widgetStore = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        appStore.saveSelectedPlace(seoul)
        appStore.saveUnits(.mobileDefault)

        let gate = TransportGate()
        let transport = gate.transport(try WatchTestCorpus.readData("inputs/kma-seoul.json"))
        let client = WatchWeatherClient(baseURL: serverURL, transport: transport)
        let now = baseNow
        let url = serverURL
        let appCoordinator = WatchRefreshCoordinator(client: client, store: appStore, now: { now })
        let widgetCoordinator = WatchRefreshCoordinator(
            client: client,
            store: widgetStore,
            now: { now },
            sleep: gate.peerSleep,
            maxPeerWaitAttempts: 100_000
        )
        let session = WatchAppSession(
            store: appStore,
            now: { now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            coordinator: appCoordinator,
            serverConfigured: true
        )

        // CODEX-C-9: the app holds the lease and its request open until the widget's F2/F3 are
        // confirmed waiting (one polling the peer lease, the other joined to it), then it is released.
        let appTask = Task { @MainActor in await session.refresh() }
        await gate.sendStarted.wait()
        let rain = Task {
            await WatchTimelinePlanner.buildRainTimeline(store: widgetStore, coordinator: widgetCoordinator, serverURL: url, now: { now })
        }
        let air = Task {
            await WatchTimelinePlanner.buildAirTimeline(store: widgetStore, coordinator: widgetCoordinator, serverURL: url, pollutant: .pm25, now: { now })
        }
        #expect(await TransportGate.waitUntil {
            let polling = await gate.peerPolls.value >= 1
            let joined = await widgetCoordinator.joinedWaiterCount == 1
            return polling && joined
        })
        await gate.release()
        let rainEntries = await rain.value
        let airEntries = await air.value
        await appTask.value

        #expect(await transport.recordedRequests().count == 1)
        #expect(session.snapshot?.rain != nil)
        #expect(session.failure == nil)
        #expect(rainEntries.first?.presentation?.status == .normal)
        #expect(airEntries.first?.presentation?.rectangularPrimary == "초미세 좋음")
    }

    @Test func rainAndAirTimelinesIgnorePhoneVisitTimestamps() async throws {
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let seoul = WatchPlaceSelection.saved(id: "seoul", name: "서울", lat: 37.56, long: 126.98, address: nil)
        let visits: [Date?] = [
            nil,
            baseNow.addingTimeInterval(-(120 * 3_600 - 60)),
            baseNow.addingTimeInterval(-(120 * 3_600)),
            baseNow.addingTimeInterval(-(144 * 3_600)),
        ]

        var rainResults: [[WatchRainTimelineEntryData]] = []
        var airResults: [[WatchAirTimelineEntryData]] = []
        for visit in visits {
            let (defaults, suite, lockURL) = makeIsolatedDefaults()
            defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }
            if let visit {
                defaults.set(visit, forKey: "nativeWidget.lastActive")
            }
            let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            store.saveSelectedPlace(seoul)
            let transport = RecordingWatchTransport { request in
                (seoulData, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
            }
            let coordinator = WatchRefreshCoordinator(
                client: WatchWeatherClient(baseURL: serverURL, transport: transport),
                store: store,
                now: { self.baseNow }
            )
            let now = baseNow
            rainResults.append(await WatchTimelinePlanner.buildRainTimeline(store: store, coordinator: coordinator, serverURL: serverURL, now: { now }))
            airResults.append(await WatchTimelinePlanner.buildAirTimeline(store: store, coordinator: coordinator, serverURL: serverURL, pollutant: .pm25, now: { now }))
            #expect(await transport.recordedRequests().count == 2)
            #expect(defaults.object(forKey: "nativeWidget.lastActive") as? Date == visit)
        }
        #expect(rainResults.allSatisfy { $0 == rainResults[0] })
        #expect(airResults.allSatisfy { $0 == airResults[0] })
        #expect(rainResults[0].first?.presentation?.status == .normal)
        #expect(airResults[0].first?.presentation?.freshness == .normal)
    }

    @Test func emptyCacheDecisionsRouteToTheMetricDestination() {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)

        #expect(WatchTimelinePlanner.rainSnapshotDecision(store: store, isPreview: false, now: baseNow)
            == .emptyNeedsRefresh(.currentLocation, .rain(placeID: "current", intervalID: nil)))
        #expect(WatchTimelinePlanner.rainSnapshotDecision(store: store, isPreview: true, now: baseNow) == .previewPlaceholder)
        #expect(WatchTimelinePlanner.airSnapshotDecision(store: store, pollutant: .pm10, isPreview: false, now: baseNow)
            == .emptyNeedsRefresh(.currentLocation, .air(placeID: "current", pollutant: .pm10)))

        let rainEntries = WatchTimelinePlanner.rainEntries(selection: .currentLocation, snapshot: nil, now: baseNow)
        #expect(rainEntries.map(\.route) == [.rain(placeID: "current", intervalID: nil)])
        #expect(rainEntries.first?.presentation == nil)
        let airEntries = WatchTimelinePlanner.airEntries(selection: .currentLocation, snapshot: nil, pollutant: .pm25, now: baseNow)
        #expect(airEntries.map(\.route) == [.air(placeID: "current", pollutant: .pm25)])
    }
}
