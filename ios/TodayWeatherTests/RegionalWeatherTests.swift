import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

extension HostedShellTests {
@MainActor
struct RegionalWeatherTests {
    private static let madrid = Place(currentPosition: false, disable: false, name: "Madrid", country: "ES",
                                     location: Location(lat: 40.42, long: -3.70))
    private static let tokyo = Place(currentPosition: false, disable: false, name: "Tokyo", country: "JP",
                                    location: Location(lat: 35.68, long: 139.69))

    @Test func SC_1_SC_2_SC_4_crossedCitiesAndStartup() async throws {
        for (tag, place, tabCount) in [("ko-KR", Self.tokyo, 4), ("en-US", Self.madrid, 3), ("ja", Self.madrid, 3)] {
            var state = ShellFixture.state(startupPage: "3")
            state.places[1] = place
            let shell = ShellFixture.shell(state, languages: [tag])
            let hosted = try HostedView(ShellView(model: shell), size: CGSize(width: 375, height: 667))
            defer { hosted.close() }
            try await hosted.settle()
            #expect(shell.selected == (tabCount == 4 ? .air : .forecast))
            #expect(shell.holder.state?.settings.startupPage == "3")
            #expect(shell.capabilities.visibleTabs.count == tabCount)
            #expect((hosted.element("shell-tab-air") != nil) == (tabCount == 4))
            #expect((shell.officialWarningsLink != nil) == (tabCount == 3))
            #expect(shell.menuRows.contains(.nullschoolWind))
            let settings = SettingsPageContent.list("startupPage", value: "3", catalog: Catalog(code: shell.locale.catalog),
                                                    capabilities: shell.capabilities)
            #expect(settings.rows.contains(where: { $0.id == "3" }) == (tabCount == 4))
            if tabCount == 3 {
                #expect(settings.rows.first(where: { $0.checked })?.id == "0")
                shell.openMenu()
                #expect(try await hosted.menuInPlace())
                #expect(hosted.element("shell-menu-officialWarningsLink") != nil)
                #expect(hosted.element("shell-menu-specialWeather") == nil)
                try capture(hosted, "non-kr-city-menu-\(tag)")
            } else {
                #expect(shell.menuRows.contains(.specialWeather))
                try capture(hosted, "kr-device-tokyo-four-tabs")
            }
        }
        let opener = RecordingOpener()
        let shell = ShellFixture.shell(.init(), languages: ["en-US"])
        let repository = WeatherRepository(baseURL: nil, cacheDirectory: nil)
        let session = WeatherSession(repository: repository, holder: shell.holder, acceptLanguage: { "en-US" })
        let actions = SettingsActions(holder: shell.holder, session: session, push: nil)
        let settings = SettingsScreens(shell: shell, actions: actions, opener: opener,
            mail: FeedbackMail(to: "", version: "", deviceId: { "" }, userAgent: FixedUserAgent(text: "")))
        settings.menuRow(.nullschoolWind)
        #expect(opener.opened.map(\.absoluteString) == ["https://earth.nullschool.net/"])
    }

    @Test func localizedRegionalScenes() async throws {
        for tag in ["ko-KR", "en-US", "ja-JP", "fr-FR", "es-ES", "de-DE", "pt-BR", "fr-CA"] {
            let f = localizedMadrid(tag)
            let catalog = Catalog(locale: f.shell.locale)
            let type: DynamicTypeSize = ["es-ES", "fr-FR"].contains(tag) ? .xxxLarge : .large
            let hosted = try Self.hostedLocalizedScene(f, type: type)
            defer { hosted.close() }
            f.screens.handle(.launch)
            try await wait(hosted, "regional-warning")
            let paths = ["warnings", "air-forecast", "pollen-forecast"]
            #expect(await AirLiveTests.wait(5) { paths.allSatisfy { path in
                f.server.requests.contains { $0.0.lastPathComponent == path && $0.1["Accept-Language"] == tag }
            } })
            #expect(f.server.requests.allSatisfy { $0.1["Accept-Language"] == tag })
            let tab = try #require(hosted.element("shell-tab-forecast"))
            let wind = try await hosted.visibleElement("chart-expander")
            #expect(tab.accessibilityFrame.height >= 48)
            #expect(wind.accessibilityFrame.width >= 44 && abs(wind.accessibilityFrame.height - 44) < 0.5)
            #expect(wind.accessibilityLabel == catalog("LOC_NATIVE_EXPAND_HOURLY"))
            let tabFrame = tab.accessibilityFrame, windFrame = wind.accessibilityFrame
            try capture(hosted, "localized-hourly-madrid-\(tag)")
            try hosted.tap("regional-warning")
            try await wait(hosted, "regional-warning-source")
            let source = try #require(hosted.element("regional-warning-source"))
            let sourceFrame = source.accessibilityFrame
            try capture(hosted, "localized-warning-madrid-\(tag)")
            try hosted.tap("regional-sheet-close")
            try await hosted.settle(450)
            f.screens.openLinkTab(.air, pollutant: "o3")
            if f.shell.capabilities.hasAirTab {
                #expect(f.shell.selected == .air)
                try await hosted.settle()
                try capture(hosted, "localized-air-madrid-\(tag)")
            } else {
                try await wait(hosted, "regional-air-current-heading")
                #expect(hosted.element("regional-air-current-heading")?.accessibilityLabel == catalog("LOC_REGIONAL_MODELED"))
                try capture(hosted, "localized-air-madrid-\(tag)")
                try hosted.tap("regional-sheet-close")
                try await hosted.settle(450)
            }
            f.shell.openMenu()
            #expect(try await hosted.menuInPlace())
            let menuID = f.shell.capabilities.hasAirTab ? "shell-menu-specialWeather" : "shell-menu-officialWarningsLink"
            let menu = try #require(hosted.element(menuID))
            try capture(hosted, "localized-menu-madrid-\(tag)")
            let slots = [("hourly", tabFrame), ("wind", windFrame), ("warning-source", sourceFrame),
                         ("menu-warnings", menu.accessibilityFrame)]
                .map { name, frame in "\(name)\t\(frame.width)\t\(frame.height)" }
            let report = (["slot\twidth_pt\theight_pt"] + slots).joined(separator: "\n")
            Attachment.record(Data(report.utf8), named: "localized-slots-\(tag).tsv")
        }
    }

    @Test(arguments: [
        ("fr-FR", "3,3"), ("fr-CA", "3,3"), ("es-ES", "3,3"), ("es-MX", "3.3"),
        ("de-DE", "3,3"), ("pt-BR", "3,3"), ("en-US", "3.3"), ("zh-CN", "3.3"),
        ("ko-KR", "3.3"), ("ja-JP", "3.3")
    ])
    func fractionalTemperatureUsesTheResolvedRegionInTheAppHeader(_ tag: String, _ expected: String) async throws {
        let body = try References.data("air-kma-seoul.input.json")
        let f = fixture(places: [PlacesFixture.seoul], tag: tag) { _ in .answer(0.01, body) }
        let size = CGSize(width: 375, height: 667)
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content), size: size)
        defer { hosted.close() }
        f.screens.handle(.launch)
        try await wait(hosted, "forecast-hero-temperature")

        #expect(f.server.requests.first?.0.query?.contains("temperatureUnit=C") == true)
        let hero = try #require(f.screens.pageContent(for: .forecast, size: size)?.page.hero)
        let runs = WeatherMetrics.temperatureRuns(hero.temperature, size: 80, decimalSeparator: hero.decimalSeparator)
        #expect(hero.temperature == expected)
        #expect(runs.map(\.text) == ["3", String(expected.dropFirst()), "˚"])
        #expect(runs.map(\.size) == [80, 56, 40])
        let heading = try #require(hosted.element("forecast-hero-temperature"))
        #expect(heading.accessibilityLabel == expected + "°")
        try capture(hosted, "localized-current-temperature-seoul-\(tag)")

        if tag == "fr-FR" {
            try hosted.tap("shell-tab-dailyforecast")
            try #require(await AirLiveTests.wait(5) { f.shell.selected == .dailyforecast && f.screens.scope?.type == .mid })
            try await wait(hosted, "forecast-hero-temperature")
            #expect(hosted.element("forecast-hero-temperature")?.accessibilityLabel == expected + "°")
            try capture(hosted, "localized-daily-current-temperature-seoul-\(tag)")
        }
    }

    @Test func weatherDetailsAndHourlyAQIUseTheResolvedFormat() async throws {
        for tag in ["fr-CA", "en-US"] {
            let at = Date()
            let f = fixture(places: [Self.madrid], tag: tag) { url in
                url.path.hasSuffix("/warnings") ? .answer(0.01, Self.warning(at, expires: 60))
                    : .answer(0.01, Self.weather(at, country: "ES", reviewMetrics: true))
            }
            let viewport = CGSize(width: 375, height: 667)
            let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content), size: viewport)
            defer { hosted.close() }
            f.screens.handle(.launch)
            try await wait(hosted, "regional-warning")
            let page = try #require(f.screens.pageContent(for: .forecast, size: viewport)?.page)
            let catalog = Catalog(locale: f.shell.locale)
            let expander = try await hosted.visibleElement("chart-expander")
            #expect(expander.accessibilityLabel == catalog("LOC_NATIVE_EXPAND_HOURLY"))
            try hosted.tap("chart-expander")
            try await hosted.settle()
            let expanded = try #require(f.screens.pageContent(for: .forecast, size: viewport))
            #expect(expanded.expanded)
            #expect(hosted.element("chart-expander")?.accessibilityLabel == catalog("LOC_NATIVE_COLLAPSE_HOURLY"))
            let graph = try #require(expanded.hourly)
            let winds = graph.detail.children.flatMap { node -> [String] in
                guard case .group(let group) = node else { return [] }
                return group.children.compactMap { child in
                    guard case .text(let value) = child, value.tspan?.text == f.shell.holder.state?.units.windSpeedUnit else { return nil }
                    return value.text
                }
            }
            #expect(winds.contains(tag == "fr-CA" ? "8,5" : "8.5"))
            if tag == "fr-CA" { #expect(!winds.contains("8.5")) }
            try capture(hosted, "localized-expanded-hourly-madrid-\(tag)")
            let separator = tag == "fr-CA" ? "," : "."
            let numbers = ["precipitation.png": "0\(separator)5", "wind.png": "8\(separator)5",
                           "visibility.png": "3\(separator)5",
                           "pressure.png": catalog.localization.number(1002.5, maximumFractionDigits: 1)]
            for (image, number) in numbers {
                let row = try #require(page.detailWeather?.first { $0.image.name == image })
                #expect(row.text.map(\.text).joined().contains(number))
            }
            let displayedHour = try #require(page.hourlyAqi?.first?.heading)
            let wallTime = try #require(NativeLocale.wallClock(date: "20261204", hour: 13))
            #expect(displayedHour == catalog.localization.timestamp(wallTime, zone: .gmt, style: .hour))
            #expect(tag != "en-US" || displayedHour.contains("PM"))
            let aqi = try await hosted.visibleElement("forecast-hourly-aqi-0")
            #expect(aqi.accessibilityLabel?.contains(displayedHour) == true)
            let precipitation = try await hosted.visibleElement("forecast-detail-precipitation.png")
            #expect(precipitation.accessibilityLabel?.contains("0\(separator)5") == true)
            try capture(hosted, "localized-weather-details-madrid-\(tag)")
        }
    }

    @Test func untaggedLegacyAirDoesNotInheritTheNewResponseLanguage() async throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("tw-localized-cache-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: path) }
        let at = Date()
        let old = WeatherTabTests.Server { _ in .answer(0.01, Self.weather(at, country: "ES", reviewMetrics: true)) }
        let legacy = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: path, http: old)
        let units = UnitSettings.defaults(region: "CA")
        _ = await legacy.load(Self.madrid, units: units, acceptLanguage: "en-US", force: true)
        let cache = try #require(FileManager.default.contentsOfDirectory(at: path, includingPropertiesForKeys: nil).first)
        var record = try #require(try JSONValue.parse(Data(contentsOf: cache)).objectValue)
        #expect(record["weather"]?["airInfoList"] != nil)
        record["requestLanguage"] = nil
        try Data(JSONValue.object(record).jsonText.utf8).write(to: cache, options: .atomic)
        let fresh = WeatherTabTests.Server { _ in .answer(0.01, Self.weather(at, country: "ES", modeledAir: true)) }
        let reopened = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: path, http: fresh)
        #expect(reopened.cached(Self.madrid)?.weather["airInfoList"] != nil, "offline still keeps legacy data")
        _ = await reopened.load(Self.madrid, units: units, acceptLanguage: "fr-CA", force: true)
        let entry = try #require(reopened.cached(Self.madrid))
        #expect(entry.requestLanguage == "fr-CA")
        #expect(entry.weather["airInfoList"] == nil)
        #expect(entry.weather["currentWeather"]?["arpltn"]?["pm25Value"]?.numberValue?.double == 18)
    }

    @Test func SC_3_SC_4_warningExpiresAndRevealsAgencyLink() async throws {
        let start = Date()
        let warning = Self.warning(start, expires: 10)
        let f = fixture(places: [Self.madrid], tag: "en-US") { url in
            url.path.hasSuffix("/warnings") ? .answer(0.01, warning) : .answer(0.01, Self.weather(start, country: "ES"))
        }
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content)
                                        .modifier(RegionalWeatherSheet(screens: f.screens)), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        f.screens.handle(.launch)
        try await wait(hosted, "regional-warning")
        #expect(f.screens.regional.forecast?.warnings.first?.endsAt == nil)
        #expect(f.screens.regional.officialFooter == nil)
        var opened: URL?
        f.screens.openURL = { opened = $0 }
        try capture(hosted, "madrid-warning-banner")
        try hosted.tap("regional-warning")
        try await wait(hosted, "regional-warning-source")
        try capture(hosted, "madrid-warning-details")
        try hosted.tap("regional-warning-source")
        #expect(opened?.absoluteString == "https://www.aemet.es/es/eltiempo/prediccion/avisos")
        #expect(await AirLiveTests.wait(15) { f.screens.regional.sheet == nil && f.screens.regional.forecast?.hasWarning == false })
        #expect(f.screens.regional.officialFooter?.host == "www.aemet.es")
    }

    enum WarningStartupOrder: String, CaseIterable {
        case warningThenWeather, acceptedThenReplacementFails, weatherThenLateWarning, weatherFailureThenWarning

        var warningFirst: Bool { self == .warningThenWeather || self == .acceptedThenReplacementFails }
    }

    @Test(arguments: WarningStartupOrder.allCases)
    func startupWarningKeepsItsReceiptUntilAnActualReplacement(_ order: WarningStartupOrder) async throws {
        let now = Date(timeIntervalSince1970: 1_797_294_000)
        let clock = StartupClock(now: now)
        let original = Self.warning(now, expires: 50)
        let replacement = Data(String(decoding: original, as: UTF8.self)
            .replacingOccurrences(of: "\"one\"", with: "\"two\"").replacingOccurrences(of: "Strong wind", with: "Snow").utf8)
        let body = Self.weather(now, country: "ES")
        let http = StartupHTTP(lateWarning: original)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("tw-startup-warning-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: directory) }
        var state = ShellFixture.state()
        state.places[1] = Self.madrid
        let shell = ShellFixture.shell(state, languages: ["en-US"])
        let units = state.units
        let language = shell.locale.acceptLanguage
        let seed = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: directory,
                                     http: WeatherTabTests.Server { _ in .answer(0, body) },
                                     clock: StartupClock(now: now.addingTimeInterval(-900)))
        _ = await seed.load(Self.madrid, units: units, acceptLanguage: language, force: true)
        let repository = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: directory, http: http, clock: clock)
        #expect(repository.regionalEntry(Self.madrid)?.isLive == false)
        let session = WeatherSession(repository: repository, holder: shell.holder, acceptLanguage: { language }, clock: clock)
        let screens = WeatherScreens(session: session, shell: shell, screenSize: CGSize(width: 393, height: 852))
        defer { screens.regional.synchronize(active: false) }
        try #require(await AirLiveTests.wait(2) { http.starts == ["warnings-1"] })
        #expect(screens.regional.presentation?.messages.isEmpty == true)
        screens.handle(.launch)
        try #require(await AirLiveTests.wait(2) { http.starts == ["warnings-1", "weather-1"] })

        func shows(_ id: String) -> Bool { screens.regional.presentation?.messages.contains { $0.id == id } == true }
        if order.warningFirst {
            http.answer("warnings-1", original)
            try #require(await AirLiveTests.wait(2) { shows("one") })
        }
        if order == .weatherFailureThenWarning {
            http.answer("weather-1", nil)
            try #require(await AirLiveTests.wait(2) { session.retry })
            session.closeRetry()
            http.answer("warnings-1", original)
            try #require(await AirLiveTests.wait(2) { shows("one") })
            #expect(http.starts == ["warnings-1", "weather-1"])
            #expect(http.cancellations.isEmpty)
            #expect(screens.regional.forecast?.hasWarning == true)
            print("\(order.rawValue) starts=\(http.starts) cancelled=\(http.cancellations) finished=\(http.finished)")
            session.reload(.retry)
            try #require(await AirLiveTests.wait(2) { http.starts.last == "weather-2" })
            #expect(!screens.regional.allowsCompatibility)
            #expect(shows("one"))
            http.answer("weather-2", nil)
            try #require(await AirLiveTests.wait(2) { session.retry })
            session.closeRetry()
            #expect(!screens.regional.allowsCompatibility)
            #expect(shows("one"))
            session.reload(.retry)
            try #require(await AirLiveTests.wait(2) { http.starts.last == "weather-3" })
            #expect(!screens.regional.allowsCompatibility)
            http.answer("weather-3", body)
            try #require(await AirLiveTests.wait(2) { http.starts.last == "warnings-2" })
            #expect(screens.regional.allowsCompatibility)
            #expect(shows("one"))
            http.answer("warnings-2", nil)
            try #require(await AirLiveTests.wait(2) { http.finished.contains("warnings-2") })
        } else {
            http.answer("weather-1", body)
            try #require(await AirLiveTests.wait(2) { http.starts == ["warnings-1", "weather-1", "warnings-2"] })
            if order == .weatherThenLateWarning {
                try #require(await AirLiveTests.wait(2) { http.cancellations == ["warnings-1"] })
                #expect(!shows("one"))
            } else {
                #expect(http.cancellations.isEmpty)
                #expect(shows("one"))
            }
            if order == .acceptedThenReplacementFails {
                http.answer("warnings-2", nil)
                try #require(await AirLiveTests.wait(2) { http.finished.contains("warnings-2") })
                #expect(shows("one"))
            } else {
                http.answer("warnings-2", replacement)
                try #require(await AirLiveTests.wait(2) { shows("two") })
                #expect(!shows("one"))
            }
        }
        let report = "\(order.rawValue) starts=\(http.starts) cancelled=\(http.cancellations) finished=\(http.finished)"
        print(report)
        #expect(screens.regional.presentation(at: now.addingTimeInterval(50))?.messages.contains { $0.action == "warnings" } == false)
    }

    private struct StartupClock: AppClock {
        let now: Date
        func sleep(for duration: Duration) async throws { try await Task.sleep(for: duration) }
    }

    private final class StartupHTTP: WeatherHTTP, @unchecked Sendable {
        private enum Answer { case success(Data), failure }
        private let lock = NSLock()
        private let lateWarning: Data
        private var requested: [String] = []
        private var cancelled: [String] = []
        private var completed: [String] = []
        private var answers: [String: Answer] = [:]

        init(lateWarning: Data) { self.lateWarning = lateWarning }
        var starts: [String] { lock.withLock { requested } }
        var cancellations: [String] { lock.withLock { cancelled } }
        var finished: [String] { lock.withLock { completed } }

        func answer(_ request: String, _ data: Data?) {
            lock.withLock { answers[request] = data.map(Answer.success) ?? .failure }
        }

        func get(_ url: URL, headers: [String: String]) async throws -> Data {
            let prefix = url.lastPathComponent == "warnings" ? "warnings-" : "weather-"
            let request = lock.withLock {
                let name = prefix + String(requested.filter { $0.hasPrefix(prefix) }.count + 1)
                requested.append(name)
                return name
            }
            defer { lock.withLock { completed.append(request) } }
            do {
                while true {
                    switch lock.withLock({ answers[request] }) {
                    case .success(let data): return data
                    case .failure: throw URLSessionGet.StatusError(status: 503)
                    case nil: try await Task.sleep(for: .milliseconds(10))
                    }
                }
            } catch is CancellationError {
                lock.withLock { cancelled.append(request) }
                if request == "warnings-1" { return lateWarning }
                throw CancellationError()
            }
        }
    }

    @Test func MN_8_lateWarningCannotFollowCitySwitch() async throws {
        let now = Date()
        let f = fixture(places: [Self.madrid, Self.tokyo], tag: "ko-KR") { url in
            if url.path.hasSuffix("/warnings") { return .answer(0.8, Self.warning(now, expires: 15)) }
            return .answer(0.01, Self.weather(now, country: url.path.contains("35.68") ? "JP" : "ES"))
        }
        f.screens.handle(.launch)
        #expect(await AirLiveTests.wait(3) { f.server.requests.contains { $0.0.path.hasSuffix("/warnings") } })
        f.screens.session.openPlace(2)
        try await Task.sleep(for: .seconds(1))
        #expect(f.screens.regional.forecast?.country == "JP")
        #expect(f.screens.regional.forecast?.hasWarning == false)
    }

    private func verifyNamedExpanderAtAccessibilitySize() async throws {
        let f = localizedMadrid("en-US")
        let hosted = try Self.hostedLocalizedScene(f, type: .accessibility1)
        defer { hosted.close() }
        f.screens.handle(.launch)
        try await wait(hosted, "chart-expander")
        let button = try await hosted.visibleElement("chart-expander")
        let catalog = Catalog(locale: f.shell.locale)
        #expect(button.accessibilityLabel == catalog("LOC_NATIVE_EXPAND_HOURLY"))
        #expect(button.accessibilityTraits.contains(.button))
        let frame = button.accessibilityFrame
        #expect(frame.width >= 44 && abs(frame.height - 64) < 0.5, "Named accessibility target: \(frame)")
        let requests = f.server.requests.count
        try hosted.tap("chart-expander")
        #expect(await AirLiveTests.wait(5) { f.screens.scope?.expand == true })
        #expect(hosted.element("chart-expander")?.accessibilityLabel == catalog("LOC_NATIVE_COLLAPSE_HOURLY"))
        #expect(f.server.requests.count == requests)
    }

    @Test func SC_5_SC_6_SC_7_SC_8_forecastSwitchingAndAirSheet() async throws {
        try await verifyNamedExpanderAtAccessibilitySize()
        let now = Date()
        let f = fixture(places: [Self.tokyo], tag: "en-US") { url in
            if url.path.hasSuffix("/air-forecast") { return .answer(0.03, Self.air(now)) }
            return .answer(0.01, Self.weather(now, country: "JP", air: true))
        }
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content)
                                        .modifier(RegionalWeatherSheet(screens: f.screens)),
                                    size: CGSize(width: 393, height: 852), dynamicType: .xxxLarge)
        defer { hosted.close() }
        f.screens.handle(.launch)
        try await wait(hosted, "chart-expander")
        #expect(await AirLiveTests.wait(5) { f.screens.regional.forecast?.hasAir == true })
        #expect(f.screens.regional.forecast?.policy.tier1Keys.contains(.wbgtHeat) == true)
        let tab = try #require(hosted.element("shell-tab-forecast"))
        let wind = try await hosted.visibleElement("chart-expander")
        #expect(tab.accessibilityFrame.width >= 48 && tab.accessibilityFrame.height >= 48)
        #expect(wind.accessibilityFrame.width >= 44 && abs(wind.accessibilityFrame.height - 44) < 0.5, "Wind target: \(wind.accessibilityFrame)")
        #expect(tab.accessibilityTraits.contains(.selected))
        let requests = f.server.requests.count
        try hosted.tap("chart-expander")
        #expect(await AirLiveTests.wait(5) { f.screens.scope?.expand == true })
        #expect(f.server.requests.count == requests)
        try capture(hosted, "tokyo-hourly-wind-large-type")
        f.shell.select(.dailyforecast)
        try await hosted.settle()
        f.screens.openLinkTab(.air, pollutant: "pm25")
        #expect(f.screens.regional.sheet == .air)
        try await wait(hosted, "regional-air-forecast-heading")
        #expect(f.shell.selected == .forecast)
        #expect(f.screens.regional.preferredPollutant == "pm25")
        #expect(f.screens.regional.forecast?.air?.attribution == "OpenWeather")
        #expect(f.screens.regional.forecast?.stationAir == nil)
        let readings = try #require(hosted.element("regional-coordinate-air-row")?.accessibilityLabel)
        for expected in ["O₃ · 0.041 ppm", "NO₂ · 0.012 ppm", "SO₂ · 0.003 ppm", "CO · 0.2 ppm",
                         "PM2.5 · 36 µg/m³", "PM10 · 49 µg/m³"] {
            #expect(readings.contains(expected), "Coordinate forecast: \(readings)")
        }
        try capture(hosted, "tokyo-air-forecast-sheet")
        try hosted.tap("regional-sheet-close")
        try await hosted.settle(450)
        #expect(f.screens.regional.sheet == nil)
        f.shell.select(.dailyforecast)
        try await wait(hosted, "regional-daily-ranges")
        #expect(f.server.requests.count == requests)
    }

    @Test func SC_8_threeTabsAndPickerAvoidInjectedBookFold() async throws {
        let now = Date()
        let f = fixture(places: [Self.tokyo], tag: "en-US") { _ in .answer(0.01, Self.weather(now, country: "JP")) }
        let size = CGSize(width: 951, height: 669)
        let fold = CGRect(x: 460, y: 0, width: 31, height: size.height)
        let banner = BannerLayoutTests.Banner()
        banner.shown = true
        let hosted = try HostedView(BannerLayoutTests.Host(model: f.shell, banner: banner,
                                    content: f.screens.content, region: fold), size: size, dynamicType: .accessibility1)
        defer { hosted.close() }
        f.screens.handle(.launch)
        try await wait(hosted, "chart-expander")
        try await wait(hosted, "test-banner")
        for id in ["shell-tab-search", "shell-tab-forecast", "shell-tab-dailyforecast", "chart-expander", "test-banner"] {
            let frame = try #require(hosted.element(id)).accessibilityFrame
            #expect(!frame.intersects(fold), "\(id) \(frame) intersects \(fold)")
        }
        #expect(hosted.element("shell-tab-air") == nil)
        try capture(hosted, "three-tabs-book-fold")
    }

    @Test func domesticWarningAreasAndStationRowsStaySeparate() async throws {
        let now = Date()
        let jeju = Place(currentPosition: false, disable: false, name: "Jeju", country: "KR",
                         location: Location(lat: 33.25, long: 126.57))
        let weather = Self.kmaWeather(now)
        let f = fixture(places: [jeju], tag: "en-KR") { _ in .answer(0.01, weather) }
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content)
                                        .modifier(RegionalWeatherSheet(screens: f.screens)),
                                    size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        f.screens.handle(.launch)
        try await wait(hosted, "regional-warning-list")
        _ = try await hosted.visibleElement("regional-warning-list")
        try hosted.tap("regional-warning-list")
        try await wait(hosted, "regional-warning-sheet")
        let areas = hosted.elements().compactMap(\.accessibilityLabel)
        #expect(areas.contains("제주도산지"))
        #expect(areas.contains("서귀포시동부"))
        try hosted.tap("regional-sheet-close")
        try await hosted.settle(450)
        try hosted.tap("regional-inline-air")
        #expect(f.shell.selected == .air)
        try await wait(hosted, "regional-station-observed-0")
        let observed = try #require(hosted.element("regional-station-observed-0")?.accessibilityLabel)
        let modeled = try #require(hosted.element("regional-station-modeled-0")?.accessibilityLabel)
        #expect(observed.contains("AQI · 47") && observed.contains("0.041 ppm"))
        #expect(modeled.contains("AQI · 89") && modeled.contains("Published"))
        try capture(hosted, "domestic-air-station-observed-and-modeled")
    }

    @Test func modeledCurrentAirKeepsSourceAndIsNeverLabeledObserved() async throws {
        let now = Date()
        let f = fixture(places: [Self.tokyo], tag: "en-US") { _ in
            .answer(0.01, Self.weather(now, country: "JP", modeledAir: true))
        }
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content)
                                        .modifier(RegionalWeatherSheet(screens: f.screens)), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        f.screens.handle(.launch)
        try #require(await AirLiveTests.wait(5) { f.screens.regional.forecast?.hasAir == true })
        f.screens.openLinkTab(.air, pollutant: "o3")
        try await wait(hosted, "regional-air-current-heading")
        #expect(hosted.element("regional-air-current-heading")?.accessibilityLabel == "Modeled estimate")
        #expect(hosted.element("regional-air-observed-heading") == nil)
        let labels = hosted.elements().compactMap(\.accessibilityLabel)
        #expect(labels.contains("OpenWeather"))
        #expect(labels.contains("O₃ · 0.041 ppm"))
        try capture(hosted, "tokyo-modeled-current-air")
    }

    @Test func openAirSheetRemovesRowsAtTheirValidTimeAndDismissesAfterTheLastRow() async throws {
        try await checkAirSheetExpiry(explicit: false)
    }

    @Test func explicitAirSheetExplainsUnavailabilityAfterTheLastRow() async throws {
        try await checkAirSheetExpiry(explicit: true)
    }

    private func checkAirSheetExpiry(explicit: Bool) async throws {
        let f = fixture(places: [Self.tokyo], tag: "en-US") { url in
            if url.path.hasSuffix("/air-forecast") { return .answer(0.01, Self.air(Date(), offsets: [5, 10])) }
            return .answer(0.01, Self.weather(Date(), country: "JP", air: true))
        }
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content)
                                        .modifier(RegionalWeatherSheet(screens: f.screens)), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        f.screens.handle(.launch)
        try #require(await AirLiveTests.wait(5) { f.screens.regional.forecast?.airHours.count == 2 })
        if explicit { f.screens.openLinkTab(.air, pollutant: "pm25") }
        else { f.screens.regional.openAir(pollutant: "pm25") }
        try await wait(hosted, "regional-air-forecast-heading")
        try #require(await AirLiveTests.wait(7) {
            f.screens.regional.sheet == .air && f.screens.regional.forecast?.airHours.count == 1
        })
        try await hosted.settle(200)
        let visibleRows = hosted.elements().filter { HostedView.identifier($0) == "regional-coordinate-air-row" }
            .compactMap(\.accessibilityLabel)
        #expect(visibleRows.contains { $0.contains("PM2.5 · 37 µg/m³") })
        #expect(!visibleRows.contains { $0.contains("PM2.5 · 36 µg/m³") })
        try capture(hosted, "tokyo-air-sheet-after-first-row-expires")
        #expect(await AirLiveTests.wait(8) { f.screens.regional.forecast?.hasAir == false })
        if explicit {
            try await wait(hosted, "regional-air-unavailable")
            #expect(f.screens.regional.sheet == .air)
            try hosted.tap("regional-sheet-close")
            #expect(f.screens.regional.sheet == nil)
        } else {
            #expect(f.screens.regional.sheet == nil)
        }
    }

    @Test func dailyPrecipitationUVWarningAndPollenAppearWithoutTemperatures() async throws {
        let now = Date()
        let f = fixture(places: [Self.madrid], tag: "en-US") { url in
            switch url.lastPathComponent {
            case "warnings": .answer(0.01, Self.warning(now, expires: 7200))
            case "pollen-forecast": .answer(0.01, Self.pollen(now))
            default: .answer(0.01, Self.weather(now, country: "ES", dailyTemperatures: false))
            }
        }
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        f.screens.handle(.launch)
        try #require(await AirLiveTests.wait(5) {
            f.screens.regional.forecast.map { $0.hasWarning && $0.pollen != nil } == true
        })
        f.shell.select(.dailyforecast)
        try await wait(hosted, "regional-daily-precipitation")
        let rain = try #require(hosted.element("regional-daily-precipitation")?.accessibilityLabel)
        #expect(rain.contains("70%") && rain.contains("5 mm"))
        #expect(hosted.element("regional-daily-uv")?.accessibilityLabel == "UV 8")
        #expect(hosted.element("regional-daily-warning") != nil)
        #expect(hosted.element("regional-daily-pollen") != nil)
        #expect(hosted.element("regional-daily-temperature") == nil)
        try capture(hosted, "madrid-daily-metrics-without-temperatures")
    }


    @Test(arguments: [true, false])
    func madridPublicAirSettlesWithAndWithoutFeed(populated: Bool) async throws {
        let at = Date()
        let f = fixture(places: [Self.madrid], tag: "es-ES") { url in
            switch url.lastPathComponent {
            case "warnings": .answer(0.01, Self.warning(at, expires: 60))
            default: .answer(0.01, Self.weather(at, country: "ES", air: false, modeledAir: populated))
            }
        }
        let hosted = try Self.hostedLocalizedScene(f, type: .large)
        defer { hosted.close() }
        f.screens.handle(.launch)
        try await wait(hosted, "regional-warning")
        let publicURL = try #require(URL(string: "https://link.todayweather.ai/loc?lat=40.42&lon=-3.7&name=Madrid&view=air&pollutant=pm25"))
        let target = try #require(DeepLink.parse(publicURL.absoluteString))
        switch target {
        case .coordinate(_, _, _, let view, let metric):
            #expect(view == .air)
            f.screens.openLinkTab(.air, pollutant: metric)
        default:
            Issue.record("Expected Madrid coordinate route")
        }
        try await wait(hosted, "regional-air-sheet")
        #expect(f.shell.selected == .forecast)
        #expect(f.server.requests.filter { $0.0.lastPathComponent == "air-forecast" }.isEmpty)
    }

    func localizedMadrid(_ tag: String) -> Fixture {
        let at = Date()
        return fixture(places: [Self.madrid], tag: tag) { url in
            switch url.lastPathComponent {
            case "warnings": .answer(0.01, Self.warning(at, expires: 60))
            case "air-forecast": .answer(0.01, Self.air(at))
            case "pollen-forecast": .answer(0.01, Self.pollen(at))
            default: .answer(0.01, Self.weather(at, country: "ES", air: true, modeledAir: true,
                                               dailyTemperatures: false))
            }
        }
    }

    static func hostedLocalizedScene(_ f: Fixture, type: DynamicTypeSize) throws -> HostedView {
        try HostedView(ShellView(model: f.shell, content: f.screens.content)
                            .modifier(RegionalWeatherSheet(screens: f.screens))
                            .environment(\.locale, f.shell.locale.resolved.formatLocale),
                       size: CGSize(width: 375, height: 667), dynamicType: type)
    }

    typealias Fixture = (server: WeatherTabTests.Server, shell: ShellModel, screens: WeatherScreens)

    private func fixture(places: [Place], tag: String,
                         behavior: @escaping @Sendable (URL) -> WeatherTabTests.Server.Behavior) -> Fixture {
        var state = ShellFixture.state()
        state.places = [.currentPositionPlaceholder] + places
        let shell = ShellFixture.shell(state, languages: [tag])
        let server = WeatherTabTests.Server(behavior)
        let repository = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: nil, http: server)
        let language = shell.locale.acceptLanguage
        let session = WeatherSession(repository: repository, holder: shell.holder, acceptLanguage: { language })
        return (server, shell, WeatherScreens(session: session, shell: shell, screenSize: CGSize(width: 393, height: 852)))
    }

    private func wait(_ hosted: HostedView, _ id: String) async throws {
        try #require(await AirLiveTests.wait(8) { hosted.element(id) != nil }, "\(id)")
        try await hosted.settle(200)
    }

    private func capture(_ hosted: HostedView, _ name: String) throws {
        let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
            hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
        }
        Attachment.record(try #require(image.pngData()), named: "\(name).png")
    }

    nonisolated private static func iso(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions.insert(.withFractionalSeconds)
        return formatter.string(from: date)
    }

    nonisolated static func warning(_ now: Date, expires: TimeInterval) -> Data {
        let from = iso(now.addingTimeInterval(-3600)), until = iso(now.addingTimeInterval(expires))
        return Data("""
            {"location":{"lat":40.42,"lon":-3.7,"country":"ES"},"checkedAt":"\(iso(now))",
            "sources":[{"issuer":"AEMET","state":"current","asOf":"\(from)","freshUntil":"\(until)"}],
            "warnings":[{"id":"one","issuer":"AEMET","issuerLabel":"AEMET","event":"Strong wind",
            "level":"naranja","description":"Strong winds expected.","effectiveAt":"\(from)","expiresAt":"\(until)",
            "sourceUrl":"https://www.aemet.es/es/eltiempo/prediccion/avisos"}]}
            """.utf8)
    }

    nonisolated static func air(_ now: Date, offsets: [TimeInterval] = [3600]) -> Data {
        let rows = offsets.enumerated().map { index, offset in
            """
            {"at":"\(iso(now.addingTimeInterval(offset)))","indexes":{"owm":4},
             "pollutants":{"pm25":\(36 + index),"pm10":49,"o3":0.041,"no2":0.012,"so2":0.003,"co":0.2}}
            """
        }.joined(separator: ",")
        return Data("""
            {"source":"openweather","attribution":"OpenWeather","retrievedAt":"\(iso(now))",
            "rows":[\(rows)]}
            """.utf8)
    }

    nonisolated static func pollen(_ now: Date) -> Data {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Europe/Madrid")
        formatter.dateFormat = "yyyy-MM-dd"
        let date = formatter.string(from: now.addingTimeInterval(3600))
        return Data("""
            {"source":"cams_europe","region":"ES","attribution":"CAMS · CC BY 4.0","retrievedAt":"\(iso(now))",
             "timeZone":"Europe/Madrid","unit":"grains/m3","aggregation":"daily-max","referenceTime":"\(iso(now))",
             "days":[{"dateLocal":"\(date)","hours":24,"plants":[{"code":"BIRCH","concentration":142.5}]}]}
            """.utf8)
    }

    nonisolated private static func kmaWeather(_ now: Date) -> Data {
        let observed = iso(now.addingTimeInterval(-3600))
        let published = iso(now.addingTimeInterval(-7200))
        return Data("""
            {"source":"KMA","country":"KR","short":[],"midData":{"dailyData":[]},
             "current":{"specialInfo":[
                {"weatherStr":"호우","levelStr":"경보","locationName":"제주도산지"},
                {"weatherStr":"호우","levelStr":"주의보","locationName":"서귀포시동부"}
             ]},"airInfoList":[{"stationName":"Jongno","attribution":"AirKorea","last":{"dataTime":"\(observed)"},
             "pollutants":{"aqi":{"hourly":[{"date":"\(observed)","val":47},{"date":"\(observed)","pubDate":"\(published)","val":89}]},
             "o3":{"hourly":[{"date":"\(observed)","val":0.041}]}}}]}
            """.utf8)
    }

    nonisolated static func weather(_ now: Date, country: String, air: Bool = false, modeledAir: Bool = false,
                                             dailyTemperatures: Bool = true, reviewMetrics: Bool = false) -> Data {
        let at = iso(now.addingTimeInterval(3600))
        var row: [String: Any] = ["at": at, "time": 14, "fromToday": 0, "skyIcon": "sun", "t3h": 24, "t1h": 24,
                                  "sensorytem": 26, "temp_c": 24, "ftemp_c": 26, "windSpd_ms": 8, "wsd": 8, "reh": 60]
        var daily: [String: Any] = ["at": at, "fromToday": 0, "skyIcon": "sun", "pop": 70, "rn1": 5, "uvIndex": 8]
        if dailyTemperatures {
            daily["tmn"] = 21
            daily["tmx"] = 29
        }
        if reviewMetrics { row["wsd"] = 8.5 }
        var current = row
        if modeledAir {
            current["arpltn"] = ["source": "openweather", "attribution": "OpenWeather", "observedAt": iso(now),
                                 "o3Value": 0.041, "pm25Value": 18]
        }
        var airInfo: [[String: Any]]?
        if reviewMetrics {
            current["date"] = "20261204"
            current["time"] = 13
            current["wsd"] = 8.5
            current["visibility"] = 3.5
            current["hPa"] = 1002.5
            current["rn1"] = 0.5
            airInfo = [["last": ["dataTime": "2026-12-04 12:00"],
                        "pollutants": ["aqi": ["hourly": [
                            ["date": "2026-12-04 13:00", "grade": 2, "str": "Moderate"],
                            ["date": "2026-12-04 14:00", "grade": 2, "str": "Moderate"]
                        ]]]]]
        }
        var json: [String: Any] = ["country": country, "daily": [daily], "hourly": Array(repeating: row, count: 10),
                                   "thisTime": [row, current], "air": [], "airForecastAvailable": air,
                                   "pollenForecastAvailable": !dailyTemperatures,
                                   "timezone": ["timezoneId": country == "JP" ? "Asia/Tokyo" : "Europe/Madrid"],
                                   "hourlyDetails": [["at": at, "wbgtC": 27.5, "uvIndex": 7, "windGustMps": 11.0]]]
        if let airInfo { json["airInfoList"] = airInfo }
        return (try? JSONSerialization.data(withJSONObject: json)) ?? Data()
    }
}
}
