import Foundation
import TWModel

/// Canonical measurements. Hourly samples have an epoch-millisecond timestamp.
public struct RegionalWeather: Codable, Equatable, Sendable {
    public let atMs: Double?
    public let tempC: Double?
    public let feelsLikeC: Double?
    public let uvIndex: Double?
    public let wbgtC: Double?
    public let windMps: Double?
    public let windGustMps: Double?
    public let windDegrees: Double?
    public let humidity: Double?
    public let airKoreaGrade: Double?
    public let epaAqi: Double?
    public let owm: Double?
    public let windBeaufort: Double?

    public init(
        atMs: Double? = nil,
        tempC: Double? = nil,
        feelsLikeC: Double? = nil,
        uvIndex: Double? = nil,
        wbgtC: Double? = nil,
        windMps: Double? = nil,
        windGustMps: Double? = nil,
        windDegrees: Double? = nil,
        humidity: Double? = nil,
        airKoreaGrade: Double? = nil,
        epaAqi: Double? = nil,
        owm: Double? = nil,
        windBeaufort: Double? = nil
    ) {
        self.atMs = atMs
        self.tempC = tempC
        self.feelsLikeC = feelsLikeC
        self.uvIndex = uvIndex
        self.wbgtC = wbgtC
        self.windMps = windMps
        self.windGustMps = windGustMps
        self.windDegrees = windDegrees
        self.humidity = humidity
        self.airKoreaGrade = airKoreaGrade
        self.epaAqi = epaAqi
        self.owm = owm
        self.windBeaufort = windBeaufort
    }
}

/// A normalized forecast row may carry pollutants without any of these indexes.
public struct RegionalAirForecast: Codable, Equatable, Sendable {
    public let atMs: Double
    public let uaqi: Double?
    public let localCode: String?
    public let localAqi: Double?
    public let airKoreaGrade: Double?
    public let epaAqi: Double?
    public let owm: Double?

    public init(
        atMs: Double,
        uaqi: Double? = nil,
        localCode: String? = nil,
        localAqi: Double? = nil,
        airKoreaGrade: Double? = nil,
        epaAqi: Double? = nil,
        owm: Double? = nil
    ) {
        self.atMs = atMs
        self.uaqi = uaqi
        self.localCode = localCode
        self.localAqi = localAqi
        self.airKoreaGrade = airKoreaGrade
        self.epaAqi = epaAqi
        self.owm = owm
    }
}

/// Canonical SI values and the viewed city’s local day bounds, before display conversion.
public struct RegionalForecastInput: Codable, Equatable, Sendable {
    public let nowMs: Double
    public let today: TimeWindow?
    public let daylight: TimeWindow?
    public let current: RegionalWeather?
    public let hourly: [RegionalWeather]?
    public let airForecast: [RegionalAirForecast]?
    public let observedAir: Bool?
    public let activeWarning: Bool?
    public let dailyUvIndex: Double?
    public let dailyLowC: Double?
    public let kmaGrades: [Double]?

    public init(
        nowMs: Double,
        today: TimeWindow? = nil,
        daylight: TimeWindow? = nil,
        current: RegionalWeather? = nil,
        hourly: [RegionalWeather]? = nil,
        airForecast: [RegionalAirForecast]? = nil,
        observedAir: Bool? = nil,
        activeWarning: Bool? = nil,
        dailyUvIndex: Double? = nil,
        dailyLowC: Double? = nil,
        kmaGrades: [Double]? = nil
    ) {
        self.nowMs = nowMs
        self.today = today
        self.daylight = daylight
        self.current = current
        self.hourly = hourly
        self.airForecast = airForecast
        self.observedAir = observedAir
        self.activeWarning = activeWarning
        self.dailyUvIndex = dailyUvIndex
        self.dailyLowC = dailyLowC
        self.kmaGrades = kmaGrades
    }
}

public struct TimeWindow: Codable, Equatable, Sendable {
    public let startMs: Double
    public let endMs: Double

    public init(startMs: Double, endMs: Double) {
        self.startMs = startMs
        self.endMs = endMs
    }
}

public struct UVWindow: Codable, Equatable, Sendable {
    public let startMs: Double
    public let endMs: Double
    public let peak: Double
}

public enum Tier1Key: String, Sendable {
    case warning, aqi, uv, pollen
    case wbgtHeat = "wbgt_heat"
    case heatFeels = "heat_feels"
    case windGust = "wind_gust"
    case nightHeat = "night_heat"
}

public enum HourlyPill: String, Sendable {
    case weather, wind, feels, airPollen
}

public enum WindKind: String, Sendable {
    case gust, sustained
}

public struct RegionalForecastPolicy: Sendable {
    public let tier1Keys: [Tier1Key]
    public let pills: [HourlyPill]
    public let windKind: WindKind?
    public let uvWindow: UVWindow?
    public let coordinatePollen: RegionalPollen?
    public let kmaGrades: [Double]
}

public enum RegionalPolicy {
    public static let managedRegions = ["KR", "JP", "US", "DE", "GB", "CA", "AU", "FR", "BR", "ES", "MX", "CH", "AT", "BE", "IE", "NZ", "PT", "AR", "CL", "CO", "UY"]
    private static let portals = [
        "KR": "https://www.weather.go.kr/w/weather/warning.do",
        "JP": "https://www.jma.go.jp/bosai/warning/",
        "US": "https://www.weather.gov/alerts",
        "DE": "https://www.wettergefahren.de/",
        "GB": "https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings",
        "CA": "https://weather.gc.ca/?layers=alert",
        "AU": "https://www.bom.gov.au/weather-and-climate/warnings-and-alerts",
        "FR": "https://vigilance.meteofrance.fr/fr",
        "BR": "https://avisos.inmet.gov.br/",
        "ES": "https://www.aemet.es/en/eltiempo/prediccion/avisos",
        "MX": "https://smn.conagua.gob.mx/es/",
        "CH": "https://www.meteoswiss.admin.ch/services-and-publications/applications/hazards.html",
        "AT": "https://warnungen.zamg.at/",
        "BE": "https://www.meteo.be/en/belgium",
        "IE": "https://www.met.ie/warnings/today",
        "NZ": "https://www.metservice.com/warnings/home",
        "PT": "https://www.ipma.pt/en/otempo/prev-sam/",
        "AR": "https://www.smn.gob.ar/alertas",
        "CL": "https://www.meteochile.gob.cl/PortalDMC-web/index.xhtml",
        "CO": "https://www.ideam.gov.co/web/pronosticos-y-alertas",
        "UY": "https://www.inumet.gub.uy/alerta",
    ]

    private static let profiles: [String: [Tier1Key]] = [
        "KR": [.warning, .aqi, .windGust, .uv, .heatFeels, .pollen],
        "JP": [.warning, .pollen, .wbgtHeat, .uv, .windGust, .aqi, .heatFeels],
        "US": [.warning, .heatFeels, .uv, .aqi, .windGust, .pollen, .nightHeat],
        "DE": [.warning, .pollen, .windGust, .aqi, .uv, .heatFeels, .nightHeat],
        "GB": [.warning, .windGust, .pollen, .uv, .aqi, .heatFeels],
        "CA": [.warning, .heatFeels, .aqi, .windGust, .uv, .pollen],
        "AU": [.warning, .uv, .windGust, .heatFeels, .pollen, .aqi],
        "FR": [.warning, .nightHeat, .heatFeels, .aqi, .windGust, .pollen, .uv],
        "BR": [.warning, .heatFeels, .uv, .aqi, .windGust, .pollen],
        "ES": [.warning, .nightHeat, .heatFeels, .uv, .aqi, .windGust, .pollen],
        "MX": [.warning, .aqi, .uv, .heatFeels, .windGust, .pollen],
        "CH": [.warning, .pollen, .windGust, .uv, .heatFeels, .aqi],
        "AT": [.warning, .windGust, .pollen, .heatFeels, .uv, .aqi],
        "BE": [.warning, .pollen, .windGust, .aqi, .uv, .heatFeels],
        "IE": [.warning, .windGust, .pollen, .uv, .aqi, .heatFeels],
        "NZ": [.warning, .uv, .windGust, .heatFeels, .pollen, .aqi],
        "PT": [.warning, .windGust, .uv, .heatFeels, .aqi, .pollen],
        "AR": [.warning, .windGust, .heatFeels, .uv, .aqi, .pollen],
        "CL": [.warning, .aqi, .uv, .windGust, .heatFeels, .pollen],
        "CO": [.warning, .heatFeels, .uv, .windGust, .aqi],
        "UY": [.warning, .windGust, .heatFeels, .uv, .aqi],
        "DEFAULT": [.warning, .heatFeels, .windGust, .uv, .aqi, .pollen, .nightHeat],
    ]

    public static func officialWarningPortal(_ country: String?) -> String? {
        country.flatMap { portals[$0] }
    }

    public static func nullschoolUrl(lat: Double?, lon: Double?) -> String {
        let root = "https://earth.nullschool.net/"
        guard let lat, let lon, (-90...90).contains(lat), (-180...180).contains(lon) else { return root }
        return root + "#current/wind/surface/level/orthographic=\(Js.toFixed(lon, 2)),\(Js.toFixed(lat, 2)),3000"
    }

    fileprivate static func priority(_ country: String?) -> [Tier1Key] {
        profiles[country ?? "DEFAULT"] ?? profiles["DEFAULT"]!
    }
}

public struct ViewedCityProfile: Sendable {
    public let country: String?
    public let priority: [Tier1Key]

    public init(country: String?) {
        self.country = country
        priority = RegionalPolicy.priority(country)
    }

    public func evaluate(_ input: RegionalForecastInput, pollen context: PollenContext? = nil) -> RegionalForecastPolicy {
        let hourly = input.hourly ?? []
        let air = input.airForecast ?? []
        func inHours(_ timestamp: Double?, _ hours: Double) -> Bool {
            inRange(timestamp, input.nowMs, input.nowMs + hours * hourMs)
        }
        let next24 = hourly.filter { inHours($0.atMs, 24) }
        let coordinatePollen = RegionalPolicy.validateCoordinatePollen(country: country, nowMs: input.nowMs, context: context)
        let pollenEntries = coordinatePollen.map { $0.plants + $0.types } ?? []
        let grades = country == "KR" ? (input.kmaGrades ?? []).filter { integerInRange($0, 0, 3) } : []
        let lowUV = ["AU", "NZ", "CL"].contains(country ?? "")
        let uvWindow = lowUV ? uvProtectionWindow(hourly, nowMs: input.nowMs, daylight: input.daylight) : nil
        let windKind = windTrigger(next24)
        let todayHourlyUV = input.today.map { today in hourly.contains { row in
            guard let at = row.atMs else { return false }
            return at >= today.startMs && at < today.endMs && inRange(row.uvIndex, 6)
        } } ?? false

        let triggers: [Tier1Key: Bool] = [
            .warning: input.activeWarning == true,
            .aqi: (input.current.map { aqiElevated($0.airKoreaGrade, $0.epaAqi, $0.owm) } ?? false) || air.contains { row in
                (inHours(row.atMs, 24) && (aqiElevated(row.airKoreaGrade, row.epaAqi, row.owm) ||
                    ((row.localCode == "usa_epa" || row.localCode == "usa_epa_nowcast") && inRange(row.localAqi, 101)))) ||
                    (inHours(row.atMs, 12) && inRange(row.uaqi, 0, 39))
            },
            .wbgtHeat: next24.contains { inRange($0.wbgtC, 25) },
            .heatFeels: (input.current.map(thermalDelta) ?? false) ||
                next24.contains { inHours($0.atMs, 12) && thermalDelta($0) },
            .uv: lowUV ? uvWindow != nil : inRange(input.current?.uvIndex, 6) || inRange(input.dailyUvIndex, 6) || todayHourlyUV,
            .windGust: windKind != nil,
            .pollen: grades.contains { $0 >= 2 } || pollenEntries.contains {
                coordinatePollen?.source == "cams_europe" ? inRange($0.concentration, 10) : inRange($0.index, 3, 5)
            },
            .nightHeat: inRange(input.dailyLowC, 20),
        ]
        let keys = Array(priority.filter { triggers[$0] == true }.prefix(2))
        var pills: [HourlyPill] = [.weather]
        if hourly.contains(where: {
            inRange($0.windMps, 0) || integerInRange($0.windBeaufort, 0, 12) || inRange($0.windGustMps, 0) || inRange($0.windDegrees, 0, 360)
        }) { pills.append(.wind) }
        if hourly.contains(where: {
            inRange($0.feelsLikeC, -273.15) || inRange($0.wbgtC, -273.15) ||
                inRange($0.humidity, 0, 100) || inRange($0.uvIndex, 0)
        }) { pills.append(.feels) }
        if input.observedAir == true || !air.isEmpty || coordinatePollen != nil || !grades.isEmpty { pills.append(.airPollen) }
        return RegionalForecastPolicy(tier1Keys: keys, pills: pills,
                                      windKind: keys.contains(.windGust) ? windKind : nil,
                                      uvWindow: keys.contains(.uv) ? uvWindow : nil,
                                      coordinatePollen: coordinatePollen, kmaGrades: grades)
    }
}

private let hourMs = 3_600_000.0

private func inRange(_ value: Double?, _ min: Double, _ max: Double = .infinity) -> Bool {
    guard let value else { return false }
    return value.isFinite && value >= min && value <= max
}

private func integerInRange(_ value: Double?, _ min: Double, _ max: Double) -> Bool {
    guard let value else { return false }
    return inRange(value, min, max) && value.rounded(.towardZero) == value
}

private func aqiElevated(_ airKoreaGrade: Double?, _ epaAqi: Double?, _ owm: Double?) -> Bool {
    integerInRange(airKoreaGrade, 3, 4) || inRange(epaAqi, 101) || integerInRange(owm, 4, 5)
}

private func thermalDelta(_ sample: RegionalWeather) -> Bool {
    guard let temp = sample.tempC, let feels = sample.feelsLikeC, inRange(temp, -273.15), inRange(feels, -273.15)
    else { return false }
    return abs(feels - temp) >= 3
}

private func windTrigger(_ hourly: [RegionalWeather]) -> WindKind? {
    if hourly.contains(where: { inRange($0.windGustMps, 10.8) }) { return .gust }
    // KMA's legacy response can carry only the Beaufort category. Force 6 starts at 10.8 m/s.
    return hourly.contains {
        !inRange($0.windGustMps, 0) && (inRange($0.windMps, 10.8) ||
            ($0.windMps == nil && integerInRange($0.windBeaufort, 6, 12)))
    } ? .sustained : nil
}

/// UV samples cover one hour. Select the first remaining contiguous ≥3 daylight window.
private func uvProtectionWindow(_ hourly: [RegionalWeather], nowMs: Double, daylight: TimeWindow?) -> UVWindow? {
    guard let daylight else { return nil }
    let samples: [(at: Double, uv: Double)] = hourly.compactMap {
        guard let at = $0.atMs, at.isFinite, let uv = $0.uvIndex, inRange(uv, 3) else { return nil }
        return (at, uv)
    }.sorted { $0.at < $1.at }
    var window: UVWindow?
    for (at, uv) in samples {
        let start = max(at, daylight.startMs, nowMs)
        let end = min(at + hourMs, daylight.endMs)
        guard start < end else { continue }
        if let window, start > window.endMs { break }
        window = UVWindow(startMs: window?.startMs ?? start, endMs: end, peak: max(window?.peak ?? 0, uv))
    }
    return window
}

public struct PollenContext: Sendable {
    public let available: Bool
    public let payload: JSONValue?
    public let todayLocal: String
    public let todayUtc: String

    public init(available: Bool, payload: JSONValue?, todayLocal: String, todayUtc: String) {
        self.available = available
        self.payload = payload
        self.todayLocal = todayLocal
        self.todayUtc = todayUtc
    }
}

public struct RegionalPollenEntry: Codable, Equatable, Sendable {
    public let code: String
    public let index: Double?
    public let inSeason: Bool?
    public let concentration: Double?
}

public struct RegionalPollen: Codable, Equatable, Sendable {
    public let source: String
    public let dateBasis: String
    public let date: String
    public let attribution: String
    public let plants: [RegionalPollenEntry]
    public let types: [RegionalPollenEntry]
    public let unit: String?
    public let aggregation: String?
    public let timeZone: String?
    public let referenceTime: String?
    public let hours: Int?
}

extension RegionalPolicy {
    /// Returns only the matching day, with the original provider's metrics and attribution.
    public static func validateCoordinatePollen(country: String?, nowMs: Double, context: PollenContext?) -> RegionalPollen? {
        guard let context, context.available, let raw = context.payload, raw["available"]?.boolValue != false,
              let country, managedRegions.contains(country), country != "CO", country != "UY",
              raw["region"]?.stringValue == country,
              let source = raw["source"]?.stringValue, source == "google" || source == "cams_europe",
              let attribution = nonblank(raw["attribution"]),
              let retrievedAt = parseTime(raw["retrievedAt"]?.stringValue),
              (-60_000..<86_400_000).contains(nowMs - retrievedAt)
        else { return nil }
        let cams = source == "cams_europe"
        let unit = cams ? raw["unit"]?.stringValue : nil
        let aggregation = cams ? raw["aggregation"]?.stringValue : nil
        let timeZone = cams ? nonblank(raw["timeZone"]) : nil
        let referenceTime = cams ? raw["referenceTime"]?.stringValue : nil
        if cams && (unit != "grains/m3" || aggregation != "daily-max" || timeZone == nil || parseTime(referenceTime) == nil) { return nil }

        let date = cams ? context.todayLocal : context.todayUtc
        guard matches(date, #"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\z"#) else { return nil }
        for day in raw["days"]?.arrayValue ?? [] {
            let hours = day["hours"]?.numberValue?.double
            guard day[cams ? "dateLocal" : "dateUtc"]?.stringValue == date,
                  !cams || integerInRange(hours, 23, 25) else { continue }
            let plants = pollenEntries(day["plants"], cams: cams)
            let types = pollenEntries(day["types"], cams: cams)
            guard !plants.isEmpty || !types.isEmpty else { continue }
            return RegionalPollen(source: source, dateBasis: cams ? "local" : "utc", date: date,
                                  attribution: attribution, plants: plants, types: types,
                                  unit: unit, aggregation: aggregation, timeZone: timeZone, referenceTime: referenceTime,
                                  hours: cams ? hours.map(Int.init) : nil)
        }
        return nil
    }

    private static func pollenEntries(_ value: JSONValue?, cams: Bool) -> [RegionalPollenEntry] {
        (value?.arrayValue ?? []).compactMap { row in
            guard let code = row["code"]?.stringValue, matches(code, #"\A[A-Z][A-Z0-9_]{0,63}\z"#) else { return nil }
            if cams {
                guard let concentration = row["concentration"]?.numberValue?.double, inRange(concentration, 0) else { return nil }
                return RegionalPollenEntry(code: code, index: nil, inSeason: nil, concentration: concentration)
            }
            let candidate = row["index"]?.numberValue?.double
            let index = integerInRange(candidate, 0, 5) ? candidate : nil
            let inSeason = row["inSeason"]?.boolValue
            guard index != nil || inSeason != nil else { return nil }
            return RegionalPollenEntry(code: code, index: index, inSeason: inSeason, concentration: nil)
        }
    }

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) != nil
    }

    private static func nonblank(_ value: JSONValue?) -> String? {
        guard let text = value?.stringValue, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }

    private static func parseTime(_ text: String?) -> Double? {
        guard let text, matches(text, #"\A[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{3})?Z\z"#)
        else { return nil }
        let canonical = text.count == 20 ? String(text.dropLast()) + ".000Z" : text
        let parser = ISO8601DateFormatter()
        parser.formatOptions.insert(.withFractionalSeconds)
        guard let date = parser.date(from: canonical), parser.string(from: date) == canonical else { return nil }
        return (date.timeIntervalSince1970 * 1000).rounded()
    }
}
