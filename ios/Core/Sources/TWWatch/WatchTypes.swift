import Foundation
import TWDomain
import TWModel

public struct WatchCoordinate: Codable, Hashable, Sendable {
    public let lat: Double
    public let long: Double

    public init(lat: Double, long: Double) {
        self.lat = lat
        self.long = long
    }

    public var normalized: WatchCoordinate {
        let pair = GeoLocation.normalize(lat: lat, long: long)
        return WatchCoordinate(lat: pair.lat, long: pair.long)
    }
}

public enum WatchPlaceSelection: Codable, Hashable, Sendable {
    case currentLocation
    case saved(id: String, name: String, lat: Double?, long: Double?, address: String?)

    public static let currentLocationID = "current"

    public var id: String {
        switch self {
        case .currentLocation: Self.currentLocationID
        case .saved(let id, _, _, _, _): id
        }
    }

    public var isCurrentLocation: Bool {
        if case .currentLocation = self { return true }
        return false
    }

    public var displayName: String {
        switch self {
        case .currentLocation: "현재 위치"
        case .saved(_, let name, _, _, _): name
        }
    }

    public var savedCoordinate: WatchCoordinate? {
        switch self {
        case .currentLocation:
            return nil
        case .saved(_, _, let lat, let long, _):
            guard let lat, let long, lat.isFinite, long.isFinite else { return nil }
            return WatchCoordinate(lat: lat, long: long)
        }
    }

    public var savedAddress: String? {
        switch self {
        case .currentLocation: return nil
        case .saved(_, _, _, _, let address): return address
        }
    }

    /// Stable request identity binding place selection, effective coordinates/address, and units.
    public func requestIdentity(resolvedFix: WatchCoordinate?, units: WatchUnits) -> String {
        let locationPart: String
        switch self {
        case .currentLocation:
            if let fix = resolvedFix?.normalized {
                locationPart = "fix:\(Js.numberToString(fix.lat)),\(Js.numberToString(fix.long))"
            } else {
                locationPart = "fix:none"
            }
        case .saved(_, _, let lat, let long, let address):
            if let lat, let long, WeatherRequests.usesCoordinates(lat: lat, address: address) {
                locationPart = "coord:\(Js.numberToString(lat)),\(Js.numberToString(long))"
            } else if let address, !address.isEmpty {
                locationPart = "addr:\(address)"
            } else {
                locationPart = "none"
            }
        }
        return "\(id)|\(locationPart)|\(units.identityKey)"
    }
}

public struct WatchUnits: Codable, Hashable, Sendable {
    public let temperatureUnit: String
    public let windSpeedUnit: String
    public let pressureUnit: String
    public let distanceUnit: String
    public let precipitationUnit: String
    public let airUnit: String

    public static let mobileDefault = WatchUnits(
        temperatureUnit: "C",
        windSpeedUnit: "m/s",
        pressureUnit: "hPa",
        distanceUnit: "km",
        precipitationUnit: "mm",
        airUnit: "airkorea"
    )

    public init(
        temperatureUnit: String = "C",
        windSpeedUnit: String = "m/s",
        pressureUnit: String = "hPa",
        distanceUnit: String = "km",
        precipitationUnit: String = "mm",
        airUnit: String = "airkorea"
    ) {
        self.temperatureUnit = Self.normalizedTemperatureUnit(temperatureUnit)
        self.windSpeedUnit = windSpeedUnit
        self.pressureUnit = pressureUnit
        self.distanceUnit = distanceUnit
        self.precipitationUnit = precipitationUnit
        self.airUnit = airUnit
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let rawTemp = try container.decode(String.self, forKey: .temperatureUnit)
        let wind = try container.decode(String.self, forKey: .windSpeedUnit)
        let pressure = try container.decode(String.self, forKey: .pressureUnit)
        let distance = try container.decode(String.self, forKey: .distanceUnit)
        let precipitation = try container.decode(String.self, forKey: .precipitationUnit)
        let air = try container.decode(String.self, forKey: .airUnit)
        self.init(
            temperatureUnit: rawTemp,
            windSpeedUnit: wind,
            pressureUnit: pressure,
            distanceUnit: distance,
            precipitationUnit: precipitation,
            airUnit: air
        )
    }

    public static func normalizedTemperatureUnit(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        switch trimmed.uppercased() {
        case "C": return "C"
        case "F": return "F"
        default: return trimmed
        }
    }

    public init?(rawUnits: JSONObject) {
        guard let temp = rawUnits["temperatureUnit"]?.stringValue, !temp.isEmpty,
              let wind = rawUnits["windSpeedUnit"]?.stringValue, !wind.isEmpty,
              let pressure = rawUnits["pressureUnit"]?.stringValue, !pressure.isEmpty,
              let distance = rawUnits["distanceUnit"]?.stringValue, !distance.isEmpty,
              let precipitation = rawUnits["precipitationUnit"]?.stringValue, !precipitation.isEmpty,
              let air = rawUnits["airUnit"]?.stringValue, !air.isEmpty else {
            return nil
        }
        self.init(
            temperatureUnit: temp,
            windSpeedUnit: wind,
            pressureUnit: pressure,
            distanceUnit: distance,
            precipitationUnit: precipitation,
            airUnit: air
        )
    }

    public var isFahrenheit: Bool {
        temperatureUnit.uppercased() == "F"
    }

    /// The six v000903 query unit pairs in `Units.getAllUnits()` order.
    public var queryPairs: [(String, String)] {
        [
            ("temperatureUnit", temperatureUnit),
            ("windSpeedUnit", windSpeedUnit),
            ("pressureUnit", pressureUnit),
            ("distanceUnit", distanceUnit),
            ("precipitationUnit", precipitationUnit),
            ("airUnit", airUnit),
        ]
    }

    public var identityKey: String {
        queryPairs.map { "\($0.0)=\($0.1)" }.joined(separator: "&")
    }

    public func matchesEchoed(_ echoed: WatchUnits) -> Bool {
        temperatureUnit.caseInsensitiveCompare(echoed.temperatureUnit) == .orderedSame
            && windSpeedUnit == echoed.windSpeedUnit
            && pressureUnit == echoed.pressureUnit
            && distanceUnit == echoed.distanceUnit
            && precipitationUnit == echoed.precipitationUnit
            && airUnit == echoed.airUnit
    }
}

public struct WatchSavedPlace: Codable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let lat: Double?
    public let long: Double?
    public let address: String?

    public init(id: String, name: String, lat: Double?, long: Double?, address: String?) {
        self.id = id
        self.name = name
        self.lat = lat
        self.long = long
        self.address = address
    }

    public var selection: WatchPlaceSelection {
        .saved(id: id, name: name, lat: lat, long: long, address: address)
    }
}

public enum WatchSelectionAvailability: Equatable, Sendable {
    case currentLocation
    /// The saved place is listed in the synced catalog (or no catalog has been synced yet).
    case available
    /// The phone catalog no longer lists the Watch-selected saved place.
    case removed
}

public struct WatchSelectionState: Equatable, Sendable {
    public let selection: WatchPlaceSelection
    public let availability: WatchSelectionAvailability
    public let savedPlaces: [WatchSavedPlace]

    public init(selection: WatchPlaceSelection, availability: WatchSelectionAvailability, savedPlaces: [WatchSavedPlace]) {
        self.selection = selection
        self.availability = availability
        self.savedPlaces = savedPlaces
    }

    public var isSelectionRemoved: Bool { availability == .removed }
}

/// Optional, versioned phone-to-Watch payload that seeds the full saved-place catalog and units.
/// A phone selection change never overrides the Watch's active selection.
///
/// Version 2 adds a required monotonic `revision`; version 1 payloads always decode with revision 0
/// (whatever they carry) and are ordered by `updatedAt` alone. Payloads newer than `currentSchemaVersion` are rejected.
public struct WatchSettingsSyncPayload: Codable, Equatable, Sendable {
    public static let currentSchemaVersion = 2
    public static let minimumSchemaVersion = 1

    public let schemaVersion: Int
    /// Monotonic phone revision; a Watch applies a payload only when `(revision, updatedAt)` is newer
    /// than the last applied payload.
    public let revision: UInt64
    public let updatedAt: Date
    public let units: WatchUnits?
    /// The complete catalog: a place absent here has been removed on the phone.
    public let savedPlaces: [WatchSavedPlace]

    public init(
        schemaVersion: Int = WatchSettingsSyncPayload.currentSchemaVersion,
        revision: UInt64 = 0,
        updatedAt: Date,
        units: WatchUnits?,
        savedPlaces: [WatchSavedPlace]
    ) {
        self.schemaVersion = schemaVersion
        self.revision = revision
        self.updatedAt = updatedAt
        self.units = units
        self.savedPlaces = savedPlaces
    }

    private enum CodingKeys: String, CodingKey {
        case schemaVersion, revision, updatedAt, units, savedPlaces
    }

    /// Version 1 has no revision: any `revision` it carries is ignored (decoded as 0), so a legacy
    /// payload can never outrank a revisioned catalog. Version 2 requires `revision`.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let schemaVersion = try container.decode(Int.self, forKey: .schemaVersion)
        let revision: UInt64
        switch schemaVersion {
        case ..<2:
            revision = 0
        case 2:
            revision = try container.decode(UInt64.self, forKey: .revision)
        default:
            // A future schema is rejected as unsupported after decoding, not as malformed.
            revision = try container.decodeIfPresent(UInt64.self, forKey: .revision) ?? 0
        }
        self.init(
            schemaVersion: schemaVersion,
            revision: revision,
            updatedAt: try container.decode(Date.self, forKey: .updatedAt),
            units: try container.decodeIfPresent(WatchUnits.self, forKey: .units),
            savedPlaces: try container.decode([WatchSavedPlace].self, forKey: .savedPlaces)
        )
    }

    public var isSupportedSchema: Bool {
        schemaVersion >= Self.minimumSchemaVersion && schemaVersion <= Self.currentSchemaVersion
    }

    /// True when `self` is strictly newer than a payload applied with `revision` and `updatedAt`.
    public func isNewer(thanRevision priorRevision: UInt64, updatedAt priorUpdatedAt: Date) -> Bool {
        if revision != priorRevision { return revision > priorRevision }
        return updatedAt > priorUpdatedAt
    }
}

public struct WatchRoute: Hashable, Sendable {
    public enum Screen: String, Codable, Hashable, Sendable {
        case today
        case rain
        case air
        case places
    }

    public enum Metric: String, Codable, Hashable, Sendable {
        case temperature
        case rain
        case air
    }

    public static let scheme = "todayweather-watch"

    public let screen: Screen
    public let placeID: String
    public let metric: Metric?
    /// W2 interval to focus (`interval` query item), from an F2 tap.
    public let intervalID: String?
    /// W3 pollutant to show first (`pollutant` query item), from an F3 tap.
    public let pollutant: WatchPollutant?

    public init(
        screen: Screen,
        placeID: String,
        metric: Metric? = nil,
        intervalID: String? = nil,
        pollutant: WatchPollutant? = nil
    ) {
        self.screen = screen
        self.placeID = placeID
        self.metric = metric
        self.intervalID = intervalID
        self.pollutant = pollutant
    }

    public static func today(placeID: String, metric: Metric = .temperature) -> WatchRoute {
        WatchRoute(screen: .today, placeID: placeID, metric: metric)
    }

    /// F2 tap: opens W2 for `placeID`, focused on `intervalID` when it is still shown.
    public static func rain(placeID: String, intervalID: String?) -> WatchRoute {
        WatchRoute(screen: .rain, placeID: placeID, metric: .rain, intervalID: intervalID)
    }

    /// F3 tap: opens W3 for `placeID` with `pollutant` first.
    public static func air(placeID: String, pollutant: WatchPollutant) -> WatchRoute {
        WatchRoute(screen: .air, placeID: placeID, metric: .air, pollutant: pollutant)
    }

    public var url: URL {
        var components = URLComponents()
        components.scheme = Self.scheme
        components.host = screen.rawValue
        var items = [URLQueryItem(name: "place", value: placeID)]
        if let metric {
            items.append(URLQueryItem(name: "metric", value: metric.rawValue))
        }
        if let intervalID {
            items.append(URLQueryItem(name: "interval", value: intervalID))
        }
        if let pollutant {
            items.append(URLQueryItem(name: "pollutant", value: pollutant.rawValue))
        }
        components.queryItems = items
        return components.url!
    }

    public init?(url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == Self.scheme,
              let host = components.host?.lowercased(),
              let screen = Screen(rawValue: host) else {
            return nil
        }
        let queryItems = components.queryItems ?? []
        guard let placeID = queryItems.first(where: { $0.name == "place" })?.value,
              !placeID.isEmpty else {
            return nil
        }
        let metricValue = queryItems.first(where: { $0.name == "metric" })?.value
        let metric = metricValue.flatMap { Metric(rawValue: $0.lowercased()) }
        if metricValue != nil && metric == nil {
            return nil
        }
        let intervalID = queryItems.first(where: { $0.name == "interval" })?.value.flatMap { $0.isEmpty ? nil : $0 }
        let pollutantItem = queryItems.first(where: { $0.name == "pollutant" })
        let pollutant = pollutantItem?.value.flatMap { WatchPollutant(rawValue: $0.lowercased()) }
        if pollutantItem != nil && pollutant == nil {
            return nil
        }
        self.init(screen: screen, placeID: placeID, metric: metric, intervalID: intervalID, pollutant: pollutant)
    }
}
