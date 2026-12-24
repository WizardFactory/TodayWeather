import Foundation

public enum BannerLoadFailure: Equatable, Sendable {
    case network
    case noFill
    case other
}

/// The banner view of the app (the AdMob plugin's banner, `size: 'adaptive'`, `autoShow: false`).
@MainActor
public protocol BannerAdapter: AnyObject {
    /// Replaces the banner by a new one `width` points wide and loads it without showing it: `onLoaded` or `onFailed`
    /// runs once, unless `destroy` runs first. Either may come inside this call or later.
    func create(width: Int, onLoaded: @escaping @MainActor () -> Void,
                onFailed: @escaping @MainActor (BannerLoadFailure) -> Void)
    /// Removes the banner (`removeBannerAd`).
    func destroy()
}

/// The anchored banner of an app open (TwAds with the emi adapter, wired back by #3211), in the strip the shell reserves
/// for it below the rounded menu (#3261, specs/issue-3246.md BA-1 to BA-12; port of the Android `TwAds` of #3259). It
/// holds the banner's inputs and executes what `BannerLoadDecision` decides from all of them, evaluated on every change
/// (plans/issue-3246.md "Banner decision"):
/// - eligible: the ads are ready and consent permits requests (`setPermitted`; `onAdapterReady` is the first permit),
///   the Remote Config policy is final, and both `tw_banner_enabled` (every format) and `tw_app_banner_enabled` (this
///   format) are on;
/// - wanted: `BannerGate` allows it (after `tw_banner_delay_seconds`), no page hides it (`setShowAds`) and no
///   full-screen App Open ad holds it (`holdForFullScreen`);
/// - the owning window's strip (`place`): the reserved and laid-out strip, whether the window has a slot of that size now, and
///   whether something covers it (BA-6); `withdrawReport` takes the last report back until the next one;
/// - this owner's first-load history by width, the load (none, loading or loaded for a strip) and the 5 s spacing.
/// It hides the shown banner before every request, so an answer inside the adapter's call decides the visibility; the
/// adapter's answers come back as inputs. `wanted` tells the shell whether to reserve a strip of the slot's size (BA-3,
/// BA-7); `shown` whether the banner shows in it. A new owning window (`ownerChanged`) destroys the banner and starts
/// without a strip (BA-9). `ad_lifecycle` show and hide and the one `ad_policy_exposure` go to `track`.
@MainActor
public final class TwAds {
    /// The plugin's minimum time between banner loads, kept in the adapter (`loadInterval` 0).
    public static let spacingMs: Int64 = 5000
    private static let recoveryCooldownMs: Int64 = 120_000

    /// The banner shows in its reserved strip (the plugin's `showBannerAd`).
    public private(set) var shown = false
    /// The banner wants a strip: the shell reserves one at the next stable transition when the layout fits it.
    public private(set) var wanted = false
    /// Runs when `shown` changes.
    public var onShownChange: @MainActor (Bool) -> Void = { _ in }
    /// Runs when `wanted` changes.
    public var onWantedChange: @MainActor (Bool) -> Void = { _ in }

    private let adapter: any BannerAdapter
    private let config: RemoteBannerConfig
    private let clock: any AdsClock
    private let track: @MainActor (String, [String: AnalyticsValue]) -> Void
    private let log: @MainActor (String) -> Void
    private let sessionStart: Int64

    private var ready = false
    private var permitted = false
    private var enableAds: Bool?
    private var requestShow: Bool?
    private var showAds: Bool?
    private var exposed = false
    /// Answers of an earlier request or owner count for nothing.
    private var revision = 0
    private var load: BannerLoadDecision.Load = .none
    /// The adapter holds a view from a request (loading, loaded or failed) that `release` destroys; a failed load keeps
    /// its view until then, whatever `load` says.
    private var adapterHolds = false
    private var widthStates: [Int: BannerLoadDecision.WidthState] = [:]
    private var lastRequestAt: Int64?
    private var waitTimer: (any AdsTimer)?
    private var delayTimer: (any AdsTimer)?
    /// Hidden for a full-screen App Open ad until its presentation ends (`holdForFullScreen`, #3260, #3372).
    private var held = false
    /// The strip the owner's layout can host (BA-7; nil: omitted), the strip it reserved and laid out, and whether
    /// something in the layout covers it.
    private var slot: Strip?
    private var reserved: Strip?
    private var covered = false
    /// The owner's last report no longer stands (`withdrawReport`) until its next `place`.
    private var withdrawn = false
    /// A sheet or full-screen ad the shell does not draw covers the app (`setAppCovered`, CODEX-3269-5).
    private var appCovered = false

    /// `sessionStart` is the time the app opened; `config` loads now (`TwAds.init` calls `Monetization.loadConfig`).
    /// The owner of `config.onChange` calls `configChanged`.
    public init(adapter: any BannerAdapter, config: RemoteBannerConfig, clock: any AdsClock, sessionStart: Int64,
                track: @escaping @MainActor (String, [String: AnalyticsValue]) -> Void,
                log: @escaping @MainActor (String) -> Void = { _ in }) {
        self.adapter = adapter
        self.config = config
        self.clock = clock
        self.sessionStart = sessionStart
        self.track = track
        self.log = log
        config.load()
    }

    /// The ads are ready (`onAdapterReady`) and consent permits requests.
    public func onAdapterReady() {
        setPermitted(true)
    }

    /// Consent permits requests now, no privacy form is open and a window owns the banner. False hides and destroys the
    /// banner; true after the ads are ready loads one when the switches allow and a strip is reserved.
    public func setPermitted(_ allowed: Bool) {
        if allowed {
            ready = true
            enableAds = true
        }
        guard permitted != allowed else { return }
        permitted = allowed
        evaluate()
    }

    /// Remote Config applied, failed, timed out or published a format change.
    public func configChanged() {
        evaluate()
    }

    /// The owning window's bottom area now: `slot` is the strip the layout can host (nil: the banner is omitted,
    /// BA-7), `reserved` the strip it has reserved and laid out (nil: none; BA-3: a request waits for it) and `covered`
    /// whether the keyboard, a dialog, the side menu or a page's editing hides the banner (BA-6).
    public func place(slot: Strip?, reserved: Strip?, covered: Bool) {
        let recoveryDue: Bool
        if let slot, case .coolingDown(let until) = widthStates[slot.width] {
            recoveryDue = clock.nowMs >= until
        } else {
            recoveryDue = false
        }
        guard withdrawn || self.slot != slot || self.reserved != reserved || self.covered != covered || recoveryDue else { return }
        withdrawn = false
        self.slot = slot
        self.reserved = reserved
        self.covered = covered
        evaluate(recoveryOpportunity: true)
    }

    /// The owner's layout no longer stands behind its last `place` (a page, the keyboard, a new window size or menu
    /// measurement reached it, the strip's quiet task changed `reserved` outside a body, its view left the window, or
    /// its scene left the foreground), and its next foreground-active layout reports again (CODEX-3387-8, #3394): until
    /// then the banner counts as covered, so no request starts and nothing shows, whatever runs meanwhile (the
    /// spacing, Remote Config, consent). Nothing is decided in this call: the shell takes the permission away inside
    /// SwiftUI's update, the quiet task, or a scene transition, where nothing the views observe may change; the next
    /// decision, by any input, applies it.
    public func withdrawReport() {
        withdrawn = true
    }

    /// A sheet the shell does not draw (the share sheet) starts or ends
    /// over the app: decided at once, in the same call, so no request or show slips under it before the layout hears of
    /// it (BA-6, CODEX-3269-5).
    public func setAppCovered(_ value: Bool) {
        guard appCovered != value else { return }
        appCovered = value
        evaluate()
    }

    /// Another window owns the banner now (BA-9: only the owning window hosts the view): the banner is destroyed and
    /// the width history forgotten; the new owner's layout reports its own strip.
    public func ownerChanged() {
        revision += 1
        waitTimer?.cancel()
        waitTimer = nil
        release()
        load = .none
        widthStates.removeAll()
        slot = nil
        reserved = nil
        covered = false
        evaluate()
    }

    /// A page asks to show or hide the banner (`setShowAds`).
    public func setShowAds(_ show: Bool) {
        requestShow = show
        guard ready, !(enableAds == false && show) else { return }
        evaluate()
    }

    /// A full-screen App Open ad is presented (#3260, spec PR-4): the banner is hidden, and stays loaded, until
    /// `releaseFullScreenHold`.
    public func holdForFullScreen() {
        guard !held else { return }
        held = true
        evaluate()
    }

    /// The App Open presentation ended (#3372: its close or a presentation error; `AppOpenService.holdBanner`): the hold
    /// ends, and the banner shows again when it is otherwise allowed. Nothing is forced: no request and no show that
    /// the switches, the delay, a cover or the strip would not allow.
    public func releaseFullScreenHold() {
        guard held else { return }
        held = false
        evaluate()
    }

    /// The banner is held for a full-screen App Open ad.
    public var heldForFullScreen: Bool { held }

    private var eligible: Bool {
        enableAds == true && permitted && config.ready && config.policy.enabled && config.appBannerEnabled
    }

    /// `BannerGate`'s decision now, or as it would be with a loaded banner.
    private func gate(loaded: Bool) -> BannerDecision? {
        // The banner's own switch narrows the all-ads policy: off counts as the kill switch for this format.
        var policy = config.policy
        policy.enabled = policy.enabled && config.appBannerEnabled
        return BannerGate.decide(BannerInputs(
            ready: ready, enableAds: enableAds, requestShow: requestShow, bannerLoaded: loaded,
            policy: policy, policyReady: config.ready, sinceStartMs: clock.nowMs - sessionStart))
    }

    /// Every input together, then the one decision, executed.
    private func evaluate(recoveryOpportunity: Bool = false) {
        let now = clock.nowMs
        let isLoaded: Bool
        if case .loaded = load { isLoaded = true } else { isLoaded = false }
        let decision = gate(loaded: isLoaded)
        // The delay: decide again when it ends (the gate's recheck).
        delayTimer?.cancel()
        delayTimer = decision?.recheckInMs.map { wait in clock.after(wait) { [weak self] in self?.evaluate() } }
        if decision?.eligible == true && !exposed {
            exposed = true
            track("ad_policy_exposure", ["delay_seconds": .number(Double(config.policy.delaySeconds))])
        }
        var inputs = BannerLoadDecision.Inputs(
            reserved: reserved, slotMatches: reserved != nil && reserved == slot,
            eligible: eligible, wanted: gate(loaded: true)?.show == true && !held,
            covered: covered || appCovered || withdrawn, widthStates: widthStates, load: load,
            requestNotBefore: lastRequestAt.map { $0 + Self.spacingMs }, now: now)
        if recoveryOpportunity, let width = BannerLoadDecision.recoveryWidth(inputs, slot: slot) {
            widthStates[width] = .retryAvailable
            inputs.widthStates = widthStates
        }
        setWanted(BannerLoadDecision.wantsStrip(wanted: inputs.eligible && inputs.wanted, slot: slot, widthStates: widthStates))
        let action = BannerLoadDecision.decide(inputs)
        if case .wait = action {} else {
            waitTimer?.cancel()
            waitTimer = nil
        }
        switch action {
        case .show:
            setShown(true)
        case .hide:
            if decision != nil { setShown(false) }
        case .wait(let at):
            if decision != nil { setShown(false) }
            waitTimer?.cancel()
            waitTimer = clock.after(at - now) { [weak self] in
                self?.waitTimer = nil
                self?.evaluate()
            }
        case .discard:
            if decision != nil { setShown(false) }
            revision += 1
            release()
            load = .none
            widthStates.removeAll()
        case .request(let strip):
            request(strip, now: now)
        }
    }

    /// Hides the shown banner, then `createBannerView` for `strip` (its width; the adaptive height follows from it); the
    /// adapter's answer comes back as an input.
    private func request(_ strip: Strip, now: Int64) {
        // Before the call: an answer inside it decides the visibility.
        if showAds == true { setShown(false) }
        revision += 1
        let run = revision
        release()
        load = .loading(strip)
        adapterHolds = true
        lastRequestAt = now
        let width = strip.width
        if widthStates[width] == .retryAvailable { widthStates[width] = .retryUsed }
        adapter.create(width: width, onLoaded: { [weak self] in
            guard let self, run == self.revision, self.load == .loading(strip) else { return }
            self.load = .loaded(strip)
            self.evaluate()
        }, onFailed: { [weak self] failure in
            guard let self, run == self.revision, self.load == .loading(strip) else { return }
            self.log("banner create_failed")
            self.load = .none
            switch failure {
            case .noFill:
                self.widthStates[width] = .noFill
            case .network where self.widthStates[width] != .retryUsed:
                self.widthStates[width] = .coolingDown(until: self.clock.nowMs + Self.recoveryCooldownMs)
            case .network, .other:
                self.widthStates[width] = .suppressed
            }
            self.evaluate()
        })
    }

    /// Destroys the adapter's view, whenever it holds one: loading, loaded or failed.
    private func release() {
        if adapterHolds { adapter.destroy() }
        adapterHolds = false
    }

    private func setWanted(_ value: Bool) {
        guard wanted != value else { return }
        wanted = value
        onWantedChange(value)
    }

    /// Tracks `ad_lifecycle` show and hide on a change (the first evaluation's hide too, as the plugin's first).
    private func setShown(_ show: Bool) {
        guard showAds != show else { return }
        showAds = show
        shown = show
        track("ad_lifecycle", ["action": .text(show ? "show" : "hide"), "ad_format": .text("banner")])
        onShownChange(show)
    }
}
