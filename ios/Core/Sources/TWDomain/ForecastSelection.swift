import Foundation
import TWModel

public struct ForecastSelectionScope: Codable, Equatable, Sendable {
    public let placeId: String
    public let country: String?
    public let generation: String
    public let language: String
    public let airUnit: String
    public let version: String
    public let status: String

    public init(placeId: String, country: String?, generation: String, language: String,
                airUnit: String, version: String, status: String) {
        self.placeId = placeId
        self.country = country
        self.generation = generation
        self.language = language
        self.airUnit = airUnit
        self.version = version
        self.status = status
    }
}

public struct ForecastSelectionClock: Codable, Equatable, Sendable {
    public let atMs: Int64
    public var eligibleUntilMs: Int64?
    public let precision: String?
    public let basis: String?

    public init(atMs: Int64, eligibleUntilMs: Int64? = nil, precision: String? = nil, basis: String? = nil) {
        self.atMs = atMs
        self.eligibleUntilMs = eligibleUntilMs
        self.precision = precision
        self.basis = basis
    }
}

public struct HazardPeriod: Codable, Equatable, Sendable {
    public let start: Int64
    public let end: Int64?
    public init(start: Int64, end: Int64?) {
        self.start = start
        self.end = end
    }
}

public struct ForecastSelectionFact: Codable, Equatable, Sendable {
    public let id: String
    public var topic: String
    public let kind: String
    public let canonicalValue: Double?
    public let atMs: Int64
    public var untilMs: Int64?
    public var eligibleFromMs: Int64?
    public var eligibleUntilMs: Int64?
    public var action: String?
    public var source: String?
    public var sourceOrder: Int?
    public var placeId: String?
    public var generation: String?
    public var scale: String?
    public var standardCode: String?
    public var identity: String?
    public var revision: Int64?
    public var authority: Int?
    public var kmaWeather: Int?
    public var kmaLevel: Int?
    public var hazard: String?
    public var covers: [String]?
    public var horizonHours: Int64?
    public var detailOnly: Bool?
    public var lowC: Double?
    public var highC: Double?
    public var dateBasis: String?
    public var attribution: String?
    public var retrievedAtMs: Int64?
    public var publicationAtMs: Int64?
    public var temperatureC: Double?
    public var feelsC: Double?
    public var previousAtMs: Int64?
    public var temperatureF: Double?
    public var feelsF: Double?
    public var lowF: Double?
    public var highF: Double?
    public var wetType: Int?
    public var lastSampleMs: Int64?
    public var peakAtMs: Int64?
    public var species: String?
    public var station: String?
    public var periodStartMs: Int64?
    public var updateMs: Int64?
    public var dependsOnCurrent: Bool?
    public var coverage: [HazardPeriod]?

    public init(id: String, topic: String, kind: String, canonicalValue: Double?, atMs: Int64) {
        self.id = id
        self.topic = topic
        self.kind = kind
        self.canonicalValue = canonicalValue
        self.atMs = atMs
    }
}

public struct ForecastSelectionRankedRow: Codable, Equatable, Sendable {
    public let id: String
    public let text: String
    public let kind: String
    public let validFrom: Int64
    public let expiresAt: Int64

    public init(id: String, text: String, kind: String, validFrom: Int64, expiresAt: Int64) {
        self.id = id
        self.text = text
        self.kind = kind
        self.validFrom = validFrom
        self.expiresAt = expiresAt
    }
}

public struct ForecastSelectionInput: Codable, Equatable, Sendable {
    public var facts: [ForecastSelectionFact]
    public var rankedContext: Bool?
    public var ranked: [ForecastSelectionRankedRow]?
    public var weatherClock: ForecastSelectionClock?
    public var airClock: ForecastSelectionClock?
    public var reevaluateAtMs: Int64?

    public init(facts: [ForecastSelectionFact] = [], rankedContext: Bool? = nil,
                ranked: [ForecastSelectionRankedRow]? = nil, weatherClock: ForecastSelectionClock? = nil,
                airClock: ForecastSelectionClock? = nil) {
        self.facts = facts
        self.rankedContext = rankedContext
        self.ranked = ranked
        self.weatherClock = weatherClock
        self.airClock = airClock
    }
}

public struct ForecastSelectionResult: Equatable, Sendable {
    public struct Row: Codable, Equatable, Sendable {
        public let id: String
        public let topic: String
        public let kind: String
        public let atMs: Int64
        public let untilMs: Int64?
        public let eligibleUntilMs: Int64?
        public let canonicalValue: Double?
        public let action: String?
    }

    public let owner: String
    public let rows: [Row]
    public let supportingFacts: [ForecastSelectionFact]
    public let groupedIds: [String]
    public let nextChangeMs: Int64?
    public let pairing: String
    public let weatherClock: ForecastSelectionClock?
    public let airClock: ForecastSelectionClock?
    public let rankedPhrases: [String]
    public let additionalWarningCount: Int
    public var supportingIds: [String] { Set(supportingFacts.map(\.id)).sorted() }
}

/// Select using the caller's accepted scope and clock. Existing renderers continue to own their presentation.
public enum ForecastSelector {
    public static let hour: Int64 = 3_600_000
    private static let thermal: Set<String> = ["heat_feels", "night_heat", "wbgt_heat"]
    private static let rankedKinds: Set<String> = ["air", "warning", "weather", "thermal", "uv", "term", "range", "comparison"]
    private static let futurePoints: Set<String> = ["forecast", "gust", "sustained"]

    private static func urgency(_ fact: ForecastSelectionFact, _ profile: [String]) -> Int {
        switch fact.topic {
        case "warning": return 0
        case "immediate": return 1
        case "aqi" where fact.kind == "observation": return 2
        case "rain": return 3
        case "comparison": return 20
        case "observed": return 21
        case "range": return 22
        default: return profile.firstIndex(of: fact.topic).map { $0 + 4 } ?? .max
        }
    }

    private static func qualified(_ fact: ForecastSelectionFact, _ country: String?) -> Bool {
        if fact.kind == "onset" {
            guard fact.eligibleFromMs != nil, let end = fact.eligibleUntilMs, end <= fact.atMs else { return false }
        }
        guard fact.detailOnly != true, fact.canonicalValue?.isFinite != false else { return false }
        let value = fact.canonicalValue ?? -.infinity
        switch fact.topic {
        case "aqi":
            switch fact.scale {
            case "epa": return value >= 101
            case "airkorea": return value == 3 || value == 4
            case "owm": return value == 4 || value == 5
            case "uaqi": return fact.kind != "observation" && (0...39).contains(value)
            default: return false
            }
        case "wind_gust": return fact.scale != "bft" && value >= 10.8
        case "heat_feels": return value >= 3
        case "comparison": return value >= (fact.kind == "range" ? 12 : 0)
        case "wbgt_heat": return value >= 25
        case "night_heat": return fact.kind == "interval" && value >= 20
        case "uv": return value >= (fact.kind == "window" && ["AU", "NZ", "CL"].contains(country ?? "") ? 3 : 6)
        case "pollen": return value >= (fact.scale == "cams" ? 10 : fact.scale == "kma" ? 2 : 3)
        case "rain": return fact.lastSampleMs != nil || fact.wetType != nil || value > 0 || fact.kind == "onset"
        default: return true
        }
    }

    private static func bounds(_ fact: ForecastSelectionFact) -> (start: Int64, end: Int64) {
        let point = futurePoints.contains(fact.kind)
        let horizon = min(24, max(0, fact.horizonHours ?? (fact.topic == "heat_feels" || fact.scale == "uaqi" ? 12 : 24)))
        return (
            point || fact.kind == "onset" ? max(fact.eligibleFromMs ?? .min, fact.atMs - horizon * hour + 1) : fact.eligibleFromMs ?? fact.atMs,
            min(fact.eligibleUntilMs ?? .max, fact.untilMs ?? .max, point ? fact.atMs + 1 : .max)
        )
    }

    private static func row(_ fact: ForecastSelectionFact) -> ForecastSelectionResult.Row {
        let end = bounds(fact).end
        return .init(id: fact.id, topic: fact.topic, kind: fact.kind, atMs: fact.atMs, untilMs: fact.untilMs,
                     eligibleUntilMs: end == .max ? nil : end, canonicalValue: fact.canonicalValue, action: fact.action)
    }

    private static func validClock(_ clock: ForecastSelectionClock?, _ scope: ForecastSelectionScope, _ now: Int64) -> ForecastSelectionClock? {
        guard scope.status == "live", let clock, safeEpoch(clock.atMs), clock.atMs <= now,
              now < clock.eligibleUntilMs ?? .max else { return nil }
        return clock
    }

    private static func safeEpoch(_ value: Int64) -> Bool {
        (-9_007_199_254_740_991...9_007_199_254_740_991).contains(value)
    }

    private static func validRanked(_ row: ForecastSelectionRankedRow) -> Bool {
        !row.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            !row.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            rankedKinds.contains(row.kind) && row.validFrom >= 0 && row.expiresAt <= 9_007_199_254_740 &&
            row.expiresAt > row.validFrom && row.expiresAt - row.validFrom <= 600
    }

    private static func rankedAt(_ rows: [ForecastSelectionRankedRow], _ now: Int64) -> ([ForecastSelectionRankedRow], Int64) {
        guard let first = rows.first, validRanked(first) else { return ([], .max) }
        let start = first.validFrom * 1_000
        let midnight = start + 24 * hour - (start + 9 * hour) % (24 * hour)
        let end = min(first.expiresAt * 1_000, midnight)
        if now < start { return ([], start - now <= 600_000 ? start : .max) }
        guard now < end else { return ([], .max) }
        guard rows.count >= 2 else { return ([first], end) }
        let second = rows[1]
        guard validRanked(second), second.validFrom == first.validFrom, second.expiresAt == first.expiresAt,
              second.id != first.id, second.text != first.text else { return ([first], end) }
        return ([first, second], end)
    }

    private struct Equivalence: Hashable {
        let topic: String
        let kind: String
        let at: Int64
        let end: Int64?
        let scale: String?
        let standardCode: String?
        let value: Double?

        init(_ fact: ForecastSelectionFact) {
            topic = fact.topic
            kind = fact.kind
            at = fact.atMs
            end = fact.untilMs
            scale = fact.scale
            standardCode = fact.standardCode
            value = fact.canonicalValue
        }
    }

    private static func distinct(_ facts: [ForecastSelectionFact], _ grouped: inout Set<String>) -> [ForecastSelectionFact] {
        var seen: Set<Equivalence> = []
        var warningIds: Set<String> = []
        let unique = facts.filter { fact in
            let fresh = fact.topic == "warning" ? warningIds.insert(fact.id).inserted : seen.insert(Equivalence(fact)).inserted
            if !fresh { grouped.insert(fact.id) }
            return fresh
        }
        let lineages = Dictionary(grouping: unique.filter { $0.identity != nil }, by: { $0.identity! })
        return unique.filter { fact in
            guard let identity = fact.identity, let others = lineages[identity] else { return true }
            let better = others.contains { other in
                (other.revision ?? 0) > (fact.revision ?? 0) ||
                    other.revision ?? 0 == fact.revision ?? 0 && other.authority ?? 0 > fact.authority ?? 0
            }
            let conflict = others.contains { other in
                (other.revision ?? 0) == (fact.revision ?? 0) && (other.authority ?? 0) == (fact.authority ?? 0) && Equivalence(other) != Equivalence(fact)
            }
            if better || conflict { grouped.insert(fact.id) }
            return !better && !conflict
        }
    }

    private static func before(_ a: ForecastSelectionFact, _ b: ForecastSelectionFact, _ profile: [String]) -> Bool {
        let rankA = urgency(a, profile), rankB = urgency(b, profile)
        if rankA != rankB { return rankA < rankB }
        let observedA = a.kind == "observation", observedB = b.kind == "observation"
        if observedA != observedB { return observedA }
        if a.topic == "rain", b.topic == "rain", a.atMs != b.atMs { return a.atMs < b.atMs }
        let gustA = a.kind == "gust" || a.kind == "onset", gustB = b.kind == "gust" || b.kind == "onset"
        if gustA != gustB { return gustA }
        if (a.kind == "range") != (b.kind == "range") { return a.kind != "range" }
        let orderA = a.sourceOrder ?? 0, orderB = b.sourceOrder ?? 0
        if a.topic == b.topic {
            if a.topic == "warning" {
                if orderA != orderB { return orderA < orderB }
            } else {
                let authorityA = a.authority ?? 0, authorityB = b.authority ?? 0
                if a.topic == "pollen", authorityA != authorityB { return authorityA > authorityB }
                if a.topic != "aqi" || a.scale == b.scale && a.standardCode == b.standardCode {
                    let valueA = a.canonicalValue ?? 0, valueB = b.canonicalValue ?? 0
                    if valueA != valueB { return a.scale == "uaqi" ? valueA < valueB : valueA > valueB }
                }
            }
        }
        if a.topic != "warning" && a.atMs != b.atMs { return a.atMs < b.atMs }
        if orderA != orderB { return orderA < orderB }
        return a.id < b.id
    }

    public static func select(_ scope: ForecastSelectionScope, _ input: ForecastSelectionInput, at now: Int64) -> ForecastSelectionResult {
        let profile = ViewedCityProfile(country: scope.country).priority.map(\.rawValue)
        let supporting = input.facts.filter { ($0.placeId == nil || $0.placeId == scope.placeId) &&
            ($0.generation == nil || $0.generation == scope.generation) }
        let weather = validClock(input.weatherClock, scope, now)
        let air = validClock(input.airClock, scope, now)
        var next = min(weather?.eligibleUntilMs ?? .max, air?.eligibleUntilMs ?? .max)
        if scope.status == "live", let edge = input.reevaluateAtMs, edge > now { next = min(next, edge) }
        let rankedContext = input.rankedContext == true && scope.country == "KR" &&
            scope.language.lowercased().split(omittingEmptySubsequences: false, whereSeparator: { "-_,;".contains($0) }).first == "ko" &&
            scope.version == TWModel.apiVersion
        let active = supporting.filter { fact in
            guard scope.status == "live" || scope.status == "failed" && fact.kind != "observation" &&
                  fact.kind != "comparison" && fact.dependsOnCurrent != true,
                  safeEpoch(fact.atMs), qualified(fact, scope.country), urgency(fact, profile) != .max,
                  !rankedContext || fact.topic == "warning" else { return false }
            let (start, end) = bounds(fact)
            guard start < end, now < end else { return false }
            if now < start {
                if fact.kind != "observation" { next = min(next, start) }
                return false
            }
            next = min(next, end)
            for edge in [fact.updateMs, fact.periodStartMs].compactMap({ $0 }) where edge > now { next = min(next, edge) }
            return true
        }.sorted { before($0, $1, profile) }
        var grouped: Set<String> = []
        let candidates = distinct(active, &grouped)
        let warnings = candidates.filter { $0.topic == "warning" }
        var selected: [ForecastSelectionFact] = []
        func quiet(_ fact: ForecastSelectionFact) -> Bool {
            fact.kind == "comparison" && (fact.canonicalValue ?? 0) < 3
        }
        for fact in candidates {
            if quiet(fact) || fact.topic == "range" { continue }
            let present = selected.contains { $0.topic == fact.topic || thermal.contains($0.topic) && thermal.contains(fact.topic) }
            let covered = warnings.contains { warning in
                let related = warning.covers?.contains { topic in
                    topic == fact.topic || thermal.contains(topic) && fact.kind == "comparison" && warning == warnings.first
                }
                let periods = warning.coverage ?? [HazardPeriod(start: warning.periodStartMs ?? warning.atMs, end: warning.untilMs)]
                return related == true && periods.contains { span in
                    span.start < (span.end ?? .max) && span.start < (fact.untilMs ?? fact.atMs + 1) && fact.atMs < (span.end ?? .max)
                }
            }
            if present || covered || fact.topic == "comparison" && selected.contains(where: { thermal.contains($0.topic) }) {
                grouped.insert(fact.id)
            } else { selected.append(fact) }
        }
        if selected.isEmpty, let fallback = candidates.first(where: quiet) { selected.append(fallback) }
        if selected.count < 2, !selected.contains(where: { $0.kind == "range" }),
           var filler = candidates.first(where: { f in
               guard f.kind == "range" else { return false }
               if let low = f.lowC, let high = f.highC { return low <= high }
               if let low = f.lowF, let high = f.highF { return low <= high }
               return f.topic == "range"
           }) {
            filler.topic = "range"
            selected.append(filler)
        }
        for fact in selected.prefix(2) { grouped.remove(fact.id) }
        let (ranked, rankedChange) = rankedContext && scope.status == "live" ? rankedAt(input.ranked ?? [], now) : ([], .max)
        next = min(next, rankedChange)
        let rows = rankedContext ? ranked.map { ranked in
            let action = ranked.kind == "warning" ? "warnings" : ranked.kind == "air" ? "air" : nil
            let topic = ranked.kind == "warning" ? "warning" : ranked.kind == "air" ? "aqi" : "observed"
            return ForecastSelectionResult.Row(id: ranked.id, topic: topic, kind: ranked.kind,
                atMs: ranked.validFrom * 1_000, untilMs: ranked.expiresAt * 1_000,
                eligibleUntilMs: rankedChange, canonicalValue: nil, action: action)
        } : Array(selected.prefix(2)).map(row)
        let pairing: String
        if let weather, let air {
            pairing = abs(weather.atMs - air.atMs) <= hour ? "matched" : "distinct"
        } else {
            pairing = "unknown"
        }
        return ForecastSelectionResult(
            owner: !ranked.isEmpty ? "ranked" : rows.isEmpty ? "compatibility" : "structured",
            rows: rows, supportingFacts: supporting, groupedIds: rankedContext ? [] : grouped.sorted(),
            nextChangeMs: next == .max ? nil : next, pairing: pairing, weatherClock: weather, airClock: air,
            rankedPhrases: ranked.map(\.text), additionalWarningCount: Set(warnings.compactMap { $0.hazard }.filter { $0 != warnings.first?.hazard }).count)
    }
}
