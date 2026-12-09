import Foundation
import Testing
import TWModel
import TWWatch

/// Slice C (#3338) F3/W3 air projection and formatting.
struct WatchAirProjectionAndFormattingTests {
    private let seoulFetch = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
    private let seoulMidnight = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 0)
    private let londonFetch = RainAirFixture.iso("2026-11-07T15:41:38Z")

    // MARK: - KMA projection

    @Test func kmaSeoulReadsStationRecordWithPerPollutantObservationTimes() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul.json"), fetchedAt: seoulFetch)
        let air = try #require(snapshot.air)
        #expect(air.standardID == "airkorea")
        #expect(air.source == "airkorea")
        #expect(air.stationName == "중구")

        // Values come from `airInfoList[0].last` (중구), never `current.arpltn` (한강대로, PM2.5 4).
        let pm25 = try #require(air.pm25)
        #expect(pm25.concentration == 12)
        #expect(pm25.unit == "㎍/㎥")
        #expect(pm25.grade == 1)
        #expect(pm25.gradeText == "좋음")
        // Latest observed `hourly[]` row with `val` and no `pubDate`; later forecast rows are ignored.
        #expect(pm25.observedAt == seoulMidnight)

        let pm10 = try #require(air.pm10)
        #expect(pm10.concentration == 24)
        #expect(pm10.grade == 1)
        #expect(pm10.observedAt == seoulMidnight)

        // Each pollutant uses its own series.
        let raw = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            try RainAirFixture.mutateKmaStation(&root) { station in
                var pollutants = try #require(station["pollutants"]?.objectValue)
                var pm25Series = try #require(pollutants["pm25"]?.objectValue)
                let hourly = try #require(pm25Series["hourly"]?.arrayValue)
                pm25Series["hourly"] = .array(hourly.map { row in
                    guard var object = row.objectValue, object["date"]?.stringValue == "2026-11-08 00:00" else { return row }
                    object["val"] = nil
                    return .object(object)
                })
                pollutants["pm25"] = .object(pm25Series)
                station["pollutants"] = .object(pollutants)
            }
        }
        let independent = try #require(try RainAirFixture.project(raw, fetchedAt: seoulFetch).air)
        #expect(independent.pm25?.observedAt == WatchTestCorpus.kstDate(year: 2026, month: 11, day: 7, hour: 23, minute: 0))
        #expect(independent.pm10?.observedAt == seoulMidnight)
    }

    @Test func pollutantWithoutValidObservedRowKeepsUnknownTimeWithoutBorrowing() throws {
        func withPm10Series(_ series: JSONValue?) throws -> WatchAirQualityReading {
            let raw = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
                try RainAirFixture.mutateKmaStation(&root) { station in
                    var pollutants = try #require(station["pollutants"]?.objectValue)
                    pollutants["pm10"] = series
                    station["pollutants"] = .object(pollutants)
                }
            }
            return try #require(try RainAirFixture.project(raw, fetchedAt: seoulFetch).air)
        }

        // Empty series: no time borrowed from `last.dataTime` or the PM2.5 sibling.
        let empty = try withPm10Series(RainAirFixture.object([("hourly", .array([]))]))
        #expect(empty.pm10?.observedAt == nil)
        #expect(empty.pm10?.concentration == 24)
        #expect(empty.pm10?.gradeText == "좋음")
        #expect(empty.pm25?.observedAt == seoulMidnight)

        // Only forecast rows (with `pubDate`) and missing hours (date only).
        let forecastOnly = try withPm10Series(RainAirFixture.object([("hourly", .array([
            RainAirFixture.object([("date", .string("2026-11-07 23:00"))]),
            RainAirFixture.object([("date", .string("2026-11-08 01:00")), ("val", .number(12)), ("pubDate", .string("2026-11-07 23:00"))]),
            RainAirFixture.object([("date", .string("2026-11-08 00:00")), ("val", .number(-1))]),
        ]))]))
        #expect(forecastOnly.pm10?.observedAt == nil)

        // Series absent entirely: fall back to the record's shared `last.dataTime`.
        let absent = try withPm10Series(nil)
        #expect(absent.pm10?.observedAt == seoulMidnight)

        let presentation = WatchAirFormatter.format(
            snapshot: RainAirFixture.baseSnapshot(fetchedAt: seoulFetch, name: "회현동", air: empty),
            primaryPollutant: .pm10,
            now: seoulFetch
        )
        #expect(presentation.freshness == .unknownTime)
        #expect(presentation.rectangularPrimary == "시각 미상 · 확인 필요")
        #expect(presentation.rectangularSecondary == "회현동 · 미세")
        #expect(presentation.suppressesLiveValue)
        #expect(presentation.compactCircular.value == "미상")
        #expect(presentation.compactCircular.isRefreshIndicator)
        #expect(presentation.voiceOverText == "회현동, 미세먼지, 관측 시각 미상, 확인 필요.")
        #expect(presentation.orderedDetails.map(\.pollutant) == [.pm10, .pm25])
        #expect(presentation.orderedDetails[0].observationTimeText == "시각 미상")
        #expect(presentation.orderedDetails[0].gradeText == "좋음")
        #expect(presentation.orderedDetails[0].concentrationText == "24 ㎍/㎥")
        #expect(presentation.orderedDetails[0].freshnessLabel == "시각 미상")
        // The sibling with a valid time stays live.
        #expect(presentation.orderedDetails[1].freshness == .normal)
        #expect(presentation.orderedDetails[1].gradeText == "좋음")
        #expect(presentation.orderedDetails[1].observationTimeText == "오전 12시 관측")
    }

    @Test func kmaWithoutStationListFallsBackToCurrentArpltnWith2400Rollover() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("conversion/kma-no-air.json"), fetchedAt: seoulFetch)
        let air = try #require(snapshot.air)
        #expect(air.stationName == "한강대로")
        #expect(air.pm25?.concentration == 4)
        #expect(air.pm25?.gradeText == "좋음")
        #expect(air.pm10?.concentration == 26)
        #expect(air.pm25?.observedAt == seoulMidnight)
        #expect(air.pm10?.observedAt == seoulMidnight)
    }

    @Test func gradesUseTheResponseStandardAndNeverRemapUnknownScales() throws {
        let who = try #require(try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul-who.json"), fetchedAt: seoulFetch).air)
        #expect(who.standardID == "airkorea_who")
        #expect(who.pm25?.gradeText == "좋음")

        let aqicn = try #require(try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul-aqicn.json"), fetchedAt: seoulFetch).air)
        #expect(aqicn.standardID == "aqicn")
        #expect(aqicn.pm25?.gradeText == "좋음")

        let airnow = try #require(try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul-imperial.json"), fetchedAt: seoulFetch).air)
        #expect(airnow.standardID == "airnow")
        #expect(airnow.pm10?.gradeText == "좋음")

        func grade(_ path: String, _ value: JSONValue) throws -> WatchPollutantReading? {
            let raw = try RainAirFixture.mutated(path) { root in
                try RainAirFixture.mutateKmaStation(&root) { station in
                    var last = try #require(station["last"]?.objectValue)
                    last["pm25Grade"] = value
                    station["last"] = .object(last)
                }
            }
            return try RainAirFixture.project(raw, fetchedAt: seoulFetch).air?.pm25
        }
        #expect(try grade("inputs/kma-seoul-aqicn.json", .number(3))?.gradeText == "민감군주의")
        #expect(try grade("inputs/kma-seoul-aqicn.json", .number(6))?.gradeText == "위험")
        #expect(try grade("inputs/kma-seoul.json", .number(3))?.gradeText == "나쁨")
        #expect(try grade("inputs/kma-seoul.json", .number(4))?.gradeText == "매우나쁨")
        for invalid: JSONValue in [.number(5), .number(0), .number(2.5), .string("2"), .null] {
            let reading = try grade("inputs/kma-seoul.json", invalid)
            #expect(reading?.grade == nil)
            #expect(reading?.gradeText == nil)
            #expect(reading?.concentration == 12)
        }

        let unknown = try RainAirFixture.mutated("inputs/kma-seoul.json") { root in
            var units = try #require(root["units"]?.objectValue)
            units["airUnit"] = .string("mystery")
            root["units"] = .object(units)
        }
        let unknownAir = try #require(try RainAirFixture.project(unknown, fetchedAt: seoulFetch).air)
        #expect(unknownAir.standardID == nil)
        #expect(unknownAir.pm25?.grade == nil)
        #expect(unknownAir.pm25?.gradeText == nil)
        #expect(unknownAir.pm25?.concentration == 12)
    }

    // MARK: - VC projection

    @Test func vcLondonGoogleUsesSharedLocalDataTime() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/vc-london.json"), fetchedAt: londonFetch)
        let air = try #require(snapshot.air)
        #expect(air.source == "google")
        #expect(air.stationName == nil)
        #expect(air.standardID == "airkorea")
        #expect(air.pm25?.concentration == 48.51)
        #expect(air.pm25?.grade == 3)
        #expect(air.pm25?.gradeText == "나쁨")
        #expect(air.pm10?.gradeText == "보통")
        let observed = RainAirFixture.zoned("Europe/London", 2026, 11, 7, 15)
        #expect(air.pm25?.observedAt == observed)
        #expect(air.pm10?.observedAt == observed)

        let presentation = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: londonFetch)
        #expect(presentation.freshness == .normal)
        #expect(presentation.rectangularPrimary == "초미세 나쁨")
        #expect(presentation.rectangularSecondary == "런던 · 오후 3시 관측")
        #expect(presentation.compactCircular == WatchCompactCircularPresentation(label: "초미세", value: "나쁨", deltaIndicator: nil, isRefreshIndicator: false))
        #expect(presentation.voiceOverText == "런던, 초미세먼지 나쁨, 오후 3시 관측.")
        #expect(presentation.orderedDetails[0].concentrationText == "48.5 ㎍/㎥")
        #expect(presentation.stationText == nil)
        #expect(presentation.route == WatchRoute.air(placeID: "current", pollutant: .pm25))
    }

    @Test func vcShellAirInfoWithOnlyIndexKeysIsIgnored() throws {
        let raw = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            let shell = RainAirFixture.object(["coIndex", "no2Index", "o3Index", "pm10Index", "pm25Index", "so2Index"].map { ($0, JSONValue.null) })
            root["airInfo"] = RainAirFixture.object([("source", .string("aqicn")), ("last", shell)])
            var thisTime = try #require(root["thisTime"]?.arrayValue)
            for index in thisTime.indices {
                var row = try #require(thisTime[index].objectValue)
                row["arpltn"] = shell
                thisTime[index] = .object(row)
            }
            root["thisTime"] = .array(thisTime)
        }
        let snapshot = try RainAirFixture.project(raw, fetchedAt: londonFetch)
        #expect(snapshot.air == nil)

        let presentation = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: londonFetch)
        #expect(presentation.rectangularPrimary == "초미세 자료 없음")
        #expect(presentation.rectangularSecondary == "런던")
        #expect(presentation.compactCircular.value == "--")
        #expect(presentation.compactCircular.isRefreshIndicator)
        #expect(presentation.voiceOverText == "런던, 초미세먼지 자료 없음.")
        #expect(presentation.orderedDetails.map(\.gradeText) == ["자료 없음", "자료 없음"])
        #expect(presentation.orderedDetails.allSatisfy { $0.observationTimeText == "측정값 미제공" })
    }

    @Test func missingGradeShowsNoDataWithSiblingIntact() throws {
        let noGrade = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            try RainAirFixture.mutateVcAirLast(&root) { last in
                last["pm25Grade"] = nil
            }
        }
        let snapshot = try RainAirFixture.project(noGrade, fetchedAt: londonFetch)
        #expect(snapshot.air?.pm25?.grade == nil)
        #expect(snapshot.air?.pm25?.concentration == 48.51)
        #expect(snapshot.air?.pm10?.gradeText == "보통")

        let presentation = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: londonFetch)
        #expect(presentation.rectangularPrimary == "초미세 자료 없음")
        #expect(presentation.rectangularSecondary == "런던 · 오후 3시 관측")
        #expect(presentation.compactCircular.value == "--")
        #expect(presentation.compactCircular.isRefreshIndicator)
        #expect(presentation.orderedDetails[0].gradeText == "자료 없음")
        #expect(presentation.orderedDetails[0].concentrationText == "48.5 ㎍/㎥")
        #expect(presentation.orderedDetails[1].gradeText == "보통")

        let noPm25 = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            try RainAirFixture.mutateVcAirLast(&root) { last in
                last["pm25Grade"] = nil
                last["pm25Value"] = nil
            }
        }
        let pm25Missing = try RainAirFixture.project(noPm25, fetchedAt: londonFetch)
        #expect(pm25Missing.air?.pm25 == nil)
        #expect(pm25Missing.air?.pm10?.gradeText == "보통")
        let pm10First = WatchAirFormatter.format(snapshot: pm25Missing, primaryPollutant: .pm10, now: londonFetch)
        #expect(pm10First.rectangularPrimary == "미세 보통")
        #expect(pm10First.orderedDetails[1].gradeText == "자료 없음")
    }

    @Test func missingOrInvalidTimeShowsUnknownAndNeverFetchTime() throws {
        let noTime = try RainAirFixture.mutated("inputs/vc-london.json") { root in
            try RainAirFixture.mutateVcAirLast(&root) { last in
                last["dataTime"] = nil
            }
        }
        let snapshot = try RainAirFixture.project(noTime, fetchedAt: londonFetch)
        #expect(snapshot.air?.pm25?.observedAt == nil)
        #expect(snapshot.air?.pm10?.observedAt == nil)
        #expect(snapshot.air?.pm25?.gradeText == "나쁨")

        let presentation = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: londonFetch)
        #expect(presentation.freshness == .unknownTime)
        #expect(presentation.rectangularPrimary == "시각 미상 · 확인 필요")
        #expect(presentation.compactCircular.isRefreshIndicator)
        #expect(presentation.orderedDetails.allSatisfy { $0.observationTimeText == "시각 미상" })
        #expect(!presentation.voiceOverText.contains("3시 41분"))
        #expect(presentation.voiceOverText.contains("관측 시각 미상"))

        // DST gap and malformed local times are rejected.
        for bad in ["2026-03-29 01:30", "2026-11-07T15:00:00Z", "2026-11-07 24:30", "yesterday"] {
            let raw = try RainAirFixture.mutated("inputs/vc-london.json") { root in
                try RainAirFixture.mutateVcAirLast(&root) { last in
                    last["dataTime"] = .string(bad)
                }
            }
            #expect(try RainAirFixture.project(raw, fetchedAt: londonFetch).air?.pm25?.observedAt == nil)
        }
    }

    // MARK: - F3 complication tiers

    @Test func f3DefaultPm25AndConfiguredPm10SuppressCompactLiveReadingWhenNotFresh() throws {
        let snapshot = try RainAirFixture.project(RainAirFixture.raw("inputs/kma-seoul.json"), fetchedAt: seoulFetch)

        let live = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: seoulFetch)
        #expect(live.rectangularPrimary == "초미세 좋음")
        #expect(live.rectangularSecondary == "회현동 · 오전 12시 관측")
        #expect(live.compactCircular == WatchCompactCircularPresentation(label: "초미세", value: "좋음", deltaIndicator: nil, isRefreshIndicator: false))
        #expect(live.voiceOverText == "회현동, 초미세먼지 좋음, 오전 12시 관측.")
        #expect(live.stationText == "중구 측정소")
        #expect(live.standardText == "한국 기준")
        #expect(live.orderedDetails.map(\.pollutant) == [.pm25, .pm10])

        let pm10 = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm10, now: seoulFetch)
        #expect(pm10.compactCircular == WatchCompactCircularPresentation(label: "미세", value: "좋음", deltaIndicator: nil, isRefreshIndicator: false))
        #expect(pm10.voiceOverText == "회현동, 미세먼지 좋음, 오전 12시 관측.")
        #expect(pm10.orderedDetails.map(\.pollutant) == [.pm10, .pm25])
        #expect(pm10.route == WatchRoute.air(placeID: "current", pollutant: .pm10))

        let datedNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 2, minute: 30)
        let dated = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: datedNow)
        #expect(dated.freshness == .dated)
        #expect(dated.rectangularPrimary == "초미세 좋음")
        #expect(dated.rectangularSecondary == "회현동 · 이전 관측 · 오전 12시 관측")
        #expect(dated.compactCircular.isRefreshIndicator)
        #expect(dated.compactCircular.value == "갱신")
        #expect(dated.voiceOverText == "회현동, 초미세먼지 좋음, 이전 관측, 오전 12시 관측.")
        #expect(dated.orderedDetails[0].observationTimeText == "오전 12시 관측 (이전 관측)")
        #expect(dated.orderedDetails[0].freshnessLabel == "이전 관측")

        let expiredNow = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 3, minute: 1)
        let expired = WatchAirFormatter.format(snapshot: snapshot, primaryPollutant: .pm25, now: expiredNow)
        #expect(expired.freshness == .expired)
        #expect(expired.rectangularPrimary == "갱신 필요")
        #expect(expired.suppressesLiveValue)
        #expect(expired.compactCircular.isRefreshIndicator)
        #expect(expired.compactCircular.value == "갱신")
        #expect(!expired.rectangularPrimary.contains("좋음"))
        #expect(expired.voiceOverText == "회현동, 초미세먼지 관측 만료, 갱신 필요, 마지막 오전 12시 관측.")
        #expect(expired.orderedDetails[0].gradeText == "갱신 필요")
        #expect(expired.orderedDetails[0].concentrationText == nil)
        #expect(expired.orderedDetails[0].observationTimeText == "오전 12시 관측 (만료)")

        #expect(WatchAirFormatter.nextTransition(snapshot: snapshot, primaryPollutant: .pm25, now: seoulFetch)
            == seoulMidnight.addingTimeInterval(3_601))
        #expect(WatchAirFormatter.nextTransition(snapshot: snapshot, primaryPollutant: .pm25, now: expiredNow) == nil)
    }
}
