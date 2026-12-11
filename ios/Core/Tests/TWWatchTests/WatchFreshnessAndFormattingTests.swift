import Foundation
import Testing
import TWWatch

struct WatchFreshnessAndFormattingTests {
    private let observedAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 8, minute: 0)

    @Test func evaluatesFreshnessAtExactClockBoundaries() {
        #expect(WatchFreshness.evaluate(observedAt: nil, now: observedAt) == .unknownTime)
        #expect(WatchFreshness.evaluate(observedAt: observedAt, now: observedAt) == .normal)
        #expect(WatchFreshness.evaluate(observedAt: observedAt, now: observedAt.addingTimeInterval(3_600)) == .normal)
        #expect(WatchFreshness.evaluate(observedAt: observedAt, now: observedAt.addingTimeInterval(3_601)) == .dated)
        #expect(WatchFreshness.evaluate(observedAt: observedAt, now: observedAt.addingTimeInterval(10_800)) == .dated)
        #expect(WatchFreshness.evaluate(observedAt: observedAt, now: observedAt.addingTimeInterval(10_801)) == .expired)
        // Beyond future clock skew tolerance -> expired.
        #expect(WatchFreshness.evaluate(observedAt: observedAt, now: observedAt.addingTimeInterval(-301)) == .expired)

        #expect(WatchFreshness.nextTransition(observedAt: observedAt, now: observedAt) == observedAt.addingTimeInterval(3_601))
        #expect(WatchFreshness.nextTransition(observedAt: observedAt, now: observedAt.addingTimeInterval(4_000)) == observedAt.addingTimeInterval(10_801))
        #expect(WatchFreshness.nextTransition(observedAt: observedAt, now: observedAt.addingTimeInterval(11_000)) == nil)
        #expect(WatchFreshness.nextTransition(observedAt: nil, now: observedAt) == nil)
    }

    @Test func formatsF1DepartureForNormalWarmerColderEqualAndMissingYesterday() {
        let colderSnapshot = makeSnapshot(temp: 8, delta: -3, direction: .colder, observedAt: observedAt)
        let colder = WatchDepartureFormatter.format(snapshot: colderSnapshot, now: observedAt.addingTimeInterval(600))
        #expect(colder.freshness == .normal)
        #expect(colder.suppressesLiveValue == false)
        #expect(colder.rectangularPrimary == "8° · 어제 이맘때보다 3° 낮음")
        #expect(colder.compactCircular.isRefreshIndicator == false)
        #expect(colder.compactCircular.value == "8°")
        #expect(colder.compactCircular.deltaIndicator == "▼3")
        #expect(colder.voiceOverText.contains("성수동"))
        #expect(colder.voiceOverText.contains("8도"))
        #expect(colder.voiceOverText.contains("어제 이맘때보다 3도 낮음"))
        #expect(colder.voiceOverText.contains("관측"))
        #expect(colder.route == WatchRoute.today(placeID: "current", metric: .temperature))

        let warmerSnapshot = makeSnapshot(temp: 8, delta: 2, direction: .warmer, observedAt: observedAt)
        let warmer = WatchDepartureFormatter.format(snapshot: warmerSnapshot, now: observedAt.addingTimeInterval(600))
        #expect(warmer.rectangularPrimary == "8° · 어제 이맘때보다 2° 높음")
        #expect(warmer.compactCircular.deltaIndicator == "▲2")
        #expect(warmer.voiceOverText.contains("높음"))

        let equalSnapshot = makeSnapshot(temp: 8, delta: 0, direction: .same, observedAt: observedAt)
        let equal = WatchDepartureFormatter.format(snapshot: equalSnapshot, now: observedAt.addingTimeInterval(600))
        #expect(equal.rectangularPrimary == "8° · 어제와 같음")
        #expect(equal.compactCircular.deltaIndicator == "=")
        #expect(equal.voiceOverText.contains("어제와 같음"))

        let noYesterdaySnapshot = makeSnapshot(temp: 8, delta: nil, direction: nil, observedAt: observedAt)
        let noYesterday = WatchDepartureFormatter.format(snapshot: noYesterdaySnapshot, now: observedAt.addingTimeInterval(600))
        #expect(noYesterday.rectangularPrimary == "8°")
        #expect(noYesterday.detailComparisonText == nil)
        #expect(noYesterday.compactCircular.deltaIndicator == nil)
    }

    @Test func formatsDatedExpiredAndUnknownTimeWithoutLiveLookingStaleValues() throws {
        let snapshot = makeSnapshot(temp: 8, delta: -3, direction: .colder, observedAt: observedAt)

        // Dated (2 hours old): wide slot retains reading with dated secondary indicator; compact becomes refresh indicator.
        let dated = WatchDepartureFormatter.format(snapshot: snapshot, now: observedAt.addingTimeInterval(7_200))
        #expect(dated.freshness == .dated)
        #expect(dated.suppressesLiveValue == false)
        #expect(dated.rectangularPrimary == "8° · 어제 이맘때보다 3° 낮음")
        #expect(dated.rectangularSecondary?.contains("관측") == true)
        #expect(dated.compactCircular.isRefreshIndicator == true)

        // Expired (>3 hours old): suppresses live value and shows 갱신 필요.
        let expired = WatchDepartureFormatter.format(snapshot: snapshot, now: observedAt.addingTimeInterval(10_801))
        #expect(expired.freshness == .expired)
        #expect(expired.suppressesLiveValue == true)
        #expect(expired.rectangularPrimary == "갱신 필요")
        #expect(!expired.rectangularPrimary.contains("8°"))
        #expect(expired.compactCircular.isRefreshIndicator == true)
        #expect(expired.voiceOverText.contains("갱신 필요"))

        // Unknown observation time (e.g. overseas VC): suppresses face current temperature, shows 시각 미상 in W1 details.
        let vcRaw = try WatchTestCorpus.read("inputs/vc-london.json")
        let vcSnapshot = try WatchSnapshotProjector.project(
            raw: vcRaw,
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: "영국 런던"),
            requestedUnits: .mobileDefault,
            requestIdentity: "london-id",
            fetchedAt: observedAt
        )
        let unknown = WatchDepartureFormatter.format(snapshot: vcSnapshot, now: observedAt)
        #expect(unknown.freshness == .unknownTime)
        #expect(unknown.suppressesLiveValue == true)
        #expect(!unknown.rectangularPrimary.contains("9.7"))
        #expect(unknown.rectangularPrimary.contains("시각 미상"))
        #expect(unknown.detailObservationTimeText == "시각 미상")
        #expect(unknown.compactCircular.isRefreshIndicator == true)
        #expect(unknown.voiceOverText.contains("시각 미상"))
    }

    @Test func watchRouteRoundTripsExactPlaceIdentityAndMetric() throws {
        let places = ["current", "saved:seoul-1", "coord:37.56,126.98", "saved:성수동 1&2"]
        for placeID in places {
            let route = WatchRoute.today(placeID: placeID, metric: .temperature)
            let url = route.url
            #expect(url.scheme == "todayweather-watch")
            #expect(url.host == "today")
            let decoded = try #require(WatchRoute(url: url))
            #expect(decoded == route)
            #expect(decoded.placeID == placeID)
            #expect(decoded.metric == .temperature)
        }
    }

    private func makeSnapshot(
        temp: Double?,
        delta: Double?,
        direction: WatchTemperatureDirection?,
        observedAt: Date?
    ) -> WatchWeatherSnapshot {
        let comparison: WatchYesterdayComparison? = if let delta, let direction {
            WatchYesterdayComparison(
                delta: delta,
                direction: direction,
                temperatureUnit: "C",
                yesterdayDate: "2026-11-07",
                yesterdayHour: 8
            )
        } else {
            nil
        }

        return WatchWeatherSnapshot(
            placeID: "current",
            selection: .currentLocation,
            requestIdentity: "current:37.54,127.05:C",
            resolvedName: "성수동",
            resolvedAddress: "서울특별시 성동구 성수동",
            country: "KR",
            coordinate: WatchCoordinate(lat: 37.54, long: 127.05),
            timeZoneID: "Asia/Seoul",
            units: .mobileDefault,
            source: .kma,
            fetchedAt: observedAt ?? Date(),
            departure: WatchDepartureReading(
                currentTemperature: temp,
                temperatureUnit: "C",
                temperatureObservedAt: observedAt,
                observationSource: observedAt == nil ? nil : "KMA_STATION_LIVE",
                observationStationID: observedAt == nil ? nil : "108",
                yesterdayComparison: comparison,
                dailyRange: WatchDailyTemperatureRange(low: 4, high: 12, civilDate: "2026-11-08"),
                skyIcon: "sun",
                weatherSummary: "맑음"
            )
        )
    }
}
