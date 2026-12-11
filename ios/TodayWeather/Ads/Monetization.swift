import FirebaseCrashlytics
import Foundation
import os
import SwiftUI
import TWDomain
import TWResources
import UIKit

/// Ads, usage analytics and crash reporting of the app (IN-15, #2964): the Cordova `Monetization`, `TwAds` and the
/// emi AdMob adapter, connected to the shell (IN-07).
///
/// - Usage analytics (`UsageAnalytics`) applies the stored choice, else the default of the device region (on outside the
///   EEA, the United Kingdom and Switzerland, 2026-11-24), when the shell is created (after the Cordova migration, after
///   `AnalyticsGuard` turned collection off); the menu's 이용 통계 row changes it.
/// - The ads start when the shell first shows a tab, as TabCtrl's `TwAds.init()` (S01 comes first, IN-10): Remote
///   Config and UMP gate the anchored banner in its strip above the menu (#3211, #3261, `tw_app_banner_enabled`).
///   `tw_banner_enabled` gates every format. A build without a valid AdMob app ID and banner unit (`AdsSettings`)
///   requests no ads. #3263 (iOS 2.2.0) retired the native cards and the forecast interstitial: tab switches navigate
///   directly and no page holds an ad slot.
/// - App Open (#3260, `tw_app_open_enabled`, off by default) has one owner here, the app's, not a scene's
///   (`appOpen`): scenes register as presenters while foreground-active (`sceneActivated`, `sceneResigned`,
///   `sceneDisconnected`), the app's background and the entry routes reach its entries, and every Remote Config
///   activation reaches its reader. A build without a usable App Open unit requests none.
/// - Events carry `traffic_type`: `development` for test units, else `internal` for builds with a provisioning profile
///   (Xcode, ad hoc) or TestFlight's receipt, and `production` for App Store installs (#3228, `InstallSource`).
/// - Crashlytics collects crash reports with a configured Firebase app, independent of the analytics choice, as in
///   the Cordova build.
@MainActor
@Observable
final class Monetization {
    static let shared: Monetization = {
        let log = Logger(subsystem: "net.wizardfactory.todayweather", category: "monetization")
        let settings = AdsSettings.current
        let install = InstallSource.read()
        let trafficType = AdsSettings.trafficType(settings, install: install)
        log.notice("""
            traffic_type \(trafficType, privacy: .public) (provisioning profile \(install.provisioned, privacy: .public), \
            sandbox receipt \(install.sandboxReceipt, privacy: .public))
            """)
        // The choice is handed back to a fallback Cordova build at every write (IN-17). Without a stored choice the
        // device's region setting decides (not the app's language; `AnalyticsRegion`).
        return Monetization(analytics: UsageAnalytics(sdk: FirebaseAnalyticsSdk(), records: HandBackConsentRecords.app,
                                                      trafficType: trafficType,
                                                      region: Locale.current.region?.identifier,
                                                      log: { log.notice("\($0, privacy: .public)") }),
                            settings: settings)
    }()

    /// The anchored banner shows in its strip below the menu (#3211, #3261).
    private(set) var bannerShown = false
    /// The anchored banner wants a strip: the owning window's shell reserves one when it fits (#3261, BA-3).
    private(set) var bannerWanted = false
    /// Sheets over the app that the shell does not draw (the share sheet): the banner hides under them (#3261, BA-6).
    private(set) var bannerCovers = 0
    /// Counts the banner's owners (BA-9): the owning window's shell reports its strip again to each new owner.
    private(set) var bannerOwnerGeneration = 0
    @ObservationIgnored private(set) var banner: AdMobBanner?
    /// Observed: a window's shell that asked before the ads started (no banner then) asks again once they have (#3261).
    private var twAds: TwAds?
    @ObservationIgnored private var sessionStart: Int64?
    /// The windows that can show the banner, in the order they appeared; the first one shows it (CODEX-3211-3: one
    /// `BannerView` cannot be in two iPad windows).
    private var bannerWindows: [UUID] = []
    /// The adaptive banner's height for a strip width (Google's; hosted tests give their own).
    @ObservationIgnored var bannerHeight: @MainActor (Int) -> Int = { AdMobBanner.height(forWidth: $0) }
    @ObservationIgnored let analytics: UsageAnalytics
    @ObservationIgnored private let settings: AdsSettings?
    @ObservationIgnored var readTracking: @MainActor () -> TrackingStatus = { GoogleAdsPlatform.trackingStatus }
    /// Remote Config of the ads: Firebase's with a configured app, else none (the defaults). Tests give fixed values.
    @ObservationIgnored var configSource: @MainActor () -> (any BannerConfigSource)? = {
        AnalyticsGuard.firebaseConfigured ? FirebaseBannerConfigSource() : nil
    }
    @ObservationIgnored private let openURL: @MainActor (URL) -> Void
    /// The time and the timers of the ads (the banner's delay and spacing, Remote Config's and UMP's deadlines, App
    /// Open's settle period): the continuous clock in the app; hosted tests give a virtual one.
    @ObservationIgnored private let clock: any AdsClock
    @ObservationIgnored private let log = Logger(subsystem: "net.wizardfactory.todayweather", category: "admob")
    @ObservationIgnored private var consent: AdsConsent?
    @ObservationIgnored private var config: RemoteBannerConfig?
    @ObservationIgnored private var platform: (any AdsPlatform)?
    /// UMP and the Ads SDK: Google's in the app; hosted tests give a fixture (no network).
    @ObservationIgnored private let makePlatform: @MainActor () -> any AdsPlatform
    /// The anchored banner's adapter: nil, Google's (`AdMobBanner`); hosted tests give a fixture (no SDK request).
    @ObservationIgnored private let makeBannerAdapter: (@MainActor () -> any BannerAdapter)?
    @ObservationIgnored private var windowStarted = false
    @ObservationIgnored private var privacyFormOpen = false
    @ObservationIgnored private var previousPersonalization: Bool?
    @ObservationIgnored private var lastEvaluatedTracking: TrackingStatus?
    @ObservationIgnored private weak var shell: ShellModel?
    /// App Open's one owner in the process (#3260): its coordinator, allowance, entries and Remote Config reader.
    @ObservationIgnored private(set) var appOpen: AppOpenService!
    /// First-use setup has finished (the tabs show); nil before the migration. `connect` reads it from the app's launch.
    @ObservationIgnored var setupDone: @MainActor () -> Bool? = { nil }
    /// The selected place's first weather load has settled (held, or the retry prompt); `connect` reads it from the
    /// app's launch.
    @ObservationIgnored var weatherSettledNow: @MainActor () -> Bool = { false }
    @ObservationIgnored private var backgroundObserver: NSObjectProtocol?
    @ObservationIgnored private var weatherSettledSeen = false

    /// `settings` nil: no ads. `openURL` opens the policy pages (the system browser).
    init(analytics: UsageAnalytics, settings: AdsSettings?,
         openURL: @escaping @MainActor (URL) -> Void = { HandOff.open($0) },
         appOpenDirectory folder: URL = Monetization.appOpenDirectory, appOpenRequest: AppOpenRequest? = nil,
         platform makePlatform: @escaping @MainActor () -> any AdsPlatform = { GoogleAdsPlatform() },
         bannerAdapter makeBannerAdapter: (@MainActor () -> any BannerAdapter)? = nil,
         clock: any AdsClock = MainClock()) {
        self.clock = clock
        self.makePlatform = makePlatform
        self.makeBannerAdapter = makeBannerAdapter
        self.analytics = analytics
        self.settings = settings
        self.openURL = openURL
        appOpen = makeAppOpen(settings, folder: folder, request: appOpenRequest)
    }

    /// The hand-off mark App Open keeps across the end of the process (E-9): the scene session the app left from.
    static let appOpenHandoffKey = "TWAppOpenHandoffSession"
    /// The folder of App Open's allowance record (`Library/Application Support/AppOpen`); tests give their own.
    static let appOpenDirectory = URL.applicationSupportDirectory.appendingPathComponent("AppOpen", isDirectory: true)

    /// App Open's owner (#3260). Its allowance is `app-open-day.json` in `folder`. Debug builds use Google's App Open
    /// demo unit, Release `TW_ADMOB_APP_OPEN_IOS`.
    private func makeAppOpen(_ settings: AdsSettings?, folder: URL, request: AppOpenRequest?) -> AppOpenService {
        let unit = settings?.appOpenUnit
        let defaults = UserDefaults.standard
        let key = Self.appOpenHandoffKey
        let clock = self.clock
        let entries = AppOpenEntries(loadMark: { defaults.string(forKey: key) }, saveMark: { session in
            if let session { defaults.set(session, forKey: key) } else { defaults.removeObject(forKey: key) }
        })
        let service = AppOpenService(
            request: request ?? GoogleAppOpenCreative.request(unitID: unit ?? "",
                                                              makeRequest: { [weak self] in self?.platform?.makeRequest() }),
            allowance: AppOpenAllowanceFile(directory: folder).allowance(), entries: entries, config: AppOpenRemoteConfig(),
            canRequestAds: { [weak self] in self?.consent?.permitsRequests ?? false },
            unitUsable: AppOpenPolicy.unitUsable(unit, release: settings?.releaseAds ?? true),
            today: { DailyAllowance.today() }, clock: { clock.nowMs }, draw: { Int.random(in: 0..<100) },
            track: { [weak self] name, params in self?.trackAd(name, params) },
            setupDone: { [weak self] in self?.setupDone() ?? nil },
            weatherSettledNow: { [weak self] in self?.weatherSettledNow() ?? false },
            scheduler: clock)
        // PR-4 (#3372, #3376): the banner hides with the reservation and its hold ends with the presentation, at the
        // SDK's close report, a presentation error, or when the presenting scene disconnects; no interaction is needed.
        service.holdBanner { [weak self] in self?.twAds }
        return service
    }

    /// An ad event through the schema, with its lifecycle line in the log.
    @discardableResult
    private func trackAd(_ name: String, _ params: [String: AnalyticsValue]) -> Bool {
        if name == "ad_lifecycle", case let .text(format) = params["ad_format"], case let .text(action) = params["action"] {
            log.notice("\(format, privacy: .public) \(action, privacy: .public)")
        }
        return analytics.track(name, params)
    }

    // MARK: App Open entries (#3260)

    /// A scene became foreground-active: it presents App Open from now on, and takes the app's entry if this is one.
    func sceneActivated(_ presenter: any AppOpenPresenter) {
        appOpen.activated(presenter)
    }

    /// A scene resigned active: it presents no more.
    func sceneResigned(_ presenter: any AppOpenPresenter) {
        appOpen.detach(presenter)
    }

    /// A scene disconnected (`UISceneDelegate.sceneDidDisconnect`, #3376): ends any active App Open presentation
    /// started from that scene's token so `presenting` and the banner hold do not outlive the scene.
    func sceneDisconnected(token: String) {
        appOpen.sceneDisconnected(token: token)
    }

    /// The entry comes from a widget, a notification or a link (E-8).
    func appOpenRouted(_ route: EntryRoute) {
        appOpen.routed(route)
    }

    /// A deliberate weather interaction (a touch, a key press, a scroll, a tab change): an entry waiting for its
    /// evaluation and a cold launch's window end (PR-1, PR-2). Touches on the App Open ad itself are not the weather's. The
    /// banner does not depend on it: its hold ends with the presentation (PR-4, #3372).
    func userInteracted() {
        guard !appOpen.presenting else { return }
        appOpen.interacted()
    }

    /// The banner is held for a presented App Open ad (tests).
    var bannerHeldForAppOpen: Bool { twAds?.heldForFullScreen == true }

    /// Tab changes, by any input and from any page, are deliberate interactions (PR-1, PR-2).
    private func observeSelection(_ shell: ShellModel) {
        _ = withObservationTracking { shell.selectionRevision } onChange: { [weak self, weak shell] in
            Task { @MainActor in
                guard let self, let shell, self.shell === shell else { return }
                self.userInteracted()
                self.observeSelection(shell)
            }
        }
    }

    /// The cold launch's window closes when the selected place's first weather load settles (AO-6 … AO-6b); the owner
    /// also reads it at each decision, so this signal may come late.
    private func observeWeatherSettled() {
        let settled = withObservationTracking { weatherSettledNow() } onChange: { [weak self] in
            Task { @MainActor in
                guard let self, !self.weatherSettledSeen else { return }
                self.observeWeatherSettled()
            }
        }
        guard settled else { return }
        // Once per process: the cold window never opens again.
        weatherSettledSeen = true
        appOpen.weatherSettled()
    }

    /// Connects to the app's launch: each new shell gets the analytics choice, the menu rows and the screens. The
    /// previous `onShell` hook keeps running first.
    func connect(_ launch: AppLaunch) {
        pageScreen = { [weak launch] in launch?.pageScreen }
        setupDone = { [weak launch] in launch?.setupDone }
        weatherSettledNow = { [weak launch] in launch?.weatherSettled ?? false }
        observeWeatherSettled()
        // E-2: the app is in the background once every scene is.
        backgroundObserver = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification,
                                                                    object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.appOpen.appEnteredBackground() }
        }
        let previous = launch.onShell
        launch.onShell = { [weak self] shell in
            previous(shell)
            self?.attach(shell, observeInitialScreen: false)
        }
        let initial = launch.onInitialScreen
        launch.onInitialScreen = { [weak self] shell in
            initial(shell)
            self?.observeScreens(shell)
        }
    }

    func uiStarted() {
        windowStarted = true
        // The banner's `tw_banner_delay_seconds` counts from the window's appearance (`sessionStart` of TwAds).
        if sessionStart == nil { sessionStart = clock.nowMs }
        startAdsIfShown()
    }

    /// A window's root appeared; the first window still open shows the banner.
    func bannerWindowAppeared(_ window: UUID) {
        let owner = bannerWindows.first
        if !bannerWindows.contains(window) { bannerWindows.append(window) }
        ownerMaybeChanged(from: owner)
        refreshEligibility()
    }

    func bannerWindowDisappeared(_ window: UUID) {
        let owner = bannerWindows.first
        bannerWindows.removeAll { $0 == window }
        ownerMaybeChanged(from: owner)
        // CODEX-3211-7: without a window nothing can show the banner, so it is not requested.
        refreshEligibility()
    }

    /// BA-9 (#3261): only the owning window hosts the banner view; another owner gets a new banner for its own strip.
    private func ownerMaybeChanged(from owner: UUID?) {
        guard let owner, bannerWindows.first != owner else { return }
        twAds?.ownerChanged()
        bannerOwnerGeneration += 1
    }

    /// Whether `window` is the one that shows the banner.
    func showsBanner(in window: UUID) -> Bool { bannerWindows.first == window }

    /// The banner for `ShellView(banner:)` of `window` while that window owns it and a banner unit is configured; nil:
    /// no strip in that window (#3261). `scene` is the scene session's persistent identifier (App Open's presenter
    /// token, #3389): while an App Open ad covers that scene, its strip reservation is held unchanged.
    func shellBanner(for window: UUID, scene: String? = nil) -> ShellBanner? {
        guard showsBanner(in: window), let twAds else { return nil }
        let content: AnyView = banner.map { AnyView(BannerSlot(banner: $0)) } ?? AnyView(EmptyView())
        let generation = bannerOwnerGeneration
        let presentation = scene.map { appOpen.presentation(for: $0) }
        return ShellBanner(wanted: bannerWanted, shown: bannerShown, covered: bannerCovers > 0, generation: generation,
                           height: bannerHeight,
                           place: { [weak self, weak twAds] slot, reserved, covered in
                               // CODEX-3269-3: a window that no longer owns the banner (or an earlier owner's report)
                               // cannot overwrite the owner's strip.
                               guard let self, self.showsBanner(in: window), self.bannerOwnerGeneration == generation else { return }
                               twAds?.place(slot: slot, reserved: reserved, covered: covered)
                           },
                           wants: { [weak self, weak twAds] in
                               // The banner's own answer now, not the value a view read (CODEX-3387-6); none for a
                               // window that no longer owns it.
                               guard let self, self.showsBanner(in: window), self.bannerOwnerGeneration == generation else { return false }
                               return twAds?.wanted ?? false
                           },
                           withdraw: { [weak self, weak twAds] in
                               // An earlier owner's report was dropped with its owner (`TwAds.ownerChanged`).
                               guard let self, self.showsBanner(in: window), self.bannerOwnerGeneration == generation else { return }
                               twAds?.withdrawReport()
                           },
                           presentation: presentation,
                           content: content)
    }

    /// A sheet or full-screen ad the shell does not draw starts (`true`) or ends (`false`) over the app: the banner
    /// hides under it (#3261, BA-6), decided in this same call (CODEX-3269-5).
    func coverBanner(_ covering: Bool) {
        bannerCovers = max(0, bannerCovers + (covering ? 1 : -1))
        twAds?.setAppCovered(bannerCovers > 0)
    }

    /// An analytics event of the schema (`Monetization.track`): the weather path's `weather_fetch` and `weather_load`
    /// (`AppLaunch.weatherTelemetry`); IN-10 and IN-11 add the place and location events.
    @discardableResult
    func track(_ name: String, _ params: [String: AnalyticsValue]) -> Bool {
        analytics.track(name, params)
    }

    /// The Cordova state name of the page over the tabs (IN-12's settings pages, IN-13's nationwide pages), nil while
    /// the tabs show; `connect` reads it from the app's launch (`AppLaunch.pageScreen`).
    var pageScreen: @MainActor () -> String? = { nil }

    func refreshTrackingStatus() {
        let status = readTracking()
        shell?.trackingStatus = status
        if let last = lastEvaluatedTracking, last != status, platform != nil, config != nil, consent != nil {
            refreshEligibility()
        } else if status != .authorized {
            analytics.setAdMeasurementConsent(.denied)
        }
    }

    /// A new shell: the stored analytics choice applies, and the privacy rows and the screens connect.
    func attach(_ shell: ShellModel, observeInitialScreen: Bool = true) {
        self.shell = shell
        if AnalyticsGuard.firebaseConfigured {
            // Crash reports, as the Cordova build's Crashlytics plugin collected them (on by default, independent of
            // the analytics choice); Crashlytics itself starts with `FirebaseApp.configure()`.
            _ = Crashlytics.crashlytics()
        }
        analytics.start()
        shell.analyticsAllowed = analytics.choice
        shell.onMenuOpen = { [weak self] in self?.refreshTrackingStatus() }
        analytics.onChoiceChange = { [weak shell] in shell?.analyticsAllowed = $0 }
        let previous = shell.onMenuRow
        shell.onMenuRow = { [weak self, weak shell] row in
            guard let self, let shell else { return previous(row) }
            switch row {
            case .analytics: chooseAnalytics(shell)
            case .adPrivacy: openAdPrivacy(shell)
            case .trackingPermission:
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            case .privacyPolicy: openPolicy("privacy", shell)
            case .terms: openPolicy("terms", shell)
            default: previous(row)
            }
        }
        if observeInitialScreen { observeScreens(shell) }
        observeSelection(shell)
    }

    // MARK: Screens

    /// `$stateChangeSuccess` with the Cordova state names: S01 is `start`, the tabs `tab.<name>`, a settings page over
    /// the tabs `units` or `setting-radio` (IN-12; the Android `screenName`).
    private func observeScreens(_ shell: ShellModel) {
        refreshTrackingStatus()
        let screen = withObservationTracking {
            (shell.screen, shell.selected, pageScreen())
        } onChange: { [weak self, weak shell] in
            Task { @MainActor in
                guard let self, let shell, self.shell === shell else { return }
                self.observeScreens(shell)
            }
        }
        switch screen.0 {
        case .start: analytics.screen("start")
        case .tab: analytics.screen(screen.2 ?? "tab.\(screen.1.rawValue)")
        }
        startAdsIfShown()
    }

    // MARK: Ads

    private func startAdsIfShown() {
        guard consent == nil, windowStarted, let shell, case .tab = shell.screen, let settings else { return }
        let platform = makePlatform()
        let analytics = self.analytics
        let log = self.log
        let source = configSource()
        (platform as? GoogleAdsPlatform)?.onTrackingRead = { [weak shell] status in
            if shell?.trackingStatus != status { shell?.trackingStatus = status }
        }
        let config = RemoteBannerConfig(source: source, clock: clock, log: { log.notice("\($0, privacy: .public)") })
        self.platform = platform
        self.config = config
        let trackAd: (String, [String: AnalyticsValue]) -> Bool = { [weak self] name, params in
            self?.trackAd(name, params) ?? false
        }
        // #3260: every activation this configuration reads reaches App Open's reader, also after the 12-second deadline.
        config.onActivated = { [weak self] values in self?.appOpen.config.activated(values) }
        // Every ad-serving build has the banner's unit (`AdsSettings`, #3263).
        let unit = settings.bannerUnit
        let adapter: any BannerAdapter
        if let makeBannerAdapter {
            adapter = makeBannerAdapter()
        } else {
            // AdMobBanner logs its own lifecycle lines; TwAds' show and hide go through `trackAd`.
            let banner = AdMobBanner(unitID: unit, platform: platform, track: { name, params in analytics.track(name, params) },
                                     // E-10: the return from the advertiser is no App Open entry.
                                     handoffs: appOpen.entries)
            self.banner = banner
            adapter = banner
        }
        let ads = TwAds(adapter: adapter, config: config, clock: clock, sessionStart: sessionStart ?? clock.nowMs,
                        track: { name, params in _ = trackAd(name, params) },
                        log: { log.notice("\($0, privacy: .public)") })
        ads.onShownChange = { [weak self] in self?.bannerShown = $0 }
        ads.onWantedChange = { [weak self] in self?.bannerWanted = $0 }
        twAds = ads
        config.onChange = { [weak self] in
            self?.twAds?.configChanged()
            self?.refreshEligibility()
        }
        let consent = AdsConsent(platform: platform, releaseAds: settings.releaseAds, clock: clock,
                                 track: { name, params in analytics.track(name, params) },
                                 log: { log.notice("\($0, privacy: .public)") },
                                 onReady: { [weak self] status in
                                     analytics.setAdTrackingStatus(status.name)
                                     // The Ads SDK has started and UMP answered: App Open may load (#3260).
                                     self?.appOpen.sdkReady()
                                     self?.refreshEligibility()
                                 })
        self.consent = consent
        config.load()
        consent.start()
    }

    /// A changed ATT/TCF choice invalidates previously loaded creatives even when ads remain permitted,
    /// and keeps Firebase Analytics' separate ad-measurement consent (`ad_storage`, `ad_user_data`; `#3409`) in sync.
    func refreshEligibility() {
        guard let platform, config != nil, let consent else { return }
        let (tracking, record) = platform.privacyState()
        lastEvaluatedTracking = tracking
        analytics.setAdTrackingStatus(tracking.name)
        if tracking != .authorized {
            // Always revoke immediately when ATT is not authorized, even while the UMP privacy form is open (AGY-GEMINI-3417-01).
            analytics.setAdMeasurementConsent(.denied)
        } else if !privacyFormOpen {
            let adConsent = AdRequestRule.adMeasurementConsent(tracking: tracking, consent: record,
                                                               umpResolved: consent.hasResolvedUmpConsent,
                                                               collectsByDefault: analytics.collectsByDefault)
            analytics.setAdMeasurementConsent(adConsent)
        }
        let personalized = AdRequestRule.personalized(tracking, record)
        if previousPersonalization != personalized {
            // The banner's request carries the old choice: a new one loads with the current choice.
            twAds?.setPermitted(false)
            // So does a loaded App Open ad (#3260).
            if previousPersonalization != nil { appOpen.requestRuleChanged() }
            previousPersonalization = personalized
        }
        let permitted = consent.permitsRequests && !privacyFormOpen
        // The banner has its own switch and delay (TwAds); it shares this consent and privacy-form gate, and needs a
        // window to show in.
        twAds?.setPermitted(permitted && !bannerWindows.isEmpty)
        // App Open reads its own gates now: consent, the privacy form, the latest activation (no deadline).
        appOpen.refresh()
    }

    // MARK: Menu rows

    /// 이용 통계: the Ionic popup. Where analytics is on by default (2026-11-24) it says so and offers 끄기 and 켜기;
    /// in the EEA, the United Kingdom, Switzerland and an unknown region it asks for consent as before, with 거부 / 철회
    /// and 동의. Off writes "false", on writes "true"; a choice that could not be saved shows `LOC_PRIVACY_SAVE_FAILED`.
    /// The menu stays open. The native texts come from `ios/Support/native-strings.json`.
    private func chooseAnalytics(_ shell: ShellModel) {
        let catalog = Catalog(code: shell.locale.catalog)
        let choose: (Bool) -> Void = { [weak self, weak shell] value in
            guard let self, let shell, !self.analytics.setCollectionEnabled(value) else { return }
            shell.show(Popup(title: "TodayWeather", lines: [catalog("LOC_PRIVACY_SAVE_FAILED")],
                             buttons: [.init(text: catalog("LOC_OK"), style: .positive)]))
        }
        let onByDefault = analytics.collectsByDefault
        let (detail, off, on) = onByDefault
            ? ("LOC_ANALYTICS_DETAIL_ON_BY_DEFAULT", "LOC_ANALYTICS_TURN_OFF", "LOC_ANALYTICS_TURN_ON")
            : ("LOC_ANALYTICS_DETAIL", "LOC_ANALYTICS_DENY", "LOC_ANALYTICS_ALLOW")
        shell.show(Popup(title: catalog("LOC_ANALYTICS_CHOICE"), lines: [catalog(detail)],
                         buttons: [.init(text: catalog(off), action: { choose(false) }),
                                   .init(text: catalog(on), action: { choose(true) })]))
    }

    /// 광고 개인정보 선택: UMP's privacy options form, or `LOC_AD_PRIVACY_UNAVAILABLE`.
    private func openAdPrivacy(_ shell: ShellModel) {
        let unavailable: @MainActor () -> Void = { [weak shell] in
            guard let shell else { return }
            let catalog = Catalog(code: shell.locale.catalog)
            shell.show(Popup(title: "TodayWeather", lines: [catalog("LOC_AD_PRIVACY_UNAVAILABLE")],
                             buttons: [.init(text: catalog("LOC_OK"), style: .positive)]))
        }
        guard let consent else {
            log.notice("privacy ad_choices not_started form_unavailable")
            return unavailable()
        }
        privacyFormOpen = true
        // AO-7, E-9: the form is App Open's process-level gate, and a hand-off while it shows.
        appOpen.privacyFormChanged(open: true)
        let handoff = appOpen.entries.begin(.sheet)
        refreshEligibility()
        consent.openPrivacyOptions(onDismiss: { [weak self] in
            self?.privacyFormOpen = false
            // Closed without leaving the app (or never shown): no mark (CODEX-3267-9).
            self?.appOpen.entries.ended(handoff)
            self?.appOpen.privacyFormChanged(open: false)
            self?.refreshEligibility()
        }, onUnavailable: unavailable)
    }

    /// 개인정보처리방침 and 이용약관 in the browser, in the app's language (B13 of AN-15).
    private func openPolicy(_ kind: String, _ shell: ShellModel) {
        guard let url = Self.policyURL(kind, catalog: shell.locale.catalog) else { return }
        openURL(url)
    }

    /// `https://todayweather.ai/mobile/<kind>.html` for Korean, `.<lang>.html` for Japanese, German, Spanish, French
    /// and Portuguese (`#3420` / `#2613`), `.en.html` otherwise.
    static func policyURL(_ kind: String, catalog: String) -> URL? {
        let suffix = switch catalog {
        case "ko": ""
        case "ja", "de", "es", "fr", "pt": ".\(catalog)"
        default: ".en"
        }
        return URL(string: "https://todayweather.ai/mobile/\(kind)\(suffix).html")
    }
}
