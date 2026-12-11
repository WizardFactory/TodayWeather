import GoogleMobileAds
import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// The anchored banner switched through Remote Config (#3211), with the app's own `Monetization`: real UMP, the Google
/// Mobile Ads SDK and Google's iOS demo banner, and fixed Remote Config values in place of Firebase. Since #3263 (iOS
/// 2.2.0) the banner and App Open are the only formats: the retired `tw_native_enabled`, `tw_interstitial_enabled` and
/// `tw_interstitial_chance` are served "true", "true" and "100" here and must change nothing.
/// Run with `TEST_RUNNER_TW_BANNER_CAPTURE=1` on a simulator with network and the tracking answer already stored (the
/// IDFA explainer would wait for an answer); `tools/ads/run-tab-switch-check.sh` runs it with the SDK's log.
/// Screenshots go to the test host's temporary directory (`banner-switches`) and to the test's attachments.
extension HostedShellTests {
    @MainActor struct BannerSwitchSmokeTests {
        /// Remote Config answering with fixed values at once.
        final class FixedConfig: BannerConfigSource {
            let fixed: [String: String]
            init(_ fixed: [String: String]) { self.fixed = fixed }
            func setDefaults(_ defaults: [String: String], done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func setSettings(fetchTimeoutSeconds: Double, minimumFetchIntervalSeconds: Double,
                             done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func loadActivated(done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func fetchAndActivate(done: @escaping @MainActor (Bool) -> Void) { done(true) }
            func observeFormatUpdates(_ notify: @escaping @MainActor (Set<String>) -> Void) {}
            func activateUpdate(done: @escaping @MainActor (Bool) -> Void) { done(false) }
            func values() -> [String: String] { fixed }
        }

        static let settings = AdsSettings(bannerUnit: AdsSettings.testBannerUnit, releaseAds: false)

        /// The keys builds before 2.2.0 read, at values that would show both retired formats there.
        static let retiredKeys = ["tw_native_enabled": "true", "tw_interstitial_enabled": "true", "tw_interstitial_chance": "100"]

        nonisolated static let enabled = ProcessInfo.processInfo.environment["TW_BANNER_CAPTURE"] == "1"

        static func output() throws -> URL {
            let url = URL.temporaryDirectory.appending(path: "banner-switches")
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
            print("BANNER-CAPTURE \(name)")
        }

        /// `banner`: the banner shows above the menu. `banner-off`: `tw_app_banner_enabled` false, no request and no strip.
        /// `off`: `tw_banner_enabled` false stops every format although the banner's switch is on.
        @Test(.enabled(if: enabled), arguments: ["banner", "banner-off", "off"])
        func theSwitchesSelectTheFormat(_ mode: String) async throws {
            let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(), trafficType: "development",
                                           region: "KR")
            let monetization = Monetization(analytics: analytics, settings: Self.settings, openURL: { _ in })
            monetization.configSource = {
                FixedConfig(["tw_banner_enabled": mode == "off" ? "false" : "true", "tw_banner_delay_seconds": "0",
                             "tw_app_banner_enabled": mode == "banner-off" ? "false" : "true"].merging(Self.retiredKeys) { $1 })
            }
            let shell = ShellFixture.shell()
            shell.select(.forecast)
            monetization.attach(shell)
            // The window the banner shows in, as `RootView` registers it.
            let window = UUID()
            monetization.bannerWindowAppeared(window)
            monetization.uiStarted()
            let content = try WeatherScreenshotTests.content("kma-seoul-hourly")
            let tab = TabContent(title: content.page.title, page: AnyView(WeatherPageView(content: content, theme: .light)))
            let size = CGSize(width: 393, height: 852)
            // #3261: the banner is requested only for the strip a window's shell reserved (BA-3).
            let hosted = try HostedView(BannerHostView(monetization: monetization, window: window, shell: shell, tab: tab), size: size)
            defer { hosted.close() }
            // UMP's update, the SDK start and a test banner's load.
            if mode == "banner" {
                for _ in 0..<300 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
            } else {
                try await Task.sleep(for: .seconds(10))
            }
            try await hosted.settle(500)
            let slot = hosted.element("admob-banner")
            switch mode {
            case "banner":
                #expect(monetization.bannerShown && monetization.banner?.view != nil, "a Google test banner loaded and shows")
                let frame = try #require(slot).accessibilityFrame
                let menu = try BannerLayoutTests.menuSurface(hosted)
                #expect(frame.maxY <= menu.minY - BottomArea.gap + 0.5, "directly above the menu, past the 4 pt gap: \(frame) \(menu)")
                #expect(abs(frame.midX - menu.midX) < 1, "centered on the menu: \(frame) \(menu)")
            case "banner-off":
                #expect(!monetization.bannerShown && monetization.banner?.view == nil, "no banner request")
                #expect(slot == nil, "no reserved strip")
            default:
                #expect(!monetization.bannerShown && monetization.banner?.view == nil, "tw_banner_enabled false: no format loads")
                #expect(slot == nil)
            }
            try Self.capture(hosted, mode)
            if mode == "banner" {
                // CODEX-3211-7: without a window the banner is destroyed and not requested; a window brings it back.
                monetization.bannerWindowDisappeared(window)
                #expect(!monetization.bannerShown && monetization.banner?.view == nil)
                monetization.bannerWindowAppeared(window)
                for _ in 0..<300 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
                #expect(monetization.bannerShown, "a returning window loads a new banner")
            }
            print("BANNER-CAPTURE \(mode) shown=\(monetization.bannerShown) \(try Self.output().path)")
        }

        /// #3263 completion criterion 1: the app's pages with Google's demo banner, Hourly and Daily switched by the tab
        /// bar twelve times, each time after scrolling past the chart to the page's end. Every tap opens its tab at once
        /// (no full-screen ad, nothing presented over the shell) and the pages hold no ad slot; the only format the app
        /// requests is the banner. `tools/ads/run-tab-switch-check.sh` streams the app's and the SDK's log meanwhile and
        /// counts the requests by format. Captures `hourly-banner` and `daily-direct` for the forecast-ads manual.
        @Test(.enabled(if: enabled)) func hourlyDailySwitchesRequestOnlyTheBanner() async throws {
            let f = try BottomAreaCaptureTests.fixture(theme: "light")
            let window = UUID()
            let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(), trafficType: "development",
                                           region: "KR")
            let monetization = Monetization(analytics: analytics, settings: Self.settings, openURL: { _ in })
            monetization.configSource = {
                FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0", "tw_app_banner_enabled": "true"]
                    .merging(Self.retiredKeys) { $1 })
            }
            monetization.attach(f.shell)
            monetization.bannerWindowAppeared(window)
            monetization.uiStarted()
            let places = f.places, weather = f.weather
            let content: (ShellTab) -> TodayWeather.TabContent? = { tab in tab == .search ? places.content(tab) : weather.content(tab) }
            let hosted = try HostedView(BottomAreaCaptureTests.Root(monetization: monetization, window: window, shell: f.shell,
                                                                    content: content),
                                        size: BottomAreaCaptureTests.screen)
            defer { hosted.close() }
            hosted.window.makeKey()
            print("TAB-SWITCH start")
            // Saved Places first, as the bottom-area captures do: its visit loads the places' weather.
            try await BottomAreaCaptureTests.show(.search, f, hosted)
            try await BottomAreaCaptureTests.show(.forecast, f, hosted)
            for _ in 0..<900 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
            #expect(monetization.bannerShown && monetization.banner?.view != nil, "a Google test banner loaded and shows")
            try await hosted.settle(800)
            try Self.capture(hosted, "hourly-banner")
            var tab = ShellTab.forecast
            for n in 1...12 {
                BottomAreaCaptureTests.scrollToEnd(hosted, page: try BannerLayoutTests.frame(hosted, "shell-page-\(tab.rawValue)"))
                try await hosted.settle(600)
                let next: ShellTab = tab == .forecast ? .dailyforecast : .forecast
                let revision = f.shell.selectionRevision
                try hosted.tap("shell-tab-\(next.rawValue)")
                #expect(f.shell.selected == next && f.shell.selectionRevision == revision + 1, "switch \(n): the tap opened \(next) at once")
                try await hosted.settle(1500)
                #expect(hosted.window.rootViewController?.presentedViewController == nil, "switch \(n): nothing covers the shell")
                #expect(f.shell.selected == next, "switch \(n): still on \(next)")
                print("TAB-SWITCH \(n) \(tab.rawValue) -> \(next.rawValue) banner=\(monetization.bannerShown)")
                tab = next
                if n == 1 {
                    await f.settle()
                    try await hosted.settle(800)
                    try Self.capture(hosted, "daily-direct")
                }
            }
            #expect(monetization.bannerShown, "the banner stays above the menu")
            print("TAB-SWITCH end banner=\(monetization.bannerShown)")
        }
    }

    /// CODEX-3211-3, BA-9: one banner view, so only the first open window hosts it (its strip decides the banner's
    /// width); another owner gets a new banner.
    @MainActor struct BannerWindowTests {
        @Test func theFirstOpenWindowShowsTheBanner() async throws {
            let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(),
                                           trafficType: "development", region: "KR")
            let banner = AppOpenWiringTests.FixtureBanner()
            let monetization = Monetization(analytics: analytics, settings: AppOpenWiringTests.settings, openURL: { _ in },
                                            platform: { AppOpenWiringTests.ReadyPlatform() }, bannerAdapter: { banner })
            monetization.configSource = {
                BannerSwitchSmokeTests.FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0",
                                                    "tw_app_banner_enabled": "true", "tw_native_enabled": "false",
                                                    "tw_interstitial_enabled": "false"])
            }
            let shell = ShellFixture.shell()
            monetization.attach(shell)
            let first = UUID(), second = UUID()
            monetization.bannerWindowAppeared(first)
            monetization.bannerWindowAppeared(second)
            monetization.uiStarted()
            #expect(monetization.showsBanner(in: first) && !monetization.showsBanner(in: second))
            #expect(monetization.shellBanner(for: first) != nil && monetization.shellBanner(for: second) == nil,
                    "only the owner's shell gets a strip")
            let owner = try #require(monetization.shellBanner(for: first))
            let a = Strip(width: 400, height: 56), b = Strip(width: 700, height: 90)
            owner.place(a, a, false)
            for _ in 0..<50 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(20)) }
            #expect(banner.widths == [400] && monetization.bannerShown)
            monetization.bannerWindowDisappeared(first)
            #expect(monetization.showsBanner(in: second) && !monetization.bannerShown, "the new owner starts without a strip")
            let next = try #require(monetization.shellBanner(for: second))
            #expect(next.wanted)
            try await Task.sleep(for: .milliseconds(Int(TwAds.spacingMs) + 100))
            next.place(b, b, false)
            #expect(banner.widths == [400, 700], "a new banner at the new owner's strip width")
            // CODEX-3269-3: the former owner's report, coming after the new owner's, changes nothing.
            owner.place(a, a, false)
            try await Task.sleep(for: .milliseconds(Int(TwAds.spacingMs) + 100))
            #expect(banner.widths == [400, 700], "the stale window's strip is not requested")
            #expect(monetization.bannerShown, "the new owner's banner still shows")
            owner.place(nil, nil, true)
            #expect(monetization.bannerShown, "nor can the stale window hide it")
        }

        /// CODEX-3269-3: A owns, B takes over, then A returns to the front: A's old report (an earlier generation)
        /// cannot overwrite B's, and A's new report counts once it owns the banner again.
        @Test func aStaleOwnerCannotOverwriteTheNewOwner() async throws {
            let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(),
                                           trafficType: "development", region: "KR")
            let banner = AppOpenWiringTests.FixtureBanner()
            let monetization = Monetization(analytics: analytics, settings: AppOpenWiringTests.settings, openURL: { _ in },
                                            platform: { AppOpenWiringTests.ReadyPlatform() }, bannerAdapter: { banner })
            monetization.configSource = {
                BannerSwitchSmokeTests.FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0",
                                                    "tw_app_banner_enabled": "true", "tw_native_enabled": "false",
                                                    "tw_interstitial_enabled": "false"])
            }
            let shell = ShellFixture.shell()
            monetization.attach(shell)
            let first = UUID(), second = UUID()
            monetization.bannerWindowAppeared(first)
            monetization.uiStarted()
            let old = try #require(monetization.shellBanner(for: first))
            monetization.bannerWindowDisappeared(first)
            monetization.bannerWindowAppeared(second)
            monetization.bannerWindowAppeared(first)
            #expect(monetization.showsBanner(in: second))
            let b = Strip(width: 700, height: 90), a = Strip(width: 400, height: 56)
            try #require(monetization.shellBanner(for: second)).place(b, b, false)
            old.place(a, a, false)
            #expect(banner.widths == [700], "only the owner's strip is requested")
            // B closes: A owns again, with a new generation. A's new callback shows the banner; A's old-generation
            // callback (same window) cannot hide it.
            monetization.bannerWindowDisappeared(second)
            #expect(monetization.showsBanner(in: first))
            let current = try #require(monetization.shellBanner(for: first))
            try await Task.sleep(for: .milliseconds(Int(TwAds.spacingMs) + 100))
            current.place(a, a, false)
            for _ in 0..<50 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(20)) }
            #expect(banner.widths == [700, 400] && monetization.bannerShown, "A's new callback shows the banner")
            old.place(nil, nil, true)
            #expect(monetization.bannerShown, "A's old-generation callback cannot hide it")
            withExtendedLifetime(shell) {}
        }
    }

    /// The production shell frame with the app's banner, as `RootView` gives it.
    struct BannerHostView: View {
        let monetization: Monetization
        let window: UUID
        let shell: ShellModel
        let tab: TodayWeather.TabContent
        var scene: String? = nil

        var body: some View {
            ShellFrame(model: shell, insets: BannerLayoutTests.insets, content: { _ in tab },
                       banner: monetization.shellBanner(for: window, scene: scene))
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea()
        }
    }
}
