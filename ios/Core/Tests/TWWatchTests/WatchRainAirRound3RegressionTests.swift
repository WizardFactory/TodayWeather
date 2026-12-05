import Foundation
import Testing
import TWModel
@testable import TWWatch

/// Slice C (#3338) Round-3 review regressions (CODEX-C-1 .. C-5, C-7, C-10).
struct WatchRainAirRound3RegressionTests {
    private let seoulFetch = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
    private let londonFetch = RainAirFixture.iso("2026-11-07T15:41:38Z")
    private let newYorkFetch = RainAirFixture.iso("2026-11-07T15:42:34Z")
    private let kst = TimeZone(identifier: "Asia/Seoul")!
    private let serverURL = "https://weather.example"

    private func makeIsolatedDefaults() -> (UserDefaults, String, URL) {
        let suite = "net.wizardfactory.todayweather.watchtests.c3.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        let lockURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("tw-watch-c3-\(UUID().uuidString).lock")
        return (defaults, suite, lockURL)
    }

    private func cleanup(defaults: UserDefaults, suite: String, lockURL: URL) {
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: lockURL)
        try? FileManager.default.removeItem(atPath: lockURL.path + ".leases")
    }

    private func london(_ day: Int, _ hour: Int, _ minute: Int = 0, _ second: Int = 0) -> Date {
        RainAirFixture.zoned("Europe/London", 2026, 11, day, hour, minute).addingTimeInterval(TimeInterval(second))
    }

    private func kstTime(_ hour: Int, _ minute: Int = 0, _ second: Int = 0, day: Int = 8) -> Date {
        WatchTestCorpus.kstDate(year: 2026, month: 11, day: day, hour: hour, minute: minute, second: second)
    }

    /// vc-london with the 2026-11-08 00:00 slot raised to 99%.
    private func londonMidnightProbe(fetchedAt: Date) throws -> WatchWeatherSnapshot {
        let raw = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            let rows = try #require(root["hourly"]?.arrayValue)
            let index = try #require(rows.firstIndex { $0["dateObj"]?.stringValue == "2026.11.08 00:00" })
            try RainAirFixture.setRow(&root, "hourly", index, "pop", .number(99))
            try RainAirFixture.setRow(&root, "hourly", index, "precProb", .number(99))
        }
        return try RainAirFixture.project(raw, fetchedAt: fetchedAt)
    }

    private func imperial(removingFineHours hours: Set<String>) throws -> WatchWeatherSnapshot {
        let raw = try RainAirFixture.mutated("inputs/kma-seoul-imperial.json") { root in
            let rows = try #require(root["shortest"]?.arrayValue)
            root["shortest"] = .array(rows.filter { !hours.contains($0["time"]?.stringValue ?? "") })
        }
        return try RainAirFixture.project(raw, fetchedAt: seoulFetch)
    }

    private func kmaHourly(_ hour: Int, probability: Int, issuedAt: Date) -> WatchRainInterval {
        WatchRainInterval(
            start: kstTime(hour),
            cadence: .hourly,
            hasExplicitIntervalBounds: true,
            probability: .known(probability),
            issuedAt: issuedAt,
            timeZone: kst
        )
    }

    // MARK: - CODEX-C-1: F2 never names a VC slot time past the window

    @Test func vcSlotStraddlingTheWindowEndIsListedWithItsAggregationButNeverHighlighted() throws {
        let halfFour = london(7, 16, 30)
        let snapshot = try londonMidnightProbe(fetchedAt: halfFour)
        let midnightRow = try #require(snapshot.rain?.intervals.first { $0.displayTime == london(8, 0) && $0.cadence == .threeHour })
        #expect(midnightRow.probability == .known(99))
        #expect(midnightRow.coverageStart == london(7, 22))

        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: halfFour)
        #expect(presentation.status == .normal)
        #expect(presentation.highlightedIntervalID != midnightRow.id)
        #expect(!presentation.rectangularPrimary.contains("00시"))
        #expect(!presentation.voiceOverText.contains("99"))
        #expect(presentation.rectangularPrimary == "16시 · 강수 3%")

        let slot = try #require(presentation.slots.first { $0.intervalID == midnightRow.id })
        #expect(slot.timeLabel == "내일 00시")
        #expect(slot.aggregationText == "22–내일 01시 집계")
        #expect(slot.valueText == "99%")
        #expect(slot.voiceOverText == "내일 0시, 22시부터 내일 1시까지 집계, 강수 확률 99퍼센트")
        #expect(!slot.isHighlighted)
    }

    @Test func f2SwitchesToTheVcSlotOneSecondAfterItsOwnTimeEntersTheWindow() throws {
        let fetched = london(7, 17, 30)
        let snapshot = try londonMidnightProbe(fetchedAt: fetched)
        let midnightID = try #require(snapshot.rain?.intervals.first { $0.displayTime == london(8, 0) && $0.cadence == .threeHour }?.id)

        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: fetched) == london(7, 18))
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: london(7, 18)) == london(7, 18, 0, 1))
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: london(7, 18)).highlightedIntervalID != midnightID)
        let switched = WatchRainFormatter.format(snapshot: snapshot, now: london(7, 18, 0, 1))
        #expect(switched.highlightedIntervalID == midnightID)
        #expect(switched.rectangularPrimary == "내일 00시 · 강수 99%")

        let entries = WatchTimelinePlanner.rainEntries(selection: .currentLocation, snapshot: snapshot, now: fetched, fromPersistedCache: false)
        #expect(entries.map(\.date).contains(london(7, 18, 0, 1)))
        #expect(entries.first { $0.date == london(7, 18, 0, 1) }?.route == .rain(placeID: "current", intervalID: midnightID))
    }

    @Test func windowWithOnlyStraddlingVcSlotsIsOutOfCoverageUntilTheSlotTimeEnters() {
        let london = TimeZone(identifier: "Europe/London")!
        // Window 17:45-23:45: the slot's hours (22-01) reach into it, its own time (00) does not.
        let now = self.london(7, 17, 45)
        let slot = WatchRainInterval(
            start: self.london(7, 22),
            end: self.london(8, 1),
            displayTime: self.london(8, 0),
            cadence: .threeHour,
            hasExplicitIntervalBounds: false,
            probability: .known(80),
            issuedAt: nil,
            timeZone: london
        )
        let snapshot = RainAirFixture.baseSnapshot(
            source: .vc,
            timeZoneID: "Europe/London",
            fetchedAt: now,
            name: "런던",
            rain: WatchRainForecast(intervals: [slot], issuedAt: nil, hasAttributedForecastCycle: false)
        )
        let early = WatchRainFormatter.format(snapshot: snapshot, now: now)
        #expect(early.status == .outOfCoverage)
        #expect(early.rectangularPrimary == "예보 범위 밖")
        #expect(early.highlightedIntervalID == nil)
        #expect(!early.rectangularPrimary.contains("80"))

        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: now) == self.london(7, 18, 0, 1))
        let entered = WatchRainFormatter.format(snapshot: snapshot, now: self.london(7, 18, 0, 1))
        #expect(entered.status == .normal)
        #expect(entered.rectangularPrimary == "내일 00시 · 강수 80%")
        #expect(entered.slots.map(\.timeLabel) == ["지금–22시", "내일 00시"])
    }

    // MARK: - CODEX-C-2: coarse rows fill any span the fine rows leave open

    @Test func missingInteriorFineRowIsFilledByTheCoarseRowWithoutAFalseGap() throws {
        let snapshot = try imperial(removingFineHours: ["0400"])
        let threeToSix = try #require(snapshot.rain?.intervals.first { $0.cadence == .threeHour && $0.start == kstTime(3) })
        #expect(threeToSix.end == kstTime(6))
        #expect(threeToSix.displayTime == kstTime(3))
        #expect(threeToSix.coverageStart == kstTime(4))
        #expect(threeToSix.coverageEnd == kstTime(5))
        #expect(threeToSix.probability == .known(30))

        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(2))
        #expect(presentation.status == .normal)
        #expect(presentation.slots.map(\.timeLabel) == ["02–03시", "03–04시", "03–06시", "05–06시", "06–07시", "06–09시"])
        #expect(presentation.slots[2].intervalID == threeToSix.id)
        #expect(presentation.slots[2].valueText == "30%")
        #expect(!presentation.slots.contains { $0.kind == .outOfCoverage })
        #expect(!presentation.slots.contains { $0.valueText == "예보 범위 밖" })
    }

    @Test func coarseRowWithTwoUncoveredPiecesIsListedOnceAcrossBoth() throws {
        let snapshot = try imperial(removingFineHours: ["0300", "0500"])
        let threeToSix = try #require(snapshot.rain?.intervals.first { $0.cadence == .threeHour && $0.start == kstTime(3) })
        #expect(threeToSix.coverageStart == kstTime(3))
        #expect(threeToSix.coverageEnd == kstTime(6))

        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(2))
        #expect(presentation.slots.map(\.timeLabel) == ["02–03시", "03–06시", "04–05시", "06–07시", "06–09시"])
        #expect(Set(presentation.slots.map(\.id)).count == presentation.slots.count)
        #expect(!presentation.slots.contains { $0.kind == .outOfCoverage })
    }

    @Test func intervalsCachedBeforeCoverageEndDecodeItAsEnd() throws {
        let interval = kmaHourly(3, probability: 30, issuedAt: seoulFetch).covering(from: kstTime(3, 30), to: kstTime(3, 45))
        var object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(interval)) as? [String: Any])
        #expect(object["coverageEnd"] != nil)
        #expect(try JSONDecoder().decode(WatchRainInterval.self, from: JSONSerialization.data(withJSONObject: object)) == interval)
        object.removeValue(forKey: "coverageEnd")
        let legacy = try JSONDecoder().decode(WatchRainInterval.self, from: JSONSerialization.data(withJSONObject: object))
        #expect(legacy.coverageEnd == legacy.end)
        #expect(legacy.coverageStart == kstTime(3, 30))
    }

    // MARK: - CODEX-C-3: only real changes become transitions

    @Test func contiguousRowsGetNoTrailingGapEntryUntilTheGapReallyAppears() {
        let issued = kstTime(15)
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(
                intervals: [kmaHourly(21, probability: 40, issuedAt: issued), kmaHourly(22, probability: 70, issuedAt: issued)],
                issuedAt: issued,
                hasAttributedForecastCycle: true
            )
        )
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: kstTime(16, 0, 1)) == kstTime(17, 30))
        let entries = WatchTimelinePlanner.rainEntries(selection: .currentLocation, snapshot: snapshot, now: issued)
        #expect(entries.map(\.date) == [
            kstTime(15), kstTime(15, 0, 1), kstTime(16, 0, 1), kstTime(17, 30), kstTime(20, 30, 1), kstTime(22), kstTime(23),
        ])
        #expect(!entries.map(\.date).contains(kstTime(16, 30)))
        #expect(entries.first { $0.date == kstTime(17, 30) }?.presentation?.slots.last?.timeLabel == "23시 이후")
    }

    /// Exhaustive check of the derived transitions: between consecutive planned entries the rain
    /// output never changes (sampled every minute and one second before each entry), and every
    /// entry differs from the one before it.
    @Test func plannedRainEntriesMatchFormatAtEverySampledInstant() throws {
        let issued = kstTime(15)
        let contiguous = RainAirFixture.baseSnapshot(
            fetchedAt: issued,
            rain: WatchRainForecast(
                intervals: [kmaHourly(21, probability: 40, issuedAt: issued), kmaHourly(22, probability: 70, issuedAt: issued)],
                issuedAt: issued,
                hasAttributedForecastCycle: true
            )
        )
        let cases: [(String, WatchWeatherSnapshot, Date)] = [
            ("kma-seoul", try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul.json"), fetchedAt: seoulFetch), seoulFetch),
            ("kma-imperial", try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul-imperial.json"), fetchedAt: seoulFetch), kstTime(2)),
            ("kma-imperial-missing-04", try imperial(removingFineHours: ["0400"]), kstTime(2)),
            ("vc-london", try RainAirFixture.project(RainAirFixture.raw("inputs/vc-london.json"), fetchedAt: londonFetch), londonFetch),
            ("vc-london-probe", try londonMidnightProbe(fetchedAt: london(7, 17, 30)), london(7, 17, 30)),
            ("vc-newyork", try RainAirFixture.project(RainAirFixture.raw("inputs/vc-newyork.json"), fetchedAt: newYorkFetch), newYorkFetch),
            ("contiguous", contiguous, issued),
        ]
        for (name, snapshot, start) in cases {
            let entries = WatchTimelinePlanner.rainEntries(selection: .currentLocation, snapshot: snapshot, now: start, fromPersistedCache: false)
            #expect(entries.count >= 2, "\(name)")
            func signature(_ date: Date) -> WatchRainFormatter.TransitionSignature {
                WatchRainFormatter.TransitionSignature(WatchRainFormatter.format(snapshot: snapshot, now: date))
            }
            for (current, next) in zip(entries, entries.dropFirst()) {
                guard let presentation = current.presentation, let nextPresentation = next.presentation else {
                    Issue.record("\(name): entry without presentation")
                    continue
                }
                let expected = WatchRainFormatter.TransitionSignature(presentation)
                #expect(WatchRainFormatter.TransitionSignature(nextPresentation) != expected, "\(name) no-op entry at \(next.date)")
                var sample = current.date
                var mismatches = 0
                while sample < next.date {
                    if signature(sample) != expected { mismatches += 1 }
                    sample = sample.addingTimeInterval(60)
                }
                if signature(next.date.addingTimeInterval(-1)) != expected { mismatches += 1 }
                #expect(mismatches == 0, "\(name): output changed between \(current.date) and \(next.date)")
            }
        }
    }

    // MARK: - CODEX-C-4: a warm scene activation keeps the live in-memory VC snapshot

    @Test @MainActor func warmReactivationAndLaterNetworkFailureKeepLiveVcRainButColdStartDoesNot() async throws {
        let (defaults, suite, lockURL) = makeIsolatedDefaults()
        defer { cleanup(defaults: defaults, suite: suite, lockURL: lockURL) }
        let londonPlace = WatchSavedPlace(id: "london", name: "런던", lat: 51.5072, long: -0.1276, address: nil)
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        store.applyPhoneSync(WatchSettingsSyncPayload(updatedAt: londonFetch, units: nil, savedPlaces: [londonPlace]))
        store.saveSelectedPlace(londonPlace.selection)
        store.saveUnits(.mobileDefault)

        let data = try WatchTestCorpus.readData("inputs/vc-london.json")
        let calls = Round3Counter()
        let transport = RecordingWatchTransport { request in
            guard calls.next() == 1 else { throw URLError(.notConnectedToInternet) }
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        let fetchedAt = londonFetch
        let clock = Round3Clock(londonFetch)
        let session = WatchAppSession(
            store: store,
            now: { clock.now },
            sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
            coordinator: WatchRefreshCoordinator(
                client: WatchWeatherClient(baseURL: serverURL, transport: transport),
                store: store,
                now: { fetchedAt }
            ),
            serverConfigured: true
        )
        await session.refresh()
        #expect(session.failure == nil)
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .normal)

        clock.now = londonFetch.addingTimeInterval(20 * 60)
        session.sceneDidBecomeActive()
        #expect(session.snapshotLoadedFromCache == false)
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .normal)

        clock.now = londonFetch.addingTimeInterval(40 * 60)
        await session.refresh()
        #expect(session.failure == .networkUnavailable)
        #expect(session.snapshotLoadedFromCache == false)
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .normal)
        #expect(session.nextDisplayTransition != nil)

        // The one-hour live limit still applies in memory.
        clock.now = londonFetch.addingTimeInterval(3_601)
        session.recheckFreshness()
        #expect(session.rainPresentation(focusedIntervalID: nil)?.status == .expired)

        // A cold start reads the same snapshot from storage and never reuses it.
        clock.now = londonFetch.addingTimeInterval(40 * 60)
        let cold = WatchAppSession(store: store, now: { clock.now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) })
        #expect(cold.snapshotLoadedFromCache)
        #expect(cold.rainPresentation(focusedIntervalID: nil)?.status == .expired)
        cold.sceneDidBecomeActive()
        #expect(cold.rainPresentation(focusedIntervalID: nil)?.status == .expired)
    }

    // MARK: - CODEX-C-5: ISO-8601 fractional seconds

    @Test func newYorkFoldRowsWithFractionalSecondOffsetsStayDistinct() throws {
        for key in ["date", "dateObj"] {
            let raw = try RainAirFixture.mutated("inputs/vc-newyork.json") { root in
                root["shortest"] = .array(["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"].enumerated().map { index, text in
                    RainAirFixture.object([(key, .string(text)), ("precProb", .number(Double(10 + 80 * index)))])
                })
                root["hourly"] = .array([])
            }
            let intervals = try #require(try RainAirFixture.project(raw, fetchedAt: RainAirFixture.iso("2026-11-01T05:00:00Z")).rain?.intervals)
            #expect(intervals.map(\.start) == [RainAirFixture.iso("2026-11-01T05:30:00Z"), RainAirFixture.iso("2026-11-01T06:30:00Z")], "\(key)")
            #expect(intervals.allSatisfy { $0.localHour == 1 && $0.localMinute == 30 }, "\(key)")
            #expect(intervals.map(\.probability) == [.known(10), .known(90)], "\(key)")
            #expect(Set(intervals.map(\.id)).count == 2, "\(key)")
        }

        #expect(WatchSnapshotProjector.parseOffsetDateTime("2026-11-01T05:30:00.250Z") == RainAirFixture.iso("2026-11-01T05:30:00Z").addingTimeInterval(0.25))
        #expect(WatchSnapshotProjector.parseOffsetDateTime("2026-11-01T01:30:00.123456789-04:00") != nil)
        #expect(WatchSnapshotProjector.parseOffsetDateTime("2026-11-01T24:00:00.000Z") == RainAirFixture.iso("2026-11-02T00:00:00Z"))
        for text in ["2026-11-01T05:30:00.Z", "2026-11-01T05:30.000Z", "2026-11-01T05:30:00.0000000000Z", "2026-11-01T24:00:00.001Z", "2026-11-01T05:30:00.000Zx"] {
            #expect(WatchSnapshotProjector.parseOffsetDateTime(text) == nil, "\(text)")
        }
    }

    // MARK: - CODEX-C-7: accepted seconds are kept

    @Test func observationSecondsAreKeptForFreshness() throws {
        let raw = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            try RainAirFixture.mutateVcAirLast(&root) { last in
                last["dataTime"] = .string("2026-11-07 15:04:59")
            }
        }
        let snapshot = try RainAirFixture.project(raw, fetchedAt: londonFetch)
        #expect(snapshot.air?.pm25?.observedAt == london(7, 15, 4, 59))
        #expect(WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: london(7, 18, 4, 1)).freshness == .dated)
        #expect(WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: london(7, 18, 5, 0)).freshness == .expired)

        // Row times keep their seconds too.
        let rows = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            try RainAirFixture.setRow(&root, "shortest", 0, "dateObj", .string("2026.11.08 01:00:30"))
            try RainAirFixture.setRow(&root, "shortest", 0, "time", .number(1))
        }
        let first = try #require(try RainAirFixture.project(rows, fetchedAt: seoulFetch).rain?.intervals.first { $0.cadence == .hourly })
        #expect(first.start == kstTime(1, 0, 30))
    }

    // MARK: - CODEX-C-10: no epoch can trap an identifier

    @Test func unsupportedEpochsDropTheRowAndIdentifiersNeverTrap() throws {
        let epochs: [(String, Double)] = [
            ("forecastAtMs", 1e30), ("datetimeEpoch", 1e25), ("datetimeEpoch", -1_000), ("datetimeEpoch", 0),
            ("forecastAtMs", 0), ("forecastAtMs", -1), ("datetimeEpoch", 4_102_444_801), ("datetimeEpoch", 946_684_799),
        ]
        for (key, value) in epochs {
            let raw = try RainAirFixture.mutated("inputs/vc-london.json") { root in
                root["shortest"] = .array([
                    RainAirFixture.object([(key, .number(value)), ("dateObj", .string("2026.11.07 16:00")), ("precProb", .number(50))]),
                ])
                root["hourly"] = .array([])
            }
            let snapshot = try RainAirFixture.project(raw, fetchedAt: londonFetch)
            #expect(snapshot.rain?.intervals.isEmpty ?? true, "\(key)=\(value)")
        }

        let dates = [
            Date(timeIntervalSince1970: 1e30), Date(timeIntervalSince1970: -1e30), Date(timeIntervalSince1970: .infinity),
            Date(timeIntervalSince1970: -.infinity), Date(timeIntervalSince1970: .nan), .distantFuture, .distantPast,
        ]
        for date in dates {
            _ = WatchRainInterval.identifier(start: date, cadence: .hourly)
            _ = WatchRainInterval(start: date, cadence: .threeHour, hasExplicitIntervalBounds: true, probability: .known(1), issuedAt: nil, timeZone: kst)
        }
        #expect(WatchRainInterval.epochKey(Date(timeIntervalSince1970: 1e30)) == .max)
        #expect(WatchRainInterval.epochKey(Date(timeIntervalSince1970: -1e30)) == .min)
        #expect(WatchRainInterval.epochKey(Date(timeIntervalSince1970: .nan)) == 0)
        #expect(WatchRainInterval.epochKey(Date(timeIntervalSince1970: 1_792_886_400.9)) == 1_792_886_400)

        // A far-future gap end still formats without trapping.
        let far = WatchRainInterval(start: Date(timeIntervalSince1970: 1e30), cadence: .hourly, hasExplicitIntervalBounds: true,
                                    probability: .known(10), issuedAt: seoulFetch, timeZone: kst)
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: seoulFetch,
            rain: WatchRainForecast(intervals: [far], issuedAt: seoulFetch, hasAttributedForecastCycle: true)
        )
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch).status == .outOfCoverage)
    }
}

private final class Round3Counter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    func next() -> Int { lock.withLock { value += 1; return value } }
}

private final class Round3Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date
    init(_ start: Date) { current = start }
    var now: Date {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }
}
