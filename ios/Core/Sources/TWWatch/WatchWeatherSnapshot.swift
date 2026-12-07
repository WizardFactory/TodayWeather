import Foundation

public enum WatchWeatherSource: String, Codable, Hashable, Sendable {
    case kma = "KMA"
    case vc = "VC"
    case unknown
}

public enum WatchTemperatureDirection: String, Codable, Hashable, Sendable {
    case warmer
    case colder
    case same
}

public struct WatchYesterdayComparison: Codable, Hashable, Sendable {
    public let delta: Double
    public let direction: WatchTemperatureDirection
    public let temperatureUnit: String
    public let yesterdayDate: String
    public let yesterdayHour: Int

    public init(
        delta: Double,
        direction: WatchTemperatureDirection,
        temperatureUnit: String,
        yesterdayDate: String,
        yesterdayHour: Int
    ) {
        self.delta = delta
        self.direction = direction
        self.temperatureUnit = temperatureUnit
        self.yesterdayDate = yesterdayDate
        self.yesterdayHour = yesterdayHour
    }
}

public struct WatchDailyTemperatureRange: Codable, Hashable, Sendable {
    public let low: Double?
    public let high: Double?
    public let civilDate: String?

    public init(low: Double?, high: Double?, civilDate: String? = nil) {
        self.low = low
        self.high = high
        self.civilDate = civilDate
    }
}

public struct WatchDepartureReading: Codable, Hashable, Sendable {
    public let currentTemperature: Double?
    public let temperatureUnit: String
    public let temperatureObservedAt: Date?
    public let observationSource: String?
    public let observationStationID: String?
    public let yesterdayComparison: WatchYesterdayComparison?
    public let dailyRange: WatchDailyTemperatureRange?
    public let skyIcon: String?
    public let weatherSummary: String?
    public let weatherDescription: String?

    public init(
        currentTemperature: Double?,
        temperatureUnit: String,
        temperatureObservedAt: Date?,
        observationSource: String?,
        observationStationID: String?,
        yesterdayComparison: WatchYesterdayComparison?,
        dailyRange: WatchDailyTemperatureRange?,
        skyIcon: String?,
        weatherSummary: String?,
        weatherDescription: String? = nil
    ) {
        self.currentTemperature = currentTemperature
        self.temperatureUnit = temperatureUnit
        self.temperatureObservedAt = temperatureObservedAt
        self.observationSource = observationSource
        self.observationStationID = observationStationID
        self.yesterdayComparison = yesterdayComparison
        self.dailyRange = dailyRange
        self.skyIcon = skyIcon
        self.weatherSummary = weatherSummary
        self.weatherDescription = weatherDescription
    }
}

public enum WatchRainSourceCadence: String, Codable, Hashable, Sendable {
    /// Fine one-hour rows from raw `shortest[]`.
    case hourly
    /// Coarse three-hour rows from raw KMA `short[]` or VC `hourly[]`.
    case threeHour

    public var duration: TimeInterval {
        switch self {
        case .hourly: 3_600
        case .threeHour: 10_800
        }
    }
}

/// Precipitation probability of one forecast interval. A missing, `null`, non-numeric, non-finite or
/// out-of-range (`< 0`, `> 100`) source value is `.unavailable`; it is never collapsed into `0`.
public enum WatchRainProbability: Codable, Hashable, Sendable {
    case known(Int)
    case unavailable

    public var knownValue: Int? {
        if case .known(let value) = self { return value }
        return nil
    }
}

/// One forecast interval in the place's validated IANA time zone.
///
/// `start..<end` is the span the source value describes. `displayTime` is the source row's own
/// time (the label of a VC slot whose value aggregates earlier hours). `coverageStart..<coverageEnd`
/// is the part of the window this interval supplies once finer intervals cover the rest of it. The
/// snapshot stores each row with its full span; the formatter derives coverage at display time from
/// the rows whose forecast cycle is still reusable (`WatchSnapshotProjector.resolveOverlaps`).
public struct WatchRainInterval: Codable, Hashable, Identifiable, Sendable {
    /// `displayTime` epoch seconds plus cadence, unique across DST fall-back repeated local hours.
    public let id: String
    public let start: Date
    public let end: Date
    /// The source row's own instant. Equal to `start` for KMA rows; the slot hour for VC coarse rows.
    public let displayTime: Date
    /// First instant this interval supplies the window (`>= start`); later than `start` only for a
    /// coarse interval whose beginning fine intervals already cover.
    public let coverageStart: Date
    /// End of the span this interval supplies (`<= end`); earlier than `end` only for a coarse
    /// interval whose end fine intervals already cover.
    public let coverageEnd: Date
    /// Civil fields of `displayTime` in the place's time zone.
    public let civilDate: String
    public let localHour: Int
    public let localMinute: Int
    public let cadence: WatchRainSourceCadence
    /// KMA rows describe a bounded interval; VC rows only identify a forecast slot.
    public let hasExplicitIntervalBounds: Bool
    public let probability: WatchRainProbability
    /// Attributable forecast issue time (KMA only). VC fetch markers are never issue times.
    public let issuedAt: Date?

    public init(
        id: String,
        start: Date,
        end: Date,
        displayTime: Date? = nil,
        coverageStart: Date? = nil,
        coverageEnd: Date? = nil,
        civilDate: String,
        localHour: Int,
        localMinute: Int,
        cadence: WatchRainSourceCadence,
        hasExplicitIntervalBounds: Bool,
        probability: WatchRainProbability,
        issuedAt: Date?
    ) {
        self.id = id
        self.start = start
        self.end = end
        self.displayTime = displayTime ?? start
        self.coverageStart = coverageStart ?? start
        self.coverageEnd = coverageEnd ?? end
        self.civilDate = civilDate
        self.localHour = localHour
        self.localMinute = localMinute
        self.cadence = cadence
        self.hasExplicitIntervalBounds = hasExplicitIntervalBounds
        self.probability = probability
        self.issuedAt = issuedAt
    }

    /// Builds an interval spanning `start` plus one cadence, displayed at `start`.
    public init(
        start: Date,
        cadence: WatchRainSourceCadence,
        hasExplicitIntervalBounds: Bool,
        probability: WatchRainProbability,
        issuedAt: Date?,
        timeZone: TimeZone
    ) {
        self.init(
            start: start,
            end: start.addingTimeInterval(cadence.duration),
            displayTime: start,
            cadence: cadence,
            hasExplicitIntervalBounds: hasExplicitIntervalBounds,
            probability: probability,
            issuedAt: issuedAt,
            timeZone: timeZone
        )
    }

    /// Builds an interval whose civil fields and identifier derive from `displayTime` in `timeZone`.
    public init(
        start: Date,
        end: Date,
        displayTime: Date,
        coverageStart: Date? = nil,
        cadence: WatchRainSourceCadence,
        hasExplicitIntervalBounds: Bool,
        probability: WatchRainProbability,
        issuedAt: Date?,
        timeZone: TimeZone
    ) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let comps = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: displayTime)
        self.init(
            id: Self.identifier(start: displayTime, cadence: cadence),
            start: start,
            end: end,
            displayTime: displayTime,
            coverageStart: coverageStart ?? start,
            civilDate: String(format: "%04d-%02d-%02d", comps.year ?? 0, comps.month ?? 0, comps.day ?? 0),
            localHour: comps.hour ?? 0,
            localMinute: comps.minute ?? 0,
            cadence: cadence,
            hasExplicitIntervalBounds: hasExplicitIntervalBounds,
            probability: probability,
            issuedAt: issuedAt
        )
    }

    private enum CodingKeys: String, CodingKey {
        case id, start, end, displayTime, coverageStart, coverageEnd, civilDate, localHour, localMinute
        case cadence, hasExplicitIntervalBounds, probability, issuedAt
    }

    /// Intervals cached before `displayTime`/`coverageStart`/`coverageEnd` existed decode them as
    /// `start`, `start` and `end`.
    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let start = try container.decode(Date.self, forKey: .start)
        let end = try container.decode(Date.self, forKey: .end)
        self.init(
            id: try container.decode(String.self, forKey: .id),
            start: start,
            end: end,
            displayTime: try container.decodeIfPresent(Date.self, forKey: .displayTime) ?? start,
            coverageStart: try container.decodeIfPresent(Date.self, forKey: .coverageStart) ?? start,
            coverageEnd: try container.decodeIfPresent(Date.self, forKey: .coverageEnd) ?? end,
            civilDate: try container.decode(String.self, forKey: .civilDate),
            localHour: try container.decode(Int.self, forKey: .localHour),
            localMinute: try container.decode(Int.self, forKey: .localMinute),
            cadence: try container.decode(WatchRainSourceCadence.self, forKey: .cadence),
            hasExplicitIntervalBounds: try container.decode(Bool.self, forKey: .hasExplicitIntervalBounds),
            probability: try container.decode(WatchRainProbability.self, forKey: .probability),
            issuedAt: try container.decodeIfPresent(Date.self, forKey: .issuedAt)
        )
    }

    /// A copy that supplies the window only over `coverageStart..<coverageEnd`.
    public func covering(from coverageStart: Date, to coverageEnd: Date) -> WatchRainInterval {
        WatchRainInterval(
            id: id,
            start: start,
            end: end,
            displayTime: displayTime,
            coverageStart: coverageStart,
            coverageEnd: coverageEnd,
            civilDate: civilDate,
            localHour: localHour,
            localMinute: localMinute,
            cadence: cadence,
            hasExplicitIntervalBounds: hasExplicitIntervalBounds,
            probability: probability,
            issuedAt: issuedAt
        )
    }

    public static func identifier(start: Date, cadence: WatchRainSourceCadence) -> String {
        "\(epochKey(start))-\(cadence.rawValue)"
    }

    /// Whole epoch seconds of `date`, clamped to `Int64`, so no `Date` can trap an identifier.
    public static func epochKey(_ date: Date) -> Int64 {
        let seconds = date.timeIntervalSince1970.rounded(.down)
        guard seconds.isFinite else { return seconds.isNaN ? 0 : (seconds > 0 ? .max : .min) }
        if let exact = Int64(exactly: seconds) { return exact }
        return seconds > 0 ? .max : .min
    }
}

public struct WatchRainForecast: Codable, Hashable, Sendable {
    public let intervals: [WatchRainInterval]
    /// Oldest attributable issue time among the intervals not yet ended at fetch time, when every one
    /// of them is attributable. Intervals keep their own `issuedAt`; this lends to those without one.
    public let issuedAt: Date?
    /// True only when the forecast cycle of every interval not yet ended at fetch time is attributable
    /// (KMA publication times).
    public let hasAttributedForecastCycle: Bool

    public init(intervals: [WatchRainInterval], issuedAt: Date?, hasAttributedForecastCycle: Bool) {
        self.intervals = intervals
        self.issuedAt = issuedAt
        self.hasAttributedForecastCycle = hasAttributedForecastCycle
    }
}

public enum WatchPollutant: String, Codable, Hashable, CaseIterable, Sendable {
    case pm25
    case pm10

    public var sibling: WatchPollutant {
        switch self {
        case .pm25: .pm10
        case .pm10: .pm25
        }
    }
}

public struct WatchPollutantReading: Codable, Hashable, Sendable {
    public let pollutant: WatchPollutant
    /// Finite, non-negative concentration, or `nil`.
    public let concentration: Double?
    public let unit: String
    /// 1-based grade validated against the response's stated standard, or `nil`.
    public let grade: Int?
    /// Korean grade label of `grade` under that standard, or `nil`.
    public let gradeText: String?
    /// This pollutant's own observation time; never a download or fetch time.
    public let observedAt: Date?

    public init(
        pollutant: WatchPollutant,
        concentration: Double?,
        unit: String,
        grade: Int?,
        gradeText: String?,
        observedAt: Date?
    ) {
        self.pollutant = pollutant
        self.concentration = concentration
        self.unit = unit
        self.grade = grade
        self.gradeText = gradeText
        self.observedAt = observedAt
    }
}

/// One self-consistent air record (KMA station list, KMA `current.arpltn` or VC `airInfo.last`).
public struct WatchAirQualityReading: Codable, Hashable, Sendable {
    /// The validated `units.airUnit` standard, or `nil` when the standard is unknown.
    public let standardID: String?
    public let source: String?
    public let stationName: String?
    public let pm25: WatchPollutantReading?
    public let pm10: WatchPollutantReading?

    public init(
        standardID: String?,
        source: String?,
        stationName: String?,
        pm25: WatchPollutantReading?,
        pm10: WatchPollutantReading?
    ) {
        self.standardID = standardID
        self.source = source
        self.stationName = stationName
        self.pm25 = pm25
        self.pm10 = pm10
    }

    public func reading(for pollutant: WatchPollutant) -> WatchPollutantReading? {
        switch pollutant {
        case .pm25: pm25
        case .pm10: pm10
        }
    }
}

public struct WatchWeatherSnapshot: Codable, Hashable, Sendable {
    /// Version 2 adds optional `rain` and `air`; version 1 snapshots decode with both absent.
    public static let currentSchemaVersion = 2

    public let schemaVersion: Int
    public let placeID: String
    public let selection: WatchPlaceSelection
    public let requestIdentity: String
    public let resolvedName: String
    public let resolvedAddress: String?
    public let country: String?
    public let coordinate: WatchCoordinate?
    public let timeZoneID: String
    public let units: WatchUnits
    public let source: WatchWeatherSource
    public let fetchedAt: Date
    public let departure: WatchDepartureReading
    public let rain: WatchRainForecast?
    public let air: WatchAirQualityReading?

    public init(
        schemaVersion: Int = WatchWeatherSnapshot.currentSchemaVersion,
        placeID: String,
        selection: WatchPlaceSelection,
        requestIdentity: String,
        resolvedName: String,
        resolvedAddress: String?,
        country: String?,
        coordinate: WatchCoordinate?,
        timeZoneID: String,
        units: WatchUnits,
        source: WatchWeatherSource,
        fetchedAt: Date,
        departure: WatchDepartureReading,
        rain: WatchRainForecast? = nil,
        air: WatchAirQualityReading? = nil
    ) {
        self.schemaVersion = schemaVersion
        self.placeID = placeID
        self.selection = selection
        self.requestIdentity = requestIdentity
        self.resolvedName = resolvedName
        self.resolvedAddress = resolvedAddress
        self.country = country
        self.coordinate = coordinate
        self.timeZoneID = timeZoneID
        self.units = units
        self.source = source
        self.fetchedAt = fetchedAt
        self.departure = departure
        self.rain = rain
        self.air = air
    }

    private enum CodingKeys: String, CodingKey {
        case schemaVersion, placeID, selection, requestIdentity, resolvedName, resolvedAddress, country
        case coordinate, timeZoneID, units, source, fetchedAt, departure, rain, air
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            schemaVersion: try container.decode(Int.self, forKey: .schemaVersion),
            placeID: try container.decode(String.self, forKey: .placeID),
            selection: try container.decode(WatchPlaceSelection.self, forKey: .selection),
            requestIdentity: try container.decode(String.self, forKey: .requestIdentity),
            resolvedName: try container.decode(String.self, forKey: .resolvedName),
            resolvedAddress: try container.decodeIfPresent(String.self, forKey: .resolvedAddress),
            country: try container.decodeIfPresent(String.self, forKey: .country),
            coordinate: try container.decodeIfPresent(WatchCoordinate.self, forKey: .coordinate),
            timeZoneID: try container.decode(String.self, forKey: .timeZoneID),
            units: try container.decode(WatchUnits.self, forKey: .units),
            source: try container.decode(WatchWeatherSource.self, forKey: .source),
            fetchedAt: try container.decode(Date.self, forKey: .fetchedAt),
            departure: try container.decode(WatchDepartureReading.self, forKey: .departure),
            rain: try container.decodeIfPresent(WatchRainForecast.self, forKey: .rain),
            air: try container.decodeIfPresent(WatchAirQualityReading.self, forKey: .air)
        )
    }

    /// Current-temperature freshness. An unknown observation time expires once the fetch is older
    /// than three hours (`WatchFreshness.evaluate(observedAt:fetchedAt:now:)`).
    public func freshness(at now: Date) -> WatchFreshness {
        WatchFreshness.evaluate(observedAt: departure.temperatureObservedAt, fetchedAt: fetchedAt, now: now)
    }

    /// The next current-temperature freshness transition after `now`.
    public func nextFreshnessTransition(after now: Date) -> Date? {
        WatchFreshness.nextTransition(observedAt: departure.temperatureObservedAt, fetchedAt: fetchedAt, now: now)
    }

    /// The validated IANA zone recorded at projection time.
    public var placeTimeZone: TimeZone {
        TimeZone(identifier: timeZoneID) ?? TimeZone(identifier: "Asia/Seoul") ?? .gmt
    }
}

public enum WatchProjectionError: Error, Equatable, Sendable {
    case unparseablePayload
    case invalidTimeZone(String?)
    case unitMismatch(expected: WatchUnits, actual: WatchUnits)
}
