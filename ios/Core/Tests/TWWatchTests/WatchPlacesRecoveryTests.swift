import Foundation
import Testing
@testable import TWWatch

/// Shared fixtures for the Slice D place-change and recovery tests (#3339).
enum WatchRecoveryFixture {
    static let seoulKST = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39)
    static let imperial = WatchUnits(
        temperatureUnit: "F",
        windSpeedUnit: "mph",
        pressureUnit: "inHg",
        distanceUnit: "mi",
        precipitationUnit: "in",
        airUnit: "airnow"
    )

    static let hapjeong = WatchSavedPlace(id: "hapjeong", name: "합정동", lat: 37.549, long: 126.913, address: "서울특별시 마포구 합정동")
    static let busan = WatchSavedPlace(id: "busan", name: "부산", lat: 35.179, long: 129.075, address: "부산광역시")
    static let jeju = WatchSavedPlace(id: "jeju", name: "제주", lat: 33.5, long: 126.53, address: "제주특별자치도")

    static func isolated(_ label: String = "d") -> (UserDefaults, String, URL) {
        let suite = "net.wizardfactory.todayweather.watchtests.\(label).\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let lockURL = FileManager.default.temporaryDirectory.appendingPathComponent("tw-watch-\(label)-\(UUID().uuidString).lock")
        return (defaults, suite, lockURL)
    }

    static func cleanup(_ defaults: UserDefaults, _ suite: String, _ lockURL: URL) {
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: lockURL)
        try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
    }

    static func catalog(_ places: [WatchSavedPlace], revision: UInt64, units: WatchUnits? = nil, at date: Date = seoulKST) -> WatchSettingsSyncPayload {
        WatchSettingsSyncPayload(revision: revision, updatedAt: date, units: units, savedPlaces: places)
    }

    /// Hourly KMA rows from `firstStart`, each issued at `issuedAt`.
    static func hourlyRain(from firstStart: Date, count: Int, issuedAt: Date, probability: Int = 30) -> WatchRainForecast {
        let zone = TimeZone(identifier: "Asia/Seoul")!
        let intervals = (0..<count).map { index in
            WatchRainInterval(
                start: firstStart.addingTimeInterval(Double(index) * 3_600),
                cadence: .hourly,
                hasExplicitIntervalBounds: true,
                probability: .known(probability + index),
                issuedAt: issuedAt,
                timeZone: zone
            )
        }
        return WatchRainForecast(intervals: intervals, issuedAt: issuedAt, hasAttributedForecastCycle: true)
    }

    static func snapshot(
        selection: WatchPlaceSelection,
        name: String,
        fetchedAt: Date,
        observedAt: Date?,
        source: WatchWeatherSource = .kma,
        units: WatchUnits = .mobileDefault,
        rain: WatchRainForecast? = nil,
        air: WatchAirQualityReading? = nil
    ) -> WatchWeatherSnapshot {
        WatchWeatherSnapshot(
            placeID: selection.id,
            selection: selection,
            requestIdentity: selection.requestIdentity(resolvedFix: selection.savedCoordinate, units: units),
            resolvedName: name,
            resolvedAddress: nil,
            country: "KR",
            coordinate: selection.savedCoordinate,
            timeZoneID: "Asia/Seoul",
            units: units,
            source: source,
            fetchedAt: fetchedAt,
            departure: WatchDepartureReading(
                currentTemperature: 8,
                temperatureUnit: units.temperatureUnit,
                temperatureObservedAt: observedAt,
                observationSource: observedAt == nil ? nil : "KMA_STATION_LIVE",
                observationStationID: nil,
                yesterdayComparison: nil,
                dailyRange: nil,
                skyIcon: nil,
                weatherSummary: nil
            ),
            rain: rain,
            air: air
        )
    }

    static func pm25(observedAt: Date?) -> WatchAirQualityReading {
        WatchAirQualityReading(
            standardID: "airkorea",
            source: "airkorea",
            stationName: "중구",
            pm25: WatchPollutantReading(pollutant: .pm25, concentration: 41, unit: "㎍/㎥", grade: 3, gradeText: "나쁨", observedAt: observedAt),
            pm10: nil
        )
    }

    static func ok(_ data: Data, _ request: URLRequest) -> (Data, URLResponse) {
        (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
    }
}

/// Toggles a test transport between offline and online.
actor Connectivity {
    private(set) var online: Bool
    init(online: Bool) { self.online = online }
    func set(_ value: Bool) { online = value }
}

/// Counts reads per key, to prove render ticks never decode the stored units.
final class CountingDefaults: UserDefaults, @unchecked Sendable {
    private let countLock = NSLock()
    private var reads: [String: Int] = [:]

    override func data(forKey defaultName: String) -> Data? {
        countLock.withLock { reads[defaultName, default: 0] += 1 }
        return super.data(forKey: defaultName)
    }

    func readCount(_ key: String) -> Int { countLock.withLock { reads[key, default: 0] } }
    func resetCounts() { countLock.withLock { reads.removeAll() } }
}

// MARK: - Per-metric freshness limits

struct WatchMetricFreshnessTests {
    private typealias F = WatchRecoveryFixture

    @Test func currentAndAirReadingsAreDatedAtThreeHoursAndExpiredOneSecondLater() {
        let observed = F.seoulKST
        let snap = F.snapshot(selection: .currentLocation, name: "회현동", fetchedAt: observed, observedAt: observed,
                              air: F.pm25(observedAt: observed))
        let atLimit = observed.addingTimeInterval(3 * 3_600)
        let beyond = atLimit.addingTimeInterval(1)

        #expect(snap.freshness(at: atLimit) == .dated)
        #expect(WatchDepartureFormatter.format(snapshot: snap, now: atLimit).detailTemperatureText == "8°")
        #expect(snap.freshness(at: beyond) == .expired)
        let expired = WatchDepartureFormatter.format(snapshot: snap, now: beyond)
        #expect(expired.detailTemperatureText == nil)
        #expect(expired.suppressesLiveValue)
        #expect(snap.nextFreshnessTransition(after: atLimit.addingTimeInterval(-1)) == beyond)

        let airAtLimit = WatchAirFormatter.format(snapshot: snap, primaryPollutant: .pm25, now: atLimit)
        #expect(airAtLimit.orderedDetails[0].freshness == .dated)
        #expect(airAtLimit.orderedDetails[0].gradeText == "나쁨")
        let airBeyond = WatchAirFormatter.format(snapshot: snap, primaryPollutant: .pm25, now: beyond)
        #expect(airBeyond.orderedDetails[0].freshness == .expired)
        #expect(airBeyond.orderedDetails[0].gradeText == "갱신 필요")
        #expect(airBeyond.suppressesLiveValue)
    }

    @Test func overseasUnknownObservationTimeStaysUnknownButExpiresThreeHoursAfterFetch() {
        let fetched = F.seoulKST
        let vc = F.snapshot(selection: .currentLocation, name: "London", fetchedAt: fetched, observedAt: nil, source: .vc,
                            air: F.pm25(observedAt: nil))
        let atLimit = fetched.addingTimeInterval(3 * 3_600)
        let beyond = atLimit.addingTimeInterval(1)

        let detail = WatchDepartureFormatter.format(snapshot: vc, now: atLimit)
        #expect(detail.freshness == .unknownTime)
        #expect(detail.detailObservationTimeText == "시각 미상")
        #expect(detail.detailTemperatureText == "8°")
        #expect(detail.suppressesLiveValue, "the face never shows an unattributed current value")

        let stale = WatchDepartureFormatter.format(snapshot: vc, now: beyond)
        #expect(stale.freshness == .expired)
        #expect(stale.detailTemperatureText == nil)
        #expect(stale.detailObservationTimeText == "시각 미상", "the observation time is never replaced by the fetch time")
        #expect(vc.departure.temperatureObservedAt == nil)
        #expect(WatchAirFormatter.format(snapshot: vc, primaryPollutant: .pm25, now: atLimit).orderedDetails[0].freshness == .unknownTime)
        #expect(WatchAirFormatter.format(snapshot: vc, primaryPollutant: .pm25, now: beyond).orderedDetails[0].freshness == .expired)
        #expect(vc.nextFreshnessTransition(after: fetched) == beyond)
    }

    @Test func forecastRowsExpireByTheirOwnIntervalsIndependentlyOfTheCurrentReading() throws {
        let observed = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 0)
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 9, minute: 30)
        let rain = F.hourlyRain(from: observed, count: 6, issuedAt: issued)
        let snap = F.snapshot(selection: .saved(id: "hapjeong", name: "합정동", lat: 37.549, long: 126.913, address: nil),
                              name: "합정동", fetchedAt: observed, observedAt: observed, rain: rain)

        // 13:30: the current reading is 3.5 hours old (expired); rows that ended at 11, 12 and 13 are gone,
        // the 13:00 row and later remain.
        let afternoon = observed.addingTimeInterval(3.5 * 3_600)
        #expect(WatchDepartureFormatter.format(snapshot: snap, now: afternoon).detailTemperatureText == nil)
        let w2 = WatchRainFormatter.format(snapshot: snap, now: afternoon, fromPersistedCache: true)
        #expect(w2.status == .normal)
        let shownIDs = Set(w2.slots.compactMap(\.intervalID))
        for ended in rain.intervals.prefix(3) {
            #expect(!shownIDs.contains(ended.id))
        }
        #expect(shownIDs.contains(rain.intervals[3].id))
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: snap, fromPersistedCache: true, now: afternoon) == .valid)

        // After the last row ended nothing is valid any more.
        let evening = rain.intervals.last!.end.addingTimeInterval(1)
        #expect(WatchRainFormatter.format(snapshot: snap, now: evening, fromPersistedCache: true).status == .expired)
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: snap, fromPersistedCache: true, now: evening) == .expired)
    }

    @Test @MainActor func phoneVisitStateNeverChangesWatchSelectionRefreshOrRecovery() async throws {
        let now = F.seoulKST.addingTimeInterval(360)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let visits: [Date?] = [
            nil,
            now.addingTimeInterval(-(120 * 3_600 - 60)),
            now.addingTimeInterval(-(120 * 3_600)),
            now.addingTimeInterval(-(144 * 3_600)),
        ]
        var presentations: [WatchDeparturePresentation?] = []
        var recoveries: [WatchRecoveryPresentation?] = []
        for visit in visits {
            let (defaults, suite, lockURL) = F.isolated("visit")
            defer { F.cleanup(defaults, suite, lockURL) }
            if let visit { defaults.set(visit, forKey: "nativeWidget.lastActive") }
            let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            let seoulPlace = WatchSavedPlace(id: "seoul", name: "회현동", lat: 37.56, long: 126.98, address: nil)
            store.applyPhoneSync(F.catalog([seoulPlace], revision: 1))

            let connectivity = Connectivity(online: true)
            let transport = RecordingWatchTransport { request in
                guard await connectivity.online else { throw URLError(.notConnectedToInternet) }
                return F.ok(seoulData, request)
            }
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport, preferredLanguages: ["ko-KR"])
            let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
            let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                          coordinator: coordinator, serverConfigured: true)
            session.selectPlace(seoulPlace.selection)
            await session.refresh()
            presentations.append(session.presentation)

            await connectivity.set(false)
            await session.refresh()
            recoveries.append(session.recovery)
            #expect(session.recovery?.kind == .offlineCached)
        }
        #expect(presentations.allSatisfy { $0 != nil && $0 == presentations[0] })
        #expect(recoveries.allSatisfy { $0 == recoveries[0] })
    }
}

// MARK: - Catalog sync replay

struct WatchCatalogSyncReplayTests {
    private typealias F = WatchRecoveryFixture

    @Test func outOfOrderDuplicateAndUnsupportedCatalogsAreRejected() throws {
        let (defaults, suite, lockURL) = F.isolated("replay")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let t0 = F.seoulKST

        #expect(store.applyPhoneSyncResult(F.catalog([F.hapjeong, F.busan], revision: 5, at: t0)).isApplied)
        #expect(store.applyPhoneSyncResult(F.catalog([F.jeju], revision: 3, at: t0.addingTimeInterval(60)))
            == .rejectedStale(appliedRevision: 5))
        #expect(store.applyPhoneSyncResult(F.catalog([F.jeju], revision: 5, at: t0)) == .rejectedStale(appliedRevision: 5))
        // A legacy (revision 0) payload never overrides a revisioned catalog.
        #expect(!store.applyPhoneSync(WatchSettingsSyncPayload(schemaVersion: 1, updatedAt: t0.addingTimeInterval(600), units: nil, savedPlaces: [])))
        #expect(store.savedPlaces().map(\.id) == ["hapjeong", "busan"])

        // The revision decides even when the phone clock went backwards.
        #expect(store.applyPhoneSyncResult(F.catalog([F.busan], revision: 6, at: t0.addingTimeInterval(-600))).isApplied)
        #expect(store.savedPlaces().map(\.id) == ["busan"])
        #expect(store.appliedSyncMarker()?.revision == 6)

        // Envelope checks: future schema, malformed body and foreign messages.
        let future = WatchSettingsSyncPayload(schemaVersion: 3, revision: 99, updatedAt: t0, units: nil, savedPlaces: [F.jeju])
        var envelope = try WatchSyncEnvelope.encode(future)
        #expect(WatchPhoneSyncInbox.receive(envelope, store: store) == .decodeFailed(.unsupportedSchema(3)))
        envelope[WatchSyncEnvelope.schemaKey] = 2
        envelope[WatchSyncEnvelope.payloadKey] = Data("{".utf8)
        #expect(WatchPhoneSyncInbox.receive(envelope, store: store) == .decodeFailed(.malformedPayload))
        #expect(WatchPhoneSyncInbox.receive(["other": 1], store: store) == .notSyncMessage)
        #expect(store.applyPhoneSyncResult(future) == .rejectedUnsupportedSchema(3))
        #expect(store.savedPlaces().map(\.id) == ["busan"])
    }

    @Test func receivedCatalogIsSanitizedAndUnitsSyncWithTheAirStandard() throws {
        let (defaults, suite, lockURL) = F.isolated("sanitize")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let places = [
            F.hapjeong,
            WatchSavedPlace(id: "nocoord", name: "대구", lat: nil, long: nil, address: "대구광역시"),
            WatchSavedPlace(id: "nan", name: "NaN", lat: .nan, long: 127, address: nil),
            WatchSavedPlace(id: "far", name: "범위 밖", lat: 91, long: 0, address: nil),
            WatchSavedPlace(id: "current", name: "현재", lat: 37, long: 127, address: nil),
            WatchSavedPlace(id: "hapjeong", name: "중복", lat: 1, long: 1, address: nil),
            WatchSavedPlace(id: "  ", name: "빈 ID", lat: 1, long: 1, address: nil),
        ]
        // The store sanitizes whatever reaches it (NaN cannot travel through the JSON envelope).
        let result = store.applyPhoneSyncResult(F.catalog(places, revision: 10, units: F.imperial))
        guard case .applied(let change) = result else {
            Issue.record("expected an applied catalog, got \(result)")
            return
        }
        #expect(change.unitsChanged)
        #expect(store.savedPlaces() == [F.hapjeong])
        #expect(store.units() == F.imperial)
        #expect(store.units().airUnit == "airnow")

        // The envelope path applies the same rules.
        let envelope = try WatchSyncEnvelope.encode(F.catalog(places.filter { $0.lat?.isNaN != true }, revision: 11))
        #expect(WatchPhoneSyncInbox.receive(envelope, store: store).applied)
        #expect(store.savedPlaces() == [F.hapjeong])

        // Phone-side filtering: disabled, current position, missing or invalid coordinates.
        let phone = WatchSyncCatalog.savedPlaces(from: [
            WatchPhonePlace(id: "a", name: "가", address: nil, lat: 37, long: 127, isCurrentPosition: false, isDisabled: false),
            WatchPhonePlace(id: "b", name: "나", address: nil, lat: 37, long: 127, isCurrentPosition: false, isDisabled: true),
            WatchPhonePlace(id: "c", name: "다", address: nil, lat: 37, long: 127, isCurrentPosition: true, isDisabled: false),
            WatchPhonePlace(id: "d", name: "라", address: "주소", lat: nil, long: nil, isCurrentPosition: false, isDisabled: false),
            WatchPhonePlace(id: "e", name: "마", address: nil, lat: .infinity, long: 127, isCurrentPosition: false, isDisabled: false),
            WatchPhonePlace(id: "f", name: nil, address: "서울 주소", lat: 37.1, long: 127.1, isCurrentPosition: false, isDisabled: false),
        ])
        #expect(phone.map(\.id) == ["a", "f"])
        #expect(phone.map(\.name) == ["가", "서울 주소"])
    }

    @Test @MainActor func deletedSelectedPlaceShowsRecoveryAndIsNeverSilentlyReplaced() async throws {
        let (defaults, suite, lockURL) = F.isolated("deleted")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong, F.busan], revision: 1))
        let transport = RecordingWatchTransport { _ in throw URLError(.timedOut) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(F.busan.selection)
        #expect(store.saveSnapshot(F.snapshot(selection: F.busan.selection, name: "부산", fetchedAt: now, observedAt: now)))
        session.recheckFreshness()
        session.selectPlace(F.busan.selection)
        #expect(session.presentation?.placeName == "부산")
        let contextBefore = session.contextGeneration

        // The phone deletes Busan.
        let outcome = store.applyPhoneSyncResult(F.catalog([F.hapjeong], revision: 2))
        guard case .applied(let change) = outcome else {
            Issue.record("expected applied, got \(outcome)")
            return
        }
        #expect(change.selectionRemoved)
        #expect(store.selectedPlace() == F.busan.selection, "the explicit Watch selection is kept")
        #expect(store.snapshot(for: "busan") == nil)
        #expect(session.selection.id == "busan")
        #expect(session.isSelectionRemoved)
        #expect(session.contextGeneration > contextBefore)
        #expect(session.presentation == nil)
        #expect(session.rainPresentation(focusedIntervalID: nil) == nil)
        #expect(session.airPresentation(primaryPollutant: .pm25) == nil)
        let recovery = try #require(session.recovery)
        #expect(recovery.kind == .placeRemoved)
        #expect(recovery.primaryAction == .useCurrentLocation)
        #expect(recovery.secondaryActions == [.choosePlace])
        #expect(recovery.detail.contains("부산"))

        // No request is ever made for the removed place.
        await session.refresh()
        #expect(await transport.recordedRequests().isEmpty)
        #expect(session.selection.id == "busan")

        // Complications show the removal and route to W4.
        let placesRoute = WatchRoute(screen: .places, placeID: "busan")
        #expect(WatchTimelinePlanner.snapshotDecision(store: store, isPreview: false, now: now) == .placeRemoved(F.busan.selection, placesRoute))
        #expect(WatchTimelinePlanner.rainSnapshotDecision(store: store, isPreview: false, now: now) == .placeRemoved(F.busan.selection, placesRoute))
        #expect(WatchTimelinePlanner.airSnapshotDecision(store: store, pollutant: .pm10, isPreview: false, now: now)
            == .placeRemoved(F.busan.selection, placesRoute))
        let timeline = await WatchTimelinePlanner.buildRainTimeline(store: store, coordinator: coordinator,
                                                                    serverURL: "https://weather.example", now: { now })
        #expect(timeline.count == 1 && timeline[0].placeRemoved && timeline[0].presentation == nil)
        #expect(timeline[0].route == placesRoute)
        #expect(await transport.recordedRequests().isEmpty)

        // A complication tap on the removed place opens W4 with an explicit notice.
        session.handleURL(WatchRoute.today(placeID: "busan").url)
        #expect(session.showPlaces)
        #expect(session.unknownPlaceNotice?.contains("부산") == true)
        #expect(session.selection.id == "busan")

        // An empty catalog leaves 현재 위치 사용 and the iPhone guidance.
        store.applyPhoneSync(F.catalog([], revision: 3))
        #expect(session.recovery?.secondaryActions == [])
        #expect(session.recovery?.guidance == WatchRecoveryPlanner.emptyCatalogGuidance)

        // 현재 위치 사용 is a one-tap recovery.
        session.selectPlace(.currentLocation)
        #expect(!session.isSelectionRemoved)
        #expect(session.recovery == nil || session.recovery?.kind != .placeRemoved)
    }

    @Test @MainActor func phoneReorderEditsAndSelectionChangesKeepTheWatchSelection() throws {
        let (defaults, suite, lockURL) = F.isolated("reorder")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong, F.busan, F.jeju], revision: 1))
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) })
        session.selectPlace(F.busan.selection)
        #expect(store.saveSnapshot(F.snapshot(selection: F.busan.selection, name: "부산", fetchedAt: now, observedAt: now)))
        #expect(store.saveSnapshot(F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: now, observedAt: now)))
        session.selectPlace(F.busan.selection)
        let context = session.contextGeneration

        // Reordered, Hapjeong moved, a new place added (the phone also switched its own selection).
        let movedHapjeong = WatchSavedPlace(id: "hapjeong", name: "합정동", lat: 37.55, long: 126.92, address: F.hapjeong.address)
        let outcome = store.applyPhoneSyncResult(F.catalog([F.jeju, F.busan, movedHapjeong], revision: 2))
        guard case .applied(let change) = outcome else {
            Issue.record("expected applied, got \(outcome)")
            return
        }
        #expect(!change.selectionRemoved && !change.selectionUpdated)
        #expect(change.invalidatedPlaceIDs == ["hapjeong"])
        #expect(store.snapshot(for: "hapjeong") == nil, "the moved place lost its old-location cache")
        #expect(store.snapshot(for: "busan") != nil)
        #expect(session.selection == F.busan.selection)
        #expect(session.presentation?.placeName == "부산")
        #expect(session.contextGeneration == context)
        #expect(session.savedPlaces.map(\.id) == ["jeju", "busan", "hapjeong"])

        // The selected place itself acquires new coordinates: same identity, refreshed request data,
        // cache discarded so the old location is never shown for it.
        let movedBusan = WatchSavedPlace(id: "busan", name: "부산", lat: 35.1, long: 129.0, address: F.busan.address)
        let second = store.applyPhoneSyncResult(F.catalog([F.jeju, movedBusan, movedHapjeong], revision: 3))
        guard case .applied(let updated) = second else {
            Issue.record("expected applied, got \(second)")
            return
        }
        #expect(updated.selectionUpdated)
        #expect(store.selectedPlace() == movedBusan.selection)
        #expect(session.selection == movedBusan.selection)
        #expect(session.presentation == nil)
        #expect(session.contextGeneration > context)
    }
}

// MARK: - Late results and races

struct WatchLateResultTests {
    private typealias F = WatchRecoveryFixture

    @Test @MainActor func delayedGpsFixAfterAPlaceSwitchIsDiscardedBeforeAnyRequest() async throws {
        let (defaults, suite, lockURL) = F.isolated("gps")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.busan], revision: 1))
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let transport = RecordingWatchTransport { F.ok(seoulData, $0) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let fixRequested = AsyncSignal()
        let fixReleased = AsyncSignal()
        let session = WatchAppSession(
            store: store,
            now: { now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            locationProvider: {
                await fixRequested.signal()
                await fixReleased.wait()
                return .success(WatchCoordinate(lat: 37.56, long: 126.98))
            },
            coordinator: coordinator,
            serverConfigured: true
        )
        #expect(session.selection.isCurrentLocation)

        let pending = Task { await session.refresh() }
        await fixRequested.wait()
        session.selectPlace(F.busan.selection)
        await fixReleased.signal()
        await pending.value

        #expect(await transport.recordedRequests().isEmpty, "the stale fix never reaches the network")
        #expect(session.selection == F.busan.selection)
        #expect(session.failure == nil)
        #expect(store.snapshot(for: "current") == nil)
    }

    @Test @MainActor func lateHttpResponseAfterUnitsOrStandardChangeIsDiscarded() async throws {
        let (defaults, suite, lockURL) = F.isolated("units-late")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        let seoulPlace = WatchSavedPlace(id: "seoul", name: "회현동", lat: 37.56, long: 126.98, address: nil)
        store.applyPhoneSync(F.catalog([seoulPlace], revision: 1))
        let gate = TransportGate()
        let transport = gate.transport(try WatchTestCorpus.readData("inputs/kma-seoul.json"))
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(seoulPlace.selection)
        let context = session.contextGeneration

        let pending = Task { await session.refresh() }
        await gate.sendStarted.wait()
        // Only the air standard changes (airkorea -> airkorea_who).
        let whoStandard = WatchUnits(airUnit: "airkorea_who")
        #expect(store.applyPhoneSync(F.catalog([seoulPlace], revision: 2, units: whoStandard)))
        #expect(session.units == whoStandard)
        #expect(session.contextGeneration > context)
        await gate.release()
        await pending.value
        // The only other request is the follow-up for the new standard (CODEX-D-1; its matching
        // response is covered in `WatchPlacesRecoveryRound2Tests`). This transport answers it with
        // airkorea data, which the projector rejects.
        let settled = await TransportGate.waitUntil { @MainActor in
            await transport.recordedRequests().count == 2 && !session.isRefreshing
        }
        #expect(settled)
        #expect(await transport.recordedRequests().last?.url?.absoluteString.contains("airUnit=airkorea_who") == true)

        #expect(session.snapshot == nil, "the airkorea response never replaces the airkorea_who state")
        #expect(session.presentation == nil)
        #expect(store.snapshot(for: "seoul") == nil)
    }

    @Test @MainActor func lateHttpResponseAfterPlaceSwitchAndAfterDeletionIsDiscarded() async throws {
        let (defaults, suite, lockURL) = F.isolated("place-late")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        let seoulPlace = WatchSavedPlace(id: "seoul", name: "회현동", lat: 37.56, long: 126.98, address: nil)
        store.applyPhoneSync(F.catalog([seoulPlace, F.busan], revision: 1))
        let gate = TransportGate()
        let transport = gate.transport(try WatchTestCorpus.readData("inputs/kma-seoul.json"))
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)

        // Switch away while Seoul is in flight.
        session.selectPlace(seoulPlace.selection)
        let first = Task { await session.refresh() }
        await gate.sendStarted.wait()
        session.selectPlace(F.busan.selection)
        await gate.release()
        await first.value
        #expect(session.selection == F.busan.selection)
        #expect(session.snapshot == nil)
        #expect(session.presentation == nil)

        // Seoul is deleted on the phone while its refresh is in flight.
        session.selectPlace(seoulPlace.selection)
        let second = Task { await session.refresh() }
        await gate.sendStarted.wait(atLeast: 2)
        store.applyPhoneSync(F.catalog([F.busan], revision: 2))
        await gate.release()
        await second.value
        #expect(store.snapshot(for: "seoul") == nil, "the store rejects a result for a removed place")
        #expect(session.isSelectionRemoved)
        #expect(session.presentation == nil)
        #expect(session.recovery?.kind == .placeRemoved)
    }

    @Test @MainActor func simultaneousAppRefreshesShareOneRequestAndTheLatestApplies() async throws {
        let (defaults, suite, lockURL) = F.isolated("race")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        let seoulPlace = WatchSavedPlace(id: "seoul", name: "회현동", lat: 37.56, long: 126.98, address: nil)
        store.applyPhoneSync(F.catalog([seoulPlace], revision: 1))
        let gate = TransportGate()
        let transport = gate.transport(try WatchTestCorpus.readData("inputs/kma-seoul.json"))
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(seoulPlace.selection)

        let first = Task { await session.refresh() }
        await gate.sendStarted.wait()
        let second = Task { await session.refresh() }
        let joined = await TransportGate.waitUntil { await coordinator.joinedWaiterCount == 1 }
        #expect(joined)
        await gate.release()
        await first.value
        await second.value

        #expect(await transport.recordedRequests().count == 1)
        #expect(session.presentation?.placeName == "회현동")
        #expect(session.failure == nil)
        #expect(!session.isRefreshing)
    }
}

// MARK: - Offline recovery and reconnection

struct WatchOfflineRecoveryTests {
    private typealias F = WatchRecoveryFixture

    @Test @MainActor func offlineCacheShowsItsPlaceAndTimeSuppressesExpiredCurrentAndKeepsValidRows() async throws {
        let (defaults, suite, lockURL) = F.isolated("offline")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let observed = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 0)
        let fetched = observed.addingTimeInterval(12 * 60)
        let issued = observed.addingTimeInterval(-30 * 60)
        store.applyPhoneSync(F.catalog([F.hapjeong], revision: 1))
        store.saveSelectedPlace(F.hapjeong.selection)
        #expect(store.saveSnapshot(F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: fetched, observedAt: observed,
                                              rain: F.hourlyRain(from: observed, count: 6, issuedAt: issued))))

        let clock = TestClock(observed.addingTimeInterval(30 * 60))
        let connectivity = Connectivity(online: false)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let transport = RecordingWatchTransport { request in
            guard await connectivity.online else { throw URLError(.notConnectedToInternet) }
            return F.ok(seoulData, request)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { clock.now })
        let session = WatchAppSession(store: store, now: { clock.now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.navigationPath = [.rain(focusedIntervalID: nil)]

        await session.refresh()
        #expect(session.failure == .networkUnavailable)
        let cached = try #require(session.recovery)
        #expect(cached.kind == .offlineCached)
        #expect(cached.placeLine == "저장된 장소 · 합정동")
        #expect(cached.sourceTimeLine == "기상청 · 오전 10시 관측 · 오전 10시 12분 저장")
        #expect(cached.primaryAction == .retry && cached.secondaryActions == [.choosePlace])
        #expect(session.presentation?.detailTemperatureText == "8°")

        #expect(session.recovery(for: .rain)?.sourceTimeLine == "기상청 · 09:30 발표 · 오전 10시 12분 저장")

        // 3 h 1 s after the observation: the current reading is hidden, rain rows still show.
        clock.set(observed.addingTimeInterval(3 * 3_600 + 1))
        session.recheckFreshness()
        #expect(session.presentation?.freshness == .expired)
        #expect(session.presentation?.detailTemperatureText == nil)
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .normal)
        #expect(session.recovery(for: .rain)?.kind == .offlineCached, "W2 rows are still valid")
        #expect(session.recovery?.kind == .offlineExpired, "W1's temperature is not")

        // Every metric expired: explicit 갱신 필요 with the same place and time.
        clock.set(observed.addingTimeInterval(6 * 3_600 + 1))
        session.recheckFreshness()
        let expired = try #require(session.recovery)
        #expect(expired.kind == .offlineExpired)
        #expect(expired.placeLine == "저장된 장소 · 합정동")
        #expect(expired.primaryAction == .retry)

        // Reconnection retries and restores the same place and metric.
        await connectivity.set(true)
        #expect(session.handleConnectivityRestored())
        let recovered = await TransportGate.waitUntil { @MainActor in
            !session.isRefreshing && session.failure == nil && session.snapshot?.fetchedAt == clock.now
        }
        #expect(recovered)
        #expect(session.selection == F.hapjeong.selection)
        #expect(session.navigationPath == [.rain(focusedIntervalID: nil)])
        #expect(session.recovery == nil)
        #expect(!session.handleConnectivityRestored(), "no retry while healthy")
    }

    @Test @MainActor func currentLocationWithoutCacheOfflineOffersRetryAndPlaces() async throws {
        let (defaults, suite, lockURL) = F.isolated("nocache")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST
        let transport = RecordingWatchTransport { _ in throw URLError(.notConnectedToInternet) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      locationProvider: { .success(WatchCoordinate(lat: 37.56, long: 126.98)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.navigationPath = [.air(primaryPollutant: .pm10)]
        await session.refresh()
        let recovery = try #require(session.recovery)
        #expect(recovery.kind == .offlineNoCache)
        #expect(recovery.placeLine == nil)
        #expect(recovery.actions == [.retry, .choosePlace])
        session.perform(.choosePlace)
        #expect(session.showPlaces)
        #expect(session.navigationPath == [.air(primaryPollutant: .pm10)], "W4 opens over the metric being viewed")
    }

    @Test @MainActor func deniedPermissionAndNoFixOfferSavedPlacesOrIphoneGuidance() async throws {
        let (defaults, suite, lockURL) = F.isolated("denied")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST
        let result = LocationResultBox(.failure(.denied))
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      locationProvider: { result.value }, serverConfigured: false)

        // First use, no synced places: retry plus iPhone guidance; never a silent fallback.
        await session.refresh()
        var recovery = try #require(session.recovery)
        #expect(recovery.kind == .locationDenied)
        #expect(recovery.actions == [.retry])
        #expect(recovery.guidance == WatchRecoveryPlanner.emptyCatalogGuidance)
        #expect(session.selection.isCurrentLocation)

        // With synced places the saved list comes first.
        store.applyPhoneSync(F.catalog([F.hapjeong], revision: 1))
        recovery = try #require(session.recovery)
        #expect(recovery.actions == [.choosePlace, .retry])
        #expect(recovery.guidance == nil)

        result.value = .failure(.restricted)
        await session.refresh()
        #expect(session.recovery?.kind == .locationRestricted)

        result.value = .failure(.noFix)
        await session.refresh()
        recovery = try #require(session.recovery)
        #expect(recovery.kind == .locationNoFix)
        #expect(recovery.actions == [.retry, .choosePlace])

        // Choosing the saved place clears the location failure.
        session.selectPlace(F.hapjeong.selection)
        #expect(session.failure == nil)
        #expect(session.recovery == nil)
    }

    @Test func recoveryKindsStayDistinct() {
        let now = F.seoulKST
        func kind(_ failure: WatchAppFailureState?, removed: Bool = false, snapshot: WatchWeatherSnapshot? = nil) -> WatchRecoveryKind? {
            WatchRecoveryPlanner.make(selection: .currentLocation, isSelectionRemoved: removed, savedPlaces: [F.busan],
                                      failure: failure, snapshot: snapshot, fromPersistedCache: true, now: now)?.kind
        }
        let fresh = F.snapshot(selection: .currentLocation, name: "회현동", fetchedAt: now, observedAt: now)
        #expect(kind(nil) == nil)
        #expect(kind(.locationDenied) == .locationDenied)
        #expect(kind(.locationServicesDisabled) == .locationServicesDisabled)
        #expect(kind(.locationAuthorizationTimedOut) == .locationAuthorizationTimedOut)
        #expect(kind(.locationNoFix) == .locationNoFix)
        #expect(kind(.networkUnavailable) == .offlineNoCache)
        #expect(kind(.networkUnavailable, snapshot: fresh) == .offlineCached)
        #expect(kind(.unconfiguredServer) == .unconfiguredServer)
        // A current-location cache is labelled as the previous location.
        let offline = WatchRecoveryPlanner.make(selection: .currentLocation, isSelectionRemoved: false, savedPlaces: [],
                                                failure: .networkUnavailable, snapshot: fresh, fromPersistedCache: true, now: now)
        #expect(offline?.placeLine == "이전 위치 · 회현동")
        // An older day is dated.
        let yesterday = F.snapshot(selection: .currentLocation, name: "회현동", fetchedAt: now.addingTimeInterval(-86_400),
                                   observedAt: nil, source: .vc)
        #expect(WatchRecoveryPlanner.sourceTimeLine(snapshot: yesterday, now: now) == "Visual Crossing · 관측 시각 미상 · 11월 7일 오전 12시 39분 저장")
    }
}

// MARK: - Units cache

struct WatchUnitsCacheTests {
    private typealias F = WatchRecoveryFixture

    @Test @MainActor func renderTicksReuseUnitsUntilAChangeNotificationOrCatalogSync() throws {
        let suite = "net.wizardfactory.todayweather.watchtests.units.\(UUID().uuidString)"
        let defaults = try #require(CountingDefaults(suiteName: suite))
        let lockURL = FileManager.default.temporaryDirectory.appendingPathComponent("tw-watch-units-\(UUID().uuidString).lock")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        #expect(store.saveSnapshot(F.snapshot(selection: .currentLocation, name: "회현동", fetchedAt: now, observedAt: now,
                                              air: F.pm25(observedAt: now))))
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) })
        #expect(session.presentation != nil)

        let unitsKey = "watch.v1.units"
        defaults.resetCounts()
        for _ in 0..<50 {
            _ = session.presentation
            _ = session.rainPresentation(focusedIntervalID: nil)
            _ = session.airPresentation(primaryPollutant: .pm25)
            _ = session.showsPreviousLocationLabel
            _ = session.nextDisplayTransition
            _ = session.recovery
            session.recheckFreshness()
        }
        #expect(defaults.readCount(unitsKey) == 0)

        // A units change invalidates the cache once; the stale-unit cache disappears immediately.
        #expect(store.saveUnits(F.imperial))
        #expect(session.units == F.imperial)
        #expect(session.presentation == nil)
        defaults.resetCounts()
        for _ in 0..<20 { _ = session.presentation }
        #expect(defaults.readCount(unitsKey) == 0)

        // A catalog sync that changes units invalidates it too.
        store.applyPhoneSync(F.catalog([], revision: 1, units: .mobileDefault))
        #expect(session.units == .mobileDefault)
        #expect(session.presentation?.detailTemperatureText == "8°")
        defaults.resetCounts()
        for _ in 0..<20 { _ = session.presentation }
        #expect(defaults.readCount(unitsKey) == 0)
    }
}

/// A settable clock for MainActor session tests.
final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Date
    init(_ value: Date) { self.value = value }
    var now: Date { lock.withLock { value } }
    func set(_ date: Date) { lock.withLock { value = date } }
}

/// A settable location result for MainActor session tests.
@MainActor
final class LocationResultBox {
    var value: Result<WatchCoordinate, WatchLocationError>
    init(_ value: Result<WatchCoordinate, WatchLocationError>) { self.value = value }
}
