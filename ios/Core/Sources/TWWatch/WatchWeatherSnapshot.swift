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

    public init(
        currentTemperature: Double?,
        temperatureUnit: String,
        temperatureObservedAt: Date?,
        observationSource: String?,
        observationStationID: String?,
        yesterdayComparison: WatchYesterdayComparison?,
        dailyRange: WatchDailyTemperatureRange?,
        skyIcon: String?,
        weatherSummary: String?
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
    }
}

public struct WatchWeatherSnapshot: Codable, Hashable, Sendable {
    public static let currentSchemaVersion = 1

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
        departure: WatchDepartureReading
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
    }

    public func freshness(at now: Date) -> WatchFreshness {
        WatchFreshness.evaluate(observedAt: departure.temperatureObservedAt, now: now)
    }
}

public enum WatchProjectionError: Error, Equatable, Sendable {
    case unparseablePayload
    case invalidTimeZone(String?)
    case unitMismatch(expected: WatchUnits, actual: WatchUnits)
}
