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

    public init(raw: JSONValue, generation: String, placeId: String, airUnit: String, language: String? = nil) {
        self.raw = raw
        self.generation = generation
        self.placeId = placeId
        self.airUnit = airUnit
        self.language = language
    }

    public func input(scope: ForecastSelectionScope, at now: Int64, supplements: ForecastSelectionSupplements = .init()) -> ForecastSelectionInput {
        func korean(_ value: String) -> Bool {
            value.lowercased().split(whereSeparator: { "-_,;".contains($0) }).first == "ko"
        }
        guard generation == scope.generation, placeId == scope.placeId, airUnit == scope.airUnit, scope.version == TWModel.apiVersion,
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
        guard let name, name == "UTC" || name.contains("/"), TimeZone.knownTimeZoneIdentifiers.contains(name) || name == "UTC" else { return nil }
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
        guard let date = row["date"]?.stringValue?.filter(\.isNumber), date.count == 8, zone != nil else { return nil }
        let digits = Array(date)
        let prefix = String(digits[0..<4]) + "-" + String(digits[4..<6]) + "-" + String(digits[6..<8])
        var h = integer(row["time"])
        var minute = "00"
        if domestic, let time = row["time"]?.stringValue, time.count == 4 {
            h = Int64(time.prefix(2))
            minute = String(time.suffix(2))
        }
        guard let h, (0...23).contains(h) else { return nil }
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

    private static func air(_ row: JSONValue, _ unit: String?, _ scope: ForecastSelectionScope, _ zone: TimeZone?,
                            domestic: Bool) -> (ForecastSelectionClock, ForecastSelectionFact)? {
        guard let sample = row["arpltn"], let at = local(sample["dataTime"]?.stringValue, zone) else { return nil }
        let provider = sample["source"]?.stringValue ?? "unknown"
        let converted = !domestic && scope.version == TWModel.apiVersion && provider == "google" &&
            ["pm25", "pm10", "no2", "o3", "co", "so2"].contains {
                guard let concentration = number(sample[$0 + "Value"]), concentration >= 0 else { return false }
                return number(sample[$0 + "Grade"]) != nil
            } && local(row["mTime"]?.stringValue, zone) == at
        let station = domestic && provider == "airkorea" && !(sample["stationName"]?.stringValue ?? sample["mCity"]?.stringValue ?? "").isEmpty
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
        fact.source = provider
        fact.scale = scale
        fact.action = "air"
        fact.detailOnly = scale == "unknown"
        return (clock, fact)
    }

    private static func temp(_ value: JSONValue?, _ unit: String?, domestic: Bool) -> Double? {
        guard let number = number(value), !domestic || number != -50 else { return nil }
        let result = unit == "F" ? (number - 32) * 5 / 9 : unit == "C" ? number : -.infinity
        return result >= -273.15 ? result : nil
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
        if let temperature = temp(row["temp_c"], "C", domestic: domestic) ??
                temp(row["t1h"] ?? row["t3h"] ?? row["temperature"], unit, domestic: domestic),
           let apparent = temp(row["ftemp_c"], "C", domestic: domestic) ??
                temp(row["sensorytem"] ?? row["apparentTemperature"], unit, domestic: domestic) {
            var fact = ForecastSelectionFact(id: "feels:\(at)", topic: "heat_feels", kind: observation ? "observation" : "forecast",
                                             canonicalValue: abs(temperature - apparent), atMs: at)
            fact.eligibleUntilMs = clock.eligibleUntilMs
            facts.append(fact)
        }
        if observation {
            if let rain = number(row["rn1"]), rain > 0, number(row["pty"]) ?? 0 > 0 {
                var fact = ForecastSelectionFact(id: "rain:\(at)", topic: "rain", kind: "observation", canonicalValue: rain, atMs: at)
                fact.eligibleUntilMs = clock.eligibleUntilMs
                facts.append(fact)
            }
            return
        }
        if let wbgt = number(detail["wbgtC"] ?? row["wbgtC"]) {
            facts.append(ForecastSelectionFact(id: "wbgt:\(at)", topic: "wbgt_heat", kind: "forecast", canonicalValue: wbgt, atMs: at))
        }
        let gust = number(detail["windGustMps"] ?? row["windGustMps"]).flatMap { $0 >= 0 ? $0 : nil }
        if let speed = gust ?? wind(row["windSpd_ms"], "m/s") ?? wind(row["wsd"] ?? row["windSpeed"], units["windSpeedUnit"]?.stringValue) {
            var fact = ForecastSelectionFact(id: "\(gust == nil ? "wind" : "gust"):\(at)", topic: "wind_gust",
                                             kind: gust == nil ? "sustained" : "gust", canonicalValue: speed, atMs: at)
            fact.scale = "m/s"
            fact.eligibleUntilMs = clock.eligibleUntilMs
            facts.append(fact)
        }
    }

    public static func adapt(_ raw: JSONValue, scope: ForecastSelectionScope, at now: Int64, supplements: ForecastSelectionSupplements = .init()) -> ForecastSelectionInput {
        let domestic = raw["source"]?.stringValue == "KMA" && scope.country == "KR"
        let pubDate = raw["pubDate"]?["VC"]?.stringValue
        let world = scope.version == TWModel.apiVersion && (raw["source"]?.stringValue == "VC" || raw["source"] == nil && pubDate != nil)
        guard domestic || world else { return ForecastSelectionInput(facts: warnings(supplements.warnings, scope)) }
        let rows = raw["thisTime"]?.arrayValue ?? []
        let row = domestic ? raw["current"] ?? .null : rows.count > 1 ? rows[1] : .null
        let units = raw["units"] ?? .null
        let cityZone = zone(domestic ? "Asia/Seoul" : raw["timezone"]?["timezoneId"]?.stringValue)
        let weather = time(row, cityZone, domestic: domestic)
        let air = air(row, units["airUnit"]?.stringValue, scope, cityZone, domestic: domestic)
        var facts = warnings(supplements.warnings, scope)
        if let air { facts.append(air.1) }
        facts.append(contentsOf: airOutlook(supplements.air, scope, now))
        facts.append(contentsOf: pollen(supplements.pollen, scope, cityZone, now))
        if domestic { facts.append(contentsOf: kmaWarnings(row, weather, cityZone)) }
        if let weather { append(&facts, row: row, detail: .null, units: units, clock: weather, observation: true, domestic: domestic) }
        let verifiedWorld = world && (absolute(pubDate) ?? .max) <= now
        let hourlyIssue = domestic ? kmaStamp(raw["shortestPubDate"]?.stringValue, cityZone, allowEndOfDay: true) : nil
        let shortIssue = domestic ? kmaStamp(raw["shortPubDate"]?.stringValue, cityZone, allowEndOfDay: true) : nil
        let verifiedHourly = hourlyIssue.map { $0 <= now && now < $0 + 3 * hour } ?? false
        let verifiedShort = shortIssue.map { $0 <= now && now < $0 + 6 * hour } ?? false
        if let cityZone {
            facts.append(contentsOf: outlook(raw, row, units, cityZone, weather, scope, now, domestic,
                                            verifiedWorld || verifiedHourly || verifiedShort, verifiedHourly ? hourlyIssue : nil))
        }
        if verifiedWorld {
            var hourly: [Int64: JSONValue] = [:]
            var details: [Int64: JSONValue] = [:]
            for item in raw["hourly"]?.arrayValue ?? [] {
                if let at = local(item["at"]?.stringValue, cityZone) ?? local(item["dateObj"]?.stringValue, cityZone) ??
                    slot(item, cityZone, domestic: false) { hourly[at] = item }
            }
            for detail in raw["hourlyDetails"]?.arrayValue ?? [] {
                if let at = absolute(detail["at"]?.stringValue) { details[at] = detail }
            }
            for at in Set(hourly.keys).union(details.keys).sorted() {
                append(&facts, row: hourly[at] ?? .null, detail: details[at] ?? .null, units: units,
                       clock: ForecastSelectionClock(atMs: at), observation: false, domestic: false)
            }
        }
        let ranked = domestic ? ["1st", "2nd"].map { suffix in
            let meta = row["summary" + suffix + "Meta"]
            return ForecastSelectionRankedRow(id: meta?["id"]?.stringValue ?? "", text: row["summary" + suffix]?.stringValue ?? "",
                                              kind: meta?["kind"]?.stringValue ?? "", validFrom: integer(meta?["validFrom"]) ?? -1,
                                              expiresAt: integer(meta?["expiresAt"]) ?? -1)
        } : nil
        return ForecastSelectionInput(facts: facts, rankedContext: domestic, ranked: ranked,
                                      weatherClock: weather, airClock: air?.0)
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

    private static func warnings(_ supplement: ForecastSelectionSupplement?, _ scope: ForecastSelectionScope) -> [ForecastSelectionFact] {
        guard let supplement, supplement.matches(scope), supplement.payload["location"]?["country"]?.stringValue.map({ $0 == scope.country }) != false else { return [] }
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
            let code = integer(row.payload["eventCode"]) ?? row.payload["eventCode"]?.stringValue.flatMap(Int64.init)
            if row.issuer == "meteo-france" {
                if code == 1 { fact.covers = ["wind_gust"] }
                if code == 6 || code == 7 { fact.covers = ["heat_feels", "night_heat", "wbgt_heat"] }
                if let code, fact.covers != nil { fact.hazard = row.issuer + ":\(code)" }
            }
            return fact
        }
    }

    private static func kmaWarnings(_ current: JSONValue, _ clock: ForecastSelectionClock?, _ zone: TimeZone?) -> [ForecastSelectionFact] {
        guard let clock, let cutoff = clock.eligibleUntilMs else { return [] }
        let rows = (current["specialInfo"] ?? current["special"])?.arrayValue ?? []
        return rows.enumerated().compactMap { order, row in
            guard let code = integer(row["weather"]), (1...100).contains(code), let level = integer(row["level"]), [1, 2, 4].contains(level),
                  !(row["weatherStr"]?.stringValue ?? "").isEmpty, !(row["levelStr"]?.stringValue ?? "").isEmpty,
                  row["cancelled"]?.boolValue != true else { return nil }
            let rawExpiry = row["expiresAt"]
            let end = integer(rawExpiry).flatMap { value in value <= 9_007_199_254_740 ? value * 1_000 : nil }
                ?? kmaStamp(rawExpiry?.stringValue, zone)
            if rawExpiry != nil && rawExpiry != .null && end == nil { return nil }
            let issued = kmaStamp((row["issuedAt"] ?? row["sentAt"])?.stringValue, zone)
            let area = row["areaCode"]?.stringValue ?? row["area"]?["code"]?.stringValue
            let stable = area.flatMap { area in issued.map { "kma:\(area):\(code):\(level):\($0)" } }
            guard let id = row["id"]?.stringValue ?? stable else { return nil }
            var fact = ForecastSelectionFact(id: id, topic: "warning", kind: "warning", canonicalValue: nil, atMs: issued ?? clock.atMs)
            fact.untilMs = end
            fact.eligibleUntilMs = min(cutoff, end ?? cutoff)
            fact.action = "warnings"
            fact.source = "kma"
            fact.sourceOrder = -Int(level) * 100_000 - Int(clamping: code) * 1_000 + order
            if code == 1 || code == 10 { fact.covers = ["wind_gust"] }
            if [9, 12, 13].contains(code) { fact.covers = ["heat_feels", "night_heat", "wbgt_heat"] }
            fact.hazard = area.map { "kma:\($0):\(code)" }
            return fact
        }
    }

    private static func airOutlook(_ supplement: ForecastSelectionSupplement?, _ scope: ForecastSelectionScope, _ now: Int64) -> [ForecastSelectionFact] {
        guard let supplement, supplement.matches(scope) else { return [] }
        let wire = supplement.payload
        guard let source = wire["source"]?.stringValue, ["google", "openweather"].contains(source),
              let attribution = wire["attribution"]?.stringValue, !attribution.trimmingCharacters(in: .whitespaces).isEmpty,
              let retrieved = absolute(wire["retrievedAt"]?.stringValue), retrieved <= now else { return [] }
        let expiry = min(retrieved + hour, absolute(wire["expiresAt"]?.stringValue) ?? .max)
        let forecasts: [ForecastSelectionFact] = (wire["rows"]?.arrayValue ?? []).compactMap { item in
            guard let at = absolute(item["at"]?.stringValue) else { return nil }
            let indexes = item["indexes"], localIndex = indexes?["local"]
            let explicit = ["usa_epa", "usa_epa_nowcast"].contains(localIndex?["code"]?.stringValue ?? "")
            let scale = source == "openweather" ? "owm" : explicit ? "epa" : "uaqi"
            guard let value = number(source == "openweather" ? indexes?["owm"] : explicit ? localIndex?["aqi"] : indexes?["uaqi"]), value >= 0 else { return nil }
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
        return forecasts + forecasts.compactMap { fact in
            guard let scale = fact.scale else { return nil }
            let key = fact.standardCode ?? scale
            guard unique(key, fact.atMs) != nil, elevated(fact),
                  let before = unique(key, fact.atMs - hour), !elevated(before),
                  let after = unique(key, fact.atMs + hour), elevated(after) else { return nil }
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
              let attribution = payload["attribution"]?.stringValue, !attribution.trimmingCharacters(in: .whitespaces).isEmpty,
              let retrieved = absolute(payload["retrievedAt"]?.stringValue), retrieved <= now, now < retrieved + 24 * hour else { return [] }
        let cams = source == "cams_europe"
        let publication = absolute(payload["referenceTime"]?.stringValue)
        if cams && (payload["unit"]?.stringValue != "grains/m3" || payload["aggregation"]?.stringValue != "daily-max" ||
                    zone(payload["timeZone"]?.stringValue) != zoneValue || publication ?? .max > now) { return [] }
        guard let basis = cams ? zoneValue : TimeZone(secondsFromGMT: 0), let day = dayInterval(basis, now) else { return [] }
        let date = format(basis, "yyyy-MM-dd").string(from: day.start)
        guard let matching = payload["days"]?.arrayValue?.first(where: { $0[cams ? "dateLocal" : "dateUtc"]?.stringValue == date }),
              !cams || (23...25).contains(integer(matching["hours"]) ?? 0) else { return [] }
        return ((matching["plants"]?.arrayValue ?? []) + (matching["types"]?.arrayValue ?? [])).compactMap { item in
            guard let code = item["code"]?.stringValue, code.range(of: #"^[A-Z][A-Z0-9_]{0,63}$"#, options: .regularExpression) != nil,
                  let value = number(item[cams ? "concentration" : "index"]), value >= 0, cams || value.rounded() == value && value <= 5 else { return nil }
            var fact = ForecastSelectionFact(id: "pollen:\(source):\(date):\(code)", topic: "pollen", kind: "day", canonicalValue: value, atMs: millis(day.start))
            fact.untilMs = millis(day.end)
            fact.eligibleUntilMs = min(millis(day.end), retrieved + 24 * hour)
            fact.source = source
            fact.scale = cams ? "cams" : "google"
            fact.dateBasis = cams ? "local" : "utc"
            fact.retrievedAtMs = retrieved
            fact.publicationAtMs = publication
            fact.attribution = attribution
            fact.authority = cams ? 1 : 0
            return fact
        }
    }
}

extension ForecastSelectionWire {
    private static func outlook(_ wire: JSONValue, _ row: JSONValue, _ units: JSONValue, _ zone: TimeZone,
                                _ weather: ForecastSelectionClock?, _ scope: ForecastSelectionScope,
                                _ now: Int64, _ domestic: Bool, _ forecast: Bool, _ hourlyIssue: Int64?) -> [ForecastSelectionFact] {
        guard let interval = dayInterval(zone, now) else { return [] }
        let date = format(zone, "yyyy-MM-dd"), wallHour = format(zone, "yyyy-MM-dd HH")
        let day = date.string(from: interval.start), start = millis(interval.start), end = millis(interval.end)
        let dailyRows = domestic ? wire["midData"]?["dailyData"]?.arrayValue : wire["daily"]?.arrayValue
        let daily = dailyRows?.first { dayKey($0["date"]?.stringValue) == day }
        let unit = units["temperatureUnit"]?.stringValue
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
                                                     canonicalValue: abs(a - b), atMs: weather.atMs)
                    fact.lowC = b
                    fact.highC = a
                    fact.eligibleUntilMs = min(end, weather.eligibleUntilMs ?? end)
                    facts.append(fact)
                }
            }
        }
        guard forecast else { return facts }
        if let daily, let low = temp(daily["tempMin_c"], "C", domestic: domestic) ?? temp(daily["tmn"], unit, domestic: domestic),
           let high = temp(daily["tempMax_c"], "C", domestic: domestic) ?? temp(daily["tmx"], unit, domestic: domestic), high >= low {
            let spread = high - low
            var range = ForecastSelectionFact(id: "range:\(start)", topic: spread >= 12 ? "comparison" : "range", kind: "range", canonicalValue: spread, atMs: start)
            range.untilMs = end
            range.lowC = low
            range.highC = high
            facts.append(range)
        }
        var periods: [Int64: JSONValue] = [:]
        for point in wire["shortest"]?.arrayValue ?? [] {
            guard let at = local(point["dateObj"]?.stringValue, zone) ?? slot(point, zone, domestic: domestic) else { continue }
            if domestic {
                guard let hourlyIssue, at > hourlyIssue, at % hour == 0 else { continue }
                if let carry = point["pubDate"]?.stringValue {
                    guard kmaStamp(carry, zone, allowEndOfDay: true) == hourlyIssue else { continue }
                } else if at > hourlyIssue - hourlyIssue % hour + 6 * hour { continue }
            }
            if let old = periods[at] {
                if old["pty"] != point["pty"] || old["rn1"] != point["rn1"] { periods[at] = .null }
            } else {
                periods[at] = point
            }
        }
        for at in periods.keys.sorted() {
            guard at >= now, at < max(end, now + 12 * hour), let type = integer(periods[at]?["pty"]), type > 0 else { continue }
            let prior = periods[at - hour]
            let transition = integer(prior?["pty"]) == 0
            var fact = ForecastSelectionFact(id: "rain-hour:\(at)", topic: "rain", kind: transition ? "onset" : "forecast",
                                             canonicalValue: Double(type), atMs: at)
            let horizon: Int64 = at < end ? 24 : 12
            fact.horizonHours = horizon
            fact.eligibleFromMs = max(start, at - horizon * hour + 1)
            fact.eligibleUntilMs = min(transition ? at : at + 1, hourlyIssue.map { $0 + 3 * hour } ?? .max)
            facts.append(fact)
            break
        }
        if !domestic, ViewedCityProfile(country: scope.country).priority.map(\.rawValue).contains("night_heat"),
           let fact = night(periods, row, units, zone, weather, now, interval) {
            facts.append(fact)
        }
        if let fact = uvWindow(wire, daily, row, zone, weather, scope.country, now, start, end) { facts.append(fact) }
        return facts
    }

    private static func night(_ periods: [Int64: JSONValue], _ current: JSONValue, _ units: JSONValue, _ zone: TimeZone,
                              _ weather: ForecastSelectionClock?, _ now: Int64, _ interval: DateInterval) -> ForecastSelectionFact? {
        let date = format(zone, "yyyy-MM-dd")
        let wallHour = format(zone, "HH").string(from: Date(timeIntervalSince1970: Double(now) / 1_000))
        guard let localHour = Int(wallHour), localHour >= 16 || localHour < 6 else { return nil }
        let nightDay = date.string(from: localHour >= 16 ? interval.start : interval.start.addingTimeInterval(-1))
        let morningDay = date.string(from: localHour < 6 ? interval.start : interval.end)
        guard let night = local(nightDay + " 19:00", zone), let morning = local(morningDay + " 09:00", zone),
              let reveal = local(nightDay + " 16:00", zone), let cutoff = local(morningDay + " 06:00", zone) else { return nil }
        let unit = units["temperatureUnit"]?.stringValue
        var values: [Double] = []
        var first = night
        if now > night {
            guard let weather, weather.atMs <= now, let temperature = temp(current["temp_c"], "C", domestic: false) ??
                temp(current["t1h"], unit, domestic: false) else { return nil }
            values.append(temperature)
            first = night + ((now - night + hour - 1) / hour) * hour
        }
        for at in stride(from: first, to: morning, by: Int(hour)) {
            guard let point = periods[at], let temperature = temp(point["temp_c"], "C", domestic: false) ??
                temp(point["t1h"], unit, domestic: false) else { return nil }
            values.append(temperature)
        }
        guard let low = values.min() else { return nil }
        var fact = ForecastSelectionFact(id: "night:\(night)", topic: "night_heat", kind: "interval", canonicalValue: low, atMs: night)
        fact.untilMs = morning
        fact.eligibleFromMs = reveal
        fact.eligibleUntilMs = min(cutoff, millis(interval.end), now >= night ? (first > now ? first : first + hour) : night)
        return fact
    }

    private static func uvWindow(_ wire: JSONValue, _ daily: JSONValue?, _ row: JSONValue, _ zone: TimeZone,
                                 _ weather: ForecastSelectionClock?, _ country: String?, _ now: Int64,
                                 _ start: Int64, _ end: Int64) -> ForecastSelectionFact? {
        guard let rise = local(daily?["sunrise"]?.stringValue, zone), let set = local(daily?["sunset"]?.stringValue, zone),
              rise >= start, set <= end, rise < set else { return nil }
        let window = ["AU", "NZ", "CL"].contains(country ?? "")
        var samples: [Int64: Double] = [:]
        var conflicts: Set<Int64> = []
        for detail in wire["hourlyDetails"]?.arrayValue ?? [] {
            guard let at = absolute(detail["at"]?.stringValue), let uv = number(detail["uvIndex"]) else { continue }
            if let previous = samples[at], previous != uv { conflicts.insert(at) }
            samples[at] = uv
        }
        var span: (start: Int64, end: Int64, peak: Double)?
        for at in samples.keys.sorted() {
            let from = max(at, rise), until = min(at + hour, set)
            guard !conflicts.contains(at), let uv = samples[at], uv >= (window ? 3 : 6), from < until, until > now else { continue }
            if let earlier = span {
                guard from == earlier.end else { break }
                span = (earlier.start, until, max(earlier.peak, uv))
            } else {
                span = (from, until, uv)
            }
        }
        if let span {
            var fact = ForecastSelectionFact(id: "uv:\(span.start)", topic: "uv", kind: "window", canonicalValue: span.peak, atMs: span.start)
            fact.untilMs = span.end
            fact.eligibleFromMs = start
            return fact
        }
        guard !window, let weather, weather.atMs >= rise, weather.atMs < set, now >= rise, now < set,
              let uv = number(row["uvIndex"] ?? row["ultrv"]) else { return nil }
        var fact = ForecastSelectionFact(id: "uv-current:\(weather.atMs)", topic: "uv", kind: "observation", canonicalValue: uv, atMs: weather.atMs)
        fact.eligibleUntilMs = min(set, weather.eligibleUntilMs ?? set)
        return fact
    }
}
