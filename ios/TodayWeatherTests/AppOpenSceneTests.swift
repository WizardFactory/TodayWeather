import Foundation
import GoogleMobileAds
import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// App Open over a real shell in a window of the test host's scene (#3260, spec "Presentation and return"):
///
/// - `aFixtureAdCoversTheShellAndReturnsToTheSameTabOnce` runs without network: the app's `ScenePresenter` presents a
///   full-screen view controller standing in for the SDK's ad over the hosted shell; its close returns to the same tab,
///   place and scroll position once, and the charge is on disk before the present call.
/// - `aGoogleDemoAdShowsOnEntryAndReturnsToTheSameTabOnce` drives the app's `Monetization` with real UMP, the Google
///   Mobile Ads SDK, Google's iOS App Open demo unit and fixed Remote Config values in place of Firebase (AC5). Run with
///   `TEST_RUNNER_TW_APP_OPEN_CAPTURE=1` on a simulator with network and the tracking answer stored (the IDFA explainer
///   would wait for an answer), as `BannerSwitchSmokeTests`.
extension HostedShellTests {
    @MainActor struct AppOpenSceneTests {
        /// The SDK's ad as the app's presenter sees it: a full-screen view controller and the SDK's callbacks.
        @MainActor final class FixtureAd: SceneAppOpenCreative {
            let controller = UIViewController()
            var events: (any AppOpenEvents)?
            var diskAtPresent: AllowanceDay??
            /// The SDK refuses to present it (`canPresent(from:)` throws): a presentation error.
            var failsToPresent = false
            /// The present calls that reached the ad, counted before a refusal: App Open took the entry and tried.
            private(set) var presentAttempts = 0

            init() {
                controller.view.backgroundColor = .black
                controller.modalPresentationStyle = .fullScreen
                controller.view.accessibilityIdentifier = "fixture-app-open"
            }

            func present(from root: UIViewController, events: any AppOpenEvents) throws {
                presentAttempts += 1
                if failsToPresent { throw CocoaError(.featureUnsupported) }
                self.events = events
                root.present(controller, animated: false) {
                    events.showed()
                    events.impression()
                }
            }

            /// The SDK's close button: the ad's view controller is dismissed, then the SDK reports the close
            /// (`adDidDismissFullScreenContent`, after the dismissal).
            func close() async {
                await withCheckedContinuation { done in
                    controller.dismiss(animated: false) { done.resume() }
                }
                events?.dismissed()
            }
        }

        private static func folder() -> URL {
            FileManager.default.temporaryDirectory.appendingPathComponent("app-open-\(UUID().uuidString)", isDirectory: true)
        }

        /// The hosted shell on the Hourly tab with its weather page; with `banner`, the app's banner in its strip, as
        /// `RootView` gives it for that window.
        private static func hostedShell(_ shell: ShellModel = ShellFixture.shell(),
                                        banner: (Monetization, UUID, String)? = nil) throws -> (ShellModel, HostedView, UIScrollView) {
            shell.select(.forecast)
            let content = try WeatherScreenshotTests.content("kma-seoul-hourly")
            let tab = TabContent(title: content.page.title, page: AnyView(WeatherPageView(content: content, theme: .light)))
            let size = CGSize(width: 393, height: 852)
            let hosted: HostedView
            if let (monetization, window, scene) = banner {
                hosted = try HostedView(BannerHostView(monetization: monetization, window: window, shell: shell,
                                                       tab: tab, scene: scene), size: size)
            } else {
                hosted = try HostedView(ShellFrame(model: shell, insets: BannerLayoutTests.insets, content: { _ in tab })
                                            .environment(\.locale, Locale(identifier: "ko_KR")).ignoresSafeArea(), size: size)
            }
            let scroll = try #require(hosted.elements().compactMap { $0 as? UIScrollView }.first { candidate in
                let frame = candidate.convert(candidate.bounds, to: hosted.window)
                return frame.height > 300
            })
            return (shell, hosted, scroll)
        }

        @Test("PR-1, PR-3, AL-1: a fixture ad covers the shell; its close returns to the same tab, place and scroll once")
        func aFixtureAdCoversTheShellAndReturnsToTheSameTabOnce() async throws {
            let (shell, hosted, scroll) = try Self.hostedShell()
            defer { hosted.close() }
            try await hosted.settle(500)
            let end = max(0, scroll.contentSize.height - scroll.bounds.height)
            scroll.setContentOffset(CGPoint(x: 0, y: min(end, 600)), animated: false)
            try await hosted.settle(200)
            let offset = scroll.contentOffset
            #expect(offset.y > 0, "the page scrolled")
            let revision = shell.selectionRevision
            let place = shell.holder.state?.placeIndex

            let folder = Self.folder()
            defer { try? FileManager.default.removeItem(at: folder) }
            let file = AppOpenAllowanceFile(directory: folder)
            let ad = FixtureAd()
            var events: [String] = []
            let reader = AppOpenRemoteConfig()
            let service = AppOpenService(
                request: { wanted, loaded, _ in if wanted() { loaded(ad) } }, allowance: file.allowance(),
                entries: AppOpenEntries(),
                config: reader, canRequestAds: { true }, unitUsable: true, today: { 20_261_130 }, clock: { 0 }, draw: { 0 },
                track: { name, params in
                    if name == "ad_lifecycle", case .text(let action)? = params["action"] { events.append(action) }
                }, setupDone: { true }, weatherSettledNow: { false },
                scheduler: MainClock())
            let presenter = ScenePresenter(token: "hosted-scene") { [weak host = hosted.host] in host }
            reader.activated(["tw_app_open_enabled": "true", "tw_app_open_chance": "100", "tw_app_open_daily_cap": "1"])
            service.sdkReady()
            #expect(service.ads.hasFreshAd)
            // The cold launch: the scene becomes active before weather settled; the ad is ready, so it is evaluated now.
            service.activated(presenter)
            // The presentation's completion reports the show and the impression, as the SDK does after its transition.
            for _ in 0..<100 where !events.contains("impression") { try await Task.sleep(for: .milliseconds(50)) }
            #expect(hosted.host.presentedViewController === ad.controller, "the ad covers the shell")
            #expect(try file.load() == AllowanceDay(date: 20_261_130, count: 1), "charged before the present call")
            #expect(events == ["request", "loaded", "show", "impression"])
            await ad.close()
            try await hosted.settle(300)
            #expect(hosted.host.presentedViewController == nil)
            #expect(events.suffix(1) == ["hide"])
            #expect(shell.selected == .forecast && shell.selectionRevision == revision, "the same tab, resumed once")
            #expect(shell.holder.state?.placeIndex == place)
            #expect(abs(scroll.contentOffset.y - offset.y) < 0.5, "the same scroll position: \(scroll.contentOffset) \(offset)")
            #expect(!service.presenting)
            // Another activation of the same scene (no background) is no entry: nothing more is shown.
            service.detach(presenter)
            service.activated(presenter)
            try await Task.sleep(for: .milliseconds(100))
            #expect(hosted.host.presentedViewController == nil)
        }

        @Test("CODEX-3267-1: Google's adapter starts no SDK request unless the owner still wants the load right then")
        func theAdapterAsksRightBeforeTheSdkCall() async throws {
            var requests = 0, loads = 0
            var failures: [Int] = []
            for wanted in [false, true] {
                let request = GoogleAppOpenCreative.request(unitID: AdsSettings.testAppOpenUnit, makeRequest: {
                    requests += 1
                    return Request()
                }, load: { _, _ in
                    loads += 1
                    throw NSError(domain: "test", code: 3)
                })
                var asked = 0
                request({ asked += 1; return wanted }, { _ in Issue.record("no ad loads here") }, { failures.append($0) })
                #expect(asked == 0 && loads == 0, "the SDK call waits for its task")
                for _ in 0..<50 where asked == 0 || (wanted && failures.isEmpty) { try await Task.sleep(for: .milliseconds(20)) }
                #expect(asked == 1)
            }
            #expect(requests == 1 && loads == 1, "only the wanted load built a request and called the SDK")
            #expect(failures == [3])
        }

        @Test("E-8: a widget link routes as a widget, other entry links as deep links")
        func entryLinkRoutes() throws {
            #expect(SceneDelegate.route(try #require(URL(string: "todayweather://widget?place=abc"))) == .widget)
            #expect(SceneDelegate.route(try #require(URL(string: "todayweather://widget"))) == .widget)
            #expect(SceneDelegate.route(try #require(URL(string: "https://link.todayweather.ai/w/seoul"))) == .deepLink)
            #expect(SceneDelegate.route(try #require(URL(string: "todayweather://0"))) == .deepLink)
        }

        /// Remote Config answering with fixed values at once.
        typealias FixedConfig = BannerSwitchSmokeTests.FixedConfig

        /// The Analytics SDK, recording the App Open lifecycle actions `Monetization` sends.
        @MainActor final class RecordingSdk: AnalyticsSdk {
            var appOpen: [String] = []
            func setCollectionEnabled(_ enabled: Bool) {}
            func setConsent(_ consent: AnalyticsConsent) {}
            func logEvent(_ name: String, _ parameters: [(String, AnalyticsParameter)]) {
                let values = Dictionary(parameters, uniquingKeysWith: { $1 })
                guard name == "ad_lifecycle", values["ad_format"] == .text("app_open"), case .text(let action)? = values["action"] else { return }
                appOpen.append(action)
            }
            func setUserProperty(_ value: String, forName name: String) {}
        }

        static let settings = AdsSettings(bannerUnit: AdsSettings.testBannerUnit, appOpenUnit: AdsSettings.testAppOpenUnit,
                                          releaseAds: false)

        @Test("AC5: a Google demo App Open ad shows on entry; the SDK close returns to the same tab once",
              .enabled(if: ProcessInfo.processInfo.environment["TW_APP_OPEN_CAPTURE"] == "1"))
        func aGoogleDemoAdShowsOnEntryAndReturnsToTheSameTabOnce() async throws {
            let output = URL.temporaryDirectory.appending(path: "app-open")
            try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
            let sdk = RecordingSdk()
            let analytics = UsageAnalytics(sdk: sdk, records: PrivacyRowsTests.Records(), trafficType: "development", region: "KR")
            let folder = Self.folder()
            defer { try? FileManager.default.removeItem(at: folder) }
            let monetization = Monetization(analytics: analytics, settings: Self.settings, openURL: { _ in }, appOpenDirectory: folder)
            monetization.configSource = {
                FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0", "tw_app_banner_enabled": "true",
                             "tw_app_open_enabled": "true", "tw_app_open_chance": "100", "tw_app_open_daily_cap": "5"])
            }
            // The banner in its strip (#3263, #3372: the manual's App Open captures show it hidden under the ad and back
            // at its close).
            let window = UUID()
            let (shell, hosted, scroll) = try Self.hostedShell(banner: (monetization, window, "hosted-scene"))
            defer { hosted.close() }
            monetization.setupDone = { true }
            monetization.attach(shell)
            monetization.bannerWindowAppeared(window)
            monetization.uiStarted()
            try await hosted.settle(500)
            let presenter = ScenePresenter(token: "hosted-scene") { [weak host = hosted.host] in host }
            // The app was in the foreground; weather settled before any ad loaded: no cold App Open.
            monetization.sceneActivated(presenter)
            monetization.appOpen.weatherSettled()
            // UMP's update, the SDK start and the demo ad's load, and the banner.
            for _ in 0..<300 where !(monetization.appOpen.ads.hasFreshAd && monetization.bannerShown) {
                try await Task.sleep(for: .milliseconds(200))
            }
            let loaded = monetization.appOpen.ads.hasFreshAd
            print("APP-OPEN-CAPTURE loaded=\(loaded) banner=\(monetization.bannerShown)")
            try #require(loaded, "Google's App Open demo ad loaded")
            let end = max(0, scroll.contentSize.height - scroll.bounds.height)
            scroll.setContentOffset(CGPoint(x: 0, y: min(end, 600)), animated: false)
            try await hosted.settle(200)
            let offset = scroll.contentOffset
            let revision = shell.selectionRevision

            // E-2: every scene goes to the background, then the scene returns.
            monetization.sceneResigned(presenter)
            monetization.appOpen.appEnteredBackground()
            monetization.sceneActivated(presenter)
            for _ in 0..<100 where !monetization.appOpen.presenting { try await Task.sleep(for: .milliseconds(100)) }
            #expect(monetization.appOpen.presenting, "App Open presents on the entry")
            for _ in 0..<150 where !sdk.appOpen.contains("impression") { try await Task.sleep(for: .milliseconds(100)) }
            #expect(sdk.appOpen.contains("impression"), "the SDK recorded the demo ad's impression: \(sdk.appOpen)")
            let charged = try AppOpenAllowanceFile(directory: folder).load()
            #expect(charged?.count == 1, "one charge on disk: \(String(describing: charged))")
            #expect(monetization.bannerHeldForAppOpen && !monetization.bannerShown, "PR-4: the banner hides while App Open shows")
            let presented = try #require(hosted.host.presentedViewController, "the SDK's ad covers the shell")
            // The presentation's transition has finished before the screenshot.
            try await Task.sleep(for: .seconds(1))
            let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
                hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
            }
            try image.pngData()?.write(to: output.appending(path: "presented.png"))
            Attachment.record(try #require(image.pngData()), named: "app-open-shown.png")
            // The SDK's close: its dismissal of the ad's view controller.
            await withCheckedContinuation { done in presented.dismiss(animated: false) { done.resume() } }
            for _ in 0..<50 where monetization.appOpen.presenting { try await Task.sleep(for: .milliseconds(100)) }
            try await hosted.settle(300)
            #expect(!monetization.appOpen.presenting, "the SDK reported the close")
            #expect(shell.selected == .forecast && shell.selectionRevision == revision, "the same tab, resumed once")
            #expect(abs(scroll.contentOffset.y - offset.y) < 0.5, "the same scroll position")
            // PR-4 (#3372): the hold ended with the presentation; no touch, scroll or tab change follows the close.
            #expect(!monetization.bannerHeldForAppOpen, "PR-4: the hold ends with the presentation")
            for _ in 0..<150 where !monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
            try await hosted.settle(500)
            print("APP-OPEN-CAPTURE banner back=\(monetization.bannerShown)")
            // CODEX-3287-6: the capture shows the banner back, or the test fails without saving it.
            try #require(monetization.bannerShown && hosted.element("admob-banner") != nil, "the banner is back above the menu")
            #expect(shell.selected == .forecast && shell.selectionRevision == revision, "still the same tab: nothing was selected")
            #expect(abs(scroll.contentOffset.y - offset.y) < 0.5, "the same scroll position with the banner back")
            try Self.attach(hosted, "app-open-closed")
            #expect(sdk.appOpen.filter { $0 == "show" }.count == 1 && sdk.appOpen.filter { $0 == "hide" }.count == 1,
                    "one presentation: \(sdk.appOpen)")
            print("APP-OPEN-CAPTURE app_open \(sdk.appOpen) \(output.path)")
        }

        /// The window's render as a test attachment named `name`.png.
        private static func attach(_ hosted: HostedView, _ name: String) throws {
            let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
                hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
            }
            Attachment.record(try #require(image.pngData()), named: "\(name).png")
        }
    }
}
