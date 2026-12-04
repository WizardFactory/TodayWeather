import CryptoKit
import Foundation
import Testing

struct RX4ReferenceProvenanceTests {
    private struct Manifest: Decodable {
        struct Reference: Decodable {
            let name: String
            let sha256: String
        }

        let files: [Reference]
    }

    @Test func nativeRX4CapturesAreTheRecordedFiles() throws {
        let ios = Corpus.iosDir
        let manifestData = try Data(contentsOf: ios.appendingPathComponent("provenance/rx4-captures.json"))
        let manifest = try JSONDecoder().decode(Manifest.self, from: manifestData)
        let directory = ios.appendingPathComponent("TodayWeatherTests/RX4Reference")
        let captures = try FileManager.default.contentsOfDirectory(atPath: directory.path)
            .filter { $0.hasSuffix(".png") }
        #expect(manifest.files.count == 5)
        #expect(captures.sorted() == manifest.files.map(\.name).sorted())
        for reference in manifest.files {
            let data = try Data(contentsOf: directory.appendingPathComponent(reference.name))
            let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            #expect(hash == reference.sha256, "\(reference.name)")
        }
    }
}
