import Foundation
import Testing
import TWModel
@testable import TWWatch

/// Slice C (#3338) Round-2 review regressions (CODEX-C-1 .. CODEX-C-8).
struct WatchRainAirRound2RegressionTests {
    private let seoulFetch = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
    private let londonFetch = RainAirFixture.iso("2026-11-07T15:41:38Z")
    private let kst = TimeZone(identifier: "Asia/Seoul")!
    private let london = TimeZone(identifier: "Europe/London")!
    private let serverURL = "https://weather.example"

    private func makeIsolatedDefaults() -> (UserDefaults, String, URL) {
        let suite = "net.wizardfactory.todayweather.watchtests.c2.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let lockURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("tw-watch-c2-\(UUID().uuidString).lock")
        return (defaults, suite, lockURL)
    }

    private func cleanup(defaults: UserDefaults, suite: String, lockURL: URL) {
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: lockURL)
        try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
    }

    private func respondingTransport(_ data: Data) -> RecordingWatchTransport {
        RecordingWatchTransport { request in
            (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
    }

    private func kmaHourly(_ hour: Int, day: Int = 8, probability: Int, issuedAt: Date) -> WatchRainInterval {
        WatchRainInterval(
            start: WatchTestCorpus.kstDate(year: 2026, month: 11, day: day, hour: hour, minute: 0),
            cadence: .hourly,
            hasExplicitIntervalBounds: true,
            probability: .known(probability),
            issuedAt: issuedAt,
            timeZone: kst
        )
    }

    private struct Shape: Equatable {
        let status: WatchRainStatus
        let labels: [String]
        let values: [String]
        let highlight: String?

        init(_ presentation: WatchRainPresentation) {
            status = presentation.status
            labels = presentation.slots.map(\.timeLabel)
            values = presentation.slots.map(\.valueText)
            highlight = presentation.highlightedIntervalID
        }
    }

    // MARK: - CODEX-C-1: VC coarse rows cover H-2h ..< H+1h, displayed at H

    @Test func intervalsCachedBeforeDisplayTimeAndCoverageStartDecodeBothAsStart() throws {
        let interval = kmaHourly(3, probability: 30, issuedAt: seoulFetch)
        var object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(interval)) as? [String: Any])
        #expect(object["displayTime"] != nil)
        #expect(object["coverageStart"] != nil)
        object.removeValue(forKey: "displayTime")
        object.removeValue(forKey: "coverageStart")
        let legacy = try JSONDecoder().decode(WatchRainInterval.self, from: JSONSerialization.data(withJSONObject: object))
        #expect(legacy.displayTime == legacy.start)
        #expect(legacy.coverageStart == legacy.start)
        #expect(legacy == interval)

        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/vc-london.json"), fetchedAt: londonFetch)
        let encoded = try JSONEncoder().encode(snapshot)
        #expect(try JSONDecoder().decode(WatchWeatherSnapshot.self, from: encoded) == snapshot)
    }

    @Test func vcCoarseRowIdentityAndLabelsFollowTheRowTimeNotItsSpan() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/vc-london.json"), fetchedAt: londonFetch)
        let coarse = try #require(snapshot.rain?.intervals.filter { $0.cadence == .threeHour })
        #expect(coarse.allSatisfy { $0.end.timeIntervalSince($0.start) == 3 * 3_600 })
        #expect(coarse.allSatisfy { $0.displayTime == $0.start.addingTimeInterval(2 * 3_600) })
        #expect(coarse.allSatisfy { $0.localHour % 3 == 0 })
        #expect(Set(coarse.map(\.id)).count == coarse.count)

        // Later in the evening the window continues with coarse slots, each at its own hour.
        let evening = RainAirFixture.zoned("Europe/London", 2026, 11, 7, 18, 30)
        let eveningSnapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/vc-london.json"), fetchedAt: evening)
        let presentation = WatchRainFormatter.format(snapshot: eveningSnapshot, now: evening)
        #expect(presentation.slots.map(\.timeLabel) == ["18시", "21시", "내일 00시"])
        #expect(!presentation.slots.contains { $0.kind == .outOfCoverage })
    }

    // MARK: - CODEX-C-2: fine/coarse overlap keeps the coarse row past fine coverage

    @Test func kmaImperialCoarseRowOverlappingFineCoverageContinuesAfterIt() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul-imperial.json"), fetchedAt: seoulFetch)
        let raw = try #require(snapshot.rain?.intervals)
        #expect(raw.allSatisfy { $0.coverageStart == $0.start && $0.coverageEnd == $0.end })
        let intervals = WatchSnapshotProjector.resolveOverlaps(raw)
        let six = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 6, minute: 0)
        let seven = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 7, minute: 0)
        let overlapping = try #require(intervals.first { $0.cadence == .threeHour && $0.start == six })
        #expect(overlapping.start == six)
        #expect(overlapping.end == six.addingTimeInterval(3 * 3_600))
        #expect(overlapping.displayTime == six)
        #expect(overlapping.coverageStart == seven)
        #expect(overlapping.coverageEnd == six.addingTimeInterval(3 * 3_600))
        #expect(overlapping.probability == .known(30))
        // The 03-06 coarse row lies inside the fine rows (01-07) and is dropped.
        #expect(!intervals.contains { $0.cadence == .threeHour && $0.start == six.addingTimeInterval(-3 * 3_600) })

        let twoAM = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 2, minute: 0)
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: twoAM)
        #expect(presentation.status == .normal)
        #expect(presentation.slots.map(\.timeLabel) == ["02–03시", "03–04시", "04–05시", "05–06시", "06–07시", "06–09시"])
        #expect(presentation.slots.last?.valueText == "30%")
        #expect(!presentation.slots.contains { $0.kind == .outOfCoverage })
        #expect(!presentation.slots.contains { $0.timeLabel == "07시 이후" })
    }

    @Test func windowAndGapsUseCoverageStartAndSortFineBeforeCoarse() {
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 0)
        let one = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 1, minute: 0)
        let fine = kmaHourly(1, probability: 10, issuedAt: issued)
        let coarse = WatchRainInterval(
            start: one,
            end: one.addingTimeInterval(3 * 3_600),
            displayTime: one,
            coverageStart: one.addingTimeInterval(3_600),
            cadence: .threeHour,
            hasExplicitIntervalBounds: true,
            probability: .known(40),
            issuedAt: issued,
            timeZone: kst
        )
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(intervals: [coarse, fine], issuedAt: issued, hasAttributedForecastCycle: true)
        )
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: one)
        #expect(presentation.slots.map(\.timeLabel) == ["01–02시", "01–04시", "04시 이후"])
        #expect(presentation.highlightedIntervalID == coarse.id)

        // A coarse row whose coverage starts beyond the window is not shown yet. Coverage is resolved
        // at display time from the row's own bounds, so alone it covers 01-04.
        let alone = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(intervals: [coarse], issuedAt: issued, hasAttributedForecastCycle: true)
        )
        #expect(WatchRainFormatter.format(snapshot: alone, now: one.addingTimeInterval(-6 * 3_600)).status == .outOfCoverage)
        #expect(WatchRainFormatter.format(snapshot: alone, now: one.addingTimeInterval(1 - 6 * 3_600)).status == .normal)
    }

    // MARK: - CODEX-C-3: transitions land on the first instant `format` already differs

    @Test func nextTransitionFiresWhenARowEntersTheWindow() {
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 15, minute: 0)
        let row = kmaHourly(21, probability: 60, issuedAt: issued)
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(intervals: [row], issuedAt: issued, hasAttributedForecastCycle: true)
        )
        let fifteen = issued
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: fifteen).status == .outOfCoverage)
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: fifteen) == fifteen.addingTimeInterval(1))
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: fifteen.addingTimeInterval(1)).status == .normal)
    }

    @Test func leadingGapVanishTrailingGapAppearanceAndExpiryAreExact() {
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 15, minute: 0)
        let row = kmaHourly(21, probability: 60, issuedAt: issued)
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(intervals: [row], issuedAt: issued, hasAttributedForecastCycle: true)
        )
        func at(_ hour: Int, _ minute: Int, _ second: Int = 0) -> Date {
            WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: hour, minute: minute, second: second)
        }
        func labels(_ now: Date) -> [String] {
            WatchRainFormatter.format(snapshot: snapshot, now: now).slots.map(\.timeLabel)
        }

        // Trailing gap: 22:00 + 30 min - 6 h = 16:30:00.
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: at(16, 0)) == at(16, 30))
        #expect(labels(at(16, 29, 59)) == ["지금–21시", "21–22시"])
        #expect(labels(at(16, 30)) == ["지금–21시", "21–22시", "22시 이후"])

        // Leading gap: 21:00 - 30 min + 1 s = 20:30:01.
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: at(20, 0)) == at(20, 30, 1))
        #expect(labels(at(20, 30)) == ["지금–21시", "21–22시", "22시 이후"])
        #expect(labels(at(20, 30, 1)) == ["21–22시", "22시 이후"])

        // Expiry: `format` is `.expired` from issue + 12 h + 1 s, exactly the transition.
        let longRow = kmaHourly(3, day: 9, probability: 10, issuedAt: issued)
        let longSnapshot = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(intervals: [longRow], issuedAt: issued, hasAttributedForecastCycle: true)
        )
        let limit = issued.addingTimeInterval(12 * 3_600)
        #expect(WatchRainFormatter.format(snapshot: longSnapshot, now: limit).status == .normal)
        #expect(WatchRainFormatter.format(snapshot: longSnapshot, now: limit.addingTimeInterval(0.5)).status == .normal)
        #expect(WatchRainFormatter.nextTransition(snapshot: longSnapshot, now: limit) == limit.addingTimeInterval(1))
        #expect(WatchRainFormatter.format(snapshot: longSnapshot, now: limit.addingTimeInterval(1)).status == .expired)
    }

    @Test func plannedRainEntriesCoverEveryChangeAndNothingChangesBetweenThem() {
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 15, minute: 0)
        let row = kmaHourly(21, probability: 60, issuedAt: issued)
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(intervals: [row], issuedAt: issued, hasAttributedForecastCycle: true)
        )
        func at(_ hour: Int, _ minute: Int, _ second: Int = 0) -> Date {
            WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: hour, minute: minute, second: second)
        }
        let entries = WatchTimelinePlanner.rainEntries(selection: .currentLocation, snapshot: snapshot, now: issued)
        #expect(entries.map(\.date) == [at(15, 0), at(15, 0, 1), at(16, 30), at(20, 30, 1), at(22, 0)])
        #expect(entries.compactMap(\.presentation?.status) == [.outOfCoverage, .normal, .normal, .normal, .expired])

        for (current, next) in zip(entries, entries.dropFirst()) {
            guard let presentation = current.presentation else {
                Issue.record("entry at \(current.date) has no presentation")
                continue
            }
            let justBefore = WatchRainFormatter.format(snapshot: snapshot, now: next.date.addingTimeInterval(-1))
            // Timeline dates are whole seconds; sample the whole second halfway between entries.
            let midpoint = WatchRainFormatter.format(
                snapshot: snapshot,
                now: current.date.addingTimeInterval((next.date.timeIntervalSince(current.date) / 2).rounded(.down))
            )
            #expect(Shape(justBefore) == Shape(presentation))
            #expect(Shape(midpoint) == Shape(presentation))
            if let nextPresentation = next.presentation {
                #expect(Shape(nextPresentation) != Shape(presentation))
            }
        }
    }

    @Test @MainActor func sessionSchedulesTheRainWindowEntry() throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 15, minute: 0)
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(
                intervals: [kmaHourly(21, probability: 60, issuedAt: issued)],
                issuedAt: issued,
                hasAttributedForecastCycle: true
            )
        )
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        #expect(store.saveSnapshot(snapshot))

        let session = WatchAppSession(store: store, now: { issued }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) })
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .outOfCoverage)
        // Rain (15:00:01) precedes departure freshness (16:00:01).
        #expect(session.nextDisplayTransition == issued.addingTimeInterval(1))
        #expect(session.lastScheduledBoundaryDate == issued.addingTimeInterval(1))
    }

    // MARK: - CODEX-C-4: no persistent unattributed (VC) fallback

    private func storeWithSnapshot(_ snapshot: WatchWeatherSnapshot) -> (WatchSnapshotStore, UserDefaults, String, URL) {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        let writer = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        _ = writer.saveSnapshot(snapshot)
        return (WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL), defaults, suite, lockURL)
    }

    @Test @MainActor func storedVcRainIsExpiredOnEveryCachedPathButStoredKmaStillDisplays() async throws {
        let halfHourLater = londonFetch.addingTimeInterval(30 * 60)
        let londonSnapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/vc-london.json"), fetchedAt: londonFetch)
        #expect(WatchRainFormatter.format(snapshot: londonSnapshot, now: halfHourLater).status == .normal)

        let (store, defaults, suite, lockURL) = storeWithSnapshot(londonSnapshot)
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }
        let stored = try #require(store.snapshot(for: WatchPlaceSelection.currentLocationID))

        // New store read.
        let formatted = WatchRainFormatter.format(snapshot: stored, now: halfHourLater, fromPersistedCache: true)
        #expect(formatted.status == .expired)
        #expect(formatted.rectangularPrimary == "갱신 필요")
        #expect(formatted.slots.isEmpty)
        #expect(WatchRainFormatter.nextTransition(snapshot: stored, now: halfHourLater, fromPersistedCache: true) == nil)

        // Cold session.
        let session = WatchAppSession(store: store, now: { halfHourLater }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) })
        #expect(session.snapshotLoadedFromCache)
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .expired)

        // Widget snapshot decision.
        guard case .snapshot(let decided, _) = WatchTimelinePlanner.rainSnapshotDecision(store: store, isPreview: false, now: halfHourLater) else {
            Issue.record("expected a snapshot decision")
            return
        }
        #expect(decided.status == .expired)

        // Network-less timeline.
        let entries = await WatchTimelinePlanner.buildRainTimeline(store: store, coordinator: nil, serverURL: nil, now: { halfHourLater })
        #expect(entries.count == 1)
        #expect(entries.first?.presentation?.status == .expired)

        // An attributed KMA cycle stays reusable from storage.
        let seoulSnapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul.json"), fetchedAt: seoulFetch)
        let (kmaStore, kmaDefaults, kmaSuite, kmaLock) = storeWithSnapshot(seoulSnapshot)
        defer { cleanup(defaults: kmaDefaults, suite: kmaSuite, lockURL: kmaLock) }
        let kmaSession = WatchAppSession(store: kmaStore, now: { self.seoulFetch }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) })
        #expect(kmaSession.rainPresentation(focusedIntervalID: nil)?.status == .normal)
        guard case .snapshot(let kmaDecided, _) = WatchTimelinePlanner.rainSnapshotDecision(store: kmaStore, isPreview: false, now: seoulFetch) else {
            Issue.record("expected a KMA snapshot decision")
            return
        }
        #expect(kmaDecided.status == .normal)
        let kmaEntries = await WatchTimelinePlanner.buildRainTimeline(store: kmaStore, coordinator: nil, serverURL: nil, now: { self.seoulFetch })
        #expect(kmaEntries.first?.presentation?.status == .normal)
    }

    @Test @MainActor func liveVcFetchDisplaysUntilTheSnapshotIsReadBackFromStorage() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }
        let londonPlace = WatchSavedPlace(id: "london", name: "런던", lat: 51.5072, long: -0.1276, address: nil)
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        store.applyPhoneSync(WatchSettingsSyncPayload(updatedAt: londonFetch, units: nil, savedPlaces: [londonPlace]))
        store.saveSelectedPlace(londonPlace.selection)
        store.saveUnits(.mobileDefault)

        let data = try WatchTestCorpus.readData("inputs/vc-london.json")
        let fetchedAt = londonFetch
        let halfHourLater = londonFetch.addingTimeInterval(30 * 60)

        // Live widget timeline.
        let widgetCoordinator = WatchRefreshCoordinator(
            client: WatchWeatherClient(baseURL: serverURL, transport: respondingTransport(data)),
            store: store,
            now: { fetchedAt }
        )
        let live = await WatchTimelinePlanner.buildRainTimeline(store: store, coordinator: widgetCoordinator, serverURL: serverURL, now: { halfHourLater })
        #expect(live.first?.presentation?.status == .normal)
        #expect(live.first?.presentation?.slots.first?.timeLabel == "16시")
        #expect(live.last?.presentation?.status == .expired)

        // Live app refresh.
        let session = WatchAppSession(
            store: store,
            now: { halfHourLater },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            coordinator: WatchRefreshCoordinator(
                client: WatchWeatherClient(baseURL: serverURL, transport: respondingTransport(data)),
                store: store,
                now: { fetchedAt }
            ),
            serverConfigured: true
        )
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .expired)
        await session.refresh()
        #expect(session.failure == nil)
        #expect(session.snapshotLoadedFromCache == false)
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .normal)
        #expect(session.nextDisplayTransition != nil)

        // CODEX-C-4 (round 3): a warm foreground return keeps the in-memory live snapshot.
        session.sceneDidBecomeActive()
        #expect(session.snapshotLoadedFromCache == false)
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .normal)
    }

    // MARK: - CODEX-C-5: DST fall-back folds

    private func londonFoldRaw(_ rows: [JSONValue], zone: String = "Europe/London") throws -> JSONValue {
        try RainAirFixture.mutated("inputs/vc-london.json") { root in
            var tz = try #require(root["timezone"]?.objectValue)
            tz["timezoneId"] = .string(zone)
            root["timezone"] = .object(tz)
            root["shortest"] = .array(rows)
            root["hourly"] = .array([])
        }
    }

    private func row(_ pairs: (String, JSONValue)...) -> JSONValue {
        RainAirFixture.object(pairs)
    }

    @Test func londonFoldRowsWithOffsetsOrEpochsStayDistinct() throws {
        let fetched = RainAirFixture.iso("2026-10-24T23:10:00Z")
        let offsetRows = try londonFoldRaw([
            row(("dateObj", .string("2026-10-25T00:00:00+01:00")), ("precProb", .number(10))),
            row(("dateObj", .string("2026-10-25T01:00:00+01:00")), ("precProb", .number(20))),
            row(("dateObj", .string("2026-10-25T01:00:00+00:00")), ("precProb", .number(90))),
            row(("date", .string("2026-10-25T02:00:00Z")), ("precProb", .number(30))),
        ])
        let offsetIntervals = try #require(try RainAirFixture.project(offsetRows, fetchedAt: fetched).rain?.intervals)
        #expect(offsetIntervals.map(\.start) == [
            RainAirFixture.iso("2026-10-24T23:00:00Z"),
            RainAirFixture.iso("2026-10-25T00:00:00Z"),
            RainAirFixture.iso("2026-10-25T01:00:00Z"),
            RainAirFixture.iso("2026-10-25T02:00:00Z"),
        ])
        #expect(offsetIntervals.map(\.probability) == [.known(10), .known(20), .known(90), .known(30)])
        #expect(offsetIntervals.map(\.localHour) == [0, 1, 1, 2])
        #expect(Set(offsetIntervals.map(\.id)).count == 4)

        let epochRows = try londonFoldRaw([
            row(("dateObj", .string("2026.10.25 01:00")), ("datetimeEpoch", .number(1_792_886_400)), ("precProb", .number(20))),
            row(("dateObj", .string("2026.10.25 01:00")), ("forecastAtMs", .number(1_792_890_000_000)), ("precProb", .number(90))),
        ])
        let epochIntervals = try #require(try RainAirFixture.project(epochRows, fetchedAt: fetched).rain?.intervals)
        #expect(epochIntervals.map(\.start) == [
            RainAirFixture.iso("2026-10-25T00:00:00Z"),
            RainAirFixture.iso("2026-10-25T01:00:00Z"),
        ])
        #expect(epochIntervals.map(\.probability) == [.known(20), .known(90)])
        #expect(Set(epochIntervals.map(\.id)).count == 2)

        let presentation = WatchRainFormatter.format(
            snapshot: try RainAirFixture.project(offsetRows, fetchedAt: fetched),
            now: fetched
        )
        #expect(presentation.slots.map(\.timeLabel) == ["00시", "01시", "01시", "02시", "03시 이후"])
        #expect(presentation.highlightedIntervalID == offsetIntervals[2].id)
    }

    @Test func lordHoweHalfHourFoldRowsWithOffsetsStayDistinct() throws {
        let rows = try londonFoldRaw([
            row(("dateObj", .string("2026-04-05T01:45:00+11:00")), ("precProb", .number(20))),
            row(("dateObj", .string("2026-04-05T01:45:00+10:30")), ("precProb", .number(90))),
        ], zone: "Australia/Lord_Howe")
        let intervals = try #require(try RainAirFixture.project(rows, fetchedAt: RainAirFixture.iso("2026-04-04T14:00:00Z")).rain?.intervals)
        #expect(intervals.map(\.start) == [RainAirFixture.iso("2026-04-04T14:45:00Z"), RainAirFixture.iso("2026-04-04T15:15:00Z")])
        #expect(intervals.allSatisfy { $0.localHour == 1 && $0.localMinute == 45 })
        #expect(intervals.map(\.probability) == [.known(20), .known(90)])
        #expect(Set(intervals.map(\.id)).count == 2)
    }

    @Test func ambiguousFoldTimesWithoutAbsoluteEvidenceAreRejected() throws {
        let rows = try londonFoldRaw(["00:00", "01:00", "01:30", "02:00"].map { time in
            row(("dateObj", .string("2026.10.25 \(time)")), ("precProb", .number(40)))
        })
        let intervals = try #require(try RainAirFixture.project(rows, fetchedAt: RainAirFixture.iso("2026-10-24T23:10:00Z")).rain?.intervals)
        #expect(intervals.map(\.start) == [RainAirFixture.iso("2026-10-24T23:00:00Z"), RainAirFixture.iso("2026-10-25T02:00:00Z")])

        let lordHowe = try londonFoldRaw(["01:00", "01:45", "02:00"].map { time in
            row(("dateObj", .string("2026.04.05 \(time)")), ("precProb", .number(40)))
        }, zone: "Australia/Lord_Howe")
        let lordHoweStarts = try #require(try RainAirFixture.project(lordHowe, fetchedAt: RainAirFixture.iso("2026-04-04T13:00:00Z")).rain?.intervals.map(\.localMinute))
        #expect(lordHoweStarts == [0, 0])

        let lordHoweZone = TimeZone(identifier: "Australia/Lord_Howe")!
        #expect(WatchSnapshotProjector.parseLocalDateTime("2026-10-25 01:30", timeZone: london) == nil)
        #expect(WatchSnapshotProjector.parseLocalDateTime("2026-10-25 02:30", timeZone: london) == RainAirFixture.iso("2026-10-25T02:30:00Z"))
        #expect(WatchSnapshotProjector.parseLocalDateTime("2026-04-05 01:45", timeZone: lordHoweZone) == nil)
        #expect(WatchSnapshotProjector.parseLocalDateTime("2026-04-05 01:15", timeZone: lordHoweZone) == RainAirFixture.iso("2026-04-04T14:15:00Z"))
    }

    // MARK: - CODEX-C-6: grades only under the echoed raw airUnit

    @Test func missingEmptyOrUnsupportedEchoedAirUnitDropsGradesButKeepsConcentrations() throws {
        let variants: [JSONValue?] = [nil, .string(""), .string("   "), .string("unknown-standard")]
        for airUnit in variants {
            let raw = try RainAirFixture.mutated("inputs/vc-london.json") { root in
                var units = try #require(root["units"]?.objectValue)
                units["airUnit"] = airUnit
                root["units"] = .object(units)
            }
            let air = try #require(try RainAirFixture.project(raw, fetchedAt: londonFetch).air)
            #expect(air.standardID == nil)
            let pm25 = try #require(air.pm25)
            #expect(pm25.grade == nil)
            #expect(pm25.gradeText == nil)
            #expect(pm25.concentration == 48.51)
            #expect(pm25.observedAt == RainAirFixture.zoned("Europe/London", 2026, 11, 7, 15))
            #expect(air.pm10?.grade == nil)
            #expect(air.pm10?.concentration == 53.41)
        }

        let echoed = try #require(try RainAirFixture.project(RainAirFixture.raw("inputs/vc-london.json"), fetchedAt: londonFetch).air)
        #expect(echoed.standardID == "airkorea")
        #expect(echoed.pm25?.gradeText == "나쁨")
    }

    // MARK: - CODEX-C-7: strict date-time grammar

    @Test func dateTimeParsingAcceptsOnlyTheStrictGrammar() {
        let accepted: [(String, Date)] = [
            ("2026.11.07 24:00", WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 0)),
            ("2026-11-07 24:00:00", WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 0)),
            ("2026.11.07 15:00", WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 15, minute: 0)),
            ("2026-11-07 15:04:59", WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 15, minute: 4, second: 59)),
            ("2026-11-07 15:00:00.5", WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 15, minute: 0).addingTimeInterval(0.5)),
            ("20261107 15:00", WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 15, minute: 0)),
            ("2026-11-07T15:00", WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 15, minute: 0)),
        ]
        for (text, expected) in accepted {
            #expect(WatchSnapshotProjector.parseLocalDateTime(text, timeZone: kst) == expected, "\(text)")
        }

        let rejected = [
            "2026garbage11garbage07 15:00:99",
            "2026-11.07 15:00",
            "2026.11-07 15:00",
            "2026-11-07 15",
            "2026-11-07 5:00",
            "2026-11-07 15:0",
            "2026-11-07  15:00",
            "2026-11-07_15:00",
            "2026-11-07 15:60",
            "2026-11-07 15:00:60",
            "2026-11-07 25:00",
            "2026-11-07 24:30",
            "2026-11-07 24:00:01",
            "2026-11-07 15:00:00.",
            "2026-11-07 15:00.5",
            "2026-11-07 15:00:00.1234567890",
            "2026-11-07 24:00:00.5",
            "2026-11-07 15:00+09:00",
            "2026-13-07 15:00",
            "2026-02-30 15:00",
            "２０２６-11-07 15:00",
            "2026-1-07 15:00",
        ]
        for text in rejected {
            #expect(WatchSnapshotProjector.parseLocalDateTime(text, timeZone: kst) == nil, "\(text)")
            #expect(WatchSnapshotProjector.parseDateObjComponents(text) == nil || text == "2026-02-30 15:00", "\(text)")
        }

        // Rows use the same grammar: a malformed `dateObj` drops the row; a KMA `24:00` rolls over.
        let snapshot = try? RainAirFixture.project(
            RainAirFixture.mutated("inputs/kma-seoul.json") { root in
                try RainAirFixture.setRow(&root, "shortest", 0, "dateObj", .string("2026garbage11garbage08 01:00:99"))
            },
            fetchedAt: seoulFetch
        )
        #expect(snapshot?.rain?.intervals.filter { $0.cadence == .hourly }.count == 4)
    }

    // MARK: - CODEX-C-8: KMA air uses one whole record

    @Test func kmaEmptyStationRecordFallsBackToTheWholeCurrentRecord() throws {
        let raw = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            try RainAirFixture.mutateKmaStation(&root) { station in
                station["last"] = .object(JSONObject())
            }
        }
        let air = try #require(try RainAirFixture.project(raw, fetchedAt: seoulFetch).air)
        #expect(air.stationName == "한강대로")
        #expect(air.pm25?.concentration == 4)
        #expect(air.pm10?.concentration == 26)
        #expect(air.pm25?.observedAt == WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 0))
    }

    @Test func kmaPartialStationRecordNeverMixesWithTheCurrentRecord() throws {
        let raw = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            try RainAirFixture.mutateKmaStation(&root) { station in
                var last = try #require(station["last"]?.objectValue)
                last["pm25Value"] = nil
                last["pm25Grade"] = nil
                station["last"] = .object(last)
            }
        }
        let air = try #require(try RainAirFixture.project(raw, fetchedAt: seoulFetch).air)
        #expect(air.stationName == "중구")
        #expect(air.pm25 == nil)
        #expect(air.pm10?.concentration == 24)
        #expect(air.pm10?.gradeText == "좋음")
    }
}
