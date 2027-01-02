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

    func testForecastAirGradeRequiresMatchingConcentrationCreditScaleAndValidity() throws {
        let primary = try XCTUnwrap(vector("weather-wire")["korea"]?.objectValue)
        let point = AssistantWeatherReader.Point(lat: 37.5, lon: 127, country: "KR")
        let at = try date(.string("2026-12-31T07:00:00Z"))
        let before = at.addingTimeInterval(-60)
        let end = at.addingTimeInterval(3600)
        let window = try AssistantWindow.resolve(.interval(at, end), at: before, zone: "Asia/Seoul")

        func read(_ source: String, issue: String, values: [JSONValue?], grade: Double = 2,
                  standard: AssistantAirStandard = .airkorea, now: Date) -> AssistantEvidence {
            let rows = values.map { value in
                var row = JSONObject([("date", .string("2026-12-31 16:00")), ("pubDate", .string(issue)),
                                      ("grade", .number(JSONNumber(grade)))])
                row["val"] = value
                return JSONValue.object(row)
            }
            let pollutants = JSONValue.object(JSONObject([("pm25", .object(JSONObject([("hourly", .array(rows))])))]))
            let forecast = JSONValue.object(JSONObject([("forecastSource", .string(source)),
                ("forecastStationName", .string("Synthetic station")), ("pollutants", pollutants)]))
            var units = primary["units"]?.objectValue ?? JSONObject()
            units["airUnit"] = .string(standard.rawValue)
            let raw = primary.setting("airInfoList", .array([forecast])).setting("units", .object(units))
            return AssistantWeatherReader.read(.object(raw), point: point, query: .init(.air, pollutant: .pm25, air: standard),
                window: window, at: now, approvedSources: ["KMA", source])
        }

        for (source, issue, credit) in [("kaq", "2026-12-31 01:00", "KAQ"),
                                         ("airkorea", "2026-12-31 07:00", "AirKorea")] {
            for concentration: JSONValue? in [.null, nil, .number(JSONNumber(-1))] {
                let missing = read(source, issue: issue, values: [concentration], now: before)
                XCTAssertTrue(missing.facts.isEmpty, source)
                XCTAssertTrue(missing.gaps.contains { $0.metric == .pm25 && $0.reason == .missingField }, source)
            }
            let valid = read(source, issue: issue, values: [.number(JSONNumber(0))], now: before)
            XCTAssertEqual(valid.facts.map(\.value), [.number(0), .number(2)], source)
            XCTAssertEqual(valid.facts.map(\.credit), [credit, credit])
            XCTAssertEqual(valid.facts.map(\.expiresAt), [at, at])
            XCTAssertTrue(read(source, issue: issue, values: [.number(JSONNumber(12))], now: at).facts.isEmpty, source)
            let clipped = read(source, issue: "2026-12-31 15:00", values: [.number(JSONNumber(12))], now: before)
            XCTAssertEqual(clipped.facts.map(\.expiresAt), [end, end])
            XCTAssertTrue(clipped.fresh(at: end).facts.isEmpty)
        }

        let zero = JSONValue.number(JSONNumber(0))
        XCTAssertTrue(read("kaq", issue: "2026-12-31 15:00", values: [zero, .number(JSONNumber(12))],
                           now: before).facts.isEmpty)
        for (standard, maxGrade) in [(AssistantAirStandard.airkorea, 4.0), (.who, 4), (.airnow, 6), (.aqicn, 6)] {
            let allowed = read("kaq", issue: "2026-12-31 15:00", values: [zero], grade: maxGrade,
                               standard: standard, now: before)
            XCTAssertEqual(allowed.facts.first { $0.metric == .airGrade }?.value, .number(maxGrade))
            let outOfScale = read("kaq", issue: "2026-12-31 15:00", values: [zero], grade: maxGrade + 1,
                                  standard: standard, now: before)
            XCTAssertEqual(outOfScale.facts.map(\.metric), [.pm25])
        }
    }

    func testAirForecastRequiresEvidenceInFuturePartForEachPollutant() throws {
        let primary = try XCTUnwrap(vector("weather-wire")["korea"]?.objectValue)
        let station = try XCTUnwrap(primary["airInfoList"]?.arrayValue?.first?.objectValue)
        let point = AssistantWeatherReader.Point(lat: 37.5, lon: 127, country: "KR")
        let now = try date(.string("2026-12-31T04:00:00Z"))
        let hour = try date(.string("2026-12-31T07:00:00Z"))
        let zone = "Asia/Seoul"
        let observationOnly = station.removing("forecastSource").removing("pollutants")
        func read(_ air: JSONObject, _ query: AssistantWeatherQuery, _ time: AssistantTime) throws -> AssistantEvidence {
            let window = try AssistantWindow.resolve(time, at: now, zone: zone)
            let raw = primary.setting("airInfoList", .array([.object(air)]))
            return AssistantWeatherReader.read(.object(raw), point: point, query: query, window: window, at: now,
                                               approvedSources: ["KMA", "airkorea"])
        }
        for metric in [AssistantMetric.pm25, .pm10, .aqi] {
            let query = AssistantWeatherQuery(.air, pollutant: metric)
            let current = try read(station, query, .now)
            XCTAssertTrue(current.gaps.isEmpty, "\(metric)")
            XCTAssertTrue(current.facts.allSatisfy { $0.basis == .observed })
            let spanning = try read(observationOnly, query, .civil(day: "today"))
            XCTAssertEqual(spanning.facts.first { $0.metric == metric }?.observedAt, now)
            XCTAssertTrue(spanning.gaps.contains { $0.metric == metric && $0.reason == .missingField }, "\(metric)")
            let tomorrow = try read(observationOnly, query, .civil(day: "tomorrow"))
            XCTAssertTrue(tomorrow.facts.isEmpty)
            XCTAssertTrue(tomorrow.gaps.contains { $0.metric == metric && $0.reason == .missingField })
        }

        let query = AssistantWeatherQuery(.air, pollutant: .pm25)
        let forecastRow = try XCTUnwrap(station["pollutants"]?["pm25"]?["hourly"]?.arrayValue?.first?.objectValue)
        func forecast(_ row: JSONObject) -> JSONObject {
            station.setting("pollutants", .object(JSONObject([
                ("pm25", .object(JSONObject([("hourly", .array([.object(row)]))])))
            ])))
        }
        let zero = forecast(forecastRow.setting("val", .number(JSONNumber(0))))
        let valid = try read(zero, query, .instant(hour))
        XCTAssertTrue(valid.gaps.isEmpty)
        XCTAssertEqual(valid.facts.first { $0.metric == .pm25 }?.value, .number(0))
        XCTAssertTrue(valid.facts.allSatisfy { $0.basis == .forecast })
        let atRequest = forecast(forecastRow.setting("date", .string("2026-12-31 13:00")))
        let instant = try read(atRequest, query, .instant(now))
        XCTAssertTrue(instant.facts.contains { $0.metric == .pm25 && $0.basis == .forecast })
        XCTAssertTrue(instant.gaps.isEmpty)
        XCTAssertTrue(try read(atRequest, query, .now).facts.allSatisfy { $0.basis == .observed })
        let observationAtRequest = try read(observationOnly, query, .instant(now))
        XCTAssertTrue(observationAtRequest.gaps.contains { $0.metric == .pm25 && $0.reason == .missingField })

        let compare = AssistantWeatherQuery(.compare, criterion: .airQuality(.lower))
        let context = try read(observationOnly, compare, .instant(now))
        let window = try AssistantWindow.resolve(.instant(now), at: now, zone: zone)
        let site = AssistantPolicy.Site(window: window, evidence: context, resolution: "exact")
        let policy = try vector("policy-decisions")
        let approval = AssistantPolicy.FixtureApproval(version: try XCTUnwrap(policy["policyVersion"]?.stringValue),
            scope: try XCTUnwrap(policy["scope"]?.stringValue), criteria: ["air_quality"])
        let decision = AssistantPolicy.evaluate(compare, sites: [site, site], now: now, approval: approval)
        XCTAssertEqual(decision.kind, .abstain)
        XCTAssertEqual(decision.reason, .missingField)

        let otherField = try read(zero, .init(.weather, metrics: [.pm25, .pm10]), .civil(day: "today"))
        XCTAssertTrue(otherField.facts.contains { $0.metric == .pm25 && $0.basis == .forecast })
        XCTAssertFalse(otherField.gaps.contains { $0.metric == .pm25 })
        XCTAssertTrue(otherField.gaps.contains { $0.metric == .pm10 && $0.reason == .missingField })
        let clipped = try read(zero, query, .interval(now.addingTimeInterval(-3600), hour))
        XCTAssertTrue(clipped.facts.allSatisfy { $0.basis == .observed })
        XCTAssertTrue(clipped.gaps.contains { $0.metric == .pm25 && $0.reason == .missingField })
        let pastForecast = forecast(forecastRow.setting("date", .string("2026-12-31 12:00")))
        let past = try read(pastForecast, query, .civil(day: "today"))
        XCTAssertTrue(past.facts.allSatisfy { $0.basis == .observed })
        XCTAssertTrue(past.gaps.contains { $0.metric == .pm25 && $0.reason == .missingField })
        let expiredForecast = forecast(forecastRow.setting("pubDate", .string("2026-12-31 04:00")))
        let expired = try read(expiredForecast, query, .civil(day: "today"))
        XCTAssertTrue(expired.facts.allSatisfy { $0.basis == .observed })
        XCTAssertEqual(expired.gaps.filter { $0.metric == .pm25 }.map(\.reason), [.expired])
        let stationMissing = try read(station.removing("forecastStationName"), query, .civil(day: "today"))
        XCTAssertEqual(stationMissing.gaps.filter { $0.metric == .pm25 }.map(\.reason), [.coverageMismatch])

        let vc = try XCTUnwrap(JSONValue.parse(Data("""
            {"source":"VC","location":{"lat":2,"lon":-3},"units":{"airUnit":"airkorea"},
             "airInfo":{"source":"visualcrossing","last":{"observedAt":"2026-12-31T04:00:00Z","pm25Value":5,"pm25Grade":1}}}
            """.utf8)).objectValue)
        let vcPoint = AssistantWeatherReader.Point(lat: 2, lon: -3, country: nil)
        for advertised in [true, false] {
            let wire = JSONValue.object(vc.setting("airForecastAvailable", .bool(advertised)))
            let window = try AssistantWindow.resolve(.civil(day: "today"), at: now, zone: "UTC")
            let context = AssistantWeatherReader.read(wire, point: vcPoint, query: query, window: window, at: now,
                                                       approvedSources: ["VC", "visualcrossing"])
            XCTAssertEqual(context.facts.first { $0.metric == .pm25 }?.basis, .observed)
            XCTAssertTrue(context.gaps.contains { $0.metric == .pm25 && $0.reason == .missingField })
        }
    }

    func testVCMissingZoneKeepsQualifiedAbsoluteEvidence() throws {
        let vectors = try fixture("server/test/offline/fixtures/overseas-hourly-evidence.json")
        let payload = try XCTUnwrap(vectors["fractionalOffset"]?.objectValue)
        let point = AssistantWeatherReader.Point(lat: 27.71, lon: 85.32, country: "NP")
        let now = try date(.string("2026-11-01T04:05:00Z"))
        let start = try date(.string("2026-11-01T04:01:00Z"))
        let end = try date(.string("2026-11-01T06:00:00Z"))
        let zone = "Asia/Kathmandu"
        let window = try AssistantWindow.resolve(.interval(start, end), at: now, zone: zone)
        let current = try AssistantWindow.resolve(.now, at: now, zone: zone)
        func read(_ raw: JSONObject, window: AssistantWindow, view: WeatherView = .hourly) -> AssistantEvidence {
            AssistantWeatherReader.read(.object(raw), point: point,
                query: .init(.weather, view: view, metrics: [.temperature, .precipitationAmount]),
                window: window, at: now, approvedSources: ["VC"], siteZone: zone)
        }
        let expected = read(payload, window: window)
        XCTAssertFalse(expected.facts.isEmpty)
        let commonWindow = try AssistantWindow.resolve(.interval(start, end), at: now, zone: "UTC")
        XCTAssertEqual(read(payload, window: commonWindow).facts, expected.facts)
        let missingZones = [payload.removing("timezone"),
                            payload.setting("timezone", .object(JSONObject([("min", .number(JSONNumber(345)))])))]
        for missingZone in missingZones {
            XCTAssertEqual(read(missingZone, window: window).facts, expected.facts)
        }
        for invalid in [JSONValue.null, .number(JSONNumber(345)), .string("not-a-zone"), .string("Asia/Seoul")] {
            let rejected = read(payload.setting("timezone", .object(JSONObject([("timezoneId", invalid)]))), window: window)
            XCTAssertTrue(rejected.facts.isEmpty)
            XCTAssertTrue(rejected.gaps.contains { $0.reason == .coverageMismatch })
        }

        let missing = missingZones[0]
        let utcOnly = missing.removing("daily").removing("thisTime")
        XCTAssertEqual(read(utcOnly, window: window).facts, expected.facts)
        let daily = read(missing, window: window, view: .daily)
        XCTAssertFalse(daily.facts.contains { $0.coverage == .aggregate })
        XCTAssertTrue(daily.gaps.contains { $0.reason == .unknownZone && $0.metric == .temperature })

        let row = try XCTUnwrap(missing["thisTime"]?.arrayValue?.last?.objectValue)
        for (timestamp, observed) in [("2026.11.01 09:46", false), ("2026-11-01T09:46:00", false),
                                      ("2026-11-01T09:46:00+05:45junk", false),
                                      ("2026-10-31T28:01:00Z", false),
                                      ("2026-11-01T09:46:00+05:45", true)] {
            let raw = missing.setting("thisTime", .array([.object(row.setting("stnDateTime", .string(timestamp)))]))
            let evidence = read(raw, window: current)
            let fact = evidence.facts.first { $0.metric == .temperature && $0.basis == .observed }
            XCTAssertEqual(fact != nil, observed, timestamp)
            if observed { XCTAssertEqual(fact?.observedAt, start) }
            else { XCTAssertTrue(evidence.gaps.contains { $0.reason == .unknownZone && $0.metric == .temperature }) }
        }
    }

    func testRainCoverageClippingConflictsAndPriorDry() throws {
        let primary = try XCTUnwrap(vector("weather-wire")["korea"]?.objectValue)
        let rows = try XCTUnwrap(primary["shortest"]?.arrayValue)
        let dry = rows[0]
        let wet = rows[1]
        let amount = try XCTUnwrap(rows[2].objectValue).removing("pty")
        let now = try date(.string("2026-12-31T04:00:00Z"))
        let point = AssistantWeatherReader.Point(lat: 37.5, lon: 127, country: "KR")
        let start = try date(.string("2026-12-31T05:00:00Z"))
        func read(_ rows: [JSONValue], from: Double, to: Double) throws -> (AssistantEvidence, AssistantWindow) {
            let window = try AssistantWindow.resolve(.interval(start.addingTimeInterval(from * 3600),
                start.addingTimeInterval(to * 3600)), at: now, zone: "Asia/Seoul")
            return (AssistantWeatherReader.read(.object(primary.setting("shortest", .array(rows))),
                point: point, query: .init(.precipitation), window: window, at: now, approvedSources: ["KMA"]), window)
        }
        let (dryWithHole, dryWindow) = try read([dry], from: 0, to: 2)
        XCTAssertEqual(AssistantPresentation.precipitationTiming(dryWithHole, window: dryWindow).state, .unknown)
        XCTAssertTrue(dryWithHole.gaps.contains {
            $0.metric == .precipitationType && $0.reason == .gap && $0.period == start.addingTimeInterval(3600)..<dryWindow.until
        })
        let (wetWithHole, wetWindow) = try read([wet], from: 0, to: 2)
        XCTAssertEqual(AssistantPresentation.precipitationTiming(wetWithHole, window: wetWindow).state, .wet)
        XCTAssertNil(AssistantPresentation.precipitationTiming(wetWithHole, window: wetWindow).onset)
        XCTAssertTrue(wetWithHole.gaps.contains {
            $0.metric == .precipitationType && $0.reason == .gap && $0.period == wetWindow.from..<start.addingTimeInterval(3600)
        })
        XCTAssertEqual(wetWithHole.facts.first?.credit, "Korea Meteorological Administration")

        let (priorOnly, _) = try read([dry], from: 1, to: 2)
        XCTAssertTrue(priorOnly.facts.isEmpty)
        let (amountOnly, amountWindow) = try read([dry, .object(amount)], from: 1, to: 2)
        XCTAssertEqual(amountOnly.facts.map(\.metric), [.precipitationAmount])
        XCTAssertEqual(AssistantPresentation.precipitationTiming(amountOnly, window: amountWindow).state, .unknown)

        let (transition, transitionWindow) = try read([dry, wet], from: 1, to: 2)
        XCTAssertEqual(AssistantPresentation.precipitationTiming(transition, window: transitionWindow).onset, transitionWindow.from)
        var changedCycle = transition
        let priorIndex = try XCTUnwrap(changedCycle.facts.firstIndex { $0.value == .category("dry") })
        changedCycle.facts[priorIndex].issuedAt = now
        XCTAssertNil(AssistantPresentation.precipitationTiming(changedCycle, window: transitionWindow).onset)
        let (clipped, clippedWindow) = try read([dry, wet], from: 1.5, to: 2)
        XCTAssertEqual(AssistantPresentation.precipitationTiming(clipped, window: clippedWindow).firstWet, clippedWindow.from)
        XCTAssertNil(AssistantPresentation.precipitationTiming(clipped, window: clippedWindow).onset)

        let conflictRow = try XCTUnwrap(wet.objectValue).setting("pty", .number(JSONNumber(0)))
        let (conflicting, conflictWindow) = try read([dry, wet, .object(conflictRow), rows[2]], from: 1, to: 3)
        XCTAssertEqual(AssistantPresentation.precipitationTiming(conflicting, window: conflictWindow).state, .unknown)
        XCTAssertTrue(conflicting.gaps.contains { $0.metric == .precipitationType && $0.reason == .coverageMismatch })
    }

    func testVCAbsentZoneOnlyMarksRequestedCivilEvidence() throws {
        let wire = try JSONValue.parse(Data("""
            {"source":"VC","location":{"lat":40.7,"lon":-74},"units":{"temperatureUnit":"C","airUnit":"airnow"},
             "pubDate":{"VC":"2026-11-01T04:00:00Z"},"hourlyDetails":[{"at":"2026-11-01T05:00:00Z","uvIndex":2}],
             "thisTime":[{"stnDateTime":"2026.11.01 00:01","dateObj":"2026-11-01T00:01:00-04:00","t1h":15}],
             "airInfo":{"source":"visualcrossing","last":{"dataTime":"2026.11.01 00:00","pm25Value":0}}}
            """.utf8))
        let point = AssistantWeatherReader.Point(lat: 40.7, lon: -74, country: "US")
        let now = try date(.string("2026-11-01T04:05:00Z"))
        let at = try date(.string("2026-11-01T05:00:00Z"))
        let zone = "America/New_York"
        func read(_ query: AssistantWeatherQuery, time: AssistantTime) throws -> AssistantEvidence {
            let window = try AssistantWindow.resolve(time, at: now, zone: zone)
            return AssistantWeatherReader.read(wire, point: point, query: query, window: window, at: now,
                                               approvedSources: ["VC", "visualcrossing"])
        }
        let hourly = try read(.init(.weather, metrics: [.uv]), time: .instant(at))
        XCTAssertEqual(hourly.facts.map(\.value), [.number(2)])
        XCTAssertFalse(hourly.gaps.contains { $0.reason == .unknownZone })
        for query in [AssistantWeatherQuery(.weather, view: .daily, metrics: [.uv]),
                      .init(.weather, life: true, metrics: [.uv]), .init(.weather, briefing: true, metrics: [.uv])] {
            let daily = try read(query, time: .civil(day: "today"))
            XCTAssertTrue(daily.gaps.contains { $0.reason == .unknownZone && $0.metric == .uv })
            XCTAssertFalse(daily.gaps.contains { $0.metric != .uv })
        }
        let observation = try read(.init(.weather, metrics: [.temperature]), time: .now)
        XCTAssertEqual(observation.facts.first?.observedAt, now.addingTimeInterval(-240))
        XCTAssertEqual(observation.facts.first?.value, .number(15))
        XCTAssertFalse(observation.gaps.contains { $0.reason == .unknownZone })
        let air = try read(.init(.air, pollutant: .pm25, air: .airnow), time: .now)
        XCTAssertTrue(air.facts.isEmpty)
        XCTAssertTrue(air.gaps.contains { $0.reason == .unknownZone && $0.metric == .pm25 })
        XCTAssertFalse(air.gaps.contains { $0.reason == .unknownZone && $0.metric != .pm25 })
    }

    func testVCObservedAirQualifiesSourceCreditScaleAndExpiry() throws {
        let point = AssistantWeatherReader.Point(lat: 40.7, lon: -74, country: "US")
        let observed = try date(.string("2026-11-01T04:00:00Z"))
        let expiry = observed.addingTimeInterval(8 * 3600)
        func read(_ provider: String, approval: String, lastSource: String? = nil, credit: String? = nil,
                  airUnit: String = "airnow", metric: AssistantMetric = .pm25,
                  stamp: String = "2026-11-01T00:00:00-04:00", at: Date) throws -> AssistantEvidence {
            let json = """
                {"source":"VC","location":{"lat":40.7,"lon":-74},"units":{"airUnit":"\(airUnit)"},
                 "airInfo":{"source":"\(provider)","last":{"observedAt":"\(stamp)",
                    "pm25Value":0,"pm25Grade":2,"aqiValue":48,"aqiGrade":2}}}
                """
            var raw = try XCTUnwrap(JSONValue.parse(Data(json.utf8)).objectValue)
            var selected = try XCTUnwrap(raw["airInfo"]?.objectValue)
            var last = try XCTUnwrap(selected["last"]?.objectValue)
            last["source"] = lastSource.map(JSONValue.string)
            last["attribution"] = credit.map(JSONValue.string)
            selected["last"] = .object(last)
            raw["airInfo"] = .object(selected)
            let window = try AssistantWindow.resolve(.now, at: at, zone: "America/New_York")
            return AssistantWeatherReader.read(.object(raw), point: point, query: .init(.air, pollutant: metric, air: .airnow),
                                               window: window, at: at, approvedSources: ["VC", approval])
        }
        let now = observed.addingTimeInterval(60)
        for (source, approval, label) in [("google", "google_air", "Google Air Quality"),
                                          ("openweather", "openweather", "OpenWeather"),
                                          ("visualcrossing", "visualcrossing", "Visual Crossing")] {
            let valid = try read(source, approval: approval, at: now)
            XCTAssertEqual(valid.facts.map(\.value), [.number(0), .number(2)], source)
            XCTAssertEqual(valid.facts.map(\.source), [source, source])
            XCTAssertEqual(valid.facts.map(\.credit), [label, label])
            XCTAssertEqual(valid.facts.map(\.expiresAt), [expiry, expiry])
            XCTAssertTrue(valid.gaps.isEmpty, source)
            XCTAssertEqual(try read(source, approval: approval, credit: "Wire credit", at: now).facts.map(\.credit),
                           ["Wire credit", "Wire credit"])
            XCTAssertTrue(try read(source, approval: "unapproved", at: now).facts.isEmpty)
            XCTAssertTrue(try read(source, approval: approval, lastSource: "airkorea", at: now).facts.isEmpty)
            XCTAssertTrue(try read(source, approval: approval, at: expiry).facts.isEmpty)
            XCTAssertTrue(try read(source, approval: approval, at: observed.addingTimeInterval(-1)).facts.isEmpty)
            XCTAssertEqual(try read(source, approval: approval, airUnit: "aqicn", at: now).facts.map(\.metric), [.pm25])
            XCTAssertTrue(try read(source, approval: approval, airUnit: "aqicn", metric: .aqi, at: now).facts.isEmpty)
        }
        XCTAssertTrue(try read("google", approval: "google", at: now).facts.isEmpty)
        XCTAssertTrue(try read("google_air", approval: "google_air", at: now).facts.isEmpty)
        XCTAssertTrue(try read("waqi", approval: "waqi", metric: .aqi, at: now).facts.isEmpty)
        XCTAssertTrue(try read("waqi", approval: "waqi", credit: " ", metric: .aqi, at: now).facts.isEmpty)
        XCTAssertTrue(try read("waqi", approval: "waqi", credit: "Station and WAQI", at: now).facts.isEmpty)
        XCTAssertEqual(try read("waqi", approval: "waqi", credit: "Station and WAQI", metric: .aqi, at: now)
            .facts.map(\.value), [.number(48), .number(2)])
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

    func testBundledCatalogResolvesAdvertisedAndLocalizedNames() {
        let examples = [
            ("seoul", ["Seoul", "서울", "Seúl", "ソウル", "Seul", "Séoul", "서울특별시"]),
            ("busan", ["Busan", "부산", "釜山"]),
            ("tokyo", ["Tóquio"]),
            ("new-york", ["Nova Iorque", "New York City"]),
            ("paris-disneyland", ["Disneyland Paris", "Disneyland París", "ディズニーランド・パリ",
                                  "Disneyland de Paris", "파리 디즈니랜드"]),
        ]
        for (id, names) in examples {
            for name in names {
                guard case .matched(let place) = AssistantCatalog.bundled.resolve(name: name) else {
                    XCTFail("Unresolved discovery place: \(name)")
                    continue
                }
                XCTAssertEqual(place.id, id, name)
            }
        }
    }

    func testCompoundPrivateLocalitiesFailCatalogAndNativeLookupValidation() throws {
        let denied = ["home, Seoul", "Seoul、学校", "Paris； BUREAU ", "büro／Berlin",
                      "Jeolla， ＨＯＭＥ ", "Paris; mi casa", "사무실"]
        let allowed = "Seoul National University, Seoul"
        let aliases = JSONValue.array((denied + [allowed]).map(JSONValue.string)).jsonText
        let row = """
            {"id":"public-park","label":"Public Park","country":"KR","zone":"Asia/Seoul",
             "lat":37.5,"lon":127,"resolution":"exact","locality":"Seoul","localityAliases":\(aliases)}
            """
        let place = try JSONDecoder().decode(AssistantPublicPlace.self, from: Data(row.utf8))
        let catalog = AssistantCatalog(places: [place])
        for locality in denied {
            guard case .unavailable(.unknownName) = catalog.resolve(name: "Public Park", locality: locality) else {
                XCTFail("Catalog admitted private locality \(locality)")
                continue
            }
        }
        for locality in denied {
            XCTAssertNil(AssistantPublicLookup.Name(language: "en", query: "Public Park", locality: locality), locality)
        }
        guard case .matched = catalog.resolve(name: "Public Park", locality: allowed) else { return XCTFail(allowed) }
        XCTAssertNotNil(AssistantPublicLookup.Name(language: "en", query: "Public Park", locality: allowed))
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
        let aliases = ["  ＯＦＦＩＣＥ  ", "사무실", "학교", "Ｃａｓａ", "ＭＡＩＳＯＮ", "BU\u{0308}RO",
                       "my home", "회사", "自宅", "mi trabajo"]
        for input in aliases {
            XCTAssertNil(AssistantPublicLookup.Name(language: "en", query: input), input)
            XCTAssertNil(AssistantPublicLookup.Name(language: "en", query: "Public University", locality: input), input)
        }
        XCTAssertNotNil(AssistantPublicLookup.Name(language: "en", query: "Seoul National University"))
        for input in ["서울 37.5, 127", "https://example.test"] {
            XCTAssertNil(AssistantPublicLookup.Name(language: "en", query: input), input)
        }
        for url in ["http://lookup.example.test", "https://lookup.example.test/path", "https://user@lookup.example.test"] {
            XCTAssertNil(AssistantPublicLookup(origin: try XCTUnwrap(URL(string: url)), enabled: true,
                                               authorize: { _, _ in nil }, transport: send))
        }
    }
}

extension WeatherAssistantTests {
    func testPollenPresentationInEveryAnswerLanguage() throws {
        let from = try date(.string("2026-12-31T15:00:00Z"))
        let until = from.addingTimeInterval(86400)
        let window = try AssistantWindow.resolve(.interval(from, until), at: from, zone: "Asia/Seoul")
        let plants = [
            "ALDER", "ASH", "BIRCH", "COTTONWOOD", "ELM", "MAPLE", "OLIVE", "JUNIPER",
            "OAK", "PINE", "CYPRESS_PINE", "HAZEL", "GRAMINALES", "RAGWEED", "MUGWORT",
            "JAPANESE_CEDAR", "JAPANESE_CYPRESS",
        ]
        let languages = [
            ("en", "Pollen", "Oak", "Trees", "Reading unavailable", ["None", "Very low", "Low", "Moderate", "High", "Very high"]),
            ("es", "Polen", "Roble", "Árboles", "Lectura no disponible", ["Ninguno", "Muy bajo", "Bajo", "Moderado", "Alto", "Muy alto"]),
            ("ja", "花粉", "オーク", "樹木", "データを取得できません", ["なし", "非常に少ない", "少ない", "普通", "多い", "非常に多い"]),
            ("de", "Pollen", "Eiche", "Bäume", "Messwert nicht verfügbar", ["Keine", "Sehr niedrig", "Niedrig", "Mäßig", "Hoch", "Sehr hoch"]),
            ("pt", "Pólen", "Carvalho", "Árvores", "Leitura indisponível", ["Nenhum", "Muito baixo", "Baixo", "Moderado", "Alto", "Muito alto"]),
            ("fr", "Pollen", "Chêne", "Arbres", "Mesure indisponible", ["Aucun", "Très faible", "Faible", "Modéré", "Élevé", "Très élevé"]),
            ("ko", "꽃가루", "참나무", "나무", "측정값 없음", ["없음", "매우 낮음", "낮음", "보통", "높음", "매우 높음"]),
        ]
        for (language, generic, oak, tree, noReading, levels) in languages {
            let formatter = AssistantPresentation(languages: [language])
            func answer(_ code: String) -> String {
                var evidence = AssistantEvidence()
                evidence.facts = [.init(id: "fixture", metric: .pollen, value: .category(code),
                    unit: "category", source: "Fixture", credit: "Fixture", coverage: .aggregate,
                    basis: .forecast, from: from, until: until, retrievedAt: from, expiresAt: until)]
                let text = formatter.weather(evidence, window: window, operation: .weather)
                XCTAssertFalse(text.contains(code), "\(language): \(text)")
                return text
            }
            for grade in 0...3 {
                XCTAssertTrue(answer("kma_oak_grade_\(grade)").contains("\(oak): \(levels[grade + 2])"))
            }
            for (index, level) in levels.enumerated() {
                XCTAssertTrue(answer("type_TREE_index_\(index)").contains("\(tree): \(level)"))
                XCTAssertTrue(answer("plant_NOT_LISTED_index_\(index)").contains("\(generic): \(level)"))
                for plant in plants {
                    let text = answer("plant_\(plant)_index_\(index)")
                    XCTAssertTrue(text.contains(": \(level)"), text)
                    XCTAssertFalse(text.contains("\(generic): \(level)"), "\(language) \(plant): \(text)")
                }
            }
            for malformed in ["plant_OAK_index_6", "plant_oak_index_1", "kma_oak_grade_4"] {
                XCTAssertTrue(answer(malformed).contains(noReading))
            }
        }
    }
}

extension WeatherAssistantTests {
    func testDomesticMidnightRowsAndHalfOpenWindows() throws {
        let midnight = try vector("domestic-midnight")
        let korea = try XCTUnwrap(try vector("weather-wire")["korea"]?.objectValue)
        let zone = "Asia/Seoul"
        let point = AssistantWeatherReader.Point(lat: 37.5, lon: 127, country: "KR")
        for episode in [midnight, try XCTUnwrap(midnight["skippedMidnight"])] {
            let now = try date(episode["requestAt"])
            let dry = try date(episode["dryAt"])
            let wet = try date(episode["wetAt"])
            let until = try date(episode["until"])
            let wetLocalDate = try XCTUnwrap(episode["wetLocalDate"]?.stringValue)
            let dryLocalDate = try XCTUnwrap(episode["dryLocalDate"]?.stringValue)
            let windows: [(Date, Date, AssistantPresentation.PrecipitationState)] = [
                (dry, until, .wet), (wet, until, .wet), (dry, wet, .dry)
            ]
            for rows in try XCTUnwrap(episode["rows"]?.arrayValue) {
                let raw = JSONValue.object(korea.setting("shortest", rows)
                    .setting("shortestPubDate", try XCTUnwrap(episode["issue"])))
                for (from, end, expected) in windows {
                    let window = try AssistantWindow.resolve(.interval(from, end), at: now, zone: zone)
                    let evidence = AssistantWeatherReader.read(raw, point: point, query: .init(.precipitation),
                        window: window, at: now, approvedSources: ["KMA"])
                    let timing = AssistantPresentation.precipitationTiming(evidence, window: window)
                    XCTAssertEqual(timing.state, expected, "\(rows)")
                    XCTAssertEqual(timing.onset, expected == .wet ? wet : nil, "\(rows)")
                    XCTAssertEqual(window.endLocalDate, expected == .wet ? wetLocalDate : dryLocalDate)
                }
            }
        }
        let until = try date(midnight["until"])
        for item in try XCTUnwrap(midnight["observations"]?.arrayValue) {
            let expected = try item["at"]?.stringValue.map { try date(.string($0)) }
            let now = expected ?? until
            let row = try XCTUnwrap(item["row"]?.objectValue)
            let raw = JSONValue.object(korea.setting("current", .object(row.setting("t1h", .number(JSONNumber(2)))))
                .setting("currentPubDate", try XCTUnwrap(item["published"])))
            let window = try AssistantWindow.resolve(.now, at: now, zone: zone)
            let evidence = AssistantWeatherReader.read(raw, point: point, query: .init(.weather),
                window: window, at: now, approvedSources: ["KMA"])
            XCTAssertEqual(evidence.facts.first { $0.metric == .temperature && $0.basis == .observed }?.observedAt,
                expected, "\(row)")
        }
        XCTAssertThrowsError(try AssistantWindow.resolve(.civil(day: "2026-12-31", clock: "24:00"),
            at: until, zone: zone))
    }
}

extension WeatherAssistantTests {
    func testSharedPrivacyVectorsAtThePublicLookupBoundary() async throws {
        let vectors = try vector("public-lookup-privacy")
        let savedLabels = try XCTUnwrap(vectors["savedPlaces"]?.arrayValue).flatMap {
            [$0["name"]?.stringValue, $0["address"]?.stringValue].compactMap { $0 }
        }
        let origin = try XCTUnwrap(URL(string: "https://lookup.example.test"))
        let now = try date(.string("2026-12-31T04:00:00Z"))
        let grants = PublicLookupRequests()
        let transports = PublicLookupRequests()
        let client = try XCTUnwrap(AssistantPublicLookup(origin: origin, enabled: true, authorize: { _, name in
            await grants.append(URLRequest(url: origin))
            return .init(bearer: "test-only-bearer", audience: origin, caller: "fixture", selectionScope: "fixture-flow",
                         boundName: name, issuedAt: now, expiresAt: now.addingTimeInterval(60))
        }, transport: { request in
            await transports.append(request)
            throw AssistantReason.offline
        }, clock: { now }))
        for group in ["saved", "aliases", "coordinates", "public"] {
            let expected = group == "public" ? 1 : 0
            var places = try XCTUnwrap(vectors[group]?.arrayValue).map {
                (try XCTUnwrap($0["name"]?.stringValue), $0["locality"]?.stringValue)
            }
            if group == "public" {
                places += [("Gate No.5/12", nil), ("Pier No.5 3rd Ave", nil)]
            }
            for (name, locality) in places {
                let beforeGrant = await grants.items.count
                let beforeTransport = await transports.items.count
                if let request = AssistantPublicLookup.Name(language: "en", query: name, locality: locality,
                                                           savedLabels: savedLabels) {
                    _ = await client.resolve(request, optedIn: true)
                }
                let grantCount = await grants.items.count
                let transportCount = await transports.items.count
                XCTAssertEqual(grantCount - beforeGrant, expected, name)
                XCTAssertEqual(transportCount - beforeTransport, expected, name)
            }
        }
    }
}
