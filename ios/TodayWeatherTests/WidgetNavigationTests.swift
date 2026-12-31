import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

/// #3487: a weather widget's tap opens the place it showed on the forecast it is configured for. The link carries the
/// place's id and the medium widget's view; the app names the place by id when it takes the tap, so a reorder, delete
/// or add in between opens no other place. No server (no requests), as in the other widget link tests.
@MainActor
struct WidgetNavigationTests {
    static let daegu = Place(currentPosition: false, disable: false, name: "대구", address: "대한민국 대구광역시",
                             country: "KR", location: Location(lat: 35.871, long: 128.601))
    static let busan = Place(currentPosition: false, disable: false, name: "부산", address: "대한민국 부산광역시",
                             country: "KR", location: Location(lat: 35.179, long: 129.075))
    static let daejeon = Place(currentPosition: false, disable: false, name: "대전", address: "대한민국 대전광역시",
                               country: "KR", location: Location(lat: 36.350, long: 127.385))

    /// 회현동 (selected), 대구 and 부산 after the disabled current position.
    static func state(startupPage: String = "0") -> AppState {
        var state = ShellFixture.state(startupPage: startupPage)
        state.places += [daegu, busan]
        return state
    }

    static func link(_ place: Place, _ view: WidgetLink.View?) -> String {
        WidgetLink(placeID: WidgetSharing.id(place), view: view).url!.absoluteString
    }

    // MARK: The widget's link

    @Test func aMediumWidgetLinksItsConfiguredForecastAndOthersTheirPlace() throws {
        let id = WidgetSharing.id(Self.daegu)
        for view in [WidgetLink.View.hourly, .daily] {
            let link = WidgetLink.entry(placeID: id, view: view, medium: true, opensForecast: true)
            let url = try #require(link.url)
            let items = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
            #expect(items == [URLQueryItem(name: "place", value: id), URLQueryItem(name: "view", value: view.rawValue)])
            #expect(WidgetSharing.Link(url) == link)
        }
        // Small, the reminder to open the app (expired) and the placeholder open the place alone.
        #expect(WidgetLink.entry(placeID: id, view: .daily, medium: false, opensForecast: true).url?.absoluteString
                == "todayweather://widget?place=\(id)")
        #expect(WidgetLink.entry(placeID: id, view: .hourly, medium: true, opensForecast: false).view == nil)
        // An unavailable entry without a place has no forecast of its own.
        #expect(WidgetLink.entry(placeID: nil, view: .daily, medium: true, opensForecast: true).url?.absoluteString
                == "todayweather://widget")
    }

    /// 67c20cd5b: a widget whose place the app deleted keeps naming it, so its tap offers the choice.
    @Test func aWidgetWhosePlaceWasDeletedStillNamesItsConfiguredPlace() throws {
        let id = WidgetSharing.id(Self.daegu)
        #expect(WidgetLink.placeID(shown: nil, configured: id) == id)
        #expect(WidgetLink.placeID(shown: "shown", configured: id) == "shown")
        #expect(WidgetLink.placeID(shown: nil, configured: nil) == nil, "a widget following the app with no place names none")
        let link = WidgetLink.entry(placeID: WidgetLink.placeID(shown: nil, configured: id), view: .daily, medium: true,
                                    opensForecast: true)
        #expect(link.url?.absoluteString == "todayweather://widget?place=\(id)&view=daily")
    }

    @Test func oldUnknownAndForeignLinks() throws {
        let id = WidgetSharing.id(Self.daegu)
        #expect(WidgetSharing.Link(try #require(URL(string: "todayweather://widget?place=\(id)"))) == WidgetLink(placeID: id))
        #expect(WidgetSharing.Link(try #require(URL(string: "todayweather://widget"))) == WidgetLink(placeID: nil))
        #expect(WidgetSharing.Link(try #require(URL(string: "todayweather://widget?place=\(id)&view=air")))?.view == nil)
        #expect(WidgetSharing.Link(try #require(URL(string: "todayweather://widget?view=daily"))) == WidgetLink(placeID: nil),
                "a view without a place opens no forecast")
        #expect(WidgetSharing.Link(try #require(URL(string: "todayweather://other?place=\(id)&view=daily"))) == nil)
        #expect(WidgetSharing.Link(try #require(URL(string: "todayweather://widget/x?place=\(id)"))) == nil)
        #expect(WidgetSharing.Link(try #require(URL(string: "https://widget?place=\(id)"))) == nil)
    }

    // MARK: The app

    @Test func eachForecastWidgetOpensItsOwnModeAgainstTheStartupPage() throws {
        let daily = try DeepLinkLaunchTests.launch(Self.state(startupPage: "0"), cold: [Self.link(Self.daegu, .daily)])
        #expect(daily.holder.state?.placeIndex == 2)
        #expect(daily.shell?.selected == .dailyforecast)
        let hourly = try DeepLinkLaunchTests.launch(Self.state(startupPage: "1"), cold: [Self.link(Self.busan, .hourly)])
        #expect(hourly.holder.state?.placeIndex == 3)
        #expect(hourly.shell?.selected == .forecast)
        // Warm: from another tab and another place.
        hourly.shell?.select(.air)
        try DeepLinkLaunchTests.open(hourly, Self.link(Self.daegu, .daily))
        #expect(hourly.holder.state?.placeIndex == 2)
        #expect(hourly.shell?.selected == .dailyforecast)
        // An older widget's link (the place alone) opens Hourly as before.
        try DeepLinkLaunchTests.open(hourly, Self.link(Self.busan, nil))
        #expect(hourly.holder.state?.placeIndex == 3)
        #expect(hourly.shell?.selected == .forecast)
    }

    @Test func thePlaceIsNamedWhenTheTapIsTakenSoAReorderOrAnotherSelectionOpensTheShownPlace() throws {
        let launch = try DeepLinkLaunchTests.launch(Self.state())
        // A following widget drew 대구; the user then selected 부산 and moved it into 대구's row.
        launch.weather?.session.openPlace(3)
        launch.holder.change { $0.places.swapAt(2, 3) }
        try DeepLinkLaunchTests.open(launch, Self.link(Self.daegu, .daily))
        #expect(launch.holder.state?.placeIndex == 3)
        #expect(launch.holder.state?.places[3] == Self.daegu)
        #expect(launch.shell?.selected == .dailyforecast)
    }

    @Test func aGonePlaceOffersTheEnabledPlacesAndNeverTheRowThatTookItsSlot() throws {
        let launch = try DeepLinkLaunchTests.launch(Self.state())
        let shell = try #require(launch.shell)
        shell.select(.air)
        shell.show(Popup(title: "Weather", lines: ["First dialog"], buttons: [.init(text: "OK")]))
        shell.show(Popup(title: "Weather", lines: ["Second dialog"], buttons: [.init(text: "OK")]))
        #expect(shell.popups.map(\.lines) == [["First dialog"], ["Second dialog"]])
        let messages = shell.popups.map(\.id)
        // 대구 deleted, then 대전 added in its row.
        launch.holder.change { $0.places[2] = Self.daejeon }
        try DeepLinkLaunchTests.open(launch, Self.link(Self.daegu, .daily))
        #expect(launch.holder.state?.placeIndex == 1, "nothing opened")
        #expect(shell.selected == .air)
        #expect(shell.popups.first?.custom != nil, "place choice shows ahead of queued dialogs")
        #expect(shell.popups.dropFirst().map(\.id) == messages)
        let state = try #require(launch.holder.state)
        #expect(launch.widgetChoiceRows.map(\.id) == state.places[1...].map(WidgetSharing.id))
        #expect(launch.widgetChoiceRows.map(\.label) == ["회현동", "대전", "부산"])
        // Close: nothing opens, nothing waits.
        launch.chooseWidgetPlace(nil)
        #expect(shell.popups.map(\.id) == messages)
        #expect(launch.holder.state?.placeIndex == 1 && shell.selected == .air)
        // Again, and 부산 chosen: it opens as the tap asked; nothing is saved.
        try DeepLinkLaunchTests.open(launch, Self.link(Self.daegu, .daily))
        #expect(shell.popups.first?.custom != nil, "a fresh tap shows the choice again")
        launch.chooseWidgetPlace(WidgetSharing.id(Self.busan))
        #expect(launch.holder.state?.placeIndex == 3)
        #expect(shell.selected == .dailyforecast)
        #expect(launch.holder.state?.places.map(\.name) == [nil, "회현동", "대전", "부산"])
        #expect(shell.popups.map(\.id) == messages)
    }

    @Test func aDisabledPlaceIsNotOfferedAndANewerTapReplacesTheChoice() throws {
        let launch = try DeepLinkLaunchTests.launch(Self.state())
        let shell = try #require(launch.shell)
        shell.show(Popup(title: "Weather", lines: ["Existing dialog"], buttons: [.init(text: "OK")]))
        let messages = shell.popups.map(\.id)
        launch.holder.change { $0.places[2].disable = true }
        try DeepLinkLaunchTests.open(launch, Self.link(Self.daegu, .hourly))
        #expect(launch.widgetChoiceRows.map(\.label) == ["회현동", "부산"])
        try DeepLinkLaunchTests.open(launch, Self.link(Self.busan, .daily))
        #expect(shell.popups.map(\.id) == messages, "the newer tap dismissed only the choice")
        #expect(launch.widgetChoiceRows.isEmpty)
        #expect(launch.holder.state?.placeIndex == 3 && shell.selected == .dailyforecast)
        #expect(launch.holder.state?.places[2].disable == true, "nothing turned on")
    }

    @Test func withNoEnabledPlaceLocationsOpensWithANote() async throws {
        var state = Self.state()
        state.places = state.places.map { var place = $0; place.disable = true; return place }
        let launch = try DeepLinkLaunchTests.launch(state)
        let shell = try #require(launch.shell)
        let startChoice = try #require(shell.popups.first)
        #expect(startChoice.custom != nil, "the empty launch shows the start choice")
        shell.show(Popup(title: "Weather", lines: ["First dialog"], buttons: [.init(text: "OK")]))
        shell.show(Popup(title: "Weather", lines: ["Second dialog"], buttons: [.init(text: "OK")]))
        #expect(shell.popups.dropFirst().map(\.lines) == [["First dialog"], ["Second dialog"]])
        let messages = shell.popups.dropFirst().map(\.id)
        let link = Self.link(Self.daegu, .daily)
        try DeepLinkLaunchTests.open(launch, link)
        #expect(shell.selected == .search)
        #expect(shell.popups.first?.lines.first?.contains("즐겨찾기") == true, "note shows ahead of queued dialogs")
        #expect(await HostedShellTests.AirLiveTests.wait(2) { shell.popups.allSatisfy { $0.id != startChoice.id } },
                "the start choice closes")
        #expect(shell.popups.dropFirst().map(\.id) == messages)
        #expect(launch.widgetChoiceRows.isEmpty)

        try DeepLinkLaunchTests.open(launch, link)
        #expect(shell.popups.count == messages.count + 1, "a repeated tap shows only one note")
        #expect(shell.popups.first?.lines.first?.contains("즐겨찾기") == true)
        shell.tapPopupButton(0)
        #expect(shell.popups.map(\.id) == messages, "OK dismisses the note and keeps both dialogs in order")
        #expect(shell.selected == .search)

        try DeepLinkLaunchTests.open(launch, link)
        #expect(shell.popups.first?.lines.first?.contains("즐겨찾기") == true, "a fresh tap shows the note again")
        launch.holder.change { $0.places[3].disable = false }
        try DeepLinkLaunchTests.open(launch, Self.link(Self.busan, .hourly))
        #expect(shell.popups.map(\.id) == messages, "the newer tap dismissed only the note")
        #expect(launch.holder.state?.placeIndex == 3 && shell.selected == .forecast)
    }

    /// A tap that waited while S01 showed opens only its own place: S01's first place is not chosen for it.
    @Test func aTapHeldThroughS01DoesNotOpenOnTheFirstAddedPlace() async throws {
        let body = try References.data("places-kma-seoul.input.json")
        let server = WeatherTabTests.Server { _ in .answer(0.2, body) }
        let launch = AppLaunch(store: MemoryStore(),
                               environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "test",
                                                  serverURL: "https://server.test.invalid"),
                               weatherHTTP: server, weatherCache: nil,
                               location: { TestLocation(system: .authorizedWhenInUse) }, placeSearch: { nil })
        var start = ShellFixture.state(startupPage: "1", startVersion: nil)
        start.places = [.currentPositionPlaceholder]
        start.placeIndex = -1
        launch.entries.submit(.link(try #require(URL(string: Self.link(Self.daegu, .daily)))))
        launch.migrationFinished(start)
        #expect(launch.shell?.screen == .start)
        let page = try #require(launch.startPage)
        page.addShortcut(CityShortcuts.forScreenHeight(800).first!)
        #expect(await HostedShellTests.AirLiveTests.wait(10) { launch.startPage == nil }, "S01 closed itself")
        #expect(launch.shell?.selected == .forecast, "S01's close opens Hourly")
        #expect(launch.shell?.popups.isEmpty == true, "no choice after S01")
        #expect(launch.holder.state?.places.last?.name == "서울")
    }

    /// GEM-3: S01 keeps the newest tap with a place; a later tap without one does not replace it, and the held tap opens
    /// its saved place after S01.
    @Test func aTapWithoutAPlaceDoesNotReplaceAHeldTapWithOne() async throws {
        let body = try References.data("places-kma-seoul.input.json")
        let server = WeatherTabTests.Server { _ in .answer(0.2, body) }
        let launch = AppLaunch(store: MemoryStore(),
                               environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "test",
                                                  serverURL: "https://server.test.invalid"),
                               weatherHTTP: server, weatherCache: nil,
                               location: { TestLocation(system: .authorizedWhenInUse) }, placeSearch: { nil })
        var start = ShellFixture.state(startupPage: "0", startVersion: nil)
        start.places = [.currentPositionPlaceholder, Self.daegu]
        start.placeIndex = 1
        launch.entries.submit(.link(try #require(URL(string: Self.link(Self.daegu, .daily)))))
        launch.entries.submit(.link(try #require(URL(string: "todayweather://widget"))))
        launch.migrationFinished(start)
        #expect(launch.shell?.screen == .start)
        let page = try #require(launch.startPage)
        page.addShortcut(CityShortcuts.forScreenHeight(800).first!)
        #expect(await HostedShellTests.AirLiveTests.wait(10) { launch.startPage == nil }, "S01 closed itself")
        #expect(launch.holder.state?.placeIndex == 1, "the held tap opened Daegu")
        #expect(launch.shell?.selected == .dailyforecast)
    }
}

extension HostedShellTests {
    /// #3487 on the drawn shell with fixture weather: a medium Daily widget's tap opens its place on Daily while the app
    /// starts on Hourly, and a tap whose place is gone shows the choice of saved places. The captures illustrate the
    /// widget manual.
    @MainActor
    struct WidgetNavigationScreenTests {
        @Test func aDailyWidgetOpensItsPlaceOnDailyAndAGonePlaceShowsTheChoice() async throws {
            let city = try NationFixtures.body("kma-seoul")
            let server = NationTests.Server { url in url.path.contains("/weather/") ? .answer(0, city) : .fail(0, 404) }
            let launch = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil,
                version: "fixture", serverURL: "https://widget.test.invalid"), weatherHTTP: server, weatherCache: nil,
                placeSearch: { nil })
            launch.migrationFinished(WidgetNavigationTests.state(startupPage: "0"))
            let shell = try #require(launch.shell)
            #expect(shell.selected == .forecast, "the app starts on Hourly")
            let size = CGSize(width: 393, height: 852)
            let hosted = try HostedView(ShellView(model: shell, content: { launch.tabContent($0) }, page: launch.pageView), size: size)
            defer { hosted.close() }
            func waitFor(_ ready: () -> Bool) async throws {
                for _ in 0..<60 {
                    try await hosted.settle(100)
                    if ready() { return }
                }
                try #require(ready(), "fixture updates the screen")
            }
            func capture(_ name: String) throws {
                let image = UIGraphicsImageRenderer(size: size).image { _ in
                    hosted.window.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true)
                }
                Attachment.record(try #require(image.pngData()), named: "3487-ios-\(name).png")
            }

            try DeepLinkLaunchTests.open(launch, WidgetNavigationTests.link(WidgetNavigationTests.daegu, .daily))
            try await waitFor {
                launch.holder.state?.placeIndex == 2
                    && hosted.elements().contains { HostedView.identifier($0)?.hasPrefix("forecast-day-") == true }
            }
            #expect(shell.selected == .dailyforecast)
            try capture("widget-daily-daegu")

            // 부산 on Hourly, then 대구 deleted and 대전 added in its row: the choice of the saved places, nothing opened.
            try DeepLinkLaunchTests.open(launch, WidgetNavigationTests.link(WidgetNavigationTests.busan, .hourly))
            try await waitFor { launch.holder.state?.placeIndex == 3 && shell.selected == .forecast }
            launch.holder.change { $0.places[2] = WidgetNavigationTests.daejeon }
            try DeepLinkLaunchTests.open(launch, WidgetNavigationTests.link(WidgetNavigationTests.daegu, .daily))
            try await waitFor { hosted.element("widget-place-choice-2") != nil }
            try await hosted.settle(1000)
            #expect(launch.holder.state?.placeIndex == 3 && shell.selected == .forecast)
            try capture("widget-place-choice")
            try hosted.tap("widget-place-choice-1")
            try await waitFor { launch.holder.state?.placeIndex == 2 && shell.selected == .dailyforecast }
            #expect(shell.popups.isEmpty)
            #expect(launch.holder.state?.places.map(\.name) == [nil, "회현동", "대전", "부산"], "nothing saved")
        }
    }
}
