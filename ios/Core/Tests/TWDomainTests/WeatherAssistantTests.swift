import Foundation
import XCTest
import TWModel
@testable import TWDomain

final class WeatherAssistantTests: XCTestCase {
    func testNowUsesOneAbsoluteInstant() throws {
        let now = Date(timeIntervalSince1970: 1_776_225_600)
        let result = try AssistantWindow.resolve(.now, at: now, zone: "Asia/Seoul")
        XCTAssertEqual(result.from, now)
        XCTAssertEqual(result.until.timeIntervalSince(result.from), 0.001, accuracy: 0.000001)
        XCTAssertEqual(result.zone, "Asia/Seoul")
    }
}

private extension WeatherAssistantTests {
    func fixture(_ path: String) throws -> JSONValue {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try JSONValue.parse(Data(contentsOf: root.appendingPathComponent(path)))
    }

    func vector(_ name: String) throws -> JSONValue {
        try fixture("services/weather-assistant/fixtures/" + name + ".json")
    }

    func date(_ node: JSONValue?) throws -> Date {
        try XCTUnwrap(AssistantClock.instant(node?.stringValue))
    }

    func time(_ node: JSONValue) throws -> AssistantTime {
        switch node["kind"]?.stringValue {
        case "now": return .now
        case "instant": return .instant(try date(node["at"]))
        case "interval": return .interval(try date(node["from"]), try date(node["until"]))
        default:
            return .civil(day: try XCTUnwrap(node["day"]?.stringValue), clock: node["clock"]?.stringValue,
                          endDay: node["endDay"]?.stringValue, endClock: node["endClock"]?.stringValue,
                          zone: node["zone"]?.stringValue, fold: node["fold"]?.stringValue.flatMap(AssistantTime.Fold.init))
        }
    }

    func buildFacts(_ fixture: JSONValue, profile: String, override: JSONValue,
                    site: Int, window: AssistantWindow) throws -> AssistantEvidence {
        var evidence = AssistantEvidence()
        let defaults = try XCTUnwrap(fixture["factDefaults"])
        for entry in try XCTUnwrap(fixture["profiles"]?[profile]?.arrayValue) {
            let metric = try XCTUnwrap(entry.stringValue)
            let field = override[metric] ?? fixture["measurements"]?[metric]
            guard let tuple = field?.arrayValue, tuple.count >= 3 else { continue }
            let settings = tuple.count > 3 ? tuple[3] : .null
            let reading: AssistantValue
            if let text = tuple[0].stringValue { reading = .category(text) }
            else { reading = .number(try XCTUnwrap(tuple[0].numberValue?.double)) }
            let coverage = try XCTUnwrap(tuple[2].stringValue.flatMap(AssistantFact.Coverage.init))
            let basis = try XCTUnwrap((settings["basis"] ?? defaults["basis"])?.stringValue.flatMap(AssistantFact.Basis.init))
            evidence.facts.append(.init(id: "\(site)-\(metric)",
                metric: try XCTUnwrap(AssistantMetric(rawValue: metric)), value: reading,
                unit: try XCTUnwrap(tuple[1].stringValue), source: try XCTUnwrap(defaults["source"]?.stringValue),
                credit: try XCTUnwrap(defaults["credit"]?.stringValue), coverage: coverage, basis: basis,
                from: window.from, until: coverage == .instant ? window.from : window.until,
                retrievedAt: try date(settings["retrievedAt"] ?? defaults["retrievedAt"]),
                expiresAt: try date(settings["expiresAt"] ?? defaults["expiresAt"]),
                issuedAt: AssistantClock.instant((settings["issuedAt"] ?? defaults["issuedAt"])?.stringValue),
                observedAt: AssistantClock.instant((settings["observedAt"] ?? defaults["observedAt"])?.stringValue),
                standard: settings["standard"]?.stringValue.flatMap(AssistantAirStandard.init)))
        }
        return evidence
    }
}

extension WeatherAssistantTests {
    func testSharedTimeVectors() throws {
        let vectors = try vector("policy-time")
        let weekend = Set(vectors["weekendZones"]?.arrayValue?.compactMap(\.stringValue) ?? [])
        let cases = try XCTUnwrap(vectors["cases"]?.arrayValue)
        XCTAssertEqual(cases.count, 27)
        for entry in cases {
            let id = try XCTUnwrap(entry["id"]?.stringValue)
            let at = try date(entry["requestAt"])
            let zone = try XCTUnwrap(entry["zone"]?.stringValue)
            let time = try time(XCTUnwrap(entry["time"]))
            do {
                let window = try AssistantWindow.resolve(time, at: at, zone: zone, weekendZones: weekend)
                let expected = try XCTUnwrap(entry["window"]?.arrayValue, id)
                XCTAssertEqual(window.from.timeIntervalSince(try date(expected[0])), 0, accuracy: 0.000001, id)
                XCTAssertEqual(window.until.timeIntervalSince(try date(expected[1])), 0, accuracy: 0.000001, id)
                XCTAssertEqual(window.localDate, expected[2].stringValue, id)
                XCTAssertEqual(window.endLocalDate, expected[3].stringValue, id)
                XCTAssertEqual(window.zone, zone, id)
            } catch let error as AssistantTimeError {
                XCTAssertEqual(error.reason.rawValue, entry["reason"]?.stringValue, id)
                XCTAssertEqual(error.options, entry["options"]?.arrayValue?.compactMap { $0["at"]?.stringValue } ?? [], id)
            }
        }
    }

    func testSharedPolicyAdviceAndComparisons() throws {
        let fixture = try vector("policy-decisions")
        let now = try date(fixture["requestAt"])
        let time = try time(XCTUnwrap(fixture["time"]))
        let sites = try XCTUnwrap(fixture["sites"]?.arrayValue)
        let table: AssistantPolicy.Table = try XCTUnwrap(AssistantAssets.load("policy-v1"))
        let approval = AssistantPolicy.FixtureApproval(version: try XCTUnwrap(fixture["policyVersion"]?.stringValue),
            scope: try XCTUnwrap(fixture["scope"]?.stringValue), criteria: Set(table.criteria.keys))
        for (key, count) in [("advice", 45), ("comparisons", 13)] {
            let cases = try XCTUnwrap(fixture[key]?.arrayValue)
            XCTAssertEqual(cases.count, count)
            for entry in cases {
                let id = try XCTUnwrap(entry["id"]?.stringValue)
                let profile = try XCTUnwrap(entry["profile"]?.stringValue)
                let overrides = try XCTUnwrap(entry["measurements"])
                let comparing = key == "comparisons"
                let activity = entry["activity"]?.stringValue.flatMap(AssistantActivity.init)
                let direction = entry["direction"]?.stringValue.flatMap(AssistantCriterion.Direction.init)
                let criterion: AssistantCriterion?
                switch entry["criterion"]?.stringValue {
                case "temperature": criterion = .temperature(direction)
                case "precipitation": criterion = .precipitation(direction)
                case "air_quality": criterion = .airQuality(direction)
                case let raw?: criterion = AssistantActivity(rawValue: raw).map(AssistantCriterion.activity)
                case nil: criterion = nil
                }
                let query = AssistantWeatherQuery(comparing ? .compare : .advice, activity: activity, criterion: criterion)
                let inputs = try (comparing ? sites : Array(sites.prefix(1))).enumerated().map { index, site in
                    let window = try AssistantWindow.resolve(time, at: now, zone: XCTUnwrap(site["zone"]?.stringValue))
                    let changes = comparing ? try XCTUnwrap(overrides.arrayValue?[index]) : overrides
                    let evidence = try buildFacts(fixture, profile: profile, override: changes, site: index, window: window)
                    return AssistantPolicy.Site(window: window, evidence: evidence, resolution: "exact")
                }
                let decision = AssistantPolicy.evaluate(query, sites: inputs, now: now, approval: approval)
                XCTAssertEqual(decision.reason.rawValue, entry["reason"]?.stringValue, id)
                XCTAssertEqual(decision.action?.rawValue, entry["action"]?.stringValue ?? (decision.kind == .abstain ? "abstain" : nil), id)
                if comparing {
                    XCTAssertEqual(decision.kind.rawValue, entry["kind"]?.stringValue, id)
                    XCTAssertEqual(decision.winner.flatMap { sites[$0]["id"]?.stringValue }, entry["winner"]?.stringValue, id)
                }
                XCTAssertEqual(decision.supportingFacts.isEmpty, decision.kind == .abstain, id)
                XCTAssertEqual(AssistantPolicy.evaluate(query, sites: inputs, now: now).reason, .approvalMissing, id)
            }
        }
    }

    func testKMAObservationCoverageAndPrecipitationOnset() throws {
        let vectors = try vector("weather-wire")
        let primary = try XCTUnwrap(vectors["korea"])
        let now = try date(.string("2026-12-31T04:00:00Z"))
        let point = AssistantWeatherReader.Point(lat: 37.5, lon: 127, country: "KR")
        let observation = try AssistantWindow.resolve(.now, at: now, zone: "Asia/Seoul")
        let brief = AssistantWeatherReader.read(primary, point: point, query: .init(.weather),
            window: observation, at: now, approvedSources: ["KMA"])
        XCTAssertEqual(brief.facts.first(where: { $0.metric == .yesterdayDelta })?.value, .number(-1.5))
        XCTAssertEqual(brief.facts.filter { $0.metric == .temperature && $0.coverage == .aggregate }.map(\.value),
                       [.number(-2), .number(4)])
        let air = AssistantWeatherReader.read(primary, point: point, query: .init(.air, pollutant: .pm25),
            window: observation, at: now, approvedSources: ["KMA", "airkorea"])
        XCTAssertEqual(air.facts.first(where: { $0.metric == .pm25 })?.value, .number(0))
        XCTAssertEqual(air.facts.first(where: { $0.metric == .airGrade })?.standard, .airkorea)
        let life = AssistantWeatherReader.read(primary, point: point, query: .init(.weather, life: true),
            window: observation, at: now, approvedSources: ["KMA", "MFDS"])
        XCTAssertEqual(life.facts.first(where: { $0.metric == .uv })?.value, .number(0))
        XCTAssertEqual(life.facts.first(where: { $0.metric == .foodSafety })?.value, .number(0))
        let start = try date(.string("2026-12-31T05:00:00Z"))
        let window = try AssistantWindow.resolve(.interval(start, start.addingTimeInterval(7200)), at: now, zone: "Asia/Seoul")
        let rain = AssistantWeatherReader.read(primary, point: point, query: .init(.precipitation),
            window: window, at: now, approvedSources: ["KMA"])
        XCTAssertEqual(AssistantPresentation.precipitationTiming(rain, window: window).onset, try date(vectors["expected"]?["koreaOnset"]))
        XCTAssertEqual(rain.facts.first(where: { $0.metric == .precipitationProbability })?.value, .number(0))
        var withGap = rain
        withGap.facts.removeAll { $0.metric == .precipitationType && $0.value == .category("dry") }
        XCTAssertNotNil(AssistantPresentation.precipitationTiming(withGap, window: window).firstWet)
        XCTAssertNil(AssistantPresentation.precipitationTiming(withGap, window: window).onset)
    }

    func testW1OverseasEvidenceAndOptionalSources() throws {
        let vectors = try fixture("server/test/offline/fixtures/overseas-hourly-evidence.json")
        let wire = try vector("weather-wire")
        let now = try date(.string("2026-11-01T04:31:00Z"))
        let start = try date(.string("2026-11-01T04:00:00Z"))
        for name in ["default", "qualified", "legacy", "mixedInvalid", "fractionalOffset"] {
            let raw = try XCTUnwrap(vectors[name])
            let point = AssistantWeatherReader.Point(lat: try XCTUnwrap(raw["location"]?["lat"]?.numberValue?.double),
                lon: try XCTUnwrap(raw["location"]?["lon"]?.numberValue?.double), country: "US")
            let zone = try XCTUnwrap(raw["timezone"]?["timezoneId"]?.stringValue)
            let window = try AssistantWindow.resolve(.interval(start, start.addingTimeInterval(8 * 3600)), at: now, zone: zone)
            let evidence = AssistantWeatherReader.read(raw, pollen: wire["pollenForecast"], point: point,
                query: .init(.weather, metrics: [.temperature, .precipitationAmount, .precipitationProbability, .pollen]),
                window: window, at: now, approvedSources: ["VC", "google"])
            XCTAssertTrue(evidence.facts.allSatisfy { $0.issuedAt == nil && now < $0.expiresAt }, name)
            if name == "default" || name == "qualified" {
                let precip = evidence.facts.filter { $0.metric == .precipitationAmount }
                XCTAssertEqual(precip.map(\.value), [.number(3.175), .number(0)], name)
                XCTAssertTrue(precip.allSatisfy { $0.until.timeIntervalSince($0.from) == 3600 })
                XCTAssertEqual(evidence.facts.filter { $0.metric == .temperature }.map(\.value),
                               [.number(0), .number(-17.77777777777778), .number(10), .number(0)], name)
                XCTAssertEqual(evidence.facts.contains { $0.metric == .precipitationProbability }, name == "qualified")
            }
            if name == "legacy" {
                XCTAssertFalse(evidence.facts.contains { [.temperature, .precipitationAmount].contains($0.metric) })
            }
            XCTAssertEqual(evidence.facts.first(where: { $0.metric == .pollen })?.value, .category("type_TREE_index_0"), name)
        }
    }

    func testPublicLookupAndExactPreview() throws {
        let fixtures = try vector("locations")
        let fake = try XCTUnwrap(fixtures["publicCatalog"])
        let catalog = AssistantCatalog(places: try JSONDecoder().decode([AssistantPublicPlace].self, from: Data(fake.jsonText.utf8)))
        guard case .choices(let choices) = catalog.resolve(name: "Disneyland") else { return XCTFail("Unqualified collision") }
        XCTAssertEqual(choices.map(\.id), ["tokyo-disneyland", "anaheim-disneyland"])
        guard case .matched(let tokyo) = catalog.resolve(name: "ディズニーランド", country: "JP", locality: "東京")
        else { return XCTFail("Exact Tokyo hint") }
        XCTAssertEqual(tokyo.id, "tokyo-disneyland")
        XCTAssertNil(tokyo.preview(view: .daily))
        for query in ["my home", "우리집", "https://example.com", "40.3, -70.0", "서울\u{202e}"] {
            guard case .unavailable(.unknownName) = catalog.resolve(name: query) else { return XCTFail(query) }
        }
        let links = try XCTUnwrap(vector("presentation-links").arrayValue)
        guard case .matched(let seoul) = AssistantCatalog.bundled.resolve(name: "서울") else { return XCTFail("Seoul") }
        XCTAssertEqual(seoul.preview(view: .hourly)?.absoluteString, links[0]["url"]?.stringValue)
        XCTAssertEqual(seoul.preview(view: .daily)?.absoluteString, links[1]["url"]?.stringValue)
        XCTAssertEqual(seoul.preview(view: .air, pollutant: "pm25")?.absoluteString, links[2]["url"]?.stringValue)
    }

    func testEveryLanguageHasEveryReason() throws {
        let bundled: [String: [String: [String: String]]] = try XCTUnwrap(AssistantAssets.load("phrases"))
        XCTAssertEqual(Set(bundled.keys), ["de", "en", "es", "fr", "ja", "ko", "pt"])
        for language in bundled.keys {
            let format = AssistantPresentation(languages: [language])
            XCTAssertEqual(format.language, language)
            let entries = try XCTUnwrap(bundled[language]?["reasons"])
            XCTAssertEqual(Set(entries.keys), Set(AssistantReason.allCases.map(\.rawValue)))
            for reason in AssistantReason.allCases {
                XCTAssertEqual(format.reason(reason), entries[reason.rawValue], language)
                XCTAssertFalse(format.reason(reason).isEmpty, language)
            }
        }
    }
}


private actor PublicLookupRequests {
    private(set) var items: [URLRequest] = []
    func append(_ request: URLRequest) { items.append(request) }
}

extension WeatherAssistantTests {
    @MainActor
    func testNativePublicEnvelopeValidationAndScopedReferences() async throws {
        let native = try XCTUnwrap(vector("locations")["native"])
        let hinted = try XCTUnwrap(native["hinted"])
        let origin = try XCTUnwrap(URL(string: "https://lookup.example.test"))
        let now = Date(timeIntervalSince1970: 1_798_689_600)
        let name = try XCTUnwrap(AssistantPublicLookup.Name(language: "ko", query: XCTUnwrap(hinted["query"]?.stringValue),
            country: hinted["country"]?.stringValue, locality: hinted["locality"]?.stringValue))
        let recorder = PublicLookupRequests()
        let endpoint = try XCTUnwrap(URL(string: origin.absoluteString + "/v1/places/resolve"))
        let validEnvelope = try JSONValue.parse(Data("""
            {"catalogPoint":\(XCTUnwrap(native["catalogPoint"]).jsonText),"result":{
             "status":"ok","contractVersion":"1.0","policyVersion":"public-places-1","language":"ko","summary":"광주시",
             "places":[{"id":"public_place_gwangju-gyeonggi","label":"광주시","zone":"Asia/Seoul","resolution":"exact",
               "inputIndex":0,"ref":"public-fixture-ref","expiresAt":"2026-12-31T04:02:00Z"}]}}
            """.utf8))
        let grant = AssistantPublicLookup.Grant(bearer: "test-only-bearer", audience: origin, caller: "test-caller",
            selectionScope: "selection", boundName: name, issuedAt: now, expiresAt: now.addingTimeInterval(60))
        let validBody = Data(validEnvelope.jsonText.utf8)
        let good = try XCTUnwrap(AssistantPublicLookup(origin: origin, enabled: true, authorize: { _, _ in grant },
            transport: { request in
                await recorder.append(request)
                return .init(url: endpoint, status: 200, contentType: "application/json", cacheControl: "no-store", body: validBody)
            }, clock: { now }))
        let match: AssistantPublicLookup.Match
        switch await good.resolve(name, optedIn: true) {
        case .match(let approved): match = approved
        default: return XCTFail("Catalog envelope expected")
        }
        XCTAssertEqual(match.point, .init(lat: 37.43, lon: 127.26, country: "KR"))
        XCTAssertTrue(match.reference.belongs(to: grant, at: now))
        let unrelated = AssistantPublicLookup.Grant(bearer: "test-only-bearer", audience: origin, caller: "test-caller",
            selectionScope: "other", boundName: name, issuedAt: now, expiresAt: now.addingTimeInterval(60))
        XCTAssertFalse(match.reference.belongs(to: unrelated, at: now))
        XCTAssertFalse(match.reference.isValid(at: now.addingTimeInterval(60)))
        let requests = await recorder.items
        XCTAssertEqual(requests.count, 1)
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url, endpoint)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-only-bearer")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Cache-Control"), "no-store")
        XCTAssertEqual(request.httpShouldHandleCookies, false)
        let body = try JSONValue.parse(XCTUnwrap(request.httpBody))
        XCTAssertEqual(Set(body.objectValue?.keys ?? []), ["language", "query", "country", "locality"])
        XCTAssertEqual(body["query"]?.stringValue, hinted["query"]?.stringValue)

        let responseRows = try XCTUnwrap(native["choices"]?.arrayValue).enumerated().map { index, row in
            var result = try XCTUnwrap(row.objectValue)
            result["ref"] = .string("fixture-choice-\(index)")
            result["expiresAt"] = .string("2026-12-31T04:02:00Z")
            result["inputIndex"] = .number(0)
            return JSONValue.object(result)
        }
        let choicesBody = Data("""
          {"result":{"status":"needs_location","contractVersion":"1.0","policyVersion":"public-places-1",
            "language":"ko","summary":"선택", "gaps":[{"reason":"ambiguous"}],"choices":\(JSONValue.array(responseRows).jsonText)}}
          """.utf8)
        let choices = try XCTUnwrap(AssistantPublicLookup(origin: origin, enabled: true, authorize: { _, _ in grant },
            transport: { _ in .init(url: endpoint, status: 200, contentType: "application/json", cacheControl: "no-store",
                                    body: choicesBody) }, clock: { now }))
        guard case .choices(let options) = await choices.resolve(name, optedIn: true) else { return XCTFail("Expected choices") }
        XCTAssertEqual(options.count, 2)
        XCTAssertTrue(options.allSatisfy { $0.reference.belongs(to: grant, at: now) })

        var providerOnly = try XCTUnwrap(validEnvelope.objectValue)
        providerOnly["catalogPoint"] = nil
        for replay in [
            AssistantPublicLookup.Response(url: endpoint, status: 200, contentType: "application/json",
                cacheControl: "no-store", body: Data(JSONValue.object(providerOnly).jsonText.utf8)),
            .init(url: origin.appendingPathComponent("other"), status: 200, contentType: "application/json",
                  cacheControl: "no-store", body: validBody),
            .init(url: endpoint, status: 302, contentType: "application/json", cacheControl: "no-store", body: validBody),
            .init(url: endpoint, status: 200, contentType: "application/json", cacheControl: "max-age=60", body: validBody),
        ] {
            let invalid = try XCTUnwrap(AssistantPublicLookup(origin: origin, enabled: true, authorize: { _, _ in grant },
                transport: { _ in replay }, clock: { now }))
            guard case .clarify(.unknownName) = await invalid.resolve(name, optedIn: true)
            else { return XCTFail("Invalid response should not bind a point") }
        }
    }

    @MainActor
    func testNativePublicLookupRejectsUnapprovedInputsBeforeTransport() async throws {
        let origin = try XCTUnwrap(URL(string: "https://lookup.example.test"))
        let now = Date(timeIntervalSince1970: 1_798_689_600)
        let name = try XCTUnwrap(AssistantPublicLookup.Name(language: "en", query: "Public Landmark", country: "KR"))
        let other = try XCTUnwrap(AssistantPublicLookup.Name(language: "en", query: "Another Landmark"))
        let recorder = PublicLookupRequests()
        let send: AssistantPublicLookup.Transport = { request in
            await recorder.append(request)
            throw AssistantReason.offline
        }
        for (enabled, optedIn, issued, expires, boundName) in [
            (false, true, 0.0, 60.0, name), (true, false, 0.0, 60.0, name),
            (true, true, -60.0, 0.0, name), (true, true, 0.0, 301.0, name),
            (true, true, 1.0, 60.0, name), (true, true, 0.0, 60.0, other),
        ] {
            let client = try XCTUnwrap(AssistantPublicLookup(origin: origin, enabled: enabled, authorize: { _, _ in
                .init(bearer: "test-only-bearer", audience: origin, caller: "test-caller", selectionScope: "selection",
                      boundName: boundName, issuedAt: now.addingTimeInterval(issued), expiresAt: now.addingTimeInterval(expires))
            }, transport: send, clock: { now }))
            guard case .clarify(.unknownName) = await client.resolve(name, optedIn: optedIn) else { return XCTFail("Disallowed grant") }
        }
        let missing = try XCTUnwrap(AssistantPublicLookup(origin: origin, enabled: true, authorize: { _, _ in nil },
                                                          transport: send))
        guard case .clarify(.unknownName) = await missing.resolve(name, optedIn: true) else { return XCTFail("Missing grant") }
        let requests = await recorder.items
        XCTAssertTrue(requests.isEmpty)
        for input in ["my home", "회사", "自宅", "mi trabajo", "서울 37.5, 127", "https://example.test"] {
            XCTAssertNil(AssistantPublicLookup.Name(language: "en", query: input), input)
        }
        for url in ["http://lookup.example.test", "https://lookup.example.test/path", "https://user@lookup.example.test"] {
            XCTAssertNil(AssistantPublicLookup(origin: try XCTUnwrap(URL(string: url)), enabled: true,
                                               authorize: { _, _ in nil }, transport: send))
        }
    }
}
