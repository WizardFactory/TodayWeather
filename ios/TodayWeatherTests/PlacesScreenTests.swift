import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

/// S02 in the live shell over doubles (IN-11, #2960): the server double answers the weather and geocode requests, the
/// location double the position, the Places double the predictions, and the alarms' removal is recorded.
@MainActor
struct PlacesFixture {
    static let seoul = Place(currentPosition: false, disable: false, name: "서울", address: "대한민국 서울특별시", country: "KR",
                             location: Location(lat: 37.567, long: 126.978))
    static let busan = Place(currentPosition: false, disable: false, name: "부산광역시", address: "대한민국 부산광역시", country: "KR",
                             location: Location(lat: 35.18, long: 129.08))
    static let london = Place(currentPosition: false, disable: false, name: "London", address: "London, UK", country: "GB",
                              location: Location(lat: 51.51, long: -0.13))

    static func alarm(_ index: Int) -> JSONObject {
        JSONObject([("cityIndex", .number(index)), ("id", 1), ("time", "2026-11-07T22:40:00.000Z"),
                    ("dayOfWeek", [false, true, true, true, true, true, false]), ("enable", true), ("category", "alarm")])
    }

    /// The legacy server: the captured responses (kma-seoul, vc-london for London) and the geocode answers.
    static func server() throws -> WeatherTabTests.Server {
        let seoul = try References.data("places-kma-seoul.input.json")
        let london = try References.data("places-vc-london.input.json")
        let geocode = try References.data("places-geocode-seoul.input.json")
        return WeatherTabTests.Server { url in
            let path = url.path
            if path.hasPrefix("/geocode/v000903/coord/") { return .answer(0, geocode) }
            if path.hasPrefix("/geocode/v000903/addr/") { return .answer(0, Data(StartServer.geocodeLondon.utf8)) }
            return .answer(0, path.contains("/51.5") ? london : seoul)
        }
    }

    final class Removed { var indices: [Int] = [] }

    let holder: AppStateHolder
    let shell: ShellModel
    let server: WeatherTabTests.Server
    let location: TestLocation
    let session: WeatherSession
    let weather: WeatherScreens
    let places: PlacesScreens
    /// The unsaved place over the holder, as `AppLaunch` wires it (#3097): S02's results open there.
    let unsaved: UnsavedPlaces
    let removed = Removed()

    init(places list: [Place], selected: Int = 1, records: [JSONObject] = [], startupPage: String = "0",
         location: TestLocation = TestLocation(system: .authorizedWhenInUse), search: (any PlaceSearch)? = nil,
         languages: [String] = ["ko-KR"], started: Bool = true) throws {
        holder = AppStateHolder(store: MemoryStore())
        holder.load(AppState(places: list, placeIndex: selected, units: .defaults(region: "KR"),
                             settings: Settings(startupPage: startupPage, refreshInterval: "0", theme: "light"),
                             push: PushState(type: "ios", fcmToken: "token-a", records: records),
                             cordovaExtras: started ? JSONObject([("startVersion", 1)]) : JSONObject()))
        shell = ShellModel(holder: holder, locale: ShellLocale(preferredLanguages: languages), version: "test")
        server = try Self.server()
        self.location = location
        let repository = WeatherRepository(baseURL: "https://server.test.invalid", cacheDirectory: nil, http: server)
        let unsaved = UnsavedPlaces(holder: holder)
        self.unsaved = unsaved
        let session = WeatherSession(repository: repository, holder: unsaved, acceptLanguage: { "ko-KR,ko;q=0.9" }, location: location)
        self.session = session
        weather = WeatherScreens(session: session, shell: shell, screenSize: CGSize(width: 393, height: 852))
        weather.isUnsaved = { [unsaved] in unsaved.isSelected($0) }
        let removed = self.removed, saved = unsaved.savedAccess
        let geocode = GeocodeClient(baseURL: "https://server.test.invalid", http: server)
        places = PlacesScreens(shell: shell, session: session, makePage: {
            PlacesPage(holder: saved, repository: repository, session: session, geocode: geocode, location: location,
                       acceptLanguage: { "ko-KR,ko;q=0.9" }, removeAlarms: { removed.indices.append($0) })
        }, search: search, towns: BundledTownLoader(), openURL: { _ in })
        let opener = LinkOpener(unsaved: unsaved, openPlace: { _ in }, reload: {})
        places.onOpenPlace = { opener.show($0) }
        places.query.predictionDelay = .milliseconds(10)
    }

    var paths: [String] { server.requests.map { $0.0.path(percentEncoded: true) } }
    var state: AppState { holder.state! }

    /// The shell in a window on the Locations tab, with its visit's loads finished.
    func hosted() async throws -> HostedView {
        shell.select(.search)
        let weather = self.weather, places = self.places
        let view = try HostedView(ShellView(model: shell, content: { tab in
            tab == .search ? places.content(tab) : weather.content(tab)
        }), size: CGSize(width: 393, height: 852))
        #expect(await HostedShellTests.AirLiveTests.wait(5) { places.visits == 1 })
        await places.page.visit?.value
        await places.page.lookup?.value
        try await view.settle()
        return view
    }

    func settle() async {
        await places.page.action?.value
        await places.page.visit?.value
    }
}

extension HostedShellTests {
@MainActor
struct PlacesScreenTests {
    enum Cover: CaseIterable {
        case menu, overlay, popup
    }

    @Test func forecastSearchDismissesKeyboardForMenuAndNation() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        let nation = try Self.nation(in: f.shell)
        f.weather.handle(.launch)
        f.weather.onSearch = f.places.openSearch
        let app = try Self.host(f, nation: nation)
        defer { app.close() }
        app.window.makeKey()
        let keyboard = BannerLayoutTests.KeyboardTop(app.window)

        try #require(await AirLiveTests.wait(5) { app.element("forecast-search") != nil })
        try app.tap("forecast-search")
        try #require(await AirLiveTests.wait(5) { keyboard.top != nil && f.places.inputFocused })
        let field = try #require(BannerLayoutTests.textField(in: app.window))
        try #require(field.isFirstResponder)

        try app.tap("shell-menu-button")
        try #require(try await app.menuInPlace())
        await Self.expectDismissed(field, keyboard, f.places)

        try app.tap("shell-menu-nationalWeather")
        try #require(await AirLiveTests.wait(5) { nation.response != nil && app.element("nation-label-서울") != nil })
        #expect(nation.page == .nation && !f.shell.menuOpen)
        #expect(!field.isFirstResponder && keyboard.top == nil && !f.places.inputFocused)
    }

    @Test(arguments: Cover.allCases)
    func savedPlacesFocusClearsWhenCovered(cover: Cover) async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.london])
        let nation = try Self.nation(in: f.shell)
        f.shell.select(.search)
        let app = try Self.host(f, nation: nation)
        defer { app.close() }
        app.window.makeKey()
        let keyboard = BannerLayoutTests.KeyboardTop(app.window)
        try await app.settle()
        let field = try #require(BannerLayoutTests.textField(in: app.window))
        try #require(field.becomeFirstResponder())
        try #require(await AirLiveTests.wait(5) { keyboard.top != nil && f.places.inputFocused })
        field.insertText("부산")
        try #require(await AirLiveTests.wait(5) { app.element("places-town-0") != nil })

        switch cover {
        case .menu:
            try app.tap("shell-menu-button")
            try #require(try await app.menuInPlace())
        case .overlay:
            nation.open(.nation)
            try #require(await AirLiveTests.wait(5) { nation.response != nil && app.element("nation-label-서울") != nil })
        case .popup:
            f.shell.show(Popup(title: "Test", lines: [], buttons: [.init(text: "OK")]))
            try #require(await AirLiveTests.wait(5) { app.element("popup-button-0") != nil })
        }
        await Self.expectDismissed(field, keyboard, f.places)

        let close = switch cover {
        case .menu: "shell-menu-back"
        case .overlay: "nation-back"
        case .popup: "popup-button-0"
        }
        try app.tap(close)
        try #require(await AirLiveTests.wait(5) { app.element("places-town-0") != nil })
        try await app.settle()
        #expect(f.shell.selected == .search && f.places.query.word == "부산")
        #expect(!field.isFirstResponder && keyboard.top == nil && !f.places.inputFocused)

        switch cover {
        case .menu:
            try app.tap("places-mode")
            try #require(await AirLiveTests.wait(5) { app.element("places-name-2") != nil })
            try app.tap("places-name-2")
            #expect(f.shell.selected == .forecast && f.state.placeIndex == 2)
        case .overlay:
            try app.tap("places-town-0")
            await f.settle()
            #expect(f.state.places.last?.name == "부산광역시", "the first result tap saves the town")
        case .popup:
            let input = try #require(BannerLayoutTests.textField(in: app.window))
            try #require(input.becomeFirstResponder())
            #expect(await AirLiveTests.wait(5) { keyboard.top != nil && f.places.inputFocused })
        }
    }

    @Test(arguments: [Cover.menu, .popup])
    func shellCoverClearsModelFocusWithoutAView(cover: Cover) async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        f.places.openSearch(from: .forecast)
        f.places.focusChanged(true)
        let popup = Popup(title: "Test", lines: [], buttons: [])
        if cover == .menu { f.shell.openMenu() } else { f.shell.show(popup) }

        #expect(await AirLiveTests.wait(2) { !f.places.inputFocused }, "model focus clears without a mounted header")
        if cover == .menu { f.shell.closeMenu() } else { f.shell.dismiss(popup.id) }
        #expect(!f.places.takeFocusRequest(), "closing the cover does not restore a pending request")
    }

    @Test func pendingForecastFocusDoesNotReachCoveredHeader() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        f.places.openSearch(from: .forecast)
        f.shell.openMenu()
        #expect(!f.places.takeFocusRequest(), "a menu opening wins over an unconsumed forecast focus request")

        f.places.openSearch(from: .forecast)
        let app = try Self.host(f)
        defer { app.close() }
        app.window.makeKey()
        let keyboard = BannerLayoutTests.KeyboardTop(app.window)
        try #require(try await app.menuInPlace())
        try await app.settle()
        let field = try #require(BannerLayoutTests.textField(in: app.window))
        #expect(!field.isFirstResponder && keyboard.top == nil && !f.places.inputFocused)
    }

    private static func nation(in shell: ShellModel) throws -> NationScreens {
        let body = try NationFixtures.body("nation")
        let server = NationTests.Server { _ in .answer(0, body) }
        return NationScreens(shell: shell, source: NationSource(baseURL: "https://server.test.invalid", http: server))
    }

    private static func host(_ f: PlacesFixture, nation: NationScreens? = nil) throws -> HostedView {
        try HostedView(ShellView(model: f.shell, content: { tab in
            tab == .search ? f.places.content(tab) : f.weather.content(tab)
        }, page: nation?.pageView), size: BannerLayoutTests.size)
    }

    private static func expectDismissed(_ field: UITextField, _ keyboard: BannerLayoutTests.KeyboardTop,
                                        _ places: PlacesScreens) async {
        _ = await AirLiveTests.wait(3) { !field.isFirstResponder && keyboard.top == nil && !places.inputFocused }
        #expect(!field.isFirstResponder, "the covered search field resigns first responder")
        #expect(keyboard.top == nil, "the software keyboard dismisses while covered")
        #expect(!places.inputFocused, "Places clears its model focus while covered")
    }

    @Test func cancelStaysOnScreenWithALongQuery() async throws {
        let query = String(repeating: "서울특별시", count: 12)
        let search = TestPlaceSearch([query: [Prediction(fullText: query + " 중구", firstMatch: 0)]])
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul], search: search)
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        f.places.wordChanged(query)
        try #require(await HostedShellTests.AirLiveTests.wait(5) { app.element("places-prediction-0") != nil })
        try await app.settle()
        let cancel = try #require(app.element("places-mode")).accessibilityFrame
        #expect(!cancel.isEmpty && app.window.frame.contains(cancel))
        try app.tap("places-mode")
        #expect(!f.places.searching && f.places.query.word.isEmpty)
        #expect(f.state.places.count == 2)
    }

    /// Exercise all four tab entry points with a populated Seoul forecast and a reserved status bar.
    @Test func mainTabContentClearsTheBar() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        let size = CGSize(width: 402, height: 874)
        let insets = ShellInsets(statusBar: 54, top: 8, bottom: 34, leading: 0, trailing: 0)
        let view = ShellFrame(model: f.shell, insets: insets, content: { tab in
            tab == .search ? f.places.content(tab) : f.weather.content(tab)
        })
        let hosted = try HostedView(view.ignoresSafeArea(), size: size)
        defer { hosted.close() }
        for tab in [ShellTab.search, .forecast, .dailyforecast, .air] {
            try hosted.tap("shell-tab-\(tab.rawValue)")
            let target = tab == .search ? "places-name-1" : tab == .air ? "air-header" : "forecast-header"
            try #require(await HostedShellTests.AirLiveTests.wait(5) { f.shell.selected == tab && hosted.element(target) != nil })
            await f.settle()
            try await hosted.settle()
            let frame = try #require(hosted.element(target)).accessibilityFrame
            if tab == .search {
                #expect(frame.minY >= insets.statusBar + insets.top + ShellMetrics.headerHeight)
            } else {
                #expect(abs(frame.maxY - size.height * 5 / 12) < 1, "\(tab) header ends at \(frame.maxY)")
            }
            let image = UIGraphicsImageRenderer(size: size).image { _ in
                hosted.window.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true)
            }
            Attachment.record(try #require(image.pngData()), named: "main-tab-\(tab.rawValue).png")
        }
    }

    @Test func savedPlacesHeaderFollowsLargerStandardText() async throws {
        func sizes(at type: DynamicTypeSize) async throws -> (inputHeight: CGFloat, buttonWidth: CGFloat) {
            let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
            f.shell.select(.search)
            let view = ShellView(model: f.shell, content: { f.places.content($0) })
            let hosted = try HostedView(view, size: CGSize(width: 402, height: 874), dynamicType: type)
            defer { hosted.close() }
            try await hosted.settle()
            let input = try #require(hosted.element("places-input"))
            let mode = try #require(hosted.element("places-mode"))
            return (input.accessibilityFrame.height, mode.accessibilityFrame.width)
        }
        let standard = try await sizes(at: .large)
        let larger = try await sizes(at: .xxxLarge)
        #expect(larger.inputHeight > standard.inputHeight)
        #expect(larger.buttonWidth > standard.buttonWidth)
    }

    @Test func accessibilityTextGrowsAndTheHourlyChartRemainsReachable() async throws {
        func sizes(at type: DynamicTypeSize) async throws -> (summary: CGFloat, tab: CGFloat) {
            let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
            let size = CGSize(width: 402, height: 874)
            let insets = ShellInsets(statusBar: 54, top: 8, bottom: 34, leading: 0, trailing: 0)
            let view = ShellFrame(model: f.shell, insets: insets, content: { f.weather.content($0) })
            let hosted = try HostedView(view.ignoresSafeArea(), size: size, dynamicType: type)
            defer { hosted.close() }
            f.weather.handle(.launch)
            try #require(await HostedShellTests.AirLiveTests.wait(5) { hosted.element("forecast-summary-air") != nil })
            try await hosted.settle()
            let summary = try #require(hosted.element("forecast-summary-air")).accessibilityFrame
            let tab = try #require(hosted.element("shell-tab-forecast")).accessibilityFrame
            let barBottom = insets.statusBar + insets.top + ShellMetrics.headerHeight
            #expect(summary.minY >= barBottom)
            if type.isAccessibilitySize {
                let chart = try #require(hosted.element("forecast-chart")).accessibilityFrame
                let scroll = try #require(hosted.elements().compactMap { $0 as? UIScrollView }
                    .first { $0.contentSize.height > $0.bounds.height + 1 && $0.bounds.height > 0 })
                scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: scroll.contentOffset.y + chart.minY - barBottom), animated: false)
                try await hosted.settle()
                let visibleChart = try #require(hosted.element("forecast-chart")).accessibilityFrame
                #expect(visibleChart.minY < chart.minY)
                #expect(visibleChart.minY < tab.minY && visibleChart.maxY > barBottom)
            }
            return (summary.height, tab.height)
        }
        let standard = try await sizes(at: .large)
        let accessible = try await sizes(at: .accessibility3)
        #expect(accessible.summary > standard.summary)
        // In Korean at accessibility3 not even the short tab labels fit on one line in a 402 pt window: the tabs show
        // their glyphs only and keep the least height (#3395).
        #expect(accessible.tab == standard.tab && standard.tab == ShellMetrics.menuTarget, "\(standard.tab) → \(accessible.tab)")
    }

    /// #3263: a single shown place keeps its row's identifier. A list wrapper with its own identifier took over the only
    /// row's accessibility node (the native card's slot, a second child until #3263, had hidden this), and
    /// `PlacesUITests.testTheLastSavedPlaceOpensFromATapAboveTheMenu` could not find `places-row-1`.
    @Test func aSingleShownPlaceKeepsItsRowIdentifier() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        let app = try await f.hosted()
        defer { app.close() }
        #expect(f.places.rows.map(\.lines) == [["현재위치"], ["서울"]])
        let row = try #require(app.element("places-row-1"), "the only shown row keeps places-row-1")
        let name = try #require(app.element("places-name-1"))
        #expect(row.accessibilityFrame.contains(name.accessibilityFrame), "the row contains its name")
        #expect(app.element("places-row-0") == nil, "the disabled current position shows only in edit mode")
    }

    /// #2960: each place with its temperature, range and bell; a row tap selects it and opens the startup page.
    @Test func theListShowsThePlacesAndARowOpensTheStartupPage() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.london], records: [PlacesFixture.alarm(2)],
                                  startupPage: "1")
        let app = try await f.hosted()
        defer { app.close() }
        #expect(f.places.rows.map(\.lines) == [["현재위치"], ["서울"], ["London"]])
        #expect(f.places.rows.map(\.temperature) == [nil, "3˚", "10˚"])
        #expect(f.places.rows.map(\.minMax) == [nil, "2˚/8˚", "5˚/10˚"])
        #expect(app.element("places-row-0") == nil, "the disabled current position shows only in edit mode")
        #expect(app.element("places-bell-1")?.accessibilityLabel == "날씨알람")
        #expect(app.element("places-bell-1")?.accessibilityTraits.contains(.selected) == false)
        #expect(app.element("places-bell-2")?.accessibilityLabel == "날씨알람")
        #expect(app.element("places-bell-2")?.accessibilityTraits.contains(.selected) == true)
        try app.tap("places-name-2")
        try await app.settle()
        #expect(f.shell.selected == .dailyforecast, "the startup page 1 (Daily)")
        #expect(f.state.placeIndex == 2)
        // A new visit reads the list again.
        f.shell.select(.search)
        #expect(await HostedShellTests.AirLiveTests.wait(5) { f.places.visits == 2 })
    }

    /// #3435: tapping a saved place row selects it and opens the configured startup page (0 Hourly, 1 Daily,
    /// 2 Saved Locations -> Hourly fallback, 3 Air).
    @Test func savedPlaceRowOpensConfiguredStartupTab() async throws {
        let cases: [(String, ShellTab)] = [
            ("0", .forecast),
            ("1", .dailyforecast),
            ("2", .forecast),
            ("3", .air),
        ]
        for (startupPage, expectedTab) in cases {
            let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan],
                                      selected: 1, startupPage: startupPage)
            let app = try await f.hosted()
            defer { app.close() }
            try app.tap("places-name-2")
            try await app.settle()
            #expect(f.shell.selected == expectedTab, "startupPage \(startupPage) opens \(expectedTab)")
            #expect(f.state.placeIndex == 2, "startupPage \(startupPage) selects row 2")
        }
    }

    /// #3435: edit mode suppresses saved-place row taps until 확인 returns to the normal list.
    @Test func editModeSuppressesRowTapUntilConfirmed() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan],
                                  selected: 1, startupPage: "0")
        let app = try await f.hosted()
        defer { app.close() }
        try app.tap("places-mode")
        try await app.settle()
        #expect(f.places.editing)
        try app.tap("places-name-2")
        try await app.settle()
        #expect(f.shell.selected == .search, "edit mode keeps S02 open")
        #expect(f.state.placeIndex == 1, "edit mode does not change selected place")
        try app.tap("places-mode")
        try await app.settle()
        #expect(!f.places.editing)
        try app.tap("places-name-2")
        try await app.settle()
        #expect(f.shell.selected == .forecast, "row tap navigates after 확인")
        #expect(f.state.placeIndex == 2)
    }

    /// #3435: cancelling weather-header search (취소) must not leave stale `inputFocused` blocking S02 row taps.
    @Test func savedPlaceRowOpensAfterHeaderSearchCancel() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan],
                                  selected: 1, startupPage: "0")
        f.shell.select(.forecast)
        let app = try HostedView(ShellView(model: f.shell, content: { tab in
            tab == .search ? f.places.content(tab) : f.weather.content(tab)
        }), size: CGSize(width: 393, height: 852))
        defer { app.close() }
        try await app.settle()
        f.places.openSearch(from: .forecast)
        try #require(await HostedShellTests.AirLiveTests.wait(5) { app.element("places-mode") != nil })
        f.places.focusChanged(true)
        try app.tap("places-mode")
        try await app.settle()
        #expect(f.shell.selected == .forecast, "취소 returns to the weather tab")
        try app.tap("shell-tab-search")
        try #require(await HostedShellTests.AirLiveTests.wait(5) { f.places.visits == 2 && app.element("places-name-2") != nil })
        await f.settle()
        try await app.settle()
        try app.tap("places-name-2")
        try await app.settle()
        #expect(f.shell.selected == .forecast, "first tap on a saved place opens Hourly")
        #expect(f.state.placeIndex == 2)
    }

    /// #3435: switching away from S02 while the search input is focused and returning must allow immediate row taps.
    @Test func savedPlaceRowOpensAfterFocusedTabSwitch() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan],
                                  selected: 1, startupPage: "0")
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        try await app.settle()
        try app.tap("shell-tab-forecast")
        try #require(await HostedShellTests.AirLiveTests.wait(5) { f.shell.selected == .forecast })
        try await app.settle()
        try app.tap("shell-tab-search")
        try #require(await HostedShellTests.AirLiveTests.wait(5) { f.places.visits == 2 && app.element("places-name-2") != nil })
        await f.settle()
        try await app.settle()
        try app.tap("places-name-2")
        try await app.settle()
        #expect(f.shell.selected == .forecast, "first tap after returning from another tab opens Hourly")
        #expect(f.state.placeIndex == 2)
    }

    /// #3435: cancelling in-tab search (취소) clears focus bookkeeping so tapping a saved place row works at once.
    @Test func savedPlaceRowOpensAfterInTabSearchCancel() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan],
                                  selected: 1, startupPage: "0")
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        try await app.settle()
        try app.tap("places-mode")
        try #require(await HostedShellTests.AirLiveTests.wait(5) { !f.places.searching && app.element("places-name-2") != nil })
        try await app.settle()
        try app.tap("places-name-2")
        try await app.settle()
        #expect(f.shell.selected == .forecast, "first tap after 취소 opens Hourly")
        #expect(f.state.placeIndex == 2)
    }

    /// #3435: when SwiftUI `@FocusState` is already false while `inputFocused` is true, `focusRequest` resyncs
    /// `inputFocused` instead of deadlocking subsequent taps.
    @Test func focusRequestResyncsWhenHeaderFocusIsAlreadyFalse() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        f.places.wordChanged("부산")
        try #require(await HostedShellTests.AirLiveTests.wait(5) { app.element("places-town-0") != nil })
        // First tap while inputFocused == true only requests keyboard dismissal.
        let requests = f.focusRequests
        try app.tap("places-town-0")
        try await app.settle()
        #expect(f.places.focusRequest == requests + 1)
        #expect(f.unsaved.unsaved == nil && f.shell.selected == .search, "first tap only dismisses keyboard")
        // PlacesHeader resyncs inputFocused when focused is already false, so the next tap saves the town.
        try app.tap("places-town-0")
        await f.settle()
        try await app.settle()
        #expect(f.state.places.last?.name == "부산광역시")
        #expect(f.shell.selected == .search)
    }

    /// #3435 (CODEX-3436-3): cancelling a weather-header search before `takeFocusRequest()` is consumed clears
    /// `focusPending` so the next normal S02 visit opens the saved list without focusing the search input.
    @Test func cancelledHeaderSearchBeforeFocusConsumedDoesNotLeakFocusPending() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan],
                                  selected: 1, startupPage: "0")
        f.shell.select(.forecast)
        // Open header search and cancel immediately before PlacesHeader consumes `takeFocusRequest()`.
        f.places.openSearch(from: .forecast)
        #expect(f.places.searching && f.places.searchFrom == .forecast)
        f.places.modeTapped()
        #expect(f.shell.selected == .forecast)
        #expect(!f.places.takeFocusRequest(), "cancelling clears unconsumed focusPending")
        // Now host the shell and open S02 normally: saved list shows without taking focus.
        let app = try HostedView(ShellView(model: f.shell, content: { tab in
            tab == .search ? f.places.content(tab) : f.weather.content(tab)
        }), size: CGSize(width: 393, height: 852))
        defer { app.close() }
        try await app.settle()
        try app.tap("shell-tab-search")
        try #require(await HostedShellTests.AirLiveTests.wait(5) { f.places.visits == 2 && app.element("places-name-2") != nil })
        await f.settle()
        try await app.settle()
        #expect(!f.places.searching, "normal S02 visit stays in saved-places list mode")
        #expect(!f.places.takeFocusRequest(), "no leaked focusPending on normal visit")
        try app.tap("places-name-2")
        try await app.settle()
        #expect(f.shell.selected == .forecast)
        #expect(f.state.placeIndex == 2)
    }

    /// The bell hands its row's index to S09 (IN-14's hook).
    @Test func theBellOpensThePlacesAlarms() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        var opened: [Int] = []
        f.places.onBell = { opened.append($0) }
        let app = try await f.hosted()
        defer { app.close() }
        try app.tap("places-bell-1")
        #expect(opened == [1])
    }

    /// Edit mode: ⊗ deletes at once (a bell first removes the alarms), the switch turns the current position on and
    /// finds it; 확인 ends the mode.
    @Test func editModeDeletesAndSwitches() async throws {
        let location = TestLocation(system: .authorizedWhenInUse, fixes: [Location(lat: 37.5604, long: 126.9801)])
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan, PlacesFixture.london],
                                  selected: 3, records: [PlacesFixture.alarm(3)], location: location)
        let app = try await f.hosted()
        defer { app.close() }
        try app.tap("places-mode")
        try await app.settle()
        #expect(f.places.editing)
        #expect(app.element("places-row-0") != nil && app.element("places-toggle") != nil)
        #expect(app.element("places-bell-1") == nil && app.element("places-delete-1") != nil)
        try app.tap("places-delete-3")
        try await app.settle()
        #expect(f.removed.indices == [3], "London's alarms")
        #expect(f.state.places.map(\.name) == [nil, "서울", "부산광역시"])
        #expect(f.state.placeIndex == 1, "the last place was selected: the first enabled one")
        try app.tap("places-delete-1")
        #expect(f.removed.indices == [3], "no bell: nothing removed")
        try app.tap("places-toggle")
        await f.settle()
        try await app.settle()
        #expect(f.state.places[0].disable == false && f.state.places[0].name == "회현동", "found and named from the geocode")
        #expect(f.paths.contains { $0.hasPrefix("/geocode/v000903/coord/37.56,126.98") })
        try app.tap("places-mode")
        #expect(!f.places.editing)
    }

    /// Search mode: the bundled towns for 부산; a town is saved without leaving Favorites.
    @Test func aTownIsSearchedAndSaved() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        f.places.wordChanged("부산")
        f.places.focusChanged(false)
        try #require(await HostedShellTests.AirLiveTests.wait(5) { app.element("places-town-0") != nil })
        #expect(f.places.searching)
        #expect(app.element("places-find") != nil && app.element("places-town-9") != nil && app.element("places-town-divider") != nil)
        #expect(app.element("places-google-divider") == nil, "no Places key: no predictions")
        try app.tap("places-town-0")
        await f.settle()
        try await app.settle()
        #expect(f.state.places.last?.name == "부산광역시" && f.unsaved.unsaved == nil)
        #expect(f.state.places.count == 3 && f.state.placeIndex == 1)
        #expect(f.shell.selected == .search)
        #expect(!f.places.searching && f.places.query.word.isEmpty)
        // The mode button: 취소 leaves search mode and clears the word.
        f.shell.select(.search)
        try await app.settle()
        f.places.focusChanged(true)
        f.places.wordChanged("서울")
        try app.tap("places-mode")
        #expect(!f.places.searching && f.places.query.word.isEmpty && f.places.query.townResults == nil)
    }

    /// While the keyboard shows, a tap on a result only closes it (`cordova.plugins.Keyboard.close()`).
    @Test func aTapWithTheKeyboardUpOnlyClosesIt() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        f.places.wordChanged("부산")
        try #require(await HostedShellTests.AirLiveTests.wait(5) { app.element("places-town-0") != nil })
        let requests = f.focusRequests
        try app.tap("places-town-0")
        await f.settle()
        #expect(f.state.places.count == 2 && f.places.focusRequest == requests + 1)
    }

    /// With the Places key the predictions follow the towns under Google's logo; one is geocoded by its terms.
    @Test func aPredictionAddsAFavorite() async throws {
        let search = TestPlaceSearch(["London": [Prediction(fullText: "London, UK", firstMatch: 0)]])
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul], search: search)
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        f.places.wordChanged("London")
        f.places.focusChanged(false)
        #expect(await HostedShellTests.AirLiveTests.wait(5) { f.places.query.predictions != nil })
        try await app.settle()
        #expect(app.element("places-google-divider") != nil)
        try app.tap("places-prediction-0")
        await f.settle()
        #expect(f.paths.contains("/geocode/v000903/addr/London,UK"))
        #expect(f.state.places.last?.name == "London")
        #expect(f.state.places.count == 3 && f.shell.selected == .search)
    }

    /// 현재위치로 지역찾기: the found position replaces the results; a nearby favorite prevents a duplicate.
    @Test func findByLocationAvoidsANearbyDuplicate() async throws {
        let location = TestLocation(system: .authorizedWhenInUse, fixes: [Location(lat: 37.5604, long: 126.9801)])
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul], location: location)
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        f.places.wordChanged("부산")
        f.places.focusChanged(false)
        try #require(await HostedShellTests.AirLiveTests.wait(5) { app.element("places-town-0") != nil })
        try app.tap("places-find")
        await f.settle()
        try await app.settle()
        #expect(app.element("places-found") != nil && app.element("places-town-0") == nil)
        #expect(f.places.query.word == "회현동")
        try app.tap("places-found")
        await f.settle()
        #expect(f.unsaved.unsaved == nil && f.state.placeIndex == 1, "서울 stays selected")
        #expect(f.state.places.count == 2, "nothing saved")
        #expect(f.shell.selected == .search)
    }

    /// A found position replaces the results also when the word already is its name (CODEX-IN11-1: Cordova's
    /// `OnSearchCurrentPosition` and the Android `PlacesTab` clear them on every found position).
    @Test func aFoundPositionNamedAsTheWordReplacesTheResults() async throws {
        let location = TestLocation(system: .authorizedWhenInUse, fixes: [Location(lat: 37.5604, long: 126.9801)])
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul], location: location)
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        f.places.wordChanged("회현동")
        f.places.focusChanged(false)
        try #require(await HostedShellTests.AirLiveTests.wait(5) { app.element("places-town-0") != nil },
                     "the bundled towns named 회현동 are listed")
        try app.tap("places-find")
        await f.settle()
        try await app.settle()
        #expect(f.places.query.word == "회현동")
        #expect(f.places.query.townResults == nil && f.places.query.predictions == nil, "the found row replaces the results")
        #expect(app.element("places-found") != nil && app.element("places-town-0") == nil)
    }

    /// O03 `search` with the captured texts; OK finds by location again (A26).
    @Test func aDeniedFindShowsTheSearchConfirmation() async throws {
        let location = TestLocation(system: .denied)
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul], location: location)
        let app = try await f.hosted()
        defer { app.close() }
        f.places.focusChanged(true)
        f.places.focusChanged(false)
        try await app.settle()
        try app.tap("places-find")
        await f.settle()
        let popup = try #require(f.shell.popups.first)
        #expect(popup.title == "오류")
        #expect(popup.lines == [Catalog(code: "ko")("LOC_ACCESS_TO_LOCATION_SERVICES_HAS_BEEN_DENIED")])
        #expect(popup.buttons.map(\.text) == ["닫기", "설정", "확인"])
        f.shell.tapPopupButton(2)
        await f.settle()
        #expect(f.location.positions == 0 && f.shell.popups.count == 1, "the find ran again and failed again")
    }
}

@MainActor
struct PlacesCoverSmokeTests {
    @Test func forecastSearchReturnsFromNationAndCancels() async throws {
        let weather = try References.data("places-kma-seoul.input.json")
        let nationwide = try NationFixtures.body("nation")
        let server = WeatherTabTests.Server { url in
            .answer(0, url.path.contains("/nation/") ? nationwide : weather)
        }
        let launch = AppLaunch(store: MemoryStore(),
                               environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "test",
                                                  serverURL: "https://server.test.invalid"),
                               weatherHTTP: server, weatherCache: nil,
                               location: { TestLocation(system: .authorizedWhenInUse) }, placeSearch: { nil })
        launch.migrationFinished(ShellFixture.state())
        let shell = try #require(launch.shell)
        let places = try #require(launch.places)
        let nation = try #require(launch.nation)
        let app = try HostedView(ShellView(model: shell, content: launch.tabContent, page: launch.pageView),
                                 size: BannerLayoutTests.size)
        defer { app.close() }
        app.window.makeKey()
        let keyboard = BannerLayoutTests.KeyboardTop(app.window)

        try #require(await AirLiveTests.wait(5) { app.element("forecast-search") != nil })
        try app.tap("forecast-search")
        try #require(await AirLiveTests.wait(5) { keyboard.top != nil && places.inputFocused })
        let field = try #require(BannerLayoutTests.textField(in: app.window))
        try #require(field.isFirstResponder)

        try app.tap("shell-menu-button")
        try #require(try await app.menuInPlace())
        try #require(await AirLiveTests.wait(5) { keyboard.top == nil && !field.isFirstResponder })
        try app.tap("shell-menu-nationalWeather")
        try #require(await AirLiveTests.wait(5) { nation.response != nil && app.element("nation-label-서울") != nil })
        #expect(launch.pageScreen == "nation" && !shell.menuOpen && keyboard.top == nil)
        #expect(server.requests.contains { $0.0.path == "/v000903/nation/KR" })

        try app.tap("nation-back")
        try #require(await AirLiveTests.wait(5) { app.element("places-mode") != nil })
        try await app.settle()
        #expect(launch.pageScreen == nil && shell.selected == .search)
        #expect(keyboard.top == nil && !field.isFirstResponder && !places.inputFocused)
        try app.tap("places-mode")
        try #require(await AirLiveTests.wait(5) { app.element("forecast-search") != nil })
        #expect(shell.selected == .forecast && keyboard.top == nil)
    }
}
}

extension PlacesFixture {
    var focusRequests: Int { places.focusRequest }
}
