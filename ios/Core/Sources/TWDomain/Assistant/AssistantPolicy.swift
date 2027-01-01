import Foundation

public struct AssistantDecision: Sendable {
    public enum Kind: String, Sendable { case recommend, tie, abstain }
    public let version: String?
    public let kind: Kind
    public let action: AssistantAction?
    public let reason: AssistantReason
    public let winner: Int?
    public let supportingFacts: [String]
}

public struct AssistantPolicy {
    struct Table: Decodable, Sendable {
        struct Rule: Decodable, Sendable {
            struct Condition: Decodable, Sendable {
                let metric: String
                let reduce: Reduction
                let comparison: Comparison
                let threshold: Double
            }
            let action: String
            let reason: String
            let rank: Double
            let anyOf: [Condition]
        }
        enum Reduction: String, Decodable, Sendable { case mean, sum, maximum, minimum }
        enum Comparison: String, Decodable, Sendable { case gte, lte }
        struct Input: Decodable, Sendable { let metric: String; let coverage: String }
        struct Normalization: Decodable, Sendable { let scale: Double; let offset: Double }
        struct Warning: Decodable, Sendable { let clear: String; let clearScore: Double; let alertScore: Double }
        struct Ranking: Decodable, Sendable { let tieReason: String; let tiedSubsetReason: String; let unsafeBestReason: String }
        struct Criterion: Decodable, Sendable {
            let kind: String
            let maxWindowSeconds: Double
            let inputs: [Input]
            let compare: Bool?
            let reduce: Reduction?
            let tieTolerance: Double?
            let rules: [Rule]?
        }
        let version: String
        let scope: String
        let geographicFit: String
        let requiresCredit: Bool
        let maxForecastAgeSeconds: Double
        let maxObservationAgeSeconds: Double
        let maxObservationSkewSeconds: Double
        let maxLeadSeconds: Double
        let sampleSeconds: Double
        let maxSupportingFacts: Int
        let thresholdTolerance: Double
        let normalization: [String: Normalization]
        let precipitationType: [String: Double]
        let warningValue: Warning
        let ranking: Ranking
        let criteria: [String: Criterion]
    }

    public struct Site: Sendable {
        public let window: AssistantWindow
        public let evidence: AssistantEvidence
        public let resolution: String
        public init(window: AssistantWindow, evidence: AssistantEvidence, resolution: String) {
            self.window = window
            self.evidence = evidence
            self.resolution = resolution
        }
    }

    // Production uses the default policy. Only local conformance tests can approve this table.
    struct FixtureApproval {
        let version: String
        let scope: String
        let criteria: Set<String>
    }

    private struct Sample {
        let fact: AssistantFact
        let value: Double
        let start: Double
        let end: Double
    }

    private static let bundled: Table? = AssistantAssets.load("policy-v1")

    public static func evaluate(_ query: AssistantWeatherQuery, sites: [Site], now: Date) -> AssistantDecision {
        evaluate(query, sites: sites, now: now, approval: nil)
    }

    static func evaluate(_ query: AssistantWeatherQuery, sites: [Site], now: Date,
                         approval: FixtureApproval?) -> AssistantDecision {
        let table = bundled
        func abstain(_ reason: AssistantReason) -> AssistantDecision {
            .init(version: table?.version, kind: .abstain, action: .abstain, reason: reason,
                  winner: nil, supportingFacts: [])
        }

        let comparing = query.operation == .compare
        let key = comparing ? query.criterion?.key : query.activity?.rawValue
        guard let table, let key, let criterion = table.criteria[key],
              approval?.version == table.version, approval?.scope == "conformance", table.scope == "conformance",
              approval?.criteria.contains(key) == true,
              !comparing || criterion.kind != "activity" || criterion.compare == true else { return abstain(.approvalMissing) }
        let numeric = criterion.kind == "numeric"
        let direction = query.criterion?.direction
        guard !numeric || direction != nil else { return abstain(.directionRequired) }
        guard (comparing ? 2...5 : 1...1) ~= sites.count else { return abstain(.insufficient) }
        let duration = sites[0].window.until.timeIntervalSince(sites[0].window.from)
        var matrix: [[[Sample]]] = []
        for site in sites {
            let window = site.window
            guard site.resolution == table.geographicFit else { return abstain(.unsuitableTerrain) }
            guard window.from >= now, window.until.timeIntervalSince(now) <= table.maxLeadSeconds,
                  duration > 0, duration <= criterion.maxWindowSeconds,
                  abs(window.until.timeIntervalSince(window.from) - duration) < 0.000001
            else { return abstain(.coverageMismatch) }
            do {
                matrix.append(try criterion.inputs.map { try qualify(site, input: $0, now: now, table: table) })
            } catch {
                return abstain(error as? AssistantReason ?? .insufficient)
            }
        }
        for index in matrix.indices {
            for other in matrix.dropFirst(index + 1) {
                guard zip(matrix[index], other).allSatisfy({ aligned($0, $1, skew: table.maxObservationSkewSeconds) })
                else { return abstain(.coverageMismatch) }
            }
        }
        let ids = Set(matrix.flatMap { $0.flatMap { $0.map(\.fact.id) } }).sorted()
        guard ids.count <= table.maxSupportingFacts else { return abstain(.insufficient) }
        var scores: [(Double, AssistantAction?, AssistantReason)] = []
        for series in matrix {
            if numeric {
                guard let reduce = criterion.reduce, let samples = series.first else { return abstain(.insufficientWeather) }
                let value = reduction(samples, reduce)
                guard value.isFinite else { return abstain(.coverageMismatch) }
                scores.append((direction == .higher ? value : -value, nil, direction == .higher ? .higherValue : .lowerValue))
                continue
            }
            let rule = criterion.rules?.first { rule in
                rule.anyOf.isEmpty || rule.anyOf.contains { condition in
                    guard let i = criterion.inputs.firstIndex(where: { $0.metric == condition.metric }) else { return false }
                    let delta = reduction(series[i], condition.reduce) - condition.threshold
                    return condition.comparison == .gte ? delta >= -table.thresholdTolerance : delta <= table.thresholdTolerance
                }
            }
            guard let rule, let action = AssistantAction(rawValue: rule.action), let reason = AssistantReason(rawValue: rule.reason)
            else { return abstain(.insufficientWeather) }
            scores.append((rule.rank, action, reason))
        }
        guard let best = scores.map(\.0).max() else { return abstain(.insufficient) }
        let leaders = scores.indices.filter { best - scores[$0].0 <= (criterion.tieTolerance ?? 0) }
        guard let winner = leaders.first else { return abstain(.insufficient) }
        let (_, action, reason) = scores[winner]
        if action == .abstain || (comparing && action == .avoid) {
            return abstain(comparing ? AssistantReason(rawValue: table.ranking.unsafeBestReason) ?? .insufficient : reason)
        }
        if leaders.count > 1 {
            guard leaders.count == sites.count else {
                return abstain(AssistantReason(rawValue: table.ranking.tiedSubsetReason) ?? .insufficient)
            }
            return .init(version: table.version, kind: .tie, action: nil,
                         reason: AssistantReason(rawValue: table.ranking.tieReason) ?? .equivalent,
                         winner: nil, supportingFacts: ids)
        }
        return .init(version: table.version, kind: .recommend, action: action, reason: reason,
                     winner: winner, supportingFacts: ids)
    }

    private static func qualify(_ site: Site, input: Table.Input, now: Date, table: Table) throws -> [Sample] {
        let window = site.window
        let duration = window.until.timeIntervalSince(window.from)
        let point = duration <= 0.001001
        if let gap = site.evidence.gaps.sorted(by: { $0.reason.rawValue < $1.reason.rawValue }).first(
            where: { $0.metric?.rawValue == input.metric || $0.metric == nil }) { throw gap.reason }

        let candidates = site.evidence.facts.filter { $0.metric.rawValue == input.metric }
        var selected: [AssistantFact] = []
        if input.coverage == "instant" && window.isNow {
            let observed = candidates.filter { $0.basis == .observed && $0.coverage == .instant && $0.from <= window.from }
            if let latest = observed.map(\.from).max() { selected = observed.filter { $0.from == latest } }
        }
        if selected.isEmpty {
            selected = candidates.filter { fact in
                guard fact.from < window.until,
                      fact.coverage == .instant ? window.from <= fact.from : window.from < fact.until else { return false }
                if input.coverage == "instant" { return fact.coverage == .instant && fact.basis == .forecast }
                if input.coverage == "period-or-point" && point && fact.coverage == .instant { return fact.basis == .derived }
                return fact.coverage == .period && (fact.basis == .forecast
                    || (input.coverage == "period-or-point" && fact.basis == .derived))
            }
        }
        guard let first = selected.first else { throw candidates.isEmpty ? AssistantReason.missingField : .coverageMismatch }
        let samples = try selected.map { fact in
            let stamp = fact.basis == .forecast ? fact.issuedAt : fact.observedAt ?? fact.issuedAt
            guard let stamp else { throw fact.basis == .observed ? AssistantReason.unknownObservation : .unknownIssue }
            guard !table.requiresCredit || !fact.credit.isEmpty else { throw AssistantReason.approvalMissing }
            let limit = fact.basis == .forecast ? table.maxForecastAgeSeconds : table.maxObservationAgeSeconds
            guard fact.retrievedAt <= now, now < fact.expiresAt, stamp <= now, now.timeIntervalSince(stamp) <= limit
            else { throw AssistantReason.expired }
            guard compatible(fact, first), fact.source == first.source, fact.credit == first.credit,
                  fact.issuedAt == first.issuedAt, let scalar = normalize(fact, table: table) else { throw AssistantReason.coverageMismatch }
            return Sample(fact: fact, value: scalar, start: fact.from.timeIntervalSince(window.from),
                          end: fact.until.timeIntervalSince(window.from))
        }.sorted { $0.start < $1.start }
        if point, samples.count == 1, let sample = samples.first {
            let valid = first.coverage == .instant ? sample.start == 0 || (sample.start < 0 && first.basis == .observed)
                : sample.start <= 0 && sample.end >= duration
            if valid { return samples }
        } else if !point {
            if first.coverage == .instant {
                if duration == Double(samples.count) * table.sampleSeconds,
                   samples.enumerated().allSatisfy({ $0.element.start == Double($0.offset) * table.sampleSeconds }) {
                    return samples
                }
            } else {
                var cursor = 0.0
                for sample in samples {
                    guard sample.start == cursor, sample.end > cursor else { throw AssistantReason.coverageMismatch }
                    cursor = sample.end
                }
                if cursor == duration { return samples }
            }
        }
        throw AssistantReason.coverageMismatch
    }

    private static func normalize(_ fact: AssistantFact, table: Table) -> Double? {
        switch fact.value {
        case .category(let category):
            if fact.metric == .warning {
                return category == table.warningValue.clear ? table.warningValue.clearScore : table.warningValue.alertScore
            }
            return fact.metric == .precipitationType ? table.precipitationType[category] : nil
        case .number(let value):
            guard let transform = table.normalization[fact.unit] else { return nil }
            let normalized = (value + transform.offset) * transform.scale
            return normalized.isFinite ? normalized : nil
        }
    }

    private static func compatible(_ lhs: AssistantFact, _ rhs: AssistantFact) -> Bool {
        lhs.metric == rhs.metric && lhs.unit == rhs.unit && lhs.coverage == rhs.coverage
            && lhs.basis == rhs.basis && lhs.standard == rhs.standard && lhs.statistic == rhs.statistic
    }

    private static func aligned(_ lhs: [Sample], _ rhs: [Sample], skew: Double) -> Bool {
        lhs.count == rhs.count && zip(lhs, rhs).allSatisfy { left, right in
            compatible(left.fact, right.fact) && (left.fact.basis == .observed
                ? abs(left.start - right.start) <= skew : left.start == right.start && left.end == right.end)
        }
    }

    private static func reduction(_ samples: [Sample], _ method: Table.Reduction) -> Double {
        let values = samples.map(\.value)
        switch method {
        case .maximum: return values.max() ?? .nan
        case .minimum: return values.min() ?? .nan
        case .sum: return values.reduce(0, +)
        case .mean: return values.reduce(0) { $0 + $1 / Double(values.count) }
        }
    }
}
