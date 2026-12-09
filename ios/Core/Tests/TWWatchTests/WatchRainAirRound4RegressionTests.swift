import Foundation
import Testing
import TWModel
@testable import TWWatch

/// Slice C (#3338) Round-4 review regressions (CODEX-C-1, C-11, C-12).
struct WatchRainAirRound4RegressionTests {
    private let seoulFetch = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
    private let kst = TimeZone(identifier: "Asia/Seoul")!
    private let londonZone = TimeZone(identifier: "Europe/London")!

    private func london(_ day: Int, _ hour: Int, _ minute: Int = 0, _ second: Int = 0) -> Date {
        RainAirFixture.zoned("Europe/London", 2026, 11, day, hour, minute).addingTimeInterval(TimeInterval(second))
    }

    private func kstTime(_ hour: Int, _ minute: Int = 0, _ second: Int = 0, day: Int = 8) -> Date {
        WatchTestCorpus.kstDate(year: 2026, month: 11, day: day, hour: hour, minute: minute, second: second)
    }

    /// vc-london with the 2026-11-08 00:00 slot (aggregating 22-01) raised to 99%.
    private func londonMidnightProbe(fetchedAt: Date) throws -> WatchWeatherSnapshot {
        let raw = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            let rows = try #require(root["hourly"]?.arrayValue)
            let index = try #require(rows.firstIndex { $0["dateObj"]?.stringValue == "2026.11.08 00:00" })
            try RainAirFixture.setRow(&root, "hourly", index, "pop", .number(99))
            try RainAirFixture.setRow(&root, "hourly", index, "precProb", .number(99))
        }
        return try RainAirFixture.project(raw, fetchedAt: fetchedAt)
    }

    /// A VC slot at 00:00 aggregating 22:00-01:00, alone in the forecast.
    private func straddlingOnly(fetchedAt: Date) -> (WatchWeatherSnapshot, WatchRainInterval) {
        let slot = WatchRainInterval(
            start: london(7, 22),
            end: london(8, 1),
            displayTime: london(8, 0),
            cadence: .threeHour,
            hasExplicitIntervalBounds: false,
            probability: .known(99),
            issuedAt: nil,
            timeZone: londonZone
        )
        let snapshot = RainAirFixture.baseSnapshot(
            source: .vc,
            timeZoneID: "Europe/London",
            fetchedAt: fetchedAt,
            name: "런던",
            rain: WatchRainForecast(intervals: [slot], issuedAt: nil, hasAttributedForecastCycle: false)
        )
        return (snapshot, slot)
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

    private func kmaSnapshot(_ intervals: [WatchRainInterval]) -> WatchWeatherSnapshot {
        RainAirFixture.baseSnapshot(
            fetchedAt: seoulFetch,
            rain: WatchRainForecast(
                intervals: intervals,
                issuedAt: intervals.compactMap(\.issuedAt).min(),
                hasAttributedForecastCycle: true
            )
        )
    }

    // MARK: - CODEX-C-1 (a): F2 says an aggregated VC value is an aggregate

    @Test func f2NamingAnAggregatedVcSlotSaysSoInTextAndVoiceOver() throws {
        let fetched = london(7, 17, 30)
        let snapshot = try londonMidnightProbe(fetchedAt: fetched)
        let midnightID = try #require(snapshot.rain?.intervals.first { $0.displayTime == london(8, 0) && $0.cadence == .threeHour }?.id)

        let switched = WatchRainFormatter.format(snapshot: snapshot, now: london(7, 18, 0, 1))
        #expect(switched.highlightedIntervalID == midnightID)
        let place = switched.placeName
        #expect(switched.rectangularPrimary == "내일 00시 집계 · 강수 99%")
        #expect(switched.rectangularSecondary == "\(place) · 22–내일 01시 집계")
        #expect(switched.voiceOverText == "\(place), 강수 확률, 내일 0시, 22시부터 내일 1시까지 집계, 99퍼센트, 발표 시각 미상.")

        // A fine (unaggregated) VC row keeps the plain wording.
        let early = WatchRainFormatter.format(snapshot: snapshot, now: fetched)
        #expect(early.highlightedIntervalID != midnightID)
        #expect(!early.rectangularPrimary.contains("집계"))
        #expect(!early.voiceOverText.contains("집계"))
        #expect(early.rectangularSecondary == place)
    }

    @Test func aggregationWordingNeverAppliesToBoundedKmaRows() throws {
        let raw = try RainAirFixture.raw("inputs/kma-seoul-imperial.json")
        let snapshot = try RainAirFixture.project(raw, fetchedAt: seoulFetch)
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(2))
        #expect(presentation.status == .normal)
        #expect(presentation.highlightedIntervalID != nil)
        #expect(!RainAirFixture.allTexts(presentation).contains { $0.contains("집계") })
    }

    // MARK: - CODEX-C-1 (b): W2 keeps rows when only straddling VC slots overlap the window

    @Test func straddlingOnlyWindowKeepsW2RowsWhileF2PointsToTheDetail() throws {
        // Window 16:30-22:30: only the 22-01 aggregate reaches into it; its own time (00) does not.
        let (snapshot, slot) = straddlingOnly(fetchedAt: london(7, 16, 30))
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: london(7, 16, 30))
        #expect(presentation.status == .normal)
        #expect(presentation.highlightedIntervalID == nil)
        #expect(!presentation.slots.isEmpty)
        let row = try #require(presentation.slots.first { $0.intervalID == slot.id })
        #expect(row.timeLabel == "내일 00시")
        #expect(row.aggregationText == "22–내일 01시 집계")
        #expect(row.valueText == "99%")
        #expect(!row.isHighlighted)
        #expect(row.isFocused)
        #expect(presentation.slots.filter(\.isFocused).count == 1)
        #expect(presentation.slots.map(\.timeLabel) == ["지금–22시", "내일 00시"])
        #expect(presentation.focusedSlotID == slot.id)
        #expect(presentation.route == .rain(placeID: "current", intervalID: slot.id))

        // F2 never headlines the out-of-window time or its value.
        #expect(presentation.rectangularPrimary == "6시간 경계 집계 · 상세 확인")
        #expect(presentation.rectangularSecondary == "런던")
        #expect(presentation.voiceOverText == "런던, 다음 6시간 경계에 걸친 강수 집계 구간 있음, 상세 확인, 발표 시각 미상.")
        for text in [presentation.rectangularPrimary, presentation.rectangularSecondary ?? "", presentation.voiceOverText] {
            #expect(!text.contains("00시") && !text.contains("0시,") && !text.contains("99"), "\(text)")
        }
        // The detail still speaks the listed row.
        #expect(presentation.detailVoiceOverText.contains("내일 0시, 22시부터 내일 1시까지 집계, 강수 확률 99퍼센트"))

        // A routed focus on a listed slot is kept; a stale one falls back to the first row.
        let gapID = try #require(presentation.slots.first?.id)
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: london(7, 16, 30), focusedIntervalID: gapID).focusedSlotID == gapID)
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: london(7, 16, 30), focusedIntervalID: "gone").focusedSlotID == slot.id)
    }

    @Test func straddlingOnlyWindowSwitchesF2OneSecondAfterTheSlotTimeEnters() {
        let fetched = london(7, 17, 30)
        let (snapshot, slot) = straddlingOnly(fetchedAt: fetched)
        let before = WatchRainFormatter.format(snapshot: snapshot, now: fetched)
        #expect(before.status == .normal)
        #expect(before.highlightedIntervalID == nil)
        #expect(before.rectangularPrimary == "6시간 경계 집계 · 상세 확인")

        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: fetched) == london(7, 18, 0, 1))
        let entered = WatchRainFormatter.format(snapshot: snapshot, now: london(7, 18, 0, 1))
        #expect(entered.highlightedIntervalID == slot.id)
        #expect(entered.rectangularPrimary == "내일 00시 집계 · 강수 99%")
        #expect(entered.rectangularSecondary == "런던 · 22–내일 01시 집계")
        #expect(entered.voiceOverText.contains("22시부터 내일 1시까지 집계"))

        let entries = WatchTimelinePlanner.rainEntries(selection: .currentLocation, snapshot: snapshot, now: fetched, fromPersistedCache: false)
        #expect(entries.first?.presentation?.rectangularPrimary == "6시간 경계 집계 · 상세 확인")
        #expect(entries.first { $0.date == london(7, 18, 0, 1) }?.presentation?.highlightedIntervalID == slot.id)
    }

    @Test func onlyRowsWhollyAheadOfTheWindowAreOutOfCoverage() {
        let fetched = london(7, 15)
        let (snapshot, _) = straddlingOnly(fetchedAt: fetched)
        // Window 15:00-21:00 ends before the slot's hours start at 22:00.
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: fetched)
        #expect(presentation.status == .outOfCoverage)
        #expect(presentation.slots.isEmpty)
        #expect(presentation.rectangularPrimary == "예보 범위 밖")
    }

    @Test func derivedTransitionsHoldForStraddlingAndMixedCycleForecasts() throws {
        let fetched = london(7, 17, 30)
        expectPlannedRainEntriesMatchFormat("straddling-only", snapshot: straddlingOnly(fetchedAt: fetched).0, start: fetched)
        expectPlannedRainEntriesMatchFormat("straddling-only-early", snapshot: straddlingOnly(fetchedAt: london(7, 16, 30)).0, start: london(7, 16, 30))
        let mixed = kmaSnapshot([
            kmaHourly(2, probability: 90, issuedAt: kstTime(13, day: 7)),
            kmaHourly(3, probability: 30, issuedAt: kstTime(0)),
            kmaHourly(4, probability: 40, issuedAt: kstTime(0)),
        ])
        for persisted in [false, true] {
            expectPlannedRainEntriesMatchFormat("mixed-cycles", snapshot: mixed, start: kstTime(0, 30), fromPersistedCache: persisted)
        }
        let stalePast = try RainAirFixture.project(
            RainAirFixture.mutated("inputs/kma-seoul-imperial.json") { root in
                try RainAirFixture.setRow(&root, "short", 0, "pubDate", .string("202611052300"))
            },
            fetchedAt: seoulFetch
        )
        expectPlannedRainEntriesMatchFormat("kma-imperial-stale-past-row", snapshot: stalePast, start: kstTime(2))
    }

    // MARK: - CODEX-C-11: deduplication and identifiers share whole-second precision

    @Test func rowsWithinOneSecondCollapseToOneUniquelyIdentifiedSlot() throws {
        for key in ["date", "dateObj"] {
            let raw = try RainAirFixture.mutated("inputs/vc-newyork.json") { root in
                root["shortest"] = .array([
                    RainAirFixture.object([(key, .string("2026-11-07T17:30:00.125Z")), ("precProb", .number(20))]),
                    RainAirFixture.object([(key, .string("2026-11-07T17:30:00.875Z")), ("precProb", .number(80))]),
                    RainAirFixture.object([(key, .string("2026-11-07T18:30:00.000Z")), ("precProb", .number(40))]),
                ])
                root["hourly"] = .array([])
            }
            let fetched = RainAirFixture.iso("2026-11-07T17:00:00Z")
            let snapshot = try RainAirFixture.project(raw, fetchedAt: fetched)
            let intervals = try #require(snapshot.rain?.intervals)
            #expect(intervals.map(\.start) == [RainAirFixture.iso("2026-11-07T17:30:00Z"), RainAirFixture.iso("2026-11-07T18:30:00Z")], "\(key)")
            #expect(intervals.map(\.probability) == [.known(20), .known(40)], "\(key)")
            #expect(Set(intervals.map(\.id)).count == intervals.count, "\(key)")
            #expect(intervals.allSatisfy { $0.start == $0.displayTime && $0.start.timeIntervalSince1970.rounded(.down) == $0.start.timeIntervalSince1970 }, "\(key)")

            for focus in [nil] + intervals.map(\.id) {
                let presentation = WatchRainFormatter.format(snapshot: snapshot, now: fetched, focusedIntervalID: focus)
                let intervalSlots = presentation.slots.filter { $0.intervalID != nil }
                #expect(Set(intervalSlots.compactMap(\.intervalID)).count == intervalSlots.count, "\(key)")
                #expect(Set(presentation.slots.map(\.id)).count == presentation.slots.count, "\(key)")
                #expect(presentation.slots.filter(\.isFocused).count == 1, "\(key)")
                #expect(presentation.slots.filter(\.isHighlighted).count == 1, "\(key)")
            }
        }
    }

    // MARK: - CODEX-C-12: each row is judged by its own forecast cycle

    @Test func endedRowFromAnOlderCycleNeverExpiresTheCurrentForecast() throws {
        let baseline = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul-imperial.json"), fetchedAt: seoulFetch)
        let raw = try RainAirFixture.mutated("inputs/kma-seoul-imperial.json") { root in
            let rows = try #require(root["short"]?.arrayValue)
            #expect(rows[0]["date"]?.stringValue == "20261105")
            try RainAirFixture.setRow(&root, "short", 0, "pubDate", .string("202611052300"))
        }
        let snapshot = try RainAirFixture.project(raw, fetchedAt: seoulFetch)
        let rain = try #require(snapshot.rain)
        #expect(rain.hasAttributedForecastCycle)
        #expect(rain.issuedAt == kstTime(23, day: 7))
        #expect(rain.intervals.contains { $0.issuedAt == kstTime(23, day: 5) })

        let now = kstTime(2)
        for persisted in [false, true] {
            let presentation = WatchRainFormatter.format(snapshot: snapshot, now: now, fromPersistedCache: persisted)
            #expect(presentation.status == .normal)
            #expect(presentation == WatchRainFormatter.format(snapshot: baseline, now: now, fromPersistedCache: persisted))
            let fine = presentation.slots.filter { $0.cadence == .hourly }
            #expect(fine.count == 5)
            // Issue times come from the current cycles (2026-11-08 00:00 fine, 2026-11-07 23:00 coarse).
            #expect(["00시 발표", "23시 발표"].contains(presentation.issueTimeText ?? ""))
            #expect(
                WatchRainFormatter.nextTransition(snapshot: snapshot, now: now, fromPersistedCache: persisted)
                    == WatchRainFormatter.nextTransition(snapshot: baseline, now: now, fromPersistedCache: persisted)
            )
        }
    }

    @Test func expiredCycleRowsLeaveTheWindowWhileCurrentCycleRowsStay() {
        let stale = kstTime(13, day: 7)      // reusable until 2026-11-08 01:00:00
        let current = kstTime(0)
        let snapshot = kmaSnapshot([
            kmaHourly(2, probability: 90, issuedAt: stale),
            kmaHourly(3, probability: 30, issuedAt: current),
            kmaHourly(4, probability: 40, issuedAt: current),
        ])
        let staleID = WatchRainInterval.identifier(start: kstTime(2), cadence: .hourly)

        // Before the stale cycle lapses, its row is shown and wins the highlight.
        let early = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(0, 30))
        #expect(early.status == .normal)
        #expect(early.highlightedIntervalID == staleID)
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: kstTime(0, 30)) == kstTime(1, 0, 1))

        // After it lapses, only the stale row leaves; the current cycle stays normal.
        let later = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(1, 0, 1))
        #expect(later.status == .normal)
        #expect(!later.slots.contains { $0.intervalID == staleID })
        #expect(later.slots.compactMap(\.intervalID) == [
            WatchRainInterval.identifier(start: kstTime(3), cadence: .hourly),
            WatchRainInterval.identifier(start: kstTime(4), cadence: .hourly),
        ])
        #expect(later.slots.first?.timeLabel == "지금–03시")
        #expect(later.slots.first?.kind == .outOfCoverage)
        #expect(later.rectangularPrimary == "04–05시 · 강수 40%")
        #expect(later.issueTimeText == "00시 발표")
        #expect(!RainAirFixture.allTexts(later).contains { $0.contains("13시 발표") })
    }

    @Test func windowCoveredOnlyByExpiredCycleRowsNeedsARefreshEvenWithLaterRows() {
        let snapshot = kmaSnapshot([
            kmaHourly(2, probability: 90, issuedAt: kstTime(13, day: 7)),
            kmaHourly(9, probability: 10, issuedAt: kstTime(0)),
        ])
        // Window 02:00-08:00 holds only the lapsed 02 row; the valid 09 row lies past it.
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(2))
        #expect(presentation.status == .expired)
        #expect(presentation.rectangularPrimary == "갱신 필요")

        // Once the lapsed row has ended, the valid later row is simply ahead of the window, then enters it.
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: kstTime(2)) == kstTime(3))
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: kstTime(3)).status == .outOfCoverage)
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: kstTime(3)) == kstTime(3, 0, 1))
        let afterEnd = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(3, 0, 1))
        #expect(afterEnd.status == .normal)
        #expect(afterEnd.highlightedIntervalID == WatchRainInterval.identifier(start: kstTime(9), cadence: .hourly))
        expectPlannedRainEntriesMatchFormat("lapsed-window-row", snapshot: snapshot, start: kstTime(2), minimumEntries: 3)

        // With nothing reusable left, nothing changes again.
        let allLapsed = kmaSnapshot([kmaHourly(2, probability: 90, issuedAt: kstTime(13, day: 7))])
        #expect(WatchRainFormatter.format(snapshot: allLapsed, now: kstTime(2)).status == .expired)
        #expect(WatchRainFormatter.nextTransition(snapshot: allLapsed, now: kstTime(2)) == nil)
    }
}
