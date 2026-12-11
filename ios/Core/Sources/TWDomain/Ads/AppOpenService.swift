import Foundation

/// A foreground-active scene as App Open's presenter: it shows the ad over itself. The owner holds it only while it is
/// registered; it must hold its scene weakly.
@MainActor
public protocol AppOpenPresenter: AnyObject {
    /// The scene session's persistent identifier, which outlives the scene object (a scene disconnected and connected
    /// again, a process restart): the end of a presentation goes to the presenter with this token.
    var token: String { get }

    /// Shows `ad` over the scene; a throw is a presentation error.
    func present(_ ad: any AppOpenCreative, events: any AppOpenEvents) throws

    /// A presentation from this presenter is about to cover it.
    func presenting()

    /// That presentation ended; `failed` before an impression.
    func ended(failed: Bool)
}

/// App Open's one owner per process (#3260, plan "State ownership"), held by `Monetization`, the app's: the coordinator
/// (`ads`) with its loaded ad and cold-launch window, the installation's allowance, the process's entries (`entries`) and
/// its Remote Config reader (`config`). Scenes only register as presenters while foreground-active (`attach`, `detach`);
/// the owner keeps no reference to a scene after it detached, only its token for the end of a presentation.
///
/// Every decision reads its gates now (`gate`): the unit, the Ads SDK started in this process (`sdkReady`), consent
/// (`canRequestAds`, the consent SDK's answer now), whether an ad privacy options form is open in the process
/// (`privacyFormChanged`), and the latest activation's all-ads value and App Open values. A change of any of them only
/// asks the coordinator to read them again (`refresh`). The coordinator requests and holds an ad only while the
/// activated chance is above 0 (#3349): an activation that sets it to 0 drops the loaded and pending ads like a closed
/// gate, and one that makes it positive again starts a new load.
///
/// An opportunity belongs to the presenter that took its entry and is decided by the state at the entry: a return from
/// the background with no loaded ad is over, even when a load completes before it is evaluated (AO-4, CODEX-3267-2).
/// Its evaluation waits `routeSettleMs` after the activation, because UIKit can deliver the entry's route (a notification
/// response, a URL, a user activity) after it: a route within that period makes it a route entry (E-8, CODEX-3267-4).
/// A deliberate interaction within it ends it, as it ends a cold launch's window (CODEX-3267-3), and so does its scene
/// leaving the foreground. Other scenes activating meanwhile do not take it (E-5, E-11): on iPad several scenes are
/// foreground-active together.
@MainActor
public final class AppOpenService {
    /// How long after an activation a route can still arrive and make the entry a route entry (E-8); the evaluation
    /// waits this long.
    public static let routeSettleMs: Int64 = 500

    public let entries: AppOpenEntries
    public let config: AppOpenRemoteConfig
    public let ads: AppOpenAds

    /// App-level side of a presentation (the banner hold, PR-4; `holdBanner`): a presentation is about to cover a scene.
    public var onPresenting: @MainActor () -> Void = {}
    /// App-level side: the presentation ended; `failed` before an impression. It is called for every end, before the
    /// presenting scene hears of it and also when that scene is no longer registered.
    public var onEnded: @MainActor (Bool) -> Void = { _ in }

    /// An entry waiting for its evaluation, with the facts taken once at its activation: its scene, what it is, the ad
    /// loaded then (its load serial) and whether a full-screen ad was presented then (CODEX-3267-15, -16).
    private struct Waiting {
        let token: String
        let entry: AppOpenEntries.Entry
        let adAtEntry: Int?
        let fullScreenAtEntry: Bool
        let timer: any AdsTimer
    }

    private let canRequestAds: @MainActor () -> Bool
    private let unitUsable: Bool
    private let otherFullScreen: @MainActor () -> Bool
    private let setupDone: @MainActor () -> Bool?
    private let scheduler: any AdsClock
    private var sdkStarted = false
    private var privacyForms = 0
    /// Registered presenters, most recently activated last.
    private var presenters: [any AppOpenPresenter] = []
    /// The token of the presenter whose entry opened the current opportunity.
    private var opportunityToken: String?
    private var waiting: Waiting?
    /// The token of the presenter a presentation started from, until its end is delivered.
    public private(set) var presentedToken: String?
    /// Presentation ends not yet delivered, per token: whether each failed. The token's presenter left the foreground
    /// before its presentation ended; it hears the end once when a presenter with that token registers.
    private var undeliveredEnds: [String: Bool] = [:]
    /// Per-scene presentation listeners (#3389), held weakly so a closed shell leaves nothing behind.
    private var presentationListeners: [String: [WeakListener]] = [:]
    /// Cached `ScenePresentation` handles per token, held weakly so repeated body reads for the same scene share identity.
    private var presentations: [String: WeakPresentation] = [:]

    private final class WeakListener {
        weak var value: (any FullScreenPresentationListener)?
        init(_ value: any FullScreenPresentationListener) { self.value = value }
    }

    private final class WeakPresentation {
        weak var value: ScenePresentation?
        init(_ value: ScenePresentation) { self.value = value }
    }

    @MainActor
    private final class ScenePresentation: FullScreenPresentation {
        weak var service: AppOpenService?
        let token: String

        init(service: AppOpenService, token: String) {
            self.service = service
            self.token = token
        }

        var presenting: Bool { service?.presentedToken == token }

        func addListener(_ listener: any FullScreenPresentationListener) {
            service?.addPresentationListener(listener, for: token)
        }

        func removeListener(_ listener: any FullScreenPresentationListener) {
            service?.removePresentationListener(listener, for: token)
        }
    }

    /// `scheduler` runs the evaluation `routeSettleMs` after an activation (the app: `MainClock`). `otherFullScreen`:
    /// another full-screen ad is presented (none in this build since #3263 retired the forecast interstitial). `setupDone`: first-use setup has finished (the
    /// start gate passed); nil while the state is not read yet.
    public init(request: @escaping AppOpenRequest, allowance: DailyAllowance, entries: AppOpenEntries, config: AppOpenRemoteConfig,
                canRequestAds: @escaping @MainActor () -> Bool, unitUsable: Bool, today: @escaping @MainActor () -> Int,
                clock: @escaping @MainActor () -> Int64, draw: @escaping @MainActor () -> Int,
                track: @escaping @MainActor (String, [String: AnalyticsValue]) -> Void,
                setupDone: @escaping @MainActor () -> Bool?, weatherSettledNow: @escaping @MainActor () -> Bool,
                otherFullScreen: @escaping @MainActor () -> Bool = { false }, scheduler: any AdsClock) {
        self.entries = entries
        self.config = config
        self.canRequestAds = canRequestAds
        self.unitUsable = unitUsable
        self.otherFullScreen = otherFullScreen
        self.setupDone = setupDone
        self.scheduler = scheduler
        var gate: @MainActor () -> AppOpenSettings? = { nil }
        ads = AppOpenAds(request: request, gate: { gate() }, allowance: allowance, today: today, clock: clock, draw: draw,
                         track: track, setupDone: { setupDone() == true }, weatherSettledNow: weatherSettledNow,
                         otherFullScreen: otherFullScreen)
        gate = { [weak self] in self?.gate() }
        config.onChange = { [weak self] in self?.refresh() }
        ads.onPresenting = { [weak self] in self?.presentationStarted() }
        ads.onEnded = { [weak self] failed in self?.presentationEnded(failed: failed) }
        // E-10: the next return of the app after a click-through is a hand-off return (app-level click mark).
        ads.onClickedThrough = { [weak self] in self?.entries.clickedThrough() }
    }

    /// Binds the app's banner to the presentations (PR-4, #3372, #3376): it is held from the reservation of a
    /// presentation until that presentation ends, by the SDK's close report (after the ad's dismissal), by a
    /// presentation error, or when the presenting scene disconnects (`sceneDisconnected(token:)`). The end is
    /// app-level: it releases the hold whether or not the presenting scene is still registered. The release forces
    /// nothing; the banner shows again by its ordinary rules. `banner` gives the app's one banner now, nil before the
    /// ads started.
    public func holdBanner(_ banner: @escaping @MainActor () -> TwAds?) {
        onPresenting = { banner()?.holdForFullScreen() }
        onEnded = { _ in banner()?.releaseFullScreenHold() }
    }

    /// The registered presenters' tokens, in activation order.
    public var registeredTokens: [String] { presenters.map(\.token) }
    /// The tokens whose presentation end waits for their next presenter.
    public var pendingEndTokens: Set<String> { Set(undeliveredEnds.keys) }
    /// A presentation is in progress.
    public var presenting: Bool { ads.presenting }
    /// An entry waits for its evaluation (within `routeSettleMs` of its activation).
    public var entryWaiting: Bool { waiting != nil }
    /// How many scene tokens currently have presentation listeners (tests).
    public var listenedTokens: Int {
        presentationListeners = presentationListeners.compactMapValues { entries in
            let live = entries.filter { $0.value != nil }
            return live.isEmpty ? nil : live
        }
        return presentationListeners.count
    }

    /// The presentation as the shell of `token`'s scene sees it (#3389, port of Android `AppOpenService.presentation`):
    /// an App Open ad covers only the scene that presented it, so `presenting` is true from the reservation of a
    /// presentation started by `token`'s presenter to its end (dismissal or failure), and its listeners hear that start
    /// and end synchronously before the app-level banner hold changes. For every other token no presentation exists.
    public func presentation(for token: String) -> any FullScreenPresentation {
        if let existing = presentations[token]?.value { return existing }
        presentations = presentations.filter { $0.value.value != nil }
        let created = ScenePresentation(service: self, token: token)
        presentations[token] = WeakPresentation(created)
        return created
    }

    private func addPresentationListener(_ listener: any FullScreenPresentationListener, for token: String) {
        var entries = presentationListeners[token] ?? []
        entries.removeAll { $0.value == nil || $0.value === listener }
        entries.append(WeakListener(listener))
        presentationListeners[token] = entries
    }

    private func removePresentationListener(_ listener: any FullScreenPresentationListener, for token: String) {
        guard var entries = presentationListeners[token] else { return }
        entries.removeAll { $0.value == nil || $0.value === listener }
        if entries.isEmpty {
            presentationListeners.removeValue(forKey: token)
        } else {
            presentationListeners[token] = entries
        }
    }

    private func listeners(for token: String) -> [any FullScreenPresentationListener] {
        guard var entries = presentationListeners[token] else { return [] }
        entries.removeAll { $0.value == nil }
        if entries.isEmpty {
            presentationListeners.removeValue(forKey: token)
            return []
        }
        presentationListeners[token] = entries
        return entries.compactMap(\.value)
    }

    /// The gates now, in order; nil when one is closed.
    public func gate() -> AppOpenSettings? {
        guard unitUsable, sdkStarted, privacyForms == 0, canRequestAds() else { return nil }
        let values = config.current
        guard values.allAds, values.settings.enabled else { return nil }
        return values.settings
    }

    /// The Ads SDK has started in this process and UMP has answered; it stays started.
    public func sdkReady() {
        sdkStarted = true
        refresh()
    }

    /// An ad privacy options form opened (`open`) or closed (AO-7): process state, independent of which scene is in
    /// the foreground, so another scene or an activation cannot reopen requests while a form is open.
    public func privacyFormChanged(open: Bool) {
        privacyForms = open ? privacyForms + 1 : max(0, privacyForms - 1)
        refresh()
    }

    /// Consent or another gate may have changed.
    public func refresh() { ads.refresh() }

    /// The ATT/TCF request decision changed: the loaded and pending ads are replaced.
    public func requestRuleChanged() { ads.dropInventory() }

    /// `presenter` became foreground-active: it may present; an end of a presentation from its scene that it missed
    /// reaches it now.
    public func attach(_ presenter: any AppOpenPresenter) {
        presenters.removeAll { $0 === presenter || $0.token == presenter.token }
        presenters.append(presenter)
        if presenter.token == opportunityToken { ads.attach(host(presenter)) }
        if let failed = undeliveredEnds.removeValue(forKey: presenter.token) { presenter.ended(failed: failed) }
    }

    /// `presenter` resigned active: it presents no more, and the owner no longer holds it. An opportunity it took and
    /// that is not evaluated yet ends, as does a cold window waiting for a load.
    public func detach(_ presenter: any AppOpenPresenter) {
        guard presenters.contains(where: { $0 === presenter }) else { return }
        presenters.removeAll { $0 === presenter }
        guard presenter.token == opportunityToken else { return }
        ads.attach(nil)
        if waiting?.token == presenter.token { endWaiting() }
        ads.endColdWindow()
    }

    /// The scene for `token` disconnected (`UISceneDelegate.sceneDidDisconnect`, #3376): removes any still-registered
    /// presenter for `token`, ends any pending opportunity or cold window bound to `token`, ends any active
    /// presentation started from `token` so `presenting` and the banner hold do not outlive the scene, and drops any
    /// undelivered end for `token`. Disconnecting a scene that is not presenting leaves another scene's active
    /// presentation untouched.
    public func sceneDisconnected(token: String) {
        presenters.removeAll { $0.token == token }
        if opportunityToken == token {
            opportunityToken = nil
            ads.attach(nil)
            if waiting?.token == token { endWaiting() }
            ads.endColdWindow()
        }
        if presentedToken == token {
            ads.endPresentation()
        }
        undeliveredEnds.removeValue(forKey: token)
    }

    /// Every scene is in the background.
    public func appEnteredBackground() {
        entries.appEnteredBackground()
    }

    /// The entry comes from a widget, a notification, a link, a URL, a user activity or a shortcut (E-8): an entry still
    /// within its settle period is a route entry, and a cold window still waiting for a load ends. A decision already made
    /// stands.
    public func routed(_ route: EntryRoute) {
        guard route != .launcher else { return }
        entries.routed(route)
        endWaiting()
        if ads.coldWindowOpen { ads.endColdWindow() }
    }

    /// `presenter`'s scene became foreground-active: it registers, and an app-level entry it took is evaluated
    /// `routeSettleMs` later.
    public func activated(_ presenter: any AppOpenPresenter) {
        attach(presenter)
        guard let entry = entries.activated() else { return }
        endWaiting()
        opportunityToken = presenter.token
        ads.attach(host(presenter))
        let timer = scheduler.after(Self.routeSettleMs) { [weak self] in self?.settled() }
        waiting = Waiting(token: presenter.token, entry: entry, adAtEntry: ads.freshAdSerial,
                          fullScreenAtEntry: ads.presenting || otherFullScreen(), timer: timer)
    }

    /// The settle period passed: the entry is classified and evaluated.
    private func settled() {
        guard let entry = waiting else { return }
        waiting = nil
        guard presenters.contains(where: { $0.token == entry.token }) else {
            return ads.entry(opportunity: false, cold: entry.entry.cold)
        }
        // E-6: a full-screen ad presented at the entry, or now, excludes it (CODEX-3267-16).
        let fromAd = entry.fullScreenAtEntry || ads.presenting || otherFullScreen()
        let signal = EntrySignal(transition: true, fromAd: fromAd, handoff: entry.entry.handoff, route: entry.entry.route,
                                 setupDone: setupDone())
        // A return is decided by the inventory at the entry (AO-4): only the ad loaded then may show; a replacement or a
        // load that completed since serves a later entry (CODEX-3267-2, -15).
        let sameAd = entry.adAtEntry != nil && entry.adAtEntry == ads.freshAdSerial
        let opportunity = AppOpenEntrySignals.isOpportunity(signal) && (entry.entry.cold || sameAd)
        ads.entry(opportunity: opportunity, cold: entry.entry.cold)
    }

    /// The waiting entry ends without a presentation (a route, an interaction, its scene left).
    private func endWaiting() {
        guard let entry = waiting else { return }
        waiting = nil
        entry.timer.cancel()
        ads.entry(opportunity: false, cold: entry.entry.cold)
    }

    /// The selected place's first weather load settled, held or failed (AO-6 … AO-6b).
    public func weatherSettled() { ads.weatherSettled() }

    /// A deliberate interaction (a touch, a key press, a scroll, a tab change): an entry waiting for its evaluation and a
    /// cold launch's window end (PR-1, PR-2).
    public func interacted() {
        endWaiting()
        ads.endColdWindow()
    }

    private func host(_ presenter: any AppOpenPresenter) -> AppOpenHost {
        { [weak presenter] ad, events in
            guard let presenter else { throw PresenterGone() }
            try presenter.present(ad, events: events)
        }
    }

    private struct PresenterGone: Error {}

    private func presentationStarted() {
        presentedToken = opportunityToken
        // Notify the covered scene's strip listeners before the app-level banner hold turns `wanted` off (#3389).
        if let token = presentedToken {
            listeners(for: token).forEach { $0.presentationStarted() }
        }
        onPresenting()
        presenters.first { $0.token == opportunityToken }?.presenting()
    }

    private func presentationEnded(failed: Bool) {
        let token = presentedToken
        presentedToken = nil
        // Notify the covered scene's strip listeners synchronously at the SDK's end, whether or not the scene is active.
        if let token {
            listeners(for: token).forEach { $0.presentationEnded() }
        }
        onEnded(failed)
        guard let token else { return }
        if let presenter = presenters.first(where: { $0.token == token }) {
            presenter.ended(failed: failed)
        } else {
            undeliveredEnds[token] = failed
        }
    }
}
