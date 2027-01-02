#if DEBUG && TW_WEATHER_ASSISTANT_FIXTURES && targetEnvironment(simulator)
import XCTest
import SwiftUI
import UIKit
import TWDomain
import TWModel
import TWStorage
@testable import TodayWeather

@MainActor
final class WeatherAssistantRuntimeTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_798_689_600)
    private let point = Location(lat: 37.567, long: 126.978)

    @MainActor
    private final class Access {
        var unlocked = true
        var permission = true
        var active = false
        var state: AppState?
    }

    private actor Calls {
        var items: [AssistantOperation] = []
        func add(_ operation: AssistantOperation) { items.append(operation) }
    }

    private func savedFixture() -> AppState {
        var state = AppState(places: [.init(currentPosition: false, disable: false, name: "Fixture Alias", address: "17 Fixture Road",
                                           country: "KR", location: point)],
                             migration: .init(source: "fixture", migratedAtMillis: 1, keys: [:]))
        state.restorePushPlaces()
        return state
    }

    private func runtime(_ access: Access, fixAge: Double = 0, approvedSources: Set<String> = ["KMA", "VC"],
                         read: @escaping AssistantRuntime.Read) -> AssistantRuntime {
        let point = point, now = now
        return AssistantRuntime(protected: { access.unlocked }, active: { access.active }, restore: { access.state },
            zone: { _ in "Asia/Seoul" }, authorizedLocation: { access.permission },
            locate: { .init(point: point, date: now.addingTimeInterval(-fixAge)) }, read: read,
            clock: { now }, preferredLanguages: { ["en"] }, approvedSources: approvedSources)
    }

    func testPrivateAuthorizationAndFreshnessBeforeAnyRead() async throws {
        let access = Access()
        access.state = savedFixture()
        let key = try XCTUnwrap(access.state?.pushPlaces?.first?.key)
        let selection = "saved:" + AppState.assistantEntityID(for: key)
        let calls = Calls()
        let runtime = runtime(access, fixAge: 61) { _, query, _, _ in
            await calls.add(query.operation)
            throw AssistantReason.offline
        }
        access.unlocked = false
        let locked = await runtime.run(.init(.weather), places: [.selection(selection)], time: .now)
        XCTAssertEqual(locked.status, .permissionRequired)
        XCTAssertFalse(locked.dialog.contains("Fixture Alias"))
        XCTAssertTrue(runtime.entities(ids: [selection]).isEmpty)

        access.unlocked = true
        access.permission = false
        let denied = await runtime.run(.init(.weather), places: [.current], time: .now)
        XCTAssertEqual(denied.status, .permissionRequired)
        access.permission = true
        let stale = await runtime.run(.init(.weather), places: [.current], time: .now, explicitZone: "Asia/Seoul")
        XCTAssertEqual(stale.status, .needsLocation)
        let requested = await calls.items
        XCTAssertTrue(requested.isEmpty)
    }

    func testProtectedDataLossDuringPrivateReadSuppressesExposure() async throws {
        let access = Access()
        access.state = savedFixture()
        let key = try XCTUnwrap(access.state?.pushPlaces?.first?.key)
        let selection = "saved:" + AppState.assistantEntityID(for: key)
        let calls = Calls()
        let runtime = runtime(access) { _, query, _, _ in
            await calls.add(query.operation)
            await MainActor.run { access.unlocked = false }
            throw AssistantReason.offline
        }
        let reply = await runtime.run(.init(.weather), places: [.selection(selection)], time: .now)
        let requested = await calls.items
        XCTAssertEqual(requested, [.weather])
        XCTAssertEqual(reply.status, .permissionRequired)
        XCTAssertFalse(reply.detail.contains("Fixture Alias"))
        XCTAssertFalse(reply.privateHandoff)
        XCTAssertNil(reply.handoff)
        XCTAssertNil(reply.preview)
    }

    func testPrivateHandoffStaysInProcessAndRevalidatesSavedRow() async throws {
        let access = Access()
        let state = savedFixture()
        access.state = state
        let key = try XCTUnwrap(state.pushPlaces?.first?.key)
        let selection = "saved:" + AppState.assistantEntityID(for: key)
        let runtime = runtime(access) { _, _, _, _ in throw AssistantReason.offline }
        let answer = await runtime.run(.init(.resolve), places: [.selection(selection)], time: .now)
        XCTAssertEqual(answer.status, .ok)
        XCTAssertNil(answer.preview)
        XCTAssertNil(answer.handoff)
        XCTAssertNil(answer.publicResult)
        XCTAssertTrue(answer.privateHandoff)
        XCTAssertFalse(answer.dialog.contains("Fixture Alias"))
        XCTAssertFalse(answer.dialog.contains(selection))
        XCTAssertEqual(access.state, state)
        XCTAssertTrue(runtime.canOpenLatestPrivate())
        XCTAssertNil(runtime.consumeLatestPrivate())
        access.active = true
        XCTAssertNotNil(runtime.consumeLatestPrivate())
        XCTAssertNil(runtime.consumeLatestPrivate())

        _ = await runtime.run(.init(.resolve), places: [.selection(selection)], time: .now)
        access.state = nil
        XCTAssertFalse(runtime.canOpenLatestPrivate())
        XCTAssertNil(runtime.consumeLatestPrivate())
    }

    func testColdSavedSelectionReadsPersistentStateWithoutMutation() async throws {
        let state = savedFixture()
        let key = try XCTUnwrap(state.pushPlaces?.first?.key)
        let local = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let store = AppStateStore(url: local.appendingPathComponent("app_state.json"))
        try store.save(state)
        let before = try Data(contentsOf: store.url)
        let runtime = AssistantRuntime(protected: { true }, active: { true }, restore: { try? store.load() },
            zone: { _ in "Asia/Seoul" }, authorizedLocation: { false }, locate: { nil },
            read: { _, _, _, _ in throw AssistantReason.offline }, clock: { self.now },
            preferredLanguages: { ["en"] }, approvedSources: ["KMA"])
        let intent = WeatherReadIntent(operation: .resolve)
        intent.place = .init(id: "saved:" + AppState.assistantEntityID(for: key), name: "Shared location", locality: nil)
        let picked = await intent.run(using: runtime)
        XCTAssertEqual(picked.status, .ok)
        XCTAssertNil(picked.publicResult)
        XCTAssertTrue(picked.privateHandoff)
        XCTAssertNotNil(runtime.consumeLatestPrivate())
        XCTAssertEqual(try Data(contentsOf: store.url), before)
        intent.operation = .briefing
        let offline = await intent.run(using: runtime)
        XCTAssertEqual(offline.status, .unavailable)
        XCTAssertTrue(offline.dialog.contains("No connection"))
        XCTAssertFalse(offline.dialog.contains("Fixture Alias"))
        XCTAssertEqual(try Data(contentsOf: store.url), before)
    }

    func testLongMultilingualAnswersKeepDialogAndSnippetBudgets() async throws {
        let now = now
        let sites = ["seoul", "busan", "incheon", "daegu", "daejeon"].map { AssistantPlaceInput.selection("public:" + $0) }
        let start = now.addingTimeInterval(3600)
        let end = now.addingTimeInterval(6 * 3600)
        for language in ["en", "es", "ja", "de", "pt", "fr", "ko"] {
            let runtime = AssistantRuntime(protected: { true }, active: { true }, restore: { nil },
                zone: { _ in nil }, authorizedLocation: { false }, locate: { nil }, read: { point, _, _, _ in
                    let hours = (14...18).map { hour in
                        #"{"date":"20261231","time":"\#(hour)00","t1h":\#(hour)}"#
                    }.joined(separator: ",")
                    let json = """
                        {"source":"KMA","location":{"lat":\(point.lat),"long":\(point.lon)},
                         "units":{"temperatureUnit":"C","windSpeedUnit":"m/s","precipitationUnit":"mm"},
                         "shortestPubDate":"202612311230","shortest":[\(hours)]}
                        """
                    return (try JSONValue.parse(Data(json.utf8)), nil, nil)
                }, clock: { now }, preferredLanguages: { [language] }, approvedSources: ["KMA"])
            let reply = await runtime.run(.init(.compare, criterion: .temperature(.higher)),
                places: sites, time: .interval(start, end))
            XCTAssertGreaterThan(reply.detail.count, 1600, language)
            XCTAssertEqual(reply.dialog.count, 1200, language)
            XCTAssertEqual(reply.snippetText.count, 1600, language)
        }
    }

    func testSharedPrivacyVectorsStayLocalBeforeGrantAndTransport() async throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let vectors = try JSONValue.parse(Data(contentsOf: root.appendingPathComponent(
            "services/weather-assistant/fixtures/public-lookup-privacy.json")))
        let rows = try XCTUnwrap(vectors["savedPlaces"]?.arrayValue)
        let access = Access()
        access.state = AppState(places: rows.map {
            .init(currentPosition: $0["currentPosition"]?.boolValue == true, disable: false,
                  name: $0["name"]?.stringValue, address: $0["address"]?.stringValue, country: "KR", location: point)
        }, migration: .init(source: "fixture", migratedAtMillis: 1, keys: [:]))
        let now = now
        let origin = try XCTUnwrap(URL(string: "https://lookup.example.test"))
        let grants = Calls()
        let transports = Calls()
        let client = try XCTUnwrap(AssistantPublicLookup(origin: origin, enabled: true, authorize: { _, name in
            await grants.add(.resolve)
            return .init(bearer: "test-only-bearer", audience: origin, caller: "fixture", selectionScope: "fixture-flow",
                         boundName: name, issuedAt: now, expiresAt: now.addingTimeInterval(60))
        }, transport: { _ in
            await transports.add(.resolve)
            throw AssistantReason.offline
        }, clock: { now }))
        let runtime = AssistantRuntime(protected: { true }, active: { true }, restore: { access.state },
            zone: { _ in nil }, authorizedLocation: { false }, locate: { nil },
            read: { _, _, _, _ in throw AssistantReason.offline }, clock: { now },
            publicLookup: client, preferredLanguages: { ["en"] })
        for group in ["saved", "aliases", "coordinates", "public"] {
            let expected = group == "public" ? 1 : 0
            for row in try XCTUnwrap(vectors[group]?.arrayValue) {
                let beforeGrant = await grants.items.count
                let beforeTransport = await transports.items.count
                let place = AssistantPlaceInput.publicName(try XCTUnwrap(row["name"]?.stringValue),
                    country: nil, locality: row["locality"]?.stringValue)
                _ = await runtime.run(.init(.resolve), places: [place], time: .now, allowPublicLookup: true)
                let grantCount = await grants.items.count
                let transportCount = await transports.items.count
                XCTAssertEqual(grantCount - beforeGrant, expected, "\(row)")
                XCTAssertEqual(transportCount - beforeTransport, expected, "\(row)")
            }
        }
    }

    func testRemoteLookupOnlyRunsOnExplicitPublicResolveMiss() async throws {
        let access = Access()
        access.state = savedFixture()
        let now = now
        let origin = try XCTUnwrap(URL(string: "https://lookup.example.test"))
        let replies = Calls()
        let authorizations = Calls()
        let client = try XCTUnwrap(AssistantPublicLookup(origin: origin, enabled: true, authorize: { _, name in
            await authorizations.add(.resolve)
            return .init(bearer: "test-only-bearer", audience: origin, caller: "fixture", selectionScope: "fixture-flow",
                  boundName: name, issuedAt: now, expiresAt: now.addingTimeInterval(60))
        }, transport: { request in
            await replies.add(.resolve)
            let json = """
                {"catalogPoint":{"id":"public-park","lat":12,"lon":13,"country":"US"},
                  "result":{"status":"ok","contractVersion":"1.0","policyVersion":"public-places-1","language":"en",
                  "summary":"Public Park","places":[{"id":"public_place_public-park","label":"Public Park",
                  "zone":"America/New_York","resolution":"exact","inputIndex":0,"ref":"fixture-reference",
                  "expiresAt":"2026-12-31T04:01:00Z"}]}}
                """
            return .init(url: try XCTUnwrap(request.url), status: 200, contentType: "application/json",
                         cacheControl: "no-store", body: Data(json.utf8))
        }, clock: { now }))
        let weather = Calls()
        let runtime = AssistantRuntime(protected: { true }, active: { true }, restore: { access.state },
            zone: { _ in nil }, authorizedLocation: { false }, locate: { nil }, read: { _, operation, _, _ in
                await weather.add(operation.operation)
                throw AssistantReason.offline
            }, clock: { now }, publicLookup: client, preferredLanguages: { ["en"] })
        let miss = AssistantPlaceInput.publicName("Public Park", country: "US", locality: nil)
        let attempts: [(AssistantWeatherQuery, AssistantPlaceInput, Bool)] = [
            (.init(.weather), miss, true),
            (.init(.resolve), miss, false),
            (.init(.resolve), .current, true),
            (.init(.resolve), .selection("saved:expired"), true),
            (.init(.resolve), .publicPoint(lat: 12, lon: 13), true),
            (.init(.resolve), .publicName(" Fixture   Alias ", country: nil, locality: nil), true),
            (.init(.resolve), .publicName("Public Park", country: "US", locality: "Fixture Alias"), true),
            (.init(.resolve), .publicName(" ＯＦＦＩＣＥ ", country: nil, locality: nil), true),
            (.init(.resolve), .publicName("Public Park", country: "US", locality: "BU\u{0308}RO"), true),
            (.init(.resolve), .publicName("Seoul", country: nil, locality: nil), true),
        ]
        for (query, input, enabled) in attempts {
            _ = await runtime.run(query, places: [input], time: .now, allowPublicLookup: enabled)
        }
        for locality in ["Home, Seoul", "Seoul、学校", "Jeolla， Fixture Alias", "Fixture Alias； Jeolla",
                         "17 Fixture Road ／ Downtown", "Downtown, 17 Fixture Road", "17 Fixture Road"] {
            let reply = await runtime.run(.init(.resolve), places: [.publicName("Public Park", country: "US", locality: locality)],
                                          time: .now, allowPublicLookup: true)
            XCTAssertEqual(reply.status, .needsLocation, locality)
        }
        access.state = nil
        let unreadableState = await runtime.run(.init(.resolve), places: [miss], time: .now, allowPublicLookup: true)
        XCTAssertEqual(unreadableState.status, .needsLocation)
        access.state = savedFixture()
        let readsBeforeOptIn = await replies.items
        let grantsBeforeOptIn = await authorizations.items
        XCTAssertTrue(readsBeforeOptIn.isEmpty)
        XCTAssertTrue(grantsBeforeOptIn.isEmpty)
        let resolved = await runtime.run(.init(.resolve), places: [miss], time: .now, allowPublicLookup: true)
        XCTAssertEqual(resolved.status, .ok)
        XCTAssertTrue(resolved.dialog.contains("Public Park"))
        XCTAssertNil(resolved.preview)
        XCTAssertFalse(resolved.dialog.contains("fixture-reference"))
        let publicCompound = AssistantPlaceInput.publicName("Public Park", country: "US", locality: "School of Arts, Downtown")
        let compound = await runtime.run(.init(.resolve), places: [publicCompound], time: .now, allowPublicLookup: true)
        XCTAssertEqual(compound.status, .ok)
        let lookupCalls = await replies.items
        let weatherCalls = await weather.items
        XCTAssertEqual(lookupCalls, [.resolve, .resolve])
        XCTAssertTrue(weatherCalls.isEmpty)
    }

    func testAirObservationIsContextForSpanningWindowAndUnavailableOutsideIt() async {
        let runtime = runtime(Access(), approvedSources: ["KMA", "VC", "airkorea"]) { point, _, _, _ in
            let data = """
              {"source":"KMA","location":{"lat":\(point.lat),"long":\(point.lon)},
                "units":{"airUnit":"airkorea"},"airInfo":{"source":"airkorea",
                   "last":{"dataTime":"2026-12-31 13:00","pm25Value":0,"pm25Grade":1,
                           "pm10Value":20,"pm10Grade":1,"aqiValue":42,"aqiGrade":1}}}
              """
            return (try JSONValue.parse(Data(data.utf8)), nil, nil)
        }
        let site = AssistantPlaceInput.selection("public:seoul")
        for metric in [AssistantMetric.pm25, .pm10, .aqi] {
            let query = AssistantWeatherQuery(.air, pollutant: metric)
            let current = await runtime.run(query, places: [site], time: .now)
            XCTAssertEqual(current.status, .ok, "\(metric)")
            let today = await runtime.run(query, places: [site], time: .civil(day: "today"))
            XCTAssertEqual(today.status, .partial, "\(metric)")
            XCTAssertTrue(today.evidence.first?.facts.contains { $0.metric == metric && $0.observedAt == now } == true)
            let tomorrow = await runtime.run(query, places: [site], time: .civil(day: "tomorrow"))
            XCTAssertEqual(tomorrow.status, .unavailable, "\(metric)")
            XCTAssertTrue(tomorrow.evidence.first?.facts.isEmpty == true)
        }
    }

    func testPerformAndRenderPublicSnippet() async throws {
        XCTAssertNotNil(Bundle.main.url(forResource: "AssistantSyntheticWeather", withExtension: "json"))
        let intent = WeatherReadIntent(operation: .briefing)
        intent.publicName = "Seoul"
        intent.temperature = .c

        let result = try await intent.perform()
        let answer = try XCTUnwrap(result.value)
        XCTAssertTrue(answer.contains("Seoul") || answer.contains("서울"))
        XCTAssertTrue(answer.contains("2.5"))

        let offline = WeatherReadIntent(operation: .briefing)
        offline.publicName = "New York"
        let offlineResult = try await offline.perform()
        let offlineText = try XCTUnwrap(offlineResult.value)
        let display = AssistantPresentation(languages: Locale.preferredLanguages)
        XCTAssertTrue(offlineText.contains(display.reason(.offline)))

        let reply = await intent.run(using: .shared)
        XCTAssertEqual(reply.detail.split(separator: "\n").dropFirst().first?.contains("2.5"), true)
        let credit = "Korea Meteorological Administration"
        XCTAssertEqual(reply.detail.components(separatedBy: credit).count - 1, 1)
        XCTAssertGreaterThan(answer.components(separatedBy: credit).count - 1, 1)
        XCTAssertLessThan(reply.detail.count, answer.count / 2)
        let window = try XCTUnwrap(reply.windows.first)
        let facts = try XCTUnwrap(reply.evidence.first)
        XCTAssertTrue(window.isNow)
        XCTAssertGreaterThan(facts.facts.count, 6)
        XCTAssertFalse(reply.detail.split(separator: "\n").dropFirst(2).first?.contains(" – ") ?? true)
        for language in ["en", "es", "ja", "de", "pt", "fr", "ko"] {
            let format = AssistantPresentation(languages: [language])
            let brief = format.briefing(facts, window: window)
            XCTAssertEqual(brief.split(separator: "\n").first?.contains("°C"), true, language)
            XCTAssertEqual(brief.components(separatedBy: credit).count - 1, 1, language)
            XCTAssertFalse(brief.split(separator: "\n").dropFirst().first?.contains(" – ") ?? true, language)
            XCTAssertTrue(brief.contains(format.reason(.unknownIssue)), language)
        }
        XCTAssertFalse(reply.detail.contains("structured answer"))
        XCTAssertFalse(reply.detail.contains("구조화된 응답"))
        let preview = try XCTUnwrap(reply.preview)
        XCTAssertEqual(preview.absoluteString, "https://link.todayweather.ai/place/seoul")

        let snippet = AssistantSnippet(text: reply.detail, token: reply.handoff, preview: preview, opensLatest: false)
            .frame(width: 390, alignment: .leading)
            .background(.white)
            .environment(\.colorScheme, .light)
        let renderer = ImageRenderer(content: snippet)
        renderer.scale = 2
        let image = try XCTUnwrap(renderer.uiImage)
        XCTAssertGreaterThan(image.size.height, 44)
        let ink = try foregroundCoverage(image)
        XCTAssertGreaterThan(ink.pixels, 120, "The screenshot should contain dark foreground text.")
        XCTAssertGreaterThan(ink.rows, 12, "Foreground text should span several rows.")
        let attachment = XCTAttachment(image: image)
        attachment.name = "Public weather snippet (synthetic)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func foregroundCoverage(_ image: UIImage) throws -> (pixels: Int, rows: Int) {
        let source = try XCTUnwrap(image.cgImage)
        let width = 195
        let height = max(1, Int(Double(source.height) * Double(width) / Double(source.width)))
        let rowBytes = width * 4
        var bytes = [UInt8](repeating: 255, count: rowBytes * height)
        let covered = bytes.withUnsafeMutableBytes { storage -> Bool in
            guard let context = CGContext(data: storage.baseAddress, width: width, height: height, bitsPerComponent: 8,
                bytesPerRow: rowBytes, space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue) else { return false }
            let bounds = CGRect(x: 0, y: 0, width: width, height: height)
            context.setFillColor(UIColor.white.cgColor)
            context.fill(bounds)
            context.draw(source, in: bounds)
            return true
        }
        XCTAssertTrue(covered)
        var pixels = 0
        var rows = 0
        for y in 0..<height {
            var inkInRow = 0
            for x in 0..<width {
                let offset = y * rowBytes + x * 4
                if bytes[offset] < 170 && bytes[offset + 1] < 170 && bytes[offset + 2] < 170 {
                    inkInRow += 1
                }
            }
            pixels += inkInRow
            if inkInRow >= 4 { rows += 1 }
        }
        return (pixels, rows)
    }

    func testRenderCheckRejectsBlankImage() throws {
        let size = CGSize(width: 390, height: 460)
        let blank = UIGraphicsImageRenderer(size: size).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
        }
        let ink = try foregroundCoverage(blank)
        XCTAssertEqual(ink.pixels, 0)
        XCTAssertEqual(ink.rows, 0)
    }

    func testAllReadsAndPublicPreviewWithSyntheticTransport() async throws {
        let access = Access()
        let calls = Calls()
        let runtime = runtime(access) { point, query, _, _ in
            await calls.add(query.operation)
            let data = """
              {"source":"KMA","location":{"lat":\(point.lat),"long":\(point.lon)},
                "units":{"temperatureUnit":"C","windSpeedUnit":"m/s","precipitationUnit":"mm","airUnit":"airnow"},
                "currentPubDate":"202612311300","current":{"date":"20261231","time":13,"t1h":2.5,"wsd":0},
                "shortestPubDate":"202612311230","shortest":[{"date":"20261231","time":"1400","pty":0,"pop":0}]}
              """
            return (try JSONValue.parse(Data(data.utf8)), nil, nil)
        }
        let place = AssistantPlaceEntity(id: "public:seoul", name: "Seoul", locality: nil)
        let intent = WeatherReadIntent(operation: .resolve)
        intent.place = place
        let resolved = await intent.run(using: runtime)
        XCTAssertEqual(resolved.status, .ok)
        XCTAssertEqual(resolved.preview?.absoluteString, "https://link.todayweather.ai/place/seoul")
        let token = try XCTUnwrap(resolved.handoff)
        XCTAssertTrue(runtime.canOpenDetail(token))
        XCTAssertNotNil(runtime.consumeDetail(token))
        XCTAssertFalse(runtime.canOpenDetail(token))

        intent.operation = .briefing
        intent.temperature = .c
        let weather = await intent.run(using: runtime)
        XCTAssertNotNil(weather.publicResult)
        XCTAssertTrue(weather.dialog.contains("2.5"))

        intent.operation = .precipitation
        intent.day = .today
        _ = await intent.run(using: runtime)
        intent.operation = .air
        _ = await intent.run(using: runtime)
        intent.operation = .advice
        intent.activity = .umbrella
        let advice = await intent.run(using: runtime)
        XCTAssertTrue(advice.dialog.contains("approved rule"))
        intent.operation = .compare
        intent.criterion = .temperature
        intent.direction = .higher
        intent.additionalPlaces = [.init(id: "public:busan", name: "Busan", locality: nil)]
        let comparison = await intent.run(using: runtime)
        XCTAssertTrue(comparison.dialog.contains("approved rule"))

        let requested = await calls.items
        XCTAssertEqual(Set(requested), [.weather, .precipitation, .air, .advice, .compare])
        XCTAssertEqual(requested.filter { $0 == .compare }.count, 2)
    }

    func testRainStatusRequiresInWindowTypeCoverage() async {
        let runtime = runtime(Access()) { point, _, _, _ in
            let data = """
              {"source":"KMA","location":{"lat":\(point.lat),"long":\(point.lon)},
                "units":{"precipitationUnit":"mm"},
                "shortestPubDate":"202612311230","shortest":[
                  {"date":"20261231","time":"1400","pty":0,"pop":0},
                  {"date":"20261231","time":"1500","rn1":0,"rn1Hours":1,"rn1Approx":false}]}
              """
            return (try JSONValue.parse(Data(data.utf8)), nil, nil)
        }
        let start = now.addingTimeInterval(1800)
        let end = now.addingTimeInterval(7200)
        let place = AssistantPlaceInput.selection("public:seoul")
        let partial = await runtime.run(.init(.precipitation), places: [place], time: .interval(start, end))
        XCTAssertEqual(partial.status, .partial)
        XCTAssertTrue(partial.evidence.first?.gaps.contains { $0.reason == .gap } == true)
        let unavailable = await runtime.run(.init(.precipitation), places: [place],
                                            time: .interval(end, end.addingTimeInterval(3600)))
        XCTAssertEqual(unavailable.status, .unavailable)
        XCTAssertTrue(unavailable.evidence.first?.facts.isEmpty == true)
    }
}
#endif
