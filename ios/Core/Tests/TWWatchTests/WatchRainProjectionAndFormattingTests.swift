import Foundation
import Testing
import TWModel
@testable import TWWatch

/// Slice C (#3338) F2/W2 rain projection and formatting.
struct WatchRainProjectionAndFormattingTests {
    private let seoulFetch = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
    private let londonFetch = RainAirFixture.iso("2026-11-07T15:41:38Z")
    private let newYorkFetch = RainAirFixture.iso("2026-11-07T15:42:34Z")

    // MARK: - KMA

    @Test func kmaSeoulKeepsShortestRowsThenThreeHourRowsWithAttributedCycle() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul.json"), fetchedAt: seoulFetch)
        let rain = try #require(snapshot.rain)
        let intervals = rain.intervals

        let fine = intervals.filter { $0.cadence == .hourly }
        #expect(fine.count == 5)
        #expect(fine.map(\.start) == (1...5).map { WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: $0, minute: 0) })
        #expect(fine.map(\.probability) == [.known(0), .known(20), .known(30), .known(30), .known(30)])
        #expect(fine.allSatisfy { $0.end == $0.start.addingTimeInterval(3_600) && $0.hasExplicitIntervalBounds })
        #expect(fine[0].civilDate == "2026-11-08")
        #expect(fine[0].localHour == 1)

        // The snapshot keeps every row with its own full coverage; overlaps resolve at display time.
        func kst(_ hour: Int) -> Date { WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: hour, minute: 0) }
        #expect(intervals.allSatisfy { $0.coverageStart == $0.start && $0.coverageEnd == $0.end })
        #expect(intervals.contains { $0.cadence == .threeHour && $0.start == kst(3) })
        // Resolved, coarse rows supply only what the fine rows (01-06) leave open; 03-06 is fully covered.
        let coarse = WatchSnapshotProjector.resolveOverlaps(intervals).filter { $0.cadence == .threeHour }
        #expect(!coarse.contains { $0.start == kst(3) })
        let beforeFine = try #require(coarse.first { $0.start == kst(0) })
        #expect(beforeFine.coverageStart == kst(0))
        #expect(beforeFine.coverageEnd == kst(1))
        #expect(beforeFine.end == kst(3))
        let afterFine = try #require(coarse.first { $0.start == kst(6) })
        #expect(afterFine.end == kst(9))
        #expect(afterFine.coverageStart == kst(6))
        #expect(afterFine.coverageEnd == kst(9))
        #expect(afterFine.probability == .known(30))
        #expect(afterFine.hasExplicitIntervalBounds)
        #expect(zip(intervals, intervals.dropFirst()).allSatisfy { $0.coverageStart <= $1.coverageStart })
        #expect(Set(intervals.map(\.id)).count == intervals.count)

        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 23, minute: 0)
        #expect(rain.issuedAt == issued)
        #expect(rain.hasAttributedForecastCycle)
        #expect(fine.allSatisfy { $0.issuedAt == issued })
    }

    @Test func kmaSeoulF2AndW2ShowIntervalsIssueTimeAndHighlightHighestProbability() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul.json"), fetchedAt: seoulFetch)
        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch)

        #expect(presentation.status == .normal)
        // The 00-03 row fills 00:45-01:00 before the first fine row.
        #expect(presentation.slots.map(\.timeLabel) == ["00–03시", "01–02시", "02–03시", "03–04시", "04–05시", "05–06시", "06–09시"])
        #expect(presentation.slots.map(\.valueText) == ["0%", "0%", "20%", "30%", "30%", "30%", "30%"])
        #expect(presentation.slots.map(\.kind) == [.known(0), .known(0), .known(20), .known(30), .known(30), .known(30), .known(30)])

        let highlightStart = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 3, minute: 0)
        let expectedID = WatchRainInterval.identifier(start: highlightStart, cadence: .hourly)
        #expect(presentation.highlightedIntervalID == expectedID)
        #expect(presentation.slots.filter(\.isHighlighted).map(\.intervalID) == [expectedID])
        #expect(presentation.rectangularPrimary == "03–04시 · 강수 30%")
        #expect(presentation.rectangularSecondary == "회현동 · 23시 발표")
        #expect(presentation.issueTimeText == "23시 발표")
        #expect(presentation.detailIssueTimeText == "23시 발표")
        #expect(presentation.route == WatchRoute.rain(placeID: "current", intervalID: expectedID))
        #expect(presentation.voiceOverText == "회현동, 강수 확률, 3시부터 4시까지 30퍼센트, 23시 발표.")
        #expect(presentation.slots[1].voiceOverText == "1시부터 2시까지, 강수 확률 0퍼센트")
        #expect(presentation.slots.allSatisfy { $0.aggregationText == nil })

        // Onset-free wording: no slot or label promises when rain starts.
        for text in RainAirFixture.allTexts(presentation) {
            #expect(!text.contains("시작"))
        }
    }

    @Test func kmaCycleExpiresTwelveHoursAfterIssueAndAllEndedRowsNeedRefresh() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul.json"), fetchedAt: seoulFetch)
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 23, minute: 0)

        let justValid = WatchRainFormatter.format(snapshot: snapshot, now: issued.addingTimeInterval(12 * 3_600))
        #expect(justValid.status == .normal)

        let expired = WatchRainFormatter.format(snapshot: snapshot, now: issued.addingTimeInterval(12 * 3_600 + 1))
        #expect(expired.status == .expired)
        #expect(expired.rectangularPrimary == "갱신 필요")
        #expect(expired.slots.isEmpty)
        #expect(expired.highlightedIntervalID == nil)
        #expect(expired.voiceOverText == "회현동, 강수 예보 만료, 갱신 필요.")
        #expect(expired.route == WatchRoute.rain(placeID: "current", intervalID: nil))

        // All rows ended while the attributed cycle is still recent -> 갱신 필요, never dry.
        let now = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 0)
        let interval = WatchRainInterval(
            start: now.addingTimeInterval(-7_200),
            cadence: .hourly,
            hasExplicitIntervalBounds: true,
            probability: .known(60),
            issuedAt: now.addingTimeInterval(-3 * 3_600),
            timeZone: TimeZone(identifier: "Asia/Seoul")!
        )
        let ended = RainAirFixture.baseSnapshot(
            fetchedAt: now.addingTimeInterval(-3 * 3_600),
            rain: WatchRainForecast(intervals: [interval], issuedAt: interval.issuedAt, hasAttributedForecastCycle: true)
        )
        let endedPresentation = WatchRainFormatter.format(snapshot: ended, now: now)
        #expect(endedPresentation.status == .expired)
        #expect(endedPresentation.rectangularPrimary == "갱신 필요")
    }

    @Test func invalidProbabilitiesBecomeUnavailableAndNeverZero() throws {
        let raw = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            try RainAirFixture.setRow(&root, "shortest", 0, "pop", nil)
            try RainAirFixture.setRow(&root, "shortest", 0, "rn1", .number(5))
            try RainAirFixture.setRow(&root, "shortest", 1, "pop", .null)
            try RainAirFixture.setRow(&root, "shortest", 2, "pop", .number(-1))
            try RainAirFixture.setRow(&root, "shortest", 3, "pop", .number(-100))
            try RainAirFixture.setRow(&root, "shortest", 4, "pop", .number(101))
            let shortRows = try #require(root["short"]?.arrayValue)
            let sixAM = try #require(shortRows.firstIndex { $0["date"]?.stringValue == "20261108" && $0["time"]?.numberValue?.double == 6 })
            let nineAM = try #require(shortRows.firstIndex { $0["date"]?.stringValue == "20261108" && $0["time"]?.numberValue?.double == 9 })
            let noon = try #require(shortRows.firstIndex { $0["date"]?.stringValue == "20261108" && $0["time"]?.numberValue?.double == 12 })
            let midnight = try #require(shortRows.firstIndex { $0["date"]?.stringValue == "20261107" && $0["time"]?.numberValue?.double == 24 })
            try RainAirFixture.setRow(&root, "short", midnight, "pop", .string(""))
            try RainAirFixture.setRow(&root, "short", sixAM, "pop", .string("30"))
            try RainAirFixture.setRow(&root, "short", nineAM, "pop", .number(JSONNumber(.nan)))
            try RainAirFixture.setRow(&root, "short", noon, "pop", .number(29.6))
        }
        let snapshot = try RainAirFixture.project(raw, fetchedAt: seoulFetch)
        let intervals = try #require(snapshot.rain?.intervals)
        func coarse(_ hour: Int) -> WatchRainInterval? {
            intervals.first { $0.cadence == .threeHour && $0.start == WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: hour, minute: 0) }
        }
        #expect(intervals.filter { $0.cadence == .hourly }.map(\.probability) == Array(repeating: .unavailable, count: 5))
        #expect(coarse(0)?.probability == .unavailable) // "" string
        #expect(coarse(6)?.probability == .unavailable) // "30" string
        #expect(coarse(9)?.probability == .unavailable) // NaN
        #expect(coarse(12)?.probability == .known(30))  // 29.6 rounds

        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch)
        #expect(presentation.status == .normal)
        #expect(presentation.slots.map(\.valueText) == Array(repeating: "자료 없음", count: 7))
        #expect(presentation.slots.allSatisfy { $0.kind == .unavailable })
        #expect(presentation.highlightedIntervalID == coarse(0)?.id)
        #expect(presentation.rectangularPrimary == "00–03시 · 강수 자료 없음")
        #expect(presentation.voiceOverText.contains("강수 확률 자료 없음") || presentation.voiceOverText.contains("자료 없음"))
        #expect(!presentation.slots.contains { $0.valueText == "0%" })
    }

    @Test func emptyResponseShowsNoDataAndNeverDry() throws {
        let emptyArrays = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            root["shortest"] = .array([])
            root["short"] = .array([])
        }
        let emptySnapshot = try RainAirFixture.project(emptyArrays, fetchedAt: seoulFetch)
        #expect(emptySnapshot.rain?.intervals.isEmpty ?? true)

        let removed = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            root["shortest"] = nil
            root["short"] = nil
        }
        let removedSnapshot = try RainAirFixture.project(removed, fetchedAt: seoulFetch)
        let legacy = RainAirFixture.baseSnapshot(fetchedAt: seoulFetch, rain: nil)

        for snapshot in [emptySnapshot, removedSnapshot, legacy] {
            let presentation = WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch)
            #expect(presentation.status == .empty)
            #expect(presentation.rectangularPrimary == "강수 자료 없음")
            #expect(presentation.slots.isEmpty)
            #expect(presentation.highlightedIntervalID == nil)
            for text in RainAirFixture.allTexts(presentation) {
                #expect(!text.contains("0%"))
                #expect(!text.contains("0퍼센트"))
            }
            #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: seoulFetch) == nil)
        }
    }

    // MARK: - VC

    /// CODEX-C-1: the server builds VC `hourly[]` slot H from H-2..H, so the 21:00 row covers 19-22 and
    /// there is no false 19-21 uncovered gap after the 16-18 fine rows.
    @Test func vcLondonCoarseRowsCoverTheirAggregatedHoursUnattributedCycleExpiresAfterOneHour() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/vc-london.json"), fetchedAt: londonFetch)
        let rain = try #require(snapshot.rain)
        #expect(rain.issuedAt == nil)
        #expect(rain.hasAttributedForecastCycle == false)

        let fine = rain.intervals.filter { $0.cadence == .hourly }
        #expect(fine.map(\.start) == [16, 17, 18].map { RainAirFixture.zoned("Europe/London", 2026, 11, 7, $0) })
        #expect(fine.allSatisfy { $0.probability == .known(3) && !$0.hasExplicitIntervalBounds && $0.issuedAt == nil })
        // Resolved, coarse rows ending within fine coverage (the 18:00 slot covers 16-19) are dropped;
        // the snapshot itself keeps them.
        let nine = RainAirFixture.zoned("Europe/London", 2026, 11, 7, 21)
        let eighteen = RainAirFixture.zoned("Europe/London", 2026, 11, 7, 18)
        #expect(rain.intervals.contains { $0.cadence == .threeHour && $0.displayTime == eighteen })
        let resolved = WatchSnapshotProjector.resolveOverlaps(rain.intervals)
        let firstCoarse = try #require(resolved.first { $0.cadence == .threeHour && $0.displayTime == nine })
        #expect(!resolved.contains { $0.cadence == .threeHour && $0.displayTime == eighteen })
        #expect(firstCoarse.displayTime == nine)
        #expect(firstCoarse.start == nine.addingTimeInterval(-2 * 3_600))
        #expect(firstCoarse.end == nine.addingTimeInterval(3_600))
        #expect(firstCoarse.coverageStart == RainAirFixture.zoned("Europe/London", 2026, 11, 7, 19))
        #expect(firstCoarse.localHour == 21)
        #expect(firstCoarse.civilDate == "2026-11-07")
        #expect(firstCoarse.id == WatchRainInterval.identifier(start: nine, cadence: .threeHour))
        #expect(!firstCoarse.hasExplicitIntervalBounds)
        #expect(fine.allSatisfy { $0.displayTime == $0.start && $0.coverageStart == $0.start })

        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: londonFetch)
        #expect(presentation.status == .normal)
        // The 15:00 slot (13-16) fills 15:41-16:00 before the first fine row.
        #expect(presentation.slots.map(\.timeLabel) == ["15시", "16시", "17시", "18시", "21시"])
        #expect(presentation.slots.map(\.aggregationText) == ["13–16시 집계", nil, nil, nil, "19–22시 집계"])
        #expect(presentation.slots.map(\.valueText) == ["0%", "3%", "3%", "3%", "3%"])
        #expect(!presentation.slots.contains { $0.kind == .outOfCoverage })
        #expect(presentation.slots[4].intervalID == firstCoarse.id)
        #expect(presentation.slots[4].voiceOverText == "21시, 19시부터 22시까지 집계, 강수 확률 3퍼센트")
        #expect(presentation.rectangularPrimary == "16시 · 강수 3%")
        #expect(presentation.rectangularSecondary == "런던")
        #expect(presentation.issueTimeText == nil)
        #expect(presentation.detailIssueTimeText == "발표 시각 미상")
        #expect(presentation.voiceOverText == "런던, 강수 확률, 16시 3퍼센트, 발표 시각 미상.")

        // `pubDate.VC` is a fetch marker; the unattributed cycle expires one hour after the local fetch.
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: londonFetch.addingTimeInterval(3_600)).status == .normal)
        let expired = WatchRainFormatter.format(snapshot: snapshot, now: londonFetch.addingTimeInterval(3_601))
        #expect(expired.status == .expired)
        #expect(expired.rectangularPrimary == "갱신 필요")

        // The next change is the 15:00 slot's coverage ending at 16:00.
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: londonFetch)
            == RainAirFixture.zoned("Europe/London", 2026, 11, 7, 16))
        let late = londonFetch.addingTimeInterval(3_000)
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: late) == londonFetch.addingTimeInterval(3_601))
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: londonFetch.addingTimeInterval(3_602)) == nil)
    }

    @Test func vcNewYorkKeepsExplicitZeroPercent() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/vc-newyork.json"), fetchedAt: newYorkFetch)
        let fine = try #require(snapshot.rain?.intervals.filter { $0.cadence == .hourly })
        #expect(fine.map(\.probability) == [.known(0), .known(0), .known(0)])

        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: newYorkFetch)
        // The 12:00 slot (10-13) fills 10:42-11:00; ties name the earliest own time, 11시.
        #expect(presentation.slots.map(\.timeLabel) == ["12시", "11시", "12시", "13시", "15시", "18시"])
        #expect(presentation.slots.map(\.valueText) == ["0%", "0%", "0%", "0%", "0%", "0%"])
        #expect(presentation.rectangularPrimary == "11시 · 강수 0%")
        #expect(presentation.highlightedIntervalID == fine[0].id)
    }

    /// A single VC `shortest[]` row keeps the server's local `date` string but gets no `time`
    /// (`controller.ww.units.js` sets it only when there are two or more rows), so it has no row time.
    @Test func unconvertedSingleVcShortestRowIsDroppedForThreeHourRows() throws {
        let raw = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            root["shortest"] = .array([
                RainAirFixture.object([("date", .string("2026.11.07 16:00")), ("precProb", .number(50))]),
            ])
        }
        let snapshot = try RainAirFixture.project(raw, fetchedAt: londonFetch)
        let intervals = try #require(snapshot.rain?.intervals)
        #expect(intervals.allSatisfy { $0.cadence == .threeHour })
        #expect(!intervals.contains { $0.probability == .known(50) })

        let presentation = WatchRainFormatter.format(snapshot: snapshot, now: londonFetch)
        #expect(presentation.slots.first?.timeLabel == "15시")
        #expect(presentation.slots.first?.valueText == "0%")
    }

    // MARK: - Coverage, midnight and DST

    @Test func trailingAndBeyondWindowCoverageIsExplicit() {
        let now = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 0)
        let kst = TimeZone(identifier: "Asia/Seoul")!
        let single = WatchRainInterval(start: now, cadence: .hourly, hasExplicitIntervalBounds: true,
                                       probability: .known(10), issuedAt: now, timeZone: kst)
        let trailing = RainAirFixture.baseSnapshot(
            fetchedAt: now,
            rain: WatchRainForecast(intervals: [single], issuedAt: now, hasAttributedForecastCycle: true)
        )
        let trailingPresentation = WatchRainFormatter.format(snapshot: trailing, now: now)
        #expect(trailingPresentation.status == .normal)
        #expect(trailingPresentation.slots.map(\.timeLabel) == ["10–11시", "11시 이후"])
        #expect(trailingPresentation.slots.map(\.valueText) == ["10%", "예보 범위 밖"])

        let future = WatchRainInterval(start: now.addingTimeInterval(7 * 3_600), cadence: .threeHour,
                                       hasExplicitIntervalBounds: true, probability: .known(80), issuedAt: now, timeZone: kst)
        let beyond = RainAirFixture.baseSnapshot(
            fetchedAt: now,
            rain: WatchRainForecast(intervals: [future], issuedAt: now, hasAttributedForecastCycle: true)
        )
        let beyondPresentation = WatchRainFormatter.format(snapshot: beyond, now: now)
        #expect(beyondPresentation.status == .outOfCoverage)
        #expect(beyondPresentation.rectangularPrimary == "예보 범위 밖")
        #expect(beyondPresentation.highlightedIntervalID == nil)
        #expect(!beyondPresentation.rectangularPrimary.contains("80"))
    }

    @Test func localMidnightRolloverLabelsTomorrow() throws {
        let kst = TimeZone(identifier: "Asia/Seoul")!
        let now = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 21, minute: 50)
        let starts = [22, 23, 24].map { now.addingTimeInterval(TimeInterval($0 * 3_600) - 21 * 3_600 - 50 * 60) }
        func forecast(explicit: Bool, cadence: WatchRainSourceCadence) -> WatchRainForecast {
            let intervals = starts.prefix(cadence == .hourly ? 3 : 1).enumerated().map { index, start in
                WatchRainInterval(start: cadence == .hourly ? start : starts[2], cadence: cadence,
                                  hasExplicitIntervalBounds: explicit, probability: .known(10 * (index + 1)),
                                  issuedAt: explicit ? now : nil, timeZone: kst)
            }
            return WatchRainForecast(intervals: intervals, issuedAt: explicit ? now : nil, hasAttributedForecastCycle: explicit)
        }

        let kma = WatchRainFormatter.format(
            snapshot: RainAirFixture.baseSnapshot(fetchedAt: now, rain: forecast(explicit: true, cadence: .hourly)),
            now: now
        )
        #expect(kma.slots.map(\.timeLabel) == ["22–23시", "23–24시", "내일 00–01시", "내일 01시 이후"])
        #expect(kma.slots.last?.kind == .outOfCoverage)
        #expect(kma.slots.last?.voiceOverText == "내일 1시 이후, 예보 범위 밖")
        #expect(kma.slots[2].voiceOverText == "내일 0시부터 1시까지, 강수 확률 30퍼센트")

        let vc = WatchRainFormatter.format(
            snapshot: RainAirFixture.baseSnapshot(source: .vc, fetchedAt: now, rain: forecast(explicit: false, cadence: .hourly)),
            now: now
        )
        #expect(vc.slots.prefix(3).map(\.timeLabel) == ["22시", "23시", "내일 00시"])

        let coarse = WatchRainFormatter.format(
            snapshot: RainAirFixture.baseSnapshot(fetchedAt: now, rain: forecast(explicit: true, cadence: .threeHour)),
            now: now
        )
        #expect(coarse.slots.map(\.timeLabel) == ["지금–24시", "내일 00–03시", "내일 03시 이후"])
        #expect(coarse.slots.map(\.valueText) == ["예보 범위 밖", "10%", "예보 범위 밖"])
        #expect(coarse.slots[0].voiceOverText == "지금부터 24시까지, 예보 범위 밖")

        // The session schedules local midnight so "내일" labels roll over.
        let snapshot = RainAirFixture.baseSnapshot(fetchedAt: now, rain: forecast(explicit: true, cadence: .hourly))
        let afterLastBoundary = now.addingTimeInterval(4 * 3_600)
        // Nothing changes at 22:00 (a ten-minute lead gets no row); the first row ending at 23:00 does.
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: now) == starts[1])
        #expect(WatchRainFormatter.nextTransition(snapshot: snapshot, now: afterLastBoundary) == nil)

        // KMA `24:00` rows roll into the next local date.
        let raw = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            root["shortest"] = .array([])
        }
        let rolled = try RainAirFixture.project(raw, fetchedAt: seoulFetch)
        let midnight = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 0)
        let midnightRow = try #require(rolled.rain?.intervals.first { $0.start == midnight })
        #expect(midnightRow.civilDate == "2026-11-08")
        #expect(midnightRow.localHour == 0)
        #expect(midnightRow.cadence == .threeHour)
    }

    @Test func dstSpringForwardGapRowsAreRejected() throws {
        // Europe/London springs forward on 2026-03-29: 01:00-01:59 does not exist.
        let london = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            root["shortest"] = .array(["00:00", "01:00", "01:30", "02:00"].map { time in
                RainAirFixture.object([("dateObj", .string("2026.03.29 \(time)")), ("precProb", .number(40))])
            })
            root["hourly"] = .array([])
        }
        let londonFetchMarch = RainAirFixture.iso("2026-03-29T00:10:00Z")
        let londonSnapshot = try RainAirFixture.project(london, fetchedAt: londonFetchMarch)
        let londonStarts = try #require(londonSnapshot.rain?.intervals.map(\.start))
        #expect(londonStarts == [RainAirFixture.iso("2026-03-29T00:00:00Z"), RainAirFixture.iso("2026-03-29T01:00:00Z")])
        let londonPresentation = WatchRainFormatter.format(snapshot: londonSnapshot, now: londonFetchMarch)
        #expect(londonPresentation.slots.map(\.timeLabel) == ["00시", "02시", "03시 이후"])

        // Australia/Lord_Howe springs forward 30 minutes on 2026-10-04: 02:00-02:29 does not exist.
        let lordHowe = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            var tz = try #require(root["timezone"]?.objectValue)
            tz["timezoneId"] = .string("Australia/Lord_Howe")
            root["timezone"] = .object(tz)
            root["shortest"] = .array(["01:00", "02:15", "03:00"].map { time in
                RainAirFixture.object([("dateObj", .string("2026.10.04 \(time)")), ("precProb", .number(20))])
            })
            root["hourly"] = .array([])
        }
        let lordHoweSnapshot = try RainAirFixture.project(lordHowe, fetchedAt: RainAirFixture.iso("2026-10-03T14:00:00Z"))
        let lordHoweStarts = try #require(lordHoweSnapshot.rain?.intervals.map(\.start))
        #expect(lordHoweStarts == [
            RainAirFixture.zoned("Australia/Lord_Howe", 2026, 10, 4, 1),
            RainAirFixture.zoned("Australia/Lord_Howe", 2026, 10, 4, 3),
        ])
        #expect(Set(lordHoweSnapshot.rain?.intervals.map(\.id) ?? []).count == 2)
    }

    @Test func focusedIntervalFromRouteOverridesHighlightForScrolling() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul.json"), fetchedAt: seoulFetch)
        let firstID = try #require(WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch).slots.first?.intervalID)
        let focused = WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch, focusedIntervalID: firstID)
        #expect(focused.focusedSlotID == firstID)
        #expect(focused.slots.first?.isFocused == true)

        let unknownFocus = WatchRainFormatter.format(snapshot: snapshot, now: seoulFetch, focusedIntervalID: "missing")
        #expect(unknownFocus.focusedSlotID == unknownFocus.highlightedIntervalID)
    }
}
