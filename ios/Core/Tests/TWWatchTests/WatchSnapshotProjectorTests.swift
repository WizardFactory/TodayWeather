import Foundation
import Testing
import TWModel
import TWWatch

struct WatchSnapshotProjectorTests {
    private let fetchedAt = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)

    @Test func projectsDomesticKmaWithVerifiedProvenanceAndMidnightRollover() throws {
        let raw = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let selection = WatchPlaceSelection.currentLocation
        let units = WatchUnits.mobileDefault
        let identity = selection.requestIdentity(resolvedFix: WatchCoordinate(lat: 37.56, long: 126.98), units: units)

        let snapshot = try WatchSnapshotProjector.project(
            raw: raw,
            selection: selection,
            requestedUnits: units,
            requestIdentity: identity,
            fetchedAt: fetchedAt
        )

        #expect(snapshot.source == .kma)
        #expect(snapshot.resolvedName == "회현동")
        #expect(snapshot.timeZoneID == "Asia/Seoul")
        #expect(snapshot.units == units)
        #expect(snapshot.fetchedAt == fetchedAt)
        #expect(snapshot.departure.currentTemperature == 3.3)
        #expect(snapshot.departure.temperatureObservedAt == WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 39))
        #expect(snapshot.departure.observationSource == "KMA_STATION_LIVE")
        #expect(snapshot.departure.observationStationID == "108")
        #expect(snapshot.departure.dailyRange == WatchDailyTemperatureRange(low: 2, high: 8, civilDate: "2026-11-08"))

        let comparison = try #require(snapshot.departure.yesterdayComparison)
        #expect(comparison.delta == -2.3)
        #expect(comparison.direction == .colder)
        #expect(comparison.yesterdayDate == "2026-11-07")
        #expect(comparison.yesterdayHour == 0)
    }

    @Test func projectsWarmerEqualAndMissingYesterdayCases() throws {
        let base = try WatchTestCorpus.read("inputs/kma-seoul.json")

        // Warmer: 8.3 vs 5.6 => +2.7
        let warmerRaw = mutateKmaCurrent(base) { current in
            current["t1h"] = .number(8.3)
        }
        let warmer = try WatchSnapshotProjector.project(
            raw: warmerRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-warmer",
            fetchedAt: fetchedAt
        )
        #expect(warmer.departure.yesterdayComparison?.delta == 2.7)
        #expect(warmer.departure.yesterdayComparison?.direction == .warmer)

        // Equal: 5.6 vs 5.6 => 0 (.same)
        let equalRaw = mutateKmaCurrent(base) { current in
            current["t1h"] = .number(5.6)
        }
        let equal = try WatchSnapshotProjector.project(
            raw: equalRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-equal",
            fetchedAt: fetchedAt
        )
        #expect(equal.departure.yesterdayComparison?.delta == 0)
        #expect(equal.departure.yesterdayComparison?.direction == .same)

        // Missing yesterday object
        let missingRaw = mutateKmaCurrent(base) { current in
            current["yesterday"] = nil
        }
        let missing = try WatchSnapshotProjector.project(
            raw: missingRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-missing",
            fetchedAt: fetchedAt
        )
        #expect(missing.departure.currentTemperature == 3.3)
        #expect(missing.departure.yesterdayComparison == nil)
    }

    @Test func rejectsMismatchedYesterdayDateOrHour() throws {
        let base = try WatchTestCorpus.read("inputs/kma-seoul.json")

        let wrongHourRaw = mutateKmaCurrent(base) { current in
            var yesterday = current["yesterday"]!.objectValue!
            yesterday["time"] = .number(23)
            current["yesterday"] = .object(yesterday)
        }
        let wrongHour = try WatchSnapshotProjector.project(
            raw: wrongHourRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-wrong-hour",
            fetchedAt: fetchedAt
        )
        #expect(wrongHour.departure.yesterdayComparison == nil)

        let wrongDayRaw = mutateKmaCurrent(base) { current in
            var yesterday = current["yesterday"]!.objectValue!
            yesterday["date"] = .string("20261105")
            current["yesterday"] = .object(yesterday)
        }
        let wrongDay = try WatchSnapshotProjector.project(
            raw: wrongDayRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-wrong-day",
            fetchedAt: fetchedAt
        )
        #expect(wrongDay.departure.yesterdayComparison == nil)
    }

    @Test func filtersKmaSentinelAndIneligibleMarkers() throws {
        let sentinelCase = try WatchTestCorpus.read("conversion/kma-sentinels.json")
        let sentinelRaw = try #require(sentinelCase["input"])
        let sentinelSnapshot = try WatchSnapshotProjector.project(
            raw: sentinelRaw,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-sentinel",
            fetchedAt: fetchedAt
        )
        #expect(sentinelSnapshot.departure.currentTemperature == nil)
        #expect(sentinelSnapshot.departure.yesterdayComparison == nil)

        let base = try WatchTestCorpus.read("inputs/kma-seoul.json")

        let yesterdaySentinel = mutateKmaCurrent(base) { current in
            var yesterday = current["yesterday"]!.objectValue!
            yesterday["t1h"] = .number(-50)
            current["yesterday"] = .object(yesterday)
        }
        let ysSnapshot = try WatchSnapshotProjector.project(
            raw: yesterdaySentinel,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-ysentinel",
            fetchedAt: fetchedAt
        )
        #expect(ysSnapshot.departure.currentTemperature == 3.3)
        #expect(ysSnapshot.departure.yesterdayComparison == nil)

        let notAvailable = mutateKmaCurrent(base) { current in
            var yesterday = current["yesterday"]!.objectValue!
            yesterday["comparisonAvailable"] = .bool(false)
            current["yesterday"] = .object(yesterday)
        }
        let naSnapshot = try WatchSnapshotProjector.project(
            raw: notAvailable,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-na",
            fetchedAt: fetchedAt
        )
        #expect(naSnapshot.departure.yesterdayComparison == nil)

        let missingFlag = mutateKmaCurrent(base) { current in
            var yesterday = current["yesterday"]!.objectValue!
            yesterday["missing"] = .bool(true)
            current["yesterday"] = .object(yesterday)
        }
        let mfSnapshot = try WatchSnapshotProjector.project(
            raw: missingFlag,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-missing-flag",
            fetchedAt: fetchedAt
        )
        #expect(mfSnapshot.departure.yesterdayComparison == nil)
    }

    @Test func handlesAmbiguousMinus50FahrenheitByEligibilityEvidence() throws {
        let imperial = try WatchTestCorpus.read("inputs/kma-seoul-imperial.json")
        let imperialUnits = WatchUnits(
            temperatureUnit: "F",
            windSpeedUnit: "mph",
            pressureUnit: "inHg",
            distanceUnit: "mi",
            precipitationUnit: "in",
            airUnit: "airnow"
        )

        // Ambiguous -50°F yesterday WITHOUT comparisonAvailable == true -> suppressed.
        let unresolvedRaw = mutateKmaCurrent(imperial) { current in
            current["t1h"] = .number(-45)
            var yesterday = current["yesterday"]!.objectValue!
            yesterday["t1h"] = .number(-50)
            yesterday["comparisonAvailable"] = nil
            current["yesterday"] = .object(yesterday)
        }
        let unresolved = try WatchSnapshotProjector.project(
            raw: unresolvedRaw,
            selection: .currentLocation,
            requestedUnits: imperialUnits,
            requestIdentity: "id-f-unresolved",
            fetchedAt: fetchedAt
        )
        #expect(unresolved.departure.currentTemperature == -45)
        #expect(unresolved.departure.yesterdayComparison == nil)

        // Ambiguous -50°F yesterday WITH comparisonAvailable == true -> preserved.
        let resolvedRaw = mutateKmaCurrent(imperial) { current in
            current["t1h"] = .number(-45)
            var yesterday = current["yesterday"]!.objectValue!
            yesterday["t1h"] = .number(-50)
            yesterday["comparisonAvailable"] = .bool(true)
            current["yesterday"] = .object(yesterday)
        }
        let resolved = try WatchSnapshotProjector.project(
            raw: resolvedRaw,
            selection: .currentLocation,
            requestedUnits: imperialUnits,
            requestIdentity: "id-f-resolved",
            fetchedAt: fetchedAt
        )
        #expect(resolved.departure.currentTemperature == -45)
        #expect(resolved.departure.yesterdayComparison?.delta == 5)
        #expect(resolved.departure.yesterdayComparison?.direction == .warmer)

        // Current -50°F without positive evidence -> suppressed.
        let unresolvedCurrentRaw = mutateKmaCurrent(imperial) { current in
            current["t1h"] = .number(-50)
            current["yesterday"] = nil
        }
        let unresolvedCurrent = try WatchSnapshotProjector.project(
            raw: unresolvedCurrentRaw,
            selection: .currentLocation,
            requestedUnits: imperialUnits,
            requestIdentity: "id-f-cur-unresolved",
            fetchedAt: fetchedAt
        )
        #expect(unresolvedCurrent.departure.currentTemperature == nil)
    }

    @Test func projectsImperialUnitSwitchAndRejectsUnitMismatch() throws {
        let imperial = try WatchTestCorpus.read("inputs/kma-seoul-imperial.json")
        let imperialUnits = WatchUnits(
            temperatureUnit: "F",
            windSpeedUnit: "mph",
            pressureUnit: "inHg",
            distanceUnit: "mi",
            precipitationUnit: "in",
            airUnit: "airnow"
        )

        let snapshot = try WatchSnapshotProjector.project(
            raw: imperial,
            selection: .currentLocation,
            requestedUnits: imperialUnits,
            requestIdentity: "id-imperial",
            fetchedAt: fetchedAt
        )
        #expect(snapshot.departure.currentTemperature == 37)
        #expect(snapshot.departure.temperatureUnit == "F")
        #expect(snapshot.departure.yesterdayComparison?.delta == -5)
        #expect(snapshot.departure.yesterdayComparison?.direction == .colder)
        #expect(snapshot.departure.dailyRange == WatchDailyTemperatureRange(low: 35, high: 46, civilDate: "2026-11-08"))

        #expect(throws: WatchProjectionError.unitMismatch(expected: .mobileDefault, actual: imperialUnits)) {
            _ = try WatchSnapshotProjector.project(
                raw: imperial,
                selection: .currentLocation,
                requestedUnits: .mobileDefault,
                requestIdentity: "id-mismatch",
                fetchedAt: fetchedAt
            )
        }
    }

    @Test func overseasVcKeepsObservationTimeUnknownWhilePreservingYesterdayComparison() throws {
        let raw = try WatchTestCorpus.read("inputs/vc-london.json")
        let snapshot = try WatchSnapshotProjector.project(
            raw: raw,
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: "영국 런던"),
            requestedUnits: .mobileDefault,
            requestIdentity: "id-london",
            fetchedAt: fetchedAt
        )

        #expect(snapshot.source == .vc)
        #expect(snapshot.resolvedName == "런던")
        #expect(snapshot.timeZoneID == "Europe/London")
        #expect(snapshot.fetchedAt == fetchedAt)
        // Binding AK decision 2026-12-05: VC dateObj/stnDateTime is server fetch time, never observation time.
        #expect(snapshot.departure.temperatureObservedAt == nil)
        #expect(snapshot.freshness(at: fetchedAt) == .unknownTime)
        #expect(snapshot.departure.currentTemperature == 9.7)
        #expect(snapshot.departure.yesterdayComparison?.delta == -1.2)
        #expect(snapshot.departure.yesterdayComparison?.direction == .colder)
        #expect(snapshot.departure.dailyRange == WatchDailyTemperatureRange(low: 4.7, high: 10.3, civilDate: "2026-11-07"))
    }

    @Test func kmaMissingFieldObservationsKeepsObservationTimeUnknown() throws {
        let base = try WatchTestCorpus.read("inputs/kma-seoul.json")
        let noProvenance = mutateKmaCurrent(base) { current in
            current["fieldObservations"] = nil
        }

        let snapshot = try WatchSnapshotProjector.project(
            raw: noProvenance,
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-no-prov",
            fetchedAt: fetchedAt
        )

        #expect(snapshot.departure.temperatureObservedAt == nil)
        #expect(snapshot.freshness(at: fetchedAt) == .unknownTime)
    }

    @Test func comparesYesterdayByCivilDateAcrossDstTransitionAndFiltersDailySentinels() throws {
        // Europe/London falls back on 2026-10-25 (25-hour civil day): 2026-10-25 15:00 matches 2026-10-24 15:00.
        let londonBase = try WatchTestCorpus.read("inputs/vc-london.json")
        var root = londonBase.objectValue!
        var thisTime = root["thisTime"]!.arrayValue!
        var yObj = thisTime[0].objectValue!
        yObj["date"] = .string("20261024")
        yObj["time"] = .number(15)
        yObj["dateObj"] = .string("2026.10.24 15:00")
        yObj["t1h"] = .number(12.0)
        thisTime[0] = .object(yObj)

        var cObj = thisTime[1].objectValue!
        cObj["date"] = .string("20261025")
        cObj["time"] = .number(15)
        cObj["dateObj"] = .string("2026.10.25 15:10")
        cObj["t1h"] = .number(14.5)
        thisTime[1] = .object(cObj)
        root["thisTime"] = .array(thisTime)

        let dstSnapshot = try WatchSnapshotProjector.project(
            raw: .object(root),
            selection: .saved(id: "london", name: "런던", lat: 51.51, long: -0.13, address: "영국 런던"),
            requestedUnits: .mobileDefault,
            requestIdentity: "id-dst",
            fetchedAt: fetchedAt
        )
        #expect(dstSnapshot.departure.yesterdayComparison?.delta == 2.5)
        #expect(dstSnapshot.departure.yesterdayComparison?.direction == .warmer)
        #expect(dstSnapshot.departure.yesterdayComparison?.yesterdayDate == "2026-10-24")
        #expect(dstSnapshot.departure.yesterdayComparison?.yesterdayHour == 15)

        // KMA daily tmn/tmx sentinel filtering (-50 excluded).
        let kmaBase = try WatchTestCorpus.read("inputs/kma-seoul.json")
        var kmaRoot = kmaBase.objectValue!
        var midData = kmaRoot["midData"]!.objectValue!
        var dailyData = midData["dailyData"]!.arrayValue!
        for i in dailyData.indices {
            if var day = dailyData[i].objectValue, day["fromToday"] == .number(0) {
                day["tmn"] = .number(-50)
                day["tmx"] = .number(8)
                dailyData[i] = .object(day)
            }
        }
        midData["dailyData"] = .array(dailyData)
        kmaRoot["midData"] = .object(midData)

        let rangeSnapshot = try WatchSnapshotProjector.project(
            raw: .object(kmaRoot),
            selection: .currentLocation,
            requestedUnits: .mobileDefault,
            requestIdentity: "id-daily-sentinel",
            fetchedAt: fetchedAt
        )
        #expect(rangeSnapshot.departure.dailyRange == WatchDailyTemperatureRange(low: nil, high: 8, civilDate: "2026-11-08"))
    }

    private func mutateKmaCurrent(_ raw: JSONValue, _ mutate: (inout JSONObject) -> Void) -> JSONValue {
        var root = raw.objectValue!
        var current = root["current"]!.objectValue!
        mutate(&current)
        root["current"] = .object(current)
        return .object(root)
    }
}
