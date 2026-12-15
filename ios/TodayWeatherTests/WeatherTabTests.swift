import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

/// The weather pages in the shell (IN-08, #2957): launch and manual refresh load the selected place,
/// the request carries the WebView's `Accept-Language` and the units, the header shows the spinner while the place loads
/// (O17), a failure shows the retry confirmation O03 with the Cordova texts and its OK reloads, the expander is stored, the
/// pollen and air-forecast popups, and a late response stays with its place (V09). The server is a double in this test;
/// the state is injected through the `AppStateHolder` (an unsigned build has no App Group container).
@MainActor
@Suite(.serialized)
struct WeatherTabTests {
    /// A server double on the real clock: per request the behavior its URL asks for.
    final class Server: WeatherHTTP, @unchecked Sendable {
        enum Behavior { case answer(Double, Data), fail(Double, Int) }
        private let lock = NSLock()
        private var recorded: [(URL, [String: String])] = []
        let behavior: @Sendable (URL) -> Behavior
        init(_ behavior: @escaping @Sendable (URL) -> Behavior) { self.behavior = behavior }
        var requests: [(URL, [String: String])] { lock.withLock { recorded } }

        func get(_ url: URL, headers: [String: String]) async throws -> Data {
            lock.withLock { recorded.append((url, headers)) }
            switch behavior(url) {
            case .answer(let seconds, let body):
                try await Task.sleep(for: .seconds(seconds))
                return body
            case .fail(let seconds, let status):
                try await Task.sleep(for: .seconds(seconds))
                throw URLSessionGet.StatusError(status: status)
            }
        }
    }

    struct Fixture {
        let server: Server
        let holder: AppStateHolder
        let shell: ShellModel
        let screens: WeatherScreens

        @MainActor
        init(_ behavior: @escaping @Sendable (URL) -> Server.Behavior, screenSize: CGSize = CGSize(width: 393, height: 852),
             clock: any AppClock = SystemClock()) {
            server = Server(behavior)
            holder = AppStateHolder(store: Memory())
            let seoul = Place(currentPosition: false, disable: false, name: "회현동", address: "대한민국 서울특별시 중구 회현동",
                              country: "KR", location: Location(lat: 37.56, long: 126.98))
            let london = Place(currentPosition: false, disable: false, name: "런던", address: "영국 런던", country: "GB",
                               location: Location(lat: 51.51, long: -0.13))
            holder.load(AppState(places: [.currentPositionPlaceholder, seoul, london], placeIndex: 1,
                                 units: .defaults(region: "KR"), cordovaExtras: JSONObject([("startVersion", 1)])))
            shell = ShellModel(holder: holder, locale: ShellLocale(preferredLanguages: ["ko-KR"]), version: "test")
            let repository = WeatherRepository(baseURL: "https://server.test.invalid", cacheDirectory: nil, http: server, clock: clock)
            let session = WeatherSession(repository: repository, holder: holder, acceptLanguage: { "ko-KR,ko;q=0.9" }, clock: clock)
            screens = WeatherScreens(session: session, shell: shell, screenSize: screenSize)
        }
    }

    final class Memory: AppStateSaving, @unchecked Sendable {
        func save(_ state: AppState) throws {}
    }

    static func body(_ fixture: String) -> Data {
        (try? Data(contentsOf: References.url("forecast-\(fixture).input.json"))) ?? Data()
    }

    static func byPlace(seoul: Double = 0.05, london: Double = 0.05) -> @Sendable (URL) -> Server.Behavior {
        let s = body("kma-seoul"), l = body("vc-london")
        return { url in url.path.contains("37.56,126.98") ? .answer(seoul, s) : .answer(london, l) }
    }

    // The app-hosted tests run one at a time (the scheme's `parallelizable = "NO"`), so no screenshot suite holds the
    // main actor meanwhile; the wait ends as soon as the condition holds.
    private func eventually(_ seconds: Double = 30, _ condition: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if condition() { return true }
            try? await Task.sleep(for: .milliseconds(20))
        }
        return condition()
    }

    @Test func rankedSummaryUsesTheWeatherRequestAndKeepsAirAccessible() async throws {
        let text = "최저 -3도, 최고 6도, 입춘"
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Seoul")
        formatter.dateFormat = "yyyy-MM-dd"
        let body = try #require(try JSONValue.parse(Self.body("kma-seoul")).objectValue)
        let current = try #require(body["current"]?.objectValue)
        let marked = current.setting("summary", .string(text)).setting("summaryForDate", .string(formatter.string(from: Date())))
        let data = Data(JSONValue.object(body.setting("current", .object(marked))).jsonText.utf8)
        let f = Fixture { _ in .answer(0.01, data) }
        f.screens.handle(.launch)
        #expect(await eventually { f.screens.pageContent?.page.hero?.summary == text })
        #expect(f.screens.pageContent?.page.hero?.summaryAir == nil)
        #expect(f.server.requests.count == 1)
        f.screens.handle(.resume)
        #expect(f.screens.pageContent?.page.hero?.summary == text)
        f.screens.perform(.airInfo("aqi"))
        #expect(f.shell.selected == .air)
    }

    @Test func manualRefreshWaitsForTheSelectedPlacesResponse() async throws {
        let f = Fixture(Self.byPlace(seoul: 0.4))
        #expect(f.shell.selected == .forecast)
        f.screens.handle(.launch)
        #expect(await eventually { f.server.requests.count == 1 })
        let (url, headers) = try #require(f.server.requests.first)
        #expect(url.absoluteString == "https://server.test.invalid/weather/v000903/coord/37.56,126.98?temperatureUnit=C"
                + "&windSpeedUnit=m/s&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit=airkorea&airForecastSource=kaq")
        #expect(headers["Accept-Language"] == "ko-KR,ko;q=0.9", "the WebView's header (ShellLocale.acceptLanguage)")
        // O17: the spinner in the title while the place loads (with the search button after it, #3180).
        #expect(f.screens.session.loadingSelected)
        #expect(f.screens.content(.forecast)?.titleAccessory != nil)
        #expect(await eventually { f.screens.scope?.currentWeather != nil })
        let content = try #require(f.screens.content(.forecast))
        #expect(content.title == "회현동")
        #expect(!f.screens.session.loadingSelected, "loaded: no spinner")
        #expect(content.titleLeading == nil, "no location glyph for a saved place")
        #expect(content.titleAccessory != nil, "the search button (#3180)")
        #expect(f.holder.state?.places[1].source == "KMA")

        await f.screens.session.refresh()
        #expect(f.server.requests.count == 2)
        #expect(!f.screens.session.loadingSelected)
        // The Daily tab opens a new visit of the same place.
        f.shell.tapTab(.dailyforecast)
        #expect(await eventually { f.screens.scope?.type == .mid })
        #expect(f.screens.content(.dailyforecast)?.title == "회현동")
        #expect(f.server.requests.count == 2, "opening a tab loads nothing")
    }

    @Test func aFailureShowsTheRetryConfirmationAndOKReloads() async throws {
        let f = Fixture { _ in .fail(0.05, 503) }
        f.screens.handle(.launch)
        #expect(await eventually { !f.shell.popups.isEmpty })
        let popup = try #require(f.shell.popups.first)
        // The texts and buttons of the captured Cordova popup (ForecastReference/forecast-captures.json, o03-weather).
        let captured = try #require(try References.json("forecast-captures.json")["pages"]?["o03-weather"]?["popup"])
        #expect(popup.title == captured["title"]?.stringValue)
        #expect(popup.lines == captured["body"]?.arrayValue?.compactMap(\.stringValue))
        #expect(popup.buttons.map(\.text) == captured["buttons"]?.arrayValue?.compactMap { $0["text"]?.stringValue })
        #expect(popup.buttons.map(\.style) == [.standard, .positive], "button-default, button-positive")
        await f.screens.session.refresh()
        try await Task.sleep(for: .milliseconds(300))
        #expect(f.server.requests.count == 1, "reloads wait while the confirmation is open")
        f.shell.tapPopupButton(1)
        #expect(await eventually { f.server.requests.count == 2 }, "OK reloads")
        #expect(await eventually { f.shell.popups.count == 1 }, "and fails again: one confirmation")
        f.shell.tapPopupButton(0)
        #expect(f.shell.popups.isEmpty)
        #expect(!f.screens.session.retry)
    }

    @Test func theExpanderAndThePopups() async throws {
        let f = Fixture(Self.byPlace())
        f.screens.handle(.launch)
        #expect(await eventually { f.screens.scope?.currentWeather != nil })
        f.screens.toggleExpanded()
        #expect(f.screens.scope?.expand == true)
        #expect(f.holder.state?.expandShortChart == true, "`expandShortChart` is stored")

        let catalog = Catalog(code: "ko")
        f.screens.perform(.pollen([PollenRow(labelKey: "LOC_POLLEN_PINE", gradeLabel: "높음", infoKey: "LOC_POLLEN_PINE_INFO",
                                             adviceKey: "LOC_POLLEN_ADVICE_2")]))
        let pollen = try #require(f.shell.popups.last)
        #expect(pollen.title == catalog("LOC_POLLEN_RISK"))
        #expect(pollen.lines == ["\(catalog("LOC_POLLEN_PINE")): 높음", catalog("LOC_POLLEN_PINE_INFO"), catalog("LOC_POLLEN_ADVICE_2"),
                                 catalog("LOC_POLLEN_SOURCE")])
        #expect(pollen.buttons.map(\.text) == [catalog("LOC_CLOSE")])
        f.shell.tapPopupButton(0)
        f.screens.perform(.airForecastInfo("airkorea"))
        #expect(f.shell.popups.last?.lines == [catalog("LOC_AIRKOREA_DESCRIPTION")])
        f.shell.tapPopupButton(0)
        f.screens.perform(.airForecastInfo("other"))
        #expect(f.shell.popups.isEmpty, "only kaq and airkorea have a description")
        f.screens.perform(.airInfo("aqi"))
        #expect(f.shell.selected == .air, "`goAirInfoPage` opens the Air tab")
    }

    /// V09: Seoul's slow answer arrives after the swipe to London; the page shows London's weather and Seoul keeps its own.
    @Test func aLateResponseStaysWithItsPlace() async throws {
        let f = Fixture(Self.byPlace(seoul: 1.2, london: 0.05))
        f.screens.handle(.launch)
        #expect(await eventually { f.server.requests.count == 1 })
        f.screens.session.next()
        #expect(f.holder.state?.placeIndex == 2)
        #expect(await eventually { f.screens.scope?.source?.stringValue == "VC" })
        #expect(await eventually { f.holder.state?.places[1].source == "KMA" }, "Seoul's answer is saved with Seoul")
        try await Task.sleep(for: .milliseconds(200))
        #expect(f.screens.content(.forecast)?.title == "런던")
        #expect(f.screens.scope?.currentWeather?["skyIcon"] == f.screens.session.record(f.holder.state!.places[2])["currentWeather"]?["skyIcon"])
        #expect(f.screens.pageContent?.page.arrows == true, "two enabled places: the arrows")
    }
}

extension HostedShellTests {
@MainActor
struct RankedForecastScreenTests {
    private final class Clock: AppClock, @unchecked Sendable {
        private let lock = NSLock()
        private var date = Date(timeIntervalSince1970: 1_797_307_200)
        var now: Date { lock.withLock { date } }
        func move(by seconds: TimeInterval) { lock.withLock { date = date.addingTimeInterval(seconds) } }
        func sleep(for duration: Duration) async throws { try await Task.sleep(for: duration) }
    }

    @Test(arguments: [false, true], [false, true])
    func rankedRowsOnBothTabsOpenWarningsAndAir(large: Bool, airFirst: Bool) async throws {
        let clock = Clock()
        let start = clock.now.timeIntervalSince1970
        let warning = "서울특별시 대설경보 외 2건"
        let air = "초미세먼지 매우나쁨"
        let rows = airFirst ? [(air, "air", "air:pm25"), (warning, "warning", "warning:snow")]
                            : [(warning, "warning", "warning:snow"), (air, "air", "air:pm25")]
        let weather = try response(rows, start: start)
        let warnings = try NationFixtures.body("special")
        let f = WeatherTabTests.Fixture({ url in
            .answer(0, url.path.hasSuffix("/kma/special") ? warnings : weather)
        }, clock: clock)
        let nation = NationScreens(shell: f.shell, source: NationSource(baseURL: "https://server.test.invalid", http: f.server))
        let hosted = try HostedView(ShellView(model: f.shell, content: { f.screens.content($0) }, page: nation.pageView),
                                    size: CGSize(width: 393, height: 852), dynamicType: large ? .accessibility1 : .large)
        defer { hosted.close() }
        let variant = "\(large ? "large" : "standard")-\(airFirst ? "air-first" : "warning-first")"
        f.screens.handle(.launch)

        func checkRows() throws {
            let first = try #require(hosted.element("forecast-ranked-row-1"))
            let second = try #require(hosted.element("forecast-ranked-row-2"))
            #expect(first.accessibilityLabel == rows[0].0)
            #expect(second.accessibilityLabel == rows[1].0)
            #expect(first.accessibilityTraits.contains(.button) && second.accessibilityTraits.contains(.button))
            #expect(first.accessibilityFrame.maxY <= second.accessibilityFrame.minY + 1)
            if large {
                #expect((airFirst ? second : first).accessibilityFrame.height > 44, "the warning wraps at large text")
            }
            #expect(hosted.elements().filter { $0.accessibilityLabel == warning }.count == 1)
            #expect(hosted.elements().filter { $0.accessibilityLabel == air }.count == 1)
        }

        for _ in 0..<80 where hosted.element("forecast-ranked-row-2") == nil { try await hosted.settle(50) }
        try checkRows()
        try capture(hosted, "\(variant)-hourly")
        try hosted.tap("forecast-ranked-row-\(airFirst ? 2 : 1)")
        for _ in 0..<80 where nation.cards.isEmpty { try await hosted.settle(50) }
        #expect(nation.page == .warnings && !nation.cards.isEmpty)
        #expect(hosted.element("nation-card-0") != nil)
        try capture(hosted, "\(variant)-warnings")
        try hosted.tap("nation-back")
        try await hosted.settle()
        try hosted.tap("shell-tab-dailyforecast")
        try await hosted.settle()
        try checkRows()
        try capture(hosted, "\(variant)-daily")
        try hosted.tap("forecast-ranked-row-\(airFirst ? 1 : 2)")
        try await hosted.settle()
        #expect(f.shell.selected == .air && f.screens.airScope?.aqiCode == "aqi")
        #expect(hosted.element("air-gauge") != nil)
        try capture(hosted, "\(variant)-air")

        try hosted.tap("shell-tab-dailyforecast")
        try await hosted.settle()
        clock.move(by: 60)
        f.screens.handle(.resume)
        try await hosted.settle()
        #expect(hosted.element("forecast-ranked-row-1") == nil)
        #expect(f.screens.pageContent?.page.hero?.summary == "흐림")
        #expect(f.server.requests.filter { $0.0.path.contains("/coord/") }.count == 1)
        try capture(hosted, "\(variant)-expired")
    }

    @Test(arguments: [false, true], [false, true])
    func staticForecastFallbackRows(large: Bool, rain: Bool) async throws {
        let clock = Clock()
        let first = rain ? "15시부터 비" : "어제보다 -1℃, 흐림"
        let range = "최고 9℃, 최저 3℃"
        let rows = [(first, rain ? "weather" : "comparison", rain ? "rain:start-202612151500" : "comparison"),
                    (range, "range", "range")]
        let data = try response(rows, start: clock.now.timeIntervalSince1970, rain: rain)
        let f = WeatherTabTests.Fixture({ _ in .answer(0, data) }, clock: clock)
        let hosted = try HostedView(ShellView(model: f.shell, content: { f.screens.content($0) }),
                                    size: CGSize(width: 393, height: 852), dynamicType: large ? .accessibility1 : .large)
        defer { hosted.close() }
        f.screens.handle(.launch)
        for _ in 0..<80 where hosted.element("forecast-ranked-row-2") == nil { try await hosted.settle(50) }
        if rain {
            try hosted.tap("shell-tab-dailyforecast")
            try await hosted.settle()
        }
        #expect(f.shell.selected == (rain ? .dailyforecast : .forecast))
        let firstRow = try #require(hosted.element("forecast-ranked-row-1"))
        let rangeRow = try #require(hosted.element("forecast-ranked-row-2"))
        #expect(firstRow.accessibilityLabel == first)
        #expect(rangeRow.accessibilityLabel == range)
        #expect(!firstRow.accessibilityTraits.contains(.button) && !rangeRow.accessibilityTraits.contains(.button))
        let firstFrame = firstRow.accessibilityFrame
        let rangeFrame = rangeRow.accessibilityFrame
        #expect(!firstFrame.isEmpty && !rangeFrame.isEmpty && firstFrame.maxY <= rangeFrame.minY,
                "Ranked rows must have nonempty, vertically disjoint accessibility frames. First: \(firstFrame), range: \(rangeFrame)")
        let selected = try #require(f.screens.pageContent?.page.hero?.rankedRows)
        #expect(selected.count == 2 && selected.allSatisfy { $0.action == nil })
        try capture(hosted, "\(large ? "large" : "standard")-\(rain ? "rain-daily" : "quiet-hourly")")
    }

    private func capture(_ hosted: HostedView, _ name: String) throws {
        let renderer = UIGraphicsImageRenderer(bounds: hosted.window.bounds)
        let image = renderer.image { _ in hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true) }
        Attachment.record(try #require(image.pngData()), named: "ranked-\(name).png")
    }

    private func response(_ rows: [(String, String, String)], start: Double, rain: Bool? = nil) throws -> Data {
        var answer = try #require(try JSONValue.parse(WeatherTabTests.body("kma-seoul")).objectValue)
        var current = try #require(answer["current"]?.objectValue)
        current["summaryWeather"] = "흐림"
        if let rain {
            current["date"] = "20261215"
            current["time"] = 13
            current["liveTime"] = "1300"
            current["dateObj"] = "2026.12.15 13:00"
            current["t1h"] = 8
            current["yesterday"] = .object(JSONObject([("t1h", 9)]))
            current["sky"] = 4
            current["skyIcon"] = "cloud"
            current["night"] = false
            current["weather"] = "흐림"
            current["sensorytem"] = 8
            var mid = try #require(answer["midData"]?.objectValue)
            let daily = try #require(mid["dailyData"]?.arrayValue)
            mid["dailyData"] = .array(daily.map { day in
                guard var row = day.objectValue, row["fromToday"]?.numberValue?.double == 0 else { return day }
                row["tmx"] = 9
                row["tmn"] = 3
                row["skyIcon"] = .string(rain ? "cloud_rain" : "cloud")
                row["skyPm"] = .string(rain ? "cloud_rain" : "cloud")
                row["wfPm"] = .string(rain ? "흐리고 비" : "흐림")
                row["pty"] = rain ? 1 : 0
                row["pop"] = rain ? 60 : 0
                row["r06"] = .number(rain ? 1.5 : 0)
                return .object(row)
            })
            answer["midData"] = .object(mid)
        }
        for (key, row) in zip(["summary1st", "summary2nd"], rows) {
            current[key] = .string(row.0)
            current[key + "Meta"] = .object(JSONObject([
                ("kind", .string(row.1)), ("id", .string("kr:20261215:\(row.2)")),
                ("validFrom", .number(start)), ("expiresAt", .number(start + 60)),
            ]))
        }
        return Data(JSONValue.object(answer.setting("current", .object(current))).jsonText.utf8)
    }

}
}
