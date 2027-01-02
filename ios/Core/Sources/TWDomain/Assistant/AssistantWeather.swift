import Foundation
import TWModel

public struct AssistantWeatherQuery: Sendable {
    public let operation: AssistantOperation
    public let view: WeatherView
    public let metrics: Set<AssistantMetric>
    public let air: AssistantAirStandard
    public let activity: AssistantActivity?
    public let criterion: AssistantCriterion?
    let readsDailyWeather: Bool

    public init(_ operation: AssistantOperation, view: WeatherView = .hourly, life: Bool = false, briefing: Bool = false,
                metrics: Set<AssistantMetric> = [], pollutant: AssistantMetric = .aqi,
                air: AssistantAirStandard = .airkorea, activity: AssistantActivity? = nil,
                criterion: AssistantCriterion? = nil) {
        self.operation = operation
        self.view = operation == .air ? .air : view
        self.air = air
        self.activity = activity
        self.criterion = criterion
        readsDailyWeather = operation == .weather && (view == .daily || life || briefing)
        switch operation {
        case .resolve: self.metrics = []
        case .weather:
            self.metrics = !metrics.isEmpty ? metrics : life ? [.uv, .pollen, .foodSafety]
                : view == .daily ? [.temperature, .uv] : [.temperature, .feelsLike, .wind, .sky, .yesterdayDelta, .summary]
        case .precipitation: self.metrics = [.precipitationType, .precipitationProbability, .precipitationAmount]
        case .air: self.metrics = Self.pollutants.contains(pollutant) ? [pollutant, .airGrade] : []
        case .advice: self.metrics = Self.inputs(for: activity)
        case .compare:
            switch criterion {
            case .temperature: self.metrics = [.temperature]
            case .precipitation: self.metrics = [.precipitationAmount]
            case .airQuality: self.metrics = [.aqi]
            case .activity(let activity): self.metrics = Self.inputs(for: activity)
            case nil: self.metrics = []
            }
        }
    }

    static let pollutants: Set<AssistantMetric> = [.aqi, .pm25, .pm10, .o3, .co, .no2, .so2]

    private static func inputs(for activity: AssistantActivity?) -> Set<AssistantMetric> {
        switch activity {
        case .umbrella: [.precipitationType]
        case .clothing: [.feelsLike, .wind]
        default: [.feelsLike, .wind, .precipitationType, .warning]
        }
    }
}

public struct AssistantWeatherReader {
    public struct Point: Equatable, Sendable {
        public let lat: Double
        public let lon: Double
        public let country: String?
        public init(lat: Double, lon: Double, country: String?) {
            self.lat = lat
            self.lon = lon
            self.country = country
        }
    }

    public static func read(_ raw: JSONValue, pollen: JSONValue? = nil, warnings: JSONValue? = nil,
                            point: Point, query: AssistantWeatherQuery, window: AssistantWindow,
                            at now: Date, approvedSources: Set<String>, siteZone: String? = nil) -> AssistantEvidence {
        var reader = Builder(query: query, window: window, now: now, approved: approvedSources)
        guard pointMatches(raw["location"], point, rounded: raw["source"]?.stringValue == "VC") else {
            reader.evidence.addGap(nil, .coverageMismatch)
            return reader.evidence
        }
        guard let source = raw["source"]?.stringValue, ["KMA", "VC"].contains(source) else {
            reader.evidence.addGap(nil, .providerUnavailable)
            return reader.evidence
        }
        let wireZone = raw["timezone"]?["timezoneId"]
        let zone = siteZone ?? window.zone
        guard let siteTimeZone = AssistantWindow.calendar(zone)?.timeZone,
              (source == "KMA" && zone == Builder.kst && (point.country == nil || point.country == "KR"))
                || (source == "VC" && point.country != "KR" && (wireZone == nil
                    || wireZone?.stringValue.flatMap(AssistantWindow.calendar)?.timeZone == siteTimeZone)) else {
            reader.evidence.addGap(nil, .coverageMismatch)
            return reader.evidence
        }
        let civilZone = source == "KMA" || wireZone != nil ? zone : nil
        if approvedSources.contains(source) {
            reader.primary(raw, source: source, civilZone: civilZone)
        } else {
            reader.evidence.addGap(nil, .approvalMissing)
        }
        reader.air(raw, civilZone: civilZone)
        if let pollen { reader.pollen(pollen, country: point.country) }
        if let warnings { reader.warnings(warnings, point: point) }
        if query.operation == .precipitation {
            reader.evidence = reader.evidence.forPrecipitation(in: window)
        }
        for metric in query.metrics where !reader.evidence.facts.contains(where: { $0.metric == metric })
            && !reader.evidence.gaps.contains(where: { $0.metric == metric }) {
            reader.evidence.addGap(metric, .missingField)
        }
        return reader.evidence
    }

    private static func pointMatches(_ location: JSONValue?, _ point: Point, rounded: Bool) -> Bool {
        guard let lat = location?["lat"]?.numberValue?.double,
              let lon = (location?["lon"] ?? location?["long"])?.numberValue?.double,
              AssistantPublicPlace.validPoint(lat: lat, lon: lon) else { return false }
        return (lat == point.lat && lon == point.lon)
            || (rounded && abs(lat - point.lat) < 0.000501 && abs(lon - point.lon) < 0.000501)
    }

    private struct Builder {
        static let kst = "Asia/Seoul"
        static let hour: TimeInterval = 3600
        let query: AssistantWeatherQuery
        let window: AssistantWindow
        let now: Date
        let approved: Set<String>
        var evidence = AssistantEvidence()
        var excluded: Set<String> = []

        func value(_ raw: JSONValue?, min: Double = 0, max: Double = .greatestFiniteMagnitude) -> AssistantValue? {
            guard let value = raw?.numberValue?.double, value.isFinite, min...max ~= value else { return nil }
            return .number(value)
        }

        func temperature(_ raw: JSONValue?, source: String) -> AssistantValue? {
            guard source != "KMA" || raw?.numberValue?.double != -50 else { return nil }
            return value(raw, min: source == "KMA" ? -50 : -90, max: 60)
        }

        func text(_ value: JSONValue?) -> String? {
            guard let raw = value?.stringValue, !raw.isEmpty, raw.count <= 320,
                  raw.unicodeScalars.allSatisfy({ $0.properties.generalCategory != .control }) else { return nil }
            return raw
        }

        func timely(_ date: Date?) -> Date? { date.flatMap { $0 <= now ? $0 : nil } }

        mutating func add(_ metric: AssistantMetric, _ value: AssistantValue?, _ unit: String, source: String,
                          credit: String? = nil, coverage: AssistantFact.Coverage = .instant,
                          basis: AssistantFact.Basis = .forecast, from: Date, until: Date? = nil,
                          expires: Date?, issued: Date? = nil, observed: Date? = nil,
                          standard: AssistantAirStandard? = nil, statistic: String? = nil,
                          pollutant: AssistantMetric? = nil, variant: String = "", antecedent: Bool = false) {
            let end = until ?? from
            guard query.metrics.contains(metric), let value,
                  (coverage == .instant ? (window.from <= from && from < window.until)
                    : (from < window.until && window.from < end))
                    || (window.isNow && basis == .observed && from <= window.from) || antecedent else { return }
            guard let expires else { evidence.addGap(metric, .missingValidity); return }
            guard now < expires else { evidence.addGap(metric, .expired); return }
            guard evidence.facts.count < 144 else { evidence.addGap(metric, .budget); return }
            let id = "\(metric.rawValue)-\(from.timeIntervalSince1970)-\(basis.rawValue)-\(variant)"
            guard !excluded.contains(id) else { return }
            let fact = AssistantFact(id: id, metric: metric, value: value, unit: unit,
                source: source, credit: credit ?? source, coverage: coverage, basis: basis,
                from: from, until: end, retrievedAt: now, expiresAt: expires, issuedAt: issued,
                observedAt: observed, standard: standard, statistic: statistic, pollutant: pollutant)
            if let old = evidence.facts.firstIndex(where: { $0.id == id }) {
                if evidence.facts[old] != fact {
                    evidence.facts.remove(at: old)
                    excluded.insert(id)
                    evidence.addGap(metric, .coverageMismatch)
                }
                return
            }
            if basis == .forecast && issued == nil { evidence.addGap(metric, .unknownIssue) }
            evidence.facts.append(fact)
        }

        func slot(_ row: JSONValue, zone: String = kst) -> Date? {
            guard let date = row["date"]?.stringValue, let time = row["time"] else {
                return AssistantWindow.localStamp(row["dateObj"]?.stringValue, zone: zone)
            }
            let clock: String
            if let hour = time.numberValue?.double, (0...24).contains(hour), hour.rounded() == hour {
                clock = String(format: "%02d:00", Int(hour))
            } else if let text = time.stringValue {
                if let hour = text.wholeMatch(of: #/[0-9]{1,2}/#).flatMap({ Int($0.0) }) {
                    clock = String(format: "%02d:00", hour)
                } else if text.wholeMatch(of: #/[0-9]{4}/#) != nil {
                    clock = text.prefix(2) + ":" + text.suffix(2)
                } else if text.wholeMatch(of: #/[0-9]{2}:[0-9]{2}/#) != nil {
                    clock = text
                } else {
                    return nil
                }
            } else {
                return AssistantWindow.localStamp(row["dateObj"]?.stringValue, zone: zone)
            }
            let stamp = date.count == 8 ? date + clock.replacingOccurrences(of: ":", with: "") : date + " " + clock
            return AssistantWindow.localStamp(stamp, zone: zone)
        }

        func day(_ raw: String?, zone: String) -> AssistantWindow? {
            guard var day = raw else { return nil }
            if day.count == 8 {
                let chars = Array(day)
                day = String(chars[0..<4]) + "-" + String(chars[4..<6]) + "-" + String(chars[6..<8])
            }
            return try? AssistantWindow.resolve(.civil(day: day), at: now, zone: zone)
        }

        func worldStamp(_ value: String?, civilZone: String?) -> Date? {
            guard let value else { return nil }
            let iso = /([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-5][0-9]:[0-5][0-9])(?:\.[0-9]{1,9})?(?:Z|([+-])([01][0-9]|2[0-3]):([0-5][0-9]))/
            if let parts = value.wholeMatch(of: iso), let instant = AssistantClock.instant(value) {
                let hours = parts.3.flatMap { Int($0) } ?? 0
                let minutes = parts.4.flatMap { Int($0) } ?? 0
                let offset = (parts.2 == "-" ? -1 : 1) * (hours * 3600 + minutes * 60)
                // Foundation normalizes overflowing calendar dates. Round-trip the wire's clock components.
                let local = instant.addingTimeInterval(Double(offset))
                return Date.ISO8601FormatStyle().format(local).dropLast() == parts.1 ? instant : nil
            }
            return civilZone.flatMap { AssistantWindow.localStamp(value, zone: $0) }
        }

        func isCivilStamp(_ value: String?) -> Bool {
            value?.wholeMatch(of: /[0-9]{4}[.-]?[0-9]{2}[.-]?[0-9]{2}[ T]?[0-9]{2}:?[0-9]{2}(?::[0-5][0-9](?:\.[0-9]{1,9})?)?/) != nil
        }

        mutating func primary(_ raw: JSONValue, source: String, civilZone: String?) {
            let kma = source == "KMA"
            // KMA briefing uses the legacy converted model. VC UTC rows do not depend on civil arrays.
            let converted = kma ? try? WeatherConverter.convert(raw) : nil
            if kma && converted == nil {
                evidence.addGap(nil, .providerUnavailable)
                return
            }
            let units = raw["units"]
            let celsius = units?["temperatureUnit"]?.stringValue == "C"
            let mps = units?["windSpeedUnit"]?.stringValue == "m/s"
            let mm = units?["precipitationUnit"]?.stringValue == "mm"
            let worldAnchor = timely(worldStamp(raw["pubDate"]?["VC"]?.stringValue, civilZone: civilZone))
            let worldExpiry = worldAnchor?.addingTimeInterval(6 * Self.hour)
            if window.isNow {
                let current = (kma ? raw["current"] : raw["thisTime"]?.arrayValue?.last) ?? .null
                observed(current, raw: raw, source: source, celsius: celsius, mps: mps,
                         converted: converted, civilZone: civilZone)
            }
            if kma {
                koreanHours(raw, celsius: celsius, mps: mps, mm: mm)
            } else {
                let details = WeatherConverter.hourlyDetails(raw["hourlyDetails"]?.arrayValue ?? [])
                for detail in details.compactMap(\.objectValue) {
                    let row = HourlyDetails(json: detail)
                    guard let at = AssistantClock.instant(row.at) else { continue }
                    let credit = "Visual Crossing Weather"
                    for (metric, reading, unit) in [(AssistantMetric.temperature, row.temperatureC, "C"),
                                                     (.feelsLike, row.feelsLikeC, "C"), (.uv, row.uvIndex, "index")] {
                        let min = metric == .uv ? 0.0 : -90.0
                        let max = metric == .uv ? Double.greatestFiniteMagnitude : 90.0
                        let valid = reading.flatMap { min...max ~= $0 ? AssistantValue.number($0) : nil }
                        add(metric, valid, unit, source: source, credit: credit, from: at, expires: worldExpiry)
                    }
                    guard let start = AssistantClock.instant(row.precipFrom), let end = AssistantClock.instant(row.precipUntil),
                          end == at, end.timeIntervalSince(start) == Self.hour else { continue }
                    for (metric, reading, unit) in [(AssistantMetric.precipitationAmount, row.precipAmountMm, "mm"),
                                                     (.precipitationProbability, row.precipProbabilityPct, "%")] {
                        add(metric, reading.map(AssistantValue.number), unit, source: source, credit: credit,
                            coverage: .period, from: start, until: end, expires: worldExpiry)
                    }
                }
            }
            if let civilZone, kma || query.readsDailyWeather {
                daily(raw, source: source, celsius: celsius, worldExpiry: worldExpiry, zone: civilZone)
            } else if civilZone == nil, query.readsDailyWeather {
                if query.metrics.contains(.temperature) && query.view == .daily {
                    evidence.addGap(.temperature, .unknownZone)
                }
                if query.metrics.contains(.uv) {
                    evidence.addGap(.uv, .unknownZone)
                }
            }
        }

        mutating func observed(_ row: JSONValue, raw: JSONValue, source: String, celsius: Bool,
                               mps: Bool, converted: JSONObject?, civilZone: String?) {
            let kma = source == "KMA"
            let credit = kma ? "Korea Meteorological Administration" : "Visual Crossing Weather"
            let stationStamp = row["stnDateTime"]?.stringValue
            let rowStamp = row["dateObj"]?.stringValue
            let stamp: Date?
            if kma {
                let grid = slot(row)
                let published = AssistantWindow.localStamp(raw["currentPubDate"]?.stringValue, zone: Self.kst)
                stamp = grid == published ? grid : nil
            } else if let civilZone {
                stamp = worldStamp(stationStamp ?? rowStamp, civilZone: civilZone)
            } else {
                stamp = worldStamp(stationStamp, civilZone: nil) ?? worldStamp(rowStamp, civilZone: nil)
            }
            let missingTime: AssistantReason = !kma && civilZone == nil && stamp == nil
                && (isCivilStamp(stationStamp) || isCivilStamp(rowStamp))
                ? .unknownZone : .unknownObservation
            let maxAge = kma ? 3 * Self.hour : 900
            func field(_ key: String, row: JSONValue, fallback: Date?) -> (source: String, station: String?, at: Date)? {
                if kma, let provenance = row["fieldObservations"]?[key] {
                    guard let name = provenance["source"]?.stringValue,
                          ["KMA_ASOS", "KMA_STATION_HOURLY", "KMA_STATION_LIVE"].contains(name),
                          let station = provenance["stationId"],
                          let id = station.stringValue ?? station.numberValue?.text,
                          let date = timely(AssistantWindow.localStamp(provenance["key"]?.stringValue, zone: Self.kst))
                    else { return nil }
                    return (name, id, date)
                }
                return timely(fallback).map { (source, nil, $0) }
            }
            let temperatureReading = celsius ? temperature(row["t1h"], source: source) : nil
            for (metric, reading, unit, key) in [(AssistantMetric.temperature, temperatureReading, "C", "t1h"),
                (.feelsLike, celsius ? temperature(row["sensorytem"], source: source) : nil, "C", "t1h"),
                (.wind, mps ? value(row["wsd"]) : nil, "m/s", "wsd")] where query.metrics.contains(metric) && reading != nil {
                guard let origin = field(key, row: row, fallback: stamp) else {
                    evidence.addGap(metric, missingTime)
                    continue
                }
                add(metric, reading, unit, source: origin.source, credit: credit, basis: .observed,
                    from: origin.at, expires: origin.at.addingTimeInterval(maxAge), observed: origin.at)
            }
            if let stamp = timely(stamp) {
                let kmaSky = (row["dongnae"]?["sky"] ?? row["sky"])?.numberValue?.double
                let cloud = row["cloud"]?.numberValue?.double
                let sky: String? = kma ? [1.0: "clear", 3.0: "partly_cloudy", 4.0: "overcast"][kmaSky ?? -1]
                    : cloud.flatMap { 0...100 ~= $0 ? ($0 <= 20 ? "clear" : $0 <= 50 ? "partly_cloudy"
                        : $0 <= 80 ? "mostly_cloudy" : "overcast") : nil }
                if !kma || row["dongnae"] == nil || row["dongnae"].flatMap({ slot($0) }) == stamp {
                    add(.sky, sky.map(AssistantValue.category), "category", source: source, credit: credit,
                        basis: .observed, from: stamp, expires: stamp.addingTimeInterval(maxAge), observed: stamp)
                }
            } else if !kma, query.metrics.contains(.sky), row["cloud"]?.numberValue != nil {
                evidence.addGap(.sky, missingTime)
            }
            let yesterday = row["yesterday"] ?? .null
            if kma, yesterday["comparisonAvailable"] == .bool(true), yesterday["missing"] != .bool(true),
               case .number(let current)? = temperatureReading,
               case .number(let past)? = temperature(yesterday["t1h"], source: source),
               let latest = field("t1h", row: row, fallback: stamp),
               let prior = field("t1h", row: yesterday, fallback: slot(yesterday)),
               latest.source == prior.source, latest.station == prior.station, latest.at.timeIntervalSince(prior.at) == 86400 {
                add(.yesterdayDelta, .number(current - past), "C", source: latest.source, credit: credit,
                    basis: .derived, from: window.from, expires: latest.at.addingTimeInterval(maxAge), observed: latest.at)
            }
            if var city = converted {
                city["country"] = .string("KR")
                let summary = RankedForecast.select(city, now: now)
                if let validFrom = row["summary1stMeta"]?["validFrom"]?.numberValue?.double {
                    for item in summary.rows {
                        add(.summary, .category(String(item.text.prefix(320))), "text", source: source, credit: credit,
                            coverage: .period, basis: .derived, from: Date(timeIntervalSince1970: validFrom),
                            until: summary.changesAt, expires: summary.changesAt, variant: item.id)
                    }
                }
            }
        }

        mutating func koreanHours(_ raw: JSONValue, celsius: Bool, mps: Bool, mm: Bool) {
            guard let issued = timely(AssistantWindow.localStamp(raw["shortestPubDate"]?.stringValue, zone: Self.kst)),
                  let calendar = AssistantWindow.calendar(Self.kst) else {
                return
            }
            let source = "KMA"
            let credit = "Korea Meteorological Administration"
            let expiry = issued.addingTimeInterval(3 * Self.hour)
            for row in raw["shortest"]?.arrayValue ?? [] {
                guard let at = slot(row), at > issued,
                      calendar.component(.minute, from: at) == 0 || calendar.startOfDay(for: at) == at
                else { continue }
                if let pub = row["pubDate"] {
                    guard AssistantWindow.localStamp(pub.stringValue, zone: Self.kst) == issued else { continue }
                } else if at.timeIntervalSince(issued) > 6 * Self.hour {
                    continue
                }
                let end = at.addingTimeInterval(Self.hour)
                let type = (row["pty"]?.numberValue?.double).flatMap { type in
                    [0.0: "dry", 1: "rain", 2: "sleet", 3: "snow", 4: "rain", 5: "rain", 6: "sleet", 7: "snow"][type]
                }
                add(.precipitationType, type.map(AssistantValue.category), "category", source: source, credit: credit,
                    coverage: .period, from: at, until: end, expires: expiry, issued: issued,
                    variant: query.operation == .precipitation ? (type ?? "") : "",
                    antecedent: query.operation == .precipitation && type == "dry" && end == window.from)
                add(.precipitationProbability, value(row["pop"], max: 100), "%", source: source, credit: credit,
                    coverage: .period, from: at, until: end, expires: expiry, issued: issued)
                if mm && row["rn1Hours"]?.numberValue?.double == 1 && row["rn1Approx"] == .bool(false) {
                    add(.precipitationAmount, value(row["rn1"]), "mm", source: source, credit: credit, coverage: .period,
                        from: at.addingTimeInterval(-Self.hour), until: at, expires: expiry, issued: issued)
                }
                for (metric, reading, unit) in [(AssistantMetric.temperature, celsius ? temperature(row["t1h"], source: source) : nil, "C"),
                    (.feelsLike, celsius ? temperature(row["sensorytem"], source: source) : nil, "C"),
                    (.wind, mps ? value(row["wsd"]) : nil, "m/s")] {
                    add(metric, reading, unit, source: source, credit: credit, from: at, expires: expiry, issued: issued)
                }
            }
        }

        mutating func daily(_ raw: JSONValue, source: String, celsius: Bool, worldExpiry: Date?, zone: String) {
            let kma = source == "KMA"
            let mid = raw["midData"]
            let rows = (kma ? mid?["dailyData"] : raw["daily"])?.arrayValue ?? []
            let credit = kma ? "Korea Meteorological Administration" : "Visual Crossing Weather"
            guard let calendar = AssistantWindow.calendar(zone) else { return }
            let dates = Dictionary(grouping: rows) { $0["date"]?.stringValue }
            let unavailable = Set(mid?["dailyStatus"]?["unavailableDates"]?.arrayValue?.compactMap(\.stringValue) ?? [])
            for row in rows {
                let key = row["date"]?.stringValue
                guard let day = day(key, zone: zone), day.until > now, day.from < window.until,
                      window.from < day.until else { continue }
                let anchors = [(raw["shortPubDate"], 24.0, 0, 4), (raw["shortRssPubDate"], 24.0, 0, 4),
                               (mid?["tempPubDate"], 36.0, 3, 10)]
                let expiry = kma ? anchors.compactMap { value, hours, first, last -> Date? in
                    guard let issued = timely(AssistantWindow.localStamp(value?.stringValue, zone: Self.kst)),
                          let lead = calendar.dateComponents([.day], from: calendar.startOfDay(for: issued), to: day.from).day,
                          first...last ~= lead else { return nil }
                    let expires = issued.addingTimeInterval(hours * Self.hour)
                    return expires > now ? expires : nil
                }.min() : worldExpiry
                if celsius && query.operation == .weather && (query.view == .daily || window.isNow) {
                    let low = temperature(row["tmn"] ?? row["tempMin_c"], source: source)
                    let high = temperature(row["tmx"] ?? row["tempMax_c"], source: source)
                    if case .number(let min)? = low, case .number(let max)? = high, min > max {
                        evidence.addGap(.temperature, .coverageMismatch)
                    } else if dates[key]?.count == 1 && !unavailable.contains(key ?? "") {
                        for (statistic, reading) in [("min", low), ("max", high)] {
                            add(.temperature, reading, "C", source: source, credit: credit, coverage: .aggregate,
                                from: day.from, until: day.until, expires: expiry.map { min($0, day.until) },
                                statistic: statistic, variant: statistic)
                        }
                    }
                }
                add(.uv, value(row[kma ? "ultrv" : "uvIndex"]), "index", source: source, credit: credit,
                    coverage: .aggregate, from: day.from, until: day.until, expires: kma ? day.until : expiry)
                guard kma else { continue }
                if approved.contains("MFDS"), value(row["fsn"], max: 100) != nil {
                    add(.foodSafety, grade(row["fsnGrade"], max: 3), "grade", source: "MFDS",
                        coverage: .aggregate, from: day.from, until: day.until, expires: day.until)
                }
                for (key, species) in [("flowerWoody", "oak"), ("flowerPine", "pine"), ("flowerWeeds", "weeds")] {
                    if case .number(let index)? = grade(row[key + "Grade"], max: 3), value(row[key]) != nil {
                        add(.pollen, .category("kma_" + species + "_grade_" + String(Int(index))), "category",
                            source: source, credit: credit, coverage: .aggregate,
                            from: day.from, until: day.until, expires: day.until, variant: species)
                    }
                }
            }
        }

        func grade(_ raw: JSONValue?, min: Double = 0, max: Double) -> AssistantValue? {
            guard case .number(let number)? = value(raw, min: min, max: max), number.rounded() == number else { return nil }
            return .number(number)
        }

        static let airSources: [String: (approval: String, credit: String?)] = [
            "airkorea": ("airkorea", "AirKorea"), "kaq": ("kaq", "KAQ"),
            "google": ("google_air", "Google Air Quality"), "openweather": ("openweather", "OpenWeather"),
            "visualcrossing": ("visualcrossing", "Visual Crossing"), "waqi": ("waqi", nil),
        ]

        func airCredit(_ raw: JSONValue?) -> String? {
            guard let value = text(raw), value.utf16.count <= 160,
                  value.range(of: #"\b[a-z][a-z0-9+.-]*://|\b(?:https?|file|data|javascript):|[+-]?\d+\.\d+\s*[,/]\s*[+-]?\d+\.\d+"#,
                              options: [.regularExpression, .caseInsensitive]) == nil else { return nil }
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }

        mutating func observedAir(_ selected: JSONValue, metrics: Set<AssistantMetric>, standardMatches: Bool,
                                  gradeMax: Double, civilZone: String?) {
            let last = selected["last"] ?? .null
            let identity = last["source"] ?? selected["source"]
            for metric in metrics.sorted(by: { $0.rawValue < $1.rawValue }) {
                let key = metric.rawValue
                guard let reading = value(last[key + "Value"]) else { continue }
                guard let provider = identity?.stringValue, let source = Self.airSources[provider] else {
                    evidence.addGap(metric, .unsupportedRegion)
                    continue
                }
                if let inner = last["source"], let outer = selected["source"], inner != outer {
                    evidence.addGap(metric, .coverageMismatch)
                    continue
                }
                if metric == .aqi && !standardMatches {
                    evidence.addGap(metric, .coverageMismatch)
                    continue
                }
                guard metric == .aqi || provider != "waqi" else { continue }
                guard approved.contains(source.approval),
                      let credit = airCredit(last["attribution"] ?? selected["attribution"]) ?? source.credit else {
                    evidence.addGap(metric, .approvalMissing)
                    continue
                }
                let observationStamp = last["observedAt"]?.stringValue
                let stationStamp = last["dataTime"]?.stringValue
                let at = worldStamp(observationStamp, civilZone: nil) ?? worldStamp(stationStamp, civilZone: civilZone)
                guard let stamp = timely(at) else {
                    let missingZone = civilZone == nil && at == nil
                        && (isCivilStamp(observationStamp) || isCivilStamp(stationStamp))
                    evidence.addGap(metric, missingZone ? .unknownZone : .unknownObservation)
                    continue
                }
                let expires = stamp.addingTimeInterval(8 * Self.hour)
                let unit = metric == .aqi ? "index" : [.pm25, .pm10].contains(metric) ? "µg/m³" : "ppm"
                add(metric, reading, unit, source: provider, credit: credit, basis: .observed,
                    from: stamp, expires: expires, observed: stamp, standard: metric == .aqi ? query.air : nil)
                if standardMatches {
                    add(.airGrade, grade(last[key + "Grade"], min: 1, max: gradeMax), "grade", source: provider,
                        credit: credit, basis: .observed, from: stamp, expires: expires, observed: stamp,
                        standard: query.air, pollutant: metric, variant: key)
                }
            }
        }

        mutating func air(_ raw: JSONValue, civilZone: String?) {
            let metrics = query.metrics.intersection(AssistantWeatherQuery.pollutants)
            guard !metrics.isEmpty else { return }
            let selected = raw["airInfoList"]?.arrayValue?.first ?? raw["airInfo"] ?? .null
            let standardMatches = raw["units"]?["airUnit"]?.stringValue == query.air.rawValue
            let gradeMax: Double = query.air == .airkorea || query.air == .who ? 4 : 6
            if !window.isNow, now < window.until {
                let future = max(now, window.from)..<window.until
                if raw["source"]?.stringValue == "KMA" {
                    forecastAir(selected, metrics: metrics, standardMatches: standardMatches, gradeMax: gradeMax, future: future)
                }
                // Qualify forecast evidence before appending eligible observations as context.
                for metric in metrics where !evidence.facts.contains(where: { $0.metric == metric && $0.basis == .forecast })
                    && !evidence.gaps.contains(where: { $0.metric == metric }) {
                    evidence.addGap(metric, .missingField, period: future)
                }
            }
            observedAir(selected, metrics: metrics, standardMatches: standardMatches, gradeMax: gradeMax, civilZone: civilZone)
        }

        mutating func forecastAir(_ selected: JSONValue, metrics: Set<AssistantMetric>, standardMatches: Bool,
                                  gradeMax: Double, future: Range<Date>) {
            let supported = [AssistantMetric.pm25, .pm10].filter { metrics.contains($0) }
            guard !supported.isEmpty, let provider = selected["forecastSource"]?.stringValue,
                  ["kaq", "airkorea"].contains(provider) else { return }
            guard approved.contains(provider) else {
                for metric in supported { evidence.addGap(metric, .approvalMissing, period: future) }
                return
            }
            guard let station = text(selected["forecastStationName"]),
                  !station.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                for metric in supported { evidence.addGap(metric, .coverageMismatch, period: future) }
                return
            }
            let forecastCredit = provider == "kaq" ? "KAQ" : "AirKorea"
            let lease = (provider == "kaq" ? 15.0 : 9.0) * Self.hour
            for metric in supported {
                for row in selected["pollutants"]?[metric.rawValue]?["hourly"]?.arrayValue ?? [] {
                    guard let hour = AssistantWindow.localStamp(row["date"]?.stringValue, zone: Self.kst),
                          future.contains(hour), let concentration = value(row["val"]) else { continue }
                    guard let issued = timely(AssistantWindow.localStamp(row["pubDate"]?.stringValue, zone: Self.kst)),
                          issued <= hour else {
                        evidence.addGap(metric, .missingValidity, period: future)
                        continue
                    }
                    let expires = min(issued.addingTimeInterval(lease), hour.addingTimeInterval(Self.hour))
                    add(metric, concentration, "µg/m³", source: provider, credit: forecastCredit,
                        from: hour, expires: expires, issued: issued)
                    if standardMatches {
                        add(.airGrade, grade(row["grade"], min: 1, max: gradeMax), "grade", source: provider, credit: forecastCredit,
                            from: hour, expires: expires, issued: issued, standard: query.air, pollutant: metric,
                            variant: metric.rawValue)
                    }
                }
            }
            // A duplicate conflicting concentration or the fact budget can remove its row independently.
            let concentrations = evidence.facts.filter { metrics.contains($0.metric) && $0.basis == .forecast }
            evidence.facts.removeAll { fact in
                fact.metric == .airGrade && fact.basis == .forecast && !concentrations.contains { reading in
                    reading.metric == fact.pollutant && reading.from == fact.from && reading.until == fact.until
                        && reading.source == fact.source && reading.credit == fact.credit
                        && reading.issuedAt == fact.issuedAt && reading.expiresAt == fact.expiresAt
                }
            }
        }

        mutating func pollen(_ raw: JSONValue, country: String?) {
            guard query.metrics.contains(.pollen), raw["source"]?.stringValue == "google",
                  approved.contains("google"), let country, raw["region"]?.stringValue == country,
                  let credit = text(raw["attribution"]), let retrieved = timely(AssistantClock.instant(raw["retrievedAt"]?.stringValue))
            else { return }
            for row in raw["days"]?.arrayValue ?? [] {
                guard let day = day(row["dateUtc"]?.stringValue, zone: "UTC") else { continue }
                for (field, prefix) in [("types", "type"), ("plants", "plant")] {
                    for entry in row[field]?.arrayValue ?? [] {
                        guard case .number(let index)? = grade(entry["index"], max: 5),
                              let code = entry["code"]?.stringValue,
                              code.range(of: "^[A-Z][A-Z0-9_]{0,63}$", options: .regularExpression) != nil else { continue }
                        add(.pollen, .category("\(prefix)_\(code)_index_\(Int(index))"), "category", source: "google",
                            credit: credit, coverage: .aggregate, from: day.from, until: day.until,
                            expires: min(day.until, retrieved.addingTimeInterval(86400)), variant: prefix + ":" + code)
                    }
                }
            }
        }

        mutating func warnings(_ raw: JSONValue, point: Point) {
            guard query.metrics.contains(.warning), let country = point.country,
                  let issuer = ["FR": "meteo-france", "ES": "AEMET"][country], approved.contains(issuer),
                  pointMatches(raw["location"], point, rounded: false), raw["location"]?["country"]?.stringValue == country,
                  let checked = timely(AssistantClock.instant(raw["checkedAt"]?.stringValue)),
                  let source = raw["sources"]?.arrayValue?.first(where: { $0["issuer"]?.stringValue == issuer }),
                  source["state"]?.stringValue == "current",
                  let area = text(source["area"]?["code"]), let credit = text(source["issuerLabel"]),
                  let sourceExpiry = AssistantClock.instant(source["freshUntil"]?.stringValue),
                  let rows = raw["warnings"]?.arrayValue else { return }
            let expires = min(sourceExpiry, checked.addingTimeInterval(300))
            for row in rows where row["issuer"]?.stringValue == issuer && row["area"]?["code"]?.stringValue == area {
                let aggregate = row["timing"]?.stringValue == "period-maximum"
                guard let from = AssistantClock.instant((aggregate ? row["periodStartsAt"]
                    : (row["onsetAt"] ?? row["effectiveAt"]))?.stringValue),
                      let until = AssistantClock.instant(row["expiresAt"]?.stringValue), from < until,
                      let event = text(row["event"]) else { continue }
                add(.warning, .category(event), "category", source: issuer, credit: credit,
                    coverage: aggregate ? .aggregate : .period, from: from, until: until,
                    expires: min(expires, until), issued: timely(AssistantClock.instant(row["sentAt"]?.stringValue)),
                    variant: row["id"]?.stringValue ?? event)
            }
            if rows.isEmpty && window.isNow {
                add(.warning, .category("none"), "category", source: issuer, credit: credit, basis: .derived,
                    from: window.from, expires: expires, observed: checked)
            }
        }
    }
}
