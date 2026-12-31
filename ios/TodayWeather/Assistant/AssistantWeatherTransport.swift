#if TW_WEATHER_ASSISTANT
import Foundation
import TWDomain
import TWModel

enum AssistantWeatherTransport {
    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    static var fixtureApprovals: Set<String> {
        #if TW_WEATHER_ASSISTANT_FIXTURES && DEBUG && targetEnvironment(simulator)
        return ["KMA", "VC", "MFDS", "airkorea", "airnow", "kaq", "google", "cams_europe", "AEMET", "meteo-france"]
        #else
        return []
        #endif
    }

    static func permitsPrimary(country: String?, approvedSources: Set<String>) -> Bool {
        guard let country else { return approvedSources.isSuperset(of: ["KMA", "VC"]) }
        return approvedSources.contains(country == "KR" ? "KMA" : "VC")
    }

    static func clock() -> Date {
        #if TW_WEATHER_ASSISTANT_FIXTURES && DEBUG && targetEnvironment(simulator)
        return Date(timeIntervalSince1970: 1_798_689_600) // Synthetic KMA request at 2026-12-31 04:00 UTC
        #else
        return Date()
        #endif
    }

    static func load(point: AssistantWeatherReader.Point, query: AssistantWeatherQuery, language: String,
                     approvedSources: Set<String>) async throws
        -> (primary: JSONValue, pollen: JSONValue?, warnings: JSONValue?) {
        guard permitsPrimary(country: point.country, approvedSources: approvedSources) else {
            throw AssistantReason.approvalMissing
        }
        #if TW_WEATHER_ASSISTANT_FIXTURES && DEBUG && targetEnvironment(simulator)
        // This configuration bypasses transport entirely, even when somebody supplies a server setting.
        if let fixture = Bundle.main.url(forResource: "AssistantSyntheticWeather", withExtension: "json"),
           let data = try? Data(contentsOf: fixture), let weather = try? JSONValue.parse(data),
           weather["location"]?["lat"]?.numberValue?.double == point.lat,
           weather["location"]?["long"]?.numberValue?.double == point.lon {
            return (weather, nil, nil)
        }
        throw AssistantReason.offline
        #else
        guard let base = Bundle.main.object(forInfoDictionaryKey: "TWServerURL") as? String,
              let origin = URLComponents(string: base), origin.scheme == "https", origin.host != nil,
              origin.user == nil, origin.password == nil, origin.query == nil, origin.fragment == nil,
              ["", "/"].contains(origin.path), AssistantPublicPlace.validPoint(lat: point.lat, lon: point.lon),
              let text = WeatherRequests.url(base: base.hasSuffix("/") ? String(base.dropLast()) : base,
                  lat: point.lat, long: point.lon, address: nil,
                  units: [("temperatureUnit", "C"), ("windSpeedUnit", "m/s"), ("pressureUnit", "hPa"),
                          ("distanceUnit", "km"), ("precipitationUnit", "mm"), ("airUnit", query.air.rawValue)]),
              let url = WeatherRequests.requestURL(text) else { throw AssistantReason.offline }
        let session = ephemeralSession(timeout: 7)
        defer { session.invalidateAndCancel() }
        let primary = try await get(url, language: language, session: session)
        // The availability bit does not identify which provider the server would use.
        let pollenApproved = approvedSources.isSuperset(of: ["google", "cams_europe"])
        let issuer = ["FR": "meteo-france", "ES": "AEMET"][point.country ?? ""]
        async let pollen = optional("pollen-forecast", needed: pollenApproved && query.metrics.contains(.pollen)
            && primary["pollenForecastAvailable"]?.boolValue == true && point.country != nil,
            base: base, point: point, language: language, session: session)
        async let warnings = optional("warnings", needed: query.metrics.contains(.warning)
            && issuer.map { approvedSources.contains($0) } == true,
            base: base, point: point, language: language, session: session)
        return (primary, await pollen, await warnings)
        #endif
    }

    private static func optional(_ product: String, needed: Bool, base: String, point: AssistantWeatherReader.Point,
                                 language: String, session: URLSession) async -> JSONValue? {
        guard needed, let url = WeatherRequests.coordinateForecastURL(base: base, lat: point.lat,
                                                                      long: point.lon, product: product) else { return nil }
        return try? await get(url, language: language, session: session)
    }

    private static func get(_ url: URL, language: String, session: URLSession) async throws -> JSONValue {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
        request.setValue(language, forHTTPHeaderField: "Accept-Language")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        do {
            let (data, _) = try await bytes(for: request, session: session, limit: 3_000_000)
            return try JSONValue.parse(data)
        } catch let error as URLError where [.notConnectedToInternet, .networkConnectionLost].contains(error.code) {
            throw AssistantReason.offline
        } catch let reason as AssistantReason {
            throw reason
        } catch {
            throw AssistantReason.providerUnavailable
        }
    }

    /// For a future operator-supplied AssistantPublicLookup dependency. The fixture build stays offline.
    static func sendPublicLookup(_ request: URLRequest) async throws -> AssistantPublicLookup.Response {
        #if TW_WEATHER_ASSISTANT_FIXTURES && DEBUG && targetEnvironment(simulator)
        throw AssistantReason.offline
        #else
        guard request.httpMethod == "POST", let url = request.url, url.scheme == "https",
              url.path == "/v1/places/resolve", url.query == nil, url.fragment == nil else { throw AssistantReason.unknownName }
        let session = ephemeralSession(timeout: 3)
        defer { session.invalidateAndCancel() }
        let (data, response) = try await bytes(for: request, session: session, limit: 65_536)
        guard let responseURL = response.url else { throw AssistantReason.unknownName }
        return .init(url: responseURL, status: response.statusCode,
                     contentType: response.value(forHTTPHeaderField: "Content-Type"),
                     cacheControl: response.value(forHTTPHeaderField: "Cache-Control"), body: data)
        #endif
    }

    private static func ephemeralSession(timeout: TimeInterval) -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = min(timeout, 5)
        config.timeoutIntervalForResource = timeout
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }

    private static func bytes(for request: URLRequest, session: URLSession, limit: Int) async throws -> (Data, HTTPURLResponse) {
        let (stream, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              response.expectedContentLength <= Int64(limit) else { throw AssistantReason.providerUnavailable }
        var data = Data()
        for try await byte in stream {
            guard data.count < limit else { throw AssistantReason.budget }
            data.append(byte)
        }
        return (data, http)
    }

}
#endif
