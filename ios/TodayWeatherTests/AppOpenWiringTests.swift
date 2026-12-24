import Foundation
import GoogleMobileAds
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

/// App Open through the app's real wiring, without network (#3260, CODEX-3267-11, -13, -5): the app's `Monetization`
/// with an injected `BannerConfigSource` (Remote Config), UMP and the Ads SDK as a fixture platform, and a fixture ad in
/// place of Google's; the app's `AppLaunch` with its weather repository over a server double and a cache folder; the
/// shell drawn with the launch's pages in a window of the test host's scene. iOS release verification runs these (no
/// variable needed).
extension HostedShellTests {
    @MainActor struct AppOpenWiringTests {
        /// UMP answered "not required" and the Ads SDK started: requests are allowed (no consent form, no network).
        @MainActor final class ReadyPlatform: AdsPlatform {
            var canRequestAds: Bool { true }
            var consentStatus: AdsConsentStatus { .notRequired }
            var privacyOptionsRequired: Bool { false }
            func requestConsentUpdate(_ done: @escaping @MainActor (String?) -> Void) { done(nil) }
            func loadConsentForm(_ done: @escaping @MainActor ((any AdsConsentForm)?, String?) -> Void) { done(nil, "unused") }
            func startSdk(_ ready: @escaping @MainActor () -> Void) { ready() }
            func presentPrivacyOptions(_ done: @escaping @MainActor (String?) -> Void) { done(nil) }
            func privacyState() -> (TrackingStatus, AdConsentRecord) {
                (.denied, AdConsentRecord(gdprApplies: 0, purposeConsents: nil))
            }
        }

        /// The banner as a fixture: it loads at once and makes no SDK request (CODEX-3267-21).
        @MainActor final class FixtureBanner: BannerAdapter {
            private(set) var creates = 0
            private(set) var widths: [Int] = []
            func create(width: Int, onLoaded: @escaping @MainActor () -> Void,
                    onFailed: @escaping @MainActor (BannerLoadFailure) -> Void) {
                creates += 1
                widths.append(width)
                onLoaded()
            }
            func destroy() {}
        }

        /// The shell as `RootView` draws it for a window: the window's banner from `Monetization`, read at each update.
        struct WiredShell: View {
            let monetization: Monetization
            let window: UUID
            let scene: String
            let shell: ShellModel
            let launch: AppLaunch

            var body: some View {
                ShellView(model: shell, content: { launch.tabContent($0) },
                          banner: monetization.shellBanner(for: window, scene: scene),
                          page: launch.pageView)
            }
        }

        /// A key press for `UIWindow.sendEvent` (UIKit makes no public input events; a press set that is empty reaches no
        /// responder).
        final class KeyPress: UIPressesEvent {
            override var type: UIEvent.EventType { .presses }
            override var allPresses: Set<UIPress> { [] }
        }

        static let settings = AdsSettings(bannerUnit: AdsSettings.testBannerUnit, appOpenUnit: AdsSettings.testAppOpenUnit,
                                          releaseAds: false)

        /// What the server double does with weather requests.
        enum Weather { case hangs, fails }

        /// The app as it runs: its launch over a server double and `cache`, `Monetization` connected to it, the shell drawn
        /// with the launch's pages; ads started with App Open on at 100 % and a fixture ad loaded.
        @MainActor final class App {
            let launch: AppLaunch
            let monetization: Monetization
            let hosted: HostedView
            let presenter: ScenePresenter
            let folder: URL
            let banner = FixtureBanner()
            /// The fixture ads loaded so far.
            let madeAds: () -> [AppOpenSceneTests.FixtureAd]

            /// `adFails`: the fixture ads cannot be presented (a presentation error).
            init(state: AppState, weather: Weather, cache: URL?, link: String? = nil, adFails: Bool = false) throws {
                folder = FileManager.default.temporaryDirectory.appendingPathComponent("app-open-\(UUID().uuidString)")
                let server = NationTests.Server { _ in
                    switch weather {
                    case .hangs: .answer(3600, Data())
                    case .fails: .fail(0, 500)
                    }
                }
                launch = AppLaunch(store: MemoryStore(),
                                   environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "test",
                                                      serverURL: "https://server.test.invalid"),
                                   weatherHTTP: server, weatherCache: cache,
                                   location: { TestLocation(system: .authorizedWhenInUse) }, placeSearch: { nil })
                let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(),
                                               trafficType: "development", region: "KR")
                var made: [AppOpenSceneTests.FixtureAd] = []
                madeAds = { made }
                monetization = Monetization(analytics: analytics, settings: AppOpenWiringTests.settings, openURL: { _ in }, appOpenDirectory: folder,
                                            appOpenRequest: { wanted, loaded, _ in
                                                guard wanted() else { return }
                                                let ad = AppOpenSceneTests.FixtureAd()
                                                ad.failsToPresent = adFails
                                                made.append(ad)
                                                loaded(ad)
                                            }, platform: { ReadyPlatform() }, bannerAdapter: { [banner] in banner })
                monetization.configSource = {
                    BannerSwitchSmokeTests.FixedConfig(["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0",
                                                        "tw_app_banner_enabled": "true", "tw_app_open_enabled": "true",
                                                        "tw_app_open_chance": "100", "tw_app_open_daily_cap": "5"])
                }
                monetization.connect(launch)
                if let link { launch.entries.submit(.link(try #require(URL(string: link)))) }
                launch.migrationFinished(state)
                let shell = try #require(launch.shell)
                let launch = self.launch
                let window = UUID()
                // A fixed adaptive height: no Google SDK call (CODEX-3267-21).
                monetization.bannerHeight = { _ in 56 }
                let sceneToken = "wiring-scene"
                hosted = try HostedView(WiredShell(monetization: monetization, window: window, scene: sceneToken, shell: shell, launch: launch),
                                        size: CGSize(width: 393, height: 852))
                presenter = ScenePresenter(token: sceneToken) { [weak host = hosted.host] in host }
                monetization.bannerWindowAppeared(window)
                monetization.uiStarted()
            }

            func close() {
                hosted.close()
                try? FileManager.default.removeItem(at: folder)
            }

            /// The scene becomes active and the route settle period passes.
            func activate() async throws {
                monetization.sceneActivated(presenter)
                try await hosted.settle(Int(AppOpenService.routeSettleMs) + 400)
            }

            /// Every scene goes to the background, then this one returns.
            func returnFromBackground() async throws {
                monetization.sceneResigned(presenter)
                monetization.appOpen.appEnteredBackground()
                try await activate()
            }

            var presented: Bool { hosted.host.presentedViewController != nil }

            /// The present calls that reached a fixture ad, over every ad loaded so far.
            var presentAttempts: Int { madeAds().reduce(0) { $0 + $1.presentAttempts } }

            /// Waits until the banner shows in its strip, or two seconds.
            func bannerShows() async throws -> Bool {
                for _ in 0..<40 where !monetization.bannerShown { try await hosted.settle(50) }
                return monetization.bannerShown
            }
        }

        /// The cache folder holding the selected place's weather, written by the app's repository from the captured answer.
        static func cachedWeather(for state: AppState) async throws -> URL {
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("weather-\(UUID().uuidString)")
            let seoul = try References.data("forecast-kma-seoul.input.json")
            let repository = WeatherRepository(baseURL: "https://server.test.invalid", cacheDirectory: folder,
                                               http: NationTests.Server { _ in .answer(0, seoul) })
            let place = state.places[state.placeIndex]
            let result = await repository.load(place, units: state.units, acceptLanguage: "ko-KR", force: true)
            guard case .loaded = result else { throw CocoaError(.fileWriteUnknown) }
            return folder
        }

        @Test("AO-6a: cached weather of the selected place, drawn by the launch's pages, ends the cold launch: no present")
        func cacheHitEndsTheColdLaunch() async throws {
            let state = ShellFixture.state()
            let cache = try await Self.cachedWeather(for: state)
            defer { try? FileManager.default.removeItem(at: cache) }
            let app = try App(state: state, weather: .hangs, cache: cache)
            defer { app.close() }
            try await app.hosted.settle(300)
            #expect(app.launch.weatherSettled, "the pages hold the cached weather")
            #expect(app.monetization.appOpen.ads.hasFreshAd, "the fixture ad loaded")
            // CODEX-3267-21: no Google SDK request: the banner is the fixture, and no other format exists since #3263.
            #expect(app.monetization.banner == nil && app.banner.creates >= 1)
            try await app.activate()
            #expect(!app.presented && !app.monetization.appOpen.presenting)
        }

        @Test("AO-6b: a failed first weather load (retry prompt) ends the cold launch: no present")
        func failureEndsTheColdLaunch() async throws {
            let app = try App(state: ShellFixture.state(), weather: .fails, cache: nil)
            defer { app.close() }
            for _ in 0..<50 where app.launch.weather?.session.retry != true { try await app.hosted.settle(100) }
            #expect(app.launch.weather?.session.retry == true, "the retry prompt shows")
            try await app.activate()
            #expect(!app.presented && !app.monetization.appOpen.presenting)
        }

        @Test("PR-1, PR-4 (#3372): weather still loading: the cold launch presents; the hold ends when the ad closes, with no interaction")
        func loadingWeatherPresentsAndTheCloseEndsTheHold() async throws {
            let app = try App(state: ShellFixture.state(), weather: .hangs, cache: nil)
            defer { app.close() }
            try await app.hosted.settle(300)
            #expect(!app.launch.weatherSettled)
            try await app.activate()
            #expect(app.presented && app.monetization.appOpen.presenting, "App Open covers the loading shell")
            #expect(app.monetization.bannerHeldForAppOpen && !app.monetization.bannerShown)
            let ad = try #require(app.madeAds().first)
            await ad.close()
            #expect(!app.monetization.appOpen.presenting)
            #expect(!app.monetization.bannerHeldForAppOpen, "PR-4: the hold ends with the presentation; nothing was touched or selected")
        }

        @Test("PR-4 (#3372): a return's App Open hides the shown banner; it shows again when the ad closes, with no interaction")
        func theBannerReturnsWhenTheAdCloses() async throws {
            let state = ShellFixture.state()
            let cache = try await Self.cachedWeather(for: state)
            defer { try? FileManager.default.removeItem(at: cache) }
            let app = try App(state: state, weather: .hangs, cache: cache)
            defer { app.close() }
            try await app.activate()
            #expect(!app.presented, "cached weather ended the cold launch")
            try #require(try await app.bannerShows(), "the banner shows in its strip above the menu")
            let shell = try #require(app.launch.shell)
            let (selected, revision, creates) = (shell.selected, shell.selectionRevision, app.banner.creates)
            try await app.returnFromBackground()
            #expect(app.presented && app.monetization.appOpen.presenting, "App Open covers the weather")
            #expect(app.monetization.bannerHeldForAppOpen && !app.monetization.bannerShown, "hidden while the ad is presented")
            let ad = try #require(app.madeAds().first)
            await ad.close()
            #expect(!app.monetization.bannerHeldForAppOpen, "the hold ends at the SDK's close")
            #expect(try await app.bannerShows(), "the banner is back without a touch, a scroll or a tab change")
            #expect(shell.selected == selected && shell.selectionRevision == revision, "PR-3: the same tab; nothing was selected")
            #expect(app.banner.creates == creates, "the banner that was loaded: no new request")
        }

        @Test("PR-4 (#3372): a presentation that fails to show ends the hold: the banner stays as it was")
        func aFailedPresentationKeepsTheBanner() async throws {
            let state = ShellFixture.state()
            let cache = try await Self.cachedWeather(for: state)
            defer { try? FileManager.default.removeItem(at: cache) }
            let app = try App(state: state, weather: .hangs, cache: cache, adFails: true)
            defer { app.close() }
            try await app.activate()
            try #require(try await app.bannerShows())
            #expect(app.presentAttempts == 0, "cached weather ended the cold launch")
            try await app.returnFromBackground()
            // CODEX-3378-3: App Open took this entry and the ad refused; an entry it skipped would leave the banner too.
            #expect(app.presentAttempts == 1, "one present call reached the ad, which refused it")
            #expect(!app.presented && !app.monetization.appOpen.presenting, "the ad could not be presented")
            #expect(!app.monetization.bannerHeldForAppOpen)
            #expect(try await app.bannerShows(), "the banner shows: no interaction is needed after a failure either")
        }

        @Test("PR-4 (#3372): an ad closed after its scene resigned and the app went to the background leaves no hold behind")
        func theCloseInTheBackgroundEndsTheHold() async throws {
            let state = ShellFixture.state()
            let cache = try await Self.cachedWeather(for: state)
            defer { try? FileManager.default.removeItem(at: cache) }
            let app = try App(state: state, weather: .hangs, cache: cache)
            defer { app.close() }
            try await app.activate()
            try #require(try await app.bannerShows())
            try await app.returnFromBackground()
            #expect(app.presented && app.monetization.bannerHeldForAppOpen)
            // The scene resigns with the ad up and every scene goes to the background; the SDK then reports the close.
            app.monetization.sceneResigned(app.presenter)
            app.monetization.appOpen.appEnteredBackground()
            #expect(app.monetization.bannerHeldForAppOpen, "still presented")
            let ad = try #require(app.madeAds().first)
            await ad.close()
            #expect(!app.monetization.appOpen.presenting && !app.monetization.bannerHeldForAppOpen,
                    "no presenter is registered: the hold still ends with the presentation")
            #expect(try await app.bannerShows())
        }

        @Test("PR-4 (#3372): the scene's window reports touches that begin, key presses and pointer scrolls to App Open's entries; none moves the banner")
        func aWindowInputEndsAnEntryAndLeavesTheBanner() async throws {
            let state = ShellFixture.state()
            let cache = try await Self.cachedWeather(for: state)
            defer { try? FileManager.default.removeItem(at: cache) }
            let app = try App(state: state, weather: .hangs, cache: cache)
            defer { app.close() }
            try await app.activate()
            try #require(try await app.bannerShows())
            #expect(InteractionWindow.reports(.touches, began: true) && InteractionWindow.reports(.presses, began: false)
                    && InteractionWindow.reports(.scroll, began: false))
            #expect(!InteractionWindow.reports(.touches, began: false) && !InteractionWindow.reports(.motion, began: false))
            // CODEX-3267-11: input events through the app's window class and its delivery.
            let scene = try #require(app.hosted.window.windowScene)
            let window = InteractionWindow(windowScene: scene)
            defer { window.isHidden = true }
            let monetization = app.monetization
            let inputs = WindowInput(onInteraction: { monetization.userInteracted() })
            window.delivery = { type, began in inputs.deliver(type, began: began) }
            // While the ad is presented an input is the ad's, not the weather's: the banner stays hidden.
            try await app.returnFromBackground()
            #expect(app.presented && monetization.bannerHeldForAppOpen)
            window.sendEvent(KeyPress())
            #expect(monetization.appOpen.presenting && monetization.bannerHeldForAppOpen && !monetization.bannerShown)
            let ad = try #require(app.madeAds().first)
            await ad.close()
            #expect(try await app.bannerShows())
            // Its App Open role stays (PR-1, PR-2): an input before a return's evaluation ends that entry, and the banner shows on.
            monetization.sceneResigned(app.presenter)
            monetization.appOpen.appEnteredBackground()
            monetization.sceneActivated(app.presenter)
            #expect(monetization.appOpen.entryWaiting, "the return waits for its settle period")
            window.sendEvent(KeyPress())
            #expect(!monetization.appOpen.entryWaiting, "the input ended the entry")
            try await app.hosted.settle(Int(AppOpenService.routeSettleMs) + 400)
            #expect(!app.presented && monetization.bannerShown && !monetization.bannerHeldForAppOpen)
        }

        @Test("PR-1, PR-2, CODEX-3378-1: a tab selected inside a return's settle period ends that entry: no ad presents and the banner shows on")
        func aTabChangeEndsAnEntryAndLeavesTheBanner() async throws {
            let state = ShellFixture.state()
            let cache = try await Self.cachedWeather(for: state)
            defer { try? FileManager.default.removeItem(at: cache) }
            let app = try App(state: state, weather: .hangs, cache: cache)
            defer { app.close() }
            try await app.activate()
            try #require(try await app.bannerShows())
            let monetization = app.monetization
            let shell = try #require(app.launch.shell)
            #expect(monetization.appOpen.ads.hasFreshAd, "an ad is loaded: only the tab change keeps it from presenting")
            monetization.sceneResigned(app.presenter)
            monetization.appOpen.appEnteredBackground()
            monetization.sceneActivated(app.presenter)
            #expect(monetization.appOpen.entryWaiting, "the return waits for its settle period")
            // No touch reaches a window: the selection changes as a page link or VoiceOver changes it, and only the
            // shell's selection observer (`Monetization.observeSelection`) reports it. Its report is queued before the
            // settle period's timer can fire; an entry that the timer ended instead presents the loaded ad (below).
            shell.select(.dailyforecast)
            for _ in 0..<20 where monetization.appOpen.entryWaiting { try await Task.sleep(for: .milliseconds(10)) }
            #expect(!monetization.appOpen.entryWaiting, "the tab change ended the entry")
            try await app.hosted.settle(Int(AppOpenService.routeSettleMs) + 400)
            #expect(shell.selected == .dailyforecast)
            #expect(!app.presented && !monetization.appOpen.presenting && app.presentAttempts == 0, "no ad presents")
            #expect(monetization.appOpen.ads.hasFreshAd, "the loaded ad serves a later entry")
            #expect(monetization.bannerShown && !monetization.bannerHeldForAppOpen)
        }

        @Test("E-9, E-2: a system open is an app-level operation: launched leaves a hand-off return, failed leaves none")
        func aSystemOpenIsAnAppOperation() throws {
            let url = try #require(URL(string: "https://example.invalid/"))
            for (opened, handoff) in [(true, true), (false, false)] {
                var mark: String?
                let entries = AppOpenEntries(loadMark: { mark }, saveMark: { mark = $0 })
                _ = entries.activated()
                var answer: (@MainActor (Bool) -> Void)?
                HandOff.open(url, entries: entries, system: { _, done in answer = done })
                // The system answers after the app went to the background (a late failure, CODEX-3267-23).
                entries.appEnteredBackground()
                answer?(opened)
                #expect(entries.activated()?.handoff == handoff, "opened \(opened)")
            }
        }

        @Test("E-10, CODEX-3267-32: a banner click through the banner's delegate, then the banner destroyed: only the first return is a hand-off")
        func aBannerClickReachesTheEntries() throws {
            var mark: String?
            let entries = AppOpenEntries(loadMark: { mark }, saveMark: { mark = $0 })
            _ = entries.activated()
            let banner = AdMobBanner(unitID: AdsSettings.testBannerUnit, platform: StatePlatform(), track: { _, _ in },
                                     handoffs: entries)
            // A banner view that is never loaded: no SDK request.
            let view = BannerView()
            banner.adopt(view)
            // CODEX-3267-35: the SDK reaches the banner through the view's delegate, as it does in the app.
            let delegate = try #require(view.delegate)
            #expect(delegate === banner, "the adopter is the view's registered delegate")
            delegate.bannerViewDidRecordClick?(view)
            banner.destroy()
            entries.appEnteredBackground()
            #expect(entries.activated()?.handoff == true, "the click's return")
            for i in 1...3 {
                entries.appEnteredBackground()
                #expect(entries.activated()?.handoff == false, "ordinary return \(i)")
            }
        }

        @Test("E-8, CODEX-3267-24: a Home Screen quick action on a connected scene ends the entry waiting for its evaluation")
        func aQuickActionIsARoute() throws {
            let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
            let presenter = ScenePresenter(token: "quick-action-scene") { nil }
            let appOpen = Monetization.shared.appOpen!
            // The app's own owner: every scene goes to the background, then this one returns.
            appOpen.appEnteredBackground()
            Monetization.shared.sceneActivated(presenter)
            defer { Monetization.shared.sceneResigned(presenter) }
            #expect(appOpen.entryWaiting, "the return waits for its settle period")
            var handled: Bool?
            SceneDelegate().windowScene(scene, performActionFor: UIApplicationShortcutItem(type: "test", localizedTitle: "Test"),
                                        completionHandler: { handled = $0 })
            #expect(!appOpen.entryWaiting, "the quick action made it a route entry")
            #expect(handled == false, "the app declares no quick action to handle")
        }

        @Test("E-7: a place link over S01 shows the tabs without finishing setup: an ordinary return draws nothing")
        func aLinkOverTheStartPageIsNoSetup() async throws {
            let app = try App(state: ShellFixture.state(startVersion: nil), weather: .hangs, cache: nil,
                              link: "https://link.todayweather.ai/place/busan")
            defer { app.close() }
            let shell = try #require(app.launch.shell)
            if case .start = shell.screen { Issue.record("the link shows the tabs over S01") }
            #expect(app.launch.setupDone == false, "startVersion is not stored: setup is not done")
            try await app.hosted.settle(300)
            #expect(app.monetization.appOpen.ads.hasFreshAd, "the ads started with the tabs")
            try await app.activate()
            #expect(!app.presented, "cold: no draw")
            try await app.returnFromBackground()
            #expect(!app.presented, "an ordinary return: no draw")
            #expect(app.launch.holder.state?.cordovaExtras["startVersion"] == nil, "nothing saved")
        }

        @Test("#3376: disconnecting the presenting scene through SceneDelegate.sceneDidDisconnect ends presenting, returns the remaining window's banner, and allows a later App Open")
        func sceneDidDisconnectEndsPresentationAndReturnsBanner() async throws {
            let state = ShellFixture.state()
            let cache = try await Self.cachedWeather(for: state)
            defer { try? FileManager.default.removeItem(at: cache) }
            let app = try App(state: state, weather: .hangs, cache: cache)
            defer { app.close() }
            try await app.activate()
            try #require(try await app.bannerShows(), "first window shows the banner before App Open")

            let hostScene = try #require(app.hosted.window.windowScene)
            let secondHosted = try HostedView(EmptyView(), size: CGSize(width: 393, height: 852))
            defer { secondHosted.close() }
            let secondDelegate = SceneDelegate()
            secondDelegate.monetization = app.monetization
            let presenter2 = ScenePresenter(token: hostScene.session.persistentIdentifier) { [weak host = secondHosted.host] in host }

            // Both windows go to the background; the second window returns first and presents a fixture ad that never
            // reports dismissal.
            app.monetization.sceneResigned(app.presenter)
            app.monetization.appOpen.appEnteredBackground()
            app.monetization.sceneActivated(presenter2)
            try await app.hosted.settle(Int(AppOpenService.routeSettleMs) + 400)

            #expect(secondHosted.host.presentedViewController != nil && app.monetization.appOpen.presenting)
            #expect(app.monetization.bannerHeldForAppOpen && !app.monetization.bannerShown)
            #expect(app.presentAttempts == 1)

            // Disconnecting a non-presenting scene must not end the active presentation.
            app.monetization.sceneDisconnected(token: app.presenter.token)
            #expect(app.monetization.appOpen.presenting && app.monetization.bannerHeldForAppOpen)

            // Disconnecting the presenting scene via SceneDelegate.sceneDidDisconnect ends presenting without any SDK
            // dismissal callback.
            app.monetization.sceneResigned(presenter2)
            secondDelegate.sceneDidDisconnect(hostScene)
            secondHosted.close()

            #expect(!app.monetization.appOpen.presenting, "#3376: presenting is false after sceneDidDisconnect")
            #expect(!app.monetization.bannerHeldForAppOpen, "#3376: banner hold is released")
            #expect(try await app.bannerShows(), "#3376: remaining window's banner returns without interaction")
            #expect(try AppOpenAllowanceFile(directory: app.folder).load()?.count == 1,
                    "#3376: allowance charge stays (AL-10, AL-12)")

            // A later eligible background return in the remaining window can show the next App Open ad.
            #expect(app.monetization.appOpen.ads.hasFreshAd, "next ad preloaded after disconnect")
            try await app.returnFromBackground()
            for _ in 0..<40 where !(app.presented && app.monetization.appOpen.presenting) { try await app.hosted.settle(50) }
            #expect(app.presented && app.monetization.appOpen.presenting, "#3376: next App Open ad shows on later return")
            #expect(app.presentAttempts == 2)
            if let secondAd = app.madeAds().last { await secondAd.close() }
            #expect(try await app.bannerShows())
        }

        @Test("#3376: destroying a real iPad presenting scene session while a silent fixture ad is up ends presenting, returns the remaining window's banner, and allows a later App Open")
        func destroyingThePresentingSceneReturnsTheBannerAndAllowsLaterAppOpen() async throws {
            guard UIApplication.shared.supportsMultipleScenes else { return }
            let state = ShellFixture.state()
            let cache = try await Self.cachedWeather(for: state)
            defer { try? FileManager.default.removeItem(at: cache) }
            let app = try App(state: state, weather: .hangs, cache: cache)
            defer { app.close() }
            try await app.activate()
            try #require(try await app.bannerShows(), "first window shows the banner before App Open")

            let existing = Set(UIApplication.shared.connectedScenes.map(\.session.persistentIdentifier))
            UIApplication.shared.requestSceneSessionActivation(nil, userActivity: nil, options: nil)
            var secondScene: UIWindowScene?
            for _ in 0..<100 {
                if let found = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                    .first(where: { !existing.contains($0.session.persistentIdentifier) }) {
                    secondScene = found
                    break
                }
                try await Task.sleep(for: .milliseconds(50))
            }
            let scene2 = try #require(secondScene, "second iPad scene connected")
            defer {
                if UIApplication.shared.connectedScenes.contains(where: { $0 === scene2 }) {
                    UIApplication.shared.requestSceneSessionDestruction(scene2.session, options: nil)
                }
            }
            for _ in 0..<40 where (scene2.keyWindow ?? scene2.windows.first)?.rootViewController == nil {
                try await Task.sleep(for: .milliseconds(50))
            }
            let delegate2 = try #require(scene2.delegate as? SceneDelegate, "second scene uses SceneDelegate")
            delegate2.monetization = app.monetization
            let presenter2 = ScenePresenter(scene: scene2)

            // Both scenes go to the background; the second scene returns first and presents a fixture ad that never
            // reports dismissal.
            app.monetization.sceneResigned(app.presenter)
            app.monetization.sceneResigned(presenter2)
            app.monetization.appOpen.appEnteredBackground()
            app.monetization.sceneActivated(presenter2)
            try await app.hosted.settle(Int(AppOpenService.routeSettleMs) + 400)
            for _ in 0..<40 where !app.monetization.appOpen.presenting { try await app.hosted.settle(50) }

            #expect(app.monetization.appOpen.presenting, "App Open is presented on the second scene")
            #expect(app.monetization.bannerHeldForAppOpen && !app.monetization.bannerShown,
                    "first window's banner is hidden while App Open is up")
            #expect(app.presentAttempts == 1)

            // Destroy the presenting scene while the fixture ad never calls dismissed(). UIKit invokes
            // SceneDelegate.sceneDidDisconnect(_:).
            UIApplication.shared.requestSceneSessionDestruction(scene2.session, options: nil)
            for _ in 0..<100 where UIApplication.shared.connectedScenes.contains(where: { $0 === scene2 })
                || app.monetization.appOpen.presenting {
                try await Task.sleep(for: .milliseconds(50))
            }
            #expect(!UIApplication.shared.connectedScenes.contains(where: { $0 === scene2 }), "second scene disconnected")

            #expect(!app.monetization.appOpen.presenting, "#3376: presenting must be false after the presenting scene disconnects")
            #expect(!app.monetization.bannerHeldForAppOpen, "#3376: banner hold must be released")
            #expect(try await app.bannerShows(), "#3376: remaining window's banner returns without interaction")
            #expect(try AppOpenAllowanceFile(directory: app.folder).load()?.count == 1,
                    "#3376: allowance charge stays (AL-10, AL-12)")

            // A later eligible background return in the remaining window can show the next App Open ad.
            #expect(app.monetization.appOpen.ads.hasFreshAd, "next ad preloaded after disconnect")
            try await app.returnFromBackground()
            for _ in 0..<40 where !(app.presented && app.monetization.appOpen.presenting) { try await app.hosted.settle(50) }
            #expect(app.presented && app.monetization.appOpen.presenting, "#3376: next App Open ad shows on later return")
            #expect(app.presentAttempts == 2)
            if let secondAd = app.madeAds().last { await secondAd.close() }
        }
    }
}
