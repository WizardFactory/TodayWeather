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

    public let weather: PlaceWeather
    public let country: String?
    public let units: UnitSettings
    public let zone: TimeZone
    public let now: Date
    public let hours: [Hour]
    public let airHours: [AirHour]
    public let air: CoordinateAirForecast?
    public let pollen: CoordinatePollenForecast?
    public let warnings: [CoordinateWarnings.Warning]
    public let domesticWarning: JSONValue?
    public let policy: RegionalForecastPolicy

    public init(record: JSONObject, country: String?, units: UnitSettings, timeZoneId: String?, now: Date,
                air: CoordinateAirForecast? = nil, pollen: CoordinatePollenForecast? = nil,
                warnings: CoordinateWarnings? = nil, domesticWarning: JSONValue? = nil) {
        let weather = PlaceWeather(json: record)
        let issuerZone = ["KR": "Asia/Seoul", "FR": "Europe/Paris", "ES": "Europe/Madrid"]
        let zone = timeZoneId.flatMap(TimeZone.init(identifier:))
            ?? country.flatMap { issuerZone[$0] }.flatMap(TimeZone.init(identifier:))
            ?? .gmt
        let air = air.flatMap { now < $0.validUntil ? $0 : nil }
        let pollen = pollen.flatMap { now < $0.validUntil ? $0 : nil }
        let active = (warnings?.current(at: now).warnings ?? []).sorted {
            let a = Self.severity($0), b = Self.severity($1)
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
        let observed = Self.observedAir(weather)
        let observedValues = Self.airValues(observed)
        let grade = observed?.grade("aqi")
        let currentWithAir = RegionalWeather(
            tempC: current?.tempC, feelsLikeC: current?.feelsLikeC, uvIndex: current?.uvIndex,
            airKoreaGrade: ["airkorea", "airkorea_who"].contains(units.airUnit) ? grade : nil,
            epaAqi: ["airnow", "aqicn"].contains(units.airUnit) ? observedValues["aqi"] : nil,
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
        self.now = now
        self.air = air
        self.pollen = pollen
        self.hours = hours
        self.airHours = airHours
        self.warnings = active
        self.domesticWarning = domesticWarning
        let utc = TimeZone(secondsFromGMT: 0)!
        let pollenZone = pollen?.timeZone.flatMap(TimeZone.init(identifier:)) ?? zone
        let pollenContext = pollen.map {
            Self.pollenContext($0, local: Self.dateKey(now, zone: pollenZone), utc: Self.dateKey(now, zone: utc))
        }
        policy = ViewedCityProfile(country: country).evaluate(
            RegionalForecastInput(nowMs: Self.ms(now),
                today: day.map { TimeWindow(startMs: Self.ms($0.start), endMs: Self.ms($0.end)) },
                daylight: daylight, current: currentWithAir, hourly: hours.map(\.sample),
                airForecast: airHours.map(Self.airSample), observedAir: !observedValues.isEmpty,
                activeWarning: !active.isEmpty || domesticWarning != nil,
                dailyUvIndex: today?.num("uvIndex") ?? today?.ultrv,
                dailyLowC: today.flatMap { Self.temperature($0.num("tempMin_c"), $0.tmn, units) },
                kmaGrades: kma), pollen: pollenContext)
    }

    public var hasWarning: Bool { !warnings.isEmpty || domesticWarning != nil }
    public var hasAir: Bool { !Self.airValues(Self.observedAir(weather)).isEmpty || !airHours.isEmpty }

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

    private static func severity(_ warning: CoordinateWarnings.Warning) -> Int {
        switch (warning.payload["level"]?.stringValue ?? warning.payload["severity"]?.stringValue)?.lowercased() {
        case "red", "rouge", "rojo", "extreme": 3
        case "orange", "naranja", "severe": 2
        default: 1
        }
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
            .flatMap { [$0.effectiveAt, effectiveEnd($0)] } + current.compactMap(\.freshUntil)
        return times.filter { $0 > now }.min()
    }

    public static func observedAir(_ weather: PlaceWeather) -> AirMeasurement? {
        weather.airStations.compactMap(\.last).first { !airValues($0).isEmpty } ?? weather.currentWeather?.arpltn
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
            ("PM10", pollutants?["pm10"], "µg/m³"), ("O₃", pollutants?["o3"], "µg/m³"),
            ("NO₂", pollutants?["no2"], "µg/m³"), ("SO₂", pollutants?["so2"], "µg/m³"), ("CO", pollutants?["co"], "µg/m³")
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
        return Warnings.jsDate(.string(text.replacingOccurrences(of: ".", with: "-")
            .replacingOccurrences(of: " ", with: "T")), zone: zone).map { Date(timeIntervalSince1970: Double($0) / 1000) }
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
