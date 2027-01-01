import Foundation
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage

/// The weather requests (IN-08, #2957) on a virtual clock: the attempts, gaps and timeouts of `_retryGetHttp` against the
/// Cordova code run in JavaScriptCore (Golden/weather-timed.json, ios/tools/weather/generate.py), the request path, unit
/// parameters and `Accept-Language`, the address fallbacks with the gateway's 501, and the ten-minute gate.
extension ClockedDataTests {
@MainActor
struct WeatherRequestTests {
    static let server = "https://server.test.invalid"

    @Test func rejectedSupplementDoesNotQualifyAsAReplacement() throws {
        let now = try #require(ISO8601DateFormatter().date(from: "2026-12-14T00:00:00Z"))
        let stamp = ForecastPresentation.milliseconds(now)
        let scope = ForecastSelectionScope(placeId: "Paris", country: "FR", generation: "1", language: "fr-FR",
                                           airUnit: "airnow", version: TWModel.apiVersion, status: "live")
        let air = SelectionTarget(product: .air, lat: 48.85, lon: 2.35, language: "fr-FR", units: "", key: "1")
        let pollen = SelectionTarget(product: .pollen, lat: 48.85, lon: 2.35, language: "fr-FR", units: "", key: "1")
        let airPayload = try JSONValue.parse(Data("""
            {"source":"openweather","attribution":"OpenWeather","retrievedAt":"2026-12-14T00:00:00Z",
             "rows":[{"at":"2026-12-14T02:00:00Z","indexes":{"owm":4},"pollutants":{"pm25":20}}]}
            """.utf8))
        let pollenText = """
            {"source":"google","attribution":"Google Maps","region":"FR","retrievedAt":"2026-12-14T00:00:00Z",
             "days":[{"dateUtc":"2026-12-14","plants":[{"code":"BIRCH","index":4}]}]}
            """
        let pollenPayload = try JSONValue.parse(Data(pollenText.utf8))
        let foreign = try JSONValue.parse(Data(pollenText.replacingOccurrences(of: "\"FR\"", with: "\"ES\"").utf8))
        #expect(ForecastPresentation.canReplace(airPayload, target: air, scope: scope, at: stamp + 3_599_999))
        #expect(!ForecastPresentation.canReplace(airPayload, target: air, scope: scope, at: stamp + 3_600_000))
        #expect(ForecastPresentation.canReplace(pollenPayload, target: pollen, scope: scope, at: stamp))
        #expect(!ForecastPresentation.canReplace(foreign, target: pollen, scope: scope, at: stamp))
    }

    private func behaviors(_ c: JSONValue, body: Data) -> [ScriptedWeatherHTTP.Behavior] {
        (c["behaviors"]?.arrayValue ?? []).map { b in
            if let ms = b["answer"]?.numberValue { return .answer(Int64(ms.double), body) }
            if let ms = b["fail"]?.numberValue { return .fail(Int64(ms.double), Int(b["status"]?.numberValue?.double ?? 0)) }
            return .hang
        }
    }

    /// Every V08 case of the golden: the attempts start at the Cordova times and the first to settle decides, with its
    /// time and outcome (a body, an error status, or the 10 s timeout: status -1 in Cordova). Legacy attempts that start
    /// after the promise settled (A06) are not sent: the native client cancels the others once one settled.
    @Test func attemptsAndTimeoutsMatchTheCordovaWrapper() async throws {
        let golden = try WeatherFixtures.golden()
        let cases = try #require(golden["retry"]?.arrayValue)
        #expect(cases.count == 10)
        for c in cases {
            let name = s(c["name"])
            let clock = VirtualClock()
            let http = ScriptedWeatherHTTP(clock: clock, behaviors(c, body: Data("{}".utf8)))
            let url = URL(string: "\(Self.server)/weather/v000903/coord/37.5665,126.978")!
            let done = Done()
            let task = Task { () -> (Result<Data, any Error>, Int64) in
                let r = await firstSettled(attempts: WeatherRequests.attempts, gap: WeatherRequests.attemptGap,
                                           timeout: WeatherRequests.timeout, clock: clock) {
                    try await http.get(url, headers: [:])
                }
                let at = clock.elapsed
                done.set()
                return (r, at)
            }
            // One deadline at a time, and no further while the request may be settling: the settle time is exact even
            // when the machine is busy.
            await clock.quiesce()
            _ = await eventually(30) { clock.nextDeadline != nil || done.value }
            while !done.value, let next = clock.nextDeadline {
                await clock.advance(to: next)
                for _ in 0..<40 where !done.value { try? await Task.sleep(for: .milliseconds(5)) }
            }
            let (result, at) = await task.value
            let settled = try #require(c["settled"])
            let settledAt = Int64(try #require(settled["at"]?.numberValue).double)
            #expect(at == settledAt, "\(name): settled at \(at), Cordova \(settledAt)")
            let legacy = (c["attempts"]?.arrayValue ?? []).map { Int64($0["at"]!.numberValue!.double) }
            let sent = legacy.filter { $0 < settledAt }
            #expect(http.attempts.map(\.at) == sent, "\(name): attempts \(http.attempts.map(\.at)), Cordova \(legacy)")
            #expect((c["attempts"]?.arrayValue ?? []).allSatisfy { $0["timeout"]?.numberValue?.double == 10_000 }, "\(name): timeout")
            switch (s(settled["outcome"]), result) {
            case ("resolved", .success): break
            case ("rejected", .failure(let error)):
                let code = Int(settled["code"]?.numberValue?.double ?? 0)
                if code == -1 {
                    #expect(error is AttemptTimeout, "\(name): the timeout")
                } else {
                    #expect((error as? URLSessionGet.StatusError)?.status == code, "\(name): status \(code)")
                }
            default:
                Issue.record("\(name): \(result), Cordova \(settled.jsonText)")
            }
            // Once one attempt settled, every other one still running was cancelled.
            await clock.quiesce()
            #expect(clock.pendingSleeps == 0, "\(name): nothing left waiting")
        }
    }

    /// The repository's request: the coordinate path with the unit parameters in `Units.getAllUnits()` order and
    /// `airForecastSource=kaq`, and the WebView's `Accept-Language`; the attempts of `_retryGetHttp`.
    @Test func theWeatherRequestCarriesUnitsAndLanguage() async throws {
        let clock = VirtualClock()
        let http = ScriptedWeatherHTTP(clock: clock, [.hang, .answer(100, try WeatherFixtures.body("kma-seoul"))])
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
        var units = koreanUnits
        units.temperatureUnit = "F"
        units.windSpeedUnit = "km/h"
        let task = Task { await repository.load(seoul, units: units, acceptLanguage: "ko-KR,ko;q=0.9", force: false) }
        #expect(await due(clock, within: 2000) { http.attempts.count == 1 }, "the first attempt and the second's start wait")
        await clock.advance(to: 30_000)
        let result = await task.value
        guard case .loaded(let key, let entry, _) = result else { Issue.record("not loaded: \(result)"); return }
        #expect(key == "coord:37.56,126.98")
        #expect(entry.weather["currentWeather"] != nil)
        #expect(http.attempts.map(\.at) == [0, 2000])
        for attempt in http.attempts {
            #expect(attempt.url.absoluteString == "\(Self.server)/weather/v000903/coord/37.56,126.98?temperatureUnit=F"
                    + "&windSpeedUnit=km/h&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit=airkorea&airForecastSource=kaq")
            #expect(attempt.headers == ["Accept-Language": "ko-KR,ko;q=0.9"])
        }
        #expect(http.cancelled == [1], "the first attempt is cancelled once the second answered")
    }

    /// A saved place without coordinates: a Korean address uses the KMA town route; a free-form address the
    /// `/weather/v000903/addr/` route, which the gateway answers with HTTP 501: one attempt (the failure clears the next
    /// attempt's timer), then the failure the Cordova app reports with the retry confirmation. No location and no
    /// address: nothing is requested and the load fails (`invalid_input`).
    @Test func addressFallbacksAndThe501() async throws {
        let clock = VirtualClock()
        let body = try WeatherFixtures.body("kma-seoul")
        let http = ScriptedWeatherHTTP(clock: clock) { url in
            url.path.hasPrefix("/weather/v000903/addr/") ? .fail(150, 501) : .answer(80, body)
        }
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
        let korean = Place(currentPosition: false, disable: false, name: "명동", address: "대한민국 서울특별시 중구 명동")
        let task = Task { await repository.load(korean, units: koreanUnits, acceptLanguage: "ko-KR,ko;q=0.9", force: false) }
        #expect(await due(clock, within: 80) { http.attempts.count == 1 })
        await clock.advance(by: 30_000)
        let loaded = await task.value
        guard case .loaded(_, _, let place) = loaded else { Issue.record("not loaded: \(loaded)"); return }
        #expect(http.attempts.first?.url.absoluteString == "\(Self.server)/v000903/kma/addr/"
                + "%EC%84%9C%EC%9A%B8%ED%8A%B9%EB%B3%84%EC%8B%9C/%EC%A4%91%EA%B5%AC/%EB%AA%85%EB%8F%99?temperatureUnit=C"
                + "&windSpeedUnit=m/s&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit=airkorea&airForecastSource=kaq")
        #expect(place.location != nil, "a saved place without a location takes the response's (#1971)")

        let freeForm = Place(currentPosition: false, disable: false, name: "Abbey Road", address: "United Kingdom London Abbey Road")
        let before = http.attempts.count
        let failing = Task { await repository.load(freeForm, units: koreanUnits, acceptLanguage: "en-US,en;q=0.9", force: false) }
        #expect(await due(clock, within: 150) { http.attempts.count == before + 1 })
        await clock.advance(by: 30_000)
        let failed = await failing.value
        let sent = http.attempts.dropFirst(before)
        #expect(sent.count == 1, "the 501 settles the request before a second attempt")
        #expect(sent.first?.url.absoluteString.hasPrefix("\(Self.server)/weather/v000903/addr/United%20Kingdom%20London%20Abbey%20Road?temperatureUnit=C") == true)
        guard case .failed(let network, _) = failed else { Issue.record("not failed: \(failed)"); return }
        #expect(network)

        let nowhere = Place(currentPosition: false, disable: false, name: "x")
        let count = http.attempts.count
        guard case .failed(false, false) = await repository.load(nowhere, units: koreanUnits, acceptLanguage: "ko", force: true) else {
            Issue.record("a place without location or address must fail")
            return
        }
        #expect(http.attempts.count == count, "nothing requested")
    }

    /// Without the private server URL nothing is requested; the load fails as a request without a server does.
    @Test func noServerNoRequest() async {
        let clock = VirtualClock()
        let http = ScriptedWeatherHTTP(clock: clock)
        let repository = WeatherRepository(baseURL: nil, cacheDirectory: nil, http: http, clock: clock)
        let result = await repository.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: false)
        guard case .failed(true, false) = result else { Issue.record("\(result)"); return }
        #expect(http.attempts.isEmpty)
    }

    /// `canLoadCity` against the Cordova WeatherInfo in JavaScriptCore: a place loaded in this process loads again only
    /// more than ten minutes later; `reloadCity` lets it load at once; a disabled place never loads.
    @Test func theTenMinuteGateMatchesWeatherInfo() async throws {
        let golden = try WeatherFixtures.golden()
        let cases = try #require(golden["gate"]?.arrayValue)
        let places = [Place.currentPositionPlaceholder, seoul, london]
        let body = try WeatherFixtures.body("kma-seoul")
        for c in cases {
            let clock = VirtualClock()
            let http = ScriptedWeatherHTTP(clock: clock) { _ in .answer(0, body) }
            let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
            var answers: [Bool] = []
            for step in c["steps"]?.arrayValue ?? [] {
                await clock.advance(to: Int64(step["at"]!.numberValue!.double))
                let index = int(step["index"])
                switch s(step["op"]) {
                case "update":
                    let task = Task { await repository.load(places[index], units: koreanUnits, acceptLanguage: "ko", force: true) }
                    await clock.quiesce()
                    guard case .loaded = await task.value else { Issue.record("\(s(c["name"])): update"); return }
                case "reload":
                    repository.invalidate(places[index])
                default:
                    // An index outside the places: no place, nothing loads (`canLoadCity` answers false).
                    answers.append(places.indices.contains(index) ? repository.canLoad(places[index]) : false)
                }
            }
            let expected = (c["results"]?.arrayValue ?? []).map { $0["canLoad"]?.boolValue == true }
            #expect(answers == expected, "\(s(c["name"])): \(answers), Cordova \(expected)")
        }
    }

    /// A late response applies to the place that requested it (V09, the A01 fix): Seoul's slow answer arrives after the
    /// selection moved to London and London's answer; it updates Seoul's entry only. Of two requests for one place, only
    /// the latest counts: the older one's answer, arriving last, is superseded.
    @Test func lateResponsesApplyToTheirOwnPlace() async throws {
        let clock = VirtualClock()
        let seoulBody = try WeatherFixtures.body("kma-seoul")
        let londonBody = try WeatherFixtures.body("vc-london")
        let http = ScriptedWeatherHTTP(clock: clock) { url in
            url.path.contains("37.56,126.98") ? .answer(1500, seoulBody) : .answer(300, londonBody)
        }
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
        let first = Task { await repository.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: false) }
        #expect(await due(clock, within: 1500) { http.attempts.count == 1 })
        await clock.advance(by: 100)
        let second = Task { await repository.load(london, units: koreanUnits, acceptLanguage: "ko", force: false) }
        #expect(await due(clock, within: 300) { http.attempts.count == 2 })
        await clock.advance(by: 400)
        guard case .loaded(let londonKey, _, _) = await second.value else { Issue.record("London"); return }
        #expect(repository.weather[londonKey] != nil && repository.weather["coord:37.56,126.98"] == nil)
        await clock.advance(by: 2000)
        guard case .loaded(let seoulKey, let entry, _) = await first.value else { Issue.record("Seoul"); return }
        #expect(seoulKey == "coord:37.56,126.98")
        #expect(entry.weather["source"]?.stringValue == "KMA")
        #expect(repository.weather[londonKey]?.weather["source"]?.stringValue == "VC", "London keeps its own weather")

        // Two requests for Seoul: the first answers last and counts for nothing.
        let slow = ScriptedWeatherHTTP(clock: clock, [.answer(1500, seoulBody), .answer(200, seoulBody)])
        let again = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: slow, clock: clock)
        let older = Task { await again.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: true) }
        #expect(await due(clock, within: 1500) { slow.attempts.count == 1 })
        await clock.advance(by: 100)
        let newer = Task { await again.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: true) }
        #expect(await due(clock, within: 200) { slow.attempts.count == 2 })
        await clock.advance(by: 3000)
        guard case .loaded = await newer.value else { Issue.record("newer"); return }
        guard case .superseded = await older.value else { Issue.record("older must be superseded"); return }
        #expect(again.loading.isEmpty)
    }

    @Test func rankedPairSurvivesCacheAndTracksValidity() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("tw-ranked-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let original = try #require(try JSONValue.parse(WeatherFixtures.body("kma-seoul")).objectValue)
        let current = try #require(original["current"]?.objectValue)
        let clock = VirtualClock()
        let now = clock.now.timeIntervalSince1970
        let warning = "수원시 대설경보"
        let range = "최고 9℃, 최저 3℃"
        let ranked = current.setting("summaryWeather", "흐림")
            .setting("summary1st", .string(warning)).setting("summary2nd", .string(range))
            .setting("summary1stMeta", .object(JSONObject([
                ("kind", "warning"), ("id", "kr:20261114:snow:heavy"),
                ("validFrom", .number(now)), ("expiresAt", .number(now + 60)),
            ])))
            .setting("summary2ndMeta", .object(JSONObject([
                ("kind", "range"), ("id", "kr:20261114:range"),
                ("validFrom", .number(now)), ("expiresAt", .number(now + 60)),
            ])))
        let body = Data(original.setting("current", .object(ranked)).jsonValue.jsonText.utf8)
        let degraded = Data(JSONValue.object(original.setting("current", .object(current.setting("summaryWeather", "흐림")))).jsonText.utf8)
        let http = ScriptedWeatherHTTP(clock: clock, [.answer(0, body), .answer(0, degraded)])
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: dir, http: http, clock: clock)
        guard case .loaded(_, let live, _) = await repository.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: true) else {
            Issue.record("ranked fixture did not load"); return
        }
        let restored = WeatherRepository(baseURL: nil, cacheDirectory: dir, http: http, clock: clock)
        let request = try #require(WeatherRepository.summaryRequest(seoul, koreanUnits, "ko"))
        var fahrenheit = koreanUnits
        fahrenheit.temperatureUnit = "F"
        var unknown = seoul
        unknown.country = nil
        var foreign = seoul
        foreign.country = "GB"
        for entry in [live, try #require(restored.cached(seoul))] {
            #expect(entry.summaryRequest == request)
            let matching = cityRecord(seoul, entry, summaryRequest: request)
            #expect(matching["currentWeather"]?["summary2nd"]?.stringValue == range)
            for type in [ForecastType.short, .mid] {
                var scope = ForecastScope(type: type, metrics: ChartMetrics(bodyWidth: 375, bodyHeight: 667),
                                          fahrenheit: false, photoTheme: false,
                                          yesterday: YesterdayText(same: "", than: ""), expandShortChart: false)
                scope.apply(matching, hasPush: false, now: Date(timeIntervalSince1970: now))
                #expect(scope.summary?.stringValue == warning)
                #expect(scope.summaryExpiresAt == Date(timeIntervalSince1970: now + 60))
                scope.apply(matching, hasPush: false, now: Date(timeIntervalSince1970: now + 60))
                #expect(scope.summary?.stringValue == "흐림")
            }
            #expect(cityRecord(unknown, entry, summaryRequest: request)["country"]?.stringValue == "KR")
            let foreignRecord = cityRecord(foreign, entry, summaryRequest: request)
            #expect(foreignRecord["country"]?.stringValue == "GB")
            #expect(foreignRecord["currentWeather"]?["summary1st"] == nil)
            for (place, key) in [
                (seoul, nil), (seoul, WeatherRepository.summaryRequest(seoul, koreanUnits, "en")),
                (seoul, WeatherRepository.summaryRequest(seoul, fahrenheit, "ko")),
                (london, WeatherRepository.summaryRequest(london, koreanUnits, "ko")),
            ] {
                let mismatch = cityRecord(place, entry, summaryRequest: key)["currentWeather"]
                #expect(RankedForecast.keys.allSatisfy { mismatch?[$0] == nil })
                #expect(mismatch?["summaryWeather"]?.stringValue == "흐림")
            }
        }
        let inherited = WeatherRepository.merge(live.weather, JSONObject())["currentWeather"]
        #expect(RankedForecast.keys.allSatisfy { inherited?[$0] == nil })
        #expect(inherited?["summaryWeather"] == "흐림")
        await clock.advance(by: 60_000)
        guard case .skipped = await repository.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: false) else {
            Issue.record("local validity does not shorten the network gate"); return
        }
        await clock.advance(by: 540_001)
        guard case .loaded = await repository.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: false) else {
            Issue.record("normally eligible refresh did not run"); return
        }
        let cold = WeatherRepository(baseURL: nil, cacheDirectory: dir, http: http, clock: clock)
        for entry in [repository.cached(seoul), cold.cached(seoul)] {
            #expect(entry?.summaryRequest == nil)
            #expect(RankedForecast.keys.allSatisfy { entry?.weather["currentWeather"]?[$0] == nil })
            #expect(entry?.weather["currentWeather"]?["summaryWeather"] == "흐림")
        }
    }

    @Test(arguments: [true, false], [true, false])
    func normalizedPlaceKeepsRequestScopedSummary(currentPosition: Bool, ranked: Bool) async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("tw-normalized-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        var place = seoul
        place.currentPosition = currentPosition
        place.location = currentPosition ? Location(lat: 37.55874, long: 126.97732) : nil
        let normalized = Location(lat: 37.56, long: 126.98)
        let original = try #require(try JSONValue.parse(WeatherFixtures.body("kma-seoul")).objectValue)
        let current = try #require(original["current"]?.objectValue).setting("summaryWeather", "흐림")
            .setting("summaryAir", "대기상태가 좋아요")
        let clock = VirtualClock()
        let now = clock.now.timeIntervalSince1970
        let scoped: JSONObject
        if ranked {
            let timing = JSONObject([("validFrom", .number(now)), ("expiresAt", .number(now + 60))])
            scoped = current.setting("summary1st", "15시부터 비").setting("summary2nd", "최고 9℃, 최저 3℃")
                .setting("summary1stMeta", .object(timing.setting("id", "kr:20261114:rain:start-202611141500").setting("kind", "weather")))
                .setting("summary2ndMeta", .object(timing.setting("id", "kr:20261114:range").setting("kind", "range")))
        } else {
            scoped = current.setting("summary", "입동").setting("summaryForDate", "2026-11-14")
        }
        let response = original.setting("current", .object(scoped)).setting("location", .object(JSONObject([
            ("lat", .number(normalized.lat)), ("long", .number(normalized.long)),
        ])))
        let http = ScriptedWeatherHTTP(clock: clock, [.answer(0, Data(response.jsonValue.jsonText.utf8))])
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: dir, http: http, clock: clock)
        guard case .loaded(_, _, let updated) = await repository.load(place, units: koreanUnits, acceptLanguage: "ko", force: false) else {
            Issue.record("fixture must load successfully"); return
        }
        let sent = try #require(http.attempts.first?.url)
        #expect(sent.path.contains(currentPosition ? "/coord/37.55874,126.97732" : "/kma/addr/"))
        #expect(updated.location == normalized)
        let request = try #require(WeatherRepository.summaryRequest(updated, koreanUnits, "ko"))
        #expect(request != WeatherRepository.summaryRequest(place, koreanUnits, "ko"))

        let offline = WeatherRepository(baseURL: nil, cacheDirectory: dir, http: http, clock: clock)
        let memory = try #require(repository.cached(updated))
        let disk = try #require(offline.cached(updated))
        var moved = updated
        moved.location = Location(lat: 37.27, long: 127.01)
        var fahrenheit = koreanUnits
        fahrenheit.temperatureUnit = "F"
        for (store, entry) in [("memory", memory), ("disk", disk)] {
            #expect(entry.summaryRequest == request, "\(store) should bind to the normalized place")
            let record = cityRecord(updated, entry, summaryRequest: request)
            let keys = ranked ? RankedForecast.keys : ["summary"]
            for key in keys {
                #expect(record["currentWeather"]?[key] == scoped[key], "\(store) should retain \(key)")
            }
            let mismatches = [
                (moved, WeatherRepository.summaryRequest(moved, koreanUnits, "ko")),
                (updated, WeatherRepository.summaryRequest(updated, fahrenheit, "ko")),
                (updated, WeatherRepository.summaryRequest(updated, koreanUnits, "en")),
            ]
            for (selection, token) in mismatches {
                let current = cityRecord(selection, entry, summaryRequest: token)["currentWeather"]
                #expect(keys.allSatisfy { current?[$0] == nil })
                #expect(current?["summaryWeather"] == "흐림")
                #expect(current?["summaryAir"] == "대기상태가 좋아요")
            }
        }
        #expect(http.attempts.count == 1, "normalization and cache reads send no additional requests")
    }

    @Test func datedSummaryKeepsItsRequestWhenReopeningOffline() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("tw-summary-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let original = try #require(try JSONValue.parse(WeatherFixtures.body("kma-seoul")).objectValue)
        let current = try #require(original["current"]?.objectValue)
        let marked = current.setting("summary", "입춘").setting("summaryForDate", "2026-02-04")
            .setting("summaryWeather", "흐림")
        let body = Data(JSONValue.object(original.setting("current", .object(marked))).jsonText.utf8)
        let clock = VirtualClock()
        let http = ScriptedWeatherHTTP(clock: clock) { _ in .answer(0, body) }
        let live = WeatherRepository(baseURL: Self.server, cacheDirectory: dir, http: http, clock: clock)
        guard case .loaded = await live.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: true) else {
            Issue.record("failed to load marked fixture"); return
        }
        let offline = WeatherRepository(baseURL: nil, cacheDirectory: dir, http: http, clock: clock)
        let cached = try #require(offline.cached(seoul))
        func summary(_ place: Place, _ units: UnitSettings, _ language: String) -> String? {
            cityRecord(place, cached, summaryRequest: WeatherRepository.summaryRequest(place, units, language))["currentWeather"]?["summary"]?.stringValue
        }
        var fahrenheit = koreanUnits
        fahrenheit.temperatureUnit = "F"
        #expect(summary(seoul, koreanUnits, "ko") == "입춘")
        let request = WeatherRepository.summaryRequest(seoul, koreanUnits, "ko")
        let restored = cityRecord(seoul, cached, summaryRequest: request)
        let midnight = try #require(ISO8601DateFormatter().date(from: "2026-02-04T15:00:00Z"))
        var scope = ForecastScope(type: .short, metrics: ChartMetrics(bodyWidth: 375, bodyHeight: 667),
                                  fahrenheit: false, photoTheme: false,
                                  yesterday: YesterdayText(same: "", than: ""), expandShortChart: false)
        scope.apply(restored, hasPush: false, now: midnight.addingTimeInterval(-1))
        #expect(scope.summary?.stringValue == "입춘")
        scope.apply(restored, hasPush: false, now: midnight)
        #expect(scope.summary?.stringValue == "흐림")
        #expect(summary(seoul, koreanUnits, "en") == nil)
        #expect(summary(seoul, fahrenheit, "ko") == nil)
        #expect(summary(london, koreanUnits, "ko") == nil)
    }

    /// A02: fields a response leaves out keep their old value; the entry is cached and read back by a new repository (a
    /// cold start shows the last weather while it loads).
    @Test func MN_8_currentPositionMoveDoesNotCarryAirStation() async throws {
        let clock = VirtualClock()
        let first = Data(#"{"current":{},"source":"KMA","country":"KR","airInfo":{"last":{"stationName":"Seoul","aqiValue":118}}}"#.utf8)
        let second = Data(#"{"thisTime":[{},{}],"daily":[],"hourly":[],"country":"GB"}"#.utf8)
        let http = ScriptedWeatherHTTP(clock: clock) { url in
            .answer(0, url.path.contains("37.56,126.98") ? first : second)
        }
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
        var current = seoul
        current.currentPosition = true
        _ = await repository.load(current, units: koreanUnits, acceptLanguage: "en", force: true)
        #expect(repository.regionalEntry(current)?.weather["airInfo"] != nil)
        current.location = london.location
        current.country = "GB"
        #expect(repository.regionalEntry(current) == nil)
        guard case .loaded(_, let entry, _) = await repository.load(current, units: koreanUnits, acceptLanguage: "en", force: true) else {
            Issue.record("London forecast did not load")
            return
        }
        #expect(entry.viewedCountry == "GB")
        #expect(entry.weather["airInfo"] == nil)
    }

    @Test func mergeAndCache() async throws {
        let previous = JSONObject([("currentWeather", .object(JSONObject([("t1h", 3)]))), ("source", "KMA"), ("name", "x")])
        let merged = WeatherRepository.merge(previous, JSONObject([("currentWeather", .null), ("source", "VC"), ("dayChart", .array([]))]))
        #expect(merged.keys == ["currentWeather", "source", "dayChart"])
        #expect(merged["currentWeather"]?["t1h"] == 3, "a falsy field keeps the old value")
        #expect(merged["source"]?.stringValue == "VC")

        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("tw-weather-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let clock = VirtualClock()
        let http = ScriptedWeatherHTTP(clock: clock) { _ in .answer(0, try! WeatherFixtures.body("kma-seoul")) }
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: dir, http: http, clock: clock)
        let task = Task { await repository.load(seoul, units: koreanUnits, acceptLanguage: "ko", force: false) }
        await clock.quiesce()
        guard case .loaded(_, let entry, _) = await task.value else { Issue.record("not loaded"); return }
        let cold = WeatherRepository(baseURL: Self.server, cacheDirectory: dir, http: http, clock: clock)
        #expect(cold.cached(seoul)?.weather.jsonValue.jsonText == entry.weather.jsonValue.jsonText)
        #expect(cold.canLoad(seoul), "the gate lives in memory: a new process loads at once")
    }

    @Test func readCoordinateAirForecastOnlyFromLiveWeather() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("tw-air-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let place = Place(currentPosition: false, disable: false, name: "London", location: Location(lat: 51.51, long: -0.13))
        let clock = VirtualClock()
        let at = ISO8601DateFormatter()
        at.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var weather = try #require(JSONValue.parse(WeatherFixtures.body("vc-london")).objectValue)
        weather["airForecastAvailable"] = .bool(true)
        let forecast = """
        {"source":"google","attribution":"Source: Includes air quality data from Google",
         "retrievedAt":"\(at.string(from: clock.now))",
         "rows":[{"at":"\(at.string(from: clock.now))","pollutants":{"pm25":0},"indexes":{"uaqi":80}},
                 {"at":"\(at.string(from: clock.now.addingTimeInterval(3600)))","pollutants":{"pm25":0},"indexes":{"uaqi":75}}]}
        """
        let weatherData = Data(JSONValue.object(weather).jsonText.utf8)
        let forecastData = Data(forecast.utf8)
        let http = ScriptedWeatherHTTP(clock: clock) { url in
            .answer(0, url.path.hasSuffix("/air-forecast") ? forecastData : weatherData)
        }
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: dir, http: http, clock: clock)
        guard case .loaded(_, let entry, let loaded) = await repository.load(place, units: koreanUnits, acceptLanguage: "en", force: true) else {
            Issue.record("No weather for London"); return
        }
        let air = try #require(await repository.coordinateAirForecast(entry, place: loaded, acceptLanguage: "en"))
        #expect(air.source == "google")
        #expect(air.timeZoneId == "Europe/London")
        #expect(air.rows.first?["pollutants"]?["pm25"]?.numberValue?.double == 0)
        #expect(air.rows.count == 1)
        #expect(air.selectionPayload == (try JSONValue.parse(forecastData)))
        #expect(http.attempts.count == 2)
        #expect(http.attempts.last?.url.path.hasSuffix("/weather/v000903/coord/51.51,-0.13/air-forecast") == true)
        let cold = WeatherRepository(baseURL: Self.server, cacheDirectory: dir, http: http, clock: clock)
        let cached = try #require(cold.cached(place))
        #expect(!cached.coordinateAirForecastAvailable)
        #expect(await cold.coordinateAirForecast(cached, place: place, acceptLanguage: "en") == nil)
        #expect(http.attempts.count == 2)
    }
    @Test func parisSelectionAcrossProductBoundaries() async throws {
        let clock = VirtualClock()
        await clock.advance(by: 10_000)
        let now: Int64 = 1_794_614_410_000
        let place = Place(currentPosition: false, disable: false, name: "Paris", address: "Paris", country: "FR",
                          location: Location(lat: 48.85, long: 2.35))
        let weather = Data("""
            {"source":"VC","country":"FR","location":{"lat":48.85,"long":2.35},"timezone":{"timezoneId":"Europe/Paris"},
             "units":{"temperatureUnit":"C","airUnit":"airkorea"},"pubDate":{"VC":"2026-11-14T00:00:00.000Z"},
             "thisTime":[{},{"date":"20261114","time":1}],"hourly":[],"daily":[],"airForecastAvailable":true,"pollenForecastAvailable":true}
            """.utf8)
        let warning = Data("""
            {"location":{"lat":48.851,"lon":2.351,"country":"FR"},"checkedAt":"2026-11-14T00:00:10.000Z",
             "sources":[{"issuer":"meteo-france","state":"current","asOf":"2026-11-14T00:00:00.000Z","freshUntil":"2026-11-14T00:05:10.000Z"}],
             "warnings":[{"issuer":"meteo-france","event":"Orages","id":"now","area":{"type":"department","code":"75"},"eventCode":"3",
               "severity":"Jaune","effectiveAt":"2026-11-14T00:00:00.000Z","onsetAt":"2026-11-14T00:00:00.000Z","expiresAt":"2026-11-14T00:03:00.000Z"},
              {"issuer":"meteo-france","event":"Orages","id":"next","area":{"type":"department","code":"75"},"eventCode":"3",
               "severity":"Rouge","effectiveAt":"2026-11-14T00:00:00.000Z","onsetAt":"2026-11-14T00:03:00.000Z","expiresAt":"2026-11-14T02:00:00.000Z"}]}
            """.utf8)
        let air = Data("""
            {"source":"google","attribution":"Source: Includes air quality data from Google","retrievedAt":"2026-11-14T00:00:10.000Z",
             "rows":[{"at":"2026-11-14T00:00:00.000Z","pollutants":{"pm25":2},"indexes":{"uaqi":70}},
                     {"at":"2026-11-14T01:00:00.000Z","pollutants":{"pm25":40},"indexes":{"uaqi":26}},
                     {"at":"2026-11-14T02:00:00.000Z","pollutants":{"pm25":41},"indexes":{"uaqi":25}}]}
            """.utf8)
        let pollen = Data("""
            {"source":"google","attribution":"Google Maps","region":"FR","retrievedAt":"2026-11-14T00:00:10.000Z",
             "days":[{"dateUtc":"2026-11-15","plants":[{"code":"OAK","index":4}],"types":[]}]}
            """.utf8)
        let http = ScriptedWeatherHTTP(clock: clock) { url in
            switch url.lastPathComponent {
            case "warnings": return .answer(0, warning)
            case "air-forecast": return .answer(0, air)
            case "pollen-forecast": return .answer(0, pollen)
            default: return .answer(0, weather)
            }
        }
        let repo = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
        func scope(_ generation: String, _ status: String = "live") -> ForecastSelectionScope {
            ForecastSelectionScope(placeId: WeatherRepository.key(place), country: "FR", generation: generation,
                                   language: "fr", airUnit: koreanUnits.airUnit, version: TWModel.apiVersion, status: status)
        }
        let targets = [SelectionProduct.warnings, .air, .pollen].map {
            SelectionTarget(product: $0, lat: $0 == .warnings ? 48.851 : 48.85, lon: $0 == .warnings ? 2.351 : 2.35,
                            language: "fr", units: "", key: "paris")
        }
        let products = SelectionProducts()
        let pending = scope("pending")
        products.enter(pending, targets: targets)
        var district = place
        district.location = Location(lat: 48.851, long: 2.351)
        let w = try #require(products.dispatch(.warnings))
        let warnings = try #require(await repo.coordinateWarnings(place: district, acceptLanguage: "fr"))
        #expect(products.accept(w, warnings: warnings, at: now))
        let before = ForecastSelector.select(pending, products.input(pending, at: now), at: now)
        #expect(before.rows.first?.action == "warnings" && before.additionalWarningCount == 0)
        #expect(before.vigilance?.upgrades.first?.next.id == "next")
        guard case .loaded(_, let entry, let loaded) = await repo.load(place, units: koreanUnits, acceptLanguage: "fr", force: true) else {
            Issue.record("Missing Paris weather")
            return
        }
        let evidence = try #require(entry.selectionEvidence)
        let failed = scope(evidence.generation, "failed")
        func blankCredit(_ data: Data) throws -> ForecastSelectionSupplement {
            var payload = try #require(JSONValue.parse(data).objectValue)
            payload["attribution"] = .string(" \n\t\r")
            return ForecastSelectionSupplement(payload: .object(payload), generation: evidence.generation,
                                              placeId: failed.placeId, lat: 48.85, lon: 2.35)
        }
        let invalid = try ForecastSelectionSupplements(air: blankCredit(air), pollen: blankCredit(pollen))
        let uncredited = evidence.input(scope: failed, at: now, supplements: invalid)
        #expect(!uncredited.facts.contains { $0.source == "google" })
        products.resolve(scope(evidence.generation), available: targets)
        let a = try #require(products.dispatch(.air))
        let p = try #require(products.dispatch(.pollen))
        let decodedAir = try #require(await repo.coordinateAirForecast(entry, place: loaded, acceptLanguage: "fr"))
        let decodedPollen = try #require(await repo.coordinatePollenForecast(entry, place: loaded, acceptLanguage: "fr"))
        #expect(products.accept(p, pollen: decodedPollen, at: now, zone: nil))
        #expect(products.accept(a, air: decodedAir, at: now))
        products.resolve(failed, available: targets)
        func select(_ at: Int64) -> ForecastSelectionResult {
            ForecastSelector.select(failed, products.input(failed, at: at, weather: evidence), at: at)
        }
        let onset = select(now).supportingFacts.first { $0.kind == "onset" }
        #expect(onset?.attribution == "Source: Includes air quality data from Google")
        #expect(select(now + 169_999).vigilance?.lead.id == "now")
        #expect(select(now + 170_000).vigilance?.lead.id == "next")
        #expect(select(now + 300_000).vigilance == nil)
        let midnight = now + 86_390_000
        #expect(select(midnight - 1).nextChangeMs == midnight)
        #expect(select(midnight).rows.map(\.topic) == ["pollen"])
        #expect(select(midnight + 10_000).rows.isEmpty)
        #expect(http.attempts.count == 4)
    }

    @Test func selectionRecoversAtTheSamePlace() throws {
        func scope(_ status: String, _ country: String? = "FR", _ generation: String = "1") -> ForecastSelectionScope {
            ForecastSelectionScope(placeId: "paris", country: country, generation: generation, language: "fr",
                                   airUnit: "airnow", version: TWModel.apiVersion, status: status)
        }
        let targets = [SelectionProduct.warnings, .air, .pollen].map {
            SelectionTarget(product: $0, lat: 48.85, lon: 2.35, language: "fr", units: "", key: "point")
        }
        let visit = SelectionProducts()
        visit.enter(scope("live", "KR"), targets: targets)
        #expect(visit.dispatch(.warnings) == nil)
        visit.enter(scope("live", nil), targets: targets)
        let unresolved = try #require(visit.dispatch(.warnings))
        visit.resolve(scope("live"), available: targets)
        #expect(!visit.empty(unresolved))
        let pending = try #require(visit.dispatch(.warnings))
        visit.resolve(scope("failed", "FR", "2"), available: targets)
        #expect(visit.dispatch(.air) != nil)
        #expect(visit.empty(pending))
        let stale = try #require(visit.dispatch(.warnings))
        visit.resolve(scope("offline"), available: [])
        visit.resolve(scope("live"), available: targets)
        #expect(!visit.empty(stale))
        for inactive in ["cache", "offline", "unavailable"] {
            for status in ["live", "failed"] {
                let products = SelectionProducts()
                products.enter(scope(inactive), targets: [])
                products.resolve(scope(status), available: targets)
                for target in targets { #expect(products.dispatch(target.product) != nil) }
            }
        }
    }

    @Test func independentSelectionReceiptsAcrossWeatherVisits() async throws {
        let clock = VirtualClock()
        let now: Int64 = 1_794_614_400_000
        var weather = try #require(JSONValue.parse(WeatherFixtures.body("vc-london")).objectValue)
        weather["airForecastAvailable"] = .bool(true)
        weather["pollenForecastAvailable"] = .bool(true)
        let body = Data(JSONValue.object(weather).jsonText.utf8)
        let warning = Data("""
            {"location":{"lat":51.5,"lon":-0.1,"country":"GB"},"checkedAt":"2026-11-14T00:00:00.000Z",
             "sources":[{"issuer":"test","state":"current","asOf":"2026-11-14T00:00:00.000Z","freshUntil":"2026-11-14T00:05:00.000Z"}],
             "warnings":[{"issuer":"test","event":"Wind","id":"bulletin","effectiveAt":"2026-11-14T00:00:00.000Z","expiresAt":"2026-11-14T02:00:00.000Z"}]}
            """.utf8)
        let air = Data("""
            {"source":"google","attribution":"Google","retrievedAt":"2026-11-14T00:00:00.000Z",
             "rows":[{"at":"2026-11-14T00:00:00.000Z","pollutants":{"pm25":2},"indexes":{"uaqi":70}},
                     {"at":"2026-11-14T01:00:00.000Z","pollutants":{"pm25":40},"indexes":{"uaqi":26}}]}
            """.utf8)
        let pollen = Data("""
            {"source":"google","attribution":"Google Maps","region":"GB","retrievedAt":"2026-11-14T00:00:00.000Z",
             "days":[{"dateUtc":"2026-11-14","plants":[{"code":"OAK","index":4}],"types":[]}]}
            """.utf8)
        let http = ScriptedWeatherHTTP(clock: clock) { url in
            switch url.lastPathComponent {
            case "warnings": return .answer(0, warning)
            case "air-forecast": return .answer(0, air)
            case "pollen-forecast": return .answer(0, pollen)
            default: return .answer(0, body)
            }
        }
        let repo = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
        let place = london
        func scope(_ generation: String, _ status: String = "live", _ country: String = "GB") -> ForecastSelectionScope {
            ForecastSelectionScope(placeId: WeatherRepository.key(place), country: country, generation: generation,
                language: "en", airUnit: koreanUnits.airUnit, version: TWModel.apiVersion, status: status)
        }
        func targets(_ delta: Double = 0, _ units: String = "", _ key: String = "original") -> [SelectionTarget] {
            [SelectionProduct.warnings, .air, .pollen].map {
                SelectionTarget(product: $0, lat: $0 == .warnings ? 51.5 : 51.51, lon: ($0 == .warnings ? -0.1 : -0.13) + delta,
                                language: "en", units: units, key: key)
            }
        }
        let products = SelectionProducts()
        let pending = scope("pending")
        products.enter(pending, targets: targets())
        let w = try #require(products.dispatch(.warnings))
        let a = try #require(products.dispatch(.air))
        let p = try #require(products.dispatch(.pollen))
        var district = place
        district.location = Location(lat: 51.5, long: -0.1)
        let warnings = try #require(await repo.coordinateWarnings(place: district, acceptLanguage: "en"))
        #expect(products.accept(w, warnings: warnings, at: now))
        #expect(!products.accept(w, warnings: warnings, at: now))
        let before = ForecastSelector.select(pending, products.input(pending, at: now), at: now)
        #expect(before.rows.map(\.id) == ["bulletin"])
        guard case .loaded(_, let entry, let loaded) = await repo.load(place, units: koreanUnits, acceptLanguage: "en", force: true) else {
            Issue.record("No weather for London")
            return
        }
        let decodedAir = try #require(await repo.coordinateAirForecast(entry, place: loaded, acceptLanguage: "en"))
        let decodedPollen = try #require(await repo.coordinatePollenForecast(entry, place: loaded, acceptLanguage: "en"))
        #expect(decodedAir.rows.count == 1)
        #expect(!products.accept(p, air: decodedAir, at: now))
        #expect(products.accept(p, pollen: decodedPollen, at: now, zone: nil))
        #expect(products.accept(a, air: decodedAir, at: now))
        #expect(products.input(pending, at: now).facts.count == 1)
        let evidence = try #require(entry.selectionEvidence)
        let live = scope(evidence.generation)
        func selected(_ at: Int64, _ status: String = "live", _ country: String = "GB") -> [ForecastSelectionFact] {
            products.input(scope(evidence.generation, status, country), at: at, weather: evidence).facts.filter {
                ($0.source == "google" || $0.source == "test") && $0.kind != "observation"
            }
        }
        #expect(selected(now).count == 4)
        #expect(selected(now, "failed").count == 4)
        #expect(selected(now, "offline").isEmpty)
        #expect(selected(now, "live", "FR").isEmpty)
        let late = try #require(products.dispatch(.air))
        products.enter(scope("away", "live", "FR"), targets: targets())
        #expect(!products.accept(late, air: decodedAir, at: now))
        for changed in [targets(0.001), targets(0, "mph"), targets(0, "", "other")] {
            products.enter(live, targets: changed)
            for ticket in [w, a, p] { #expect(!products.reuse(ticket, at: now)) }
        }
        products.enter(live, targets: targets())
        #expect(!products.reuse(late, at: now))
        for ticket in [w, a, p] { #expect(products.reuse(ticket, at: now + 59_999)) }
        #expect(selected(now + 60_000).count == 4)
        #expect(selected(now + 299_999).contains { $0.id == "bulletin" })
        #expect(!selected(now + 300_000).contains { $0.id == "bulletin" })
        #expect(selected(now + 3_599_999).contains { $0.topic == "aqi" })
        #expect(!selected(now + 3_600_000).contains { $0.topic == "aqi" })
        let older = try #require(products.dispatch(.pollen))
        let newer = try #require(products.dispatch(.pollen))
        #expect(!products.accept(older, pollen: decodedPollen, at: now, zone: nil))
        #expect(products.empty(newer))
        #expect(!products.accept(older, pollen: decodedPollen, at: now, zone: nil))
        products.enter(live, targets: targets())
        #expect(!products.reuse(p, at: now))
        #expect(http.attempts.count == 4)
    }

    @Test func readCoordinatePollenWithReportedUtcDay() async throws {
        let clock = VirtualClock()
        let at = ISO8601DateFormatter()
        at.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var weather = try #require(JSONValue.parse(WeatherFixtures.body("vc-london")).objectValue)
        weather["pollenForecastAvailable"] = .bool(true)
        let forecast = """
        {"source":"google","attribution":"Google Maps","region":"GB",
         "retrievedAt":"\(at.string(from: clock.now))",
         "days":[{"dateUtc":"2026-11-14","plants":[{"code":"BIRCH"},{"code":"OAK","index":0}],"types":[]}]}
        """
        let weatherData = Data(JSONValue.object(weather).jsonText.utf8)
        let forecastData = Data(forecast.utf8)
        let http = ScriptedWeatherHTTP(clock: clock) { url in
            .answer(0, url.path.hasSuffix("/pollen-forecast") ? forecastData : weatherData)
        }
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
        guard case .loaded(_, let entry, let place) = await repository.load(london, units: koreanUnits, acceptLanguage: "ko", force: true) else {
            Issue.record("No weather for London"); return
        }
        let pollen = try #require(await repository.coordinatePollenForecast(entry, place: place, acceptLanguage: "ko"))
        #expect(pollen.source == "google")
        #expect(pollen.region == "GB")
        #expect(pollen.selectionPayload == (try JSONValue.parse(forecastData)))
        #expect(pollen.days.first?["dateUtc"]?.stringValue == "2026-11-14")
        let plants = try #require(pollen.days.first?["plants"]?.arrayValue)
        #expect(plants.first?["index"] == nil)
        #expect(plants.last?["index"]?.numberValue?.double == 0)
        #expect(http.attempts.last?.url.path.hasSuffix("/weather/v000903/coord/51.51,-0.13/pollen-forecast") == true)
    }

    @Test func readCoordinatePollenWithCamsEuropeLocalDay() async throws {
        let clock = VirtualClock()
        let at = ISO8601DateFormatter()
        at.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var weather = try #require(JSONValue.parse(WeatherFixtures.body("vc-london")).objectValue)
        weather["pollenForecastAvailable"] = .bool(true)
        let forecast = """
        {"source":"cams_europe","attribution":"Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo (CC BY 4.0)","region":"GB",
         "timeZone":"Europe/London","unit":"grains/m3","aggregation":"daily-max","referenceTime":"2026-11-14T00:00:00.000Z",
         "retrievedAt":"\(at.string(from: clock.now))",
         "days":[{"dateLocal":"2026-11-14","hours":24,"plants":[{"code":"GRASS","concentration":0},{"code":"ALDER"}],"types":[]}]}
        """
        let weatherData = Data(JSONValue.object(weather).jsonText.utf8)
        let forecastData = Data(forecast.utf8)
        let http = ScriptedWeatherHTTP(clock: clock) { url in
            .answer(0, url.path.hasSuffix("/pollen-forecast") ? forecastData : weatherData)
        }
        let repository = WeatherRepository(baseURL: Self.server, cacheDirectory: nil, http: http, clock: clock)
        guard case .loaded(_, let entry, let place) = await repository.load(london, units: koreanUnits, acceptLanguage: "en", force: true) else {
            Issue.record("No weather for London"); return
        }
        let pollen = try #require(await repository.coordinatePollenForecast(entry, place: place, acceptLanguage: "en"))
        #expect(pollen.source == "cams_europe")
        #expect(pollen.region == "GB")
        #expect(pollen.selectionPayload == (try JSONValue.parse(forecastData)))
        #expect(pollen.timeZone == "Europe/London")
        #expect(pollen.unit == "grains/m3")
        #expect(pollen.aggregation == "daily-max")
        #expect(pollen.days.first?["dateLocal"]?.stringValue == "2026-11-14")
        #expect(pollen.days.first?["hours"]?.numberValue?.double == 24)
        let plants = try #require(pollen.days.first?["plants"]?.arrayValue)
        #expect(plants.first?["concentration"]?.numberValue?.double == 0)
        #expect(plants.last?["concentration"] == nil)
    }
}
}

private extension JSONObject {
    var jsonValue: JSONValue { .object(self) }
}

func s(_ v: JSONValue?) -> String { v?.stringValue ?? "" }

/// A flag set once from any task.
final class Done: @unchecked Sendable {
    private let lock = NSLock()
    private var flag = false
    var value: Bool { lock.withLock { flag } }
    func set() { lock.withLock { flag = true } }
}
func int(_ v: JSONValue?) -> Int { Int(v?.numberValue?.double ?? 0) }

@Test(arguments: ["FR", "ES"])
func countryAloneDoesNotEstablishAWarningClock(_ country: String) {
    let at = Date(timeIntervalSince1970: 1_797_200_000)
    let forecast = RegionalForecast(record: JSONObject(), country: country, units: AppState().units,
                                    timeZoneId: nil, now: at)
    #expect(forecast.zone.secondsFromGMT(for: at) == 0)
}
