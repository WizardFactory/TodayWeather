import CryptoKit
import Foundation
import Observation
import os
import TWDomain
import TWModel
import TWStorage

/// A GET with request headers that gives the body of a successful response; an error status throws (`URLSessionGet`
/// throws `StatusError`, as Angular's `$http` rejects with the status in `err.code`).
public protocol WeatherHTTP: Sendable {
    func get(_ url: URL, headers: [String: String]) async throws -> Data
}

extension URLSessionGet: WeatherHTTP {
    static func request(for url: URL, headers: [String: String]) -> URLRequest {
        let control = headers.first { $0.key.caseInsensitiveCompare("Cache-Control") == .orderedSame }?.value ?? ""
        let bypass = control.split(separator: ",").contains { directive in
            let name = directive.prefix { $0 != "=" }.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return name == "no-cache" || name == "no-store"
        }
        let policy: URLRequest.CachePolicy = bypass ? .reloadIgnoringLocalCacheData : .useProtocolCachePolicy
        var request = URLRequest(url: url, cachePolicy: policy)
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        return request
    }

    public func get(_ url: URL, headers: [String: String]) async throws -> Data {
        let (data, response) = try await session.data(for: Self.request(for: url, headers: headers))
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw StatusError(status: http.statusCode)
        }
        return data
    }
}

/// A place's weather fields as `updateCity` keeps them (`currentWeather`, `timeChart`, `dayChart`, …) and when they came.
public struct WeatherEntry: Sendable, Equatable {
    public let weather: JSONObject
    public let loadedAt: Date
    public let summaryRequest: String?
    public let requestLanguage: String?
    public let coordinateAirForecastAvailable: Bool
    public let coordinatePollenForecastAvailable: Bool
    public let timeZoneId: String?
    public let viewedCountry: String?
    public let viewedLocation: Location?
    public let isLive: Bool
    public let selectionEvidence: ForecastWireEvidence?
    public let preciseHours: [JSONValue]

    public init(weather: JSONObject, loadedAt: Date, coordinateAirForecastAvailable: Bool = false,
                coordinatePollenForecastAvailable: Bool = false, timeZoneId: String? = nil,
                summaryRequest: String? = nil, viewedCountry: String? = nil, viewedLocation: Location? = nil,
                isLive: Bool = false, requestLanguage: String? = nil, selectionEvidence: ForecastWireEvidence? = nil,
                preciseHours: [JSONValue] = []) {
        self.summaryRequest = summaryRequest
        self.requestLanguage = requestLanguage
        self.weather = weather
        self.loadedAt = loadedAt
        self.coordinateAirForecastAvailable = coordinateAirForecastAvailable
        self.coordinatePollenForecastAvailable = coordinatePollenForecastAvailable
        self.timeZoneId = timeZoneId
        self.viewedCountry = viewedCountry
        self.viewedLocation = viewedLocation
        self.isLive = isLive
        self.selectionEvidence = selectionEvidence
        self.preciseHours = preciseHours
    }
}

/// A short-lived response that is never written to the place weather cache.
public struct CoordinateAirForecast: Sendable {
    public let source: String
    public let attribution: String
    public let validUntil: Date
    public let timeZoneId: String?
    public let rows: [JSONValue]
    /// Retains original timestamps and the predecessor row for selection.
    public internal(set) var selectionPayload: JSONValue?
}

/// Optional pollen forecast rows (`google` UTC dates or `cams_europe` local civil dates).
public struct CoordinatePollenForecast: Sendable {
    public let source: String
    public let attribution: String
    public let region: String
    public let days: [JSONValue]
    public let validUntil: Date
    public let timeZone: String?
    public let unit: String?
    public let aggregation: String?
    public let referenceTime: String?
    public let selectionPayload: JSONValue?

    public init(source: String = "google", attribution: String, region: String, days: [JSONValue], validUntil: Date,
                timeZone: String? = nil, unit: String? = nil, aggregation: String? = nil, referenceTime: String? = nil,
                selectionPayload: JSONValue? = nil) {
        self.source = source
        self.attribution = attribution
        self.region = region
        self.days = days
        self.validUntil = validUntil
        self.timeZone = timeZone
        self.unit = unit
        self.aggregation = aggregation
        self.referenceTime = referenceTime
        self.selectionPayload = selectionPayload
    }
}

public enum LoadResult: Sendable {
    /// The response applied to the place that requested it; `place` carries what the response changed in it.
    case loaded(key: String, entry: WeatherEntry, place: Place)
    /// Loaded less than ten minutes ago in this process (`canLoadCity`), or disabled.
    case skipped
    /// A later request for the same place was sent; its answer counts.
    case superseded
    /// No weather: the place has neither coordinates nor address (`invalid_input`), the request failed (`network`:
    /// an error status, a timeout, no connection), or the body did not parse or convert (`unconvertible`: JSON that
    /// `convertWeatherData` could not convert).
    case failed(network: Bool, unconvertible: Bool)
}

/// The weather of the saved places (#2957): the request of `getWeatherByGeoInfo`, the response conversion and the city
/// updates of `WeatherInfo`. A response applies to the place that requested it, whichever place is selected when it
/// arrives (V09, the A01 fix decided in AN-06): entries are keyed by the place (`key`), and only the latest request of
/// a key applies; an answer to an older request, a failure included, is `superseded`. The rest is the Cordova
/// behavior: fields a response leaves out keep their old value (A02), the ten-minute gate lives in memory only, and a
/// failure keeps what was there. Entries are cached in `cacheDirectory`, as the Cordova app kept the weather with the
/// city, so a cold start shows them while it loads. Port of the Android `WeatherRepository`.
///
/// Without a server (`baseURL` nil: the private build input `TW_SERVER_URL` is not set) nothing is requested and every
/// load fails like a request that found no server.
@MainActor
@Observable
public final class WeatherRepository {
    /// `canLoadCity`'s ten minutes.
    public nonisolated static let gate = Duration.seconds(600)

    /// The weather fields `updateCity` replaces, each only when the response's value is truthy (A02).
    public nonisolated static let weatherFields = ["currentWeather", "timeTable", "timeChart", "dayTable", "dayChart", "source",
                                       "airInfo", "airInfoList"]

    @ObservationIgnored private let baseURL: String?
    @ObservationIgnored private let cacheDirectory: URL?
    @ObservationIgnored private let http: any WeatherHTTP
    @ObservationIgnored private let clock: any AppClock
    @ObservationIgnored private let telemetry: WeatherTelemetry?
    @ObservationIgnored private var loadTimes: [String: Date] = [:]
    @ObservationIgnored private var latestRequest: [String: Int] = [:]
    @ObservationIgnored private var requests = 0

    /// Observes a successful load with its actual request, so a consumer can distinguish units and location.
    @ObservationIgnored public var onLoaded: ((WeatherEntry, Place, URL) -> Void)?

    /// Entries by place key, as loaded or read from the cache in this process.
    public private(set) var weather: [String: WeatherEntry] = [:]
    /// Keys of the places with a request in flight (the title's spinner).
    public private(set) var loading: Set<String> = []

    public init(baseURL: String?, cacheDirectory: URL?, http: any WeatherHTTP = URLSessionGet(),
                clock: any AppClock = SystemClock(), telemetry: WeatherTelemetry? = nil) {
        self.baseURL = baseURL.flatMap { $0.isEmpty ? nil : $0 }
        self.cacheDirectory = cacheDirectory
        self.http = http
        self.clock = clock
        self.telemetry = telemetry
    }

    /// `canLoadCity`: a disabled place never; otherwise not loaded in this process, or more than ten minutes ago.
    public func canLoad(_ place: Place) -> Bool {
        if place.disable { return false }
        let key = Self.key(place)
        guard let loaded = loadTimes[key] else { return true }
        let now = clock.now
        if now.timeIntervalSince(loaded) > 600 { return true }
        guard weather[key]?.summaryRequest != nil else { return false }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Seoul")!
        return !calendar.isDate(loaded, inSameDayAs: now)
    }

    /// `reloadCity`: the next gated load of `place` runs.
    public func invalidate(_ place: Place) { loadTimes[Self.key(place)] = nil }

    /// Every place's next gated load runs (a unit or setting change resets `loadTime` of every city).
    public func invalidateAll() { loadTimes.removeAll() }

    public enum PresentationLoad: Equatable, Sendable {
        case undecided, running, published, failed, noAttempt
    }

    private struct PresentationRequest: Hashable {
        let key: String
        let location: Location?
        let units: UnitSettings
        let language: String

        init(_ place: Place, _ units: UnitSettings, _ language: String) {
            self.key = WeatherRepository.key(place)
            self.location = place.location
            self.units = units
            self.language = language
        }
    }

    private var settledPresentation: [PresentationRequest: PresentationLoad] = [:]
    private var pendingPresentation: [PresentationRequest: Int] = [:]

    public func presentationLoad(_ place: Place, units: UnitSettings, language: String) -> PresentationLoad {
        let target = PresentationRequest(place, units, language)
        let settled = settledPresentation[target]
        if settled == .failed { return .failed }
        if pendingPresentation[target] != nil { return .running }
        return settled ?? .undecided
    }

    func noPresentationAttempt(_ place: Place, units: UnitSettings, language: String) {
        let target = PresentationRequest(place, units, language)
        if settledPresentation[target] == nil && pendingPresentation[target] == nil {
            settledPresentation[target] = .noAttempt
        }
    }

    /// The weather `place` has: from this process, else from the cache.
    public func cached(_ place: Place) -> WeatherEntry? {
        let key = Self.key(place)
        if let entry = weather[key] { return entry }
        guard let entry = readCache(key) else { return nil }
        weather[key] = entry
        return entry
    }

    /// The current-position cache key is stable across moves. Regional data also needs the point to match.
    public func regionalEntry(_ place: Place) -> WeatherEntry? {
        guard let entry = cached(place), !place.currentPosition || entry.viewedLocation == place.location else { return nil }
        return entry
    }

    /// Loads `place` unless the gate stops it (`force` bypasses the gate, as a manual refresh, the retry button and the timer
    /// do, after `reloadCity`). `acceptLanguage` is the WebView's header (`ShellLocale.acceptLanguage`).
    public func load(_ place: Place, units: UnitSettings, acceptLanguage: String, force: Bool) async -> LoadResult {
        if place.disable || (!force && !canLoad(place)) {
            noPresentationAttempt(place, units: units, language: acceptLanguage)
            return .skipped
        }
        let target = PresentationRequest(place, units, acceptLanguage)
        let started = clock.now
        let location = place.location
        guard let text = WeatherRequests.url(base: baseURL ?? "", lat: location?.lat, long: location?.long,
                                             address: place.address, units: UnitSettings.keys.map { ($0, units.value($0)) })
        else {
            fetched("invalid_input", since: started)
            settledPresentation[target] = .failed
            return .failed(network: false, unconvertible: false)
        }
        let key = Self.key(place)
        requests += 1
        let request = requests
        latestRequest[key] = request
        pendingPresentation[target] = request
        defer {
            if pendingPresentation[target] == request {
                pendingPresentation[target] = nil
                if settledPresentation[target] == nil { settledPresentation[target] = .noAttempt }
            }
        }
        loading.insert(key)
        // The route is public; the place's coordinates or address are the user's and stay private in the log.
        let route = text.contains("/coord/") ? "coord" : text.contains("/kma/addr") ? "kma-addr" : "addr"
        Self.log.info("weather request \(request, privacy: .public) \(route, privacy: .public) \(text, privacy: .private)")
        let http = self.http, clock = self.clock
        let url = baseURL == nil ? nil : WeatherRequests.requestURL(text)
        let headers = ["Accept-Language": acceptLanguage]
        // `_getHttp`: the attempts of `_retryGetHttp`; then `$http`'s JSON parsing and `convertWeatherData`, off the
        // main actor.
        let outcome: Outcome = await Task.detached {
            guard let url else { return .network }
            let body = await firstSettled(attempts: WeatherRequests.attempts, gap: WeatherRequests.attemptGap,
                                          timeout: WeatherRequests.timeout, clock: clock) {
                try await http.get(url, headers: headers)
            }
            guard case .success(let data) = body else { return .network }
            // `$http` parses the body as `JSON.parse` does (the server answers with a JSON content type) and rejects it
            // when it cannot.
            guard let json = try? JSONValue.parse(data) else { return .network }
            guard let converted = try? WeatherConverter.convert(json) else { return .unconvertible }
            return .converted(converted, json["airForecastAvailable"]?.boolValue == true,
                              json["pollenForecastAvailable"]?.boolValue == true,
                              json["timezone"]?["timezoneId"]?.stringValue, json)
        }.value
        if latestRequest[key] == request { loading.remove(key) }
        // `getWeatherByGeoInfo` reports each request once `$http` settled: a body parsed as JSON is a success, also
        // when `convertWeatherData` later cannot convert it.
        fetched(outcome.isNetwork ? "network_error" : "success", since: started)
        Self.log.info("weather response \(request, privacy: .public) \(String(describing: outcome.label), privacy: .public)")
        // An answer to a request a later one replaced counts for nothing, a failure included.
        guard latestRequest[key] == request, !Task.isCancelled else { return .superseded }
        switch outcome {
        case .network:
            settledPresentation[target] = .failed
            return .failed(network: true, unconvertible: false)
        case .unconvertible:
            settledPresentation[target] = .failed
            return .failed(network: false, unconvertible: true)
        case .converted(let city, let airForecastAvailable, let pollenForecastAvailable, let timeZoneId, let raw):
            // Stored at once on the main actor, so a slower answer of an older request cannot follow a newer one.
            let updated = Self.updatePlace(place, city)
            let country = city["country"]?.stringValue ?? (city["source"]?.stringValue == "KMA" ? "KR" : place.country)
            let marked = country == "KR" && city["source"]?.stringValue == "KMA"
                && city["currentWeather"]?.objectValue.map(hasRequestSummary) == true
            // The current-position slot survives a move. Omitted fields of the next city must not inherit its air or forecast.
            let cachedEntry = place.currentPosition ? regionalEntry(updated) : cached(place)
            let previous = cachedEntry?.requestLanguage == acceptLanguage ? cachedEntry?.weather : nil
            let entry = WeatherEntry(weather: Self.merge(previous, city), loadedAt: clock.now,
                                     coordinateAirForecastAvailable: airForecastAvailable,
                                     coordinatePollenForecastAvailable: pollenForecastAvailable, timeZoneId: timeZoneId,
                                     // The session saves the response's normalized location for subsequent cache reads.
                                     summaryRequest: marked ? Self.summaryRequest(updated, units, acceptLanguage) : nil,
                                     viewedCountry: country, viewedLocation: updated.location, isLive: true, requestLanguage: acceptLanguage,
                                     selectionEvidence: ForecastWireEvidence(raw: raw, generation: String(request),
                                                                            placeId: Self.key(updated), airUnit: units.airUnit,
                                                                            language: acceptLanguage, version: TWModel.apiVersion),
                                     preciseHours: country == "KR" ? raw["shortest"]?.arrayValue ?? [] : [])
            let newKey = Self.key(updated)
            settledPresentation[target] = .published
            settledPresentation[PresentationRequest(updated, units, acceptLanguage)] = .published
            loadTimes[key] = entry.loadedAt
            // A place that gets its coordinates from the response is found under its new key from now on.
            if newKey != key { loadTimes[newKey] = entry.loadedAt }
            weather[key] = entry
            weather[newKey] = entry
            writeCache(key, entry)
            if newKey != key { writeCache(newKey, entry) }
            if let url { onLoaded?(entry, updated, url) }
            return .loaded(key: key, entry: entry, place: updated)
        }
    }

    /// Fetch for the viewed live place only when server1 advertises support.
    public func coordinateAirForecast(_ entry: WeatherEntry, place: Place, acceptLanguage: String) async -> CoordinateAirForecast? {
        guard entry.coordinateAirForecastAvailable,
              let json = await readCoordinateForecast(place, "air-forecast", acceptLanguage),
              let source = json["source"]?.stringValue, source == "google" || source == "openweather",
              let attribution = json["attribution"]?.stringValue, !attribution.isEmpty
        else { return nil }
        let parser = forecastTimeParser()
        let now = clock.now
        guard let retrieved = json["retrievedAt"]?.stringValue.flatMap(parser.date(from:)),
              (-60..<3600).contains(now.timeIntervalSince(retrieved)),
              let items = json["rows"]?.arrayValue
        else { return nil }
        let rows = items.filter { ($0["at"]?.stringValue.flatMap(parser.date(from:)) ?? .distantPast) > now }
        guard !rows.isEmpty else { return nil }
        return CoordinateAirForecast(source: source, attribution: attribution, validUntil: retrieved.addingTimeInterval(3600),
                                     timeZoneId: entry.timeZoneId, rows: rows, selectionPayload: json)
    }

    public func coordinatePollenForecast(_ entry: WeatherEntry, place: Place, acceptLanguage: String) async -> CoordinatePollenForecast? {
        guard entry.coordinatePollenForecastAvailable,
              let json = await readCoordinateForecast(place, "pollen-forecast", acceptLanguage),
              let source = json["source"]?.stringValue,
              let attribution = json["attribution"]?.stringValue, !attribution.isEmpty,
              let region = json["region"]?.stringValue, region.range(of: "^[A-Z]{2}$", options: .regularExpression) != nil,
              let days = json["days"]?.arrayValue, !days.isEmpty
        else { return nil }
        let parser = forecastTimeParser()
        guard let retrieved = json["retrievedAt"]?.stringValue.flatMap(parser.date(from:)),
              (-60..<86400).contains(clock.now.timeIntervalSince(retrieved))
        else { return nil }
        if source == "google" {
            guard days.allSatisfy({
                $0["dateUtc"]?.stringValue?.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil
            }) else { return nil }
            return CoordinatePollenForecast(source: source, attribution: attribution, region: region, days: days,
                                          validUntil: retrieved.addingTimeInterval(86400), selectionPayload: json)
        }
        if source == "cams_europe" {
            let basicParser = ISO8601DateFormatter()
            guard let timeZone = json["timeZone"]?.stringValue,
                  !timeZone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  let unit = json["unit"]?.stringValue, unit == "grains/m3",
                  let aggregation = json["aggregation"]?.stringValue, aggregation == "daily-max",
                  let referenceTime = json["referenceTime"]?.stringValue,
                  (parser.date(from: referenceTime) ?? basicParser.date(from: referenceTime)) != nil,
                  days.allSatisfy({
                      guard let d = $0["dateLocal"]?.stringValue,
                            d.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil,
                            let h = $0["hours"]?.numberValue, h.isInteger,
                            let hours = Int(exactly: h.double), (23...25).contains(hours)
                      else { return false }
                      return true
                  })
            else { return nil }
            return CoordinatePollenForecast(source: source, attribution: attribution, region: region, days: days,
                                          validUntil: retrieved.addingTimeInterval(86400),
                                          timeZone: timeZone, unit: unit, aggregation: aggregation, referenceTime: referenceTime,
                                          selectionPayload: json)
        }
        return nil
    }

    /// Official warnings follow the place being viewed. The place weather cache does not own this response.
    public func coordinateWarnings(place: Place, acceptLanguage: String, includeUpcoming: Bool = false,
                                   units: UnitSettings? = nil) async -> CoordinateWarnings? {
        guard let point = place.location,
              let json = await readCoordinateForecast(place, "warnings", acceptLanguage, timeout: .seconds(8), units: units),
              !Task.isCancelled
        else { return nil }
        let response = CoordinateWarnings.decode(json, lat: point.lat, lon: point.long, parser: forecastTimeParser())
        return includeUpcoming ? response : response?.current(at: clock.now)
    }

    private func readCoordinateForecast(_ place: Place, _ product: String, _ acceptLanguage: String,
                                        timeout: Duration = .milliseconds(2500), units: UnitSettings? = nil) async -> JSONValue? {
        guard let baseURL, let location = place.location,
              let url = WeatherRequests.coordinateForecastURL(base: baseURL, lat: location.lat, long: location.long, product: product,
                                                              warningUnits: units?.warningQueryUnits ?? [])
        else { return nil }
        let http = self.http, clock = self.clock
        let response = await firstSettled(attempts: 1, gap: .zero, timeout: timeout, clock: clock) {
            try await http.get(url, headers: ["Accept-Language": acceptLanguage, "Cache-Control": "no-store"])
        }
        guard case .success(let data) = response else { return nil }
        return try? JSONValue.parse(data)
    }

    private func forecastTimeParser() -> ISO8601DateFormatter {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return parser
    }

    /// `Monetization.track('weather_fetch', …)` with the time since `started` on the clock.
    private func fetched(_ outcome: String, since started: Date) {
        telemetry?("weather_fetch", ["outcome": .text(outcome),
                                     "duration_ms": .number((clock.now.timeIntervalSince(started) * 1000).rounded())])
    }

    private enum Outcome: Sendable {
        case network, unconvertible
        case converted(JSONObject, Bool, Bool, String?, JSONValue)

        var isNetwork: Bool { if case .network = self { true } else { false } }

        var label: String {
            switch self {
            case .network: "failed"
            case .unconvertible: "unconvertible"
            case .converted: "loaded"
            }
        }
    }

    private nonisolated static let log = Logger(subsystem: "net.wizardfactory.todayweather", category: "weather")

    /// Which place a request and its entry belong to: the current position, else its coordinates when the request uses
    /// them (`WeatherRequests.usesCoordinates`), else its address, so places with different requests never share a key.
    public nonisolated static func key(_ place: Place) -> String {
        if place.currentPosition { return "current" }
        if let location = place.location, WeatherRequests.usesCoordinates(lat: location.lat, address: place.address) {
            return "coord:\(Js.numberToString(location.lat)),\(Js.numberToString(location.long))"
        }
        return "addr:\(place.address ?? "")"
    }

    // Binds request-scoped prose to the selected coordinates/address, language and units, including offline reads.
    public nonisolated static func summaryRequest(_ place: Place, _ units: UnitSettings, _ language: String) -> String? {
        WeatherRequests.url(base: "", lat: place.location?.lat, long: place.location?.long, address: place.address,
                            units: UnitSettings.keys.map { ($0, units.value($0)) }).map { $0 + "\n" + language }
    }

    /// `updateCity`'s weather fields: the previous ones, replaced by the converted response's truthy values.
    public nonisolated static func merge(_ previous: JSONObject?, _ converted: JSONObject) -> JSONObject {
        var fields = JSONObject()
        for (k, v) in previous ?? JSONObject() where weatherFields.contains(k) { fields[k] = v }
        for field in weatherFields {
            if let v = converted[field], Js.truthy(v) { fields[field] = v }
        }
        fields["hourlyDetails"] = converted["hourlyDetails"]
        if !Js.truthy(converted["currentWeather"]), let current = fields["currentWeather"]?.objectValue,
           hasRequestSummary(current) {
            fields["currentWeather"] = .object(withoutRequestSummary(current))
        }
        return fields
    }

    /// `updateCity`'s place fields: the current position takes the response's name, country, address and location; a
    /// saved place without a usable location takes the response's (old saved cities, #1971).
    public nonisolated static func updatePlace(_ place: Place, _ converted: JSONObject) -> Place {
        let location = converted["location"].flatMap { Js.truthy($0) ? Self.location($0) : nil }
        var updated = place
        if place.currentPosition {
            updated.name = text(converted["name"]) ?? place.name
            updated.country = text(converted["country"]) ?? place.country
            updated.address = text(converted["address"]) ?? place.address
            updated.location = location ?? place.location
            return updated
        }
        let hasLocation = WeatherRequests.usesCoordinates(lat: place.location?.lat, address: place.address)
        if !hasLocation, let location, location.lat != 0 { updated.location = location }
        return updated
    }

    private nonisolated static func text(_ value: JSONValue?) -> String? {
        guard case .string(let s)? = value, !s.isEmpty else { return nil }
        return s
    }

    private nonisolated static func location(_ value: JSONValue) -> Location? {
        guard let lat = value["lat"]?.numberValue?.double, let long = value["long"]?.numberValue?.double else { return nil }
        return Location(lat: lat, long: long)
    }

    // MARK: - File cache

    private func cacheFile(_ key: String) -> URL? {
        guard let cacheDirectory else { return nil }
        let name = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return cacheDirectory.appendingPathComponent("\(name).json")
    }

    private func readCache(_ key: String) -> WeatherEntry? {
        guard let file = cacheFile(key), let data = try? Data(contentsOf: file), let o = try? JSONValue.parse(data),
              let weather = o["weather"]?.objectValue, let at = o["loadedAt"]?.numberValue?.double else { return nil }
        return WeatherEntry(weather: weather, loadedAt: Date(timeIntervalSince1970: at / 1000),
                            timeZoneId: o["timeZoneId"]?.stringValue, summaryRequest: o["summaryRequest"]?.stringValue,
                            viewedCountry: o["viewedCountry"]?.stringValue,
                            viewedLocation: Self.location(o["viewedLocation"] ?? .null), requestLanguage: o["requestLanguage"]?.stringValue)
    }

    /// The whole file is replaced at once (written to a temporary file, then renamed): a reader sees the old entry or
    /// the new one, never half. A failed write leaves the cache as it was.
    private func writeCache(_ key: String, _ entry: WeatherEntry) {
        guard let file = cacheFile(key) else { return }
        let record = JSONValue.object(JSONObject([
            ("loadedAt", .number((entry.loadedAt.timeIntervalSince1970 * 1000).rounded())),
            ("weather", .object(entry.weather)),
            ("timeZoneId", entry.timeZoneId.map(JSONValue.string) ?? .null),
            ("viewedCountry", entry.viewedCountry.map(JSONValue.string) ?? .null),
            ("viewedLocation", entry.viewedLocation.map {
                .object(JSONObject([("lat", .number($0.lat)), ("long", .number($0.long))]))
            } ?? .null),
            ("summaryRequest", entry.summaryRequest.map(JSONValue.string) ?? .null),
            ("requestLanguage", entry.requestLanguage.map(JSONValue.string) ?? .null),
        ]))
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? Data(record.jsonText.utf8).write(to: file, options: .atomic)
    }
}

private func hasRequestSummary(_ current: JSONObject) -> Bool {
    current.contains("summaryForDate") || RankedForecast.keys.contains(where: current.contains)
}

private func withoutRequestSummary(_ current: JSONObject) -> JSONObject {
    let stripped = RankedForecast.keys.reduce(current) { $0.removing($1) }
    return current.contains("summaryForDate") ? stripped.removing("summary") : stripped
}

/// The weather a place shows: its entry's fields with the place's own (`cities[index]` of the Cordova app).
public func cityRecord(_ place: Place, _ entry: WeatherEntry?, summaryRequest: String? = nil) -> JSONObject {
    var fields = entry?.weather ?? JSONObject()
    if let current = fields["currentWeather"]?.objectValue, hasRequestSummary(current) {
        if let summaryRequest, entry?.summaryRequest == summaryRequest,
           fields["source"]?.stringValue == "KMA",
           (place.country ?? "KR") == "KR", (fields["country"]?.stringValue ?? "KR") == "KR" {
            fields["country"] = .string("KR") // A matching domestic response verifies a saved place without a country.
        } else {
            fields["currentWeather"] = .object(withoutRequestSummary(current))
        }
    }
    if let name = place.name { fields["name"] = .string(name) }
    if let address = place.address { fields["address"] = .string(address) }
    if let country = place.country { fields["country"] = .string(country) }
    if let location = place.location {
        fields["location"] = .object(JSONObject([("lat", .number(location.lat)), ("long", .number(location.long))]))
    }
    fields["currentPosition"] = .bool(place.currentPosition)
    if let photo = place.photo { fields["photo"] = .string(photo) }
    return fields
}
