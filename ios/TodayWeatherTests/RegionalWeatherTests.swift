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
            let wind = try #require(hosted.element("regional-pill-wind"))
            #expect(tab.accessibilityFrame.height >= 48)
            #expect(wind.accessibilityFrame.width >= 44 && wind.accessibilityFrame.height >= 44)
            #expect(wind.accessibilityLabel == catalog("LOC_REGIONAL_WIND_PILL"))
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

    @Test func SC_5_SC_6_SC_7_SC_8_forecastSwitchingAndAirSheet() async throws {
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
        try await wait(hosted, "regional-pill-wind")
        #expect(await AirLiveTests.wait(5) { f.screens.regional.forecast?.hasAir == true })
        #expect(f.screens.regional.forecast?.policy.tier1Keys.contains(.wbgtHeat) == true)
        let tab = try #require(hosted.element("shell-tab-forecast"))
        let wind = try #require(hosted.element("regional-pill-wind"))
        #expect(tab.accessibilityFrame.width >= 48 && tab.accessibilityFrame.height >= 48)
        #expect(wind.accessibilityFrame.width >= 44 && wind.accessibilityFrame.height >= 44, "Wind target: \(wind.accessibilityFrame)")
        #expect(tab.accessibilityTraits.contains(.selected))
        let requests = f.server.requests.count
        try hosted.tap("regional-pill-wind")
        try await wait(hosted, "regional-hourly-wind")
        #expect(f.screens.regional.pill == .wind && f.server.requests.count == requests)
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
        try await wait(hosted, "regional-pill-wind")
        try await wait(hosted, "test-banner")
        for id in ["shell-tab-search", "shell-tab-forecast", "shell-tab-dailyforecast", "regional-pill-weather",
                   "regional-pill-wind", "test-banner"] {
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
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content),
                                    size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        f.screens.handle(.launch)
        try await wait(hosted, "regional-warning")
        #expect(hosted.element("regional-warning")?.accessibilityLabel?.contains("제주도산지") == true)
        try hosted.tap("regional-pill-airPollen")
        try await wait(hosted, "regional-station-observed-0")
        let observed = try #require(hosted.element("regional-station-observed-0")?.accessibilityLabel)
        let modeled = try #require(hosted.element("regional-station-modeled-0")?.accessibilityLabel)
        #expect(observed.contains("AQI · 47") && observed.contains("0.041 ppm"))
        #expect(modeled.contains("AQI · 89") && modeled.contains("Published"))
        try capture(hosted, "domestic-air-station-observed-and-modeled")
        try hosted.tap("regional-inline-air")
        #expect(f.shell.selected == .air)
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
        let f = fixture(places: [Self.tokyo], tag: "en-US") { url in
            if url.path.hasSuffix("/air-forecast") { return .answer(0.01, Self.air(Date(), offsets: [5, 10])) }
            return .answer(0.01, Self.weather(Date(), country: "JP", air: true))
        }
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content)
                                        .modifier(RegionalWeatherSheet(screens: f.screens)), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        f.screens.handle(.launch)
        try #require(await AirLiveTests.wait(5) { f.screens.regional.forecast?.airHours.count == 2 })
        f.screens.openLinkTab(.air, pollutant: "pm25")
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
        #expect(await AirLiveTests.wait(8) {
            f.screens.regional.sheet == nil && f.screens.regional.forecast?.hasAir == false
        })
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

    fileprivate func fixture(places: [Place], tag: String,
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

    fileprivate func wait(_ hosted: HostedView, _ id: String) async throws {
        try #require(await AirLiveTests.wait(8) { hosted.element(id) != nil }, "\(id)")
        try await hosted.settle(200)
    }

    fileprivate func capture(_ hosted: HostedView, _ name: String) throws {
        let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
            hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
        }
        Attachment.record(try #require(image.pngData()), named: "\(name).png")
    }

    nonisolated fileprivate static func iso(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions.insert(.withFractionalSeconds)
        return formatter.string(from: date)
    }

    nonisolated private static func warning(_ now: Date, expires: TimeInterval) -> Data {
        let from = iso(now.addingTimeInterval(-3600)), until = iso(now.addingTimeInterval(expires))
        return Data("""
            {"location":{"lat":40.42,"lon":-3.7},"checkedAt":"\(iso(now))",
            "sources":[{"issuer":"AEMET","state":"current","asOf":"\(from)","freshUntil":"\(until)"}],
            "warnings":[{"id":"one","issuer":"AEMET","issuerLabel":"AEMET","event":"Strong wind",
            "level":"naranja","description":"Strong winds expected.","effectiveAt":"\(from)","expiresAt":"\(until)",
            "sourceUrl":"https://www.aemet.es/es/eltiempo/prediccion/avisos"}]}
            """.utf8)
    }

    nonisolated fileprivate static func air(_ now: Date, offsets: [TimeInterval] = [3600]) -> Data {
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

    nonisolated private static func pollen(_ now: Date) -> Data {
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

    nonisolated fileprivate static func weather(_ now: Date, country: String, air: Bool = false, modeledAir: Bool = false,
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

extension HostedShellTests {
    /// Named offline scenarios for the #3313 manual. Results are captured from production views.
    @MainActor
    struct ManualScenarioTests {
        private let fixtures = RegionalWeatherTests()

        @Test func parisWarningExpiresAtSourceFreshness() async throws {
            let city = Self.place("Paris", "FR", 48.86, 2.35)
            let now = Date()
            let from = RegionalWeatherTests.iso(now.addingTimeInterval(-3600))
            let fresh = RegionalWeatherTests.iso(now.addingTimeInterval(30))
            let expires = RegionalWeatherTests.iso(now.addingTimeInterval(3600))
            let uri = "https://vigilance.meteofrance.fr/fr"
            let reply = Data("""
                {"location":{"lat":48.86,"lon":2.35},"checkedAt":"\(RegionalWeatherTests.iso(now))",
                 "sources":[{"issuer":"meteo-france","state":"current","asOf":"\(from)","freshUntil":"\(fresh)"}],
                 "warnings":[{"id":"fr-red","issuer":"meteo-france","issuerLabel":"Météo-France",
                   "event":"Vent violent","level":"rouge","description":"Restez à l’abri.",
                   "effectiveAt":"\(from)","expiresAt":"\(expires)","sourceUrl":"\(uri)"}]}
                """.utf8)
            let f = fixtures.fixture(places: [city], tag: "fr-FR") { url in
                url.lastPathComponent == "warnings" ? .answer(0.01, reply)
                    : .answer(0.01, RegionalWeatherTests.weather(now, country: "FR"))
            }
            let hosted = try host(f)
            defer { hosted.close() }
            try await fixtures.wait(hosted, "regional-warning")
            let forecast = try #require(f.screens.regional.forecast)
            let warning = try #require(forecast.warnings.first)
            #expect(warning.endsAt == nil && RegionalForecast.WarningLevel(warning.payload["level"]?.stringValue) == .red)
            #expect(hosted.element("regional-warning")?.accessibilityLabel?.contains("Vent violent") == true)
            #expect(f.screens.regional.officialFooter == nil)
            try fixtures.capture(hosted, "localized-sc3-paris-banner")
            try hosted.tap("shell-tab-dailyforecast")
            try await fixtures.wait(hosted, "regional-daily-warning")
            try hosted.tap("shell-tab-forecast")
            try await fixtures.wait(hosted, "regional-warning")
            var opened: URL?
            f.screens.openURL = { opened = $0 }
            try hosted.tap("regional-warning")
            try await fixtures.wait(hosted, "regional-warning-source")
            #expect(label(hosted, containing: "Restez à l’abri."))
            try fixtures.capture(hosted, "localized-sc3-paris-detail")
            try hosted.tap("regional-warning-source")
            #expect(opened?.absoluteString == uri)
            try #require(await AirLiveTests.wait(38) {
                f.screens.regional.sheet == nil && f.screens.regional.forecast?.hasWarning == false
            })
            try await hosted.settle(500)
            #expect(hosted.element("regional-warning") == nil)
            #expect(f.screens.regional.officialFooter?.absoluteString == uri)
            try fixtures.capture(hosted, "localized-sc3-paris-after-expiry")
            try hosted.tap("shell-tab-dailyforecast")
            try await fixtures.wait(hosted, "regional-daily-ranges")
            #expect(hosted.element("regional-daily-warning") == nil)
        }

        @Test(arguments: [
            ("Chicago", "US", 41.88, -87.63, "en-US", "https://www.weather.gov/alerts"),
            ("Buenos Aires", "AR", -34.60, -58.38, "es-ES", "https://www.smn.gob.ar/alertas")
        ])
        func overseasPortalsAndWind(_ name: String, _ country: String, _ lat: Double, _ lon: Double,
                                    _ locale: String, _ portal: String) async throws {
            let now = Date()
            let f = fixtures.fixture(places: [Self.place(name, country, lat, lon)], tag: locale) { url in
                url.lastPathComponent == "warnings" ? .fail(0.01, 404)
                    : .answer(0.01, RegionalWeatherTests.weather(now, country: country))
            }
            let opener = RecordingOpener()
            let actions = SettingsActions(holder: f.shell.holder, session: f.screens.session, push: nil)
            let settings = SettingsScreens(shell: f.shell, actions: actions, opener: opener,
                mail: FeedbackMail(to: "", version: "", deviceId: { "" }, userAgent: FixedUserAgent(text: "")))
            f.shell.onMenuRow = settings.menuRow
            f.screens.openURL = { opener.open($0) }
            let hosted = try host(f)
            defer { hosted.close() }
            try await fixtures.wait(hosted, "regional-warning-portal")
            #expect(hosted.element("regional-warning") == nil)
            try hosted.tap("regional-warning-portal")
            try hosted.tap("shell-menu-button")
            try #require(try await hosted.menuInPlace())
            try fixtures.capture(hosted, "localized-sc4-\(country)-menu")
            try hosted.tap("shell-menu-officialWarningsLink")
            try hosted.tap("shell-menu-nullschoolWind")
            let coordinates = String(format: "%.2f,%.2f,3000", locale: Locale(identifier: "en_US_POSIX"), lon, lat)
            #expect(opener.opened.map(\.absoluteString) == [
                portal, portal, "https://earth.nullschool.net/#current/wind/surface/level/orthographic=\(coordinates)"
            ])
        }

        /// SC-4 omission: a city in a country without an official-warning portal mapping (Bangkok, TH) shows neither
        /// the Hourly footer nor the side-menu link in the three-tab en-US shell. London (GB, mapped) in the same
        /// setup is the positive control, so the absence is not an empty page or a closed menu.
        @Test(arguments: [
            ("Bangkok", "TH", 13.76, 100.50, nil),
            ("London", "GB", 51.51, -0.13, "https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings")
        ] as [(String, String, Double, Double, String?)])
        func unmappedCountryOmitsOfficialWarningLinks(_ name: String, _ country: String, _ lat: Double, _ lon: Double,
                                                      _ portal: String?) async throws {
            let now = Date()
            #expect(RegionalPolicy.officialWarningPortal(country) == portal)
            let f = fixtures.fixture(places: [Self.place(name, country, lat, lon)], tag: "en-US") { url in
                url.lastPathComponent == "warnings" ? .fail(0.01, 404)
                    : .answer(0.01, RegionalWeatherTests.weather(now, country: country))
            }
            let opener = RecordingOpener()
            let actions = SettingsActions(holder: f.shell.holder, session: f.screens.session, push: nil)
            let settings = SettingsScreens(shell: f.shell, actions: actions, opener: opener,
                mail: FeedbackMail(to: "", version: "", deviceId: { "" }, userAgent: FixedUserAgent(text: "")))
            f.shell.onMenuRow = settings.menuRow
            f.screens.openURL = { opener.open($0) }
            let hosted = try host(f)
            defer { hosted.close() }
            // Run 47548900280: the second case's response loaded 9.6 s after its request while the host loaded its
            // accessibility bundles, past the shared 8 s wait.
            try #require(await AirLiveTests.wait(30) { hosted.element("forecast-hero-temperature") != nil })
            try #require(await AirLiveTests.wait(10) { f.screens.regional.forecast != nil })
            #expect(f.screens.regional.forecast?.country == country)
            // The mapped control waits for its footer; the unmapped city gets the same time to (not) show one.
            if portal != nil { try await fixtures.wait(hosted, "regional-warning-portal") } else { try await hosted.settle(500) }
            #expect(hosted.element("shell-tab-air") == nil, "three-tab shell: the side link would show if mapped")
            #expect(hosted.element("regional-warning") == nil)
            #expect(f.screens.regional.officialFooter?.absoluteString == portal)
            #expect((hosted.element("regional-warning-portal") != nil) == (portal != nil), "footer")
            try fixtures.capture(hosted, "localized-sc4-\(country)-hourly")
            try hosted.tap("shell-menu-button")
            try #require(try await hosted.menuInPlace())
            #expect(hosted.element("shell-menu-nullschoolWind") != nil, "the menu is open with its rows")
            #expect((hosted.element("shell-menu-officialWarningsLink") != nil) == (portal != nil), "menu link")
            try fixtures.capture(hosted, "localized-sc4-\(country)-menu-omission")
            if let portal {
                try hosted.tap("shell-menu-officialWarningsLink")
                #expect(opener.opened.map(\.absoluteString) == [portal])
            } else {
                #expect(opener.opened.isEmpty)
            }
        }

        @Test(arguments: ["cams_europe", "google"])
        func berlinPollenUsesProviderScale(_ provider: String) async throws {
            let now = Date()
            let reference = RegionalWeatherTests.iso(now)
            let cams = provider == "cams_europe"
            let day = Self.wall(now, cams ? "Europe/Berlin" : "UTC", "yyyy-MM-dd")
            let attribution = cams ? "CAMS · CC BY 4.0" : "Google Maps"
            let payload = cams ? """
                {"source":"cams_europe","region":"DE","attribution":"\(attribution)","retrievedAt":"\(reference)",
                 "timeZone":"Europe/Berlin","unit":"grains/m3","aggregation":"daily-max","referenceTime":"\(reference)",
                 "days":[{"dateLocal":"\(day)","hours":24,"plants":[{"code":"BIRCH","concentration":85}]}]}
                """ : """
                {"source":"google","region":"DE","attribution":"\(attribution)","retrievedAt":"\(reference)",
                 "days":[{"dateUtc":"\(day)","plants":[{"code":"BIRCH","index":4,"inSeason":true}]}]}
                """
            let f = fixtures.fixture(places: [Self.place("Berlin", "DE", 52.52, 13.41)], tag: "de-DE") { url in
                if url.lastPathComponent == "pollen-forecast" { return .answer(0.01, Data(payload.utf8)) }
                return .answer(0.01, RegionalWeatherTests.weather(now, country: "DE", dailyTemperatures: false))
            }
            let hosted = try host(f)
            defer { hosted.close() }
            try await fixtures.wait(hosted, "regional-highlight-pollen")
            try hosted.tap("regional-highlight-pollen")
            try await fixtures.wait(hosted, "regional-pollen")
            #expect(f.screens.regional.pill == .airPollen)
            #expect(label(hosted, containing: attribution))
            #expect(label(hosted, containing: cams ? "85 grains/m³" : "4 / 5"))
            #expect(label(hosted, containing: "(UTC)") == !cams)
            try fixtures.capture(hosted, "localized-sc5-berlin-\(provider)")
        }

        @Test(arguments: ["station-and-forecast", "forecast-only", "neither"])
        func mexicoCityAndSantiagoAir(_ availability: String) async throws {
            let now = Date()
            let station = availability == "station-and-forecast"
            let forecast = availability != "neither"
            let country = station ? "MX" : "CL"
            let place = station ? Self.place("Ciudad de México", country, 19.43, -99.13)
                                : Self.place("Santiago", country, -33.45, -70.67)
            let zone = station ? "America/Mexico_City" : "America/Santiago"
            var json = try Self.weather(now, country: country, timezone: zone, air: forecast)
            if station {
                let observed = RegionalWeatherTests.iso(now.addingTimeInterval(-1200))
                json["airInfoList"] = [["stationName": "Centro", "attribution": "Station fixture", "last": ["dataTime": observed],
                    "pollutants": ["aqi": ["hourly": [["date": observed, "val": 135]]]]]]
            }
            let data = try JSONSerialization.data(withJSONObject: json)
            let f = fixtures.fixture(places: [place], tag: "en-MX") { url in
                if url.lastPathComponent == "air-forecast", forecast { return .answer(0.01, RegionalWeatherTests.air(now)) }
                return .answer(0.01, data)
            }
            let hosted = try host(f)
            defer { hosted.close() }
            try await fixtures.wait(hosted, "regional-pill-weather")
            #expect(hosted.element("shell-tab-air") == nil)
            if forecast {
                try await fixtures.wait(hosted, "regional-highlight-aqi")
                try fixtures.capture(hosted, "localized-sc6-\(country)-\(availability)-chip")
                try hosted.tap("regional-highlight-aqi")
                try await fixtures.wait(hosted, "regional-air-forecast-heading")
                #expect(label(hosted, containing: "OpenWeather"))
                #expect((hosted.element("regional-station-observed-0") != nil) == station)
                if station {
                    let observed = try #require(hosted.element("regional-station-observed-0")?.accessibilityLabel)
                    #expect(observed.contains("135"))
                    #expect(label(hosted, containing: "Centro"))
                }
                try fixtures.capture(hosted, "localized-sc6-\(country)-\(availability)-sheet")
                try hosted.tap("regional-sheet-close")
                try await hosted.settle(500)
                #expect(f.screens.regional.sheet == nil && f.shell.selected == .forecast)
            } else {
                #expect(f.screens.regional.forecast?.hasAir == false)
                #expect(hosted.element("regional-highlight-aqi") == nil)
                #expect(hosted.element("regional-pill-airPollen") == nil)
                try fixtures.capture(hosted, "localized-sc6-\(country)-\(availability)")
            }
        }

        @Test(arguments: [true, false])
        func sydneyUVAndSantiagoDaily(_ daytime: Bool) async throws {
            let now = Date()
            let country = daytime ? "AU" : "CL"
            let zone = daytime ? "Australia/Sydney" : "America/Santiago"
            let city = daytime ? Self.place("Sydney", country, -33.87, 151.21) : Self.place("Santiago", country, -33.45, -70.67)
            let day = Self.wall(now, zone, "yyyy.MM.dd")
            var json = try Self.weather(now, country: country, timezone: zone)
            let at = RegionalWeatherTests.iso(now.addingTimeInterval(600))
            json["hourlyDetails"] = [["at": at, "uvIndex": daytime ? 4 : 0]]
            json["daily"] = [["at": at, "fromToday": 0, "skyIcon": "sun", "pop": 65, "rn1": 12, "tmn": 3, "tmx": 22,
                              "sunrise": day + " 00:00", "sunset": day + " 23:59"]]
            let data = try JSONSerialization.data(withJSONObject: json)
            let f = fixtures.fixture(places: [city], tag: daytime ? "en-AU" : "es-ES") { _ in .answer(0.01, data) }
            let hosted = try host(f)
            defer { hosted.close() }
            try await fixtures.wait(hosted, "regional-pill-weather")
            #expect((hosted.element("regional-highlight-uv") != nil) == daytime)
            #expect((f.screens.regional.forecast?.policy.uvWindow != nil) == daytime)
            try fixtures.capture(hosted, "localized-sc7-\(country)-hourly")
            try hosted.tap("shell-tab-dailyforecast")
            try await fixtures.wait(hosted, "regional-daily-temperature")
            #expect(hosted.element("regional-daily-temperature")?.accessibilityLabel == "3–22°C")
            let rain = try #require(hosted.element("regional-daily-precipitation")?.accessibilityLabel)
            #expect(rain.contains("65%") && rain.contains("12 mm"))
            try fixtures.capture(hosted, "localized-sc7-\(country)-daily")
        }

        @Test func koreanTokyoFooterAndWindResetAfterSavedCityChange() async throws {
            let at = Date()
            let tokyo = Self.place("Tokyo", "JP", 35.68, 139.69)
            let london = Self.place("London", "GB", 51.507, -0.128)
            let hour = RegionalWeatherTests.iso(at.addingTimeInterval(3600))
            var japanese = try Self.weather(at, country: "JP", timezone: "Asia/Tokyo")
            japanese["hourlyDetails"] = [["at": hour, "uvIndex": 0]]
            let tokyoBody = try JSONSerialization.data(withJSONObject: japanese, options: [.sortedKeys])
            let calm: [String: Any] = ["at": hour, "time": 14, "fromToday": 0, "skyIcon": "sun",
                                      "t1h": 16, "t3h": 16, "temp_c": 16, "ftemp_c": 16, "uvIndex": 0]
            let londonBody = try JSONSerialization.data(withJSONObject: [
                "country": "GB", "timezone": ["timezoneId": "Europe/London"], "thisTime": [calm, calm],
                "hourly": Array(repeating: calm, count: 10),
                "daily": [["at": hour, "fromToday": 0, "skyIcon": "sun", "tmn": 9, "tmx": 17, "uvIndex": 0]],
                "air": [], "airForecastAvailable": false
            ], options: [.sortedKeys])
            let server = WeatherTabTests.Server { url in
                if url.lastPathComponent == "warnings" { return .fail(0.01, 404) }
                if url.path.contains("35.68,139.69") { return .answer(0.01, tokyoBody) }
                if url.path.contains("51.507,-0.128") { return .answer(0.01, londonBody) }
                return .fail(0.01, 404)
            }
            Attachment.record(tokyoBody, named: "localized-edge-tokyo-fixture.json")
            Attachment.record(londonBody, named: "localized-edge-london-fixture.json")
            var opened: URL?
            defer {
                let requests = server.requests.map { "\($0.0.absoluteString)\t\($0.1["Accept-Language"] ?? "")" }
                let lines = ["request_url\taccept_language"] + requests + ["handoff\t\(opened?.absoluteString ?? "")"]
                Attachment.record(Data(lines.joined(separator: "\n").utf8), named: "localized-edge-requests.tsv")
            }
            let app = AppLaunch(store: MemoryStore(),
                                environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "test",
                                                   serverURL: "https://offline-fixture.test"),
                                weatherHTTP: server, weatherCache: nil,
                                location: { TestLocation(system: .denied) }, placeSearch: { nil })
            var state = ShellFixture.state()
            state.places = [.currentPositionPlaceholder, tokyo, london]
            app.migrationFinished(state)
            let shell = try #require(app.shell)
            let screens = try #require(app.weather)
            screens.openURL = { opened = $0 }
            let hosted = try HostedView(ShellView(model: shell, content: app.tabContent)
                .modifier(RegionalWeatherSheet(screens: screens)), size: CGSize(width: 393, height: 852))
            defer { hosted.close() }
            screens.handle(.launch)
            try await fixtures.wait(hosted, "forecast-hero-temperature")
            let raw = try #require(screens.regional.forecast)
            #expect(raw.country == "JP")
            #expect(label(hosted, containing: "Tokyo"))
            #expect(hosted.element("forecast-hero-temperature")?.accessibilityLabel?.contains("24") == true)
            #expect(ShellTab.allCases.allSatisfy { hosted.element("shell-tab-\($0.rawValue)") != nil })
            #expect(hosted.element("regional-warning") == nil)
            try fixtures.capture(hosted, "localized-edge-ko-tokyo-hourly")

            var views = [hosted.host.view!]
            var scrolls: [UIScrollView] = []
            while let view = views.popLast() {
                if let scroll = view as? UIScrollView, scroll.contentSize.height > scroll.bounds.height {
                    scrolls.append(scroll)
                }
                views.append(contentsOf: view.subviews)
            }
            let scroll = try #require(scrolls.max { $0.contentSize.height < $1.contentSize.height })
            let start = scroll.contentOffset
            let end = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
            scroll.setContentOffset(CGPoint(x: start.x, y: end), animated: false)
            try await hosted.settle()
            let footer = try #require(hosted.element("regional-warning-portal"))
            let tab = try #require(hosted.element("shell-tab-forecast"))
            #expect(hosted.window.frame.contains(footer.accessibilityFrame))
            #expect(footer.accessibilityFrame.maxY <= tab.accessibilityFrame.minY)
            try hosted.tap("regional-warning-portal")
            #expect(opened?.absoluteString == "https://www.jma.go.jp/bosai/warning/")
            try fixtures.capture(hosted, "localized-edge-ko-tokyo-jma-footer")
            scroll.setContentOffset(start, animated: false)
            try await hosted.settle()
            try hosted.tap("regional-pill-wind")
            try await fixtures.wait(hosted, "regional-hourly-wind")
            let windText = try #require(hosted.elements().compactMap(\.accessibilityLabel).first {
                $0.contains("풍속") && $0.contains("8 m/s")
            })
            #expect(!windText.contains("돌풍"))
            #expect(raw.hours.contains { $0.sample.windMps == 8 })
            #expect(raw.hours.allSatisfy { $0.sample.windGustMps == nil })
            #expect(hosted.element("regional-pill-wind")?.accessibilityTraits.contains(.selected) == true)
            try fixtures.capture(hosted, "localized-edge-ko-tokyo-wind-without-gust")

            try hosted.tap("shell-tab-search")
            try await fixtures.wait(hosted, "places-name-2")
            try hosted.tap("places-name-2")
            try #require(await AirLiveTests.wait(10) {
                shell.selected == .forecast && screens.regional.forecast?.country == "GB"
            })
            try await fixtures.wait(hosted, "regional-pill-weather")
            let next = try #require(screens.regional.forecast)
            #expect(shell.viewedPlace?.name == "London")
            #expect(next.policy.tier1Keys.isEmpty)
            #expect(!next.policy.pills.contains(.wind))
            #expect(hosted.element("regional-pill-wind") == nil)
            #expect(hosted.element("regional-hourly-wind") == nil)
            #expect(screens.regional.pill == .weather)
            #expect(hosted.element("regional-pill-weather")?.accessibilityTraits.contains(.selected) == true)
            #expect(server.requests.contains { $0.0.path.contains("51.507,-0.128") })
            #expect(server.requests.allSatisfy { $0.1["Accept-Language"] == "ko-KR" })
            try fixtures.capture(hosted, "localized-edge-ko-london-weather-reset")
        }

        private func host(_ f: RegionalWeatherTests.Fixture) throws -> HostedView {
            let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content)
                .modifier(RegionalWeatherSheet(screens: f.screens))
                .environment(\.locale, f.shell.locale.resolved.formatLocale), size: CGSize(width: 393, height: 852))
            f.screens.handle(.launch)
            return hosted
        }

        private func label(_ hosted: HostedView, containing text: String) -> Bool {
            hosted.elements().contains { $0.accessibilityLabel?.contains(text) == true }
        }

        nonisolated private static func place(_ name: String, _ country: String, _ lat: Double, _ lon: Double) -> Place {
            Place(currentPosition: false, disable: false, name: name, country: country, location: Location(lat: lat, long: lon))
        }

        private static func weather(_ at: Date, country: String, timezone: String, air: Bool = false) throws -> [String: Any] {
            var json = try #require(JSONSerialization.jsonObject(with: RegionalWeatherTests.weather(at, country: country, air: air)) as? [String: Any])
            json["timezone"] = ["timezoneId": timezone]
            return json
        }

        private static func wall(_ at: Date, _ zone: String, _ pattern: String) -> String {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(identifier: zone)
            formatter.dateFormat = pattern
            return formatter.string(from: at)
        }
    }
}
