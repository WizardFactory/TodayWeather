import Foundation
import Testing
import TWStorage

func expectPersonalizedWarningRequest(_ request: (URL, [String: String]), language: String, units: UnitSettings,
                                      sourceLocation: SourceLocation = #_sourceLocation) {
    let (url, headers) = request
    let directives = (headers["Cache-Control"] ?? "").split(separator: ",").map {
        ($0.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
    #expect(headers["Accept-Language"] == language, sourceLocation: sourceLocation)
    #expect(directives.contains("no-store"), sourceLocation: sourceLocation)
    #expect(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems == [
        URLQueryItem(name: "temperatureUnit", value: units.temperatureUnit),
        URLQueryItem(name: "windSpeedUnit", value: units.windSpeedUnit),
        URLQueryItem(name: "pressureUnit", value: units.pressureUnit),
        URLQueryItem(name: "distanceUnit", value: units.distanceUnit),
        URLQueryItem(name: "precipitationUnit", value: units.precipitationUnit)
    ], sourceLocation: sourceLocation)
}
