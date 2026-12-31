import CryptoKit
import Foundation
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage

struct ForecastSelectionSmokeTests {
    private struct Sample: Decodable {
        let id: String
        let file: String
        let digest: String
        let now: Int64
        let weather: Int64
        let air: Int64
        let airUnit: String
        let language: String
    }

    private actor FixtureHTTP: WeatherHTTP {
        let body: Data
        let airUnit: String
        var calls = 0
        init(_ body: Data, airUnit: String) { self.body = body; self.airUnit = airUnit }
        func get(_ url: URL, headers: [String: String]) async throws -> Data {
            calls += 1
            #expect(url.host == "fixture.invalid")
            #expect(url.path.contains("/v000903/coord/"))
            #expect(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "airUnit" }?.value == airUnit)
            return body
        }
    }

    private func samples() throws -> [Sample] {
        if let manifest = ProcessInfo.processInfo.environment["TW_SELECTION_SAVED_MANIFEST"] {
            let samples = try JSONDecoder().decode([Sample].self, from: Data(contentsOf: URL(fileURLWithPath: manifest)))
            #expect(samples.map(\.id).sorted() == ["06", "10", "32", "34", "40", "47"])
            return samples
        }
        let url = try #require(Bundle.module.url(forResource: "kathmandu-airnow-elevated", withExtension: "json", subdirectory: "ForecastSelection"))
        return [Sample(id: "W1", file: url.path, digest: "", now: 1790521200000, weather: 1790518800000,
                       air: 1790517600000, airUnit: "airnow", language: "en")]
    }

    @MainActor @Test(.timeLimit(.minutes(1))) func usesAcceptedRepositoryEvidenceAndReevaluates() async throws {
        for sample in try samples() {
            let body = try Data(contentsOf: URL(fileURLWithPath: sample.file))
            if !sample.digest.isEmpty {
                #expect(SHA256.hash(data: body).map { String(format: "%02x", $0) }.joined() == sample.digest)
            }
            let wire = try JSONValue.parse(body)
            let point = try #require(wire["location"])
            let location = Location(lat: try #require(point["lat"]?.numberValue?.double),
                                    long: try #require((point["long"] ?? point["lon"])?.numberValue?.double))
            let country = try #require(wire["country"]?.stringValue)
            let place = Place(currentPosition: false, disable: false, country: country, location: location)
            var units = UnitSettings.defaults(region: country)
            units.airUnit = sample.airUnit
            let http = FixtureHTTP(body, airUnit: sample.airUnit)
            let repo = WeatherRepository(baseURL: "https://fixture.invalid/weather", cacheDirectory: nil, http: http)
            guard case .loaded(_, let entry, _) = await repo.load(place, units: units, acceptLanguage: sample.language, force: true) else {
                Issue.record("Saved response did not enter the repository: \(sample.id)")
                continue
            }
            let evidence = try #require(entry.selectionEvidence)
            #expect(evidence.version == TWModel.apiVersion)
            let scope = ForecastSelectionScope(placeId: evidence.placeId, country: country, generation: evidence.generation,
                                               language: sample.language, airUnit: sample.airUnit, version: "v000903", status: "live")
            let unversioned = ForecastWireEvidence(raw: wire, generation: evidence.generation, placeId: evidence.placeId,
                                                   airUnit: sample.airUnit, language: sample.language)
            let legacy = ForecastWireEvidence(raw: wire, generation: evidence.generation, placeId: evidence.placeId,
                                              airUnit: sample.airUnit, language: sample.language, version: "v000901")
            for unsupported in [unversioned, legacy] {
                #expect(unsupported.input(scope: scope, at: sample.now) == ForecastSelectionInput())
            }
            let result = ForecastSelector.select(scope, evidence.input(scope: scope, at: sample.now), at: sample.now)
            let label = Comment(rawValue: sample.id)
            #expect(result.weatherClock?.atMs == sample.weather, label)
            #expect(result.airClock?.atMs == sample.air, label)
            #expect(result.rows.count <= 2, label)
            switch sample.id {
            case "06":
                #expect(result.owner == "compatibility")
                #expect(result.supportingFacts.first { $0.topic == "aqi" }?.scale == "airkorea")
            case "32":
                #expect(result.rows.first?.id == "kma:local:1:1" && result.rows.first?.action == "warnings")
                let lead = try #require(result.supportingFacts.first { $0.id == result.rows.first?.id })
                #expect(lead.kmaWeather == 1 && lead.kmaLevel == 1)
                #expect(result.rows.first?.untilMs == nil && result.additionalWarningCount == 0)
                #expect(result.rows.first?.eligibleUntilMs == sample.weather + 3 * ForecastSelector.hour)
            case "10":
                #expect(result.rows.first?.topic == "rain", label)
                #expect(result.rows.last?.topic == "heat_feels" && result.rows.last?.kind == "observation", label)
                let wind = result.supportingFacts.filter { $0.topic == "wind_gust" && $0.atMs == 1797217200000 }
                #expect(wind.count == 1 && wind.first?.kind == "gust" && wind.first?.canonicalValue == 10.82, label)
                let comparison = result.supportingFacts.first { $0.id == "yesterday:\(sample.weather)" }
                #expect(comparison?.lowC == 19.6 && comparison?.highC == 6.7, label)
            case "47":
                #expect(result.rows.first?.topic == "rain", label)
                #expect(result.rows.last?.kind == "range" && result.rows.last?.canonicalValue == 10, label)
            case "34", "W1":
                #expect(result.rows.first?.action == "air", label)
                #expect(result.rows.first?.canonicalValue == (sample.id == "34" ? 122 : 112), label)
            case "40": #expect(result.rows.first?.kind == "window" && result.rows.first?.topic == "uv" && result.rows.first?.canonicalValue == 7, label)
            default: Issue.record("Unexpected smoke case")
            }
            let late = ForecastSelectionScope(placeId: scope.placeId, country: country, generation: "different",
                                              language: sample.language, airUnit: sample.airUnit, version: "v000903", status: "live")
            #expect(evidence.input(scope: late, at: sample.now).facts.isEmpty)
            let expiry = sample.air + 8 * ForecastSelector.hour
            let later = ForecastSelector.select(scope, evidence.input(scope: scope, at: expiry), at: expiry)
            #expect(later.airClock == nil)
            #expect(!later.rows.contains { $0.kind == "observation" && $0.topic == "aqi" })
            #expect(await http.calls == 1)
        }
    }
}
