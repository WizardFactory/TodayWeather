import Foundation
import SwiftUI
import Testing
import TWData
import TWStorage
@testable import TodayWeather

extension HostedShellTests {
    @MainActor
    struct WarningRefreshTests {
        private static let nationalPath = "/v000903/kma/special"
        private static let weatherPath = "/weather/v000903/coord/40.42,-3.7"
        private static let regionalPath = weatherPath + "/warnings"
        private static let madrid = Place(currentPosition: false, disable: false, name: "Madrid", country: "ES",
                                          location: .init(lat: 40.42, long: -3.7))
        private static let base = "https://offline-fixture.test"

        enum Surface: CaseIterable, Sendable {
            case nationwide, regional
        }

        enum CompletionOrder: CaseIterable, Sendable {
            case supersededFirst, currentFirst, currentFailsFirst
        }

        @Test func separateLanguageAndUnitChangesEachRequestOnce() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let app = launch(http, automatic: false)
            let shell = try #require(app.shell)
            let nation = try #require(app.nation)
            nation.menuRow(.specialWeather)
            let hosted = try HostedView(ShellView(model: shell, page: app.pageView), size: CGSize(width: 375, height: 667))
            defer { hosted.close() }
            let initial = try await settleInitialRequests(app, hosted, http)
            let original = UnitSettings.defaults(region: "KR")
            expectPersonalizedWarningRequest(initial.national.request, language: "en-KR", units: original)
            expectPersonalizedWarningRequest(initial.regional.request, language: "en-KR", units: original)

            let previousWeather = app.repository.regionalEntry(Self.madrid)?.loadedAt
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            let language = try await expectAdditionalRequests(http, app: app, hosted: hosted, national: 2,
                regional: initial.regionalCount + 1, language: "fr-KR", units: original, afterWeather: previousWeather)
            try finish(language.national, through: http, with: Self.nationalBody("localized"))
            try finish(language.regional, through: http, with: Self.regionalBody("localized"))
            try #require(await AirLiveTests.wait(4) { nation.cards.flatMap(\.comment) == ["localized"] })

            let languageWeather = app.repository.regionalEntry(Self.madrid)?.loadedAt
            let session = try #require(app.weather?.session)
            let actions = SettingsActions(holder: shell.holder, session: session, push: nil)
            actions.choose("temperatureUnit", value: "F")
            var changed = original
            changed.temperatureUnit = "F"
            let units = try await expectAdditionalRequests(http, app: app, hosted: hosted, national: 3,
                regional: initial.regionalCount + 2, language: "fr-KR", units: changed, afterWeather: languageWeather)
            try finish(units.national, through: http, with: Self.nationalBody("converted"))
            try finish(units.regional, through: http, with: Self.regionalBody("converted"))
            try #require(await AirLiveTests.wait(4) { nation.cards.flatMap(\.comment) == ["converted"] })

            // The acceptance guard compares the full UnitSettings even when the five wire values stay the same.
            let unitWeather = app.repository.regionalEntry(Self.madrid)?.loadedAt
            actions.choose("airUnit", value: "airnow")
            changed.airUnit = "airnow"
            let air = try await expectAdditionalRequests(http, app: app, hosted: hosted, national: 4,
                regional: initial.regionalCount + 3, language: "fr-KR", units: changed, afterWeather: unitWeather)
            try finish(air.national, through: http, with: Self.nationalBody("same physical units"))
            try finish(air.regional, through: http, with: Self.regionalBody("same physical units"))
            try #require(await AirLiveTests.wait(4) { nation.cards.flatMap(\.comment) == ["same physical units"] })

            nation.back()
            nation.menuRow(.specialWeather)
            try #require(await AirLiveTests.wait(4) { http.requests(to: Self.nationalPath).count >= 5 })
            try await hosted.settle()
            #expect(http.requests(to: Self.nationalPath).count == 5)
            #expect(http.requests(to: Self.regionalPath).count == initial.regionalCount + 3)
            let reopening = try #require(http.requests(to: Self.nationalPath).last)
            expectPersonalizedWarningRequest(reopening.request, language: "fr-KR", units: changed)
        }

        @Test(arguments: [false, true])
        func combinedLocaleAndAutomaticUnitsRequestOncePerSurface(warningsFinishFirst: Bool) async throws {
            let weather = RegionalWeatherTests.weather(Date(), country: "ES")
            let http = ReleasedWarningsHTTP(heldWeatherPath: Self.weatherPath)
            defer { http.finishPending() }
            let app = launch(http, automatic: true)
            let shell = try #require(app.shell)
            let nation = try #require(app.nation)
            nation.menuRow(.specialWeather)
            let hosted = try HostedView(ShellView(model: shell, page: app.pageView), size: CGSize(width: 375, height: 667))
            defer { hosted.close() }
            let firstWeather = try await request(to: Self.weatherPath, number: 1, through: http)
            try finish(firstWeather, through: http, with: weather)
            let initial = try await settleInitialRequests(app, hosted, http)
            let american = UnitSettings.defaults(region: "US")
            #expect(shell.locale.deviceRegion == "KR")
            #expect(shell.holder.state?.units == american)
            expectPersonalizedWarningRequest(initial.national.request, language: "en-US", units: american)
            expectPersonalizedWarningRequest(initial.regional.request, language: "en-US", units: american)

            let previousWeather = app.repository.regionalEntry(Self.madrid)?.loadedAt
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"], region: "KR"))
            let korean = UnitSettings.defaults(region: "KR")
            #expect(shell.holder.state?.units == korean)
            #expect(nation.page == .warnings)
            let regional = try #require(app.weather?.regional)
            let followingWeather = try await request(to: Self.weatherPath, number: 2, through: http)
            let preferenceWarning = try await request(to: Self.regionalPath, number: initial.regionalCount + 1, through: http)
            if warningsFinishFirst {
                try finish(preferenceWarning, through: http, with: Self.regionalBody("final"))
                try #require(await AirLiveTests.wait(4) { regional.forecast?.warnings.map(\.id) == ["final"] })
                #expect(app.repository.regionalEntry(Self.madrid)?.loadedAt == previousWeather)
            }
            try finish(followingWeather, through: http, with: weather)
            let final = try await expectAdditionalRequests(http, app: app, hosted: hosted, national: 2,
                regional: initial.regionalCount + 1, language: "fr-KR", units: korean, afterWeather: previousWeather)
            try finish(final.national, through: http, with: Self.nationalBody("final"))
            if !warningsFinishFirst {
                try finish(final.regional, through: http, with: Self.regionalBody("final"))
            }
            try #require(await AirLiveTests.wait(4) {
                nation.cards.flatMap(\.comment) == ["final"] && regional.forecast?.warnings.map(\.id) == ["final"]
            })
        }

        @Test func coordinateWarningsRecoverAfterPreferenceAndWeatherFailures() async throws {
            let weather = RegionalWeatherTests.weather(Date(), country: "ES")
            let http = ReleasedWarningsHTTP(heldWeatherPath: Self.weatherPath)
            defer { http.finishPending() }
            let app = launch(http, automatic: false)
            let shell = try #require(app.shell)
            let session = try #require(app.weather?.session)
            let regional = try #require(app.weather?.regional)
            let initialWeather = try await request(to: Self.weatherPath, number: 1, through: http)
            try finish(initialWeather, through: http, with: weather)
            try #require(await AirLiveTests.wait(4) {
                app.repository.regionalEntry(Self.madrid) != nil && !http.requests(to: Self.regionalPath).isEmpty
            })
            // The first weather answer can supersede an initial warnings request made before the entry was loaded.
            try await Task.sleep(for: .milliseconds(300))
            let initialWarnings = http.requests(to: Self.regionalPath)
            for call in initialWarnings { try finish(call, through: http, with: Self.regionalBody("initial")) }
            try #require(await AirLiveTests.wait(4) { regional.forecast?.warnings.map(\.id) == ["initial"] })
            let previousWeather = try #require(app.repository.regionalEntry(Self.madrid)?.loadedAt)

            SettingsActions(holder: shell.holder, session: session, push: nil).choose("temperatureUnit", value: "F")
            let failedWeather = try await request(to: Self.weatherPath, number: 2, through: http)
            let failedWarning = try await request(to: Self.regionalPath, number: initialWarnings.count + 1, through: http)
            let unavailable = URLSessionGet.StatusError(status: 503)
            try #require(http.finish(failedWarning, .failure(unavailable)))
            try #require(http.finish(failedWeather, .failure(unavailable)))
            try #require(await AirLiveTests.wait(4) { session.retry })
            try await Task.sleep(for: .milliseconds(200))
            #expect(app.repository.regionalEntry(Self.madrid)?.loadedAt == previousWeather)
            #expect(regional.forecast?.warnings.isEmpty == true)
            #expect(http.requests(to: Self.regionalPath).count == initialWarnings.count + 1)

            session.closeRetry()
            session.reload(.retry)
            let retriedWeather = try await request(to: Self.weatherPath, number: 3, through: http)
            // Only a new weather answer should trigger the warnings retry.
            #expect(http.requests(to: Self.regionalPath).count == initialWarnings.count + 1)
            try finish(retriedWeather, through: http, with: weather)
            let recovered = try await request(to: Self.regionalPath, number: initialWarnings.count + 2, through: http)
            var units = UnitSettings.defaults(region: "KR")
            units.temperatureUnit = "F"
            expectPersonalizedWarningRequest(recovered.request, language: "en-KR", units: units)
            try finish(recovered, through: http, with: Self.regionalBody("recovered"))
            try #require(await AirLiveTests.wait(4) { regional.forecast?.warnings.map(\.id) == ["recovered"] })
            #expect(http.requests(to: Self.regionalPath).count == initialWarnings.count + 2)
        }

        @Test(arguments: Surface.allCases, CompletionOrder.allCases)
        func neverShowsASupersededWarning(_ surface: Surface, _ order: CompletionOrder) async throws {
            let http = ReleasedWarningsHTTP()
            defer { http.finishPending() }
            let scope = makeScope(surface, http)
            scope.request()
            try #require(await AirLiveTests.wait(4) { http.requests(to: scope.path).count == 1 })
            let old = try #require(http.requests(to: scope.path).first)
            // The transport remains pending after this change and its older body is released below in each order.
            scope.shell.updateLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            scope.shell.holder.change { $0.selectUnit("temperatureUnit", value: "F") }
            scope.request()
            try #require(await AirLiveTests.wait(4) { http.requests(to: scope.path).count == 2 })
            let current = try #require(http.requests(to: scope.path).last)
            var newUnits = UnitSettings.defaults(region: "KR")
            newUnits.temperatureUnit = "F"
            expectPersonalizedWarningRequest(old.request, language: "en-KR", units: .defaults(region: "KR"))
            expectPersonalizedWarningRequest(current.request, language: "fr-KR", units: newUnits)
            #expect(scope.visible().isEmpty)

            if order == .supersededFirst {
                try finish(old, through: http, with: scope.body("obsolete"))
                try await Task.sleep(for: .milliseconds(200))
                #expect(scope.visible().isEmpty)
            }
            if order == .currentFailsFirst {
                try #require(http.finish(current, .failure(URLSessionGet.StatusError(status: 503))))
                try await Task.sleep(for: .milliseconds(200))
                #expect(scope.visible().isEmpty)
            } else {
                try finish(current, through: http, with: scope.body("current"))
                try #require(await AirLiveTests.wait(4) { scope.visible() == ["current"] })
            }
            if order != .supersededFirst {
                try finish(old, through: http, with: scope.body("obsolete"))
                try await Task.sleep(for: .milliseconds(200))
            }
            #expect(scope.visible() == (order == .currentFailsFirst ? [] : ["current"]))
            #expect(http.requests(to: scope.path).count == 2)
        }

        @Test(arguments: Surface.allCases)
        func rejectsAWarningWhenEffectiveUnitsChangeBeforeAnyReopen(_ surface: Surface) async throws {
            let http = ReleasedWarningsHTTP()
            defer { http.finishPending() }
            let scope = makeScope(surface, http)
            scope.request()
            try #require(await AirLiveTests.wait(4) { http.requests(to: scope.path).count == 1 })
            let pending = try #require(http.requests(to: scope.path).first)
            // A superseded visit normally cancels the timeout group, which can discard the answer before the state
            // guard sees a decoded response. With no reopen here, an uncancelled response reaches that guard.
            scope.shell.holder.change { $0.selectUnit("airUnit", value: "airnow") }
            try finish(pending, through: http, with: scope.body("obsolete"))
            try await Task.sleep(for: .milliseconds(200))
            #expect(scope.visible().isEmpty)
            // Restoring the matching key would reveal a stale payload if RegionalWeatherState had retained it.
            scope.shell.holder.change { $0.selectUnit("airUnit", value: "airkorea") }
            #expect(scope.visible().isEmpty)
            #expect(http.requests(to: scope.path).count == 1)
        }

        private func launch(_ http: ReleasedWarningsHTTP, automatic: Bool) -> AppLaunch {
            let app = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: ["en-KR"], photosURL: nil,
                version: "test", serverURL: Self.base, deviceRegion: automatic ? "US" : "KR"),
                weatherHTTP: http, weatherCache: nil, placeSearch: { nil })
            var state = ShellFixture.state()
            state.places[1] = Self.madrid
            state.units = .defaults(region: "KR")
            if automatic { state.automaticUnitKeys = Set(UnitSettings.keys) }
            app.migrationFinished(state)
            return app
        }

        private func settleInitialRequests(_ app: AppLaunch, _ hosted: HostedView, _ http: ReleasedWarningsHTTP) async throws
            -> (national: ReleasedWarningsHTTP.Call, regional: ReleasedWarningsHTTP.Call, regionalCount: Int) {
            try #require(await AirLiveTests.wait(4) {
                app.repository.regionalEntry(Self.madrid) != nil &&
                    !http.requests(to: Self.regionalPath).isEmpty && !http.requests(to: Self.nationalPath).isEmpty
            })
            try await hosted.settle()
            #expect(hosted.element("nation-page-kma-special") != nil)
            #expect(http.requests(to: Self.nationalPath).count == 1)
            let national = try #require(http.requests(to: Self.nationalPath).last)
            let regional = http.requests(to: Self.regionalPath)
            let selected = try #require(regional.last)
            try finish(national, through: http, with: Self.nationalBody("initial"))
            for call in regional { try finish(call, through: http, with: Self.regionalBody("initial")) }
            try #require(await AirLiveTests.wait(4) {
                app.nation?.cards.flatMap(\.comment) == ["initial"] && app.weather?.regional.forecast?.warnings.map(\.id) == ["initial"]
            })
            return (national, selected, regional.count)
        }

        private func expectAdditionalRequests(_ http: ReleasedWarningsHTTP, app: AppLaunch, hosted: HostedView,
                                               national: Int, regional: Int, language: String, units: UnitSettings,
                                               afterWeather: Date?) async throws
            -> (national: ReleasedWarningsHTTP.Call, regional: ReleasedWarningsHTTP.Call) {
            try #require(await AirLiveTests.wait(4) {
                app.repository.regionalEntry(Self.madrid)?.loadedAt != afterWeather &&
                    http.requests(to: Self.nationalPath).count >= national && http.requests(to: Self.regionalPath).count >= regional
            })
            try await hosted.settle()
            let nationwideCalls = http.requests(to: Self.nationalPath)
            let regionalCalls = http.requests(to: Self.regionalPath)
            try #require(nationwideCalls.count == national)
            try #require(regionalCalls.count == regional)
            let nationwide = try #require(nationwideCalls.last)
            let coordinate = try #require(regionalCalls.last)
            expectPersonalizedWarningRequest(nationwide.request, language: language, units: units)
            expectPersonalizedWarningRequest(coordinate.request, language: language, units: units)
            return (nationwide, coordinate)
        }

        private struct Scope {
            let shell: ShellModel
            let path: String
            let request: @MainActor () -> Void
            let visible: @MainActor () -> [String]
            let body: (String) -> Data
        }

        private func makeScope(_ surface: Surface, _ http: ReleasedWarningsHTTP) -> Scope {
            var state = ShellFixture.state()
            state.units = .defaults(region: "KR")
            if surface == .regional { state.places[1] = Self.madrid }
            let shell = ShellFixture.shell(state, languages: ["en-KR"])
            let clock = NationTests.StoppedClock()
            switch surface {
            case .nationwide:
                let screens = NationScreens(shell: shell, source: NationSource(baseURL: Self.base, http: http, clock: clock))
                return Scope(shell: shell, path: Self.nationalPath, request: { screens.open(.warnings) },
                             visible: { screens.cards.flatMap(\.comment) }, body: Self.nationalBody)
            case .regional:
                let repository = WeatherRepository(baseURL: Self.base, cacheDirectory: nil, http: http, clock: clock)
                let session = WeatherSession(repository: repository, holder: shell.holder, acceptLanguage: { "en-KR" })
                let regional = RegionalWeatherState(session: session, shell: shell)
                return Scope(shell: shell, path: Self.regionalPath, request: { regional.synchronize(active: true) },
                             visible: { regional.forecast?.warnings.map(\.id) ?? [] }, body: Self.regionalBody)
            }
        }

        private func finish(_ call: ReleasedWarningsHTTP.Call, through http: ReleasedWarningsHTTP, with body: Data) throws {
            try #require(http.finish(call, .success(body)))
        }

        private func request(to path: String, number: Int, through http: ReleasedWarningsHTTP) async throws -> ReleasedWarningsHTTP.Call {
            try #require(await AirLiveTests.wait(4) { http.requests(to: path).count >= number },
                         "expected request \(number) to \(path)")
            let calls = http.requests(to: path)
            try #require(calls.count == number)
            return calls[number - 1]
        }

        nonisolated private static func nationalBody(_ marker: String) -> Data {
            Data("""
                [{"name":"KMA","announcement":"2026-12-04T00:00:00Z","comment":"\(marker)"}]
                """.utf8)
        }

        nonisolated private static func regionalBody(_ marker: String) -> Data {
            let iso = ISO8601DateFormatter()
            let now = Date()
            let from = iso.string(from: now.addingTimeInterval(-120))
            let until = iso.string(from: now.addingTimeInterval(3600))
            return Data("""
                {"location":{"lat":40.42,"lon":-3.7},"checkedAt":"\(iso.string(from: now))",
                "sources":[{"issuer":"AEMET","state":"current","asOf":"\(from)","freshUntil":"\(until)"}],
                "warnings":[{"id":"\(marker)","issuer":"AEMET","event":"\(marker)",
                "effectiveAt":"\(from)","expiresAt":"\(until)"}]}
                """.utf8)
        }
    }
}

private final class ReleasedWarningsHTTP: WeatherHTTP, @unchecked Sendable {
    struct Call {
        let id: Int
        let request: (URL, [String: String])
    }

    private let lock = NSLock()
    private let weather: Data
    private let heldWeatherPath: String?
    private var calls: [Call] = []
    private var pending: [Int: CheckedContinuation<Data, any Error>] = [:]
    private var finished = false

    init(weather: Data = Data("{}".utf8), heldWeatherPath: String? = nil) {
        self.weather = weather
        self.heldWeatherPath = heldWeatherPath
    }

    func requests(to path: String) -> [Call] {
        lock.withLock { calls.filter { $0.request.0.path == path } }
    }

    func get(_ url: URL, headers: [String: String]) async throws -> Data {
        guard url.path == heldWeatherPath || url.path.hasSuffix("/kma/special") || url.path.hasSuffix("/warnings")
        else { return weather }
        // Intentionally wait for the test even when the caller's task is cancelled.
        return try await withCheckedThrowingContinuation { continuation in
            let waits = lock.withLock {
                guard !finished else { return false }
                let id = calls.count
                calls.append(Call(id: id, request: (url, headers)))
                pending[id] = continuation
                return true
            }
            if !waits { continuation.resume(throwing: CancellationError()) }
        }
    }

    func finish(_ call: Call, _ result: Result<Data, any Error>) -> Bool {
        guard let continuation = lock.withLock({ pending.removeValue(forKey: call.id) }) else { return false }
        continuation.resume(with: result)
        return true
    }

    func finishPending() {
        let continuations = lock.withLock {
            finished = true
            let remaining = Array(pending.values)
            pending.removeAll()
            return remaining
        }
        for continuation in continuations { continuation.resume(throwing: CancellationError()) }
    }
}
