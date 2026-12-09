import Foundation
import Testing
import TWModel
@testable import TWWatch

/// Slice C (#3338) Round-5 review regressions (CODEX-C-12, C-13).
struct WatchRainAirRound5RegressionTests {
    private let seoulFetch = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)

    private func kstTime(_ hour: Int, _ minute: Int = 0, _ second: Int = 0, day: Int = 8) -> Date {
        WatchTestCorpus.kstDate(year: 2026, month: 11, day: day, hour: hour, minute: minute, second: second)
    }

    private func isNumber(_ value: JSONValue?, _ expected: Double) -> Bool {
        if case .number(let number)? = value { return number.double == expected }
        return false
    }

    /// kma-seoul with the 03-06 coarse row at 30% from the 2026-11-07 23:00 cycle and, when
    /// `includeFine`, the 03, 04 and 05 fine rows at 70% from the older 13:00 cycle (else removed).
    private func mixedCycleSeoul(includeFine: Bool) throws -> WatchWeatherSnapshot {
        let raw = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            let short = try #require(root["short"]?.arrayValue)
            let coarseIndex = try #require(short.firstIndex { $0["date"]?.stringValue == "20261108" && isNumber($0["time"], 3) })
            try RainAirFixture.setRow(&root, "short", coarseIndex, "pop", .number(30))
            try RainAirFixture.setRow(&root, "short", coarseIndex, "pubDate", .string("202611072300"))

            let hours: Set<String> = ["0300", "0400", "0500"]
            var fine = try #require(root["shortest"]?.arrayValue)
            if includeFine {
                fine = fine.map { row in
                    guard var object = row.objectValue, hours.contains(object["time"]?.stringValue ?? "") else { return row }
                    object["pop"] = .number(70)
                    object["pubDate"] = .string("202611071300")
                    return .object(object)
                }
            } else {
                fine = fine.filter { !hours.contains($0["time"]?.stringValue ?? "") }
            }
            root["shortest"] = .array(fine)
        }
        return try RainAirFixture.project(raw, fetchedAt: kstTime(0, 15))
    }

    // MARK: - CODEX-C-12: a coarse row hidden under a lapsed fine cycle shows again

    @Test func coarseRowUnderFineRowsOfALapsedCycleTakesOverWhenThatCycleLapses() throws {
        let snapshot = try mixedCycleSeoul(includeFine: true)
        let control = try mixedCycleSeoul(includeFine: false)
        let coarseID = WatchRainInterval.identifier(start: kstTime(3), cadence: .threeHour)
        let fineID = WatchRainInterval.identifier(start: kstTime(3), cadence: .hourly)

        // The snapshot keeps the hidden coarse row with its own coverage.
        let rawCoarse = try #require(snapshot.rain?.intervals.first { $0.id == coarseID })
        #expect(rawCoarse.coverageStart == kstTime(3) && rawCoarse.coverageEnd == kstTime(6))
        #expect(rawCoarse.issuedAt == kstTime(23, day: 7))

        for persisted in [false, true] {
            // 00:30: the 13:00 fine rows are still reusable and hide the coarse row.
            let early = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(0, 30), fromPersistedCache: persisted)
            #expect(early.status == .normal)
            #expect(early.highlightedIntervalID == fineID)
            #expect(early.rectangularPrimary == "03–04시 · 강수 70%")
            #expect(early.issueTimeText == "13시 발표")
            #expect(!early.slots.contains { $0.intervalID == coarseID })
            #expect(early.detailIssueTimeText == "13시 발표 · 23시 발표")
            #expect(early.slots.first { $0.intervalID == fineID }?.issueText == "13시 발표")
            // 01:00:00 the 00-03 row's open hour (00-01) ends; 01:00:01 the 13:00 fine cycle lapses.
            let zeroToThree = WatchRainInterval.identifier(start: kstTime(0), cadence: .threeHour)
            #expect(early.slots.first?.intervalID == zeroToThree)
            #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: kstTime(0, 30), fromPersistedCache: persisted) == kstTime(1))
            let atOne = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(1), fromPersistedCache: persisted)
            #expect(!atOne.slots.contains { $0.intervalID == zeroToThree })
            #expect(atOne.highlightedIntervalID == fineID)
            #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: kstTime(1), fromPersistedCache: persisted) == kstTime(1, 0, 1))

            // From 01:00:01 the fine cycle has lapsed; the 23:00 coarse row covers 03-06 again.
            for now in [kstTime(1, 0, 1), kstTime(2)] {
                let later = WatchRainFormatter.format(snapshot: snapshot, now: now, fromPersistedCache: persisted)
                #expect(later.status == .normal)
                #expect(later.highlightedIntervalID == coarseID)
                #expect(later.rectangularPrimary == "03–06시 · 강수 30%")
                #expect(later.issueTimeText == "23시 발표")
                #expect(later.detailIssueTimeText == "23시 발표")
                #expect(!later.slots.contains { $0.intervalID == fineID })
                #expect(later == WatchRainFormatter.format(snapshot: control, now: now, fromPersistedCache: persisted))
            }
            expectPlannedRainEntriesMatchFormat("mixed-cycle-overlap", snapshot: snapshot, start: kstTime(0, 30), fromPersistedCache: persisted)
        }
    }

    @Test func overlappingRowsOfLapsedCyclesNeedARefresh() {
        let kst = TimeZone(identifier: "Asia/Seoul")!
        let fine = WatchRainInterval(
            start: kstTime(3),
            cadence: .hourly,
            hasExplicitIntervalBounds: true,
            probability: .known(70),
            issuedAt: kstTime(13, day: 7),
            timeZone: kst
        )
        let coarse = WatchRainInterval(
            start: kstTime(3),
            cadence: .threeHour,
            hasExplicitIntervalBounds: true,
            probability: .known(30),
            issuedAt: kstTime(12, day: 7),
            timeZone: kst
        )
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: kstTime(0, 15),
            rain: WatchRainForecast(intervals: [fine, coarse], issuedAt: kstTime(12, day: 7), hasAttributedForecastCycle: true)
        )
        // 00:30: only the coarse cycle (12:00) has lapsed; the fine row hides nothing reusable.
        let early = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(0, 30))
        #expect(early.slots.compactMap(\.intervalID) == [fine.id])
        #expect(early.slots.last?.timeLabel == "04시 이후")
        // 02:00: both lapsed and the window overlaps them: 갱신 필요, not 범위 밖.
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: kstTime(2)).status == .expired)
    }

    // MARK: - CODEX-C-13: F2 never borrows another row's issue time

    @Test func highlightedRowWithoutIssueTimeNeverBorrowsOneAndW2SaysSomeAreUnknown() throws {
        let raw = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            root["shortestPubDate"] = nil
            let fine = try #require(root["shortest"]?.arrayValue)
            let index = try #require(fine.firstIndex { $0["time"]?.stringValue == "0400" })
            try RainAirFixture.setRow(&root, "shortest", index, "pop", .number(90))
            try RainAirFixture.setRow(&root, "shortest", index, "pubDate", nil)
        }
        let snapshot = try RainAirFixture.project(raw, fetchedAt: seoulFetch)
        let fourID = WatchRainInterval.identifier(start: kstTime(4), cadence: .hourly)
        #expect(snapshot.rain?.intervals.first { $0.id == fourID }?.issuedAt == nil)

        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch)
        let place = presentation.placeName
        #expect(presentation.status == .normal)
        #expect(presentation.highlightedIntervalID == fourID)
        #expect(presentation.rectangularPrimary == "04–05시 · 강수 90%")
        #expect(presentation.issueTimeText == nil)
        #expect(presentation.rectangularSecondary == place)
        #expect(presentation.voiceOverText == "\(place), 강수 확률, 4시부터 5시까지 90퍼센트, 발표 시각 미상.")
        for text in [presentation.rectangularPrimary, presentation.rectangularSecondary ?? "", presentation.voiceOverText] {
            #expect(!text.contains("23시 발표"), "\(text)")
        }

        // W2 states the mix and each row's own issue time.
        #expect(presentation.detailIssueTimeText == "일부 발표 시각 미상 · 23시 발표")
        #expect(presentation.detailVoiceOverText.hasPrefix("\(place), 시간별 강수, 일부 발표 시각 미상, 23시 발표, "))
        let four = try #require(presentation.slots.first { $0.intervalID == fourID })
        #expect(four.issueText == "발표 시각 미상")
        #expect(four.voiceOverText == "4시부터 5시까지, 강수 확률 90퍼센트, 발표 시각 미상")
        let others = presentation.slots.filter { $0.intervalID != nil && $0.intervalID != fourID }
        #expect(!others.isEmpty)
        #expect(others.allSatisfy { $0.issueText == "23시 발표" && $0.voiceOverText.hasSuffix(", 23시 발표") })

        // Read back from storage, the unattributed row cannot be reused; the 03-06 coarse row of the
        // 23:00 cycle covers its hour and every listed row shares one issue time again.
        let stored = WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch, fromPersistedCache: true)
        #expect(!stored.slots.contains { $0.intervalID == fourID })
        #expect(stored.slots.contains { $0.intervalID == WatchRainInterval.identifier(start: kstTime(3), cadence: .threeHour) })
        #expect(stored.detailIssueTimeText == "23시 발표")
        #expect(stored.slots.allSatisfy { $0.issueText == nil })
        expectPlannedRainEntriesMatchFormat("unattributed-fine-row", snapshot: snapshot, start: seoulFetch)
    }

    @Test func w2ListsEveryDistinctIssueTimeOldestFirst() {
        let kst = TimeZone(identifier: "Asia/Seoul")!
        func row(_ hour: Int, _ issued: Date) -> WatchRainInterval {
            WatchRainInterval(start: kstTime(hour), cadence: .hourly, hasExplicitIntervalBounds: true, probability: .known(10 * hour), issuedAt: issued, timeZone: kst)
        }
        let snapshot = RainAirFixture.baseSnapshot(
            fetchedAt: kstTime(0, 15),
            rain: WatchRainForecast(
                intervals: [row(1, kstTime(23, day: 7)), row(2, kstTime(13, day: 7)), row(3, kstTime(23, day: 7))],
                issuedAt: kstTime(13, day: 7),
                hasAttributedForecastCycle: true
            )
        )
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: kstTime(0, 30))
        #expect(presentation.detailIssueTimeText == "13시 발표 · 23시 발표")
        #expect(presentation.detailVoiceOverText.contains("시간별 강수, 13시 발표, 23시 발표, "))
        #expect(presentation.issueTimeText == "23시 발표")   // the named 03-04 row's own
        #expect(presentation.slots.compactMap(\.issueText) == ["23시 발표", "13시 발표", "23시 발표"])
    }
}
