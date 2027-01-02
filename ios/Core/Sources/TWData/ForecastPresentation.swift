import Foundation
import TWDomain
import TWModel
import TWStorage

/// Display-only projection of the accepted selector result. The selector's IDs and order are preserved.
public struct ForecastPresentation: Sendable, Equatable {
    public struct Message: Identifiable, Sendable, Equatable {
        public let id: String
        public let text: String
        public let action: String?
        public let kind: String
        public let isRanked: Bool
    }

    public let owner: String
    public let messages: [Message]
    public let nextChange: Date?
    public let continuationIds: [String]

    public static func milliseconds(_ time: Date) -> Int64 {
        Int64((time.timeIntervalSince1970 * 1000).rounded())
    }

    public static func windMeasurement(_ mps: Double, unit: String) -> (value: Double, unit: String) {
        switch unit {
        case "km/h": (mps * 3.6, unit)
        case "mph": (mps / 0.44704, unit)
        case "kt": (mps / 0.514444, unit)
        case "bft": (Double([0.3, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7].filter { mps >= $0 }.count), "Bft")
        default: (mps, "m/s")
        }
    }

    public static func authoritative(_ response: CoordinateWarnings, country: String?, at now: Date) -> Bool {
        guard let country, country != "KR",
              response.selectionPayload?["location"]?["country"]?.stringValue == country else { return false }
        return response.sources.contains {
            ($0.issuer == "meteo-france" || country != "FR") &&
            ($0.issuer.lowercased() == "aemet" || country != "ES") &&
            $0.state == .current && ($0.asOf ?? .distantFuture) <= now && ($0.freshUntil ?? .distantPast) > now
        }
    }

    /// A rejected response must not clear the still-current receipt when SelectionProducts completes a dispatch.
    public static func canReplace(_ payload: JSONValue?, target: SelectionTarget, scope: ForecastSelectionScope,
                                  at now: Int64, zone: String? = nil) -> Bool {
        guard let payload else { return false }
        let reply = ForecastSelectionSupplement(payload: payload, generation: scope.generation, placeId: scope.placeId,
                                                lat: target.lat, lon: target.lon)
        return ForecastSelectionWire.productFacts(target.product, reply, scope, now, zone).contains {
            now < ($0.eligibleUntilMs ?? .max) && ($0.kind != "forecast" || now <= $0.atMs)
        }
    }

    public static func kmaWarningName(_ original: String, hazard: Int?, level: Int?, locale: Locale,
                                      text: (String) -> String) -> String {
        guard locale.language.languageCode?.identifier != "ko",
              let hazard, (1...13).contains(hazard), let level, (1...4).contains(level) else { return original }
        return text("LOC_FORECAST_KMA_NAME")
            .replacingOccurrences(of: "{hazard}", with: text("LOC_FORECAST_KMA_HAZARD_\(hazard)"))
            .replacingOccurrences(of: "{level}", with: text("LOC_FORECAST_KMA_LEVEL_\(level)"))
    }

    public static func build(_ result: ForecastSelectionResult, warnings: [CoordinateWarnings.Warning],
                             domestic: [JSONValue], at now: Date, zone: TimeZone?, units: UnitSettings,
                             locale: Locale, text: (String) -> String) -> Self {
        let instant = milliseconds(now)
        let dates = DateFormatter()
        dates.locale = locale
        dates.timeZone = zone ?? .gmt
        dates.setLocalizedDateFormatFromTemplate("EEE Md")
        let times = DateFormatter()
        times.locale = locale
        times.timeZone = zone ?? .gmt
        times.setLocalizedDateFormatFromTemplate("Mdjm")
        func date(_ ms: Int64) -> Date { Date(timeIntervalSince1970: Double(ms) / 1000) }
        func stamp(_ ms: Int64) -> String { zone == nil ? "" : times.string(from: date(ms)) }
        func format(_ value: Double) -> String {
            value.formatted(.number.precision(.fractionLength(0...1)).locale(locale))
        }
        func temperature(_ c: Double?, _ f: Double? = nil) -> String? {
            if let c {
                return format(units.temperatureUnit == "F" ? c * 1.8 + 32 : c) + "°" + units.temperatureUnit
            }
            return f.map { format($0) + "°F" }
        }
        func pieces(_ strings: String?...) -> String {
            strings.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        }
        func localized(_ key: String, _ args: [String: String]) -> String {
            args.reduce(text("LOC_FORECAST_" + key)) {
                $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value)
            }
        }
        func unique<T>(_ values: [T]) -> T? { values.count == 1 ? values[0] : nil }
        func level(_ period: VigilancePeriod) -> Int {
            switch period.severity {
            case "Rouge": 3
            case "Orange": 2
            case "Jaune": 1
            default: 0
            }
        }
        func hazard(_ period: VigilancePeriod) -> String { period.department + ":" + period.eventCode }
        func periodStart(_ warning: CoordinateWarnings.Warning) -> Date? {
            RegionalForecast.instant(warning.payload["onsetAt"]?.stringValue ?? warning.payload["periodStartsAt"]?.stringValue)
        }
        func eventCode(_ warning: CoordinateWarnings.Warning) -> String? {
            warning.payload["eventCode"]?.stringValue ?? warning.payload["eventCode"]?.numberValue?.text
        }
        func original(_ period: VigilancePeriod) -> CoordinateWarnings.Warning? {
            unique(warnings.filter {
                $0.issuer == "meteo-france" && $0.id == period.id &&
                $0.payload["area"]?["type"]?.stringValue == "department" &&
                $0.payload["area"]?["code"]?.stringValue == period.department &&
                eventCode($0) == period.eventCode &&
                $0.payload["severity"]?.stringValue.flatMap { ["Jaune", "Orange", "Rouge"].contains($0) ? $0 : nil } == period.severity &&
                ($0.payload["onsetAt"]?.stringValue == nil) == (period.timing == "period-maximum") &&
                periodStart($0).map(milliseconds) == period.startMs &&
                $0.effectiveAt <= now && RegionalForecast.effectiveEnd($0) > max(now, date(period.startMs))
            })
        }
        func periodText(_ period: VigilancePeriod) -> String {
            pieces(original(period)?.event, period.severity,
                   period.timing == "period-maximum" ? text("LOC_FORECAST_PERIOD_MAX") : nil,
                   period.timing == "period-maximum" ? zone.map { _ in dates.string(from: date(period.startMs)) } : stamp(period.startMs))
        }
        func french(_ decision: VigilanceDecision) -> String {
            guard let lead = original(decision.lead) else { return text("LOC_FORECAST_WARNINGS") }
            var named = Set<String>()
            var clauses = [decision.lead.startMs > instant
                           ? localized("LATER_ALERT", ["alert": periodText(decision.lead)]) : periodText(decision.lead)]
            let escalation = decision.upgrades.first.map { $0.peak ?? $0.next }.flatMap { period in
                original(period) == nil ? nil : period
            }
            if let escalation {
                clauses.append(localized("ESCALATION", ["alert": periodText(escalation)]))
                named.insert(hazard(escalation))
            }
            if decision.lead.startMs <= instant, now < RegionalForecast.effectiveEnd(lead) {
                let periods = result.supportingFacts.compactMap(\.vigilance)
                let active = Set(periods.filter { period in
                    guard let warning = original(period) else { return false }
                    return level(period) > 0 && period.startMs <= instant && now < RegionalForecast.effectiveEnd(warning)
                }.map(hazard))
                let later = periods.enumerated().filter { _, period in
                    guard let warning = original(period) else { return false }
                    return period.startMs > instant && level(period) > level(decision.lead) &&
                        !active.contains(hazard(period)) && date(period.startMs) < RegionalForecast.effectiveEnd(warning)
                }.sorted { a, b in
                    let left = a.element, right = b.element
                    if level(left) != level(right) { return level(left) > level(right) }
                    if left.startMs != right.startMs { return left.startMs < right.startMs }
                    if a.offset != b.offset { return a.offset < b.offset }
                    return left.id < right.id
                }.first?.element
                if let later, escalation == nil || level(later) > level(escalation!) {
                    clauses.append(localized("LATER_ALERT", ["alert": periodText(later)]))
                    named.insert(hazard(later))
                }
            }
            named.remove(hazard(decision.lead))
            let remainder = max(0, result.additionalWarningCount - named.count)
            if remainder > 0 { clauses.append(localized("MORE_WARNINGS", ["count": format(Double(remainder))])) }
            return clauses.joined(separator: " · ")
        }
        let grades = ["GRADE_GOOD", "GRADE_MODERATE", "GRADE_UNHEALTHY", "GRADE_VERY_UNHEALTHY"]
        let categories = ["GRADE_GOOD", "OWM_FAIR", "GRADE_MODERATE", "OWM_POOR", "OWM_VERY_POOR"]
        let pollenGrades = ["POLLEN_LOW", "POLLEN_MODERATE", "POLLEN_HIGH", "POLLEN_VERY_HIGH"]
        let species = ["flowerWoody": "OAK", "flowerPine": "PINE", "flowerWeeds": "WEEDS",
                       "BIRCH": "BIRCH", "ALDER": "ALDER", "GRASS": "GRASS", "MUGWORT": "MUGWORT",
                       "OLIVE": "OLIVE", "RAGWEED": "RAGWEED", "JAPANESE_CEDAR": "JAPANESE_CEDAR",
                       "TREE": "TREE", "WEED": "WEED", "OAK": "OAK", "PINE": "PINE"]
        let sources = ["airkorea": "AirKorea", "openweather": "OpenWeather", "google": "Google Maps",
                       "visualcrossing": "Visual Crossing", "kma": "KMA", "cams_europe": "CAMS"]
        func namedValue(_ value: Double?, _ labels: [String], first: Int) -> String? {
            guard let value, let number = Int(exactly: value), labels.indices.contains(number - first) else { return nil }
            return text("LOC_FORECAST_" + labels[number - first])
        }
        func describe(_ row: ForecastSelectionResult.Row) -> String {
            let fact = unique(result.supportingFacts.filter {
                $0.id == row.id && $0.kind == row.kind && $0.atMs == row.atMs &&
                ($0.topic == row.topic || row.kind == "range") && $0.detailOnly != true &&
                $0.canonicalValue == row.canonicalValue
            })
            let at = result.weatherClock?.basis == "reference" && result.weatherClock?.atMs == row.atMs &&
                ["observation", "comparison"].contains(row.kind)
                ? localized("REFERENCE", ["time": stamp(row.atMs)]) : stamp(row.atMs)
            let value = fact?.canonicalValue
            if row.kind == "range" {
                let label: String
                if let high = temperature(fact?.highC, fact?.highF), let low = temperature(fact?.lowC, fact?.lowF) {
                    label = localized("RANGE", ["high": high, "low": low])
                } else {
                    label = text("LOC_FORECAST_RANGE_TITLE")
                }
                return pieces(label, zone == nil ? nil : dates.string(from: date(row.atMs)))
            }
            switch row.topic {
            case "warning":
                if let decision = result.vigilance, decision.lead.id == row.id { return french(decision) }
                let warning = unique(warnings.filter { $0.id == row.id && $0.issuer == fact?.source })
                let kma = domestic.first {
                    $0["weather"]?.numberValue?.double == fact?.kmaWeather.map(Double.init) &&
                    $0["level"]?.numberValue?.double == fact?.kmaLevel.map(Double.init)
                }
                let kmaEvent = kma.flatMap { item in
                    item["weatherStr"]?.stringValue.map {
                        kmaWarningName($0 + (item["levelStr"]?.stringValue ?? ""), hazard: fact?.kmaWeather,
                                       level: fact?.kmaLevel, locale: locale, text: text)
                    }
                }
                let actualEnd = warning?.issuer == "meteo-france" ? nil : warning?.endsAt
                    .flatMap { milliseconds($0) == row.untilMs ? stamp(milliseconds($0)) : nil }
                let remaining = result.additionalWarningCount
                return pieces(warning?.event ?? kmaEvent ?? text("LOC_FORECAST_WARNINGS"),
                              warning?.payload["severity"]?.stringValue,
                              warning?.payload["area"]?["name"]?.stringValue ?? kma?["locationName"]?.stringValue,
                              fact?.periodStartMs.map(stamp), actualEnd,
                              remaining > 0 ? localized("MORE_WARNINGS", ["count": format(Double(remaining))]) : nil)
            case "aqi":
                let scale: String = switch fact?.scale {
                case "airkorea": "AirKorea"
                case "owm": text("LOC_FORECAST_OWM")
                case "epa": "US EPA AQI"
                case "uaqi": "Google UAQI"
                default: text("LOC_AQI")
                }
                let reading: String? = switch fact?.scale {
                case "airkorea": namedValue(value, grades, first: 1)
                case "owm": namedValue(value, categories, first: 1)
                case "epa", "uaqi": value.map(format)
                default: nil
                }
                let basis = row.kind == "onset" ? "AIR_ONSET" : row.kind == "forecast" ? "AIR_FORECAST"
                    : result.airClock?.atMs == row.atMs ? result.airClock?.basis.flatMap {
                        ["observation": "AIR_OBSERVED", "modeled": "AIR_MODELED", "reference": "AIR_REFERENCE"][$0]
                    } : nil
                let source = fact?.source.flatMap { $0 == "airkorea" || $0 == "openweather" && fact?.scale == "owm" ? nil : sources[$0] }
                return pieces(scale, reading, basis.map { text("LOC_FORECAST_" + $0) }, source, fact?.station, stamp(row.atMs))
            case "wind_gust":
                let speed = value.map {
                    let wind = windMeasurement($0, unit: units.windSpeedUnit)
                    return format(wind.value) + " " + wind.unit
                }
                return pieces(text(row.kind == "gust" ? "LOC_REGIONAL_GUSTS" : "LOC_WIND_SPEED"), speed, at)
            case "heat_feels":
                return pieces(text("LOC_FEELS_LIKE"), temperature(fact?.feelsC, fact?.feelsF), at)
            case "comparison":
                let delta: Double?
                if let high = fact?.highC, let low = fact?.lowC { delta = (high - low) * (units.temperatureUnit == "F" ? 1.8 : 1) }
                else if let high = fact?.highF, let low = fact?.lowF { delta = high - low }
                else { delta = nil }
                return pieces(text("LOC_FORECAST_PRIOR_HOUR"), delta.map {
                    ($0 > 0 ? "+" : "") + format($0) + "°" + (fact?.highC != nil && fact?.lowC != nil ? units.temperatureUnit : "F")
                }, at)
            case "rain":
                if row.kind == "interval" { return pieces(text("LOC_FORECAST_PRECIP_SAMPLES"), at, fact?.lastSampleMs.map(stamp)) }
                let wet: [Int: String] = [1: "RAIN", 2: "MIXED", 3: "SNOW", 4: "SHOWER", 5: "RAIN", 6: "MIXED", 7: "SNOW"]
                let event = text("LOC_FORECAST_" + (fact?.wetType.flatMap { wet[$0] } ?? "PRECIP"))
                let amount = row.kind == "observation" ? value.map { v in
                    let unit = units.precipitationUnit
                    return format(unit == "in" ? v / 25.4 : v) + " " + unit
                } : nil
                return pieces(row.kind == "onset" ? localized("ONSET", ["event": event]) : event, at, amount)
            case "uv":
                return pieces("UV", value.map(format), at, row.kind == "window" ? row.untilMs.map(stamp) : nil)
            case "wbgt_heat":
                return pieces(text("LOC_REGIONAL_WBGT"), temperature(value), at)
            case "night_heat":
                return pieces(text("LOC_FORECAST_NIGHT_HEAT"), temperature(value), at, row.untilMs.map(stamp))
            case "pollen":
                let dateLabel = fact?.dateBasis == "utc" ? String(ISO8601DateFormatter().string(from: date(row.atMs)).prefix(10)) + " UTC"
                    : zone.map { _ in dates.string(from: date(row.atMs)) }
                let quantity: String? = switch fact?.scale {
                case "kma": namedValue(value, pollenGrades, first: 0)
                case "cams": value.map { format($0) + " " + text("LOC_FORECAST_POLLEN_CONCENTRATION") }
                case "google": value.map { text("LOC_FORECAST_POLLEN_INDEX") + " " + format($0) }
                default: nil
                }
                return pieces(text("LOC_POLLEN_RISK"), fact?.species.flatMap { species[$0] }.map { text("LOC_FORECAST_POLLEN_" + $0) },
                              quantity, fact?.source.flatMap { sources[$0] }, dateLabel, fact?.attribution)
            default: return pieces(text("LOC_CURRENT"), at)
            }
        }
        let ranked = result.owner == "ranked"
        let messages = result.rows.enumerated().map { index, row in
            Message(id: row.id, text: ranked ? result.rankedPhrases[index] : describe(row),
                    action: row.action, kind: row.kind, isRanked: ranked)
        }
        let changes = ([result.nextChangeMs] + result.supportingFacts.map(\.eligibleUntilMs))
            .compactMap { $0 }.filter { instant < $0 }
        return Self(owner: result.owner, messages: messages, nextChange: changes.min().map(date),
                    continuationIds: result.vigilance?.continuationIds ?? [])
    }
}
