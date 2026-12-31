import CryptoKit
import Foundation
import Testing
import TWDomain
import TWData
import TWModel

private struct RawFixture: Decodable { let fixture: String; let requestAirUnit: String }

private struct Catalog: Decodable {
    struct Vector: Decodable {
        let id: String
        let layer: String
        let asOfMs: Int64
        let scope: ForecastSelectionScope
        let inputs: RawFixture
    }
    let vectors: [Vector]
}

struct ForecastSelectionRawTests {
    @Test func matchesAllRawVectors() throws {
        let url = try #require(Bundle.module.url(forResource: "issue-3464-selection.golden", withExtension: "json", subdirectory: "ForecastSelection"))
        let data = try Data(contentsOf: url)
        let oracle = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let expected = try #require(oracle["vectors"] as? [[String: Any]])
        let vectors = try expected.filter { $0["layer"] as? String == "raw" }.map {
            try JSONDecoder().decode(Catalog.Vector.self, from: JSONSerialization.data(withJSONObject: $0))
        }
        var outputs: [String: [String: Any]] = [:]
        for vector in vectors {
            let input = try load(vector, data: expected.first { $0["id"] as? String == vector.id })
            let result = ForecastSelector.select(vector.scope, input, at: vector.asOfMs)
            let projection = self.projection(result)
            let target = try #require(expected.first { $0["id"] as? String == vector.id }?["expected"] as? [String: Any])
            #expect(NSDictionary(dictionary: projection) == NSDictionary(dictionary: target), Comment(rawValue: vector.id))
            #expect(outputs[vector.id] == nil, Comment(rawValue: vector.id))
            outputs[vector.id] = projection
        }
        #expect(vectors.count >= 10)
        if let path = ProcessInfo.processInfo.environment["TW_SELECTION_RESULTS"] {
            let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            let actual = try JSONSerialization.data(withJSONObject: ["digest": digest, "vectors": outputs], options: [.sortedKeys])
            try actual.write(to: URL(fileURLWithPath: path).appendingPathComponent("swift-raw.json"))
        }
    }

    private func load(_ vector: Catalog.Vector, data: [String: Any]?) throws -> ForecastSelectionInput {
        let url = try #require(Bundle.module.url(forResource: vector.inputs.fixture, withExtension: nil, subdirectory: "ForecastSelection"))
        let raw = try JSONValue.parse(Data(contentsOf: url))
        let converted = try WeatherConverter.convert(raw)
        _ = try #require(converted)
        let evidence = ForecastWireEvidence(raw: raw, generation: vector.scope.generation, placeId: vector.scope.placeId,
                                            airUnit: vector.inputs.requestAirUnit)
        let inputs = data?["inputs"] as? [String: Any]
        func supplement(_ name: String) throws -> ForecastSelectionSupplement? {
            guard let payload = inputs?[name], let lat = raw["location"]?["lat"]?.numberValue?.double,
                  let lon = raw["location"]?["long"]?.numberValue?.double else { return nil }
            let json = try JSONValue.parse(JSONSerialization.data(withJSONObject: payload))
            return ForecastSelectionSupplement(payload: json, generation: vector.scope.generation,
                                               placeId: vector.scope.placeId, lat: lat, lon: lon)
        }
        let supplements = try ForecastSelectionSupplements(warnings: supplement("warnings"), air: supplement("air"), pollen: supplement("pollen"))
        return evidence.input(scope: vector.scope, at: vector.asOfMs, supplements: supplements)
    }

    private func projection(_ result: ForecastSelectionResult) -> [String: Any] {
        func nullable<T>(_ value: T?) -> Any { value.map { $0 as Any } ?? NSNull() }
        return [
            "owner": result.owner,
            "rows": result.rows.map { row -> [String: Any] in
                ["id": row.id, "topic": row.topic, "kind": row.kind, "atMs": row.atMs,
                 "untilMs": nullable(row.untilMs), "eligibleUntilMs": nullable(row.eligibleUntilMs),
                 "canonicalValue": nullable(row.canonicalValue), "action": nullable(row.action)]
            },
            "supportingIds": result.supportingIds, "groupedIds": result.groupedIds,
            "nextChangeMs": nullable(result.nextChangeMs), "pairing": result.pairing,
            "weatherAtMs": nullable(result.weatherClock?.atMs), "airAtMs": nullable(result.airClock?.atMs),
            "weatherEligibleUntilMs": nullable(result.weatherClock?.eligibleUntilMs),
            "airEligibleUntilMs": nullable(result.airClock?.eligibleUntilMs),
            "weatherPrecision": nullable(result.weatherClock?.precision),
        ]
    }
}
