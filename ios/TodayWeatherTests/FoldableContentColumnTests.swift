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

    @MainActor @Observable fileprivate final class Pose {
        var region: CGRect?
    }

    private struct PopupCounter: View {
        @State private var count = 0
        var body: some View {
            Button("Count \(count)") { count += 1 }.accessibilityIdentifier("popup-counter")
        }
    }

    @Test func changingTheFoldKeepsTheActiveFieldAndPopupState() async throws {
        let pose = Pose()
        let size = InsetCase.duoOpen.size
        let insets = InsetCase.duoOpen.insets
        let fixture = try StartFixture(location: TestLocation(system: .notDetermined))
        let start = try HostedView(GeometryReader { _ in
            StartFrame(page: fixture.page, insets: insets, screenHeight: size.height)
                .environment(\.shellDivision, ShellDivision(size: size, insets: insets, region: pose.region))
        }.ignoresSafeArea(), size: size)
        defer { start.close() }
        start.window.makeKeyAndVisible()
        try await start.settle()
        let field = try #require(start.elements().compactMap { $0 as? UITextField }.first)
        try #require(field.becomeFirstResponder())
        fixture.page.change("서울")
        for region in [CGRect(x: 460, y: 0, width: 0, height: size.height), nil] {
            pose.region = region
            try await start.settle()
            #expect(field.window === start.window && field.isFirstResponder)
            #expect(field.text == "서울")
        }
        field.resignFirstResponder()
        fixture.shell.show(Popup(title: "", lines: [], buttons: [], custom: AnyView(PopupCounter())))
        try await start.settle()
        try start.tap("popup-counter")
        for region in [CGRect(x: 0, y: 330, width: size.width, height: 0), nil] {
            pose.region = region
            try await start.settle()
            #expect(start.element("popup-counter")?.accessibilityLabel == "Count 1")
        }
    }

    @Test func bookPlacesAndOverlaysAvoidTheEightPointCreaseClearance() async throws {
        let size = InsetCase.duoOpen.size
        let insets = InsetCase.duoOpen.insets
        let region = CGRect(x: 460, y: 0, width: 0, height: size.height)
        let fixture = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
        let host = BannerLayoutTests.Host(model: fixture.shell, banner: nil,
            content: { fixture.places.content($0) }, fixedInsets: insets, region: region)
        let hosted = try HostedView(host, size: size)
        defer { hosted.close() }
        try await hosted.settle()
        let title = try #require(hosted.element("shell-title")?.accessibilityFrame)
        #expect(title.maxX <= 452)
        fixture.shell.tapTab(.search)
        fixture.shell.showNotice("Saved")
        try await hosted.settle()
        let name = try #require(hosted.element("places-name-1")?.accessibilityFrame)
        let bell = try #require(hosted.element("places-bell-1")?.accessibilityFrame)
        let notice = try #require(hosted.element("shell-notice")?.accessibilityFrame)
        #expect(name.maxX <= 452 && bell.minX >= 468)
        #expect(notice.minX >= 468)
        let label = Catalog(code: "en")("LOC_NATIVE_LOADING")
        let loading = try HostedView(IonicLoadingView(label: label)
            .environment(\.shellInsets, insets)
            .environment(\.shellDivision, ShellDivision(size: size, insets: insets, region: region))
            .ignoresSafeArea(), size: size)
        defer { loading.close() }
        try await loading.settle()
        let spinner = try #require(loading.elements().first { $0.accessibilityLabel == label })
        #expect(spinner.accessibilityFrame.minX >= 468)
    }

    @Test func bookSettingsPlacesLongLabelsAndValuesOnOppositeSides() throws {
        let size = InsetCase.duoOpen.size
        let division = ShellDivision(size: size, insets: InsetCase.duoOpen.insets,
                                     region: CGRect(x: 440, y: 0, width: 40, height: size.height))
        let row = SettingsPageContent.Row(id: "unit", label: String(repeating: "Long label ", count: 12),
                                           value: String(repeating: "Long value ", count: 14))
        let rows = SettingsRows(content: .init(title: "Settings", rows: [row]), colors: .menu(.light),
                                rowText: 16, rowLine: 22, onRow: { _ in })
            .environment(\.shellDivision, division)
            .frame(width: size.width - InsetCase.duoOpen.insets.trailing)
            .fixedSize(horizontal: false, vertical: true)
        let bitmap = Bitmap(try #require(ImageRenderer(content: rows).cgImage))
        let height = CGFloat(bitmap.height - 2)
        func ink(_ x: CGFloat, _ width: CGFloat) -> Int {
            bitmap.ink(CGRect(x: x, y: 1, width: width, height: height), scale: 1)
        }
        #expect(ink(0, 440) > 0)
        #expect(ink(440, 40) == 0)
        #expect(ink(480, 391) > 0)
    }

    @Test func bookStartAndNationKeepControlsInTheirPanes() async throws {
        let size = InsetCase.duoOpen.size
        let insets = InsetCase.duoOpen.insets
        let division = ShellDivision(size: size, insets: insets,
                                     region: CGRect(x: 460, y: 0, width: 31, height: 669))
        let fixture = try StartFixture(location: TestLocation(system: .notDetermined))
        let start = try HostedView(GeometryReader { _ in
            StartFrame(page: fixture.page, insets: insets, screenHeight: size.height)
                .environment(\.shellDivision, division)
        }.ignoresSafeArea(), size: size)
        defer { start.close() }
        try await start.settle()
        let search = try #require(start.element("start-input")?.accessibilityFrame)
        let shortcut = try #require(start.element("start-shortcut-0")?.accessibilityFrame)
        #expect(search.maxX <= 460)
        #expect(shortcut.minX >= 491)

        for name in ["nation-weather", "nation-air-pm2.5"] {
            let (page, content, theme, _) = try NationScreenshotTests.state(name)
            let nation = try HostedView(NationPageFrame(page: page, content: content, theme: theme, insets: insets)
                .environment(\.shellDivision, division).ignoresSafeArea(), size: size)
            defer { nation.close() }
            try await nation.settle()
            let map = try #require(nation.element("nation-map")?.accessibilityFrame)
            #expect(map.width > 0 && map.maxX <= 460)
        }
    }

    @Test(arguments: [true, false])
    func foldedPopupFitsOnePane(_ book: Bool) async throws {
        let size = book ? CGSize(width: 951, height: 669) : CGSize(width: 704, height: 933)
        let region = book ? CGRect(x: 460, y: 0, width: 31, height: 669)
                          : CGRect(x: 0, y: 458.5, width: 704, height: 16)
        let insets = book ? InsetCase.duoOpen.insets
                          : ShellInsets(statusBar: 24, top: 0, bottom: 56, leading: 0, trailing: 0)
        let shell = ShellFixture.shell()
        shell.show(Popup(title: "Weather", lines: ["Forecast"], buttons: [Popup.Button(text: "OK", style: .positive)]))
        let hosted = try HostedView(BannerLayoutTests.Host(model: shell, banner: nil, fixedInsets: insets,
                                                           region: region), size: size)
        defer { hosted.close() }
        try await hosted.settle()
        let frame = try #require(hosted.element("popup")?.accessibilityFrame)
        #expect(abs(frame.width - 250) <= 1)
        if book {
            #expect(abs(frame.midX - 681) <= 1)
        } else {
            #expect(abs(frame.midY - (474.5 + 877) / 2) <= 1)
        }
    }

    @Test(arguments: [InsetCase.duoClosed, .duoOpen, .symmetricLandscape])
    func weatherAndAirTabsStayInsideContentColumn(_ testCase: InsetCase) async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan])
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

        let initialScroll = try #require(HostedView.horizontalChart(in: hosted.host.view))
        try await Task.sleep(for: .milliseconds(300))
        let end = initialScroll.contentSize.width - initialScroll.bounds.width
        initialScroll.setContentOffset(CGPoint(x: end, y: 0), animated: false)
        try await Task.sleep(for: .milliseconds(200))

        let offset = initialScroll.contentOffset
        holder.region = CGRect(x: 190, y: 0, width: 0, height: InsetCase.duoClosed.size.height)
        try await hosted.settle()
        #expect(HostedView.horizontalChart(in: hosted.host.view) === initialScroll)
        #expect(initialScroll.contentOffset == offset)
        #expect(f.server.requests.count == requestsBefore)
        holder.region = nil
        holder.insets = ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 20, trailing: 40)
        try #require(await HostedShellTests.AirLiveTests.wait(5) { abs(weather.screenSize.width - 406) <= 0.5 },
                     "updated width \(weather.screenSize.width)")
        #expect(f.server.requests.count == requestsBefore, "side-inset resize must not reload network weather")
        let opening = try #require(weather.pageContent?.hourly?.openingOffset)
        let reset = await HostedShellTests.AirLiveTests.wait(5) {
            guard let s = HostedView.horizontalChart(in: hosted.host.view) else { return false }
            let target = min(OpeningScrollView<EmptyView>.scrollPosition(opening), max(0, s.contentSize.width - s.bounds.width))
            return abs(s.contentOffset.x - target) <= 0.5
        }
        #expect(reset, "chart returns to today's opening offset after side-inset resize")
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
            hostedStart.elements().first { $0.accessibilityLabel == Catalog(locale: f.shell.locale)("LOC_NATIVE_LOADING") &&
                !$0.accessibilityFrame.isEmpty }?.accessibilityFrame,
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

        // Nil scene falls back strictly to `safe.top` (never reads another window scene's status bar).
        let hosted = try HostedView(Color.clear, size: InsetCase.duoClosed.size)
        defer { hosted.close() }
        try await hosted.settle()
        let scene = try #require(hosted.window.windowScene)
        let safe = EdgeInsets(top: 59, leading: 0, bottom: 21, trailing: 80)
        let fromExplicit = ShellInsets.live(safe, scene: scene)
        let expected = ShellInsets.from(safe, statusBarHeight: scene.statusBarManager?.statusBarFrame.height)
        #expect(fromExplicit == expected)
        #expect(ShellInsets.live(safe, scene: nil) == ShellInsets(statusBar: 59, top: 0, bottom: 21, leading: 0, trailing: 80))

        // WindowSceneReader lifecycle: attach -> scene, detach -> nil, reattach -> scene.
        var seen: [UIWindowScene?] = []
        let probeHost = try HostedView(WindowSceneReader { seen.append($0) }, size: InsetCase.duoClosed.size)
        defer { probeHost.close() }
        #expect(await HostedShellTests.AirLiveTests.wait(5) { (seen.last ?? nil) != nil }, "attach reports scene")
        let expectedScene = try #require(probeHost.window.windowScene)
        let savedRoot = probeHost.window.rootViewController
        probeHost.window.rootViewController = nil
        probeHost.window.isHidden = true
        try await Task.sleep(for: .milliseconds(50))
        #expect(await HostedShellTests.AirLiveTests.wait(5) { seen.count >= 2 && (seen.last ?? scene) == nil },
                "detach reports nil")
        probeHost.window.rootViewController = savedRoot
        probeHost.window.isHidden = false
        try await probeHost.settle()
        #expect(await HostedShellTests.AirLiveTests.wait(5) { (seen.last ?? nil) === expectedScene },
                "reattach reports scene")
    }

    @Test(arguments: [InsetCase.duoClosed, .duoOpen])
    func alarmsPopupsCenterInContentColumn(_ testCase: InsetCase) async throws {
        for category in [ContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
            let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul])
            let alarms = AlarmsScreens(
                shell: f.shell,
                makePage: {
                    AlarmPage(holder: f.holder, notifications: TestNotifications(available: false, permission: true),
                              post: { _ in }, openSettings: {}, zone: { TimeZone(identifier: "Asia/Seoul")! })
                },
                postList: {}
            )
            alarms.zone = { TimeZone(identifier: "Asia/Seoul")! }
            let hosted = try HostedView(
                AlarmsPageView(screens: alarms, insets: testCase.insets)
                    .environment(\.locale, Locale(identifier: "ko_KR"))
                    .environment(\.sizeCategory, category)
                    .ignoresSafeArea(),
                size: testCase.size
            )
            defer { hosted.close() }

            alarms.open(fav: 1)
            let page = try #require(alarms.page)
            page.openPicker(0)
            try await hosted.settle()
            let picker = try #require(hosted.element("picker")?.accessibilityFrame, "\(testCase.name) \(category): picker")
            #expect(abs(picker.midX - testCase.contentMidX) <= 2,
                    "\(testCase.name) \(category) picker midX \(picker.midX) != \(testCase.contentMidX)")
            #expect(picker.minX >= testCase.contentMinX - 1 && picker.maxX <= testCase.contentMaxX + 1,
                    "\(testCase.name) \(category) picker \(picker) outside column")

            page.answerPicker(nil)
            page.setAlert(true)
            page.cancel()
            try await hosted.settle()
            let confirm = try #require(hosted.element("popup")?.accessibilityFrame, "\(testCase.name) \(category): save popup")
            #expect(abs(confirm.midX - testCase.contentMidX) <= 2,
                    "\(testCase.name) \(category) confirm midX \(confirm.midX) != \(testCase.contentMidX)")
            #expect(confirm.minX >= testCase.contentMinX - 1 && confirm.maxX <= testCase.contentMaxX + 1,
                    "\(testCase.name) \(category) confirm \(confirm) outside column")
        }
    }

    @Test func simultaneousWindowsKeepIndependentWidthsAndScrollOffsets() async throws {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan])
        let weather = f.weather
        let holderA = DynamicHost(model: f.shell, content: { weather.content($0) }, insets: InsetCase.duoClosed.insets)
        let holderB = DynamicHost(model: f.shell, content: { weather.content($0) }, insets: InsetCase.duoOpen.insets)
        let hostedA = try HostedView(DynamicHostView(state: holderA), size: InsetCase.duoClosed.size)
        defer { hostedA.close() }
        let hostedB = try HostedView(DynamicHostView(state: holderB), size: InsetCase.duoOpen.size)
        defer { hostedB.close() }

        weather.handle(.launch)
        try #require(await HostedShellTests.AirLiveTests.wait(10) { weather.scope?.currentWeather != nil },
                     "two-window initial weather")
        #expect(await HostedShellTests.AirLiveTests.wait(5) {
            guard let a = HostedView.horizontalChart(in: hostedA.host.view), let b = HostedView.horizontalChart(in: hostedB.host.view) else {
                return false
            }
            return abs(a.bounds.width - 386) <= 1 && abs(b.bounds.width - 871) <= 1
        }, "both windows size their charts independently")

        let place = try #require(weather.scope?.chartPlace)
        let units = WeatherScreens.units(try #require(f.holder.state?.units))
        let h386 = try #require(HourlyChart.build(place: place, metrics: ChartMetrics(bodyWidth: 386, bodyHeight: 678),
                                                  texts: weather.texts, precipUnit: units.precipitation ?? "",
                                                  windUnit: units.windSpeed ?? "", hourLabelWidth: CssText.hourLabelWidth))
        let h871 = try #require(HourlyChart.build(place: place, metrics: ChartMetrics(bodyWidth: 871, bodyHeight: 669),
                                                  texts: weather.texts, precipUnit: units.precipitation ?? "",
                                                  windUnit: units.windSpeed ?? "", hourLabelWidth: CssText.hourLabelWidth))
        let scrollA = try #require(HostedView.horizontalChart(in: hostedA.host.view))
        let scrollB = try #require(HostedView.horizontalChart(in: hostedB.host.view))
        #expect(abs(scrollA.contentSize.width - h386.width) <= 2, "window A chart width \(scrollA.contentSize.width) != \(h386.width)")
        #expect(abs(scrollB.contentSize.width - h871.width) <= 2, "window B chart width \(scrollB.contentSize.width) != \(h871.width)")

        // Scroll Window A away from today, then resize Window B: Window A must keep its width and scroll position.
        try await Task.sleep(for: .milliseconds(300))
        let endA = scrollA.contentSize.width - scrollA.bounds.width
        scrollA.setContentOffset(CGPoint(x: endA, y: 0), animated: false)
        try await Task.sleep(for: .milliseconds(200))
        let requestsBefore = f.server.requests.count

        holderB.insets = ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 60, trailing: 80)
        let h811 = try #require(HourlyChart.build(place: place, metrics: ChartMetrics(bodyWidth: 811, bodyHeight: 669),
                                                  texts: weather.texts, precipUnit: units.precipitation ?? "",
                                                  windUnit: units.windSpeed ?? "", hourLabelWidth: CssText.hourLabelWidth))
        #expect(await HostedShellTests.AirLiveTests.wait(5) {
            guard let a = HostedView.horizontalChart(in: hostedA.host.view), let b = HostedView.horizontalChart(in: hostedB.host.view) else {
                return false
            }
            return abs(b.bounds.width - 811) <= 1 && abs(b.contentSize.width - h811.width) <= 2 && abs(a.bounds.width - 386) <= 1
        }, "resizing Window B updates only Window B")
        let currentScrollA = try #require(HostedView.horizontalChart(in: hostedA.host.view))
        #expect(abs(currentScrollA.contentOffset.x - endA) <= 1, "Window A keeps scroll \(currentScrollA.contentOffset.x) vs \(endA)")
        #expect(f.server.requests.count == requestsBefore, "no network reload on multi-window resize")

        // Switch both windows to Air (S05): Window A stays inside [0, 386] while Window B spans [60, 871].
        f.shell.select(.air)
        try #require(await HostedShellTests.AirLiveTests.wait(10) {
            weather.airScope != nil && hostedA.element("air-header") != nil && hostedB.element("air-header") != nil
        })
        try await hostedA.settle()
        try await hostedB.settle()
        try Self.assertInsideColumn(hostedA, ids: ["air-header", "air-gauge", "air-previous", "air-next"],
                                    in: .duoClosed, context: "Two-window A S05")
        let airGaugeB = try #require(hostedB.element("air-gauge")?.accessibilityFrame)
        #expect(airGaugeB.width > 500, "Window B air gauge expands beyond Window A (\(airGaugeB.width))")
    }

    @Test func simultaneousWindowsKeepVisitHistoryConsistentAcrossSizes() async throws {
        let londonRaw = try References.data("places-vc-london.input.json")
        var londonNoSourceObj = try JSONSerialization.jsonObject(with: londonRaw) as? [String: Any] ?? [:]
        londonNoSourceObj.removeValue(forKey: "pubDate")
        londonNoSourceObj["name"] = "런던2"
        londonNoSourceObj["address"] = "영국 런던 2"
        let londonNoSourceData = try JSONSerialization.data(withJSONObject: londonNoSourceObj)

        let seoulRaw = try References.data("places-kma-seoul.input.json")
        var seoulNoAirObj = try JSONSerialization.jsonObject(with: seoulRaw) as? [String: Any] ?? [:]
        seoulNoAirObj.removeValue(forKey: "airInfoList")
        if var current = seoulNoAirObj["current"] as? [String: Any] {
            current.removeValue(forKey: "arpltn")
            seoulNoAirObj["current"] = current
        }
        seoulNoAirObj["name"] = "연동"
        seoulNoAirObj["address"] = "대한민국 제주특별자치도 제주시 연동"
        let seoulNoAirData = try JSONSerialization.data(withJSONObject: seoulNoAirObj)
        let geocodeData = try References.data("places-geocode-seoul.input.json")

        let londonA = Place(currentPosition: false, disable: false, name: "런던", address: "영국 런던", country: "GB",
                            location: Location(lat: 51.51, long: -0.13))
        let londonB = Place(currentPosition: false, disable: false, name: "런던2", address: "영국 런던 2", country: "GB",
                            location: Location(lat: 51.52, long: -0.12))
        let seoulA = Place(currentPosition: false, disable: false, name: "회현동", address: "대한민국 서울특별시 중구 회현동", country: "KR",
                           location: Location(lat: 37.56, long: 126.98))
        let jejuNoAir = Place(currentPosition: false, disable: false, name: "연동", address: "대한민국 제주특별자치도 제주시 연동", country: "KR",
                              location: Location(lat: 33.5, long: 126.53))

        let holder = AppStateHolder(store: MemoryStore())
        holder.load(AppState(places: [.currentPositionPlaceholder, londonA, londonB, seoulA, jejuNoAir], placeIndex: 1,
                             units: .defaults(region: "KR"),
                             settings: Settings(startupPage: "0", refreshInterval: "0", theme: "light"),
                             push: PushState(type: "ios", fcmToken: "token-a", records: []),
                             cordovaExtras: JSONObject([("startVersion", 1)])))
        let shell = ShellModel(holder: holder, locale: ShellLocale(preferredLanguages: ["ko-KR"]), version: "test")
        let server = WeatherTabTests.Server { url in
            let path = url.path
            if path.hasPrefix("/geocode/v000903/coord/") { return .answer(0, geocodeData) }
            if path.contains("/51.51,") { return .answer(0, londonRaw) }
            if path.contains("/51.52,") { return .answer(0, londonNoSourceData) }
            if path.contains("/33.5,") { return .answer(0, seoulNoAirData) }
            return .answer(0, seoulRaw)
        }
        let repo = WeatherRepository(baseURL: "https://server.test.invalid", cacheDirectory: nil, http: server)
        let unsaved = UnsavedPlaces(holder: holder)
        let session = WeatherSession(repository: repo, holder: unsaved, acceptLanguage: { "ko-KR,ko;q=0.9" },
                                     location: TestLocation(system: .authorizedWhenInUse))
        let weather = WeatherScreens(session: session, shell: shell, screenSize: CGSize(width: 393, height: 852))
        weather.isUnsaved = { [unsaved] in unsaved.isSelected($0) }

        let holderA = DynamicHost(model: shell, content: { weather.content($0) }, insets: InsetCase.duoClosed.insets)
        let holderB = DynamicHost(model: shell, content: { weather.content($0) }, insets: InsetCase.duoOpen.insets)
        let hostedA = try HostedView(DynamicHostView(state: holderA), size: InsetCase.duoClosed.size)
        defer { hostedA.close() }
        let hostedB = try HostedView(DynamicHostView(state: holderB), size: InsetCase.duoOpen.size)
        defer { hostedB.close() }

        // 1. London with source ("VC"), then London without pubDate ("london-then-no-source" sequence).
        weather.handle(.launch)
        try #require(await HostedShellTests.AirLiveTests.wait(10) { weather.scope?.source == .string("VC") },
                     "initial VC source")
        #expect(await HostedShellTests.AirLiveTests.wait(5) {
            guard let a = HostedView.horizontalChart(in: hostedA.host.view), let b = HostedView.horizontalChart(in: hostedB.host.view) else {
                return false
            }
            return abs(a.bounds.width - 386) <= 1 && abs(b.bounds.width - 871) <= 1
        })

        session.next()
        try #require(await HostedShellTests.AirLiveTests.wait(10) {
            weather.scope?.address == .string("런던2")
                && hostedA.element("forecast-attribution") != nil
                && hostedB.element("forecast-attribution") != nil
        }, "both windows preserve Visual Crossing attribution after londonNoSource")
        try await hostedA.settle()
        try await hostedB.settle()

        let content386 = try #require(weather.pageContent(for: .forecast, size: CGSize(width: 386, height: 678)))
        let content871 = try #require(weather.pageContent(for: .forecast, size: CGSize(width: 871, height: 669)))
        #expect(content386.page.attribution == .visualCrossing)
        #expect(content871.page.attribution == .visualCrossing)
        #expect(content386.metrics.bodyWidth == 386)
        #expect(content871.metrics.bodyWidth == 871)

        // Resize Window B while on the second record: replayed scope must keep VC attribution and independent scroll/width.
        let scrollAInitial = try #require(HostedView.horizontalChart(in: hostedA.host.view))
        try await Task.sleep(for: .milliseconds(300))
        let endA = scrollAInitial.contentSize.width - scrollAInitial.bounds.width
        scrollAInitial.setContentOffset(CGPoint(x: endA, y: 0), animated: false)
        try await Task.sleep(for: .milliseconds(200))

        holderB.insets = ShellInsets(statusBar: 0, top: 0, bottom: 21, leading: 60, trailing: 80)
        #expect(await HostedShellTests.AirLiveTests.wait(5) {
            guard let a = HostedView.horizontalChart(in: hostedA.host.view), let b = HostedView.horizontalChart(in: hostedB.host.view) else {
                return false
            }
            return abs(b.bounds.width - 811) <= 1 && abs(a.bounds.width - 386) <= 1
                && hostedA.element("forecast-attribution") != nil
                && hostedB.element("forecast-attribution") != nil
        }, "Window B keeps attribution and width 811 after resize")
        let scrollAAfterResize = try #require(HostedView.horizontalChart(in: hostedA.host.view))
        #expect(abs(scrollAAfterResize.contentOffset.x - endA) <= 1, "Window A preserves scroll offset")
        let content811 = try #require(weather.pageContent(for: .forecast, size: CGSize(width: 811, height: 669)))
        #expect(content811.page.attribution == .visualCrossing)
        #expect(content811.metrics.bodyWidth == 811)

        // 2. Seoul with air, then Jeju without air ("seoul-then-no-air" sequence) across both simultaneous windows.
        session.next()
        try #require(await HostedShellTests.AirLiveTests.wait(10) { weather.scope?.address == .string("회현동") },
                     "advance to Seoul before opening Air tab")
        shell.select(.air)
        try #require(await HostedShellTests.AirLiveTests.wait(10) {
            weather.airScope?.forecastSource == .string("airkorea")
                && hostedA.element("air-header") != nil
                && hostedB.element("air-header") != nil
        }, "both windows open Seoul Air")
        let expectedGauge = try #require(weather.airContent(size: CGSize(width: 386, height: 678))?.page.gauge)
        let expectedMain = try #require(weather.airScope?.mainInfo)
        #expect(!expectedGauge.label.isEmpty && expectedGauge.color != "white")

        session.next()
        try #require(await HostedShellTests.AirLiveTests.wait(10) { weather.airScope?.address == .string("연동") },
                     "apply Jeju without airInfo onto Air visit")
        try await hostedA.settle()
        try await hostedB.settle()

        let air386 = try #require(weather.airContent(size: CGSize(width: 386, height: 678)))
        let air811 = try #require(weather.airContent(size: CGSize(width: 811, height: 669)))
        #expect(air386.page.title == "연동")
        #expect(air811.page.title == "연동")
        #expect(air386.page.gauge.label == expectedGauge.label)
        #expect(air811.page.gauge.label == expectedGauge.label)
        #expect(air386.page.gauge.color == expectedGauge.color)
        #expect(air811.page.gauge.color == expectedGauge.color)
        #expect(air386.page.main?.value == ForecastPage.collapse(Js.display(expectedMain)))
        #expect(air811.page.main?.value == ForecastPage.collapse(Js.display(expectedMain)))
        #expect(air386.page.info?.contains(where: { $0.action == .airForecastInfo("airkorea") }) == true)
        #expect(air811.page.info?.contains(where: { $0.action == .airForecastInfo("airkorea") }) == true)

        try Self.assertInsideColumn(hostedA, ids: ["air-header", "air-gauge"], in: .duoClosed, context: "Multi-window Air 386")
        let airGaugeB = try #require(hostedB.element("air-gauge")?.accessibilityFrame)
        #expect(airGaugeB.width > 500, "Window B air gauge expands beyond Window A (\(airGaugeB.width))")
        #expect(hostedA.element("air-info") != nil && hostedB.element("air-info") != nil, "both windows render preserved air-info")
    }

    @Test func subPointBoundaryAcross360AppliesExactWindowWidth() async throws {
        var seoul = try JSONSerialization.jsonObject(with: References.data("places-kma-seoul.input.json")) as? [String: Any] ?? [:]
        var airInfoList = seoul["airInfoList"] as? [[String: Any]] ?? []
        if var first = airInfoList.first,
           var pollutants = first["pollutants"] as? [String: Any],
           var aqi = pollutants["aqi"] as? [String: Any],
           let sample = (aqi["daily"] as? [[String: Any]])?.first {
            aqi["daily"] = (0..<6).map { i in
                var row = sample
                row["date"] = String(format: "2026-11-%02d", 8 + i)
                row["fromToday"] = i
                row["dayOfWeek"] = i % 7
                return row
            }
            pollutants["aqi"] = aqi
            first["pollutants"] = pollutants
            airInfoList[0] = first
            seoul["airInfoList"] = airInfoList
        }
        let seoulData = try JSONSerialization.data(withJSONObject: seoul)
        let geocodeData = try References.data("places-geocode-seoul.input.json")

        let narrowWidth = 359.0 + 2.0 / 3.0
        for initialWidth in [360.0, narrowWidth] {
            let holder = AppStateHolder(store: MemoryStore())
            holder.load(AppState(places: [.currentPositionPlaceholder, PlacesFixture.seoul], placeIndex: 1,
                                 units: .defaults(region: "KR"),
                                 settings: Settings(startupPage: "0", refreshInterval: "0", theme: "light"),
                                 push: PushState(type: "ios", fcmToken: "token-a", records: []),
                                 cordovaExtras: JSONObject([("startVersion", 1)])))
            let shell = ShellModel(holder: holder, locale: ShellLocale(preferredLanguages: ["ko-KR"]), version: "test")
            let server = WeatherTabTests.Server { url in
                if url.path.hasPrefix("/geocode/v000903/coord/") { return .answer(0, geocodeData) }
                return .answer(0, seoulData)
            }
            let repo = WeatherRepository(baseURL: "https://server.test.invalid", cacheDirectory: nil, http: server)
            let unsaved = UnsavedPlaces(holder: holder)
            let session = WeatherSession(repository: repo, holder: unsaved, acceptLanguage: { "ko-KR,ko;q=0.9" },
                                         location: TestLocation(system: .authorizedWhenInUse))
            let weather = WeatherScreens(session: session, shell: shell, screenSize: CGSize(width: initialWidth, height: 678))

            shell.select(.dailyforecast)
            weather.handle(.launch)
            try #require(await HostedShellTests.AirLiveTests.wait(10) {
                weather.scope?.type == .mid && weather.scope?.dailyAqiForecast != nil
            }, "daily AQI loaded at initial width \(initialWidth)")

            let daily360 = try #require(weather.pageContent(for: .dailyforecast, size: CGSize(width: 360, height: 678)))
            let dailyNarrow = try #require(weather.pageContent(for: .dailyforecast, size: CGSize(width: narrowWidth, height: 678)))
            #expect(daily360.page.dailyAqi?.cells?.count == 6, "360pt shows all 6 daily AQI rows (initial \(initialWidth))")
            #expect(dailyNarrow.page.dailyAqi?.cells?.count == 4, "359⅔pt caps daily AQI rows at 4 (initial \(initialWidth))")

            shell.select(.air)
            try #require(await HostedShellTests.AirLiveTests.wait(10) {
                weather.airScope?.dayForecast != nil
            }, "air daily forecast loaded at initial width \(initialWidth)")

            let air360 = try #require(weather.airContent(size: CGSize(width: 360, height: 678)))
            let airNarrow = try #require(weather.airContent(size: CGSize(width: narrowWidth, height: 678)))
            #expect(air360.page.daily?.count == 6, "360pt air shows all 6 daily rows (initial \(initialWidth))")
            #expect(airNarrow.page.daily?.count == 4, "359⅔pt air caps daily rows at 4 (initial \(initialWidth))")
        }
    }

    @Test func headerSwipeIgnoresSystemInsets() {
        #expect(HeaderSwipe.action(startX: 200, width: 386, translation: CGSize(width: -90, height: 5), predictedWidth: -120) == .next)
        #expect(HeaderSwipe.action(startX: 20, width: 386, translation: CGSize(width: 90, height: 5), predictedWidth: 120) == .previous)
        #expect(HeaderSwipe.action(startX: 400, width: 386, translation: CGSize(width: -90, height: 5), predictedWidth: -120) == nil)
        #expect(HeaderSwipe.action(startX: -4, width: 386, translation: CGSize(width: -90, height: 5), predictedWidth: -120) == nil)
        #expect(HeaderSwipe.action(startX: 200, width: 386, translation: CGSize(width: 10, height: 90), predictedWidth: -120) == nil)
    }

    @Test(arguments: [InsetCase.duoClosed, .duoOpen])
    func maxDynamicTypeWithPollenFitsInsideContentColumn(_ testCase: InsetCase) async throws {
        var seoul = try JSONSerialization.jsonObject(with: References.data("places-kma-seoul.input.json")) as? [String: Any] ?? [:]
        var midData = seoul["midData"] as? [String: Any] ?? [:]
        var dailyData = midData["dailyData"] as? [[String: Any]] ?? []
        if let idx = dailyData.firstIndex(where: { ($0["fromToday"] as? Int) == 0 }) {
            dailyData[idx]["pollenGrade"] = 2
            dailyData[idx]["pollenStr"] = "매우높음"
            dailyData[idx]["flowerPineGrade"] = 2
            dailyData[idx]["flowerPineStr"] = "높음"
        }
        midData["dailyData"] = dailyData
        seoul["midData"] = midData
        let seoulData = try JSONSerialization.data(withJSONObject: seoul)
        let geocodeData = try References.data("places-geocode-seoul.input.json")

        let holder = AppStateHolder(store: MemoryStore())
        holder.load(AppState(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan], placeIndex: 1,
                             units: .defaults(region: "KR"),
                             settings: Settings(startupPage: "0", refreshInterval: "0", theme: "light"),
                             push: PushState(type: "ios", fcmToken: "token-a", records: []),
                             cordovaExtras: JSONObject([("startVersion", 1)])))
        let shell = ShellModel(holder: holder, locale: ShellLocale(preferredLanguages: ["ko-KR"]), version: "test")
        shell.trackingStatus = .denied
        let server = WeatherTabTests.Server { url in
            if url.path.hasPrefix("/geocode/v000903/coord/") { return .answer(0, geocodeData) }
            return .answer(0, seoulData)
        }
        let repo = WeatherRepository(baseURL: "https://server.test.invalid", cacheDirectory: nil, http: server)
        let unsaved = UnsavedPlaces(holder: holder)
        let session = WeatherSession(repository: repo, holder: unsaved, acceptLanguage: { "ko-KR" },
                                     photos: { nil }, loadPhotos: {}, telemetry: { _, _ in },
                                     location: TestLocation(system: .authorizedWhenInUse))
        let weather = WeatherScreens(session: session, shell: shell, screenSize: CGSize(width: 393, height: 852))
        let host = GeometryReader { _ in
            ShellFrame(model: shell, insets: testCase.insets, content: { weather.content($0) })
                .frame(width: testCase.size.width, height: testCase.size.height)
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .environment(\.sizeCategory, .accessibilityExtraExtraExtraLarge)
        }
        .ignoresSafeArea()
        let hosted = try HostedView(host, size: testCase.size, dynamicType: .accessibility5)
        defer { hosted.close() }

        weather.handle(.launch)
        try #require(await HostedShellTests.AirLiveTests.wait(10) { weather.scope?.currentWeather != nil })

        func checkAllVisibleLeaves(_ context: String) {
            // Assert horizontal scroll viewports stay inside the content column, and skip only their descendants.
            var horizontalScrollViews = Set<ObjectIdentifier>()
            var horizontalScrollElements = Set<ObjectIdentifier>()
            func collectScrollDescendants(_ element: NSObject) {
                if let view = element as? UIView {
                    for sub in view.subviews {
                        if horizontalScrollElements.insert(ObjectIdentifier(sub)).inserted {
                            collectScrollDescendants(sub)
                        }
                    }
                }
                if let children = element.accessibilityElements as? [NSObject] {
                    for child in children {
                        if horizontalScrollElements.insert(ObjectIdentifier(child)).inserted {
                            collectScrollDescendants(child)
                        }
                    }
                } else {
                    let count = element.accessibilityElementCount()
                    if count != NSNotFound, count > 0 {
                        for i in 0..<count {
                            if let child = element.accessibilityElement(at: i) as? NSObject,
                               horizontalScrollElements.insert(ObjectIdentifier(child)).inserted {
                                collectScrollDescendants(child)
                            }
                        }
                    }
                }
            }
            func collectScrolls(_ view: UIView) {
                if let s = view as? UIScrollView, s.contentSize.width > s.bounds.width + 1 {
                    let frame = s.convert(s.bounds, to: hosted.window)
                    #expect(frame.minX >= testCase.contentMinX - 1,
                            "\(context) horizontal scroll minX \(frame.minX) < \(testCase.contentMinX)")
                    #expect(frame.maxX <= testCase.contentMaxX + 1,
                            "\(context) horizontal scroll maxX \(frame.maxX) > \(testCase.contentMaxX)")
                    horizontalScrollViews.insert(ObjectIdentifier(s))
                    collectScrollDescendants(s)
                    return
                }
                for sub in view.subviews { collectScrolls(sub) }
            }
            collectScrolls(hosted.host.view)

            let containerSelector = NSSelectorFromString("accessibilityContainer")
            func nextContainer(_ obj: NSObject) -> NSObject? {
                if let acc = obj as? UIAccessibilityElement {
                    return acc.accessibilityContainer as? NSObject
                }
                if obj.responds(to: containerSelector) {
                    return obj.perform(containerSelector)?.takeUnretainedValue() as? NSObject
                }
                return nil
            }
            func isInsideHorizontalScroll(_ element: NSObject) -> Bool {
                if horizontalScrollElements.contains(ObjectIdentifier(element)) { return true }
                if var view = (element as? UIView)?.superview {
                    for _ in 0..<32 {
                        if horizontalScrollViews.contains(ObjectIdentifier(view)) { return true }
                        guard let next = view.superview else { break }
                        view = next
                    }
                }
                var current = nextContainer(element)
                for _ in 0..<32 {
                    guard let obj = current else { break }
                    if horizontalScrollViews.contains(ObjectIdentifier(obj)) || horizontalScrollElements.contains(ObjectIdentifier(obj)) {
                        return true
                    }
                    current = nextContainer(obj)
                }
                return false
            }

            let ignoredContainers: Set<String> = [
                "shell-page-forecast", "shell-page-dailyforecast", "shell-page-air",
                "forecast-page-forecast", "forecast-page-dailyforecast", "air-page",
                "shell-bottom-menu", "forecast-chart", "air-chart"
            ]
            var checked = 0
            for el in hosted.elements() {
                let id = HostedView.identifier(el)
                if let id, ignoredContainers.contains(id) { continue }
                if id == nil, !el.isAccessibilityElement { continue }
                let label = el.accessibilityLabel ?? ""
                if label.contains("스크롤 막대") || label.contains("새로 고침") { continue }
                let frame = el.accessibilityFrame
                guard !frame.isEmpty, frame.width > 0, frame.height > 0 else { continue }
                // Closed SideMenu sits offscreen at -width with accessibilityHidden(true).
                if frame.minX <= -100 { continue }
                // Exclude items laid out horizontally inside a verified clipped horizontal UIScrollView viewport.
                if isInsideHorizontalScroll(el) { continue }
                checked += 1
                let name = id ?? (label.isEmpty ? String(describing: type(of: el)) : label)
                #expect(frame.minX >= testCase.contentMinX - 1,
                        "\(context) \(name) minX \(frame.minX) < \(testCase.contentMinX)")
                #expect(frame.maxX <= testCase.contentMaxX + 1,
                        "\(context) \(name) maxX \(frame.maxX) > \(testCase.contentMaxX)")
            }
            #expect(checked > 0, "\(context): checked elements")
        }

        // S03 Hourly at max Dynamic Type, top and bottom (with forecast-pollen).
        try await hosted.settle()
        checkAllVisibleLeaves("\(testCase.name) xxxL S03 top")
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: hosted.window.bounds)
        try await hosted.settle()
        try Self.assertInsideColumn(hosted, ids: ["forecast-pollen", "tracking-open-settings"],
                                    in: testCase, context: "\(testCase.name) xxxL S03 pollen")
        checkAllVisibleLeaves("\(testCase.name) xxxL S03 end")

        // S04 Daily at max Dynamic Type.
        try hosted.tap("shell-tab-dailyforecast")
        try #require(await HostedShellTests.AirLiveTests.wait(10) {
            shell.selected == .dailyforecast && weather.scope?.type == .mid && hosted.element("forecast-header") != nil
        })
        try await hosted.settle()
        checkAllVisibleLeaves("\(testCase.name) xxxL S04 top")
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: hosted.window.bounds)
        try await hosted.settle()
        checkAllVisibleLeaves("\(testCase.name) xxxL S04 end")

        // S05 Air at max Dynamic Type.
        try hosted.tap("shell-tab-air")
        try #require(await HostedShellTests.AirLiveTests.wait(10) {
            shell.selected == .air && weather.airScope != nil && hosted.element("air-header") != nil
        })
        try await hosted.settle()
        checkAllVisibleLeaves("\(testCase.name) xxxL S05 top")
        _ = BottomAreaFitTests.scrollToEnd(hosted, page: hosted.window.bounds)
        try await hosted.settle()
        try Self.assertInsideColumn(hosted, ids: ["air-info", "tracking-open-settings"],
                                    in: testCase, context: "\(testCase.name) xxxL S05 end")
        checkAllVisibleLeaves("\(testCase.name) xxxL S05 end")
    }

    @MainActor @Observable fileprivate final class DynamicHost {
        let model: ShellModel
        let content: (ShellTab) -> TodayWeather.TabContent?
        var insets: ShellInsets
        var region: CGRect?

        init(model: ShellModel, content: @escaping (ShellTab) -> TodayWeather.TabContent?, insets: ShellInsets) {
            self.model = model
            self.content = content
            self.insets = insets
        }
    }

    fileprivate struct DynamicHostView: View {
        let state: DynamicHost

        var body: some View {
            ShellFrame(model: state.model, insets: state.insets, content: state.content, injectedRegion: state.region)
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea()
        }
    }
}
}
