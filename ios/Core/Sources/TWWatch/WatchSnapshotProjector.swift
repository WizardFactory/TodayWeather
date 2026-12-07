import Foundation
import TWDomain
import TWModel

/// Projects a raw v000903 weather JSON response into a validated `WatchWeatherSnapshot`
/// while preserving raw `units`, `timezone.timezoneId`, and `current.fieldObservations.t1h`
/// before `WeatherConverter` strips them.
public enum WatchSnapshotProjector {
    private static let kmaSentinelValue: Double = -50
    static let kmaDefaultTimeZoneID = "Asia/Seoul"

    struct CivilSlot: Equatable {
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
            isFahrenheit: units.isFahrenheit,
            timeZone: timeZone
        )

        let departure = WatchDepartureReading(
            currentTemperature: currentTemp,
            temperatureUnit: units.temperatureUnit,
            temperatureObservedAt: provenance.observedAt,
            observationSource: provenance.source,
            observationStationID: provenance.stationID,
            yesterdayComparison: yesterdayComparison,
            dailyRange: dailyRange,
            skyIcon: normalizedNonEmpty(currentObj?["skyIcon"]?.stringValue),
            weatherSummary: currentObj?["summaryWeather"]?.stringValue ?? currentObj?["weather"]?.stringValue,
            weatherDescription: normalizedNonEmpty(currentObj?["weather"]?.stringValue)
                ?? normalizedNonEmpty(currentObj?["desc"]?.stringValue)
        )

        // Rain and air read raw rows and metadata that `WeatherConverter` drops or reshapes.
        let rain = projectRain(raw: raw, source: source, timeZone: timeZone, fetchedAt: fetchedAt)
        let air = projectAir(raw: raw, converted: converted, source: source, timeZone: timeZone)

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
            departure: departure,
            rain: rain,
            air: air
        )
    }

    private static func normalizedNonEmpty(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty else {
            return nil
        }
        return trimmed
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

        let echoedTemp = presentString("temperatureUnit").map(WatchUnits.normalizedTemperatureUnit)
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
            if let echoedTemp, requestedUnits.temperatureUnit != echoedTemp {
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
    static func parseKSTKey(_ key: String) -> Date? {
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

    static func finiteNumber(_ value: JSONValue?) -> Double? {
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
        isFahrenheit: Bool,
        timeZone: TimeZone
    ) -> WatchDailyTemperatureRange? {
        guard let todayObj else { return nil }
        let low = filterTemperature(finiteNumber(todayObj["tmn"]), source: source, isFahrenheit: isFahrenheit, explicitlyAvailable: false)
        let high = filterTemperature(finiteNumber(todayObj["tmx"]), source: source, isFahrenheit: isFahrenheit, explicitlyAvailable: false)
        guard low != nil || high != nil else { return nil }
        let civilDate = parseDailyCivilDate(from: todayObj, timeZone: timeZone)
        return WatchDailyTemperatureRange(low: low, high: high, civilDate: civilDate)
    }

    private static func parseDailyCivilDate(from todayObj: JSONObject, timeZone: TimeZone) -> String? {
        let digits: String?
        if let rawDate = todayObj["date"]?.stringValue {
            digits = rawDate.trimmingCharacters(in: .whitespacesAndNewlines)
        } else if let dateObj = todayObj["dateObj"]?.stringValue,
                  let datePart = dateObj.split(separator: " ", maxSplits: 1).first {
            digits = String(datePart.filter { $0.isNumber })
        } else {
            digits = nil
        }
        guard let digits,
              let ymd = parseValidYYYYMMDD(digits, timeZone: timeZone) else {
            return nil
        }
        return String(format: "%04d-%02d-%02d", ymd.year, ymd.month, ymd.day)
    }

    private struct ParsedTimeOfDay {
        let hour: Int
        let minute: Int
        let hasExplicitMinute: Bool
    }

    /// Parses a row's local civil `(year, month, day, hour)` in `timeZone`, validating minute-level
    /// local existence (rejecting 30-min DST spring-forward gaps such as Australia/Lord_Howe 02:15)
    /// and rolling exact `24:00` into next day `00:00`.
    ///
    /// Slice B yesterday comparisons match civil hours, so a repeated fall-back hour stays accepted here.
    private static func parseCivilSlot(from row: JSONObject, timeZone: TimeZone) -> CivilSlot? {
        parseCivilInstantAllowingFold(from: row, timeZone: timeZone)?.slot
    }

    /// `parseCivilSlot` plus the absolute instant of the row's local civil minute. A civil time that a
    /// DST fall-back repeats (London 01:30 on the last Sunday of October) has no single instant and is
    /// rejected; callers needing one must use absolute evidence first (`parseRowInstant`).
    static func parseCivilInstant(from row: JSONObject, timeZone: TimeZone) -> (slot: CivilSlot, instant: Date)? {
        guard let parsed = parseCivilInstantAllowingFold(from: row, timeZone: timeZone),
              !isRepeatedCivilTime(
                  parsed.slot,
                  minute: parsed.minute,
                  second: parsed.second,
                  instant: parsed.instant,
                  timeZone: timeZone
              ) else {
            return nil
        }
        return (parsed.slot, parsed.instant)
    }

    /// The row's civil time to the second (plus any fraction a `dateObj` carries).
    private static func parseCivilInstantAllowingFold(
        from row: JSONObject,
        timeZone: TimeZone
    ) -> (slot: CivilSlot, minute: Int, second: Int, instant: Date)? {
        var parsedDateObj: ParsedDateTimeText?
        if let rawDateObj = row["dateObj"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
           !rawDateObj.isEmpty {
            guard let parsed = parseDateTimeText(rawDateObj), parsed.offsetSeconds == nil else {
                return nil
            }
            parsedDateObj = parsed
        }

        if let dateStr = row["date"]?.stringValue, let timeOfDay = parseTimeOfDay(row["time"]) {
            guard let rolled = rollCivilDateHour(dateYYYYMMDD: dateStr, hour: timeOfDay.hour, timeZone: timeZone) else {
                return nil
            }
            var effectiveMinute = timeOfDay.minute
            var effectiveSecond = 0
            var fraction = 0.0
            if !timeOfDay.hasExplicitMinute, let dateObj = parsedDateObj {
                if let objRolled = rollCivilDateHour(dateYYYYMMDD: dateObj.dateYYYYMMDD, hour: dateObj.hour, timeZone: timeZone),
                   rolled == objRolled {
                    effectiveMinute = dateObj.minute
                    effectiveSecond = dateObj.second
                    fraction = dateObj.fraction
                }
            }
            return validateCivilSlot(rolled, minute: effectiveMinute, second: effectiveSecond, timeZone: timeZone)
                .map { ($0.slot, effectiveMinute, effectiveSecond, $0.instant.addingTimeInterval(fraction)) }
        }

        if let dateObj = parsedDateObj {
            guard let rolled = rollCivilDateHour(dateYYYYMMDD: dateObj.dateYYYYMMDD, hour: dateObj.hour, timeZone: timeZone) else {
                return nil
            }
            return validateCivilSlot(rolled, minute: dateObj.minute, second: dateObj.second, timeZone: timeZone)
                .map { ($0.slot, dateObj.minute, dateObj.second, $0.instant.addingTimeInterval(dateObj.fraction)) }
        }
        return nil
    }

    private static func parseTimeOfDay(_ value: JSONValue?) -> ParsedTimeOfDay? {
        switch value {
        case .number(let n):
            guard n.double.isFinite,
                  (0.0...24.0).contains(n.double),
                  let intVal = Int(exactly: n.double) else {
                return nil
            }
            return ParsedTimeOfDay(hour: intVal, minute: 0, hasExplicitMinute: false)
        case .string(let s):
            let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.count == 4, trimmed.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }), let hhmm = Int(trimmed) {
                let hour = hhmm / 100
                let minute = hhmm % 100
                guard (0...24).contains(hour), (0...59).contains(minute) else { return nil }
                // Only exact 24:00 rolls over into next day 00:00; reject 24:01..24:59.
                if hour == 24 && minute != 0 { return nil }
                return ParsedTimeOfDay(hour: hour, minute: minute, hasExplicitMinute: true)
            }
            if !trimmed.isEmpty, trimmed.utf8.allSatisfy({ $0 >= 48 && $0 <= 57 }),
               let hour = Int(trimmed), (0...24).contains(hour) {
                return ParsedTimeOfDay(hour: hour, minute: 0, hasExplicitMinute: false)
            }
            return nil
        default:
            return nil
        }
    }

    private static func parseValidYYYYMMDD(_ dateYYYYMMDD: String, timeZone: TimeZone) -> (year: Int, month: Int, day: Int)? {
        let ascii = Array(dateYYYYMMDD.utf8)
        guard ascii.count == 8, ascii.allSatisfy({ $0 >= 48 && $0 <= 57 }) else { return nil }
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
        guard let noon = calendar.date(from: DateComponents(year: year, month: month, day: day, hour: 12)) else {
            return nil
        }
        let check = calendar.dateComponents([.year, .month, .day], from: noon)
        guard check.year == year, check.month == month, check.day == day else { return nil }
        return (year, month, day)
    }

    static func rollCivilDateHour(dateYYYYMMDD: String, hour: Int, timeZone: TimeZone) -> CivilSlot? {
        guard (0...24).contains(hour),
              let ymd = parseValidYYYYMMDD(dateYYYYMMDD, timeZone: timeZone) else {
            return nil
        }
        if hour == 24 {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = timeZone
            guard let noon = calendar.date(from: DateComponents(year: ymd.year, month: ymd.month, day: ymd.day, hour: 12)),
                  let nextDay = calendar.date(byAdding: .day, value: 1, to: noon) else {
                return nil
            }
            let next = calendar.dateComponents([.year, .month, .day], from: nextDay)
            guard let ny = next.year, let nm = next.month, let nd = next.day else { return nil }
            return CivilSlot(year: ny, month: nm, day: nd, hour: 0)
        }
        return CivilSlot(year: ymd.year, month: ymd.month, day: ymd.day, hour: hour)
    }

    /// Validates that the civil time exists in `timeZone` and returns its instant, keeping `second`.
    static func validateCivilSlot(
        _ rolled: CivilSlot,
        minute: Int,
        second: Int = 0,
        timeZone: TimeZone
    ) -> (slot: CivilSlot, instant: Date)? {
        guard (0...59).contains(minute), (0...59).contains(second) else { return nil }

        // Verify the civil (year, month, day, hour, minute, second) actually exists in `timeZone`
        // (rejects both 1-hour and 30-minute DST spring-forward gaps such as London 01:00 and Lord Howe 02:15).
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let targetComponents = DateComponents(
            year: rolled.year,
            month: rolled.month,
            day: rolled.day,
            hour: rolled.hour,
            minute: minute,
            second: second
        )
        guard let instant = calendar.date(from: targetComponents) else { return nil }
        let roundTrip = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: instant)
        guard roundTrip.year == rolled.year,
              roundTrip.month == rolled.month,
              roundTrip.day == rolled.day,
              roundTrip.hour == rolled.hour,
              roundTrip.minute == minute,
              roundTrip.second == second else {
            return nil
        }

        return (rolled, instant)
    }

    /// Strict local date-time text: `YYYY-MM-DD`, `YYYY.MM.DD` or `YYYYMMDD`, one space or `T`, then
    /// `HH:mm`, `HH:mm:ss` or `HH:mm:ss.f` (two ASCII digits each, a 1-9 digit fraction, minutes and
    /// seconds `00...59`, hours `00...24`, hour 24 only as `24:00`, `24:00:00` or a zero fraction).
    /// Anything else, including a zone suffix, is rejected.
    static func parseDateObjComponents(_ dateObj: String) -> (dateYYYYMMDD: String, hour: Int, minute: Int)? {
        guard let parsed = parseDateTimeText(dateObj), parsed.offsetSeconds == nil else { return nil }
        return (parsed.dateYYYYMMDD, parsed.hour, parsed.minute)
    }

    struct ParsedDateTimeText {
        let dateYYYYMMDD: String
        let hour: Int
        let minute: Int
        let second: Int
        /// Fraction of a second from `.f` (`0..<1`).
        let fraction: Double
        /// Seconds east of UTC from a trailing `Z` or `±HH:MM`; `nil` for a local civil time.
        let offsetSeconds: Int?
    }

    /// `parseDateObjComponents` grammar plus an optional ISO-8601 `Z` / `±HH:MM` zone suffix.
    static func parseDateTimeText(_ text: String) -> ParsedDateTimeText? {
        let bytes = Array(text.trimmingCharacters(in: .whitespacesAndNewlines).utf8)
        var index = 0
        func isDigit(_ byte: UInt8) -> Bool { byte >= 48 && byte <= 57 }
        func number(_ count: Int) -> Int? {
            guard index + count <= bytes.count else { return nil }
            var value = 0
            for offset in 0..<count {
                let byte = bytes[index + offset]
                guard isDigit(byte) else { return nil }
                value = value * 10 + Int(byte - 48)
            }
            index += count
            return value
        }
        func consume(_ byte: UInt8) -> Bool {
            guard index < bytes.count, bytes[index] == byte else { return false }
            index += 1
            return true
        }

        guard let year = number(4) else { return nil }
        var separator: UInt8?
        if index < bytes.count, bytes[index] == UInt8(ascii: "-") || bytes[index] == UInt8(ascii: ".") {
            separator = bytes[index]
            index += 1
        }
        guard let month = number(2) else { return nil }
        if let separator, !consume(separator) { return nil }
        guard let day = number(2) else { return nil }
        guard consume(UInt8(ascii: " ")) || consume(UInt8(ascii: "T")) else { return nil }
        guard let hour = number(2), consume(UInt8(ascii: ":")), let minute = number(2) else { return nil }
        var second = 0
        var fraction = 0.0
        if consume(UInt8(ascii: ":")) {
            guard let parsedSecond = number(2) else { return nil }
            second = parsedSecond
            if consume(UInt8(ascii: ".")) {
                var digits = 0
                var scale = 1.0
                while index < bytes.count, isDigit(bytes[index]), digits < 9 {
                    scale /= 10
                    fraction += Double(bytes[index] - 48) * scale
                    digits += 1
                    index += 1
                }
                guard digits > 0 else { return nil }
            }
        }
        var offsetSeconds: Int?
        if consume(UInt8(ascii: "Z")) {
            offsetSeconds = 0
        } else if index < bytes.count, bytes[index] == UInt8(ascii: "+") || bytes[index] == UInt8(ascii: "-") {
            let sign = bytes[index] == UInt8(ascii: "-") ? -1 : 1
            index += 1
            guard let offsetHour = number(2), consume(UInt8(ascii: ":")), let offsetMinute = number(2),
                  offsetHour <= 18, offsetMinute <= 59 else {
                return nil
            }
            offsetSeconds = sign * (offsetHour * 3_600 + offsetMinute * 60)
        }
        guard index == bytes.count,
              (1...12).contains(month), (1...31).contains(day),
              (0...24).contains(hour), (0...59).contains(minute), (0...59).contains(second) else {
            return nil
        }
        // Only exact 24:00 (or 24:00:00, with a zero fraction) rolls over into next day 00:00.
        if hour == 24 && (minute != 0 || second != 0 || fraction != 0) { return nil }
        return ParsedDateTimeText(
            dateYYYYMMDD: String(format: "%04d%02d%02d", year, month, day),
            hour: hour,
            minute: minute,
            second: second,
            fraction: fraction,
            offsetSeconds: offsetSeconds
        )
    }

    /// True when the civil minute occurs twice in `timeZone` (a DST fall-back fold).
    ///
    /// Checks each UTC offset the zone uses within a day of `instant`: the civil time is repeated when
    /// more than one offset maps it to an instant that really has that offset. (Foundation's
    /// `nextDate(repeatedTimePolicy:)` misreports 30-minute folds such as Australia/Lord_Howe.)
    static func isRepeatedCivilTime(
        _ slot: CivilSlot,
        minute: Int,
        second: Int = 0,
        instant: Date,
        timeZone: TimeZone
    ) -> Bool {
        guard let utc = TimeZone(secondsFromGMT: 0) else { return false }
        var utcCalendar = Calendar(identifier: .gregorian)
        utcCalendar.timeZone = utc
        guard let civilAsUTC = utcCalendar.date(from: DateComponents(
            year: slot.year, month: slot.month, day: slot.day, hour: slot.hour, minute: minute, second: second
        )) else {
            return false
        }
        let offsets = Set([-86_400.0, -43_200, 0, 43_200, 86_400].map { delta in
            timeZone.secondsFromGMT(for: instant.addingTimeInterval(delta))
        })
        let occurrences = Set(offsets.compactMap { offset -> Date? in
            let candidate = civilAsUTC.addingTimeInterval(-TimeInterval(offset))
            return timeZone.secondsFromGMT(for: candidate) == offset ? candidate : nil
        })
        return occurrences.count > 1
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
