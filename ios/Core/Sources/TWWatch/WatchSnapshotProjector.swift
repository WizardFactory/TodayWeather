import Foundation
import TWDomain
import TWModel

/// Projects a raw v000903 weather JSON response into a validated `WatchWeatherSnapshot`
/// while preserving raw `units`, `timezone.timezoneId`, and `current.fieldObservations.t1h`
/// before `WeatherConverter` strips them.
public enum WatchSnapshotProjector {
    private static let kmaSentinelValue: Double = -50
    private static let kmaDefaultTimeZoneID = "Asia/Seoul"

    private struct CivilSlot: Equatable {
        let year: Int
        let month: Int
        let day: Int
        let hour: Int

        var isoDate: String {
            String(format: "%04d-%02d-%02d", year, month, day)
        }
    }

    public static func project(
        raw: JSONValue,
        selection: WatchPlaceSelection,
        requestedUnits: WatchUnits?,
        requestIdentity: String,
        fetchedAt: Date
    ) throws -> WatchWeatherSnapshot {
        let converted: JSONObject
        do {
            guard let object = try WeatherConverter.convert(raw) else {
                throw WatchProjectionError.unparseablePayload
            }
            converted = object
        } catch let error as WatchProjectionError {
            throw error
        } catch {
            throw WatchProjectionError.unparseablePayload
        }

        let source = resolveSource(raw: raw, converted: converted)
        let (timeZoneID, timeZone) = try resolveTimeZone(raw: raw, source: source)
        let units = try resolveUnits(raw: raw, requestedUnits: requestedUnits)

        let resolvedName = resolveName(raw: raw, converted: converted, selection: selection)
        let resolvedAddress = converted["address"]?.stringValue
        let country = converted["country"]?.stringValue
        let coordinate = resolveCoordinate(converted: converted)

        let currentObj = converted["currentWeather"]?.objectValue
        let rawCurrentObj = raw["current"]?.objectValue
        let yesterdayObj = currentObj?["yesterday"]?.objectValue

        let provenance = resolveTemperatureProvenance(
            source: source,
            rawCurrent: rawCurrentObj,
            convertedCurrent: currentObj
        )

        let yesterdayExplicitlyAvailable = yesterdayObj?["comparisonAvailable"]?.boolValue == true
        let yesterdayExplicitlyUnavailable = (yesterdayObj?["comparisonAvailable"]?.boolValue == false)
            || Js.truthy(yesterdayObj?["missing"])

        let rawCurrentTemp = finiteNumber(currentObj?["t1h"])
        let currentTemp = filterTemperature(
            rawCurrentTemp,
            source: source,
            isFahrenheit: units.isFahrenheit,
            explicitlyAvailable: yesterdayExplicitlyAvailable && !yesterdayExplicitlyUnavailable
        )

        let yesterdayComparison = buildYesterdayComparison(
            currentObj: currentObj,
            yesterdayObj: yesterdayObj,
            currentTemp: currentTemp,
            source: source,
            units: units,
            timeZone: timeZone,
            explicitlyAvailable: yesterdayExplicitlyAvailable,
            explicitlyUnavailable: yesterdayExplicitlyUnavailable
        )

        let dailyRange = buildDailyRange(
            todayObj: currentObj?["today"]?.objectValue,
            source: source,
            isFahrenheit: units.isFahrenheit
        )

        let departure = WatchDepartureReading(
            currentTemperature: currentTemp,
            temperatureUnit: units.temperatureUnit,
            temperatureObservedAt: provenance.observedAt,
            observationSource: provenance.source,
            observationStationID: provenance.stationID,
            yesterdayComparison: yesterdayComparison,
            dailyRange: dailyRange,
            skyIcon: currentObj?["skyIcon"]?.stringValue,
            weatherSummary: currentObj?["summaryWeather"]?.stringValue ?? currentObj?["weather"]?.stringValue
        )

        return WatchWeatherSnapshot(
            placeID: selection.id,
            selection: selection,
            requestIdentity: requestIdentity,
            resolvedName: resolvedName,
            resolvedAddress: resolvedAddress,
            country: country,
            coordinate: coordinate,
            timeZoneID: timeZoneID,
            units: units,
            source: source,
            fetchedAt: fetchedAt,
            departure: departure
        )
    }

    private static func resolveSource(raw: JSONValue, converted: JSONObject) -> WatchWeatherSource {
        if let rawSource = raw["source"]?.stringValue {
            if JSString.equal(rawSource, "KMA") { return .kma }
            if JSString.equal(rawSource, "VC") { return .vc }
        }
        if raw["pubDate"]?["VC"] != nil { return .vc }
        if let convertedSource = converted["source"]?.stringValue {
            if JSString.equal(convertedSource, "KMA") { return .kma }
            if JSString.equal(convertedSource, "VC") { return .vc }
        }
        return .unknown
    }

    private static func resolveTimeZone(raw: JSONValue, source: WatchWeatherSource) throws -> (String, TimeZone) {
        if let tzID = raw["timezone"]?["timezoneId"]?.stringValue, !tzID.isEmpty {
            guard let tz = TimeZone(identifier: tzID) else {
                throw WatchProjectionError.invalidTimeZone(tzID)
            }
            return (tzID, tz)
        }
        if source == .kma, let kst = TimeZone(identifier: kmaDefaultTimeZoneID) {
            return (kmaDefaultTimeZoneID, kst)
        }
        throw WatchProjectionError.invalidTimeZone(raw["timezone"]?["timezoneId"]?.stringValue)
    }

    private static func resolveUnits(raw: JSONValue, requestedUnits: WatchUnits?) throws -> WatchUnits {
        guard let rawUnitsObj = raw["units"]?.objectValue else {
            return requestedUnits ?? .mobileDefault
        }
        let baseline = requestedUnits ?? .mobileDefault

        func presentString(_ key: String) -> String? {
            guard let val = rawUnitsObj[key]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !val.isEmpty else {
                return nil
            }
            return val
        }

        let echoedTemp = presentString("temperatureUnit")
        let echoedWind = presentString("windSpeedUnit")
        let echoedPressure = presentString("pressureUnit")
        let echoedDistance = presentString("distanceUnit")
        let echoedPrecipitation = presentString("precipitationUnit")
        let echoedAir = presentString("airUnit")

        let resolved = WatchUnits(
            temperatureUnit: echoedTemp ?? baseline.temperatureUnit,
            windSpeedUnit: echoedWind ?? baseline.windSpeedUnit,
            pressureUnit: echoedPressure ?? baseline.pressureUnit,
            distanceUnit: echoedDistance ?? baseline.distanceUnit,
            precipitationUnit: echoedPrecipitation ?? baseline.precipitationUnit,
            airUnit: echoedAir ?? baseline.airUnit
        )

        if let requestedUnits {
            if let echoedTemp, requestedUnits.temperatureUnit.caseInsensitiveCompare(echoedTemp) != .orderedSame {
                throw WatchProjectionError.unitMismatch(expected: requestedUnits, actual: resolved)
            }
            if let echoedWind, requestedUnits.windSpeedUnit != echoedWind {
                throw WatchProjectionError.unitMismatch(expected: requestedUnits, actual: resolved)
            }
            if let echoedPressure, requestedUnits.pressureUnit != echoedPressure {
                throw WatchProjectionError.unitMismatch(expected: requestedUnits, actual: resolved)
            }
            if let echoedDistance, requestedUnits.distanceUnit != echoedDistance {
                throw WatchProjectionError.unitMismatch(expected: requestedUnits, actual: resolved)
            }
            if let echoedPrecipitation, requestedUnits.precipitationUnit != echoedPrecipitation {
                throw WatchProjectionError.unitMismatch(expected: requestedUnits, actual: resolved)
            }
            if let echoedAir, requestedUnits.airUnit != echoedAir {
                throw WatchProjectionError.unitMismatch(expected: requestedUnits, actual: resolved)
            }
        }
        return resolved
    }

    private static func resolveName(raw: JSONValue, converted: JSONObject, selection: WatchPlaceSelection) -> String {
        for candidate in [
            converted["name"]?.stringValue,
            raw["townName"]?.stringValue,
            raw["cityName"]?.stringValue,
            raw["regionName"]?.stringValue,
        ] {
            if let value = candidate?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty {
                return value
            }
        }
        return selection.displayName
    }

    private static func resolveCoordinate(converted: JSONObject) -> WatchCoordinate? {
        guard let loc = converted["location"]?.objectValue,
              let lat = finiteNumber(loc["lat"]),
              let long = finiteNumber(loc["long"]) else {
            return nil
        }
        return WatchCoordinate(lat: lat, long: long)
    }

    /// Only KMA `current.fieldObservations.t1h` provides verified physical temperature observation provenance.
    /// Overseas VC timestamps are server fetch times (`nowSec`) and MUST stay `nil` (AK binding decision 2026-12-05).
    private static func resolveTemperatureProvenance(
        source: WatchWeatherSource,
        rawCurrent: JSONObject?,
        convertedCurrent: JSONObject?
    ) -> (observedAt: Date?, source: String?, stationID: String?) {
        guard source == .kma else {
            return (nil, nil, nil)
        }
        let fieldObs = rawCurrent?["fieldObservations"]?["t1h"]?.objectValue
            ?? convertedCurrent?["fieldObservations"]?["t1h"]?.objectValue
        guard let fieldObs,
              let key = fieldObs["key"]?.stringValue,
              let observedAt = parseKSTKey(key) else {
            return (nil, nil, nil)
        }
        let obsSource = fieldObs["source"]?.stringValue
        let stationID: String?
        if let str = fieldObs["stationId"]?.stringValue {
            stationID = str
        } else if let num = fieldObs["stationId"]?.numberValue {
            stationID = num.text
        } else {
            stationID = nil
        }
        return (observedAt, obsSource, stationID)
    }

    /// Parses a 12-digit KST observation key (`yyyyMMddHHmm`, e.g. `202611080039`) strictly in `Asia/Seoul`.
    private static func parseKSTKey(_ key: String) -> Date? {
        let ascii = Array(key.utf8)
        guard ascii.count == 12, ascii.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { return nil }
        func digits(_ start: Int, _ len: Int) -> Int {
            var value = 0
            for i in start..<(start + len) {
                value = value * 10 + Int(ascii[i] - 48)
            }
            return value
        }
        let year = digits(0, 4)
        let month = digits(4, 2)
        let day = digits(6, 2)
        let hour = digits(8, 2)
        let minute = digits(10, 2)
        guard (1...12).contains(month),
              (1...31).contains(day),
              (0...23).contains(hour),
              (0...59).contains(minute),
              let kst = TimeZone(identifier: kmaDefaultTimeZoneID) else {
            return nil
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = kst
        let comps = DateComponents(year: year, month: month, day: day, hour: hour, minute: minute, second: 0)
        guard let date = calendar.date(from: comps) else { return nil }
        let check = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        guard check.year == year, check.month == month, check.day == day,
              check.hour == hour, check.minute == minute else {
            return nil
        }
        return date
    }

    private static func finiteNumber(_ value: JSONValue?) -> Double? {
        guard case .number(let n) = value, n.double.isFinite else { return nil }
        return n.double
    }

    private static func filterTemperature(
        _ value: Double?,
        source: WatchWeatherSource,
        isFahrenheit: Bool,
        explicitlyAvailable: Bool
    ) -> Double? {
        guard let value, value.isFinite else { return nil }
        if source == .kma && value == kmaSentinelValue {
            // KMA uses -50 as its missing sentinel and does not convert it to Fahrenheit.
            // In Celsius -50 is always a sentinel; in Fahrenheit it is ambiguous unless positive
            // eligibility evidence (e.g. `comparisonAvailable == true`) confirms a legitimate reading.
            guard isFahrenheit && explicitlyAvailable else { return nil }
        }
        return value
    }

    private static func buildYesterdayComparison(
        currentObj: JSONObject?,
        yesterdayObj: JSONObject?,
        currentTemp: Double?,
        source: WatchWeatherSource,
        units: WatchUnits,
        timeZone: TimeZone,
        explicitlyAvailable: Bool,
        explicitlyUnavailable: Bool
    ) -> WatchYesterdayComparison? {
        guard let currentObj,
              let yesterdayObj,
              let currentTemp,
              !explicitlyUnavailable else {
            return nil
        }
        guard let yesterdayTemp = filterTemperature(
            finiteNumber(yesterdayObj["t1h"]),
            source: source,
            isFahrenheit: units.isFahrenheit,
            explicitlyAvailable: explicitlyAvailable
        ) else {
            return nil
        }

        guard let currentSlot = parseCivilSlot(from: currentObj, timeZone: timeZone),
              let yesterdaySlot = parseCivilSlot(from: yesterdayObj, timeZone: timeZone),
              let expectedYesterday = previousCivilDate(of: currentSlot, timeZone: timeZone) else {
            return nil
        }

        guard yesterdaySlot.year == expectedYesterday.year,
              yesterdaySlot.month == expectedYesterday.month,
              yesterdaySlot.day == expectedYesterday.day,
              yesterdaySlot.hour == currentSlot.hour else {
            return nil
        }

        // Apply native rounding semantics (`ForecastText.diffTodayYesterday`) ONLY after all eligibility checks pass.
        let rawDiff = currentTemp - yesterdayTemp
        let rounded = units.isFahrenheit ? Js.round(rawDiff) : Js.toFixedNumber(rawDiff, 1)
        let delta = rounded == 0 ? 0 : rounded
        let direction: WatchTemperatureDirection
        if delta > 0 {
            direction = .warmer
        } else if delta < 0 {
            direction = .colder
        } else {
            direction = .same
        }

        return WatchYesterdayComparison(
            delta: delta,
            direction: direction,
            temperatureUnit: units.temperatureUnit,
            yesterdayDate: yesterdaySlot.isoDate,
            yesterdayHour: yesterdaySlot.hour
        )
    }

    private static func buildDailyRange(
        todayObj: JSONObject?,
        source: WatchWeatherSource,
        isFahrenheit: Bool
    ) -> WatchDailyTemperatureRange? {
        guard let todayObj else { return nil }
        let low = filterTemperature(finiteNumber(todayObj["tmn"]), source: source, isFahrenheit: isFahrenheit, explicitlyAvailable: false)
        let high = filterTemperature(finiteNumber(todayObj["tmx"]), source: source, isFahrenheit: isFahrenheit, explicitlyAvailable: false)
        guard low != nil || high != nil else { return nil }
        return WatchDailyTemperatureRange(low: low, high: high)
    }

    /// Parses a row's local civil `(year, month, day, hour)` in `timeZone`, rolling KMA `24:00` into next day `00:00`.
    private static func parseCivilSlot(from row: JSONObject, timeZone: TimeZone) -> CivilSlot? {
        if let dateStr = row["date"]?.stringValue, let hour = parseHour(row["time"]) {
            return normalizedCivilSlot(dateYYYYMMDD: dateStr, hour: hour, timeZone: timeZone)
        }
        if let dateObj = row["dateObj"]?.stringValue {
            return parseDateObjSlot(dateObj, timeZone: timeZone)
        }
        return nil
    }

    private static func parseHour(_ value: JSONValue?) -> Int? {
        switch value {
        case .number(let n):
            guard n.double.isFinite,
                  (0.0...24.0).contains(n.double),
                  let intVal = Int(exactly: n.double) else {
                return nil
            }
            return intVal
        case .string(let s):
            let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.count == 4, trimmed.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }), let hhmm = Int(trimmed) {
                let hour = hhmm / 100
                let minute = hhmm % 100
                guard (0...24).contains(hour), (0...59).contains(minute) else { return nil }
                // Only exact 24:00 rolls over into next day 00:00; reject 24:01..24:59.
                if hour == 24 && minute != 0 { return nil }
                return hour
            }
            if !trimmed.isEmpty, trimmed.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }),
               let hour = Int(trimmed), (0...24).contains(hour) {
                return hour
            }
            return nil
        default:
            return nil
        }
    }

    private static func normalizedCivilSlot(dateYYYYMMDD: String, hour: Int, timeZone: TimeZone) -> CivilSlot? {
        let ascii = Array(dateYYYYMMDD.utf8)
        guard ascii.count == 8, ascii.allSatisfy({ $0 >= 48 && $0 <= 57 }), (0...24).contains(hour) else {
            return nil
        }
        func digits(_ start: Int, _ len: Int) -> Int {
            var value = 0
            for i in start..<(start + len) { value = value * 10 + Int(ascii[i] - 48) }
            return value
        }
        let year = digits(0, 4)
        let month = digits(4, 2)
        let day = digits(6, 2)
        guard (1...12).contains(month), (1...31).contains(day) else { return nil }

        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        // Anchor at local noon so civil date arithmetic is unaffected by DST midnight shifts.
        guard let noon = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)) else {
            return nil
        }
        let check = calendar.dateComponents([.year, .month, .day], from: noon)
        guard check.year == year, check.month == month, check.day == day else { return nil }

        let targetYear: Int
        let targetMonth: Int
        let targetDay: Int
        let targetHour: Int
        if hour == 24 {
            guard let nextDay = calendar.date(byAdding: .day, value: 1, to: noon) else { return nil }
            let next = calendar.dateComponents([.year, .month, .day], from: nextDay)
            guard let ny = next.year, let nm = next.month, let nd = next.day else { return nil }
            targetYear = ny
            targetMonth = nm
            targetDay = nd
            targetHour = 0
        } else {
            targetYear = year
            targetMonth = month
            targetDay = day
            targetHour = hour
        }

        // Verify the civil (year, month, day, hour) actually exists in `timeZone`
        // (rejects DST spring-forward non-existent local hours such as London 2026-03-29 01:00).
        let targetComponents = DateComponents(
            year: targetYear,
            month: targetMonth,
            day: targetDay,
            hour: targetHour,
            minute: 0,
            second: 0
        )
        guard let instant = calendar.date(from: targetComponents) else { return nil }
        let roundTrip = calendar.dateComponents([.year, .month, .day, .hour], from: instant)
        guard roundTrip.year == targetYear,
              roundTrip.month == targetMonth,
              roundTrip.day == targetDay,
              roundTrip.hour == targetHour else {
            return nil
        }

        return CivilSlot(year: targetYear, month: targetMonth, day: targetDay, hour: targetHour)
    }

    private static func parseDateObjSlot(_ dateObj: String, timeZone: TimeZone) -> CivilSlot? {
        // Formats like "2026.11.08 00:39" or "2026-11-08 00:00"
        let parts = dateObj.split(separator: " ", maxSplits: 1)
        guard parts.count == 2 else { return nil }
        let dateDigits = parts[0].filter { $0.isNumber }
        let timeParts = parts[1].split(separator: ":")
        guard dateDigits.count == 8,
              let hourStr = timeParts.first,
              let hour = Int(hourStr),
              (0...24).contains(hour) else {
            return nil
        }
        let minute: Int
        if timeParts.count >= 2 {
            guard let parsedMinute = Int(timeParts[1]), (0...59).contains(parsedMinute) else { return nil }
            minute = parsedMinute
        } else {
            minute = 0
        }
        // Only exact 24:00 rolls over into next day 00:00; reject 24:01..24:59.
        if hour == 24 && minute != 0 { return nil }
        return normalizedCivilSlot(dateYYYYMMDD: String(dateDigits), hour: hour, timeZone: timeZone)
    }

    private static func previousCivilDate(of slot: CivilSlot, timeZone: TimeZone) -> (year: Int, month: Int, day: Int)? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        guard let noon = calendar.date(from: DateComponents(year: slot.year, month: slot.month, day: slot.day, hour: 12)),
              let prev = calendar.date(byAdding: .day, value: -1, to: noon) else {
            return nil
        }
        let comps = calendar.dateComponents([.year, .month, .day], from: prev)
        guard let y = comps.year, let m = comps.month, let d = comps.day else { return nil }
        return (y, m, d)
    }
}
