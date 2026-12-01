import GoogleMobileAds
import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// The anchored banner and the native card switched through Remote Config (#3211), with the app's own `Monetization`:
/// real UMP, the Google Mobile Ads SDK and Google's iOS demo units, and fixed Remote Config values in place of Firebase.
/// Run with `TEST_RUNNER_TW_BANNER_CAPTURE=1` on a simulator with network and the tracking answer already stored (the
/// IDFA explainer would wait for an answer). Screenshots go to the test host's temporary directory (`banner-switches`).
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

        static let settings = AdsSettings(nativeUnit: AdsSettings.testNativeUnit, interstitialUnit: AdsSettings.testInterstitialUnit,
                                          bannerUnit: AdsSettings.testBannerUnit, releaseAds: false)

        @Test(.enabled(if: ProcessInfo.processInfo.environment["TW_BANNER_CAPTURE"] == "1"),
              arguments: ["banner", "native", "off"])
        func theSwitchesSelectTheFormat(_ mode: String) async throws {
            let output = URL.temporaryDirectory.appending(path: "banner-switches")
            try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
            let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(), trafficType: "development",
                                           region: "KR")
            let monetization = Monetization(analytics: analytics, settings: Self.settings, openURL: { _ in })
            monetization.configSource = {
                FixedConfig(["tw_banner_enabled": mode == "off" ? "false" : "true", "tw_banner_delay_seconds": "0",
                             "tw_app_banner_enabled": mode == "native" ? "false" : "true",
                             "tw_native_enabled": mode == "banner" ? "false" : "true",
                             // All off: every format switch stays on, so only tw_banner_enabled can stop them.
                             "tw_interstitial_enabled": mode == "banner" ? "false" : "true"])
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
            let early = mode == "banner"
                ? try HostedView(BannerHostView(monetization: monetization, window: window, shell: shell, tab: tab, inventory: nil),
                                 size: size)
                : nil
            // UMP's update, the SDK start and a test banner's load.
            for _ in 0..<300 where !(mode == "banner" ? monetization.bannerShown : monetization.nativeAds?.enabled == true) {
                try await Task.sleep(for: .milliseconds(200))
            }
            if mode == "off" { try await Task.sleep(for: .seconds(10)) }
            // The native card: Google's iOS native demo unit, else (no fill, as seen for #3059) the layout fixture.
            var inventory: (any ForecastNativeInventory)? = monetization.nativeAds
            if mode == "native" {
                for _ in 0..<100 where monetization.nativeAds?.hasFreshCreative != true {
                    try await Task.sleep(for: .milliseconds(200))
                }
                if monetization.nativeAds?.hasFreshCreative != true { inventory = NativeAdScreenTests.LayoutInventory() }
                print("BANNER-CAPTURE native creative \(monetization.nativeAds?.hasFreshCreative == true ? "sdk" : "fixture")")
            }
            let hosted = try early ?? HostedView(BannerHostView(monetization: monetization, window: window, shell: shell, tab: tab,
                                                                inventory: inventory), size: size)
            defer { hosted.close() }
            try await hosted.settle(500)
            if mode == "native" {
                let scroll = try #require(hosted.elements().compactMap { $0 as? UIScrollView }.first { candidate in
                    let frame = candidate.convert(candidate.bounds, to: hosted.window)
                    return frame.height > 300 && frame.contains(CGPoint(x: size.width / 2, y: size.height / 2))
                })
                func card() -> ForecastCreativeView? { hosted.elements().compactMap { $0 as? ForecastCreativeView }.first }
                for _ in 0..<35 where card() == nil {
                    let end: CGFloat = max(.zero, scroll.contentSize.height - scroll.bounds.height)
                    scroll.setContentOffset(CGPoint(x: 0, y: min(end, scroll.contentOffset.y + 140)), animated: false)
                    try await hosted.settle(100)
                }
                let creative = try #require(card(), "a native card in the hourly page")
                let rect = creative.convert(creative.bounds, to: hosted.window)
                let end: CGFloat = max(.zero, scroll.contentSize.height - scroll.bounds.height)
                scroll.setContentOffset(CGPoint(x: 0, y: max(0, min(end, scroll.contentOffset.y + rect.midY - size.height / 2))),
                                        animated: false)
                try await hosted.settle(300)
            }
            let slot = hosted.element("admob-banner")
            switch mode {
            case "banner":
                #expect(monetization.bannerShown && monetization.banner?.view != nil, "a Google test banner loaded and shows")
                #expect(monetization.nativeAds?.enabled == false, "tw_native_enabled false keeps native cards off")
                let frame = try #require(slot).accessibilityFrame
                let menu = try BannerLayoutTests.menuSurface(hosted)
                let insets = BannerLayoutTests.insets
                #expect(frame.minY >= menu.maxY + BottomArea.gap - 0.5, "below the menu, past the gap: \(frame) \(menu)")
                #expect(frame.maxY <= size.height - insets.bottom - BottomArea.stripBottom + 0.5, "above the home indicator: \(frame)")
            case "native":
                #expect(monetization.nativeAds?.enabled == true)
                #expect(monetization.interstitialEnabled, "the interstitial switch alone decides here")
                #expect(!monetization.bannerShown && monetization.banner?.view == nil, "no banner request")
                #expect(slot == nil, "no reserved strip")
            default:
                #expect(monetization.nativeAds?.enabled == false && !monetization.bannerShown && monetization.banner?.view == nil,
                        "tw_banner_enabled false: no format loads")
                #expect(!monetization.interstitialEnabled, "the interstitial switch is on, the all-ads gate keeps it off")
                #expect(slot == nil)
            }
            let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
                hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
            }
            try image.pngData()?.write(to: output.appending(path: "\(mode).png"))
            if mode == "banner" {
                // CODEX-3211-7: without a window the banner is destroyed and not requested; a window brings it back.
                monetization.bannerWindowDisappeared(window)
                #expect(!monetization.bannerShown && monetization.banner?.view == nil)
                monetization.bannerWindowAppeared(window)
                for _ in 0..<300 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
                #expect(monetization.bannerShown, "a returning window loads a new banner")
            }
            print("BANNER-CAPTURE \(mode) shown=\(monetization.bannerShown) native=\(monetization.nativeAds?.enabled == true) \(output.path)")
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

    /// The production shell frame with the app's banner and native inventory, as `RootView` gives them.
    private struct BannerHostView: View {
        let monetization: Monetization
        let window: UUID
        let shell: ShellModel
        let tab: TodayWeather.TabContent
        let inventory: (any ForecastNativeInventory)?

        var body: some View {
            ShellFrame(model: shell, insets: BannerLayoutTests.insets, content: { _ in tab },
                       banner: monetization.shellBanner(for: window))
                .environment(\.forecastNativeAds, inventory)
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .ignoresSafeArea()
        }
    }
}
