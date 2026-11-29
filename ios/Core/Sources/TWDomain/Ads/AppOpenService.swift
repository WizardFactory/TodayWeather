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
/// asks the coordinator to read them again (`refresh`).
///
/// An opportunity belongs to the presenter that took its entry. Its evaluation waits one main-actor turn (`defer`), so a
/// route UIKit delivers right after the activation (a notification response) still skips it (E-8); it ends when that
/// presenter leaves the foreground before it was evaluated. Other scenes activating meanwhile do not take it (E-5,
/// E-11): on iPad several scenes are foreground-active together.
@MainActor
public final class AppOpenService {
    public let entries: AppOpenEntries
    public let config: AppOpenRemoteConfig
    public let ads: AppOpenAds

    /// App-level side of a presentation (the banner hold, PR-4): a presentation is about to cover a scene.
    public var onPresenting: @MainActor () -> Void = {}
    /// App-level side: the presentation ended; `failed` before an impression.
    public var onEnded: @MainActor (Bool) -> Void = { _ in }

    private let canRequestAds: @MainActor () -> Bool
    private let unitUsable: Bool
    private let otherFullScreen: @MainActor () -> Bool
    private let setupDone: @MainActor () -> Bool?
    private let later: @MainActor (@escaping @MainActor () -> Void) -> Void
    private var sdkStarted = false
    private var privacyForms = 0
    /// Registered presenters, most recently activated last.
    private var presenters: [any AppOpenPresenter] = []
    /// The token of the scene that was foreground-active last, for the hand-off mark when the app leaves.
    private var lastToken: String?
    /// The token of the presenter whose entry opened the current opportunity.
    private var opportunityToken: String?
    /// An entry waiting for its evaluation (one main-actor turn).
    private var deferred: (token: String, entry: AppOpenEntries.Entry)?
    /// The token of the presenter a presentation started from, until its end is delivered.
    private var presentedToken: String?
    /// Presentation ends not yet delivered, per token: whether each failed. The token's presenter left the foreground
    /// before its presentation ended; it hears the end once when a presenter with that token registers.
    private var undeliveredEnds: [String: Bool] = [:]

    /// `later` runs its action on a later main-actor turn (the app: the main queue). `otherFullScreen`: another
    /// full-screen ad (the forecast interstitial) is presented. `setupDone`: first-use setup has finished; nil while the
    /// state is not read yet.
    public init(request: @escaping AppOpenRequest, allowance: DailyAllowance, entries: AppOpenEntries, config: AppOpenRemoteConfig,
                canRequestAds: @escaping @MainActor () -> Bool, unitUsable: Bool, today: @escaping @MainActor () -> Int,
                clock: @escaping @MainActor () -> Int64, draw: @escaping @MainActor () -> Int,
                track: @escaping @MainActor (String, [String: AnalyticsValue]) -> Void,
                setupDone: @escaping @MainActor () -> Bool?, weatherSettledNow: @escaping @MainActor () -> Bool,
                otherFullScreen: @escaping @MainActor () -> Bool = { false },
                later: @escaping @MainActor (@escaping @MainActor () -> Void) -> Void) {
        self.entries = entries
        self.config = config
        self.canRequestAds = canRequestAds
        self.unitUsable = unitUsable
        self.otherFullScreen = otherFullScreen
        self.setupDone = setupDone
        self.later = later
        var gate: @MainActor () -> AppOpenSettings? = { nil }
        ads = AppOpenAds(request: request, gate: { gate() }, allowance: allowance, today: today, clock: clock, draw: draw,
                         track: track, setupDone: { setupDone() == true }, weatherSettledNow: weatherSettledNow)
        gate = { [weak self] in self?.gate() }
        config.onChange = { [weak self] in self?.refresh() }
        ads.onPresenting = { [weak self] in self?.presentationStarted() }
        ads.onEnded = { [weak self] failed in self?.presentationEnded(failed: failed) }
        // E-10: the return from the advertiser is no entry.
        ads.onClickedThrough = { [weak self] in self?.entries.expectReturn() }
    }

    /// The registered presenters' tokens, in activation order.
    public var registeredTokens: [String] { presenters.map(\.token) }
    /// The tokens whose presentation end waits for their next presenter.
    public var pendingEndTokens: Set<String> { Set(undeliveredEnds.keys) }
    /// A presentation is in progress.
    public var presenting: Bool { ads.presenting }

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
        lastToken = presenter.token
        if presenter.token == opportunityToken { ads.attach(host(presenter)) }
        if let failed = undeliveredEnds.removeValue(forKey: presenter.token) { presenter.ended(failed: failed) }
    }

    /// `presenter` resigned active: it presents no more, and the owner no longer holds it. An opportunity it took and
    /// that is not evaluated yet ends.
    public func detach(_ presenter: any AppOpenPresenter) {
        guard presenters.contains(where: { $0 === presenter }) else { return }
        presenters.removeAll { $0 === presenter }
        guard presenter.token == opportunityToken else { return }
        ads.attach(nil)
        if deferred?.token == presenter.token { deferred = nil }
        ads.endColdWindow()
    }

    /// Every scene is in the background.
    public func appEnteredBackground() {
        entries.appEnteredBackground(session: lastToken)
    }

    /// The entry comes from a widget, a notification or a link (E-8): an entry not evaluated yet is skipped, and a cold
    /// window still waiting for a load ends.
    public func routed(_ route: EntryRoute) {
        guard route != .launcher else { return }
        entries.routed(route)
        if var waiting = deferred {
            waiting.entry.route = route
            deferred = waiting
        }
        if ads.coldWindowOpen { ads.endColdWindow() }
    }

    /// `presenter`'s scene became foreground-active: it registers, and an app-level entry it took is evaluated on the
    /// next main-actor turn.
    public func activated(_ presenter: any AppOpenPresenter) {
        attach(presenter)
        guard let entry = entries.activated(session: presenter.token) else { return }
        opportunityToken = presenter.token
        ads.attach(host(presenter))
        deferred = (presenter.token, entry)
        later { [weak self] in self?.evaluateDeferred() }
    }

    private func evaluateDeferred() {
        guard let waiting = deferred else { return }
        deferred = nil
        let (token, entry) = (waiting.token, waiting.entry)
        guard presenters.contains(where: { $0.token == token }) else { return ads.entry(opportunity: false, cold: entry.cold) }
        let signal = EntrySignal(transition: true, fromAd: ads.presenting || otherFullScreen(), handoff: entry.handoff,
                                 route: entry.route, setupDone: setupDone())
        ads.entry(opportunity: AppOpenEntrySignals.isOpportunity(signal), cold: entry.cold)
    }

    /// The selected place's first weather load settled, held or failed (AO-6 … AO-6b).
    public func weatherSettled() { ads.weatherSettled() }

    /// A deliberate interaction (a touch, a scroll, a tab change): a cold launch's window ends.
    public func interacted() { ads.endColdWindow() }

    private func host(_ presenter: any AppOpenPresenter) -> AppOpenHost {
        { [weak presenter] ad, events in
            guard let presenter else { throw PresenterGone() }
            try presenter.present(ad, events: events)
        }
    }

    private struct PresenterGone: Error {}

    private func presentationStarted() {
        presentedToken = opportunityToken
        onPresenting()
        presenters.first { $0.token == opportunityToken }?.presenting()
    }

    private func presentationEnded(failed: Bool) {
        onEnded(failed)
        guard let token = presentedToken else { return }
        presentedToken = nil
        if let presenter = presenters.first(where: { $0.token == token }) {
            presenter.ended(failed: failed)
        } else {
            undeliveredEnds[token] = failed
        }
    }
}
