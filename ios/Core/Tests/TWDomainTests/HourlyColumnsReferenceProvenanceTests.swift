import CryptoKit
import Foundation
import Testing

/// The native 440 pt hourly chart references (IOS-HOURLY-KO-05, #3360) are the files their provenance manifest records.
struct HourlyColumnsReferenceProvenanceTests {
    private struct Manifest: Decodable {
        struct Reference: Decodable {
            let name: String
            let sha256: String
        }

        let files: [Reference]
    }

    @Test func nativeHourlyColumnReferencesAreTheRecordedFiles() throws {
        let ios = Corpus.iosDir
        let manifestData = try Data(contentsOf: ios.appendingPathComponent("provenance/hourly-columns-captures.json"))
        let manifest = try JSONDecoder().decode(Manifest.self, from: manifestData)
        let directory = ios.appendingPathComponent("TodayWeatherTests/HourlyColumnsReference")
        let captures = try FileManager.default.contentsOfDirectory(atPath: directory.path)
            .filter { $0.hasSuffix(".png") }
        #expect(manifest.files.count == 2)
        #expect(captures.sorted() == manifest.files.map(\.name).sorted())
        for reference in manifest.files {
            let data = try Data(contentsOf: directory.appendingPathComponent(reference.name))
            let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            #expect(hash == reference.sha256, "\(reference.name)")
        }
    }
}
