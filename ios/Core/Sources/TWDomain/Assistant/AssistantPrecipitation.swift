import Foundation

enum AssistantPrecipitation {
    typealias Timing = (state: AssistantPresentation.PrecipitationState, firstWet: Date?, onset: Date?)

    static func evaluate(_ facts: [AssistantFact], in window: AssistantWindow)
        -> (timing: Timing, gaps: Set<AssistantEvidence.Gap>) {
        let types = facts.filter(isType).sorted { $0.from < $1.from }
        let intersecting = types.filter { $0.until > window.from && $0.from < window.until }
        for (index, period) in intersecting.enumerated() {
            if intersecting.dropFirst(index + 1).contains(where: { $0.from < period.until && $0.value != period.value }) {
                return ((.unknown, nil, nil),
                        [.init(metric: .precipitationType, reason: .coverageMismatch, period: window.from..<window.until)])
            }
        }

        var gaps: Set<AssistantEvidence.Gap> = []
        var cursor = window.from
        for period in intersecting {
            if cursor < period.from {
                gaps.insert(.init(metric: .precipitationType, reason: .gap, period: cursor..<period.from))
            }
            cursor = max(cursor, period.until)
        }
        if cursor < window.until {
            gaps.insert(.init(metric: .precipitationType, reason: .gap, period: cursor..<window.until))
        }
        guard let wet = intersecting.first(where: { $0.value != .category("dry") }) else {
            return ((gaps.isEmpty ? .dry : .unknown, nil, nil), gaps)
        }
        let firstWet = max(wet.from, window.from)
        let preceding = types.filter { $0.until == wet.from }
        guard wet.from >= window.from, let issue = wet.issuedAt, preceding.count == 1, let prior = preceding.first,
              prior.value == .category("dry"), prior.issuedAt == issue, prior.source == wet.source,
              prior.until.timeIntervalSince(prior.from) == wet.until.timeIntervalSince(wet.from)
        else { return ((.wet, firstWet, nil), gaps) }
        return ((.wet, firstWet, wet.from), gaps)
    }

    static func isType(_ fact: AssistantFact) -> Bool {
        fact.metric == .precipitationType && fact.coverage == .period && fact.basis == .forecast
    }
}

extension AssistantEvidence {
    public func forPrecipitation(in window: AssistantWindow) -> AssistantEvidence {
        var result = self
        let evaluated = AssistantPrecipitation.evaluate(facts, in: window)
        result.gaps = Set(gaps.filter { $0.metric != .precipitationType || $0.period == nil })
        result.gaps.formUnion(evaluated.gaps)
        // An out-of-window predecessor contributes only to a verified onset.
        if evaluated.timing.onset == nil {
            result.facts.removeAll {
                AssistantPrecipitation.isType($0) && $0.until == window.from && $0.value == .category("dry")
            }
        }
        return result
    }
}
