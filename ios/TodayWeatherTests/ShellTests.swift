import SwiftUI
import Testing
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

/// The shell in a window (IN-07, #2956): tab navigation, the startup page, opening and
/// closing the side menu, its rows, and closing a popup, driven through the views' accessibility elements as a tap
/// reaches them.
extension HostedShellTests {
@MainActor
struct ShellTests {
    /// #3263: a tab-bar tap goes to its tab directly (no forecast interstitial offers a transition); the start choice's
    /// handler (`onTabTap`) still has first refusal. Each selection starts a new page visit.
    @Test func tabBarTapsNavigateDirectly() {
        let shell = ShellFixture.shell()
        shell.select(.forecast)
        shell.onTabTap = { _ in true }
        shell.tapTab(.dailyforecast)
        #expect(shell.selected == .forecast, "the start choice took the tap")

        shell.onTabTap = { _ in false }
        let previousVisit = shell.pageVisit
        for (n, tab) in [ShellTab.dailyforecast, .forecast, .dailyforecast, .forecast].enumerated() {
            let revision = shell.selectionRevision
            shell.tapTab(tab)
            #expect(shell.selected == tab && shell.selectionRevision == revision + 1, "switch \(n)")
        }
        #expect(shell.pageVisit != previousVisit)
        let revision = shell.selectionRevision
        shell.tapTab(.forecast)
        #expect(shell.selectionRevision == revision, "the selected tab's own tap changes nothing")
    }

    @Test func tabsNavigateAndPullRefreshesOnlyWeatherPages() async throws {
        #expect(ShellTab.allCases.map { Glyphs.tab($0) } ==
                [Glyphs.starOutline, Glyphs.clockOutline, Glyphs.calendarOutline, Glyphs.cloudOutline])
        let f = WeatherTabTests.Fixture(WeatherTabTests.byPlace(seoul: 0.8))
        let hosted = try HostedView(ShellView(model: f.shell, content: f.screens.content),
                                    size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        f.screens.handle(.launch)
        #expect(await AirLiveTests.wait(30) { f.screens.scope?.currentWeather != nil })
        for tab in [ShellTab.forecast, .dailyforecast, .air, .search] {
            try hosted.tap("shell-tab-\(tab.rawValue)")
            try await hosted.settle()
            #expect(f.shell.selected == tab)
            let applies = f.screens.session.applies
            let requests = f.server.requests.count
            try hosted.tap("shell-tab-\(tab.rawValue)")
            #expect(f.screens.session.applies == applies, "reselecting the tab keeps its data")

            let scroll = hosted.elements().compactMap { $0 as? UIScrollView }
                .first { $0.refreshControl != nil }
            if tab == .search {
                #expect(scroll == nil)
                continue
            }
            let page = try #require(scroll)
            let control = try #require(page.refreshControl)
            control.beginRefreshing()
            control.sendActions(for: .valueChanged)
            #expect(await AirLiveTests.wait(10) { f.server.requests.count == requests + 1 })
            #expect(await AirLiveTests.wait(10) { !f.screens.session.loadingSelected && !control.isRefreshing })
            #expect(f.server.requests.count == requests + 1, "one refresh request")
        }
    }

    @Test(arguments: [("0", ShellTab.forecast), ("1", .dailyforecast), ("2", .search), ("3", .air), ("7", .forecast)])
    func theFirstTabFollowsTheStartupPage(page: String, tab: ShellTab) async throws {
        let shell = ShellFixture.shell(ShellFixture.state(startupPage: page))
        #expect(shell.screen == .tab(tab))
        let hosted = try HostedView(ShellView(model: shell), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        try await hosted.settle()
        #expect(hosted.element("shell-page-\(tab.rawValue)") != nil, "\(page): the \(tab) page shows")
    }

    /// S01 while `startVersion` is missing, then the startup page's tab (app.js L362-L390).
    @Test func theStartGateShowsS01UntilItCloses() {
        let shell = ShellFixture.shell(ShellFixture.state(startupPage: "3", startVersion: nil))
        #expect(shell.screen == .start)
        shell.closeStart()
        #expect(shell.screen == .tab(.air))
        #expect(ShellFixture.shell(ShellFixture.state(startVersion: .string("0.5"))).screen == .start)
    }

    @Test func theMenuOpensAndCloses() async throws {
        let shell = ShellFixture.shell()
        var chosen: [MenuRow] = []
        shell.onMenuRow = { chosen.append($0) }
        let hosted = try HostedView(ShellView(model: shell), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        try await hosted.settle()
        #expect(!shell.menuOpen)
        try hosted.tap("shell-menu-button")
        #expect(shell.menuOpen)
        #expect(try await hosted.menuInPlace(), "the menu slid in on screen")
        try hosted.tap("shell-menu-back")
        try await hosted.settle(500)
        #expect(!shell.menuOpen)
        // A row that leaves the menu closes it first; the analytics row opens its popup over the menu.
        shell.openMenu()
        #expect(try await hosted.menuInPlace())
        try hosted.tap("shell-menu-theme")
        #expect(!shell.menuOpen)
        #expect(chosen == [.theme])
        shell.openMenu()
        #expect(try await hosted.menuInPlace())
        try hosted.tap("shell-menu-analytics")
        #expect(shell.menuOpen)
        #expect(chosen == [.theme, .analytics])
        shell.chooseMenuRow(.version)
        #expect(chosen == [.theme, .analytics], "the version row does nothing")
    }

    /// The rows and their values as the Cordova menu shows them (index.html L97-L171, iOS).
    @Test func menuRowsAndValues() {
        let korea = ShellFixture.shell(ShellFixture.state(theme: "dark", startupPage: "2"))
        #expect(korea.menuRows.count == 16)
        #expect(korea.menuValue(.startupPage) == .key("LOC_SAVED_LOCATIONS"))
        #expect(korea.menuValue(.refreshInterval) == .key("LOC_MANUAL"))
        #expect(korea.menuValue(.theme) == .key("LOC_DARK_THEME"))
        #expect(korea.menuValue(.version) == .text("1.1.2"))
        #expect(korea.menuValue(.units) == nil)
        let english = ShellFixture.shell(languages: ["en-US"])
        #expect(english.menuRows.first == .nullschoolWind, "region US: no Korea-only rows")
        #expect(english.locale.catalog == "en")
        #expect(english.locale.acceptLanguage == "en-US,en;q=0.9")
        let englishInKorea = ShellFixture.shell(languages: ["en-KR"])
        #expect(englishInKorea.locale.deviceRegion == "KR" && englishInKorea.locale.webLanguage == "en-US")
    }

    /// A popup closes only through its buttons; the backdrop does not close it; the next popup shows after it.
    @Test func aPopupClosesThroughItsButtons() async throws {
        let shell = ShellFixture.shell()
        var answers: [String] = []
        shell.show(Popup(title: "TodayWeather", lines: ["first"], buttons: [
            .init(text: "Cancel") { answers.append("cancel") }, .init(text: "OK", style: .positive) { answers.append("ok") },
        ]))
        shell.show(Popup(title: "", lines: ["second"], buttons: [.init(text: "OK") { answers.append("second") }]))
        let hosted = try HostedView(ShellView(model: shell), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        try await hosted.settle()
        #expect(hosted.element("popup") != nil)
        try hosted.tap("popup-button-1")
        try await hosted.settle()
        #expect(answers == ["ok"])
        #expect(shell.popups.count == 1, "the second popup shows next")
        try hosted.tap("popup-button-0")
        try await hosted.settle()
        #expect(answers == ["ok", "second"])
        #expect(shell.popups.isEmpty)
        #expect(hosted.element("popup") == nil)
    }
}
}

extension HostedShellTests {
/// Entry events (launch, resume, notification taps, links) wait until the Cordova migration has finished and are then
/// handled in arrival order; the shell opens with the migrated state.
@MainActor
struct LaunchContinuityTests {
    @Test func anEntryEventDuringTheMigrationIsHandledAfterIt() throws {
        let launch = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "1.1.2"))
        // The migration is still running: the shell is not there and the events wait.
        launch.entries.submit(.notification(cityIndex: "1"))
        launch.entries.submit(.link(URL(string: "todayweather://1")!))
        #expect(launch.shell == nil)
        #expect(launch.holder.state == nil)
        #expect(!launch.entries.isOpen)
        var handled: [EntryEvent] = []
        var stateWhenHandled: [AppState?] = []
        // What the shell does with each event, connected before the migration ends (as the app's screens do).
        launch.onShell = { shell in
            shell.onEntry = { event in
                handled.append(event)
                stateWhenHandled.append(shell.holder.state)
            }
        }
        launch.migrationFinished(ShellFixture.state())
        #expect(handled == [.launch, .notification(cityIndex: "1"), .link(URL(string: "todayweather://1")!)])
        #expect(stateWhenHandled.allSatisfy { $0?.placeIndex == 1 }, "handled with the migrated state")
        launch.entries.submit(.resume)
        #expect(handled.last == .resume, "after the migration: at once")
        launch.migrationFinished(AppState())
        #expect(launch.holder.state?.placeIndex == 1, "a second migration result changes nothing")
    }

    /// IN-10: 현재위치 날씨보기 on a first launch ends on the Hourly page of the current position (the production check
    /// found the shell's empty default there).
    @Test func theCurrentPositionReachesHourlyFromTheStartPage() async throws {
        let launch = AppLaunch(store: MemoryStore(),
                               environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "1.1.2",
                                                  serverURL: "https://server.test.invalid"),
                               weatherHTTP: try StartServer.server(), weatherCache: nil,
                               location: { TestLocation(system: .authorizedWhenInUse,
                                                        fixes: [Location(lat: 37.5662952, long: 126.9779451), Location(lat: 37.5662952, long: 126.9779451)]) },
                               placeSearch: { nil })
        let hosted = try HostedView(RootView(launch: launch), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        launch.migrationFinished(AppState(units: .defaults(region: "KR")))
        try await hosted.settle()
        try hosted.tap("popup-button-0")
        try await hosted.settle()
        try hosted.tap("start-location")
        #expect(await HostedShellTests.AirLiveTests.wait(10) { hosted.element("shell-tab-forecast") != nil })
        #expect(await HostedShellTests.AirLiveTests.wait(10) { hosted.element("forecast-header") != nil }, "S03 after S01")
        #expect(launch.shell?.screen == .tab(.forecast))
        #expect(launch.weather?.content(.forecast)?.titleAccessory != nil, "the current position's location glyph or spinner in the title")
        #expect(launch.holder.state?.places.first?.name == "회현동")
    }

    @Test func theLaunchScreenStaysUntilTheMigration() async throws {
        // IN-10: S01 adds a shortcut through the legacy server (a double) and closes onto Hourly.
        let launch = AppLaunch(store: MemoryStore(),
                               environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "1.1.2",
                                                  serverURL: "https://server.test.invalid"),
                               weatherHTTP: try StartServer.server(), weatherCache: nil,
                               location: { TestLocation(system: .notDetermined) }, placeSearch: { nil })
        let hosted = try HostedView(RootView(launch: launch), size: CGSize(width: 393, height: 852))
        defer { hosted.close() }
        try await hosted.settle()
        #expect(hosted.element("splash") != nil)
        #expect(hosted.element("shell-tab-forecast") == nil)
        launch.migrationFinished(AppState(units: .defaults(region: "KR")))
        try await hosted.settle()
        #expect(hosted.element("start-page") != nil, "no startVersion: S01")
        #expect(hosted.element("shell-tab-forecast") == nil)
        try hosted.tap("popup-button-0")
        try await hosted.settle()
        try hosted.tap("start-shortcut-0")
        #expect(await HostedShellTests.AirLiveTests.wait(10) { hosted.element("shell-tab-forecast") != nil })
        #expect(launch.shell?.selected == .forecast)
        // The Hourly page of the new place shows, not the shell's empty default (the visit opens with the tabs).
        #expect(await HostedShellTests.AirLiveTests.wait(10) { hosted.element("forecast-header") != nil }, "S03 after S01")
        #expect(launch.holder.state?.places.last?.name == "서울")
        #expect(launch.startPage == nil)
    }
}
}
