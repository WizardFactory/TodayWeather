import Foundation
import SwiftUI
import Testing
import TWData
import TWModel
import TWStorage
@testable import TodayWeather

extension HostedShellTests {
    @MainActor
    struct RegionalDetailLifetimeTests {
        private static let products = ["warnings", "air-forecast", "pollen-forecast"]

        @Test(arguments: [true, false])
        func locationsKeepsTheLatestPendingDetails(releaseWhileAway: Bool) async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.shell.select(.search)
            try await f.view.settle()
            #expect(f.shell.selected == .search)
            if releaseWhileAway {
                f.release(0)
                try await f.view.settle()
                #expect(f.shell.selected == .search)
            }
            f.shell.select(.forecast)
            if !releaseWhileAway {
                try await f.view.settle()
                f.release(0)
            }
            try await f.checkManualDetails()
            f.checkRequests(1)
            #expect(f.warningMessage == nil)
        }

        @Test(arguments: ["accepted", "offline", "reconnected"], [false, true])
        func disconnectKeepsMatchingDetails(mode: String, away: Bool) async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            if mode == "accepted" {
                f.release(0)
                try await f.checkManualDetails()
                try #require(f.warningMessage != nil)
                print("REGIONAL_DETAIL_POSITIVE accepted before disconnect")
            }
            if away { f.shell.select(.search) }
            try await f.view.settle()
            f.regional.connectionChanged(online: false)
            if mode == "offline" { f.release(0) }
            try await f.view.settle()
            f.regional.connectionChanged(online: true)
            f.regional.connectionChanged(online: true)
            if mode == "reconnected" { f.release(0) }
            try await f.view.settle()
            #expect(f.shell.selected == (away ? .search : .forecast))
            #expect(f.regional.sheet == nil)
            #expect(f.warningMessage == nil)
            if away { f.shell.select(.forecast) }
            try await f.checkManualDetails()
            #expect(f.warningMessage == nil)
            f.checkRequests(1)
        }

        @Test func aRevokedReplacementKeepsItsOwnBulletin() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.release(0)
            try await f.checkManualDetails()
            let original = try #require(f.warningMessage)
            f.screens.handle(.resume)
            try await f.calls(2)
            f.shell.select(.search)
            try await f.view.settle()
            f.shell.select(.forecast)
            try await f.view.settle()
            #expect(f.warningMessage == original)

            f.release(1, wind: "R2 Independent wind bulletin")
            try #require(await AirLiveTests.wait(2) {
                f.regional.additionalWarnings.map(\.event) == ["R2 Independent wind bulletin"]
            }, "\(f.http.trace)")
            #expect(f.warningMessage == original)
            let presenter = CapturedShare()
            WeatherShare(presenter: presenter).share(from: f.screens)
            #expect(presenter.message?.contains(original) == true)
            #expect(presenter.message?.contains("R2 Independent wind bulletin") == false)
            try await f.open("regional-warning", detail: "regional-warning-sheet")
            #expect(f.labels.contains { $0.contains("Strong wind") })
            #expect(!f.labels.contains { $0.contains("R2 Independent wind bulletin") })
            try await f.closeSheet()
            try await f.open("regional-warning-list", detail: "regional-warning-sheet")
            #expect(f.labels.contains { $0.contains("Strong wind") })
            try #require(await AirLiveTests.wait(3) {
                f.view.element("regional-warning-additional-bulletin") != nil &&
                f.labels.contains { $0.contains("R2 Independent wind bulletin") }
            }, "\(f.labels)")
            try await f.closeSheet()
            f.checkRequests(2)
        }
        @Test(arguments: ["clear", "unavailable", "failure"])
        func latestRevokedResponseClearsOnlyOnAuthority(_ result: String) async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.regional.connectionChanged(online: false)
            f.release(0)
            try await f.checkManualDetails()
            f.regional.connectionChanged(online: true)
            #expect(f.warningMessage == nil)

            f.screens.handle(.resume)
            try await f.calls(2)
            f.shell.select(.search)
            try await f.view.settle()
            f.shell.select(.forecast)
            try await f.view.settle()
            f.release(1, result: result)
            try await f.view.settle()
            #expect(f.regional.forecast?.hasWarning == (result != "clear"))
            #expect(f.regional.forecast?.pollen != nil)
            #expect(f.regional.forecast?.airHours.count == 1)
            #expect(f.warningMessage == nil)
            f.checkRequests(2)
        }

        @Test func newerAcceptedBulletinSurvivesAnOlderEmptyCompletion() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.screens.handle(.resume)
            try await f.calls(2)
            f.release(1, wind: "Replacement wind")
            try await f.checkManualDetails()
            let accepted = try #require(f.warningMessage)
            f.release(0, result: "clear")
            try await f.view.settle()
            #expect(f.warningMessage == accepted)
            #expect(f.regional.forecast?.warnings.first?.event == "Replacement wind")
            #expect(f.http.count("warnings") == 2)
            #expect(f.http.trace.contains("cancel\twarnings\t0"))
            #expect(f.http.count("weather") == 0)
        }

        @Test func offlineDetailExpiresAtTheOriginalDeadlines() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.regional.connectionChanged(online: false)
            f.release(0)
            try await f.checkManualDetails()
            f.regional.connectionChanged(online: true)
            try await f.open("regional-warning-list", detail: "regional-warning-sheet")
            let expiry = f.time.addingTimeInterval(2400)
            f.clock.advance(to: expiry.addingTimeInterval(-0.001))
            f.regional.synchronize(active: true)
            #expect(f.regional.forecast?.hasWarning == true)
            f.clock.advance(to: expiry)
            f.regional.synchronize(active: true)
            #expect(f.regional.forecast?.hasWarning == false)
            #expect(f.regional.sheet == nil)
            #expect(f.regional.forecast?.airHours.count == 1)
            f.clock.advance(to: f.time.addingTimeInterval(3600))
            f.regional.synchronize(active: true)
            #expect(f.regional.forecast?.airHours.isEmpty == true)
            #expect(f.regional.forecast?.pollen != nil)
            f.clock.advance(to: f.time.addingTimeInterval(86400))
            f.regional.synchronize(active: true)
            #expect(f.regional.forecast?.pollen == nil)
            #expect(f.warningMessage == nil)
            f.checkRequests(1)
        }

        @Test func anUnknownCountryCanReadAnOriginalBulletinWithoutAReceipt() async throws {
            let f = try await Fixture(knownCountry: false)
            defer { f.close() }
            try #require(await AirLiveTests.wait(3) { f.http.isHeld("warnings", 0) })
            f.http.release("warnings", 0, RegionalWeatherTests.warning(f.time, expires: 2400))
            try #require(await AirLiveTests.wait(2) { f.regional.forecast?.hasWarning == true })
            f.shell.select(.search)
            try await f.view.settle()
            f.shell.select(.forecast)
            try await f.view.settle()
            #expect(f.regional.forecast?.country == nil)
            #expect(f.regional.forecast?.hasWarning == true)
            #expect(f.warningMessage == nil)
            #expect(!f.regional.showsWarningMarkers)
            #expect(f.http.count("warnings") == 1)
            #expect(f.http.count("weather") == 0)
        }

        @Test func unusableReplacementsCannotOverwriteMatchingDetails() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.release(0)
            try await f.checkManualDetails()
            let original = try #require(f.warningMessage)
            f.screens.handle(.resume)
            try await f.calls(2)
            let wrong = String(decoding: RegionalWeatherTests.warning(f.time, expires: 2400), as: UTF8.self)
                .replacingOccurrences(of: "\"country\":\"ES\"", with: "\"country\":\"FR\"")
                .replacingOccurrences(of: "Strong wind", with: "Wrong country")
            let wrongPollen = String(decoding: RegionalWeatherTests.pollen(f.time), as: UTF8.self)
                .replacingOccurrences(of: "\"region\":\"ES\"", with: "\"region\":\"FR\"")
            var unusableAir = try #require(JSONSerialization.jsonObject(with: RegionalWeatherTests.air(f.time)) as? [String: Any])
            let rows = try #require(unusableAir["rows"] as? [[String: Any]])
            unusableAir["rows"] = rows.compactMap { row in row["at"].map { ["at": $0] } }
            f.http.release("warnings", 1, Data(wrong.utf8))
            f.http.release("air-forecast", 1, try JSONSerialization.data(withJSONObject: unusableAir))
            f.http.release("pollen-forecast", 1, Data(wrongPollen.utf8))
            try await f.view.settle()
            #expect(f.warningMessage == original)
            #expect(f.regional.additionalWarnings.isEmpty)
            #expect(f.regional.forecast?.warnings.first?.event == "Strong wind")
            #expect(f.regional.forecast?.airHours.count == 1)
            #expect(f.regional.forecast?.pollen?.region == "ES")
            f.checkRequests(2)
        }

        @MainActor
        private final class CapturedShare: SharePresenting {
            var message: String?
            func present(_ message: String) { self.message = message }
        }

        @MainActor
        private struct Fixture {
            let time = Date(timeIntervalSince1970: 1_790_521_201)
            let http: HeldRegionalHTTP
            let clock: DetailClock
            let shell: ShellModel
            let screens: WeatherScreens
            let view: HostedView
            var regional: RegionalWeatherState { screens.regional }
            var labels: [String] { view.elements().compactMap(\.accessibilityLabel) }

            var warningMessage: String? { regional.presentation?.messages.first { $0.action == "warnings" }?.text }

            init(knownCountry: Bool = true) async throws {
                let place = Place(currentPosition: false, disable: false, name: "Madrid", address: "Madrid",
                                  country: knownCountry ? "ES" : nil,
                                  location: Location(lat: 40.42, long: -3.70))
                let holder = AppStateHolder(store: MemoryStore())
                let units = UnitSettings.defaults(region: "ES")
                holder.load(AppState(places: [.currentPositionPlaceholder, place], placeIndex: 1,
                                     units: units, settings: Settings(refreshInterval: "0"),
                                     cordovaExtras: JSONObject([("startVersion", 1)])))
                let size = CGSize(width: 393, height: 852)
                let language = "es-ES"
                let shell = ShellModel(holder: holder, locale: ShellLocale(preferredLanguages: [language]), version: "test")
                let http = HeldRegionalHTTP(weather: RegionalWeatherTests.weather(time, country: "ES", air: true, dailyTemperatures: false))
                let clock = DetailClock(time)
                let repository = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: nil, http: http, clock: clock)
                if knownCountry {
                    _ = await repository.load(place, units: units, acceptLanguage: language, force: true)
                    let entry = try #require(repository.regionalEntry(place))
                    try #require(entry.isLive && entry.coordinateAirForecastAvailable && entry.coordinatePollenForecastAvailable)
                }
                http.resetTrace()
                let session = WeatherSession(repository: repository, holder: holder, acceptLanguage: { language }, clock: clock)
                let screens = WeatherScreens(session: session, shell: shell, screenSize: size)
                self.http = http
                self.clock = clock
                self.shell = shell
                self.screens = screens
                view = try HostedView(ShellView(model: shell, content: screens.content)
                    .modifier(RegionalWeatherSheet(screens: screens)), size: size)
            }

            func calls(_ count: Int) async throws {
                try #require(await AirLiveTests.wait(4) {
                    products.allSatisfy { http.isHeld($0, count - 1) }
                }, "\(http.trace)")
            }

            func release(_ ordinal: Int, wind: String = "Strong wind", result: String = "valid") {
                let warning = String(decoding: RegionalWeatherTests.warning(time, expires: 2400), as: UTF8.self)
                    .replacingOccurrences(of: "Strong wind", with: wind)
                let data: Data
                if result == "clear" || result == "unavailable", var body = (try? JSONSerialization.jsonObject(with: Data(warning.utf8))) as? [String: Any] {
                    body["warnings"] = []
                    if result == "unavailable", var sources = body["sources"] as? [[String: Any]] {
                        sources[0]["state"] = "unavailable"
                        body["sources"] = sources
                    }
                    data = (try? JSONSerialization.data(withJSONObject: body)) ?? Data()
                } else {
                    data = Data(warning.utf8)
                }
                http.release("warnings", ordinal, result == "failure" ? Data() : data)
                http.release("air-forecast", ordinal, result == "valid" ? RegionalWeatherTests.air(time) : Data())
                http.release("pollen-forecast", ordinal, result == "valid" ? RegionalWeatherTests.pollen(time) : Data())
            }

            func checkManualDetails() async throws {
                try #require(await AirLiveTests.wait(2) {
                    regional.forecast?.hasWarning == true &&
                    regional.forecast?.airHours.count == 1 && regional.forecast?.pollen != nil
                }, "warning=\(regional.forecast?.hasWarning as Any) air=\(regional.forecast?.airHours.count as Any) pollen=\(regional.forecast?.pollen != nil) \(http.trace)")
                try await open("regional-warning-list", detail: "regional-warning-sheet")
                try await closeSheet()
            }

            func open(_ id: String, detail: String) async throws {
                _ = try await view.visibleElement(id)
                try view.tap(id)
                try #require(await AirLiveTests.wait(3) { view.element(detail) != nil }, "\(id): \(labels)")
            }

            func closeSheet() async throws {
                try view.tap("regional-sheet-close")
                try #require(await AirLiveTests.wait(3) { view.element("regional-sheet-close") == nil })
            }

            func checkRequests(_ count: Int) {
                Attachment.record(Data(http.trace.joined(separator: "\n").utf8), named: "regional-request-trace.tsv")
                #expect(products.allSatisfy { http.count($0) == count }, "\(http.trace)")
                #expect(http.count("weather") == 0, "\(http.trace)")
                #expect(!http.trace.contains { $0.hasPrefix("cancel\t") }, "\(http.trace)")
            }

            func close() {
                print("REGIONAL_DETAIL_TRACE\n" + http.trace.joined(separator: "\n"))
                view.close()
                http.finish()
            }
        }
    }
}

private final class DetailClock: AppClock, @unchecked Sendable {
    private let lock = NSLock()
    private var value: Date

    init(_ now: Date) { value = now }
    var now: Date { lock.withLock { value } }
    func advance(to date: Date) { lock.withLock { value = date } }
    func sleep(for duration: Duration) async throws { try await Task.sleep(for: duration) }
}

private final class HeldRegionalHTTP: WeatherHTTP, @unchecked Sendable {
    private let lock = NSLock()
    private let weather: Data
    private var counts: [String: Int] = [:]
    private var events: [String] = []
    private var pending: [String: CheckedContinuation<Data, any Error>] = [:]
    private var finished = false

    init(weather: Data) { self.weather = weather }
    var trace: [String] { lock.withLock { events } }
    func count(_ product: String) -> Int { lock.withLock { counts[product, default: 0] } }

    func isHeld(_ product: String, _ ordinal: Int) -> Bool {
        lock.withLock { pending["\(product)\t\(ordinal)"] != nil }
    }

    func resetTrace() {
        lock.withLock {
            counts.removeAll()
            events.removeAll()
        }
    }

    func get(_ url: URL, headers: [String: String]) async throws -> Data {
        let endpoint = url.lastPathComponent
        let held = ["warnings", "air-forecast", "pollen-forecast"].contains(endpoint)
        let product = held ? endpoint : "weather"
        let id = lock.withLock {
            let id = "\(product)\t\(counts[product, default: 0])"
            counts[product, default: 0] += 1
            events.append("start\t\(id)\t\(url.path)\t\(url.query ?? "")\t\(headers["Accept-Language"] ?? "")")
            return id
        }
        guard held else { return weather }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                let waiting = lock.withLock {
                    guard !finished else { return false }
                    pending[id] = continuation
                    return true
                }
                if !waiting { continuation.resume(throwing: CancellationError()) }
            }
        } onCancel: {
            self.lock.withLock { self.events.append("cancel\t\(id)") }
        }
    }

    func release(_ product: String, _ ordinal: Int, _ data: Data) {
        let id = "\(product)\t\(ordinal)"
        let continuation = lock.withLock {
            guard let continuation = pending.removeValue(forKey: id) else { return nil as CheckedContinuation<Data, any Error>? }
            events.append("release\t\(id)")
            return continuation
        }
        continuation?.resume(returning: data)
    }

    func finish() {
        let remaining = lock.withLock {
            finished = true
            let remaining = Array(pending.values)
            pending.removeAll()
            return remaining
        }
        for continuation in remaining { continuation.resume(throwing: CancellationError()) }
    }
}
