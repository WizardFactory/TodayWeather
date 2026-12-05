import Foundation
import TWModel
import TWWatch

struct WatchFixtureError: Error {
    let message: String
}

/// Fixture helpers for Slice C (#3338) rain and air tests.
enum RainAirFixture {
    /// Reads a corpus response. Conversion fixtures wrap the raw response in `input`.
    static func raw(_ path: String) throws -> JSONValue {
        let value = try WatchTestCorpus.read(path)
        if let input = value["input"], input.objectValue != nil {
            return input
        }
        return value
    }

    static func mutated(_ path: String, _ mutate: (inout JSONObject) throws -> Void) throws -> JSONValue {
        guard var root = try raw(path).objectValue else {
            throw WatchFixtureError(message: "\(path) is not an object")
        }
        try mutate(&root)
        return .object(root)
    }

    static func project(
        _ raw: JSONValue,
        fetchedAt: Date,
        selection: WatchPlaceSelection = .currentLocation,
        requestedUnits: WatchUnits? = nil
    ) throws -> WatchWeatherSnapshot {
        try WatchSnapshotProjector.project(
            raw: raw,
            selection: selection,
            requestedUnits: requestedUnits,
            requestIdentity: "rain-air-test",
            fetchedAt: fetchedAt
        )
    }

    static func iso(_ text: String) -> Date {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: text)!
    }

    static func zoned(_ zone: String, _ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone)!
        return calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute))!
    }

    static func object(_ pairs: [(String, JSONValue)]) -> JSONValue {
        .object(JSONObject(pairs))
    }

    /// Replaces `key` inside the object at `index` of the array member `arrayKey`.
    static func setRow(_ root: inout JSONObject, _ arrayKey: String, _ index: Int, _ key: String, _ value: JSONValue?) throws {
        guard var rows = root[arrayKey]?.arrayValue, rows.indices.contains(index),
              var row = rows[index].objectValue else {
            throw WatchFixtureError(message: "missing \(arrayKey)[\(index)]")
        }
        row[key] = value
        rows[index] = .object(row)
        root[arrayKey] = .array(rows)
    }

    /// Mutates `airInfoList[0]` in a KMA response.
    static func mutateKmaStation(_ root: inout JSONObject, _ mutate: (inout JSONObject) throws -> Void) throws {
        guard var list = root["airInfoList"]?.arrayValue, var station = list.first?.objectValue else {
            throw WatchFixtureError(message: "missing airInfoList[0]")
        }
        try mutate(&station)
        list[0] = .object(station)
        root["airInfoList"] = .array(list)
    }

    /// Mutates `airInfo.last` in a VC response.
    static func mutateVcAirLast(_ root: inout JSONObject, _ mutate: (inout JSONObject) throws -> Void) throws {
        guard var airInfo = root["airInfo"]?.objectValue, var last = airInfo["last"]?.objectValue else {
            throw WatchFixtureError(message: "missing airInfo.last")
        }
        try mutate(&last)
        airInfo["last"] = .object(last)
        root["airInfo"] = .object(airInfo)
    }

    static func baseSnapshot(
        source: WatchWeatherSource = .kma,
        timeZoneID: String = "Asia/Seoul",
        fetchedAt: Date,
        name: String = "성수동",
        rain: WatchRainForecast? = nil,
        air: WatchAirQualityReading? = nil,
        selection: WatchPlaceSelection = .currentLocation
    ) -> WatchWeatherSnapshot {
        WatchWeatherSnapshot(
            placeID: selection.id,
            selection: selection,
            requestIdentity: "rain-air-base",
            resolvedName: name,
            resolvedAddress: nil,
            country: "KR",
            coordinate: nil,
            timeZoneID: timeZoneID,
            units: .mobileDefault,
            source: source,
            fetchedAt: fetchedAt,
            departure: WatchDepartureReading(
                currentTemperature: 8,
                temperatureUnit: "C",
                temperatureObservedAt: fetchedAt,
                observationSource: nil,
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

    static func allTexts(_ presentation: WatchRainPresentation) -> [String] {
        var texts = [
            presentation.rectangularPrimary,
            presentation.rectangularSecondary ?? "",
            presentation.detailIssueTimeText,
            presentation.windowText,
            presentation.voiceOverText,
            presentation.detailVoiceOverText,
        ]
        for slot in presentation.slots {
            texts.append(contentsOf: [slot.timeLabel, slot.valueText, slot.voiceOverText])
        }
        return texts
    }
}
