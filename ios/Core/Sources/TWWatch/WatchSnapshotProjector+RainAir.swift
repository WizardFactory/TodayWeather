import Foundation
import TWDomain
import TWModel

/// Slice C (#3338) rain and air projection from the raw v000903 response.
///
/// Both read raw members before `WeatherConverter` reshapes them: the converter drops `shortest[]`,
/// the KMA/VC forecast publication markers and the per-pollutant observation series context.
extension WatchSnapshotProjector {
    // MARK: - Rain

    /// Projects fine `shortest[]` rows and coarse three-hour rows (KMA `short[]`, VC `hourly[]`), each
    /// with its own full coverage (`coverageStart == start`, `coverageEnd == end`).
    ///
    /// Overlaps are resolved when the forecast is shown, not here (`WatchRainFormatter`): fine and
    /// coarse rows can come from different forecast cycles, so a coarse row hidden under a fine row
    /// must still be in the snapshot when that fine row's cycle can no longer be reused.
    ///
    /// The server builds a VC `hourly[]` slot at hour H from H, H-1 and H-2, so a VC coarse row covers
    /// `H-2h ..< H+1h`, is displayed at H and carries no bounds (`hasExplicitIntervalBounds == false`).
    /// VC never exposes a forecast issue time: `pubDate.VC` is a fetch marker, so `issuedAt` stays `nil`.
    ///
    /// Every row keeps its own `issuedAt`; the formatter judges each row by its own cycle. The
    /// forecast-level attribution and issue time consider only rows that have not ended at
    /// `fetchedAt`, so an ended row from an older cycle neither withholds attribution nor drags the
    /// issue time back.
    static func projectRain(
        raw: JSONValue,
        source: WatchWeatherSource,
        timeZone: TimeZone,
        fetchedAt: Date
    ) -> WatchRainForecast? {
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
        let intervals = sortedForWindow(fine + allCoarse)

        let issueTimes = intervals.filter { $0.coverageEnd > fetchedAt }.map(\.issuedAt)
        let attributed = isKMA && !issueTimes.isEmpty && issueTimes.allSatisfy { $0 != nil }
        return WatchRainForecast(
            intervals: intervals,
            issuedAt: attributed ? issueTimes.compactMap { $0 }.min() : nil,
            hasAttributedForecastCycle: attributed
        )
    }

    /// Fine rows as given; each coarse row narrowed to its first through last span outside the union
    /// of fine rows (`coverageStart..<coverageEnd`), or dropped when the fine rows cover it entirely.
    /// Coverage is recomputed from each row's own `start..<end`. No uncovered span that a coarse row
    /// covers becomes a false gap: before, between or after the fine rows.
    static func resolveOverlaps(_ intervals: [WatchRainInterval]) -> [WatchRainInterval] {
        let fine = intervals.filter { $0.cadence == .hourly }
        let fineUnion = mergedSpans(fine.map { ($0.start, $0.end) })
        let ownFine = fine.map { $0.covering(from: $0.start, to: $0.end) }
        let coarse = intervals.filter { $0.cadence != .hourly }.compactMap { row -> WatchRainInterval? in
            let uncovered = subtract(fineUnion, from: (row.start, row.end))
            guard let first = uncovered.first, let last = uncovered.last else { return nil }
            return row.covering(from: first.start, to: last.end)
        }
        return sortedForWindow(ownFine + coarse)
    }

    /// Sorted, disjoint union of half-open spans.
    static func mergedSpans(_ spans: [(start: Date, end: Date)]) -> [(start: Date, end: Date)] {
        var merged: [(start: Date, end: Date)] = []
        for span in spans.filter({ $0.start < $0.end }).sorted(by: { $0.start < $1.start }) {
            if let last = merged.last, span.start <= last.end {
                merged[merged.count - 1].end = max(last.end, span.end)
            } else {
                merged.append(span)
            }
        }
        return merged
    }

    /// The parts of `span` that `union` (sorted, disjoint) does not cover, in order.
    static func subtract(_ union: [(start: Date, end: Date)], from span: (start: Date, end: Date)) -> [(start: Date, end: Date)] {
        var remaining: [(start: Date, end: Date)] = []
        var cursor = span.start
        for covered in union where covered.end > cursor && covered.start < span.end {
            if covered.start > cursor {
                remaining.append((cursor, covered.start))
            }
            cursor = max(cursor, covered.end)
        }
        if cursor < span.end {
            remaining.append((cursor, span.end))
        }
        return remaining
    }

    /// Window order: coverage start, then fine before coarse, then source start.
    static func sortedForWindow(_ intervals: [WatchRainInterval]) -> [WatchRainInterval] {
        intervals.sorted { lhs, rhs in
            if lhs.coverageStart != rhs.coverageStart { return lhs.coverageStart < rhs.coverageStart }
            let lhsRank = lhs.cadence == .hourly ? 0 : 1
            let rhsRank = rhs.cadence == .hourly ? 0 : 1
            if lhsRank != rhsRank { return lhsRank < rhsRank }
            return lhs.start < rhs.start
        }
    }

    private static func rainIntervals(
        _ rows: [JSONValue],
        cadence: WatchRainSourceCadence,
        source: WatchWeatherSource,
        fallbackIssue: Date?,
        timeZone: TimeZone
    ) -> [WatchRainInterval] {
        var seenIDs = Set<String>()
        var intervals: [WatchRainInterval] = []
        for value in rows {
            // Rows without a single valid instant (the unconverted single VC `shortest[]` row, DST gaps,
            // fall-back repeated local times without absolute evidence, malformed dates) are dropped.
            // Row instants are whole seconds, the precision of interval identifiers: of several rows
            // within one second (`05:30:00.125Z`, `05:30:00.875Z`) only the first is kept.
            guard let row = value.objectValue,
                  let parsed = parseRowInstant(row, timeZone: timeZone) else {
                continue
            }
            // The identifier derives from the row's own time (`displayTime`), so deduplicate on it.
            let rowTime = Date(timeIntervalSince1970: TimeInterval(WatchRainInterval.epochKey(parsed)))
            guard seenIDs.insert(WatchRainInterval.identifier(start: rowTime, cadence: cadence)).inserted else {
                continue
            }
            let isVCCoarse = source == .vc && cadence == .threeHour
            let start = isVCCoarse ? rowTime.addingTimeInterval(-2 * 3_600) : rowTime
            let probabilityValue: JSONValue? = source == .kma
                ? row["pop"]
                : firstPresent(row["pop"], row["precProb"])
            let end = isVCCoarse ? rowTime.addingTimeInterval(3_600) : rowTime.addingTimeInterval(cadence.duration)
            intervals.append(WatchRainInterval(
                start: start,
                end: end,
                displayTime: rowTime,
                cadence: cadence,
                hasExplicitIntervalBounds: source == .kma,
                probability: rainProbability(probabilityValue),
                issuedAt: source == .kma ? (parsePublication(row["pubDate"]) ?? fallbackIssue) : nil,
                timeZone: timeZone
            ))
        }
        return intervals.sorted { $0.start < $1.start }
    }

    /// The row's absolute instant: an epoch field (`forecastAtMs` milliseconds, `datetimeEpoch`
    /// seconds) or an ISO-8601 `dateObj`/`date` with a `Z`/`±HH:MM` offset first, so both rows of a
    /// fall-back fold stay distinct; otherwise the unambiguous local civil time.
    ///
    /// An epoch outside 2000-01-01 ..< 2100-01-01 is not forecast evidence and drops the row.
    static func parseRowInstant(_ row: JSONObject, timeZone: TimeZone) -> Date? {
        if let milliseconds = finiteNumber(row["forecastAtMs"]) {
            return supportedEpoch(milliseconds / 1_000)
        }
        if let seconds = finiteNumber(row["datetimeEpoch"]) {
            return supportedEpoch(seconds)
        }
        for key in ["dateObj", "date"] {
            if let text = row[key]?.stringValue, let instant = parseOffsetDateTime(text) {
                return instant
            }
        }
        return parseCivilInstant(from: row, timeZone: timeZone)?.instant
    }

    static let supportedEpochRange: ClosedRange<Double> = 946_684_800...4_102_444_800

    private static func supportedEpoch(_ seconds: Double) -> Date? {
        let floored = seconds.rounded(.down)
        guard floored.isFinite, supportedEpochRange.contains(floored), Int64(exactly: floored) != nil else {
            return nil
        }
        return Date(timeIntervalSince1970: floored)
    }

    /// An ISO-8601 local date-time with an explicit `Z` or `±HH:MM` offset; `nil` without one.
    static func parseOffsetDateTime(_ text: String) -> Date? {
        guard let parsed = parseDateTimeText(text),
              let offset = parsed.offsetSeconds,
              let utc = TimeZone(secondsFromGMT: 0),
              let rolled = rollCivilDateHour(dateYYYYMMDD: parsed.dateYYYYMMDD, hour: parsed.hour, timeZone: utc),
              let civil = validateCivilSlot(rolled, minute: parsed.minute, timeZone: utc) else {
            return nil
        }
        return civil.instant.addingTimeInterval(TimeInterval(parsed.second - offset) + parsed.fraction)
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

    /// Parses a strict local date-time (`parseDateObjComponents` grammar) in `timeZone`, rolling exact
    /// `24:00` into the next local date and rejecting non-existent (DST gap) and repeated (fall-back
    /// fold) local times, which have no single instant.
    static func parseLocalDateTime(_ text: String, timeZone: TimeZone) -> Date? {
        guard let parts = parseDateTimeText(text), parts.offsetSeconds == nil,
              let rolled = rollCivilDateHour(dateYYYYMMDD: parts.dateYYYYMMDD, hour: parts.hour, timeZone: timeZone),
              let civil = validateCivilSlot(rolled, minute: parts.minute, second: parts.second, timeZone: timeZone),
              !isRepeatedCivilTime(
                  civil.slot,
                  minute: parts.minute,
                  second: parts.second,
                  instant: civil.instant,
                  timeZone: timeZone
              ) else {
            return nil
        }
        return civil.instant.addingTimeInterval(parts.fraction)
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
    /// - KMA: the `airInfoList[0]` (station list) reading when it yields one, else the whole `current.arpltn`.
    /// - VC: `airInfo.last`; the shell `airInfo` VC always emits is ignored unless a pollutant has a
    ///   valid value or grade.
    /// Grades are labelled only under the response's own echoed standard (raw `units.airUnit`); a
    /// missing, empty or unsupported echo keeps concentrations and times but drops every grade.
    static func projectAir(
        raw: JSONValue,
        converted: JSONObject,
        source: WatchWeatherSource,
        timeZone: TimeZone
    ) -> WatchAirQualityReading? {
        let echoedAirUnit = raw["units"]?["airUnit"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines)
        let standard = echoedAirUnit.flatMap { $0.isEmpty ? nil : AirQuality.standard($0) }
        let standardID = standard == nil ? nil : echoedAirUnit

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
                if let stationReading = airReading(
                    standardID: standardID,
                    source: nonEmptyString(station["source"]) ?? nonEmptyString(last["source"]),
                    stationName: nonEmptyString(last["stationName"]),
                    pm25: reading(.pm25),
                    pm10: reading(.pm10)
                ) {
                    return stationReading
                }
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
