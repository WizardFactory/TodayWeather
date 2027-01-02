import Foundation

public struct AssistantPresentation: Sendable {
    public enum Temperature: String, Sendable { case c = "C", f = "F" }
    public enum Speed: String, Sendable { case mps = "m/s", kmh = "km/h", mph }
    public enum Precipitation: String, Sendable { case mm, inches = "in" }
    public let language: String
    private let temperature: Temperature
    private let speed: Speed
    private let precipitation: Precipitation

    private typealias Phrases = [String: [String: String]]
    private static let catalog: [String: Phrases] = AssistantAssets.load("phrases") ?? [:]

    public init(languages: [String], temperature: Temperature = .c, speed: Speed = .mps,
                precipitation: Precipitation = .mm) {
        self.language = languages.lazy.compactMap { Locale(identifier: $0).language.languageCode?.identifier }
            .first(where: { Self.catalog[$0] != nil }) ?? "en"
        self.temperature = temperature
        self.speed = speed
        self.precipitation = precipitation
    }

    private func phrase(_ group: String, _ key: String) -> String {
        Self.catalog[language]?[group]?[key] ?? Self.catalog["en"]?[group]?[key] ?? ""
    }

    public func reason(_ reason: AssistantReason) -> String { phrase("reasons", reason.rawValue) }
    public func status(_ status: AssistantStatus) -> String { phrase("statuses", status.rawValue) }
    public func privateLabel() -> String { phrase("labels", "privateLocation") }
    public func decision(_ decision: AssistantDecision) -> String {
        let action = decision.action.map { phrase("actions", $0.rawValue) }
        let version = decision.version.map { "[\($0)]" }
        return [action, reason(decision.reason), version].compactMap { $0 }.joined(separator: " ")
    }

    /// A single-site spoken briefing and card. The caller keeps all facts in the detailed result.
    public func briefing(_ evidence: AssistantEvidence, window: AssistantWindow) -> String {
        let facts = evidence.facts.sorted { $0.from < $1.from }
        let timedTemperature = facts.filter { $0.metric == .temperature && $0.coverage == .instant }
        let observed = timedTemperature.last(where: { $0.basis == .observed })
        let temperature = window.isNow ? observed ?? timedTemperature.first : timedTemperature.first
        var displayed: [AssistantFact] = []
        var lines: [String] = []

        if let temperature {
            let metric = phrase("metrics", AssistantMetric.temperature.rawValue)
            let basis = phrase("basis", temperature.basis.rawValue)
            lines.append("\(metric) \(reading(temperature)) · \(basis)")
            displayed.append(temperature)
        }
        let from = stamp(temperature?.from ?? window.from, zone: window.zone)
        let isPoint = window.until.timeIntervalSince(window.from) <= 0.001001
        let period = isPoint ? from : stamp(window.from, zone: window.zone) + " – " + stamp(window.until, zone: window.zone)
        let zone = TimeZone(identifier: window.zone)?.localizedName(for: .shortGeneric, locale: Locale(identifier: language))
        lines.append(period + " · " + (zone ?? window.zone))

        let companions: [AssistantMetric] = [.feelsLike, .sky, .wind, .yesterdayDelta]
        let sample = temperature?.from ?? window.from
        let local = companions.compactMap { metric in
            facts.last { fact in
                guard fact.metric == metric && fact.coverage == .instant else { return false }
                if metric == .yesterdayDelta { return window.isNow && abs(fact.from.timeIntervalSince(sample)) <= 3600 }
                return fact.from == sample && (temperature == nil || fact.basis == temperature?.basis)
            }
        }
        if !local.isEmpty {
            lines.append(local.map {
                $0.metric == .sky ? reading($0) : phrase("metrics", $0.metric.rawValue) + " " + reading($0)
            }.joined(separator: " · "))
            displayed += local
        }
        if let calendar = AssistantWindow.calendar(window.zone) {
            let day = AssistantWindow.dayString(sample, calendar)
            let extrema = ["min", "max"].compactMap { statistic in
                facts.first { $0.metric == .temperature && $0.coverage == .aggregate && $0.statistic == statistic
                    && AssistantWindow.dayString($0.from, calendar) == day }
            }
            if !extrema.isEmpty {
                lines.append(extrema.map { phrase("statistics", $0.statistic ?? "") + " " + reading($0) }.joined(separator: " · "))
                displayed += extrema
            }
        }
        if let summary = facts.first(where: { $0.metric == .summary && $0.from <= sample && sample < $0.until }) {
            lines.append(reading(summary))
            displayed.append(summary)
        }
        let credits = Set(displayed.map(\.credit)).sorted()
        if !credits.isEmpty { lines.append(credits.joined(separator: " · ")) }
        lines += gapLines(evidence)
        return lines.joined(separator: "\n")
    }

    public func weather(_ evidence: AssistantEvidence, window: AssistantWindow,
                        operation: AssistantOperation, limit: Int = 8) -> String {
        let facts = evidence.facts.sorted {
            ($0.from, $0.metric.rawValue, $0.statistic ?? "") < ($1.from, $1.metric.rawValue, $1.statistic ?? "")
        }
        let usable = facts.filter { $0.until != window.from || $0.basis == .observed || $0.from == $0.until }
        let from = stamp(window.from, zone: window.zone)
        let isPoint = window.until.timeIntervalSince(window.from) <= 0.001001
        let period = isPoint ? from : from + " – " + stamp(window.until, zone: window.zone)
        var lines = ["\(period) · \(window.zone)"]
        if operation == .precipitation {
            let timing = Self.precipitationTiming(evidence, window: window)
            lines.append(phrase("precipitation", timing.state.rawValue))
            if let first = timing.firstWet {
                lines.append(phrase("labels", "firstWetAt") + " " + stamp(first, zone: window.zone))
            }
            if let onset = timing.onset {
                lines.append(phrase("labels", "onsetAt") + " " + stamp(onset, zone: window.zone))
            }
        }
        for fact in usable.prefix(limit) {
            let metric = phrase("metrics", fact.metric.rawValue)
            let label = fact.statistic.map { metric + " · " + phrase("statistics", $0) } ?? metric
            let basis = phrase("basis", fact.basis.rawValue)
            let grade = [fact.pollutant?.rawValue, fact.standard?.rawValue].compactMap { $0 }.joined(separator: " ")
            let start = stamp(fact.from, zone: window.zone)
            let span = fact.from == fact.until ? start : start + " – " + stamp(fact.until, zone: window.zone)
            lines.append("\(label) \(reading(fact)) \(grade) · \(basis) · \(span) · \(fact.credit)")
        }
        if usable.count > limit { lines.append(phrase("labels", "more")) }
        lines += gapLines(evidence)
        return lines.joined(separator: "\n")
    }

    private func gapLines(_ evidence: AssistantEvidence) -> [String] {
        let grouped = Dictionary(grouping: evidence.gaps, by: \.reason)
        return grouped.keys.sorted(by: { $0.rawValue < $1.rawValue }).map { key in
            let metrics = Set(grouped[key, default: []].compactMap(\.metric)).map { phrase("metrics", $0.rawValue) }.sorted()
            return ([reason(key)] + metrics).joined(separator: " · ")
        }
    }

    public enum PrecipitationState: String, Sendable { case wet, dry, unknown }

    public static func precipitationTiming(_ evidence: AssistantEvidence, window: AssistantWindow)
        -> (state: PrecipitationState, firstWet: Date?, onset: Date?) {
        AssistantPrecipitation.evaluate(evidence.facts, in: window).timing
    }

    private func stamp(_ date: Date, zone: String) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: language)
        formatter.timeZone = TimeZone(identifier: zone)
        formatter.dateStyle = .short
        formatter.timeStyle = .short
        return formatter.string(from: date)
    }

    private static let levels = ["none", "very_low", "low", "moderate", "high", "very_high"]

    private func pollen(_ value: AssistantValue) -> String {
        guard case .category(let code) = value else { return phrase("labels", "noReading") }
        let kind: String
        let index: Int
        if let match = code.wholeMatch(of: #/kma_(oak|pine|weeds)_grade_([0-3])/#), let grade = Int(match.2) {
            kind = match.1 == "weeds" ? "kma_weeds" : "plant_" + match.1.uppercased()
            index = grade + 2
        } else if let match = code.wholeMatch(of: #/((?:type|plant)_[A-Z][A-Z0-9_]{0,63})_index_([0-5])/#), let level = Int(match.2) {
            kind = String(match.1)
            index = level
        } else {
            return phrase("labels", "noReading")
        }
        let name = phrase("pollenKinds", kind)
        return (name.isEmpty ? phrase("metrics", "pollen") : name) + ": " + phrase("levels", Self.levels[index])
    }

    private func reading(_ fact: AssistantFact) -> String {
        if fact.metric == .pollen { return pollen(fact.value) }
        switch fact.value {
        case .category(let value):
            let wet = phrase("wetTypes", value)
            if !wet.isEmpty { return wet }
            if let sky = Self.skyOrder.firstIndex(of: value), let terms = Self.sky[language] { return terms[sky] }
            return value
        case .number(var value):
            var unit = fact.unit
            if unit == "C", temperature == .f {
                value = value * 1.8 + (fact.metric == .yesterdayDelta ? 0 : 32)
                unit = "F"
            }
            if unit == "m/s" {
                value *= speed == .mps ? 1 : speed == .kmh ? 3.6 : 1 / 0.44704
                unit = speed.rawValue
            }
            if unit == "mm", precipitation == .inches {
                value /= 25.4
                unit = precipitation.rawValue
            }
            if ["C", "F"].contains(unit) { unit = "°" + unit }
            let formatted = value.formatted(.number.precision(.fractionLength(0...2)).locale(Locale(identifier: language)))
            return formatted + (["index", "grade"].contains(unit) ? "" : " " + unit)
        }
    }

    private static let skyOrder = ["clear", "partly_cloudy", "mostly_cloudy", "overcast", "none"]
    private static let sky = [
        "en": ["Clear", "Partly cloudy", "Mostly cloudy", "Overcast", "None"],
        "es": ["Despejado", "Parcialmente nublado", "Mayormente nublado", "Cubierto", "Ninguno"],
        "ja": ["快晴", "晴れ時々曇り", "曇りがち", "曇り", "なし"],
        "de": ["Klar", "Teilweise bewölkt", "Überwiegend bewölkt", "Bedeckt", "Keine"],
        "pt": ["Céu limpo", "Parcialmente nublado", "Predominantemente nublado", "Encoberto", "Nenhum"],
        "fr": ["Dégagé", "Partiellement nuageux", "Très nuageux", "Couvert", "Aucun"],
        "ko": ["맑음", "구름 조금", "구름 많음", "흐림", "없음"]
    ]
}
