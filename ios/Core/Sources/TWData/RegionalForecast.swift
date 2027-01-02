import Foundation
import TWDomain
import TWModel
import TWStorage

/// Adapts the viewed place's server payload to RX-1's forecast policy. Legacy rows remain available to the charts.
public struct RegionalForecast {
    public struct Hour {
        public let at: Date
        public let point: WeatherPoint?
        public let sample: RegionalWeather
    }

    public struct AirHour {
        public let at: Date
        public let indexes: JSONValue?
        public let pollutants: JSONValue?
    }

    public struct StationHour {
        public let at: Date
        public let publishedAt: Date?
        public let readings: [String: Double]
    }

    public struct StationAir {
        public let measurement: AirMeasurement
        public let observedAt: Date?
        public let observed: [StationHour]
        public let modeled: [StationHour]
        public let forecastSource: String?

        public var measurementKind: AirMeasurementKind {
            if let stationBased = measurement.json["stationBased"]?.boolValue {
                return stationBased ? .station : .modeled
            }
            switch measurement.str("source")?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            case "openweather", "google", "visualcrossing": return .modeled
            case "airkorea", "aqicn", "waqi": return .station
            default: return measurement.stationName != nil || !observed.isEmpty ? .station : .unspecified
            }
        }

        public var measurementSource: String? {
            if let attribution = RegionalForecast.attribution(measurement.json["attribution"]) { return attribution }
            switch measurement.str("source")?.lowercased() {
            case "openweather": return "OpenWeather"
            case "google": return "Google Maps"
            case "visualcrossing": return "Visual Crossing"
            default: return measurement.str("source")
            }
        }
    }

    public enum AirMeasurementKind { case station, modeled, unspecified }

    public struct DomesticWarning {
        public let title: String
        public let area: String?
        public let comment: String?
        public let hazard: Int?
        public let level: Int?
    }

    public enum WarningLevel: Int {
        case unknown, green, yellow, orange, red

        public init(_ label: String?) {
            switch label?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            case "red", "rouge", "rojo", "extreme": self = .red
            case "orange", "naranja", "severe": self = .orange
            case "yellow", "jaune", "amarillo", "moderate": self = .yellow
            case "green", "vert", "verde": self = .green
            default: self = .unknown
            }
        }
    }

    public enum WBGTRisk {
        case warning, severeWarning, danger

        public init?(_ peak: Double) {
            switch peak {
            case 31...: self = .danger
            case 28...: self = .severeWarning
            case 25...: self = .warning
            default: return nil
            }
        }
    }

    public let weather: PlaceWeather
    public let country: String?
    public let units: UnitSettings
    public let zone: TimeZone
    public let warningZone: TimeZone?
    public let now: Date
    public let hours: [Hour]
    public let readingHours: [Hour]
    public let airHours: [AirHour]
    public let stationAir: StationAir?
    private let indexedStationAir: [Int: StationAir]
    public let air: CoordinateAirForecast?
    public let pollen: CoordinatePollenForecast?
    public let warnings: [CoordinateWarnings.Warning]
    public let domesticWarnings: [DomesticWarning]
    public let policy: RegionalForecastPolicy

    public init(record: JSONObject, country: String?, units: UnitSettings, timeZoneId: String?, now: Date,
                air: CoordinateAirForecast? = nil, pollen: CoordinatePollenForecast? = nil,
                warnings: CoordinateWarnings? = nil, includeDomesticWarnings: Bool = false,
                preciseHours: [JSONValue] = []) {
        let weather = PlaceWeather(json: record)
        let warningZone = timeZoneId.flatMap(TimeZone.init(identifier:))
            ?? (country == "KR" ? TimeZone(identifier: "Asia/Seoul") : nil)
        let zone = warningZone ?? .gmt
        let air = air.flatMap { now < $0.validUntil ? $0 : nil }
        let pollen = pollen.flatMap { now < $0.validUntil ? $0 : nil }
        let published = warnings?.current(at: now).warnings ?? []
        let active = country == "FR" ? published : published.sorted {
            let a = Self.warningLevel($0).rawValue, b = Self.warningLevel($1).rawValue
            return a == b ? $0.id < $1.id : a > b
        }
        let hours = Self.hours(weather, zone: zone, units: units)
        let airHours = (air?.rows ?? []).compactMap { row -> AirHour? in
            guard let at = Self.instant(row["at"]?.stringValue), at > now else { return nil }
            let pollutants = row["pollutants"]
            let indexes = row["indexes"]
            guard !Self.airReadings(indexes: indexes, pollutants: pollutants).isEmpty else { return nil }
            return AirHour(at: at, indexes: indexes, pollutants: pollutants)
        }.sorted { $0.at < $1.at }
        let today = weather.currentWeather?.today
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let day = calendar.dateInterval(of: .day, for: now)
        let current = weather.currentWeather.map { Self.sample($0, details: nil, at: nil, units: units) }
        let stationZone = weather.str("source") == "KMA" ? TimeZone(identifier: "Asia/Seoul")! : zone
        let indexedStationAir = Self.stationAirByIndex(weather, zone: stationZone, now: now)
        let stationAir = indexedStationAir.keys.sorted().compactMap { indexedStationAir[$0] }.first {
            !Self.airValues($0.measurement).isEmpty || !$0.observed.isEmpty || !$0.modeled.isEmpty
        } ?? Self.currentAir(weather, zone: stationZone)
        let observed = stationAir?.measurement
        let observedValues = Self.airValues(observed)
        let observedAQI = observedValues["aqi"] ?? stationAir?.observed.reversed().compactMap { $0.readings["aqi"] }.first
        let domesticWarnings = country == "KR" && includeDomesticWarnings
            ? Self.domesticWarnings(weather.currentWeather) : []
        let grade = observed?.grade("aqi")
        let currentWithAir = RegionalWeather(
            tempC: current?.tempC, feelsLikeC: current?.feelsLikeC, uvIndex: current?.uvIndex,
            airKoreaGrade: ["airkorea", "airkorea_who"].contains(units.airUnit) ? grade : nil,
            epaAqi: ["airnow", "aqicn"].contains(units.airUnit) ? observedAQI : nil,
            owm: observed?.str("source") == "openweather" ? observed?.num("owm") : nil)
        let kma = ["pollenOak", "pollenPine", "pollenWeeds"].compactMap { weather.currentWeather?.num($0) }
        let daylight = today.flatMap { day -> TimeWindow? in
            guard let start = Self.localWallTime(day.sunrise, zone), let end = Self.localWallTime(day.sunset, zone),
                  let interval = calendar.dateInterval(of: .day, for: now),
                  interval.contains(start), end > start else { return nil }
            return TimeWindow(startMs: Self.ms(start), endMs: Self.ms(min(end, interval.end)))
        }

        self.weather = weather
        self.country = country
        self.units = units
        self.zone = zone
        self.warningZone = warningZone
        self.now = now
        self.air = air
        self.pollen = pollen
        self.hours = hours
        var seen = Set(hours.map(\.at))
        let history = weather.timeChart.first(where: { $0.name == "yesterday" })?.values ?? []
        let earlier = history.compactMap { point -> Hour? in
            guard let at = Self.pointDate(point, zone: zone), seen.insert(at).inserted else { return nil }
            return Hour(at: at, point: point, sample: Self.sample(point, details: nil, at: at, units: units))
        }
        let occupied = Set((hours + earlier).map(\.at))
        var added = Set<Date>()
        let precise = preciseHours.compactMap { row -> Hour? in
            guard let json = row.objectValue else { return nil }
            let point = WeatherPoint(json: json)
            guard let at = Self.pointDate(point, zone: zone), !occupied.contains(at), added.insert(at).inserted else { return nil }
            return Hour(at: at, point: point, sample: Self.sample(point, details: nil, at: at, units: units))
        }
        readingHours = (hours + earlier + precise).sorted { $0.at < $1.at }
        self.airHours = airHours
        self.stationAir = stationAir
        self.indexedStationAir = indexedStationAir
        self.warnings = active
        self.domesticWarnings = domesticWarnings
        let utc = TimeZone(secondsFromGMT: 0)!
        let pollenZone = pollen?.timeZone.flatMap(TimeZone.init(identifier:)) ?? zone
        let pollenContext = pollen.map {
            Self.pollenContext($0, local: Self.dateKey(now, zone: pollenZone), utc: Self.dateKey(now, zone: utc))
        }
        policy = ViewedCityProfile(country: country).evaluate(
            RegionalForecastInput(nowMs: Self.ms(now),
                today: day.map { TimeWindow(startMs: Self.ms($0.start), endMs: Self.ms($0.end)) },
                daylight: daylight, current: currentWithAir, hourly: hours.map(\.sample),
                airForecast: airHours.map(Self.airSample), observedAir: stationAir != nil,
                activeWarning: !active.isEmpty || !domesticWarnings.isEmpty,
                dailyUvIndex: today?.num("uvIndex") ?? today?.ultrv,
                dailyLowC: today.flatMap { Self.temperature($0.num("tempMin_c"), $0.tmn, units) },
                kmaGrades: kma), pollen: pollenContext)
    }

    public var hasWarning: Bool { !warnings.isEmpty || !domesticWarnings.isEmpty }
    public var hasAir: Bool { stationAir != nil || !airHours.isEmpty }
    public var nextAirBoundary: Date? { [air?.validUntil, airHours.first?.at].compactMap { $0 }.min() }
    public var nextStationAirBoundary: Date? {
        let stations = Array(indexedStationAir.values) + [stationAir].compactMap { $0 }
        return stations.flatMap { station in
            [station.observedAt?.addingTimeInterval(10_800.001)].compactMap { $0 } +
                station.modeled.map { $0.at.addingTimeInterval(0.001) }
        }.filter { $0 > now }.min()
    }

    public func stationAir(at sourceIndex: Int?) -> StationAir? {
        guard let sourceIndex else { return stationAir }
        if weather.json["airInfoList"]?.arrayValue?.isEmpty != false && indexedStationAir.isEmpty {
            return sourceIndex == 0 ? stationAir : nil
        }
        return indexedStationAir[sourceIndex]
    }

    public func hasStationAir(for code: String, sourceIndex: Int? = nil, displaysGrade: Bool = false) -> Bool {
        guard let station = stationAir(at: sourceIndex) else { return false }
        if let at = station.observedAt, at >= now.addingTimeInterval(-10_800),
           Self.airValues(station.measurement)[code] != nil ||
               (code == "aqi" && displaysGrade && stationAQIGrade(sourceIndex: sourceIndex) != nil) {
            return true
        }
        return station.modeled.contains { $0.at >= now && $0.readings[code] != nil }
    }

    /// The in-place Air sheet has no picker. Show the first source that answers the requested metric.
    public func explicitAirStationIndex(for code: String) -> Int? {
        indexedStationAir.keys.sorted().first {
            hasStationAir(for: code, sourceIndex: $0, displaysGrade: code == "aqi")
        }
    }

    public func stationAQIGrade(sourceIndex: Int?) -> AirGrade? {
        guard let station = stationAir(at: sourceIndex), let at = station.observedAt,
              at >= now.addingTimeInterval(-10_800) else { return nil }
        return AirQuality.explicitGrade(station.measurement.grade("aqi"), standard: AirQuality.standard(units.airUnit))
    }

    private static func validAirGrade(_ observation: AirMeasurement) -> Bool {
        guard let grade = observation.grade("aqi") else { return false }
        return (1...6).contains(grade) && grade.rounded() == grade
    }

    public static func regionalAirTime(_ text: String?) -> Date? {
        localWallTime(text, TimeZone(identifier: "Asia/Seoul")!)
    }

    public var peakWBGT: Double? {
        let window = now...now.addingTimeInterval(86400)
        return hours.lazy.filter { window.contains($0.at) }.compactMap(\.sample.wbgtC).max()
    }

    public func pollen(for day: Date) -> RegionalPollen? {
        guard let pollen else { return nil }
        let date = Self.dateKey(day, zone: zone)
        return RegionalPolicy.validateCoordinatePollen(country: country, nowMs: Self.ms(now),
            context: Self.pollenContext(pollen, local: date, utc: date))
    }

    private static func pollenContext(_ pollen: CoordinatePollenForecast, local: String, utc: String) -> PollenContext {
        let iso = ISO8601DateFormatter()
        iso.formatOptions.insert(.withFractionalSeconds)
        var payload = JSONObject([
            ("source", .string(pollen.source)), ("region", .string(pollen.region)), ("attribution", .string(pollen.attribution)),
            ("retrievedAt", .string(iso.string(from: pollen.validUntil.addingTimeInterval(-86400)))), ("days", .array(pollen.days))
        ])
        payload["timeZone"] = pollen.timeZone.map(JSONValue.string)
        payload["unit"] = pollen.unit.map(JSONValue.string)
        payload["aggregation"] = pollen.aggregation.map(JSONValue.string)
        payload["referenceTime"] = instant(pollen.referenceTime).map { .string(iso.string(from: $0)) }
        return PollenContext(available: true, payload: .object(payload), todayLocal: local, todayUtc: utc)
    }

    public static func warningLevel(_ warning: CoordinateWarnings.Warning) -> WarningLevel {
        WarningLevel(warning.payload["level"]?.stringValue ?? warning.payload["severity"]?.stringValue)
    }

    private static func domesticWarnings(_ current: CurrentWeather?) -> [DomesticWarning] {
        guard let current else { return [] }
        let special = current.json["special"]
        let structured = current.json["specialInfo"]?.arrayValue ?? []
        let rows = structured.isEmpty ? special.map { $0.arrayValue ?? [$0] } ?? [] : structured
        return rows.compactMap { row in
            let hazard = row["weather"]?.numberValue.flatMap { Int(exactly: $0.double) }
            let level = row["level"]?.numberValue.flatMap { Int(exactly: $0.double) }
            let coded = nonblank(row["weatherStr"]?.stringValue).map { $0 + (nonblank(row["levelStr"]?.stringValue) ?? "") }
            guard let title = coded ?? [row.stringValue, row["name"]?.stringValue, row["event"]?.stringValue].compactMap(nonblank).first
                else { return nil }
            return DomesticWarning(title: title, area: nonblank(row["locationName"]?.stringValue),
                                   comment: nonblank(row["comment"]?.stringValue), hazard: hazard, level: level)
        }
    }

    private static func nonblank(_ value: String?) -> String? {
        guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
        return value
    }

    private static func attribution(_ value: JSONValue?) -> String? {
        nonblank(value?.stringValue) ?? nonblank(value?["name"]?.stringValue)
    }

    public static func effectiveEnd(_ warning: CoordinateWarnings.Warning) -> Date {
        min(warning.expiresAt, warning.endsAt ?? .distantFuture)
    }

    /// Retain the unfiltered warning response so upcoming activations and each independent expiry can be scheduled.
    public static func nextWarningBoundary(_ response: CoordinateWarnings?, after now: Date) -> Date? {
        guard let response else { return nil }
        let current = response.current(at: now).sources.filter { $0.state == .current }
        let issuers = Set(current.map(\.issuer))
        let times = response.warnings.filter { issuers.contains($0.issuer) }
            .flatMap { row in
                [row.effectiveAt, effectiveEnd(row), instant(row.payload["onsetAt"]?.stringValue
                    ?? row.payload["periodStartsAt"]?.stringValue)].compactMap { $0 }
            } + current.compactMap(\.freshUntil)
        return times.filter { $0 > now }.min()
    }

    private static func stationAirByIndex(_ weather: PlaceWeather, zone: TimeZone, now: Date) -> [Int: StationAir] {
        struct Publication: Hashable {
            let date: Date?
        }
        let rows: [(Int, AirStation)] = weather.json["airInfoList"]?.arrayValue?.enumerated().compactMap { index, value in
            value.objectValue.map { (index, AirStation(json: $0)) }
        } ?? []
        let stations = rows.isEmpty ? weather.airStations.enumerated().map { ($0.offset, $0.element) } : rows
        var result: [Int: StationAir] = [:]
        for (index, station) in stations {
            var metadata = station.last?.json ?? JSONObject()
            for key in ["stationName", "observedAt", "dataTime", "source"] where nonblank(metadata[key]?.stringValue) == nil {
                metadata[key] = station.json[key]
            }
            if metadata["stationBased"]?.boolValue == nil { metadata["stationBased"] = station.json["stationBased"] }
            if attribution(metadata["attribution"]) == nil { metadata["attribution"] = station.json["attribution"] }
            if nonblank(metadata["stationName"]?.stringValue) == nil {
                metadata["stationName"] = station.json["station"]?["name"] ?? station.json["name"]
            }
            let measurement = AirMeasurement(json: metadata)
            let observedAt = measurementDate(measurement, zone: zone)
            let cutoff = min(observedAt ?? now, now)
            // Legacy station forecasts can omit pubDate. Explicit publications stay modeled even at the observed hour.
            var observed: [Date: [String: Double]] = [:]
            var modeled: [Date: [Publication: [String: Double]]] = [:]
            for code in AirQuality.pollutants {
                for row in station.pollutants?[code]?["hourly"]?.arrayValue ?? [] {
                    guard let at = localWallTime(row["date"]?.stringValue, zone),
                          let value = number(row["val"]?.numberValue?.double, 0) else { continue }
                    let publication = nonblank(row["pubDate"]?.stringValue)
                    if publication != nil || at > cutoff {
                        let publishedAt = localWallTime(publication ?? station.forecastPubDate, zone)
                        modeled[at, default: [:]][Publication(date: publishedAt), default: [:]][code] = value
                    } else {
                        observed[at, default: [:]][code] = value
                    }
                }
            }
            guard !airValues(measurement).isEmpty || validAirGrade(measurement) || !observed.isEmpty || !modeled.isEmpty else { continue }
            let observedHours = observed.sorted { $0.key < $1.key }.map {
                StationHour(at: $0.key, publishedAt: nil, readings: $0.value)
            }
            let modeledHours = modeled.sorted { $0.key < $1.key }.flatMap { at, editions in
                editions.sorted { ($0.key.date ?? .distantPast) > ($1.key.date ?? .distantPast) }.map {
                    StationHour(at: at, publishedAt: $0.key.date, readings: $0.value)
                }
            }
            result[index] = StationAir(measurement: measurement, observedAt: observedAt, observed: observedHours,
                                       modeled: modeledHours, forecastSource: station.forecastSource)
        }
        return result
    }

    private static func currentAir(_ weather: PlaceWeather, zone: TimeZone) -> StationAir? {
        guard let measurement = weather.currentWeather?.arpltn, !airValues(measurement).isEmpty else { return nil }
        return StationAir(measurement: measurement, observedAt: measurementDate(measurement, zone: zone),
                          observed: [], modeled: [], forecastSource: nil)
    }

    private static func measurementDate(_ measurement: AirMeasurement, zone: TimeZone) -> Date? {
        [measurement.str("observedAt"), measurement.dataTime, measurement.str("date")]
            .compactMap { localWallTime($0, zone) }.first
    }

    public static func airValues(_ observation: AirMeasurement?) -> [String: Double] {
        Dictionary(uniqueKeysWithValues: AirQuality.pollutants.compactMap { code in
            number(observation?.num(code + "Value"), 0).map { (code, $0) }
        })
    }

    public static func airReadings(indexes: JSONValue?, pollutants: JSONValue?) -> [(String, Double, String)] {
        let fields: [(String, JSONValue?, String)] = [
            ("UAQI", indexes?["uaqi"], "/ 100"), ("AQI", indexes?["local"]?["aqi"], indexes?["local"]?["code"]?.stringValue ?? ""),
            ("OWM AQI", indexes?["owm"], "/ 5"), ("PM2.5", pollutants?["pm25"], "µg/m³"),
            ("PM10", pollutants?["pm10"], "µg/m³"), ("O₃", pollutants?["o3"], "ppm"),
            ("NO₂", pollutants?["no2"], "ppm"), ("SO₂", pollutants?["so2"], "ppm"), ("CO", pollutants?["co"], "ppm")
        ]
        return fields.compactMap { label, value, unit in
            number(value?.numberValue?.double, 0).map { (label, $0, unit) }
        }
    }

    private static func airSample(_ row: AirHour) -> RegionalAirForecast {
        RegionalAirForecast(atMs: ms(row.at), uaqi: row.indexes?["uaqi"]?.numberValue?.double,
                            localCode: row.indexes?["local"]?["code"]?.stringValue,
                            localAqi: row.indexes?["local"]?["aqi"]?.numberValue?.double,
                            owm: row.indexes?["owm"]?.numberValue?.double)
    }

    private static func hours(_ weather: PlaceWeather, zone: TimeZone, units: UnitSettings) -> [Hour] {
        var points: [Date: WeatherPoint] = [:]
        for point in weather.timeTable {
            if let date = pointDate(point, zone: zone) { points[date] = point }
        }
        var details: [Date: HourlyDetails] = [:]
        for item in weather.hourlyDetails {
            if let at = instant(item.at) { details[at] = item }
        }
        return Set(points.keys).union(details.keys).sorted().compactMap { at in
            let point = points[at]
            let sample = sample(point, details: details[at], at: at, units: units)
            return Hour(at: at, point: point, sample: sample)
        }
    }

    private static func sample(_ row: (any WeatherPointFields)?, details: HourlyDetails?, at: Date?,
                               units: UnitSettings) -> RegionalWeather {
        let temp = row?.num("t1h") ?? row?.num("t3h")
        let legacyWind = number(row?.wsd, 0)
        let windMps = number(row?.num("windSpd_ms"), 0) ?? legacyWind.flatMap { wind -> Double? in
            switch units.windSpeedUnit {
            case "m/s": wind
            case "mph": wind * 0.44704
            case "km/h": wind / 3.6
            case "kt": wind * 0.514444
            default: nil
            }
        }
        return RegionalWeather(atMs: at.map(ms), tempC: temperature(row?.num("temp_c"), temp, units),
            feelsLikeC: temperature(row?.num("ftemp_c"), row?.num("sensorytem"), units),
            uvIndex: number(details?.uvIndex ?? row?.num("uvIndex") ?? row?.num("ultrv"), 0),
            wbgtC: number(details?.wbgtC, -273.15), windMps: windMps, windGustMps: number(details?.windGustMps, 0),
            windDegrees: number(row?.num("windDir") ?? row?.num("vec"), 0, 360), humidity: number(row?.reh, 0, 100),
            windBeaufort: units.windSpeedUnit == "bft" ? number(legacyWind, 0, 12) : nil)
    }

    private static func temperature(_ canonical: Double?, _ display: Double?, _ units: UnitSettings) -> Double? {
        if let canonical = number(canonical, -100, 100) { return canonical }
        guard let display = number(display, -100, 200), display != -50 else { return nil }
        return units.temperatureUnit == "F" ? (display - 32) * 5 / 9 : display
    }

    public static func number(_ value: Double?, _ min: Double, _ max: Double = .infinity) -> Double? {
        guard let value, value.isFinite, (min...max).contains(value) else { return nil }
        return value
    }

    public static func pointDate(_ point: any WeatherPointFields, zone: TimeZone) -> Date? {
        if let at = instant(point.str("at")) { return at }
        if let date = localWallTime(point.str("dateObj"), zone) { return date }
        guard let date = point.date, date.count == 8 else { return nil }
        let hour = point.time ?? "0"
        let hhmm = hour.count >= 3 ? String(repeating: "0", count: max(0, 4 - hour.count)) + hour
            : String(repeating: "0", count: max(0, 2 - hour.count)) + hour + "00"
        guard hhmm.count == 4 else { return nil }
        return localWallTime("\(date.prefix(4)).\(date.dropFirst(4).prefix(2)).\(date.suffix(2)) \(hhmm.prefix(2)):\(hhmm.suffix(2))", zone)
    }

    private static func localWallTime(_ text: String?, _ zone: TimeZone) -> Date? {
        guard let text else { return nil }
        if let at = instant(text) { return at }
        let day = text.prefix(10).replacingOccurrences(of: ".", with: "-")
        let time = text.dropFirst(11)
        guard let millis = Warnings.jsDate(.string(day + "T" + time + "Z")) else { return nil }
        let wall = Date(timeIntervalSince1970: Double(millis) / 1000)
        let candidates = Set([-86400.0, 0, 86400].map { delta in
            let offset = zone.secondsFromGMT(for: wall.addingTimeInterval(delta))
            return wall.addingTimeInterval(-Double(offset))
        }.filter { $0.addingTimeInterval(Double(zone.secondsFromGMT(for: $0))) == wall })
        return candidates.count == 1 ? candidates.first : nil
    }

    public static func instant(_ text: String?) -> Date? {
        guard let text, text.contains("T"), text.hasSuffix("Z") || text.dropFirst(10).contains("+") || text.dropFirst(10).contains("-") else { return nil }
        return Warnings.jsDate(.string(text)).map { Date(timeIntervalSince1970: Double($0) / 1000) }
    }

    private static func ms(_ date: Date) -> Double { date.timeIntervalSince1970 * 1000 }

    private static func dateKey(_ date: Date, zone: TimeZone) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }
}
