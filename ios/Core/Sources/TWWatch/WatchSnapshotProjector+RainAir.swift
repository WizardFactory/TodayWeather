import Foundation
import TWDomain
import TWModel

/// Slice C (#3338) rain and air projection from the raw v000903 response.
///
/// Both read raw members before `WeatherConverter` reshapes them: the converter drops `shortest[]`,
/// the KMA/VC forecast publication markers and the per-pollutant observation series context.
extension WatchSnapshotProjector {
    // MARK: - Rain

    /// Projects fine `shortest[]` rows followed by coarse three-hour rows (KMA `short[]`, VC `hourly[]`)
    /// that start at or after the end of fine coverage, so a six-hour window can continue past
    /// the three (VC) or five-six (KMA) fine rows.
    ///
    /// VC coarse rows aggregate the slot hour with the two preceding hours and carry no bounds
    /// (`hasExplicitIntervalBounds == false`). VC never exposes a forecast issue time:
    /// `pubDate.VC` is a fetch marker, so `issuedAt` stays `nil` for every VC row.
    static func projectRain(raw: JSONValue, source: WatchWeatherSource, timeZone: TimeZone) -> WatchRainForecast? {
        guard source == .kma || source == .vc else { return nil }
        let fineRows = raw["shortest"]?.arrayValue
        let coarseRows = raw[source == .kma ? "short" : "hourly"]?.arrayValue
        guard fineRows != nil || coarseRows != nil else { return nil }

        let isKMA = source == .kma
        let fine = rainIntervals(
            fineRows ?? [],
            cadence: .hourly,
            source: source,
            fallbackIssue: isKMA ? parsePublication(raw["shortestPubDate"]) : nil,
            timeZone: timeZone
        )
        let allCoarse = rainIntervals(
            coarseRows ?? [],
            cadence: .threeHour,
            source: source,
            fallbackIssue: isKMA ? parsePublication(raw["shortPubDate"]) : nil,
            timeZone: timeZone
        )
        let coarse: [WatchRainInterval]
        if let fineEnd = fine.map(\.end).max() {
            coarse = allCoarse.filter { $0.start >= fineEnd }
        } else {
            coarse = allCoarse
        }
        let intervals = (fine + coarse).sorted { $0.start < $1.start }

        let issueTimes = intervals.map(\.issuedAt)
        let attributed = isKMA && !intervals.isEmpty && issueTimes.allSatisfy { $0 != nil }
        return WatchRainForecast(
            intervals: intervals,
            issuedAt: attributed ? issueTimes.compactMap { $0 }.min() : nil,
            hasAttributedForecastCycle: attributed
        )
    }

    private static func rainIntervals(
        _ rows: [JSONValue],
        cadence: WatchRainSourceCadence,
        source: WatchWeatherSource,
        fallbackIssue: Date?,
        timeZone: TimeZone
    ) -> [WatchRainInterval] {
        var seenStarts = Set<Date>()
        var intervals: [WatchRainInterval] = []
        for value in rows {
            // Rows without a valid local civil time (including the unconverted single VC
            // `shortest[]` row, DST gaps and malformed dates) cannot be placed and are dropped.
            guard let row = value.objectValue,
                  let start = parseCivilInstant(from: row, timeZone: timeZone)?.instant,
                  seenStarts.insert(start).inserted else {
                continue
            }
            let probabilityValue: JSONValue? = source == .kma
                ? row["pop"]
                : firstPresent(row["pop"], row["precProb"])
            intervals.append(WatchRainInterval(
                start: start,
                cadence: cadence,
                hasExplicitIntervalBounds: source == .kma,
                probability: rainProbability(probabilityValue),
                issuedAt: source == .kma ? (parsePublication(row["pubDate"]) ?? fallbackIssue) : nil,
                timeZone: timeZone
            ))
        }
        return intervals.sorted { $0.start < $1.start }
    }

    /// A finite number in `0...100`; everything else (absent, `null`, strings, NaN/Infinity, `-1`,
    /// `-100`, `> 100`) is unavailable. Accumulation fields never stand in for probability.
    static func rainProbability(_ value: JSONValue?) -> WatchRainProbability {
        guard case .number(let number)? = value,
              number.double.isFinite,
              (0.0...100.0).contains(number.double) else {
            return .unavailable
        }
        return .known(Int(number.double.rounded()))
    }

    private static func firstPresent(_ values: JSONValue?...) -> JSONValue? {
        values.first { value in
            guard let value else { return false }
            return !value.isNull
        } ?? nil
    }

    /// KMA publication marker: 12-digit KST `yyyyMMddHHmm` (string or integer) or `yyyy-MM-dd HH:mm` in KST.
    static func parsePublication(_ value: JSONValue?) -> Date? {
        switch value {
        case .string(let text)?:
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if let date = parseKSTKey(trimmed) { return date }
            guard let kst = TimeZone(identifier: kmaDefaultTimeZoneID) else { return nil }
            return parseLocalDateTime(trimmed, timeZone: kst)
        case .number(let number)?:
            guard number.isInteger else { return nil }
            return parseKSTKey(number.text)
        default:
            return nil
        }
    }

    /// Parses `yyyy-MM-dd HH:mm` (or `yyyy.MM.dd HH:mm`) strictly in `timeZone`, rolling exact `24:00`
    /// into the next local date and rejecting non-existent local times (DST gaps).
    static func parseLocalDateTime(_ text: String, timeZone: TimeZone) -> Date? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let parts = parseDateObjComponents(trimmed),
              let rolled = rollCivilDateHour(dateYYYYMMDD: parts.dateYYYYMMDD, hour: parts.hour, timeZone: timeZone) else {
            return nil
        }
        return validateCivilSlot(rolled, minute: parts.minute, timeZone: timeZone)?.instant
    }

    // MARK: - Air

    private static let gradeLabels: [String: String] = [
        "LOC_GOOD": "좋음",
        "LOC_MODERATE": "보통",
        "LOC_UNHEALTHY_FOR_SENSITIVE_GROUPS": "민감군주의",
        "LOC_UNHEALTHY": "나쁨",
        "LOC_VERY_UNHEALTHY": "매우나쁨",
        "LOC_HAZARDOUS": "위험",
    ]

    /// Projects PM2.5/PM10 from ONE self-consistent record, never mixing two records:
    /// - KMA: `airInfoList[0]` (station list) when it has `last`, else `current.arpltn`.
    /// - VC: `airInfo.last`; the shell `airInfo` VC always emits is ignored unless a pollutant has a
    ///   valid value or grade.
    /// Grades are labelled only under the response's own validated standard (`units.airUnit`).
    static func projectAir(
        raw: JSONValue,
        converted: JSONObject,
        source: WatchWeatherSource,
        units: WatchUnits,
        timeZone: TimeZone
    ) -> WatchAirQualityReading? {
        let standard = AirQuality.standard(units.airUnit)
        let standardID = standard == nil ? nil : units.airUnit

        switch source {
        case .kma:
            guard let kst = TimeZone(identifier: kmaDefaultTimeZoneID) else { return nil }
            if let station = raw["airInfoList"]?.arrayValue?.first?.objectValue,
               let last = station["last"]?.objectValue {
                let series = station["pollutants"]?.objectValue
                let shared = kmaSharedObservationTime(last, timeZone: kst)
                func reading(_ pollutant: WatchPollutant) -> WatchPollutantReading? {
                    let observedAt: Date?
                    if case .array(let rows)? = series?[pollutant.rawValue]?["hourly"] {
                        // A present series is authoritative: no valid observed row means unknown time.
                        observedAt = latestObservedTime(rows, timeZone: kst)
                    } else {
                        observedAt = shared
                    }
                    return pollutantReading(last, pollutant, standard: standard, observedAt: observedAt)
                }
                return airReading(
                    standardID: standardID,
                    source: nonEmptyString(station["source"]) ?? nonEmptyString(last["source"]),
                    stationName: nonEmptyString(last["stationName"]),
                    pm25: reading(.pm25),
                    pm10: reading(.pm10)
                )
            }
            guard let arpltn = raw["current"]?["arpltn"]?.objectValue else { return nil }
            let shared = kmaSharedObservationTime(arpltn, timeZone: kst)
            return airReading(
                standardID: standardID,
                source: nonEmptyString(arpltn["source"]),
                stationName: nonEmptyString(arpltn["stationName"]),
                pm25: pollutantReading(arpltn, .pm25, standard: standard, observedAt: shared),
                pm10: pollutantReading(arpltn, .pm10, standard: standard, observedAt: shared)
            )

        case .vc:
            let airInfo = raw["airInfo"]?.objectValue ?? converted["airInfo"]?.objectValue
            guard let last = airInfo?["last"]?.objectValue else { return nil }
            // Only the record's shared local `dataTime`; never fetch time, `pubDate.VC` or `current.dateObj`.
            let shared = last["dataTime"]?.stringValue.flatMap { parseLocalDateTime($0, timeZone: timeZone) }
            return airReading(
                standardID: standardID,
                source: nonEmptyString(airInfo?["source"]) ?? nonEmptyString(last["source"]),
                stationName: nonEmptyString(last["stationName"]),
                pm25: pollutantReading(last, .pm25, standard: standard, observedAt: shared),
                pm10: pollutantReading(last, .pm10, standard: standard, observedAt: shared)
            )

        case .unknown:
            return nil
        }
    }

    private static func airReading(
        standardID: String?,
        source: String?,
        stationName: String?,
        pm25: WatchPollutantReading?,
        pm10: WatchPollutantReading?
    ) -> WatchAirQualityReading? {
        guard pm25 != nil || pm10 != nil else { return nil }
        return WatchAirQualityReading(
            standardID: standardID,
            source: source,
            stationName: stationName,
            pm25: pm25,
            pm10: pm10
        )
    }

    /// A pollutant is present only when its own value or grade is valid.
    private static func pollutantReading(
        _ record: JSONObject,
        _ pollutant: WatchPollutant,
        standard: AirStandard?,
        observedAt: Date?
    ) -> WatchPollutantReading? {
        let code = pollutant.rawValue
        let concentration = finiteNumber(record["\(code)Value"]).flatMap { $0 >= 0 ? $0 : nil }
        var grade: Int?
        var gradeText: String?
        if let standard,
           case .number(let number)? = record["\(code)Grade"],
           number.double.isFinite,
           let index = Int(exactly: number.double),
           (1...standard.grades.count).contains(index),
           let label = gradeLabels[standard.grades[index - 1].str] {
            grade = index
            gradeText = label
        }
        guard concentration != nil || grade != nil else { return nil }
        return WatchPollutantReading(
            pollutant: pollutant,
            concentration: concentration,
            unit: AirQuality.codeUnit(code),
            grade: grade,
            gradeText: gradeText,
            observedAt: observedAt
        )
    }

    /// Latest `hourly[]` row with a finite, non-negative `val` and no `pubDate` (forecast rows carry one).
    private static func latestObservedTime(_ rows: [JSONValue], timeZone: TimeZone) -> Date? {
        var latest: Date?
        for value in rows {
            guard let row = value.objectValue,
                  row["pubDate"] == nil || row["pubDate"]?.isNull == true,
                  let val = finiteNumber(row["val"]), val >= 0,
                  let text = row["date"]?.stringValue,
                  let instant = parseLocalDateTime(text, timeZone: timeZone) else {
                continue
            }
            if latest.map({ instant > $0 }) ?? true {
                latest = instant
            }
        }
        return latest
    }

    /// KMA record time: local KST `dataTime` (with `24:00` rollover), else the record's absolute `date`.
    private static func kmaSharedObservationTime(_ record: JSONObject, timeZone: TimeZone) -> Date? {
        if let text = record["dataTime"]?.stringValue,
           let local = parseLocalDateTime(text, timeZone: timeZone) {
            return local
        }
        guard let text = record["date"]?.stringValue else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: text) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: text)
    }

    private static func nonEmptyString(_ value: JSONValue?) -> String? {
        guard let text = value?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
            return nil
        }
        return text
    }
}
