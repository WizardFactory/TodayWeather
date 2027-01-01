import CryptoKit
import Foundation
import Testing
import TWDomain


private struct Catalog: Decodable {
    struct Vector: Decodable {
        let id: String
        let layer: String
        let asOfMs: Int64
        let scope: ForecastSelectionScope
        let inputs: ForecastSelectionInput
    }
    let vectors: [Vector]
}

struct ForecastSelectionDomainTests {
    @Test func matchesAllDomainVectors() throws {
        let url = try #require(Bundle.module.url(forResource: "issue-3464-selection.golden", withExtension: "json", subdirectory: "ForecastSelection"))
        let data = try Data(contentsOf: url)
        let oracle = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let expected = try #require(oracle["vectors"] as? [[String: Any]])
        let vectors = try expected.filter { $0["layer"] as? String == "domain" }.map {
            try JSONDecoder().decode(Catalog.Vector.self, from: JSONSerialization.data(withJSONObject: $0))
        }
        var outputs: [String: [String: Any]] = [:]
        for vector in vectors {
            let input = vector.inputs
            let result = ForecastSelector.select(vector.scope, input, at: vector.asOfMs)
            let projection = self.projection(result)
            let target = try #require(expected.first { $0["id"] as? String == vector.id }?["expected"] as? [String: Any])
            #expect(NSDictionary(dictionary: projection) == NSDictionary(dictionary: target), Comment(rawValue: vector.id))
            #expect(outputs[vector.id] == nil, Comment(rawValue: vector.id))
            outputs[vector.id] = projection
        }
        let ids = outputs.keys.sorted().joined(separator: "\n")
        let idDigest = SHA256.hash(data: Data(ids.utf8)).map { String(format: "%02x", $0) }.joined()
        #expect(idDigest == "12dc8629583a52a0bb3bf4d56549d3b7f17c088f9a1bd35701d3d6e32bd79fe0")
        if let path = ProcessInfo.processInfo.environment["TW_SELECTION_RESULTS"] {
            let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            let actual = try JSONSerialization.data(withJSONObject: ["digest": digest, "vectors": outputs], options: [.sortedKeys])
            try actual.write(to: URL(fileURLWithPath: path).appendingPathComponent("swift-domain.json"))
        }
    }

    private func projection(_ result: ForecastSelectionResult) -> [String: Any] {
        func nullable<T>(_ value: T?) -> Any { value.map { $0 as Any } ?? NSNull() }
        return [
            "owner": result.owner, "rankedPhrases": result.rankedPhrases,
            "additionalWarningCount": result.additionalWarningCount,
            "weatherBasis": nullable(result.weatherClock?.basis), "airBasis": nullable(result.airClock?.basis),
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
