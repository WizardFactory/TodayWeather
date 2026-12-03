import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

/// #3280 I1 (FR-2): foreground page content, charts, cards, popups, notices and loading overlays stay inside the
/// content column (`window - leading - trailing`) while backgrounds extend under trailing or side system insets.
extension HostedShellTests {
@MainActor
struct FoldableContentColumnTests {
    struct InsetCase: CustomTestStringConvertible, Sendable {
        let name: String
        let size: CGSize
        let insets: ShellInsets
        var testDescription: String { name }

        var contentMinX: CGFloat { insets.leading }
        var contentMaxX: CGFloat { size.width - insets.trailing }
        var contentWidth: CGFloat { max(0, contentMaxX - contentMinX) }
        var contentMidX: CGFloat { (contentMinX + contentMaxX) / 2 }

        static let duoClosed = InsetCase(
            name: "Duo W1 (466x678, trailing 80)",
            size: CGSize(width: 466, height: 678),
            insets: ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 0, trailing: 80)
        )
        static let duoOpen = InsetCase(
            name: "Duo W3 (951x669, trailing 80)",
            size: CGSize(width: 951, height: 669),
            insets: ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 0, trailing: 80)
        )
        static let symmetricLandscape = InsetCase(
            name: "Landscape (852x393, sides 59)",
            size: CGSize(width: 852, height: 393),
            insets: ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 59, trailing: 59)
        )
    }

    /// Every listed visible element that renders inside the shell stays strictly inside `[contentMinX, contentMaxX]`.
    private static func assertInsideColumn(
        _ hosted: HostedView,
        ids: [String],
        in testCase: InsetCase,
        context: String
    ) throws {
        for id in ids {
            let matching = hosted.elements().filter { HostedView.identifier($0) == id }
                .map(\.accessibilityFrame)
                .filter { !$0.isEmpty && $0.width > 0 && $0.height > 0 }
            #expect(!matching.isEmpty, "\(context): missing element \(id)")
            for frame in matching {
                #expect(frame.minX >= testCase.contentMinX - 1,
                        "\(context) \(id) minX \(frame.minX) < contentMinX \(testCase.contentMinX)")
                #expect(frame.maxX <= testCase.contentMaxX + 1,
                        "\(context) \(id) maxX \(frame.maxX) > contentMaxX \(testCase.contentMaxX)")
            }
        }
    }

    @Test(arguments: [InsetCase.duoClosed, .duoOpen, .symmetricLandscape])
    func weatherAndAirTabsStayInsideContentColumn(_ testCase: InsetCase) async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan])
        f.shell.trackingStatus = .denied
        // Pre-existing origin/master Duo bug: ShellFrame loops at 99% CPU whenever banner != nil on iPhone Duo (24B91016s).
        // Pass banner: nil in I1 content-column tests; I2 owns the BannerStrip / StripReservation fix.
        let weather = f.weather, places = f.places
        let host = BannerLayoutTests.Host(
            model: f.shell,
            banner: nil,
            content: { tab in tab == .search ? places.content(tab) : weather.content(tab) },
            fixedInsets: testCase.insets
        )
        let hosted = try HostedView(host, size: testCase.size)
        defer { hosted.close() }

        weather.handle(.launch)
        try #require(await HostedShellTests.AirLiveTests.wait(10) { weather.scope?.currentWeather != nil },
                     "\(testCase.name): initial weather")

        // S03 Hourly
        try await hosted.settle()
        #expect(abs(weather.screenSize.width - testCase.contentWidth) <= 0.5,
                "\(testCase.name) Hourly screenSize.width \(weather.screenSize.width) != contentWidth \(testCase.contentWidth)")
        try Self.assertInsideColumn(
            hosted,
            ids: ["shell-menu-button", "shell-title", "shell-tab-search", "shell-tab-forecast", "shell-tab-dailyforecast",
                  "shell-tab-air", "forecast-previous", "forecast-next", "forecast-summary-air", "forecast-chart",
                  "chart-expander"],
            in: testCase,
            context: "\(testCase.name) S03 top"
        )
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: hosted.window.bounds)
        try await hosted.settle()
        try Self.assertInsideColumn(hosted, ids: ["tracking-open-settings"], in: testCase, context: "\(testCase.name) S03 end")

        // S04 Daily
        try hosted.tap("shell-tab-dailyforecast")
        try #require(await HostedShellTests.AirLiveTests.wait(10) {
            f.shell.selected == .dailyforecast && weather.scope?.type == .mid && hosted.element("forecast-header") != nil
        })
        try await hosted.settle()
        #expect(abs(weather.screenSize.width - testCase.contentWidth) <= 0.5,
                "\(testCase.name) Daily screenSize.width \(weather.screenSize.width) != contentWidth \(testCase.contentWidth)")
        try Self.assertInsideColumn(
            hosted,
            ids: ["shell-menu-button", "shell-title", "shell-tab-search", "shell-tab-forecast", "shell-tab-dailyforecast",
                  "shell-tab-air", "forecast-previous", "forecast-next", "forecast-chart"],
            in: testCase,
            context: "\(testCase.name) S04 top"
        )
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: hosted.window.bounds)
        try await hosted.settle()
        try Self.assertInsideColumn(hosted, ids: ["tracking-open-settings"], in: testCase, context: "\(testCase.name) S04 end")

        // S05 Air
        try hosted.tap("shell-tab-air")
        try #require(await HostedShellTests.AirLiveTests.wait(10) {
            f.shell.selected == .air && weather.airScope != nil && hosted.element("air-header") != nil
        })
        try await hosted.settle()
        #expect(abs(weather.screenSize.width - testCase.contentWidth) <= 0.5,
                "\(testCase.name) Air screenSize.width \(weather.screenSize.width) != contentWidth \(testCase.contentWidth)")
        try Self.assertInsideColumn(
            hosted,
            ids: ["shell-menu-button", "shell-title", "shell-tab-search", "shell-tab-forecast", "shell-tab-dailyforecast",
                  "shell-tab-air", "air-previous", "air-next", "air-weather", "air-gauge", "air-chart"],
            in: testCase,
            context: "\(testCase.name) S05 top"
        )
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: hosted.window.bounds)
        try await hosted.settle()
        try Self.assertInsideColumn(hosted, ids: ["air-info", "tracking-open-settings"], in: testCase, context: "\(testCase.name) S05 end")
    }

    @Test(arguments: [InsetCase.duoClosed, .duoOpen])
    func forecastAttributionStaysInsideContentColumn(_ testCase: InsetCase) async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.london], selected: 2)
        f.shell.trackingStatus = .denied
        let weather = f.weather, places = f.places
        let host = BannerLayoutTests.Host(
            model: f.shell,
            banner: nil,
            content: { tab in tab == .search ? places.content(tab) : weather.content(tab) },
            fixedInsets: testCase.insets
        )
        let hosted = try HostedView(host, size: testCase.size)
        defer { hosted.close() }

        weather.handle(.launch)
        try #require(await HostedShellTests.AirLiveTests.wait(10) { weather.scope?.currentWeather != nil },
                     "\(testCase.name): VC London hourly")
        try await hosted.settle()
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: hosted.window.bounds)
        try await hosted.settle()
        try Self.assertInsideColumn(hosted, ids: ["forecast-attribution", "tracking-open-settings"],
                                    in: testCase, context: "\(testCase.name) VC S03 end")

        try hosted.tap("shell-tab-dailyforecast")
        try #require(await HostedShellTests.AirLiveTests.wait(10) {
            f.shell.selected == .dailyforecast && weather.scope?.type == .mid && hosted.element("forecast-header") != nil
        })
        try await hosted.settle()
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: hosted.window.bounds)
        try await hosted.settle()
        try Self.assertInsideColumn(hosted, ids: ["forecast-attribution", "tracking-open-settings"],
                                    in: testCase, context: "\(testCase.name) VC S04 end")
    }

    @Test func contentSizeReaderRecomputesWhenSideInsetsChangeWithoutReloading() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        let weather = f.weather
        let holder = DynamicHost(model: f.shell, content: { weather.content($0) }, insets: InsetCase.duoClosed.insets)
        let hosted = try HostedView(DynamicHostView(state: holder), size: InsetCase.duoClosed.size)
        defer { hosted.close() }

        weather.handle(.launch)
        try #require(await HostedShellTests.AirLiveTests.wait(10) { weather.scope?.currentWeather != nil })
        try await hosted.settle()
        let requestsBefore = f.server.requests.count
        #expect(abs(weather.screenSize.width - 386) <= 0.5, "initial width \(weather.screenSize.width)")

        holder.insets = ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 20, trailing: 40)
        try #require(await HostedShellTests.AirLiveTests.wait(5) { abs(weather.screenSize.width - 406) <= 0.5 },
                     "updated width \(weather.screenSize.width)")
        #expect(f.server.requests.count == requestsBefore, "side-inset resize must not reload network weather")
    }

    @Test(arguments: [InsetCase.duoClosed, .duoOpen])
    func popupsNoticeAndLoadingOverlaysCenterInContentColumn(_ testCase: InsetCase) async throws {
        // 1. ShellFrame popup + shell-notice
        let shell = ShellFixture.shell()
        shell.show(Popup(title: "안내", lines: ["본문"], buttons: [Popup.Button(text: "확인", style: .positive)]))
        shell.showNotice("즐겨찾기에 추가했습니다")
        let shellHost = BannerLayoutTests.Host(model: shell, banner: nil, fixedInsets: testCase.insets)
        let hostedShell = try HostedView(shellHost, size: testCase.size)
        defer { hostedShell.close() }
        try await hostedShell.settle()

        let popupFrame = try #require(hostedShell.element("popup")?.accessibilityFrame, "\(testCase.name): shell popup")
        #expect(abs(popupFrame.midX - testCase.contentMidX) <= 2,
                "\(testCase.name) shell popup midX \(popupFrame.midX) != contentMidX \(testCase.contentMidX)")
        #expect(popupFrame.maxX <= testCase.contentMaxX + 1,
                "\(testCase.name) shell popup maxX \(popupFrame.maxX) > contentMaxX \(testCase.contentMaxX)")

        let noticeFrame = try #require(hostedShell.element("shell-notice")?.accessibilityFrame, "\(testCase.name): notice")
        #expect(abs(noticeFrame.midX - testCase.contentMidX) <= 2,
                "\(testCase.name) notice midX \(noticeFrame.midX) != contentMidX \(testCase.contentMidX)")
        #expect(noticeFrame.maxX <= testCase.contentMaxX + 1,
                "\(testCase.name) notice maxX \(noticeFrame.maxX) > contentMaxX \(testCase.contentMaxX)")

        // 2. StartFrame popup (O01) and Start loading spinner
        let slowServer = WeatherTabTests.Server { _ in
            .answer(10, (try? References.data("forecast-kma-seoul.input.json")) ?? Data())
        }
        let f = try StartFixture(location: TestLocation(system: .notDetermined))
        let slowRepo = WeatherRepository(baseURL: "https://server.test.invalid", cacheDirectory: nil, http: slowServer)
        let slowFlow = StartFlow(holder: f.holder, repository: slowRepo,
                                 geocode: GeocodeClient(baseURL: "https://server.test.invalid", http: slowServer),
                                 location: f.location, acceptLanguage: { "ko-KR,ko;q=0.9" })
        let slowStart = StartPage(shell: f.shell, flow: slowFlow, search: nil, towns: BundledTownLoader(),
                                  openURL: { _ in }, closed: {})
        let hostedStart = try HostedView(
            StartFrame(page: slowStart, insets: testCase.insets, screenHeight: testCase.size.height)
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea(),
            size: testCase.size
        )
        defer { hostedStart.close() }
        slowStart.opened()
        try await hostedStart.settle()

        let startPopup = try #require(hostedStart.element("popup")?.accessibilityFrame, "\(testCase.name): start popup")
        #expect(abs(startPopup.midX - testCase.contentMidX) <= 2,
                "\(testCase.name) start popup midX \(startPopup.midX) != contentMidX \(testCase.contentMidX)")

        try hostedStart.tap("popup-button-0")
        try await hostedStart.settle()
        try hostedStart.tap("start-shortcut-0")
        try #require(await HostedShellTests.AirLiveTests.wait(5) {
            slowStart.loading && hostedStart.element("start-loading") != nil
        })
        try await hostedStart.settle()
        let startSpinner = try #require(
            hostedStart.elements().first { $0.accessibilityLabel == "loading" && !$0.accessibilityFrame.isEmpty }?.accessibilityFrame,
            "\(testCase.name): start loading spinner"
        )
        #expect(abs(startSpinner.midX - testCase.contentMidX) <= 2,
                "\(testCase.name) start loading spinner midX \(startSpinner.midX) != contentMidX \(testCase.contentMidX)")

        // 3. NationPageFrame IonicLoading
        let (_, nationContent, theme, _) = try NationScreenshotTests.state("nation-loading")
        let hostedNation = try HostedView(
            NationPageFrame(page: .nation, content: nationContent, theme: theme, insets: testCase.insets, loading: true)
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea(),
            size: testCase.size
        )
        defer { hostedNation.close() }
        try await hostedNation.settle()

        let nationBox = try #require(hostedNation.element("nation-loading-box")?.accessibilityFrame,
                                     "\(testCase.name): nation loading box")
        #expect(abs(nationBox.midX - testCase.contentMidX) <= 2,
                "\(testCase.name) nation loading midX \(nationBox.midX) != contentMidX \(testCase.contentMidX)")
    }

    @Test func shellInsetsFromAndLiveScene() async throws {
        // Duo W1 closed: trailing status strip sits outside safeArea top (= 0).
        let duoClosed = ShellInsets.from(EdgeInsets(top: 0, leading: 0, bottom: 21, trailing: 80), statusBarHeight: 0)
        #expect(duoClosed == ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 0, trailing: 80))

        // Dynamic Island portrait: top safe area splits into statusBar (54) + extra top (5).
        let island = ShellInsets.from(EdgeInsets(top: 59, leading: 0, bottom: 34, trailing: 0), statusBarHeight: 54)
        #expect(island == ShellInsets(statusBar: 54, top: 5, bottom: 34, leading: 0, trailing: 0))

        // Landscape hidden status bar cap: reported bar height cannot make top negative.
        let landscape = ShellInsets.from(EdgeInsets(top: 0, leading: 59, bottom: 21, trailing: 59), statusBarHeight: 20)
        #expect(landscape == ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 59, trailing: 59))

        // Nil statusBarManager height falls back to safe.top.
        let fallback = ShellInsets.from(EdgeInsets(top: 47, leading: 0, bottom: 34, trailing: 0), statusBarHeight: nil)
        #expect(fallback == ShellInsets(statusBar: 47, top: 0, bottom: 34, leading: 0, trailing: 0))

        // Live scene path vs nil fallback on a hosted window.
        let hosted = try HostedView(Color.clear, size: InsetCase.duoClosed.size)
        defer { hosted.close() }
        try await hosted.settle()
        let scene = try #require(hosted.window.windowScene)
        let safe = EdgeInsets(top: 59, leading: 0, bottom: 21, trailing: 80)
        let fromExplicit = ShellInsets.live(safe, scene: scene)
        let expected = ShellInsets.from(safe, statusBarHeight: scene.statusBarManager?.statusBarFrame.height)
        #expect(fromExplicit == expected)
        #expect(ShellInsets.live(safe, scene: nil).trailing == 80)
    }

    @MainActor @Observable fileprivate final class DynamicHost {
        let model: ShellModel
        let content: (ShellTab) -> TodayWeather.TabContent?
        var insets: ShellInsets

        init(model: ShellModel, content: @escaping (ShellTab) -> TodayWeather.TabContent?, insets: ShellInsets) {
            self.model = model
            self.content = content
            self.insets = insets
        }
    }

    fileprivate struct DynamicHostView: View {
        let state: DynamicHost

        var body: some View {
            ShellFrame(model: state.model, insets: state.insets, content: state.content)
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea()
        }
    }
}
}
