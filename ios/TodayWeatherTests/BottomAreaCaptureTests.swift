import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// Screenshots of the bottom area (#3261) for the PR and the main-tabs manual: the app's `Monetization` with real UMP,
/// the Google Mobile Ads SDK and Google's iOS adaptive banner demo unit, fixed Remote Config values in place of
/// Firebase (`tw_app_banner_enabled` true), and the app's pages over the captured Seoul,
/// Busan and London answers (`PlacesFixture`), in a window of the device's size and safe area. Each theme is captured
/// on the four tabs with the loaded test banner and without a banner, then each tab scrolled to its end with the
/// banner; Saved Places with the search field focused; the tabs in landscape at an accessibility text size; and the
/// tab labels' forms in English and German (#3395, `captureTabLabels`). At
/// each capture the test also prints `CAPTURE-SCREEN <name>` and, with `TEST_RUNNER_TW_CAPTURE_PAUSE=<seconds>`, holds
/// the screen that long, so a whole-screen capture from outside (`simctl io screenshot`, `devicectl`) shows the status
/// bar, the keyboard (drawn in another process) and the page behind the translucent menu, which a window render
/// (`drawHierarchy`) does not.
/// Run with `TEST_RUNNER_TW_BANNER_CAPTURE=1` on a device or simulator with network and a stored tracking answer, as
/// `BannerSwitchSmokeTests`. PNGs go to the test host's temporary directory (`bottom-area`) and to the test's
/// attachments.
extension HostedShellTests {
@MainActor
struct BottomAreaCaptureTests {
    nonisolated static let enabled = ProcessInfo.processInfo.environment["TW_BANNER_CAPTURE"] == "1"

    /// The shell as `RootView` draws it for a window: the window's banner from `Monetization`, read at each update.
    struct Root: View {
        let monetization: Monetization?
        let window: UUID
        let shell: ShellModel
        let content: (ShellTab) -> TodayWeather.TabContent?
        var probe: TabLabelProbe? = nil

        var body: some View {
            ShellView(model: shell, content: content, banner: monetization?.shellBanner(for: window))
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .environment(\.tabLabelProbe, probe)
        }
    }

    static func output() throws -> URL {
        let url = URL.temporaryDirectory.appending(path: "bottom-area")
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    static func capture(_ hosted: HostedView, _ name: String) throws {
        let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
            hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
        }
        let data = try #require(image.pngData())
        try data.write(to: try output().appending(path: "\(name).png"))
        Attachment.record(data, named: "\(name).png")
        print("CAPTURE \(name)")
        print("CAPTURE-SCREEN \(name)")
        let pause = Double(ProcessInfo.processInfo.environment["TW_CAPTURE_PAUSE"] ?? "") ?? 0
        if pause > 0 { Thread.sleep(forTimeInterval: pause) }
    }

    static func scrollToEnd(_ hosted: HostedView, page: CGRect) {
        for scroll in hosted.elements().compactMap({ $0 as? UIScrollView }) {
            let frame = scroll.convert(scroll.bounds, to: hosted.window)
            guard frame.height > 100, page.intersects(frame) else { continue }
            let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: end), animated: false)
        }
    }

    static let targets: [ShellTab: String] = BottomAreaFitTests.targets

    /// The fixture's places and pages in `theme`, with the app's ads (nil: no banner).
    static func fixture(theme: String) throws -> PlacesFixture {
        let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan, PlacesFixture.london])
        f.holder.change { $0.settings.theme = theme }
        return f
    }

    static func monetization(for shell: ShellModel, window: UUID) -> Monetization {
        let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(), trafficType: "development",
                                       region: "KR")
        let monetization = Monetization(analytics: analytics, settings: BannerSwitchSmokeTests.settings, openURL: { _ in })
        monetization.configSource = {
            BannerSwitchSmokeTests.FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0",
                                                "tw_app_banner_enabled": "true"])
        }
        monetization.attach(shell)
        monetization.bannerWindowAppeared(window)
        monetization.uiStarted()
        return monetization
    }

    static func show(_ tab: ShellTab, _ f: PlacesFixture, _ hosted: HostedView) async throws {
        try hosted.tap("shell-tab-\(tab.rawValue)")
        let target = try #require(targets[tab])
        try #require(await HostedShellTests.AirLiveTests.wait(10) { f.shell.selected == tab && hosted.element(target) != nil })
        await f.settle()
        try await hosted.settle(800)
    }

    static var screen: CGSize {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.screen.bounds.size ?? CGSize(width: 393, height: 852)
    }

    @Test(.enabled(if: enabled), arguments: ["light", "dark"])
    func captureTheFourTabs(theme: String) async throws {
        let device = UIDevice.current.userInterfaceIdiom == .phone ? (Self.screen.height <= 700 ? "se" : "phone")
            : (Self.screen.width > Self.screen.height ? "pad-landscape" : "pad-portrait")
        // With the loaded test banner.
        do {
            let f = try Self.fixture(theme: theme)
            let window = UUID()
            let monetization = Self.monetization(for: f.shell, window: window)
            let places = f.places, weather = f.weather
            let content: (ShellTab) -> TodayWeather.TabContent? = { tab in tab == .search ? places.content(tab) : weather.content(tab) }
            let hosted = try HostedView(Root(monetization: monetization, window: window, shell: f.shell, content: content), size: Self.screen)
            defer { hosted.close() }
            hosted.window.makeKey()
            for _ in 0..<900 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
            #expect(monetization.bannerShown && monetization.banner?.view != nil, "a Google test banner loaded and shows")
            for tab in [ShellTab.search, .forecast, .dailyforecast, .air] {
                try await Self.show(tab, f, hosted)
                #expect(hosted.element("admob-banner") != nil, "\(tab): the banner in its strip")
                try Self.capture(hosted, "\(device)-\(theme)-\(tab.rawValue)-banner")
            }
            for tab in [ShellTab.search, .forecast, .dailyforecast, .air] {
                try await Self.show(tab, f, hosted)
                Self.scrollToEnd(hosted, page: try BannerLayoutTests.frame(hosted, "shell-page-\(tab.rawValue)"))
                try await hosted.settle(800)
                try Self.capture(hosted, "\(device)-\(theme)-\(tab.rawValue)-banner-end")
            }
            if theme == "light" {
                // Saved Places with the search field focused: the keyboard hides the banner (BA-11).
                try await Self.show(.forecast, f, hosted)
                // The weather header's search button: Saved Places in search mode with the input focused.
                f.places.openSearch(from: .forecast)
                try await hosted.settle(2500)
                print("CAPTURE-KEYBOARD \(device) strip=\(hosted.element("shell-banner-strip") != nil)")
                try Self.capture(hosted, "\(device)-\(theme)-search-keyboard")
                f.places.modeTapped()
                try await hosted.settle(500)
            }
        }
        // Without a banner.
        do {
            let f = try Self.fixture(theme: theme)
            let places = f.places, weather = f.weather
            let content: (ShellTab) -> TodayWeather.TabContent? = { tab in tab == .search ? places.content(tab) : weather.content(tab) }
            let hosted = try HostedView(Root(monetization: nil, window: UUID(), shell: f.shell, content: content), size: Self.screen)
            defer { hosted.close() }
            for tab in [ShellTab.search, .forecast, .dailyforecast, .air] {
                try await Self.show(tab, f, hosted)
                #expect(hosted.element("shell-banner-strip") == nil)
                try Self.capture(hosted, "\(device)-\(theme)-\(tab.rawValue)-nobanner")
            }
        }
    }

    /// An iPad window of Split View's width (a third of the landscape screen, 320 pt, and a half, 678 pt; in portrait
    /// the third and the 507 pt half), Hourly with the test banner: under the menu's 600 pt the banner keeps the narrower
    /// menu's width, over it the menu and the banner stay centered at 600 pt (BA-2, CODEX-3269-16). The window lies at
    /// the screen's left edge; its render is the capture.
    @Test(.enabled(if: enabled)) func captureIPadSplitViewWidths() async throws {
        guard UIDevice.current.userInterfaceIdiom == .pad else { return }
        let landscape = Self.screen.width > Self.screen.height
        let widths: [CGFloat] = landscape ? [320, 678] : [320, 507]
        for width in widths {
            let f = try Self.fixture(theme: "light")
            let window = UUID()
            let monetization = Self.monetization(for: f.shell, window: window)
            let places = f.places, weather = f.weather
            let content: (ShellTab) -> TodayWeather.TabContent? = { tab in tab == .search ? places.content(tab) : weather.content(tab) }
            let hosted = try HostedView(Root(monetization: monetization, window: window, shell: f.shell, content: content),
                                        size: CGSize(width: width, height: Self.screen.height))
            defer { hosted.close() }
            hosted.window.makeKey()
            for _ in 0..<900 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
            #expect(monetization.bannerShown, "\(width): a Google test banner loaded and shows")
            // Saved Places first, as the four-tab capture does: its visit loads the places' weather.
            try await Self.show(.search, f, hosted)
            try await Self.show(.forecast, f, hosted)
            let ad = try BannerLayoutTests.frame(hosted, "admob-banner")
            let menu = try BannerLayoutTests.menuSurface(hosted)
            #expect(abs(ad.minX - menu.minX) < 1 && abs(ad.maxX - menu.maxX) < 1, "\(width): the banner \(ad) at the menu \(menu)")
            print("CAPTURE-SPLIT \(width) ad \(ad) menu \(menu)")
            try Self.capture(hosted, "pad-\(landscape ? "landscape" : "portrait")-split-\(Int(width))-light-forecast-banner")
        }
    }

    /// #3395: the tab menu's label form with Google's demo banner, Hourly selected, in English and German at the default
    /// text size and at accessibility2, and German at accessibility5 (the glyphs only), each in a window of the screen's
    /// size. Before each capture it prints `CAPTURE-FORM` with the form actually drawn on the captured menu
    /// (`TabLabelProbe.measures.form`), `TabLabelMetrics.form` at every text size from large to accessibility5 for the
    /// window, and the tabs' accessibility labels.
    @Test(.enabled(if: enabled), arguments: ["en-US", "de-DE"])
    func captureTabLabels(_ language: String) async throws {
        let device = UIDevice.current.userInterfaceIdiom == .phone ? (Self.screen.height <= 700 ? "se" : "phone") : "pad"
        var sizes: [(String, DynamicTypeSize)] = [("large", .large), ("accessibility2", .accessibility2)]
        if language == "de-DE" { sizes.append(("accessibility5", .accessibility5)) }
        for (name, size) in sizes {
            let f = try PlacesFixture(places: [.currentPositionPlaceholder, PlacesFixture.seoul, PlacesFixture.busan, PlacesFixture.london],
                                      languages: [language])
            let window = UUID()
            let monetization = Self.monetization(for: f.shell, window: window)
            let places = f.places, weather = f.weather
            let content: (ShellTab) -> TodayWeather.TabContent? = { tab in tab == .search ? places.content(tab) : weather.content(tab) }
            let probe = TabLabelProbe()
            let hosted = try HostedView(Root(monetization: monetization, window: window, shell: f.shell, content: content, probe: probe),
                                        size: Self.screen, dynamicType: size)
            defer { hosted.close() }
            hosted.window.makeKey()
            for _ in 0..<900 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
            #expect(monetization.bannerShown, "\(language) \(name): a Google test banner loaded and shows")
            // Saved Places first: its visit loads the places' weather.
            try await Self.show(.search, f, hosted)
            try await Self.show(.forecast, f, hosted)
            try await hosted.settle(1500)
            let catalog = Catalog(code: f.shell.locale.catalog)
            let visibleTabs = f.shell.capabilities.visibleTabs
            let forms = DynamicTypeSize.allCases.filter { $0 >= .large }.map { type in
                let form = TabLabelMetrics.form(catalog: catalog, textSize: CordovaChromeTextSize.chrome(type), bold: false,
                                                placement: TabLabelsTests.placement(Self.screen, hosted),
                                                scale: hosted.window.traitCollection.displayScale,
                                                tabs: visibleTabs)
                return "\(type)=\(form.rawValue)"
            }
            let labels = visibleTabs.compactMap { hosted.element("shell-tab-\($0.rawValue)")?.accessibilityLabel }
            let drawn = probe.measures.form?.rawValue ?? "nil"
            print("CAPTURE-FORM \(device) \(language) \(name) banner=\(hosted.element("admob-banner") != nil) drawn=\(drawn) forms=\(forms) labels=\(labels)")
            try Self.capture(hosted, "\(device)-\(language)-\(name)-hourly")
        }
    }

    /// Landscape at an accessibility text size (BA-7: the banner is omitted, the menu grows): the scene turns to
    /// landscape when the system allows it, else the window takes the landscape size.
    @Test(.enabled(if: enabled)) func captureLandscapeAtALargeTextSize() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight)) { error in
            print("CAPTURE landscape request failed: \(error)")
        }
        try await Task.sleep(for: .seconds(2))
        let screen = scene.screen.bounds.size
        let size = screen.width > screen.height ? screen : CGSize(width: screen.height, height: screen.width)
        print("CAPTURE landscape screen \(screen) window \(size)")
        defer { scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) { _ in } }
        let f = try Self.fixture(theme: "light")
        let window = UUID()
        let monetization = Self.monetization(for: f.shell, window: window)
        let places = f.places, weather = f.weather
        let content: (ShellTab) -> TodayWeather.TabContent? = { tab in tab == .search ? places.content(tab) : weather.content(tab) }
        let hosted = try HostedView(Root(monetization: monetization, window: window, shell: f.shell, content: content), size: size,
                                    dynamicType: .accessibility3)
        defer { hosted.close() }
        try await Task.sleep(for: .seconds(10))
        for tab in [ShellTab.search, .forecast, .dailyforecast, .air] {
            try await Self.show(tab, f, hosted)
            #expect(hosted.element("shell-banner-strip") == nil, "\(tab): BA-7 omits the banner in landscape")
            try Self.capture(hosted, "landscape-ax3-\(tab.rawValue)")
            Self.scrollToEnd(hosted, page: try BannerLayoutTests.frame(hosted, "shell-page-\(tab.rawValue)"))
            try await hosted.settle(800)
            try Self.capture(hosted, "landscape-ax3-\(tab.rawValue)-end")
        }
    }
}
}
