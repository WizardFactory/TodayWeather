import Foundation

public enum AssistantOperation: String, Sendable {
    case resolve = "resolve_location"
    case weather = "get_weather"
    case precipitation = "get_precipitation"
    case air = "get_air_quality"
    case advice = "get_activity_advice"
    case compare = "compare_locations"
}

public enum AssistantMetric: String, CaseIterable, Sendable {
    case temperature, wind, uv, pollen, sky, warning, pm25, pm10, aqi, o3, co, no2, so2
    case feelsLike = "feels_like", yesterdayDelta = "yesterday_delta", foodSafety = "food_safety"
    case summary = "ranked_summary", precipitationType = "precipitation_type"
    case precipitationAmount = "precipitation_amount", precipitationProbability = "precipitation_probability"
    case airGrade = "air_grade"
}

public enum AssistantActivity: String, CaseIterable, Sendable {
    case umbrella, clothing, outdoors, travel, hiking, camping, golf, laundry
    case carWash = "car_wash"
}

public enum AssistantCriterion: Sendable, Equatable {
    public enum Direction: String, Sendable { case higher, lower }
    case temperature(Direction?), precipitation(Direction?), airQuality(Direction?), activity(AssistantActivity)

    var key: String {
        switch self {
        case .temperature: "temperature"
        case .precipitation: "precipitation"
        case .airQuality: "air_quality"
        case .activity(let activity): activity.rawValue
        }
    }

    var direction: Direction? {
        switch self {
        case .temperature(let direction), .precipitation(let direction), .airQuality(let direction): direction
        case .activity: nil
        }
    }
}

public enum AssistantAirStandard: String, Sendable {
    case airkorea, who = "airkorea_who", aqicn, airnow
}

public enum AssistantReason: String, Error, CaseIterable, Sendable {
    case unknownName = "unknown_name", ambiguous, expiredRef = "expired_ref"
    case timeGap = "time_gap", timeFold = "time_fold", unknownZone = "unknown_zone"
    case noPermission = "no_permission", unavailablePosition = "unavailable_position"
    case unsupportedRegion = "unsupported_region", missingField = "missing_field", gap, expired, offline
    case providerUnavailable = "provider_unavailable", budget, insufficient, coverageMismatch = "coverage_mismatch"
    case unknownIssue = "unknown_issue", unknownObservation = "unknown_observation", missingValidity = "missing_validity"
    case approvalMissing = "approval_missing", unsuitableTerrain = "unsuitable_terrain", directionRequired = "direction_required"
    case timeChoices = "time_choices", weekendConvention = "weekend_convention"
    case possibleRain = "possible_rain", insufficientWeather = "insufficient_weather"
    case rainInWindow = "rain_in_window", dryWindow = "dry_window", marginalConditions = "marginal_conditions"
    case unsafeConditions = "unsafe_conditions", coldConditions = "cold_conditions", warmConditions = "warm_conditions"
    case suitableConditions = "suitable_conditions", officialWarning = "official_warning"
    case equivalent, higherValue = "higher_value", lowerValue = "lower_value"
}

public enum AssistantAction: String, CaseIterable, Sendable {
    case bringUmbrella = "bring_umbrella", considerUmbrella = "consider_umbrella", lowNeed = "low_need"
    case warmerLayers = "warmer_layers", lighterLayers = "lighter_layers", proceed, reconsider, avoid, abstain
}

public enum AssistantStatus: String, Sendable {
    case ok, partial, unavailable, unsupported
    case needsLocation = "needs_location", needsTime = "needs_time", permissionRequired = "permission_required"
}

public enum AssistantValue: Equatable, Sendable {
    case number(Double)
    case category(String)
}

public struct AssistantFact: Equatable, Sendable {
    public enum Coverage: String, Sendable { case instant, period, aggregate }
    public enum Basis: String, Sendable { case observed, forecast, derived }
    public let id: String
    public let metric: AssistantMetric
    public let value: AssistantValue
    public let unit: String
    public let source: String
    public let credit: String
    public let coverage: Coverage
    public let basis: Basis
    public let from: Date
    public let until: Date
    public let retrievedAt: Date
    public let expiresAt: Date
    public var issuedAt: Date? = nil
    public var observedAt: Date? = nil
    public var standard: AssistantAirStandard? = nil
    public var statistic: String? = nil
    public var pollutant: AssistantMetric? = nil
}

public struct AssistantEvidence: Sendable {
    public struct Gap: Hashable, Sendable {
        public let metric: AssistantMetric?
        public let reason: AssistantReason
        public let period: Range<Date>?
    }
    public internal(set) var facts: [AssistantFact] = []
    public internal(set) var gaps: Set<Gap> = []

    public init() {}

    public mutating func record(_ reason: AssistantReason) { addGap(nil, reason) }

    mutating func addGap(_ metric: AssistantMetric?, _ reason: AssistantReason, period: Range<Date>? = nil) {
        gaps.insert(.init(metric: metric, reason: reason, period: period))
    }

    public func fresh(at now: Date) -> AssistantEvidence {
        var result = self
        result.facts.removeAll { fact in
            guard fact.expiresAt <= now else { return false }
            return true
        }
        for fact in facts where fact.expiresAt <= now { result.addGap(fact.metric, .expired) }
        return result
    }
}

enum AssistantAssets {
    static func load<T: Decodable>(_ name: String, as type: T.Type = T.self) -> T? {
        guard let url = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "AssistantAssets"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}

public enum AssistantClock {
    public static func instant(_ input: String?) -> Date? {
        guard let input else { return nil }
        // Foundation's ISO8601 parser truncates fractional seconds beyond milliseconds.
        return try? Date.ISO8601FormatStyle(includingFractionalSeconds: input.contains(".")).parse(input)
    }
}
