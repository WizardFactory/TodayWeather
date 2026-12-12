import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

/// The banner and the pages that cover the tab menu (#3383, specs/issue-3246.md BA-6; AK, 2026-12-08): the banner shows
/// only on a screen that shows the four-tab menu. The app's `AppLaunch` puts its pages in the shell's page slot (the
/// nationwide pages S10 and S11, the warnings S12, the settings pages S07 and S08 and the alarm page S09) over a server
/// double; the app's `Monetization` runs with a fixture UMP/SDK platform and a fixture banner that loads at once, so no
/// test here uses the network. Two tests add App Open with a fixture ad presented and closed over the page (PR-4, #3372);
/// two cover the shell's notice over a page (CODEX-3387-1). The page does not change the tab's strip underneath: the
/// tests over a page slot here, and `PageOverTabsWindowTests` for window changes under the page.
/// `TEST_RUNNER_TW_BANNER_CAPTURE=1` (network, stored tracking answer, as `BannerSwitchSmokeTests`) adds the captures
/// with Google's demo banner.
extension HostedShellTests {
    @MainActor struct PageOverTabsBannerTests {
        /// The insets the shell last gave a page over the tabs.
        @MainActor final class SeenInsets {
            var last: ShellInsets?
        }

        /// The shell as `RootView` draws it for the banner's window, in an iPhone 16's insets: the launch's tabs and its
        /// page slot, the app's banner.
        struct Host: View {
            let monetization: Monetization
            let window: UUID
            let scene: String
            let shell: ShellModel
            let launch: AppLaunch
            let seen: SeenInsets
            var reservation: StripReservation? = nil

            var body: some View {
                let page = launch.pageView
                ShellFrame(model: shell, insets: BannerLayoutTests.insets, content: { launch.tabContent($0) },
                           banner: monetization.shellBanner(for: window, scene: scene),
                           page: page.map { page in
                               { insets in
                                   let view = page(insets)
                                   if view != nil { seen.last = insets }
                                   return view
                               }
                           }, reservation: reservation)
                    .environment(\.locale, Locale(identifier: "ko_KR"))
                    .ignoresSafeArea()
            }
        }

        /// The shell as `RootView` draws it in the device's own insets, for the whole-screen captures.
        struct Screen: View {
            let monetization: Monetization
            let window: UUID
            let scene: String
            let shell: ShellModel
            let launch: AppLaunch

            var body: some View {
                ShellView(model: shell, content: { launch.tabContent($0) },
                          banner: monetization.shellBanner(for: window, scene: scene),
                          page: launch.pageView)
                    .environment(\.locale, Locale(identifier: "ko_KR"))
            }
        }

        /// A page of the shell's page slot, as the app opens it.
        enum Kind: String, CaseIterable, CustomTestStringConvertible, Sendable {
            case nation, nationAir, warnings, units, list, alarm

            var testDescription: String { rawValue }

            /// The page's accessibility identifier.
            var identifier: String {
                switch self {
                case .nation: "nation-page-nation"
                case .nationAir: "nation-page-nation-air"
                case .warnings: "nation-page-kma-special"
                case .units: "settings-units"
                case .list: "settings-list-startupPage"
                case .alarm: "alarms-page"
                }
            }

            /// The page's back button.
            var back: String {
                switch self {
                case .nation, .nationAir, .warnings: "nation-back"
                case .units, .list: "settings-back"
                case .alarm: "alarms-back"
                }
            }
        }

        /// The app as it runs on a tab with the selected place's weather: its launch over a server double, `Monetization`
        /// connected to it with the banner on and no delay. `link`: a Universal Link the scene connects with, delivered
        /// before the shell exists as `SceneDelegate` delivers it (`deliver`).
        /// `googleAds`: real UMP, the Ads SDK and Google's demo banner in place of the fixtures, in a window of the device's
        /// size and safe area (captures). `appOpen`: App Open on at 100 % with a fixture ad loaded, as `AppOpenWiringTests`.
        @MainActor final class App {
            let launch: AppLaunch
            let monetization: Monetization
            let hosted: HostedView
            let presenter: ScenePresenter
            let reservation = StripReservation()
            let folder: URL
            let banner = AppOpenWiringTests.FixtureBanner()
            let seen = SeenInsets()
            /// The fixture App Open ads loaded so far.
            let madeAds: () -> [AppOpenSceneTests.FixtureAd]

            init(link: String? = nil, googleAds: Bool = false, appOpen: Bool = false) throws {
                folder = FileManager.default.temporaryDirectory.appendingPathComponent("page-over-tabs-\(UUID().uuidString)")
                launch = AppLaunch(store: MemoryStore(),
                                   environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "test",
                                                      serverURL: "https://server.test.invalid"),
                                   weatherHTTP: try IPadFitTests.server(), weatherCache: nil,
                                   location: { TestLocation(system: .authorizedWhenInUse) }, placeSearch: { nil })
                let analytics = UsageAnalytics(sdk: PrivacyRowsTests.Sdk(), records: PrivacyRowsTests.Records(),
                                               trafficType: "development", region: "KR")
                var made: [AppOpenSceneTests.FixtureAd] = []
                madeAds = { made }
                if googleAds {
                    monetization = Monetization(analytics: analytics, settings: BannerSwitchSmokeTests.settings, openURL: { _ in },
                                                appOpenDirectory: folder)
                } else if appOpen {
                    monetization = Monetization(analytics: analytics, settings: AppOpenWiringTests.settings, openURL: { _ in },
                                                appOpenDirectory: folder,
                                                appOpenRequest: { wanted, loaded, _ in
                                                    guard wanted() else { return }
                                                    let ad = AppOpenSceneTests.FixtureAd()
                                                    made.append(ad)
                                                    loaded(ad)
                                                }, platform: { AppOpenWiringTests.ReadyPlatform() }, bannerAdapter: { [banner] in banner })
                    monetization.bannerHeight = { _ in BannerLayoutTests.bannerHeight }
                } else {
                    monetization = Monetization(analytics: analytics, settings: BannerSwitchSmokeTests.settings, openURL: { _ in },
                                                appOpenDirectory: folder, platform: { AppOpenWiringTests.ReadyPlatform() },
                                                bannerAdapter: { [banner] in banner })
                    monetization.bannerHeight = { _ in BannerLayoutTests.bannerHeight }
                }
                monetization.configSource = {
                    var values = ["tw_banner_enabled": "true", "tw_banner_delay_seconds": "0", "tw_app_banner_enabled": "true"]
                    if appOpen {
                        values.merge(["tw_app_open_enabled": "true", "tw_app_open_chance": "100", "tw_app_open_daily_cap": "5"]) { $1 }
                    }
                    return BannerSwitchSmokeTests.FixedConfig(values)
                }
                monetization.connect(launch)
                if let link { try Self.deliver(link, to: launch, monetization) }
                launch.migrationFinished(ShellFixture.state())
                let shell = try #require(launch.shell)
                let window = UUID()
                let sceneToken = "page-over-tabs-scene"
                hosted = googleAds
                    ? try HostedView(Screen(monetization: monetization, window: window, scene: sceneToken, shell: shell, launch: launch),
                                     size: BottomAreaCaptureTests.screen)
                    : try HostedView(Host(monetization: monetization, window: window, scene: sceneToken, shell: shell, launch: launch,
                                          seen: seen, reservation: reservation),
                                     size: BannerLayoutTests.size)
                presenter = ScenePresenter(token: sceneToken) { [weak host = hosted.host] in host }
                monetization.bannerWindowAppeared(window)
                monetization.uiStarted()
            }

            func close() {
                hosted.close()
                try? FileManager.default.removeItem(at: folder)
            }

            /// A Universal Link through both calls `SceneDelegate` makes for one, at the scene's connection
            /// (`scene(_:willConnectTo:options:)`) and in the running app (`scene(_:continue:)`): the entry is a route
            /// entry for App Open (E-8: the user activity, then the link's own route), and the link goes to the launch,
            /// which closes what covers the tabs and opens the link's page (`AppLaunch.openLink`). CODEX-3387-4.
            static func deliver(_ link: String, to launch: AppLaunch, _ monetization: Monetization) throws {
                let url = try #require(URL(string: link))
                monetization.appOpenRouted(.deepLink)
                monetization.appOpenRouted(SceneDelegate.route(url))
                launch.entries.submit(.link(url))
            }

            /// A Universal Link to the running app.
            func deliver(_ link: String) throws {
                try Self.deliver(link, to: launch, monetization)
            }

            /// Every scene goes to the background and this one returns by a Universal Link, delivered inside the
            /// entry's settle period: a route entry, which App Open does not take.
            func returnByLink(_ link: String) async throws {
                monetization.sceneResigned(presenter)
                monetization.appOpen.appEnteredBackground()
                monetization.sceneActivated(presenter)
                try deliver(link)
                try await hosted.settle(Int(AppOpenService.routeSettleMs) + 400)
            }

            /// The scene becomes active and App Open's route settle period passes.
            func activate() async throws {
                monetization.sceneActivated(presenter)
                try await hosted.settle(Int(AppOpenService.routeSettleMs) + 400)
            }

            /// Every scene goes to the background, then this one returns: an ordinary return, which App Open may take.
            func returnFromBackground() async throws {
                monetization.sceneResigned(presenter)
                monetization.appOpen.appEnteredBackground()
                try await activate()
            }

            /// A fixture App Open ad covers the window.
            var presented: Bool { hosted.host.presentedViewController != nil }

            /// Opens the page as the app's menu rows, links and bells do.
            func open(_ kind: Kind) {
                switch kind {
                case .nation: launch.nation?.open(.nation)
                case .nationAir: launch.nation?.open(.nationAir)
                case .warnings: launch.nation?.open(.warnings)
                case .units: launch.settings?.openUnits()
                case .list: launch.settings?.openList("startupPage")
                case .alarm: launch.alarms?.open(fav: 1)
                }
            }

            /// Waits up to `seconds` for `condition`.
            func until(_ seconds: Double = 5, _ condition: () -> Bool) async throws {
                for _ in 0..<Int(seconds * 20) where !condition() { try await hosted.settle(50) }
            }

            /// The page shows and has finished loading (a nationwide page's back button does nothing while it loads).
            func shows(_ kind: Kind) async throws -> Bool {
                try await until { hosted.element(kind.identifier) != nil && launch.nation?.loading != true }
                return hosted.element(kind.identifier) != nil
            }

            /// The page's own back button, activated as VoiceOver does: no touch reaches the window. S09 then asks whether
            /// to save its unsaved defaults (O12); the answer is no.
            func back(_ kind: Kind) async throws {
                try hosted.tap(kind.back)
                guard kind == .alarm else { return }
                try await until { hosted.element("popup") != nil || hosted.element(kind.identifier) == nil }
                if hosted.element("popup") != nil { try hosted.tap("popup-button-0") }
            }

            /// Waits until the banner shows in its strip, or `seconds`.
            func bannerShows(_ seconds: Double = 5) async throws -> Bool {
                try await until(seconds) { monetization.bannerShown && hosted.element("shell-banner-strip") != nil }
                return monetization.bannerShown && hosted.element("shell-banner-strip") != nil
            }
        }

        @Test("BA-6 (#3383): a page over the tabs hides the banner and leaves no strip; closing it returns the loaded banner with no interaction and no new request",
              arguments: Kind.allCases)
        func BA_6_aPageOverTheTabsShowsNoBanner(_ kind: Kind) async throws {
            let app = try App()
            defer { app.close() }
            try #require(try await app.bannerShows(), "the banner shows on the tab")
            #expect(app.banner.creates == 1)
            app.open(kind)
            try #require(try await app.shows(kind), "the page shows")
            try await app.hosted.settle()
            #expect(!app.monetization.bannerShown, "no banner on a page without the tab menu")
            #expect(app.hosted.element("shell-banner-strip") == nil && app.hosted.element("shell-banner") == nil,
                    "no strip and no banner view over the page")
            #expect(app.seen.last == BannerLayoutTests.insets,
                    "the page gets the window's insets, with no strip space: \(String(describing: app.seen.last))")
            try await app.back(kind)
            try await app.until { app.hosted.element(kind.identifier) == nil }
            #expect(app.hosted.element(kind.identifier) == nil, "the page closed")
            #expect(try await app.bannerShows(), "the banner is back on the tab without an interaction")
            #expect(app.banner.creates == 1, "the loaded banner still fits: no new request")
        }

        @Test("BA-6 (#3383): a page a link opens at launch, before any banner request, makes no request until it closes")
        func BA_6_aPageOpenedByALinkMakesNoRequestUntilItCloses() async throws {
            let app = try App(link: "https://link.todayweather.ai/warnings")
            defer { app.close() }
            try #require(try await app.shows(.warnings), "the link opened the warnings page over the tabs")
            // The ads are ready at once (the fixture platform, no delay): a request starts with the first strip laid out.
            try await app.hosted.settle(1500)
            #expect(app.monetization.bannerWanted, "the banner is eligible and fits: only the page holds it")
            #expect(app.banner.creates == 0, "no request while the page shows")
            #expect(!app.monetization.bannerShown && app.hosted.element("shell-banner-strip") == nil)
            #expect(app.seen.last == BannerLayoutTests.insets)
            try await app.back(.warnings)
            #expect(try await app.bannerShows(), "the banner is requested and shows once the tabs show")
            #expect(app.banner.creates == 1)
        }

        /// App Open returns the banner when its ad closes (PR-4, #3372); a page over the tabs still hides it then.
        @Test("BA-6 (#3383), PR-4 (#3372): an App Open ad presented and closed over a page over the tabs leaves the loaded banner hidden; it returns when the page closes, with no new request")
        func BA_6_anAppOpenAdOverAPageLeavesTheBannerHidden() async throws {
            let app = try App(appOpen: true)
            defer { app.close() }
            try await app.until { app.launch.weatherSettled }
            try await app.activate()
            #expect(!app.presented, "the settled weather ended the cold launch")
            try #require(try await app.bannerShows(), "the banner shows on the tab")
            #expect(app.banner.creates == 1)
            app.open(.units)
            try #require(try await app.shows(.units), "the page shows")
            try await app.hosted.settle()
            #expect(!app.monetization.bannerShown && app.hosted.element("shell-banner-strip") == nil)
            try await app.returnFromBackground()
            try #require(app.presented && app.monetization.appOpen.presenting, "App Open covers the page")
            #expect(app.monetization.bannerHeldForAppOpen && !app.monetization.bannerShown)
            let ad = try #require(app.madeAds().first)
            await ad.close()
            #expect(!app.monetization.appOpen.presenting && !app.monetization.bannerHeldForAppOpen, "the hold ended with the ad")
            // Longer than the strip's quiet period and App Open's next load: nothing brings the banner back.
            try await app.hosted.settle(1000)
            #expect(app.hosted.element(Kind.units.identifier) != nil, "the page still covers the tabs")
            #expect(!app.monetization.bannerShown, "the ad's close does not return the banner to a page without the tab menu")
            #expect(app.hosted.element("shell-banner-strip") == nil && app.hosted.element("shell-banner") == nil)
            #expect(app.banner.creates == 1, "no request while the page shows")
            try await app.back(.units)
            #expect(try await app.bannerShows(), "the banner is back when the tabs show")
            #expect(app.banner.creates == 1, "the loaded banner: no new request")
        }

        @Test("BA-6 (#3383), PR-4 (#3372): an App Open ad presented and closed over a page a link opened at launch starts no banner request; the first request follows the page's close")
        func BA_6_anAppOpenAdOverALinkedPageStartsNoRequest() async throws {
            let app = try App(link: "https://link.todayweather.ai/warnings", appOpen: true)
            defer { app.close() }
            try #require(try await app.shows(.warnings), "the link opened the warnings page over the tabs")
            try await app.activate()
            #expect(!app.presented, "a link is a route entry: no ad")
            #expect(app.banner.creates == 0 && !app.monetization.bannerShown)
            // A return by the same link, with an ad loaded: the link's route alone keeps App Open from this entry (the
            // ordinary return after it shows the ad), and the link reopens the page it closed (CODEX-3387-4).
            try await app.until { !app.madeAds().isEmpty }
            try #require(!app.madeAds().isEmpty, "an App Open ad is loaded for the next entry")
            try await app.returnByLink("https://link.todayweather.ai/warnings")
            #expect(!app.presented && !app.monetization.appOpen.presenting, "a return by a link is a route entry: no ad")
            try #require(try await app.shows(.warnings), "the link's page shows again")
            #expect(app.banner.creates == 0 && !app.monetization.bannerShown, "no request under the page the link reopened")
            try await app.returnFromBackground()
            try #require(app.presented && app.monetization.appOpen.presenting, "App Open covers the page on an ordinary return")
            let ad = try #require(app.madeAds().first)
            await ad.close()
            #expect(!app.monetization.appOpen.presenting && !app.monetization.bannerHeldForAppOpen, "the hold ended with the ad")
            try await app.hosted.settle(1000)
            #expect(app.hosted.element(Kind.warnings.identifier) != nil, "the page still covers the tabs")
            #expect(app.monetization.bannerWanted, "the banner is eligible and fits: only the page holds it")
            #expect(app.banner.creates == 0, "no request while the page shows, after the ad's close either")
            #expect(!app.monetization.bannerShown && app.hosted.element("shell-banner-strip") == nil)
            try await app.back(.warnings)
            #expect(try await app.bannerShows(), "the banner is requested and shows once the tabs show")
            #expect(app.banner.creates == 1)
        }

        /// The star of an unsaved place (#3180) shows the shell's two-second notice and becomes the bell in the same
        /// position; a second tap there opens S09 over the tabs with the notice still up (CODEX-3387-1).
        @Test("BA-6 (#3383), CODEX-3387-1: the star's notice still up when the bell opens S09 sits above the page's bottom inset, as far as it sat above the banner")
        func BA_6_theStarsNoticeOverTheBellsPageSitsAboveThePagesInset() async throws {
            let app = try App(link: "https://link.todayweather.ai/place/busan")
            defer { app.close() }
            try await app.until(10) { app.hosted.element("forecast-star") != nil }
            try #require(app.hosted.element("forecast-star") != nil, "the link's place is unsaved: its star shows")
            try #require(try await app.bannerShows(), "the banner shows on the tab")
            let shell = try #require(app.launch.shell)
            try app.hosted.tap("forecast-star")
            #expect(shell.notice != nil, "the star saved the place and shows the notice")
            try await app.until { app.hosted.element("forecast-bell") != nil && app.hosted.element("shell-notice") != nil }
            let strip = try BannerLayoutTests.frame(app.hosted, "shell-banner-strip")
            let onTab = try BannerLayoutTests.frame(app.hosted, "shell-notice")
            try app.hosted.tap("forecast-bell")
            #expect(shell.notice != nil && app.launch.alarms?.page != nil, "the bell opened S09 over the tabs while the notice is up")
            try await app.until { app.hosted.element(Kind.alarm.identifier) != nil }
            try await app.hosted.settle()
            let onPage = try BannerLayoutTests.frame(app.hosted, "shell-notice")
            let bottom = BannerLayoutTests.size.height - BannerLayoutTests.insets.bottom
            #expect(abs((bottom - onPage.maxY) - (strip.minY - onTab.maxY)) < 0.5,
                    "above the page's bottom inset by the notice's margin: \(onPage), on the tab \(onTab) above the strip \(strip)")
        }

        /// The shell over a page slot a test opens and closes, and a tab that can hide its banner (as S02's editing does).
        @MainActor @Observable final class Slot {
            var open = false
            var tabHides = false
            @ObservationIgnored var seen: ShellInsets?
        }

        struct SlotHost: View {
            let shell: ShellModel
            let banner: BannerLayoutTests.Banner
            let reservation: StripReservation
            let slot: Slot

            var body: some View {
                let hides = slot.tabHides
                ShellFrame(model: shell, insets: BannerLayoutTests.insets, content: { _ in TodayWeather.TabContent(hidesBanner: hides) },
                           banner: banner.shell,
                           page: { insets in
                               guard slot.open else { return nil }
                               slot.seen = insets
                               return AnyView(Color.white.accessibilityElement().accessibilityIdentifier("test-page"))
                           }, reservation: reservation)
                    .environment(\.locale, Locale(identifier: "ko_KR"))
                    .ignoresSafeArea()
            }
        }

        /// The page has no strip of its own and shows no banner; it does not change the tab's strip underneath: while it
        /// shows, the tab's reservation follows the tab's own plan under BA-5, as it would without the page, and the page
        /// and UI inside it do not affect it (AK, 2026-12-08). The plan's other hiding inputs are the shell's and the
        /// tab's own and still count under a page: a popup the shell shows over everything, the keyboard (no page has a
        /// text field: it is a tab field's), the tab's own hiding.
        @Test("BA-5, BA-6 (#3383): under a page over the tabs the tab's strip stays reserved and is not drawn through the stable moment after the tap; a popup of the shell, a tab field's keyboard and the tab's own hiding still release it as without the page; the banner is back in the layout that closes the page")
        func BA_6_aPageDoesNotChangeTheTabsStripUnderneath() async throws {
            let banner = BannerLayoutTests.Banner()
            banner.shown = true
            let reservation = StripReservation()
            let slot = Slot()
            let shell = ShellFixture.shell()
            let hosted = try HostedView(SlotHost(shell: shell, banner: banner, reservation: reservation, slot: slot),
                                        size: BannerLayoutTests.size)
            defer { hosted.close() }
            try await BannerLayoutTests.until(hosted) { hosted.element("test-banner") != nil }
            try #require(hosted.element("test-banner") != nil, "the banner shows in its strip")
            let reserved = try #require(reservation.reserved)
            let quiet = StripReservation.quietMs + 300
            // The tap that opens the page, and the stable moment after its lift.
            reservation.touchDown()
            slot.open = true
            reservation.touchUp()
            try await hosted.settle(quiet)
            #expect(hosted.element("test-page") != nil)
            #expect(hosted.element("shell-banner-strip") == nil && hosted.element("test-banner") == nil,
                    "neither the strip nor the banner is drawn over the page")
            #expect(slot.seen == BannerLayoutTests.insets, "the window's insets: \(String(describing: slot.seen))")
            #expect(reservation.reserved == reserved, "the page is no hiding input of the tab's plan: nothing is released")
            #expect(banner.last?.reserved == reserved.width && banner.last?.covered == true,
                    "the banner hears of the tab's strip as covered: \(String(describing: banner.last))")
            // The tab's own plan applies under the page as it would without it. A popup the shell shows over everything (a
            // message while the app shows) hides the banner, and the strip returns when it closes.
            shell.show(Popup(title: "날씨", lines: ["오늘 비 소식이 있습니다"], buttons: [.init(text: "확인", style: .dark)]))
            try await BannerLayoutTests.until(hosted) { hosted.element("popup") != nil && reservation.reserved == nil }
            #expect(hosted.element("popup") != nil && reservation.reserved == nil && banner.last?.reserved == nil,
                    "the shell's popup releases the tab's strip under the page too")
            try hosted.tap("popup-button-0")
            try await BannerLayoutTests.until(hosted) { reservation.reserved != nil }
            #expect(reservation.reserved == reserved && banner.last?.covered == true)
            // The keyboard: a tab field's (S02's search, with a page a link opened over it).
            let probe = try #require(BannerLayoutTests.probe(in: hosted.window), "the shell's window probe")
            let keyboard = CGRect(x: 0, y: BannerLayoutTests.size.height - 336, width: BannerLayoutTests.size.width, height: 336)
            probe.keyboardMoved(to: hosted.window.convert(keyboard, to: hosted.window.screen.coordinateSpace), source: .none)
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            #expect(reservation.reserved == nil && banner.last?.covered == true, "the keyboard releases the tab's strip under the page too")
            probe.keyboardMoved(to: nil, source: .none)
            try await BannerLayoutTests.until(hosted) { reservation.reserved != nil }
            #expect(reservation.reserved == reserved)
            // The tab hides its banner (S02's editing), then not.
            slot.tabHides = true
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            #expect(reservation.reserved == nil && banner.last?.reserved == nil, "the tab's own hiding releases its strip")
            slot.tabHides = false
            try await BannerLayoutTests.until(hosted) { reservation.reserved != nil }
            try await hosted.settle()
            #expect(reservation.reserved == reserved && banner.last?.reserved == reserved.width)
            #expect(hosted.element("shell-banner-strip") == nil && banner.last?.covered == true, "still not drawn, still covered")
            // The page's back button: it closes under a finger, and the strip is there in the next layout.
            reservation.touchDown()
            slot.open = false
            try await hosted.settle(100)
            #expect(hosted.element("test-banner") != nil && banner.last?.covered == false && banner.last?.reserved == reserved.width,
                    "back with the tabs, with no stable transition to wait for")
            reservation.touchUp()
            try await hosted.settle(quiet)
            #expect(reservation.reserved == reserved, "the same reservation: no inset change on the return")
        }

        @Test("BA-5, BA-6 (#3383): under a page a link opened at launch the tab's own plan reserves the tab's strip, which is not drawn and is reported as covered; it is on the tab in the layout that closes the page")
        func BA_6_theTabsStripIsReservedUnderAPageOpenedAtLaunch() async throws {
            let banner = BannerLayoutTests.Banner()
            banner.shown = true
            let reservation = StripReservation()
            let slot = Slot()
            slot.open = true
            let hosted = try HostedView(SlotHost(shell: ShellFixture.shell(), banner: banner, reservation: reservation, slot: slot),
                                        size: BannerLayoutTests.size)
            defer { hosted.close() }
            try await hosted.settle(StripReservation.quietMs + 300)
            #expect(hosted.element("test-page") != nil)
            let reserved = try #require(reservation.reserved, "the tab's own plan reserves its strip under the page")
            #expect(banner.last?.reserved == reserved.width && banner.last?.covered == true,
                    "reported as covered, so nothing is requested: \(String(describing: banner.last))")
            #expect(banner.placements.allSatisfy { $0.covered }, "never reported uncovered while the page shows")
            #expect(hosted.element("shell-banner-strip") == nil && hosted.element("test-banner") == nil)
            #expect(slot.seen == BannerLayoutTests.insets, "the page gets the window's insets: \(String(describing: slot.seen))")
            reservation.touchDown()
            slot.open = false
            try await hosted.settle(100)
            #expect(hosted.element("shell-banner-strip") != nil && hosted.element("test-banner") != nil && banner.last?.covered == false,
                    "the strip was the tab's all along: on screen with the tabs, under the finger that closed the page")
            #expect(reservation.reserved == reserved)
        }

        /// The notice is drawn over a page over the tabs; the tab's strip under the page is not, and does not place the
        /// notice, whatever the tab's own plan does with it meanwhile.
        @Test("BA-6 (#3383), CODEX-3387-1: the notice over a page over the tabs sits above the page's bottom inset and stays there when the tab's strip under the page is released")
        func BA_6_theNoticeOverAPageSitsAboveThePagesInset() async throws {
            let banner = BannerLayoutTests.Banner()
            banner.shown = true
            let reservation = StripReservation()
            let slot = Slot()
            let shell = ShellFixture.shell()
            let hosted = try HostedView(SlotHost(shell: shell, banner: banner, reservation: reservation, slot: slot),
                                        size: BannerLayoutTests.size)
            defer { hosted.close() }
            try await BannerLayoutTests.until(hosted) { hosted.element("test-banner") != nil }
            try #require(hosted.element("test-banner") != nil, "the banner shows in its strip")
            shell.showNotice("즐겨찾기에 추가했습니다")
            try await BannerLayoutTests.until(hosted) { hosted.element("shell-notice") != nil }
            let strip = try BannerLayoutTests.frame(hosted, "shell-banner-strip")
            let onTab = try BannerLayoutTests.frame(hosted, "shell-notice")
            slot.open = true
            // Shown again: its two seconds start anew, its place does not change.
            shell.showNotice("즐겨찾기에 추가했습니다")
            try await hosted.settle()
            try #require(reservation.reserved != nil && hosted.element("test-page") != nil, "the page is open over the tab's strip")
            let reserved = try BannerLayoutTests.frame(hosted, "shell-notice")
            let bottom = BannerLayoutTests.size.height - BannerLayoutTests.insets.bottom
            #expect(abs((bottom - reserved.maxY) - (strip.minY - onTab.maxY)) < 0.5,
                    "above the page's bottom inset by the notice's margin: \(reserved), on the tab \(onTab) above the strip \(strip)")
            // The tab's own plan releases its strip under the page (the banner wants none: a Remote Config change).
            banner.wanted = false
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try #require(reservation.reserved == nil, "released under the page")
            shell.showNotice("즐겨찾기에 추가했습니다")
            try await hosted.settle()
            let released = try BannerLayoutTests.frame(hosted, "shell-notice")
            #expect(abs(released.minY - reserved.minY) < 0.5 && abs(released.maxY - reserved.maxY) < 0.5,
                    "the release does not move the notice: \(reserved) then \(released)")
        }

        /// What covers the tab layer whole for a while: S09 from the header's bell, S10 as a link opens it, a fixture App
        /// Open ad on a return, over the tab or over S10; and the side menu, alone and on the way to S10 through its row.
        enum Cover: String, CaseIterable, CustomTestStringConvertible, Sendable {
            case bell, nation, appOpen, nationAppOpen, menu, menuNation

            var testDescription: String { rawValue }

            /// An App Open ad is presented in this case.
            var withAnAppOpenAd: Bool { self == .appOpen || self == .nationAppOpen }
        }

        /// Where a tab's page stands: its vertical scroll view's offset, where its content ends in the window, and the top
        /// of the banner strip above the menu.
        struct Position: CustomStringConvertible {
            let offset: CGFloat
            let contentEnd: CGFloat
            let inset: CGFloat
            let stripTop: CGFloat?

            var description: String { "offset \(offset) content end \(contentEnd) bottom inset \(inset) strip top \(String(describing: stripTop))" }
        }

        /// The tab page's own vertical scroll view: the one with the longest content.
        static func findTabScroll(_ hosted: HostedView, _ tab: ShellTab) -> UIScrollView? {
            guard let page = hosted.element("shell-page-\(tab.rawValue)")?.accessibilityFrame else { return nil }
            let scrolls = hosted.elements().compactMap { $0 as? UIScrollView }.filter { scroll in
                let frame = scroll.convert(scroll.bounds, to: hosted.window)
                return frame.height > 100 && page.intersects(frame) && scroll.contentSize.height > scroll.bounds.height + 100
            }
            return scrolls.max { $0.contentSize.height < $1.contentSize.height }
        }

        static func tabScroll(_ hosted: HostedView, _ tab: ShellTab) throws -> UIScrollView {
            try #require(findTabScroll(hosted, tab), "\(tab): the page scrolls")
        }

        static func position(_ hosted: HostedView, _ tab: ShellTab) throws -> Position {
            let scroll = try tabScroll(hosted, tab)
            return Position(offset: scroll.contentOffset.y,
                            contentEnd: scroll.convert(CGPoint(x: 0, y: scroll.contentSize.height), to: hosted.window).y,
                            inset: scroll.adjustedContentInset.bottom,
                            stripTop: hosted.element("shell-banner-strip")?.accessibilityFrame.minY)
        }

        /// A tab read to its end keeps its place across every cover of the tab layer: a page over the tabs is no hiding
        /// input of the tab's plan (#3383; AK, 2026-12-08; CODEX-3386-7), BA-6 hides (side menu, menu -> nation)
        /// restore the clamped offset when the strip returns (#3388), and an App Open ad holds its scene's strip
        /// reservation unchanged while presented (#3389).
        @Test("BA-5, BA-12 (#3383, #3388, #3389): a tab scrolled to its end is where it was after a cover of the tab layer, longer than the quiet period, closes",
              arguments: [ShellTab.forecast, .dailyforecast], Cover.allCases)
        func BA_5_aCoverOfTheTabLayerKeepsTheTabsScrollPosition(_ tab: ShellTab, _ cover: Cover) async throws {
            let app = try App(appOpen: cover.withAnAppOpenAd)
            defer { app.close() }
            let shell = try #require(app.launch.shell)
            try await app.until { app.launch.weatherSettled }
            if cover.withAnAppOpenAd {
                try await app.activate()
                #expect(!app.presented, "the settled weather ended the cold launch")
            }
            try #require(try await app.bannerShows(), "the banner shows on the tab")
            if shell.selected != tab { try app.hosted.tap("shell-tab-\(tab.rawValue)") }
            try await app.until(10) { shell.selected == tab && Self.findTabScroll(app.hosted, tab) != nil }
            try await app.hosted.settle()
            let scroll = try Self.tabScroll(app.hosted, tab)
            scroll.setContentOffset(CGPoint(x: 0, y: scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height),
                                    animated: false)
            try await app.hosted.settle(StripReservation.quietMs + 300)
            let before = try Self.position(app.hosted, tab)
            let stripTop = try #require(before.stripTop, "the strip is reserved above the menu")
            try #require(abs(before.contentEnd - stripTop) < 0.5 && before.offset > 100, "\(tab): read to its end, above the banner: \(before)")
            let creates = app.banner.creates
            let wait = StripReservation.quietMs + 300
            switch cover {
            case .bell:
                try app.hosted.tap("forecast-bell")
                try #require(try await app.shows(.alarm), "the bell opened S09")
                try await app.hosted.settle(wait)
                try await app.back(.alarm)
                try await app.until { app.hosted.element(Kind.alarm.identifier) == nil }
            case .nation:
                // A Universal Link to the running app, through the launch's own link path (`closeForLink`, then the page).
                try app.deliver("https://link.todayweather.ai/nation/weather")
                try #require(try await app.shows(.nation), "the link opened S10")
                try await app.hosted.settle(wait)
                try await app.back(.nation)
                try await app.until { app.hosted.element(Kind.nation.identifier) == nil }
            case .menu:
                try app.hosted.tap("shell-menu-button")
                try await app.until { shell.menuOpen && app.hosted.element("shell-menu-back") != nil }
                try await app.hosted.settle(wait)
                try app.hosted.tap("shell-menu-back")
                try await app.until { !shell.menuOpen }
            case .menuNation:
                try app.hosted.tap("shell-menu-button")
                try await app.until { shell.menuOpen && app.hosted.element("shell-menu-\(MenuRow.nationalWeather.rawValue)") != nil }
                try await app.hosted.settle(wait)
                try app.hosted.tap("shell-menu-\(MenuRow.nationalWeather.rawValue)")
                try #require(try await app.shows(.nation), "the menu's row opened S10")
                try await app.hosted.settle(wait)
                try await app.back(.nation)
                try await app.until { app.hosted.element(Kind.nation.identifier) == nil }
            case .appOpen:
                try await app.returnFromBackground()
                try #require(app.presented && app.monetization.appOpen.presenting, "App Open covers the tab")
                try await app.hosted.settle(wait)
                let ad = try #require(app.madeAds().first)
                await ad.close()
            case .nationAppOpen:
                app.open(.nation)
                try #require(try await app.shows(.nation), "S10 shows")
                try await app.hosted.settle(wait)
                try await app.returnFromBackground()
                try #require(app.presented && app.monetization.appOpen.presenting, "App Open covers the page")
                try await app.hosted.settle(wait)
                let ad = try #require(app.madeAds().first)
                await ad.close()
                try await app.hosted.settle(wait)
                try await app.back(.nation)
                try await app.until { app.hosted.element(Kind.nation.identifier) == nil }
            }
            #expect(try await app.bannerShows(), "the banner is back on the tab")
            try await app.hosted.settle(wait)
            let after = try Self.position(app.hosted, tab)
            // Every cover keeps the reading position: pages over the tabs (#3383), BA-6 hides via scroll restoration
            // (#3388), and App Open via the per-scene strip hold (#3389).
            #expect(abs(after.offset - before.offset) < 0.5, "\(tab) \(cover): the offset: \(before), then \(after)")
            #expect(abs(after.contentEnd - before.contentEnd) < 0.5 && after.stripTop == before.stripTop,
                    "\(tab) \(cover): the last block ends above the banner as before: \(before), then \(after)")
            #expect(app.banner.creates == creates, "the loaded banner: no new request")
        }

        @Test("PR-3, BA-5 (#3389): with two scenes, an App Open ad over the other scene lets the banner's scene release its strip as today; one over the banner's own scene keeps its strip and reading position")
        func BA_5_twoScenesAppOpenHoldsOnlyItsOwnScene() async throws {
            let app = try App(appOpen: true)
            defer { app.close() }
            let shell = try #require(app.launch.shell)
            let windowB = UUID()
            let sceneBToken = "other-scene"
            let seenB = SeenInsets()
            let hostedB = try HostedView(Host(monetization: app.monetization, window: windowB, scene: sceneBToken,
                                              shell: shell, launch: app.launch, seen: seenB),
                                         size: BannerLayoutTests.size)
            defer {
                app.monetization.bannerWindowDisappeared(windowB)
                hostedB.close()
            }
            let presenterB = ScenePresenter(token: sceneBToken) { [weak host = hostedB.host] in host }
            app.monetization.bannerWindowAppeared(windowB)
            try await app.until { app.launch.weatherSettled }
            try await app.activate()
            #expect(!app.presented, "the settled weather ended the cold launch")
            try #require(try await app.bannerShows(), "scene A owns the banner and shows it")
            #expect(app.hosted.element("shell-banner-strip") != nil && hostedB.element("shell-banner-strip") == nil,
                    "only scene A hosts the banner strip (BA-9)")

            let wait = StripReservation.quietMs + 300
            // 1. App Open presents over scene B: scene A is NOT covered by the ad, so it releases its strip as today.
            app.monetization.sceneResigned(app.presenter)
            app.monetization.appOpen.appEnteredBackground()
            app.monetization.sceneActivated(presenterB)
            try await app.hosted.settle(Int(AppOpenService.routeSettleMs) + 400)
            try #require(hostedB.host.presentedViewController != nil && app.monetization.appOpen.presentedToken == sceneBToken,
                         "App Open covers scene B")
            #expect(app.hosted.host.presentedViewController == nil, "scene A is not covered")
            try await app.hosted.settle(wait)
            #expect(app.monetization.bannerHeldForAppOpen && !app.monetization.bannerShown)
            #expect(app.reservation.reserved == nil && app.hosted.element("shell-banner-strip") == nil,
                    "scene A is not covered by scene B's App Open ad, so its strip is released")
            let adOnB = try #require(app.madeAds().last)
            await adOnB.close()
            try #require(try await app.bannerShows(), "scene A's banner returns once scene B's ad closes")
            try await app.hosted.settle(wait)
            try #require(app.reservation.reserved != nil, "scene A's strip is reserved again")

            // 2. Scroll scene A (Hourly) to its end; App Open now presents over scene A itself -> strip & offset kept.
            try await app.until(10) { Self.findTabScroll(app.hosted, .forecast) != nil }
            let scroll = try Self.tabScroll(app.hosted, .forecast)
            scroll.setContentOffset(CGPoint(x: 0, y: scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height),
                                    animated: false)
            try await app.hosted.settle(wait)
            let before = try Self.position(app.hosted, .forecast)
            let stripTop = try #require(before.stripTop)
            try #require(abs(before.contentEnd - stripTop) < 0.5 && before.offset > 100, "scene A read to its end: \(before)")
            let creates = app.banner.creates

            app.monetization.sceneResigned(presenterB)
            app.monetization.appOpen.appEnteredBackground()
            try await app.activate()
            try #require(app.presented && app.monetization.appOpen.presentedToken == app.presenter.token,
                         "App Open covers scene A")
            try await app.hosted.settle(wait)
            #expect(app.reservation.reserved != nil,
                    "scene A keeps its strip reservation while App Open covers it")
            #expect(!app.monetization.bannerShown, "banner creative is hidden under App Open")
            let adOnA = try #require(app.madeAds().last)
            await adOnA.close()
            #expect(try await app.bannerShows(), "scene A's banner returns at the close")
            try await app.hosted.settle(wait)
            let after = try Self.position(app.hosted, .forecast)
            #expect(abs(after.offset - before.offset) < 0.5, "offset unchanged: \(before), then \(after)")
            #expect(abs(after.contentEnd - before.contentEnd) < 0.5 && after.stripTop == before.stripTop,
                    "last block ends above the banner as before: \(before), then \(after)")
            #expect(app.banner.creates == creates, "no new banner request")
        }

        @Test("PR-3, BA-5 (#3389): a release queued right before a full-screen App Open modal covers the scene stays held while UIKit detaches the presenting view, and applies only after the close")
        func BA_5_aQueuedReleaseStaysHeldUnderAFullScreenAppOpenModal() async throws {
            let app = try App(appOpen: true)
            defer { app.close() }
            let shell = try #require(app.launch.shell)
            try await app.until { app.launch.weatherSettled }
            try await app.activate()
            try #require(try await app.bannerShows(), "the banner shows on the tab")
            let reserved = try #require(app.reservation.reserved)
            // Start the return's 500 ms settle period, then queue a popup release under a finger lifted at ~350 ms so
            // its 300 ms quiet timer falls due while the full-screen App Open modal covers the scene (and UIKit has
            // detached the presenting view from its window).
            app.monetization.sceneResigned(app.presenter)
            app.monetization.appOpen.appEnteredBackground()
            app.monetization.sceneActivated(app.presenter)
            try await app.hosted.settle(300)
            app.reservation.touchDown()
            shell.show(Popup(title: "날씨", lines: ["안내"], buttons: [.init(text: "확인", style: .dark)]))
            try await app.hosted.settle(50)
            app.reservation.touchUp()
            try await app.hosted.settle(300)
            try #require(app.presented && app.monetization.appOpen.presenting, "full-screen App Open modal covers the scene")
            try await app.hosted.settle(StripReservation.quietMs + 300)
            #expect(app.reservation.reserved == reserved,
                    "strip stays held under the full-screen modal even after the lift's quiet period and view detach")
            let ad = try #require(app.madeAds().first)
            await ad.close()
            try await app.hosted.settle(StripReservation.quietMs + 300)
            #expect(app.reservation.reserved == nil, "the pending popup release applies once the ad closes and its quiet period passes")
        }

        /// State for #3388 BA-6 scroll-restoration hosted tests on a scrolling tab page.
        @MainActor @Observable final class HideHostState {
            var tabHides = false
            var tabOverlay = false
            var rowCount = 60
        }

        struct ScrollHideHost: View {
            let shell: ShellModel
            let banner: BannerLayoutTests.Banner
            let reservation: StripReservation
            let state: HideHostState

            var body: some View {
                let hides = state.tabHides
                let hasOverlay = state.tabOverlay
                let count = state.rowCount
                ShellFrame(model: shell, insets: BannerLayoutTests.insets, content: { _ in
                    TodayWeather.TabContent(
                        page: AnyView(ScrollView {
                            VStack(spacing: 0) {
                                ForEach(0..<count, id: \.self) { i in
                                    Color.gray.opacity(0.2).frame(height: 44).overlay(Text("row \(i)"))
                                        .accessibilityElement(children: .combine)
                                        .accessibilityIdentifier("test-row-\(i)")
                                }
                            }
                        }),
                        overlay: hasOverlay ? AnyView(Color.black.opacity(0.3).accessibilityIdentifier("test-loading")) : nil,
                        hidesBanner: hides
                    )
                }, banner: banner.shell, reservation: reservation)
                    .environment(\.locale, Locale(identifier: "ko_KR"))
                    .ignoresSafeArea()
            }
        }

        @Test("BA-6 (#3388): popup, loading overlay, share sheet, editing and keyboard restore a tab's end scroll position on return")
        func BA_6_scrollPositionRestoresAfterPopupOverlayShareSheetEditingAndKeyboard() async throws {
            let banner = BannerLayoutTests.Banner()
            banner.shown = true
            let reservation = StripReservation()
            let state = HideHostState()
            let shell = ShellFixture.shell()
            let hosted = try HostedView(ScrollHideHost(shell: shell, banner: banner, reservation: reservation, state: state),
                                        size: BannerLayoutTests.size)
            defer { hosted.close() }
            try await BannerLayoutTests.until(hosted) { hosted.element("test-banner") != nil }
            try await hosted.settle()

            let scroll = try BannerLayoutTests.pageScroll(hosted)
            let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
            scroll.setContentOffset(CGPoint(x: 0, y: end), animated: false)
            let quiet = StripReservation.quietMs + 300
            try await hosted.settle(quiet)
            let stripTop = try BannerLayoutTests.frame(hosted, "shell-banner-strip").minY
            let lastBefore = try BannerLayoutTests.frame(hosted, "test-row-59")
            try #require(abs(lastBefore.maxY - stripTop) < 1.0 && end > 100, "starts at exact end above banner")

            func verifyRestored(_ label: String) async throws {
                try await BannerLayoutTests.until(hosted) { reservation.reserved != nil && hosted.element("shell-banner-strip") != nil }
                try await hosted.settle(quiet)
                let lastAfter = try BannerLayoutTests.frame(hosted, "test-row-59")
                #expect(abs(scroll.contentOffset.y - end) < 1.0, "\(label): offset restored (\(scroll.contentOffset.y) vs \(end))")
                #expect(abs(lastAfter.maxY - stripTop) < 1.0, "\(label): last row whole above banner (\(lastAfter.maxY) vs \(stripTop))")
            }

            // 1. Shell popup (> 300 ms).
            shell.show(Popup(title: "알림", lines: ["테스트"], buttons: [.init(text: "확인", style: .dark)]))
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            #expect(scroll.contentOffset.y < end - 10, "popup release clamped offset")
            try hosted.tap("popup-button-0")
            try await verifyRestored("popup")

            // 2. Loading overlay (`tab.overlay != nil`, > 300 ms).
            state.tabOverlay = true
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            state.tabOverlay = false
            try await verifyRestored("loading overlay")

            // 3. Share sheet (`banner.covered`, > 300 ms).
            banner.covered = true
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            banner.covered = false
            try await verifyRestored("share sheet")

            // 4. S02 editing (`tab.hidesBanner`, > 300 ms).
            state.tabHides = true
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            state.tabHides = false
            try await verifyRestored("editing")

            // 5. Keyboard open (> 300 ms) and close without scrolling.
            let probe = try #require(BannerLayoutTests.probe(in: hosted.window))
            let kb = CGRect(x: 0, y: BannerLayoutTests.size.height - 336, width: BannerLayoutTests.size.width, height: 336)
            probe.keyboardMoved(to: hosted.window.convert(kb, to: hosted.window.screen.coordinateSpace), source: .none)
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            probe.keyboardMoved(to: nil, source: .none)
            try await verifyRestored("keyboard")
        }

        @Test("BA-6 (#3388): partial clamp restores exact offset, middle is unchanged, manual scroll and tab switch clear pending restore")
        func BA_6_scrollRestoreEdgeCases() async throws {
            let banner = BannerLayoutTests.Banner()
            banner.shown = true
            let reservation = StripReservation()
            let state = HideHostState()
            let shell = ShellFixture.shell()
            let hosted = try HostedView(ScrollHideHost(shell: shell, banner: banner, reservation: reservation, state: state),
                                        size: BannerLayoutTests.size)
            defer { hosted.close() }
            try await BannerLayoutTests.until(hosted) { hosted.element("test-banner") != nil }
            try await hosted.settle()
            let quiet = StripReservation.quietMs + 300

            let scroll = try BannerLayoutTests.pageScroll(hosted)
            let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)

            // 1. Partially clamped (20 pt above end, less than 54 pt strip).
            let partial = end - 20
            scroll.setContentOffset(CGPoint(x: 0, y: partial), animated: false)
            try await hosted.settle(quiet)
            state.tabHides = true
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            #expect(scroll.contentOffset.y < partial - 10, "partially clamped on release")
            state.tabHides = false
            try await BannerLayoutTests.until(hosted) { reservation.reserved != nil }
            try await hosted.settle(quiet)
            #expect(abs(scroll.contentOffset.y - partial) < 1.0, "exact pre-release offset restored: \(scroll.contentOffset.y) vs \(partial)")

            // 2. Middle of page: unchanged on return.
            let middle: CGFloat = 300
            scroll.setContentOffset(CGPoint(x: 0, y: middle), animated: false)
            try await hosted.settle(quiet)
            state.tabHides = true
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            state.tabHides = false
            try await BannerLayoutTests.until(hosted) { reservation.reserved != nil }
            try await hosted.settle(quiet)
            #expect(abs(scroll.contentOffset.y - middle) < 1.0, "middle offset unchanged")

            // 3. Manual scroll while hidden clears pending restore (no jump on return).
            scroll.setContentOffset(CGPoint(x: 0, y: end), animated: false)
            try await hosted.settle(quiet)
            state.tabHides = true
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            let clamped = scroll.contentOffset.y
            scroll.setContentOffset(CGPoint(x: 0, y: clamped - 120), animated: false)
            try await hosted.settle()
            scroll.setContentOffset(CGPoint(x: 0, y: clamped), animated: false)
            try await hosted.settle()
            state.tabHides = false
            try await BannerLayoutTests.until(hosted) { reservation.reserved != nil }
            try await hosted.settle(quiet)
            #expect(abs(scroll.contentOffset.y - clamped) < 1.0, "manual scroll while hidden cleared restore: \(scroll.contentOffset.y) vs \(clamped)")

            // 4. Tab switch while hidden starts the new tab at 0 with no stale restore.
            scroll.setContentOffset(CGPoint(x: 0, y: end), animated: false)
            try await hosted.settle(quiet)
            state.tabHides = true
            try await BannerLayoutTests.until(hosted) { reservation.reserved == nil }
            try await hosted.settle(quiet)
            shell.select(.dailyforecast)
            state.tabHides = false
            try await BannerLayoutTests.until(hosted) { reservation.reserved != nil }
            try await hosted.settle(quiet)
            let newScroll = try BannerLayoutTests.pageScroll(hosted)
            let topOffset = -newScroll.adjustedContentInset.top
            #expect(abs(newScroll.contentOffset.y - topOffset) < 1.0,
                    "new tab starts at top with no stale restore: \(newScroll.contentOffset.y) vs \(topOffset)")
        }

        /// The topmost vertical scroll view at the middle of the window: the page's.
        static func pageScroll(_ hosted: HostedView) -> UIScrollView? {
            var view = hosted.window.hitTest(CGPoint(x: hosted.window.bounds.midX, y: hosted.window.bounds.midY), with: nil)
            while let current = view, !(current is UIScrollView) { view = current.superview }
            return view as? UIScrollView
        }

        /// #3383's captures with Google's demo banner (network; `TEST_RUNNER_TW_BANNER_CAPTURE=1`): the Hourly tab with the
        /// banner, the warnings page scrolled into its list (no banner, no strip), the tab again after the page's back
        /// button (the banner back, the same banner) and the units page (no banner). Each picture is taken before its
        /// expectations, so a run of the old rule keeps what it showed. As `BottomAreaCaptureTests`, each capture prints
        /// `CAPTURE-SCREEN <name>` and holds the screen for `TEST_RUNNER_TW_CAPTURE_PAUSE` seconds for a whole-screen
        /// capture from outside.
        @Test(.enabled(if: BannerSwitchSmokeTests.enabled))
        func BA_6_captureTheWarningsPageWithGooglesDemoBanner() async throws {
            let app = try App(googleAds: true)
            defer { app.close() }
            app.hosted.window.makeKey()
            for _ in 0..<300 where !app.monetization.bannerShown { try await Task.sleep(for: .milliseconds(200)) }
            try #require(app.monetization.bannerShown && app.monetization.banner?.view != nil, "a Google test banner loaded and shows")
            try await app.hosted.settle(800)
            let view = try #require(app.monetization.banner?.view)
            try BottomAreaCaptureTests.capture(app.hosted, "page-over-tabs-1-tab")
            app.open(.warnings)
            try #require(try await app.shows(.warnings))
            try await app.until { app.hosted.element("nation-card-0") != nil }
            if let scroll = Self.pageScroll(app.hosted) {
                let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
                scroll.setContentOffset(CGPoint(x: 0, y: min(end, 220)), animated: false)
            }
            try await app.hosted.settle(800)
            try BottomAreaCaptureTests.capture(app.hosted, "page-over-tabs-2-warnings")
            #expect(!app.monetization.bannerShown, "no banner on the warnings page")
            #expect(app.hosted.element("admob-banner") == nil && app.hosted.element("shell-banner-strip") == nil,
                    "no banner view and no strip over the page")
            #expect(view.window == nil, "the SDK's banner view is in no window")
            try await app.back(.warnings)
            for _ in 0..<100 where !app.monetization.bannerShown { try await Task.sleep(for: .milliseconds(100)) }
            try await app.hosted.settle(800)
            try BottomAreaCaptureTests.capture(app.hosted, "page-over-tabs-3-tab-after-close")
            #expect(app.monetization.bannerShown && app.hosted.element("admob-banner") != nil, "the banner is back above the menu")
            #expect(app.monetization.banner?.view === view, "the banner that was loaded: no new request")
            app.open(.units)
            try #require(try await app.shows(.units))
            try await app.hosted.settle(800)
            try BottomAreaCaptureTests.capture(app.hosted, "page-over-tabs-4-settings")
            #expect(!app.monetization.bannerShown, "no banner on the units page")
            #expect(app.hosted.element("admob-banner") == nil && app.hosted.element("shell-banner-strip") == nil,
                    "no banner view and no strip over the page")
            print("PAGE-OVER-TABS capture shown=\(app.monetization.bannerShown) \(try BottomAreaCaptureTests.output().path)")
        }
    }
}
