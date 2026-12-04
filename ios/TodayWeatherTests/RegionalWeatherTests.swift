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

    private typealias Fixture = (server: WeatherTabTests.Server, shell: ShellModel, screens: WeatherScreens)

    private func fixture(places: [Place], tag: String,
                         behavior: @escaping @Sendable (URL) -> WeatherTabTests.Server.Behavior) -> Fixture {
        var state = ShellFixture.state()
        state.places = [.currentPositionPlaceholder] + places
        let shell = ShellFixture.shell(state, languages: [tag])
        let server = WeatherTabTests.Server(behavior)
        let repository = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: nil, http: server)
        let session = WeatherSession(repository: repository, holder: shell.holder, acceptLanguage: { "en-US" })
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

    nonisolated private static func air(_ now: Date) -> Data {
        Data("""
            {"source":"openweather","attribution":"OpenWeather","retrievedAt":"\(iso(now))",
            "rows":[{"at":"\(iso(now.addingTimeInterval(3600)))","indexes":{"owm":4},"pollutants":{"pm25":36,"o3":90}}]}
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

    nonisolated private static func weather(_ now: Date, country: String, air: Bool = false) -> Data {
        let at = iso(now.addingTimeInterval(3600))
        let row: [String: Any] = ["at": at, "time": 14, "fromToday": 0, "skyIcon": "sun", "t3h": 24, "t1h": 24,
                                  "sensorytem": 26, "temp_c": 24, "ftemp_c": 26, "windSpd_ms": 8, "wsd": 8, "reh": 60]
        let daily: [String: Any] = ["at": at, "fromToday": 0, "tmn": 21, "tmx": 29, "skyIcon": "sun",
                                    "pop": 45, "rn1": 2.5, "uvIndex": 7]
        let json: [String: Any] = ["country": country, "daily": [daily], "hourly": Array(repeating: row, count: 10),
                                   "thisTime": [row, row], "airForecastAvailable": air,
                                   "timezone": ["timezoneId": country == "JP" ? "Asia/Tokyo" : "Europe/Madrid"],
                                   "hourlyDetails": [["at": at, "wbgtC": 27.5, "uvIndex": 7, "windGustMps": 11.0]]]
        return (try? JSONSerialization.data(withJSONObject: json)) ?? Data()
    }
}
}
