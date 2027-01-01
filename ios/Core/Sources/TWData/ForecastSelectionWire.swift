import Foundation
import TWDomain
import TWModel

/// Original response fields are kept in memory because the legacy conversion flattens clocks and units.
public struct ForecastWireEvidence: Sendable, Equatable {
    let raw: JSONValue
    public let generation: String
    public let placeId: String
    public let airUnit: String
    public let language: String?
    public let version: String?

    public init(raw: JSONValue, generation: String, placeId: String, airUnit: String, language: String? = nil,
                version: String? = nil) {
        self.raw = raw
        self.generation = generation
        self.placeId = placeId
        self.airUnit = airUnit
        self.language = language
        self.version = version
    }

    public func input(scope: ForecastSelectionScope, at now: Int64, supplements: ForecastSelectionSupplements = .init()) -> ForecastSelectionInput {
        func korean(_ value: String) -> Bool {
            value.lowercased().split(omittingEmptySubsequences: false, whereSeparator: { "-_,;".contains($0) }).first == "ko"
        }
        guard generation == scope.generation, placeId == scope.placeId, airUnit == scope.airUnit, version == TWModel.apiVersion, scope.version == version,
              scope.country != "KR" || (language.map(korean) ?? korean(scope.language)) == korean(scope.language) else {
            return ForecastSelectionInput()
        }
        return ForecastSelectionWire.adapt(raw, scope: scope, at: now, supplements: supplements)
    }
}

public struct ForecastSelectionSupplement: Sendable {
    public let payload: JSONValue
    public let generation: String
    public let placeId: String
    public let lat: Double
    public let lon: Double

    public init(payload: JSONValue, generation: String, placeId: String, lat: Double, lon: Double) {
        self.payload = payload
        self.generation = generation
        self.placeId = placeId
        self.lat = lat
        self.lon = lon
    }

    fileprivate func matches(_ scope: ForecastSelectionScope) -> Bool {
        generation == scope.generation && placeId == scope.placeId
    }
}

public struct ForecastSelectionSupplements: Sendable {
    public let warnings: ForecastSelectionSupplement?
    public let air: ForecastSelectionSupplement?
    public let pollen: ForecastSelectionSupplement?

    public init(warnings: ForecastSelectionSupplement? = nil, air: ForecastSelectionSupplement? = nil,
                pollen: ForecastSelectionSupplement? = nil) {
        self.warnings = warnings
        self.air = air
        self.pollen = pollen
    }
}

public enum ForecastSelectionWire {
    private static let hour = ForecastSelector.hour

    private static func optional(_ value: JSONValue?) -> JSONValue? {
        value == .null ? nil : value
    }

    private static func label(_ value: JSONValue?) -> String? {
        guard let label = value?.stringValue, !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return label
    }

    private static func number(_ value: JSONValue?) -> Double? {
        guard let number = value?.numberValue?.double, number.isFinite else { return nil }
        return number
    }

    private static func integer(_ value: JSONValue?) -> Int64? {
        number(value).flatMap(Int64.init(exactly:))
    }

    private static func millis(_ date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 * 1_000).rounded())
    }

    private static func absolute(_ text: String?) -> Int64? {
        guard let text, text.range(of: #"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$"#, options: .regularExpression) != nil else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = parser.date(from: text) { return millis(date) }
        parser.formatOptions = [.withInternetDateTime]
        return parser.date(from: text).map(millis)
    }

    private static func zone(_ name: String?) -> TimeZone? {
        guard let name, name == "UTC" || name.contains("/") else { return nil }
        return TimeZone(identifier: name)
    }

    private static func format(_ zone: TimeZone, _ text: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = zone
        f.dateFormat = text
        return f
    }

    private static func local(_ value: String?, _ zone: TimeZone?) -> Int64? {
        if let instant = absolute(value) { return instant }
        guard let value, let zone else { return nil }
        let source = value.replacingOccurrences(of: #"^(\d{4})[.\-](\d{2})[.\-](\d{2})[.T ]"#, with: "$1-$2-$3 ", options: .regularExpression)
        guard source.range(of: #"^\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?$"#, options: .regularExpression) != nil else { return nil }
        let stamp = source.count == 16 ? source + ":00" : source
        if stamp.hasSuffix(" 24:00:00"), zone.identifier == "Asia/Seoul" {
            let day = format(TimeZone(secondsFromGMT: 0)!, "yyyy-MM-dd")
            let date = String(stamp.prefix(10))
            guard let start = day.date(from: date), day.string(from: start) == date else { return nil }
            return local(day.string(from: start.addingTimeInterval(86_400)) + " 00:00", zone)
        }
        let utc = format(TimeZone(secondsFromGMT: 0)!, "yyyy-MM-dd HH:mm:ss")
        guard let wall = utc.date(from: stamp), utc.string(from: wall) == stamp else { return nil }
        let city = format(zone, "yyyy-MM-dd HH:mm:ss")
        let candidates = Set([-86_400.0, 0, 86_400].compactMap { probe -> Int64? in
            let offset = zone.secondsFromGMT(for: wall.addingTimeInterval(probe))
            let instant = wall.addingTimeInterval(-Double(offset))
            return city.string(from: instant) == stamp ? millis(instant) : nil
        })
        return candidates.count == 1 ? candidates.first : nil
    }

    private static func kmaStamp(_ value: String?, _ zone: TimeZone?, allowEndOfDay: Bool = false) -> Int64? {
        guard let value, value.range(of: #"^\d{12}$"#, options: .regularExpression) != nil else { return local(value, zone) }
        let digits = Array(value)
        let hours = Int(String(digits[8..<10])) ?? 99
        let minutes = Int(String(digits[10..<12])) ?? 99
        guard minutes <= 59, hours <= 23 || allowEndOfDay && hours == 24 && minutes == 0 else { return nil }
        let day = String(digits[0..<4]) + "-" + String(digits[4..<6]) + "-" + String(digits[6..<8])
        return local(day + " " + String(digits[8..<10]) + ":" + String(digits[10..<12]), zone)
    }

    private static func slot(_ row: JSONValue, _ zone: TimeZone?, domestic: Bool) -> Int64? {
        guard let raw = row["date"]?.stringValue, zone != nil else { return nil }
        let date = raw.filter { $0 != "-" && $0 != "." }
        guard date.count == 8, date.allSatisfy(\.isNumber) else { return nil }
        let digits = Array(date)
        let prefix = String(digits[0..<4]) + "-" + String(digits[4..<6]) + "-" + String(digits[6..<8])
        var h = integer(row["time"])
        var minute = "00"
        if domestic, let time = row["time"]?.stringValue, time.count == 4 {
            h = Int64(time.prefix(2))
            minute = String(time.suffix(2))
        }
        guard let h, (0...(domestic ? 24 : 23)).contains(h) else { return nil }
        return local(prefix + " " + String(format: "%02lld", h) + ":" + minute, zone)
    }

    private static func time(_ row: JSONValue, _ zone: TimeZone?, domestic: Bool) -> ForecastSelectionClock? {
        let fallback = slot(row, zone, domestic: domestic)
        if !domestic {
            let full = [row["dateObj"], row["stnDateTime"]].compactMap { $0 }.filter { $0 != .null }
            if !full.isEmpty {
                let times = full.map { local($0.stringValue, zone) }
                guard let first = times[0], times.allSatisfy({ $0 == first }) else { return nil }
                if let fallback, let zone {
                    let hourFormat = format(zone, "yyyy-MM-dd HH")
                    if hourFormat.string(from: Date(timeIntervalSince1970: Double(fallback) / 1_000)) !=
                        hourFormat.string(from: Date(timeIntervalSince1970: Double(first) / 1_000)) { return nil }
                }
                return ForecastSelectionClock(atMs: first, precision: "minute", basis: "reference")
            }
            return fallback.map { ForecastSelectionClock(atMs: $0, precision: "hour", basis: "reference") }
        }
        let station = local(row["stnDateTime"]?.stringValue, zone)
        let current = local(row["dateObj"]?.stringValue, zone)
        if let station, let current, station != current { return nil }
        guard let at = station ?? current ?? fallback else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone ?? TimeZone(secondsFromGMT: 32_400)!
        let dayEnd = calendar.dateInterval(of: .day, for: Date(timeIntervalSince1970: Double(at) / 1_000))?.end
        return ForecastSelectionClock(atMs: at, eligibleUntilMs: min(at + 3 * hour, dayEnd.map(millis) ?? .max),
                                      precision: "minute", basis: "observation")
    }

    private static func air(_ wire: JSONValue, _ row: JSONValue, _ unit: String?, _ scope: ForecastSelectionScope, _ zone: TimeZone?,
                            domestic: Bool) -> (ForecastSelectionClock, ForecastSelectionFact)? {
        guard let sample = row["arpltn"], let at = local(sample["dataTime"]?.stringValue, zone) else { return nil }
        let index = number(sample["aqiValue"]), grade = integer(sample["aqiGrade"])
        let valid = (index ?? -1) >= 0 && (1...(domestic ? 4 : 6)).contains(grade ?? 0)
        let name = sample["stationName"]?.stringValue.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        let stations = ((wire["airInfoList"]?.arrayValue ?? []) + [wire["airInfo"] ?? .null]).filter { info in
            let last = info["last"]
            return name != nil && last?["stationName"]?.stringValue == name && local(last?["dataTime"]?.stringValue, zone) == at
        }
        let explicit = sample["source"]?.stringValue
        let station = domestic && valid && name != nil && (optional(sample["source"]) == nil || explicit == "airkorea") &&
            (stations.isEmpty ? explicit == "airkorea" : stations.count == 1 && stations.allSatisfy { info in
                let last = info["last"]
                return info["source"]?.stringValue == "airkorea" && (optional(last?["source"]) == nil || last?["source"]?.stringValue == "airkorea") &&
                    number(last?["aqiValue"]) == index && integer(last?["aqiGrade"]) == grade
            })
        let provider = station ? "airkorea" : explicit ?? "unknown"
        let last = wire["airInfo"]?["last"] ?? .null
        let mirrors = [row, sample, last].allSatisfy { item in
            ["aqiValue", "aqiIndex", "khaiValue"].allSatisfy { optional(item[$0]) == nil || number(item[$0]) == index } &&
                ["aqiGrade", "khaiGrade"].allSatisfy { optional(item[$0]) == nil || integer(item[$0]) == grade }
        }
        let converted = !domestic && valid && mirrors && ["google", "openweather", "visualcrossing"].contains(provider) &&
            (row["airSource"]?.stringValue == provider || provider == "google" && optional(row["airSource"]) == nil) &&
            local(row["mTime"]?.stringValue, zone) == at && (optional(last["dataTime"]) == nil || local(last["dataTime"]?.stringValue, zone) == at) &&
            (optional(last["source"]) == nil || last["source"]?.stringValue == provider) &&
            ["pm25", "pm10", "no2", "o3", "co", "so2"].contains {
                (number(sample[$0 + "Value"]) ?? -1) >= 0 && (number(sample[$0 + "Grade"]) ?? 0) > 0 &&
                    (number(sample[$0 + "Index"]) ?? -1) >= 0
            }
        let matching = unit == scope.airUnit
        let owm = !domestic && provider == "openweather" ? integer(sample["owm"]) : nil
        let scale = matching && owm.map({ (1...5).contains($0) }) == true ? "owm"
            : matching && converted && unit == "airnow" ? "epa"
            : matching && (converted || station) && unit == "airkorea" ? "airkorea" : "unknown"
        let clock = ForecastSelectionClock(atMs: at, eligibleUntilMs: at + 8 * hour, precision: "minute",
                                           basis: station ? "observation" : converted ? "modeled" : nil)
        var fact = ForecastSelectionFact(id: "air:\(provider):\(at)", topic: "aqi", kind: "observation",
                                        canonicalValue: number(sample[scale == "airkorea" ? "aqiGrade" : scale == "owm" ? "owm" : "aqiValue"]), atMs: at)
        fact.eligibleUntilMs = clock.eligibleUntilMs
        fact.station = name
        fact.source = provider
        fact.scale = scale
        fact.action = "air"
        fact.detailOnly = scale == "unknown"
        return (clock, fact)
    }

    private static func temp(_ value: JSONValue?, _ unit: String?, domestic: Bool) -> Double? {
        guard let number = number(value), !domestic || number != -50 else { return nil }
        if domestic && unit == "F" { return number >= -459 && number.rounded() == number ? number : nil }
        let result = unit == "F" ? (number - 32) * 5 / 9 : unit == "C" ? number : -.infinity
        return result >= -273.15 ? result : nil
    }

    // Lower bound on the gap after KMA floors the rounded Fahrenheit values.
    private static func gap(_ a: Double, _ b: Double, _ rounded: Bool) -> Double {
        if rounded { return max(0, abs(a - b) - 1) * 5 / 9 }
        if (a * 10).rounded() == a * 10, (b * 10).rounded() == b * 10 { return abs(a * 10 - b * 10) / 10 }
        // Only recover Fahrenheit tenths that round-trip exactly.
        let x = (a * 18 + 320).rounded(), y = (b * 18 + 320).rounded()
        if (x / 10 - 32) * 5 / 9 == a, (y / 10 - 32) * 5 / 9 == b { return abs(x - y) / 18 }
        return abs(a - b)
    }

    private static func wind(_ value: JSONValue?, _ unit: String?) -> Double? {
        guard let value = number(value), value >= 0 else { return nil }
        switch unit {
        case "m/s": return value
        case "km/h": return value / 3.6
        case "mph": return value * 0.44704
        case "kt": return value * 1852 / 3600
        default: return nil
        }
    }

    private static func append(_ facts: inout [ForecastSelectionFact], row: JSONValue, detail: JSONValue,
                               units: JSONValue, clock: ForecastSelectionClock, observation: Bool, domestic: Bool) {
        let at = clock.atMs
        let unit = units["temperatureUnit"]?.stringValue
        let rounded = domestic && unit == "F"
        if let temperature = temp(row["temp_c"], "C", domestic: domestic) ??
                temp(optional(row["t1h"]) ?? optional(row["t3h"]) ?? row["temperature"], unit, domestic: domestic),
           let apparent = temp(row["ftemp_c"], "C", domestic: domestic) ??
                temp(optional(row["sensorytem"]) ?? row["apparentTemperature"], unit, domestic: domestic) {
            var fact = ForecastSelectionFact(id: "feels:\(at)", topic: "heat_feels", kind: observation ? "observation" : "forecast",
                                             canonicalValue: gap(temperature, apparent, rounded), atMs: at)
            if rounded { fact.temperatureF = temperature; fact.feelsF = apparent }
            else { fact.temperatureC = temperature; fact.feelsC = apparent }
            fact.eligibleUntilMs = clock.eligibleUntilMs
            facts.append(fact)
        }
        if observation {
            let raw = domestic ? (units["precipitationUnit"]?.stringValue == "mm" ? number(row["rn1"]) : nil) : number(row["precip"])
            let rain = raw.flatMap { $0 > 0 ? $0 : nil }
            if let type = integer(row["pty"]), (1...(domestic ? 7 : 3)).contains(type), domestic || rain != nil {
                var fact = ForecastSelectionFact(id: "rain:\(at)", topic: "rain", kind: "observation", canonicalValue: rain, atMs: at)
                fact.wetType = Int(type)
                fact.eligibleUntilMs = clock.eligibleUntilMs
                facts.append(fact)
            }
            return
        }
        if let wbgt = number(detail["wbgtC"] ?? row["wbgtC"]) {
            facts.append(ForecastSelectionFact(id: "wbgt:\(at)", topic: "wbgt_heat", kind: "forecast", canonicalValue: wbgt, atMs: at))
        }
        let gust = number(detail["windGustMps"] ?? row["windGustMps"]).flatMap { $0 >= 0 ? $0 : nil }
        if let speed = gust ?? wind(row["windSpd_ms"], "m/s") ?? wind(optional(row["wsd"]) ?? row["windSpeed"], units["windSpeedUnit"]?.stringValue) {
            var fact = ForecastSelectionFact(id: "\(gust == nil ? "wind" : "gust"):\(at)", topic: "wind_gust",
                                             kind: gust == nil ? "sustained" : "gust", canonicalValue: speed, atMs: at)
            fact.scale = "m/s"
            fact.eligibleUntilMs = clock.eligibleUntilMs
            facts.append(fact)
        }
    }

    public static func adapt(_ raw: JSONValue, scope: ForecastSelectionScope, at now: Int64, supplements: ForecastSelectionSupplements = .init()) -> ForecastSelectionInput {
        guard scope.version == TWModel.apiVersion else { return .init() }
        if let country = label(raw["country"]), country != scope.country { return .init() }
        let domestic = raw["source"]?.stringValue == "KMA" && scope.country == "KR"
        let pubDate = raw["pubDate"]?["VC"]?.stringValue
        let world = scope.version == TWModel.apiVersion && (raw["source"]?.stringValue == "VC" || optional(raw["source"]) == nil && pubDate != nil)
        guard domestic || world else { return ForecastSelectionInput(facts: warnings(supplements.warnings, scope)) }
        let rows = raw["thisTime"]?.arrayValue ?? []
        let row = domestic ? raw["current"] ?? .null : rows.count > 1 ? rows[1] : .null
        let units = raw["units"] ?? .null
        let cityZone = zone(domestic ? "Asia/Seoul" : raw["timezone"]?["timezoneId"]?.stringValue)
        let weather = time(row, cityZone, domestic: domestic)
        let air = air(raw, row, units["airUnit"]?.stringValue, scope, cityZone, domestic: domestic)
        var facts = warnings(supplements.warnings, scope)
        if let air { facts.append(air.1) }
        facts.append(contentsOf: airOutlook(supplements.air, scope, now))
        facts.append(contentsOf: pollen(supplements.pollen, scope, cityZone, now))
        var reevaluateAtMs: Int64?
        func schedule(_ edge: Int64) {
            reevaluateAtMs = min(reevaluateAtMs ?? edge, edge)
        }
        if domestic {
            facts.append(contentsOf: kmaWarnings(now, row, weather, cityZone) { if scope.status == "live" { schedule($0) } })
        }
        if let weather { append(&facts, row: row, detail: .null, units: units, clock: weather, observation: true, domestic: domestic) }
        let worldIssue = world ? absolute(pubDate) : nil
        if let worldIssue, worldIssue > now { schedule(worldIssue) }
        let verifiedWorld = (worldIssue ?? .max) <= now
        let hourlyIssue = domestic ? kmaStamp(raw["shortestPubDate"]?.stringValue, cityZone, allowEndOfDay: true) : nil
        let shortIssue = domestic ? kmaStamp(raw["shortPubDate"]?.stringValue, cityZone, allowEndOfDay: true) : nil
        let verifiedHourly = hourlyIssue.map { $0 <= now && now < $0 + 3 * hour } ?? false
        let verifiedShort = shortIssue.map { $0 <= now && now < $0 + 6 * hour } ?? false
        if let cityZone {
            let hourlyEnd = verifiedHourly ? hourlyIssue.map { $0 + 3 * hour } : nil
            let shortEnd = verifiedShort ? shortIssue.map { $0 + 6 * hour } : nil
            let forecastUntil = verifiedWorld ? Int64.max : [hourlyEnd, shortEnd].compactMap { $0 }.max()
            facts.append(contentsOf: outlook(raw, row, units, cityZone, weather, scope, now, domestic,
                                            forecastUntil, verifiedHourly ? hourlyIssue : nil, verifiedShort ? shortIssue : nil, schedule))
        }
        if domestic, let cityZone {
            for (series, stamp) in [("shortest", hourlyIssue), ("short", shortIssue)] {
                if let stamp, stamp > now, raw[series]?.arrayValue?.contains(where: {
                    (slot($0, cityZone, domestic: true) ?? 0) > stamp
                }) == true { schedule(stamp) }
            }
            let issues: [(String, Int64?, Int64)] = [("shortest", verifiedHourly ? hourlyIssue : nil, 3),
                                                   ("short", verifiedShort ? shortIssue : nil, 6)]
            var chosen: Set<String> = []
            for (series, issue, life) in issues {
                guard let issue else { continue }
                var samples: [ForecastSelectionFact] = []
                for item in raw[series]?.arrayValue ?? [] {
                    guard let at = slot(item, cityZone, domestic: true), at >= now, at > issue, at % hour == 0 else { continue }
                    if series == "shortest", item["time"]?.stringValue == nil || at > issue - issue % hour + 6 * hour { continue }
                    if series == "short", integer(item["time"]) == nil { continue }
                    if optional(item["dateObj"]) != nil, local(item["dateObj"]?.stringValue, cityZone) != at { continue }
                    if optional(item["pubDate"]) != nil, kmaStamp(item["pubDate"]?.stringValue, cityZone, allowEndOfDay: true) != issue { continue }
                    append(&samples, row: item, detail: .null, units: units,
                           clock: ForecastSelectionClock(atMs: at, eligibleUntilMs: issue + life * hour),
                           observation: false, domestic: true)
                }
                for (key, group) in Dictionary(grouping: samples, by: { $0.topic + ":" + String($0.atMs) }) {
                    guard chosen.insert(key).inserted, group.allSatisfy({ $0 == group[0] }) else { continue }
                    var fact = group[0]
                    fact.publicationAtMs = issue
                    facts.append(fact)
                }
            }
        }
        if verifiedWorld {
            var samples: [ForecastSelectionFact] = []
            for item in raw["hourly"]?.arrayValue ?? [] {
                guard let at = local(item["at"]?.stringValue, cityZone) ?? local(item["dateObj"]?.stringValue, cityZone) ??
                    slot(item, cityZone, domestic: false) else { continue }
                append(&samples, row: item, detail: .null, units: units,
                       clock: ForecastSelectionClock(atMs: at), observation: false, domestic: false)
            }
            for item in raw["hourlyDetails"]?.arrayValue ?? [] {
                guard let at = absolute(item["at"]?.stringValue) else { continue }
                append(&samples, row: .null, detail: item, units: units,
                       clock: ForecastSelectionClock(atMs: at), observation: false, domestic: false)
            }
            // Conflicting or low gusts still preclude sustained fallback at that hour.
            let byMetric = Dictionary(grouping: samples, by: \.id)
            for id in byMetric.keys.sorted() {
                guard let group = byMetric[id], let sample = group.first, group.allSatisfy({ $0 == sample }),
                      sample.kind != "sustained" || byMetric["gust:\(sample.atMs)"] == nil else { continue }
                facts.append(sample)
            }
        }
        let ranked = domestic ? ["1st", "2nd"].map { suffix in
            let meta = row["summary" + suffix + "Meta"]
            return ForecastSelectionRankedRow(id: meta?["id"]?.stringValue ?? "", text: row["summary" + suffix]?.stringValue ?? "",
                                              kind: meta?["kind"]?.stringValue ?? "", validFrom: integer(meta?["validFrom"]) ?? -1,
                                              expiresAt: integer(meta?["expiresAt"]) ?? -1)
        } : nil
        for i in facts.indices where facts[i].source == nil {
            facts[i].source = domestic ? "kma" : "VC"
            if !domestic { facts[i].publicationAtMs = absolute(pubDate) }
        }
        var input = ForecastSelectionInput(facts: facts, rankedContext: domestic, ranked: ranked,
                                           weatherClock: weather, airClock: air?.0)
        input.reevaluateAtMs = reevaluateAtMs
        return input
    }
}

extension ForecastSelectionWire {
    private static func dayKey(_ raw: String?) -> String? {
        guard let chars = raw?.filter(\.isNumber), chars.count == 8 else { return nil }
        let digits = Array(chars)
        return String(digits[0..<4]) + "-" + String(digits[4..<6]) + "-" + String(digits[6..<8])
    }

    private static func dayInterval(_ zone: TimeZone, _ time: Int64) -> DateInterval? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar.dateInterval(of: .day, for: Date(timeIntervalSince1970: Double(time) / 1_000))
    }

    static func productFacts(_ product: SelectionProduct, _ reply: ForecastSelectionSupplement, _ scope: ForecastSelectionScope,
                             _ now: Int64, _ timeZone: String?) -> [ForecastSelectionFact] {
        switch product {
        case .warnings: return warnings(reply, scope)
        case .air: return airOutlook(reply, scope, now)
        case .pollen: return pollen(reply, scope, zone(timeZone), now)
        }
    }

    private static func warnings(_ supplement: ForecastSelectionSupplement?, _ scope: ForecastSelectionScope) -> [ForecastSelectionFact] {
        guard let supplement, supplement.matches(scope), let country = scope.country, !country.isEmpty, country != "KR",
              supplement.payload["location"]?["country"]?.stringValue == country else { return [] }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let source = CoordinateWarnings.decode(supplement.payload, lat: supplement.lat, lon: supplement.lon, parser: parser) else { return [] }
        return source.warnings.enumerated().compactMap { order, row in
            guard let fresh = source.sources.first(where: { $0.issuer == row.issuer && $0.state == .current })?.freshUntil else { return nil }
            let end = min(row.expiresAt, row.endsAt ?? row.expiresAt)
            var fact = ForecastSelectionFact(id: row.id, topic: "warning", kind: "warning", canonicalValue: nil, atMs: millis(row.effectiveAt))
            fact.untilMs = millis(end)
            fact.eligibleUntilMs = millis(min(end, fresh))
            fact.source = row.issuer
            fact.sourceOrder = order
            fact.action = "warnings"
            let raw = row.payload["eventCode"]
            let code = integer(raw) ?? raw?.stringValue.flatMap { $0.count == 1 ? Int64($0) : nil }
            let exact = optional(row.payload["onsetAt"])
            let onset = exact ?? optional(row.payload["periodStartsAt"])
            fact.periodStartMs = absolute(onset?.stringValue).flatMap { $0 < millis(end) ? $0 : nil }
            if country == "FR", row.issuer == "meteo-france", let code, (1...9).contains(code),
               row.payload["area"]?["type"]?.stringValue == "department", let area = label(row.payload["area"]?["code"]) {
                let severity = row.payload["severity"]?.stringValue
                if severity == "Vert" { return nil }
                if let start = fact.periodStartMs {
                    fact.vigilance = VigilancePeriod(
                        id: row.id, department: area, eventCode: String(code),
                        severity: ["Jaune", "Orange", "Rouge"].contains(severity ?? "") ? severity : nil,
                        timing: exact == nil ? "period-maximum" : "interval", startMs: start,
                        endsAtMs: exact != nil && row.endsAt == end ? millis(end) : nil)
                }
                fact.hazard = row.issuer + ":\(area):\(code)"
                if onset == nil || fact.periodStartMs != nil {
                    if code == 1 { fact.covers = ["wind_gust"] }
                    if code == 6 || code == 7 { fact.covers = ["heat_feels", "night_heat", "wbgt_heat"] }
                }
            }
            return fact
        }
    }

    private static func kmaWarnings(_ now: Int64, _ current: JSONValue, _ clock: ForecastSelectionClock?,
                                    _ zone: TimeZone?, _ schedule: (Int64) -> Void) -> [ForecastSelectionFact] {
        guard let clock, let cutoff = clock.eligibleUntilMs, clock.atMs <= now, now < cutoff else { return [] }
        let rows = (optional(current["specialInfo"]) ?? current["special"])?.arrayValue ?? []
        let districts: [ForecastSelectionFact] = rows.enumerated().compactMap { order, row in
            guard let code = integer(row["weather"]), (1...100).contains(code), let level = integer(row["level"]), [1, 2, 4].contains(level),
                  label(row["weatherStr"]) != nil, label(row["levelStr"]) != nil,
                  row["cancelled"]?.boolValue != true else { return nil }
            let rawExpiry = row["expiresAt"]
            let end = integer(rawExpiry).flatMap { value in value >= 0 && value <= 9_007_199_254_740 ? value * 1_000 : nil }
                ?? kmaStamp(rawExpiry?.stringValue, zone)
            if rawExpiry != nil && rawExpiry != .null && end == nil { return nil }
            let issued = kmaStamp((optional(row["issuedAt"]) ?? optional(row["sentAt"]))?.stringValue, zone)
            if let issued, issued > now, issued < min(cutoff, end ?? .max) { schedule(issued) }
            guard ((optional(row["issuedAt"]) ?? optional(row["sentAt"])) == nil || issued != nil),
                  (issued ?? clock.atMs) <= now, (end ?? .max) > now else { return nil }
            let area = label(row["areaCode"]) ?? label(row["area"]?["code"])
            let onset = row["onsetAt"] == .null ? row["periodStartsAt"] : row["onsetAt"] ?? row["periodStartsAt"]
            let start = onset == nil || onset == .null ? issued ?? clock.atMs : kmaStamp(onset?.stringValue, zone)
            let stable = area.flatMap { area in issued.map { "kma:\(area):\(code):\(level):\($0)" } }
            let id = label(row["id"]) ?? stable ?? "kma:local:\(code):\(level)"
            var fact = ForecastSelectionFact(id: id, topic: "warning", kind: "warning", canonicalValue: nil, atMs: issued ?? clock.atMs)
            fact.untilMs = end
            fact.eligibleUntilMs = min(cutoff, end ?? cutoff)
            fact.action = "warnings"
            fact.source = "kma"
            fact.sourceOrder = -Int(level) * 100_000 - Int(clamping: code) * 1_000 + order
            if code == 1 || code == 10 { fact.covers = ["wind_gust"] }
            if [9, 12, 13].contains(code) { fact.covers = ["heat_feels", "night_heat", "wbgt_heat"] }
            fact.kmaWeather = Int(code)
            fact.kmaLevel = Int(level)
            fact.hazard = "kma:\(code)"
            fact.dependsOnCurrent = true
            if let start, start < (end ?? .max) {
                fact.coverage = [HazardPeriod(start: start, end: end)]
            } else {
                fact.coverage = []
            }
            return fact
        }
        return Dictionary(grouping: districts, by: \.id).values.map { group in
            var fact = group[0]
            if group.contains(where: { $0.untilMs != fact.untilMs }) { fact.untilMs = nil }
            fact.eligibleUntilMs = group.compactMap(\.eligibleUntilMs).min()
            fact.coverage = group.flatMap { $0.coverage ?? [] }
            fact.updateMs = fact.coverage?.map(\.start).filter { $0 > now }.min()
            return fact
        }
    }

    private static func airOutlook(_ supplement: ForecastSelectionSupplement?, _ scope: ForecastSelectionScope, _ now: Int64) -> [ForecastSelectionFact] {
        guard let supplement, supplement.matches(scope) else { return [] }
        let wire = supplement.payload
        guard let source = wire["source"]?.stringValue, ["google", "openweather"].contains(source),
              let attribution = label(wire["attribution"]),
              let retrieved = absolute(wire["retrievedAt"]?.stringValue), retrieved <= now else { return [] }
        let issued = absolute(wire["issuedAt"]?.stringValue)
        if optional(wire["issuedAt"]) != nil, issued == nil || issued! > now { return [] }
        if optional(wire["expiresAt"]) != nil, absolute(wire["expiresAt"]?.stringValue) == nil { return [] }
        var series: [Int64: [String]] = [:]
        var conflicts: Set<Int64> = []
        let expiry = min(retrieved + hour, absolute(wire["expiresAt"]?.stringValue) ?? .max)
        let forecasts: [ForecastSelectionFact] = (wire["rows"]?.arrayValue ?? []).compactMap { item in
            guard let at = absolute(item["at"]?.stringValue) else { return nil }
            let indexes = item["indexes"], localIndex = indexes?["local"]
            let explicit = ["usa_epa", "usa_epa_nowcast"].contains(localIndex?["code"]?.stringValue ?? "")
            let scale = source == "openweather" ? "owm" : explicit ? "epa" : "uaqi"
            guard let value = number(source == "openweather" ? indexes?["owm"] : explicit ? localIndex?["aqi"] : indexes?["uaqi"]), value >= 0 else { return nil }
            let species = ["pm25", "pm10", "o3", "no2", "so2", "co"].filter { (number(item["pollutants"]?[$0]) ?? -1) >= 0 }
            if species.isEmpty || scale == "owm" && (!(1...5).contains(value) || value.rounded() != value) ||
                scale == "uaqi" && value > 100 { return nil }
            let signature = ["source", "station", "stationName", "model", "issuedAt"].map {
                (optional(item[$0]) ?? optional(wire[$0]))?.jsonText ?? ""
            } + species
            if let prior = series[at], prior != signature { conflicts.insert(at) }
            series[at] = signature
            var fact = ForecastSelectionFact(id: "air-forecast:\(source):\(scale):\(at)", topic: "aqi", kind: "forecast",
                                             canonicalValue: value, atMs: at)
            fact.source = source
            fact.attribution = attribution
            fact.scale = scale
            fact.standardCode = explicit ? localIndex?["code"]?.stringValue : nil
            fact.action = "air"
            fact.eligibleUntilMs = expiry
            fact.eligibleFromMs = retrieved
            fact.retrievedAtMs = retrieved
            fact.publicationAtMs = absolute(wire["issuedAt"]?.stringValue)
            return fact
        }
        func elevated(_ row: ForecastSelectionFact) -> Bool {
            guard let value = row.canonicalValue else { return false }
            if row.scale == "epa" { return value >= 101 }
            if row.scale == "uaqi" { return value <= 39 }
            return value == 4 || value == 5
        }
        let grouped = Dictionary(grouping: forecasts) { "\($0.standardCode ?? $0.scale ?? ""):\($0.atMs)" }
        func unique(_ scale: String, _ at: Int64) -> ForecastSelectionFact? {
            guard let rows = grouped["\(scale):\(at)"], let first = rows.first,
                  rows.allSatisfy({ $0.canonicalValue == first.canonicalValue }) else { return nil }
            return first
        }
        var seen: Set<String> = []
        let points = forecasts.filter {
            unique($0.standardCode ?? $0.scale ?? "", $0.atMs) != nil && seen.insert($0.id).inserted
        }
        return points + points.compactMap { fact in
            guard let scale = fact.scale else { return nil }
            let key = fact.standardCode ?? scale
            guard unique(key, fact.atMs) != nil, elevated(fact),
                  let before = unique(key, fact.atMs - hour), !elevated(before),
                  let after = unique(key, fact.atMs + hour), elevated(after),
                  ![before.atMs, fact.atMs, after.atMs].contains(where: { conflicts.contains($0) }),
                  series[fact.atMs] == series[before.atMs], series[fact.atMs] == series[after.atMs] else { return nil }
            var onset = ForecastSelectionFact(id: fact.id + ":onset", topic: "aqi", kind: "onset",
                                              canonicalValue: fact.canonicalValue, atMs: fact.atMs)
            onset.source = source
            onset.scale = scale
            onset.standardCode = fact.standardCode
            onset.action = "air"
            onset.attribution = attribution
            onset.retrievedAtMs = retrieved
            onset.publicationAtMs = fact.publicationAtMs
            onset.eligibleFromMs = max(retrieved, fact.atMs - (scale == "uaqi" ? 12 : 24) * hour + 1)
            onset.eligibleUntilMs = min(expiry, fact.atMs)
            return onset
        }
    }

    private static func pollen(_ supplement: ForecastSelectionSupplement?, _ scope: ForecastSelectionScope,
                               _ zoneValue: TimeZone?, _ now: Int64) -> [ForecastSelectionFact] {
        guard let supplement, supplement.matches(scope) else { return [] }
        let payload = supplement.payload
        guard let source = payload["source"]?.stringValue, ["google", "cams_europe"].contains(source),
              payload["region"]?.stringValue == scope.country,
              let attribution = label(payload["attribution"]),
              let retrieved = absolute(payload["retrievedAt"]?.stringValue), retrieved <= now, now < retrieved + 24 * hour else { return [] }
        let cams = source == "cams_europe"
        let publication = absolute(payload["referenceTime"]?.stringValue)
        if cams && (payload["unit"]?.stringValue != "grains/m3" || payload["aggregation"]?.stringValue != "daily-max" ||
                    zone(payload["timeZone"]?.stringValue) != zoneValue || publication ?? .max > now) { return [] }
        guard let basis = cams ? zoneValue : TimeZone(secondsFromGMT: 0) else { return [] }
        var facts: [ForecastSelectionFact] = []
        var cursor = now
        let expiry = retrieved + 24 * hour
        while cursor < expiry, let day = dayInterval(basis, cursor), millis(day.end) > cursor {
            cursor = millis(day.end)
            let date = format(basis, "yyyy-MM-dd").string(from: day.start)
            guard let matching = payload["days"]?.arrayValue?.first(where: { $0[cams ? "dateLocal" : "dateUtc"]?.stringValue == date }),
                  !cams || (23...25).contains(integer(matching["hours"]) ?? 0) else { continue }
            let samples = (matching["plants"]?.arrayValue ?? []) + (matching["types"]?.arrayValue ?? [])
            for item in samples {
                guard let code = item["code"]?.stringValue, code.range(of: #"^[A-Z][A-Z0-9_]{0,63}$"#, options: .regularExpression) != nil,
                      let value = number(item[cams ? "concentration" : "index"]), value >= 0, cams || value.rounded() == value && value <= 5 else { continue }
                var fact = ForecastSelectionFact(id: "pollen:\(source):\(date):\(code)", topic: "pollen", kind: "day", canonicalValue: value, atMs: millis(day.start))
                fact.untilMs = millis(day.end)
                fact.eligibleFromMs = max(millis(day.start), retrieved)
                fact.eligibleUntilMs = min(millis(day.end), expiry)
                fact.source = source
                fact.scale = cams ? "cams" : "google"
                fact.dateBasis = cams ? "local" : "utc"
                fact.retrievedAtMs = retrieved
                fact.publicationAtMs = publication
                fact.attribution = attribution
                fact.species = code
                fact.authority = cams ? 1 : 0
                facts.append(fact)
            }
        }
        return facts
    }
}

extension ForecastSelectionWire {
    private static func outlook(_ wire: JSONValue, _ row: JSONValue, _ units: JSONValue, _ zone: TimeZone,
                                _ weather: ForecastSelectionClock?, _ scope: ForecastSelectionScope,
                                _ now: Int64, _ domestic: Bool, _ forecastUntil: Int64?, _ hourlyIssue: Int64?, _ shortIssue: Int64?,
                                _ schedule: (Int64) -> Void) -> [ForecastSelectionFact] {
        guard let interval = dayInterval(zone, now) else { return [] }
        let date = format(zone, "yyyy-MM-dd"), wallHour = format(zone, "yyyy-MM-dd HH")
        let day = date.string(from: interval.start), start = millis(interval.start), end = millis(interval.end)
        let dailyRows = domestic ? wire["midData"]?["dailyData"]?.arrayValue : wire["daily"]?.arrayValue
        let daily = dailyRows?.first { dayKey($0["date"]?.stringValue) == day }
        let unit = units["temperatureUnit"]?.stringValue
        let rounded = domestic && unit == "F"
        func temperature(_ point: JSONValue, _ field: String) -> Double? {
            temp(point["temp_c"], "C", domestic: domestic) ?? temp(point[field], unit, domestic: domestic)
        }
        var facts: [ForecastSelectionFact] = []
        if let weather, weather.atMs <= now, now < weather.eligibleUntilMs ?? .max,
           date.string(from: Date(timeIntervalSince1970: Double(weather.atMs) / 1_000)) == day {
            let previous = domestic ? row["yesterday"] : wire["thisTime"]?.arrayValue?.first
            if let previous, let at = local(previous["dateObj"]?.stringValue, zone) ?? slot(previous, zone, domestic: domestic),
               let a = temperature(row, "t1h"), let b = temperature(previous, "t1h") {
                let yesterday = date.string(from: interval.start.addingTimeInterval(-1))
                let hour = wallHour.string(from: Date(timeIntervalSince1970: Double(weather.atMs) / 1_000)).suffix(2)
                if wallHour.string(from: Date(timeIntervalSince1970: Double(at) / 1_000)) == yesterday + " " + hour {
                    var fact = ForecastSelectionFact(id: "yesterday:\(weather.atMs)", topic: "comparison", kind: "comparison",
                                                     canonicalValue: gap(a, b, rounded), atMs: weather.atMs)
                    fact.previousAtMs = at
                    if rounded {
                        fact.lowF = b
                        fact.highF = a
                        fact.detailOnly = gap(a, b, true) < 3 && (abs(a - b) + 1) * 5 >= 27
                    } else {
                        fact.lowC = b
                        fact.highC = a
                    }
                    fact.eligibleUntilMs = min(end, weather.eligibleUntilMs ?? end)
                    facts.append(fact)
                }
            }
        }
        guard let forecastUntil else { return facts }
        let dailyUntil = min(end, forecastUntil)
        let tomorrow = date.string(from: interval.end)
        if end < forecastUntil, dailyRows?.contains(where: { dayKey($0["date"]?.stringValue) == tomorrow }) == true {
            schedule(end)
        }
        if let daily, let low = temp(daily["tempMin_c"], "C", domestic: domestic) ?? temp(daily["tmn"], unit, domestic: domestic),
           let high = temp(daily["tempMax_c"], "C", domestic: domestic) ?? temp(daily["tmx"], unit, domestic: domestic), high >= low {
            let spread = gap(high, low, rounded)
            var range = ForecastSelectionFact(id: "range:\(start)", topic: spread >= 12 ? "comparison" : "range", kind: "range", canonicalValue: spread, atMs: start)
            range.untilMs = end
            range.eligibleUntilMs = dailyUntil
            if rounded { range.lowF = low; range.highF = high }
            else { range.lowC = low; range.highC = high }
            facts.append(range)
        }
        if domestic, let daily {
            for species in ["flowerWoody", "flowerPine", "flowerWeeds"] {
                guard let grade = integer(daily[species + "Grade"]), (2...3).contains(grade),
                      number(daily[species]) != nil else { continue }
                var fact = ForecastSelectionFact(id: "pollen:kma:\(day):\(species)", topic: "pollen", kind: "day",
                                                 canonicalValue: Double(grade), atMs: start)
                fact.untilMs = end
                fact.eligibleUntilMs = dailyUntil
                fact.species = species
                fact.scale = "kma"
                fact.dateBasis = "local"
                facts.append(fact)
            }
        }
        var periods: [Int64: JSONValue] = [:]
        for point in wire["shortest"]?.arrayValue ?? [] {
            let reduced = slot(point, zone, domestic: domestic)
            guard let at = optional(point["dateObj"]) == nil ? reduced : local(point["dateObj"]?.stringValue, zone),
                  optional(point["time"]) == nil || reduced == at else { continue }
            if domestic {
                guard let hourlyIssue, at > hourlyIssue, at % hour == 0, point["time"]?.stringValue != nil,
                      at <= hourlyIssue - hourlyIssue % hour + 6 * hour else { continue }
                if optional(point["pubDate"]) != nil, kmaStamp(point["pubDate"]?.stringValue, zone, allowEndOfDay: true) != hourlyIssue { continue }
            } else if optional(point["pubDate"]) != nil, absolute(point["pubDate"]?.stringValue) != absolute(wire["pubDate"]?["VC"]?.stringValue) { continue }
            if let old = periods[at] {
                if ["pty", "rn1", "t1h", "temp_c", "precip"].contains(where: { old[$0] != point[$0] }) { periods[at] = .null }
            } else {
                periods[at] = point
            }
        }
        func scheduleDayChange(_ at: Int64, _ cutoff: Int64) {
            guard at >= end + 12 * hour, let day = dayInterval(zone, at) else { return }
            let boundary = millis(day.start)
            if boundary <= at - 12 * hour, boundary < cutoff { schedule(boundary) }
        }
        for at in periods.keys.sorted() {
            guard at >= now, let type = integer(periods[at]?["pty"]), (1...(domestic ? 7 : 3)).contains(type) else { continue }
            let prior = periods[at - hour]
            let amount = domestic ? (units["precipitationUnit"]?.stringValue == "mm" ? number(periods[at]?["rn1"]) : nil)
                : number(periods[at]?["precip"])
            let transition = at > now && integer(prior?["pty"]) == 0 && (amount ?? 0) > 0
            var fact = ForecastSelectionFact(id: "rain-hour:\(at)", topic: "rain", kind: transition ? "onset" : "forecast",
                                             canonicalValue: Double(type), atMs: at)
            let horizon: Int64 = at < end ? 24 : 12
            scheduleDayChange(at, hourlyIssue.map { $0 + 3 * hour } ?? .max)
            fact.publicationAtMs = hourlyIssue
            fact.wetType = Int(type)
            fact.horizonHours = horizon
            fact.eligibleFromMs = max(start, at - horizon * hour + 1)
            fact.eligibleUntilMs = min(transition ? at : at + 1, hourlyIssue.map { $0 + 3 * hour } ?? .max)
            facts.append(fact)
            break
        }
        if domestic && (shortIssue == nil || optional(wire["shortest"]) != nil && wire["shortest"]?.arrayValue == nil) {
            return facts
        }
        // Server1 can overwrite part of a short group. Expiry cannot undo this merge.
        var covered = Int64.min
        if domestic {
            for item in wire["shortest"]?.arrayValue ?? [] {
                guard let at = slot(item, zone, domestic: true), item["time"]?.stringValue != nil, at % hour == 0,
                      optional(item["dateObj"]) == nil || local(item["dateObj"]?.stringValue, zone) == at else { return facts }
                covered = max(covered, at)
            }
        }
        var groups: [Int64: Int64] = [:]
        for item in wire[domestic ? "short" : "hourly"]?.arrayValue ?? [] {
            guard let last = slot(item, zone, domestic: domestic), last - 2 * hour >= now,
                  let label = integer(item["time"]), label % 3 == 0 else { continue }
            let stamp = optional(item["pubDate"])
            let validIssue = stamp == nil || (domestic ? kmaStamp(stamp?.stringValue, zone, allowEndOfDay: true) == shortIssue
                : absolute(stamp?.stringValue) == absolute(wire["pubDate"]?["VC"]?.stringValue))
            let validDate = optional(item["dateObj"]) == nil || local(item["dateObj"]?.stringValue, zone) == last
            let type = integer(item["pty"]) ?? 0
            groups[last] = validIssue && validDate && (groups[last] == nil || groups[last] == type) ? type : 0
        }
        for last in groups.keys.sorted() {
            let first = last - 2 * hour
            guard let type = groups[last], (1...(domestic ? 7 : 3)).contains(type), first > covered,
                  !periods.keys.contains(where: { first <= $0 && $0 <= last }) else { continue }
            let cutoff = shortIssue.map { $0 + 6 * hour } ?? .max
            scheduleDayChange(last, cutoff)
            var fact = ForecastSelectionFact(id: "rain-group:\(first)", topic: "rain", kind: "interval",
                                             canonicalValue: nil, atMs: first)
            fact.publicationAtMs = shortIssue
            fact.lastSampleMs = last
            fact.eligibleFromMs = max(start, last - (last < end ? 24 : 12) * hour + 1)
            fact.eligibleUntilMs = min(first + 1, cutoff)
            facts.append(fact)
            break
        }
        guard !domestic else { return facts }
        if ViewedCityProfile(country: scope.country).priority.map(\.rawValue).contains("night_heat"),
           let fact = night(periods, row, units, zone, weather, now, interval, scope.status == "live", schedule) {
            facts.append(fact)
        }
        facts.append(contentsOf: ultraviolet(wire, daily, row, zone, weather, scope.country, now, start, end))
        return facts
    }

    private static func night(_ periods: [Int64: JSONValue], _ current: JSONValue, _ units: JSONValue, _ zone: TimeZone,
                              _ weather: ForecastSelectionClock?, _ now: Int64, _ interval: DateInterval, _ live: Bool,
                              _ schedule: (Int64) -> Void) -> ForecastSelectionFact? {
        let date = format(zone, "yyyy-MM-dd")
        let wallHour = format(zone, "HH").string(from: Date(timeIntervalSince1970: Double(now) / 1_000))
        guard let localHour = Int(wallHour) else { return nil }
        let nightDay = date.string(from: localHour >= 6 ? interval.start : interval.start.addingTimeInterval(-1))
        let morningDay = date.string(from: localHour < 6 ? interval.start : interval.end)
        guard let night = local(nightDay + " 19:00", zone), let morning = local(morningDay + " 09:00", zone),
              let reveal = local(nightDay + " 16:00", zone), let cutoff = local(morningDay + " 06:00", zone) else { return nil }
        let unit = units["temperatureUnit"]?.stringValue
        var values: [Double] = []
        var first = night
        func temperature(_ point: JSONValue) -> Double? {
            temp(point["temp_c"], "C", domestic: false) ?? temp(point["t1h"], unit, domestic: false)
        }
        if localHour < 6,
           let from = local(date.string(from: interval.start) + " 19:00", zone),
           let through = local(date.string(from: interval.end) + " 09:00", zone),
           let nextReveal = local(date.string(from: interval.start) + " 16:00", zone),
           stride(from: from, to: through, by: Int(hour)).allSatisfy({ (periods[$0].flatMap(temperature) ?? -.infinity) >= 20 }) {
            schedule(nextReveal)
        }
        let observed = weather.flatMap { $0.atMs <= now ? temperature(current) : nil }
        if now >= night {
            guard let observed else { return nil }
            values.append(observed)
            first = night + ((now - night + hour - 1) / hour) * hour
        }
        var lastGap: Int64?
        var complete = true
        for at in stride(from: first, to: morning, by: Int(hour)) {
            guard let value = periods[at].flatMap(temperature) else {
                lastGap = at
                complete = false
                continue
            }
            if value < 20 { lastGap = at }
            values.append(value)
        }
        if live, let lastGap, lastGap < cutoff, let observed, observed >= 20 { schedule(lastGap + 1) }
        guard complete else { return nil }
        guard let low = values.min() else { return nil }
        // At equality the first sample still contributes to the minimum.
        if live, now >= night, first == now, values.count > 1, values[1] < values[0],
           values.dropFirst(2).allSatisfy({ values[1] < $0 }) { schedule(now + 1) }
        var fact = ForecastSelectionFact(id: "night:\(night)", topic: "night_heat", kind: "interval", canonicalValue: low, atMs: night)
        fact.untilMs = morning
        fact.dependsOnCurrent = now >= night
        fact.eligibleFromMs = reveal
        fact.eligibleUntilMs = min(cutoff, millis(interval.end), now >= night ? (first > now ? first : first + hour) : night)
        return fact
    }

    private static func ultraviolet(_ wire: JSONValue, _ daily: JSONValue?, _ row: JSONValue, _ zone: TimeZone,
                                 _ weather: ForecastSelectionClock?, _ country: String?, _ now: Int64,
                                 _ start: Int64, _ end: Int64) -> [ForecastSelectionFact] {
        guard let rise = local(daily?["sunrise"]?.stringValue, zone), let set = local(daily?["sunset"]?.stringValue, zone),
              rise >= start, set <= end, rise < set else { return [] }
        var facts: [ForecastSelectionFact] = []
        let window = ["AU", "NZ", "CL"].contains(country ?? "")
        var samples: [Int64: Double] = [:]
        var conflicts: Set<Int64> = []
        for detail in wire["hourlyDetails"]?.arrayValue ?? [] {
            guard let at = absolute(detail["at"]?.stringValue), let uv = number(detail["uvIndex"]) else { continue }
            if let previous = samples[at], previous != uv { conflicts.insert(at) }
            samples[at] = uv
        }
        var beginning: Int64 = 0, endAt = Int64.min, peakAt: Int64 = 0
        var peak = -1.0
        for at in samples.keys.sorted() {
            let from = max(at, rise), until = min(at + hour, set)
            guard !conflicts.contains(at), let uv = samples[at], uv >= (window ? 3 : 6), from < until else { continue }
            if from != endAt {
                if endAt > now { break }
                beginning = from
                peak = -1
            }
            endAt = until
            if until > now && uv > peak { peak = uv; peakAt = at }
        }
        if endAt > now {
            var fact = ForecastSelectionFact(id: "uv:\(beginning)", topic: "uv", kind: "window", canonicalValue: peak, atMs: beginning)
            fact.untilMs = endAt
            fact.eligibleFromMs = start
            fact.peakAtMs = peakAt
            fact.updateMs = beginning > now ? beginning : min(endAt, peakAt + hour)
            facts.append(fact)
        }
        guard !window, let weather, weather.atMs >= rise, weather.atMs < set, now >= rise, now < set,
              let uv = number(optional(row["uvIndex"]) ?? row["ultrv"]) else { return facts }
        var fact = ForecastSelectionFact(id: "uv-current:\(weather.atMs)", topic: "uv", kind: "observation", canonicalValue: uv, atMs: weather.atMs)
        fact.eligibleUntilMs = min(set, weather.eligibleUntilMs ?? set)
        facts.append(fact)
        return facts
    }
}
