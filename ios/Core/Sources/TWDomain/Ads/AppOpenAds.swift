import Foundation

/// The SDK's callbacks of one presentation (`FullScreenContentDelegate`).
@MainActor
public protocol AppOpenEvents: AnyObject {
    func showed()
    func impression()
    func clicked()
    func dismissed()
    func failedToShow()
}

/// A loaded App Open creative; the app's presenter knows its SDK type and shows it once.
@MainActor
public protocol AppOpenCreative: AnyObject {}

/// One App Open load: `loaded` or `failed` with the SDK's code, once. `stillWanted` answers, at the moment it is asked,
/// whether this load is still the coordinator's and every gate is open: the SDK adapter asks it immediately before it
/// starts the SDK's request and starts none when it answers false (CODEX-3267-1).
public typealias AppOpenRequest = @MainActor (_ stillWanted: @escaping @MainActor () -> Bool,
                                              _ loaded: @escaping @MainActor (any AppOpenCreative) -> Void,
                                              _ failed: @escaping @MainActor (Int) -> Void) -> Void

/// Presents a creative over the entering scene; a throw is a presentation error.
public typealias AppOpenHost = @MainActor (any AppOpenCreative, any AppOpenEvents) throws -> Void

/// App Open's coordinator (#3260, specs/issue-3246.md "App Open"), one per process inside `AppOpenService`, on the main
/// actor; the port of the Android `AppOpenAds` (#3258). One ad is preloaded while `gate` answers values (the owner's
/// gates read now: a usable unit, the Ads SDK started, consent, no privacy form open, the latest activation's
/// `tw_banner_enabled` and `tw_app_open_enabled`; no Remote Config deadline applies), the activated chance is above 0
/// (#3349: at 0 the draw can never pass, so no request is sent and no ad is held) and the allowance has room; it is
/// discarded after four hours. A `refresh` after any gate change drops the loaded ad and any pending load when the gate
/// is closed or the chance is 0, and a load's answer is accepted only if the gate is open and the chance is above 0 when
/// it arrives, so a late callback shows nothing.
///
/// Each `entry` is one opportunity, evaluated once in the spec's order (`AppOpenPolicy.evaluate`). A return from the
/// background is evaluated at the entry. The process's first entry is the cold launch: its window lasts until the
/// selected place's first weather load settles, ready or failed (`weatherSettled`, read again from `weatherSettledNow` at
/// each decision), or `endColdWindow` once the user interacts; it is evaluated at the first of an ad loading inside it
/// and its end, so ready weather is never delayed (AO-6 … AO-6c).
///
/// Every decision (starting a load, accepting its result, reserving a presentation) reads the gates now. A shown ad is
/// charged durably before the present call (`DailyAllowance.reserve`); a presentation error before an impression refunds
/// it; the first impression callback charges a later date. After the presentation the next ad is preloaded (PR-5).
@MainActor
public final class AppOpenAds {
    /// A failed load is retried at a later opportunity, at least this long after it.
    public static let retryAfterFailureMs: Int64 = 60_000
    static let format = "app_open"

    /// A presentation was reserved and is about to be presented.
    public var onPresenting: @MainActor () -> Void = {}
    /// It ended: dismissed, or `failed` before an impression.
    public var onEnded: @MainActor (Bool) -> Void = { _ in }
    /// The user followed the ad out of the app (E-10).
    public var onClickedThrough: @MainActor () -> Void = {}

    private let request: AppOpenRequest
    private let gate: @MainActor () -> AppOpenSettings?
    private let allowance: DailyAllowance
    private let today: @MainActor () -> Int
    private let clock: @MainActor () -> Int64
    private let draw: @MainActor () -> Int
    private let track: @MainActor (String, [String: AnalyticsValue]) -> Void
    private let setupDone: @MainActor () -> Bool
    private let weatherSettledNow: @MainActor () -> Bool
    /// Another full-screen ad is presented now: nothing presents over it (E-6). This build has no other full-screen
    /// format since the forecast interstitial was retired (#3263); the app passes none.
    private let otherFullScreen: @MainActor () -> Bool

    private var host: AppOpenHost?
    private var pendingLoad: UUID?
    private var loaded: (any AppOpenCreative)?
    private var loadedAt: Int64 = 0
    /// Counts accepted loads: the serial of the loaded ad (an object identity can be reused after a release).
    private var loads = 0
    private var retryAt: Int64?
    private var presentation: Presentation?
    private var windowOpen = false
    private var weatherShown = false

    /// `gate`: the App Open values while every gate is open now, else nil, read at every decision. `today`: the local
    /// calendar date, read once per evaluation and again at the impression callback. `clock`: monotonic milliseconds for
    /// the ad's age and the retry spacing. `draw`: an integer from 0 to 99. `setupDone`: first-use setup has finished
    /// (E-7). `weatherSettledNow`: the selected place's first weather load has settled now, held or failed with its
    /// retry prompt.
    public init(request: @escaping AppOpenRequest, gate: @escaping @MainActor () -> AppOpenSettings?, allowance: DailyAllowance,
                today: @escaping @MainActor () -> Int, clock: @escaping @MainActor () -> Int64,
                draw: @escaping @MainActor () -> Int, track: @escaping @MainActor (String, [String: AnalyticsValue]) -> Void,
                setupDone: @escaping @MainActor () -> Bool, weatherSettledNow: @escaping @MainActor () -> Bool,
                otherFullScreen: @escaping @MainActor () -> Bool = { false }) {
        self.otherFullScreen = otherFullScreen
        self.request = request
        self.gate = gate
        self.allowance = allowance
        self.today = today
        self.clock = clock
        self.draw = draw
        self.track = track
        self.setupDone = setupDone
        self.weatherSettledNow = weatherSettledNow
    }

    /// A scene is attached to present (foreground-active).
    public var hasHost: Bool { host != nil }
    /// A presentation is in progress (AL-8a: a second opportunity cannot present over it).
    public var presenting: Bool { presentation != nil }
    /// A loaded ad younger than four hours is held.
    public var hasFreshAd: Bool { freshAd() != nil }
    /// The serial of the loaded ad younger than four hours, to tell a replacement from the ad an entry saw.
    public var freshAdSerial: Int? { freshAd() == nil ? nil : loads }
    /// A load is in flight.
    public var loading: Bool { pendingLoad != nil }
    /// A cold launch's window is open, waiting for a load.
    public var coldWindowOpen: Bool { windowOpen }

    /// A gate or a value may have changed: preload, or drop the loaded and pending ads, by the gates and the chance read
    /// now.
    public func refresh() {
        if inventoryValues() != nil { preload() } else { discard() }
    }

    /// The values a load may start and an ad may be held under, read now: every gate open and a chance above 0 (#3349).
    /// With a chance of 0 the draw can never pass, so a request would be wasted. Showing does not read this: an
    /// opportunity is evaluated in the spec's order (`evaluate`), which finds no loaded ad at a chance of 0.
    private func inventoryValues() -> AppOpenSettings? {
        guard let values = gate(), values.chance > 0 else { return nil }
        return values
    }

    /// The loaded and pending ads no longer match the request rule (a changed ATT or TCF decision): a new one loads.
    public func dropInventory() {
        discard()
        refresh()
    }

    /// The scene that may present now, or nil.
    public func attach(_ host: AppOpenHost?) {
        self.host = host
    }

    /// An app entry, `opportunity` after classification (`AppOpenEntrySignals`); `cold` for the process's first entry.
    public func entry(opportunity: Bool, cold: Bool) {
        guard presentation == nil else { return }
        guard opportunity else {
            windowOpen = false
            return preload()
        }
        guard cold else { return evaluate(cold: false) }
        // The cold launch's window closed when weather became ready, with no ad loaded inside it (AO-6, AO-6a): this
        // opportunity is over, and an ad loaded since then serves a later entry.
        if coldWindowClosed() { return preload() }
        if freshAd() != nil { return evaluate(cold: true) }
        windowOpen = true
        preload()
    }

    /// The selected place's first weather load settled (held, or failed with its retry prompt): the cold window closes.
    public func weatherSettled() {
        weatherShown = true
        guard windowOpen else { return }
        // Evaluated as "no loaded ad" (an ad loaded inside the window was evaluated at its load): the opportunity ends.
        windowOpen = false
        preload()
    }

    /// The user interacts, or the entering scene left the foreground: a cold launch's window ends without a presentation.
    public func endColdWindow() {
        windowOpen = false
    }

    /// Ends the current presentation because its presenting scene disconnected without an SDK report (#3376): clears
    /// `presenting`, notifies `onEnded(false)` (releasing the banner hold) and preloads the next ad when eligible.
    /// Keeps the reserved allowance charge without refunding, matching AL-10 and AL-12 (only an explicit presentation
    /// error before an impression refunds the charge, AL-9; an impression date already recorded stays). Any late SDK
    /// callbacks for the ended presentation are ignored.
    public func endPresentation() {
        guard let current = presentation else { return }
        current.disconnected(self)
    }

    /// The cold window has closed: the first weather load settled, read from the source of truth now.
    private func coldWindowClosed() -> Bool {
        if !weatherShown, weatherSettledNow() { weatherShown = true }
        if weatherShown { windowOpen = false }
        return weatherShown
    }

    private func evaluate(cold: Bool) {
        guard presentation == nil else { return }
        if cold, coldWindowClosed() || !setupDone() { return preload() }
        guard let values = gate() else { return discard() }
        // E-6: a full-screen ad presented now is never covered (CODEX-3267-16).
        if otherFullScreen() { return preload() }
        guard let host else { return preload() }
        let ad = freshAd()
        let age = ad.map { _ in clock() - loadedAt }
        let date = today()
        let outcome = AppOpenPolicy.evaluate(gatesOpen: true, adAgeMs: age, allowance: { allowance.permits(date, cap: values.dailyCap) },
                                             chance: values.chance, draw: draw)
        guard outcome == .show, let ad else { return preload() }
        guard let charge = allowance.reserve(date, cap: values.dailyCap) else { return }
        loaded = nil
        let shown = Presentation(owner: self, ad: ad, charge: charge)
        presentation = shown
        onPresenting()
        do {
            try host(ad, shown)
        } catch {
            shown.failedToShow()
        }
    }

    /// The loaded ad while it is younger than four hours; an older one is discarded (AO-5).
    private func freshAd() -> (any AppOpenCreative)? {
        if loaded != nil, clock() - loadedAt >= AppOpenPolicy.maxAgeMs { loaded = nil }
        return loaded
    }

    private func discard() {
        pendingLoad = nil
        loaded = nil
    }

    private func preload() {
        guard let values = inventoryValues(), pendingLoad == nil, presentation == nil, freshAd() == nil,
              allowance.permits(today(), cap: values.dailyCap) else { return }
        if let retryAt, clock() < retryAt { return }
        let token = UUID()
        pendingLoad = token
        request({ [weak self] in
            // Asked by the SDK adapter immediately before the SDK's request (CODEX-3267-1): only this load, with every
            // gate open and a chance above 0 now (#3349); a closed gate or a chance of 0 also ends the load, so a later
            // refresh can start another one.
            guard let self, self.pendingLoad == token else { return false }
            // The allowance with the current cap too: a cap lowered to 0 or a spent day requests nothing (CODEX-3267-17).
            guard let values = self.inventoryValues(), self.allowance.permits(self.today(), cap: values.dailyCap) else {
                self.pendingLoad = nil
                return false
            }
            self.lifecycle("request")
            return true
        }, { [weak self] ad in
            guard let self, self.pendingLoad == token else { return }
            self.pendingLoad = nil
            // A switch turned off, or a chance turned to 0 (#3349), without a refresh still drops the result (AO-7).
            guard self.inventoryValues() != nil else { return }
            self.loaded = ad
            self.loads += 1
            self.loadedAt = self.clock()
            self.lifecycle("loaded")
            if self.windowOpen {
                self.windowOpen = false
                self.evaluate(cold: true)
            }
        }, { [weak self] code in
            guard let self, self.pendingLoad == token else { return }
            self.pendingLoad = nil
            self.retryAt = self.clock() + Self.retryAfterFailureMs
            self.lifecycle("failed")
            if (0...999).contains(code) {
                self.track("ad_load_error", ["ad_format": .text(Self.format), "error_code": .number(Double(code))])
            }
        })
    }

    private func lifecycle(_ action: String) {
        track("ad_lifecycle", ["action": .text(action), "ad_format": .text(Self.format)])
    }

    /// One presentation's callbacks; any after its end are ignored.
    private final class Presentation: AppOpenEvents {
        private weak var owner: AppOpenAds?
        /// Retained while presented so the creative's delegate outlives dropping `loaded` without a self-retain cycle
        /// that would leak if the scene disconnects without an SDK dismissal callback (#3376).
        private let ad: any AppOpenCreative
        private let charge: AllowanceCharge
        private var impressed = false

        init(owner: AppOpenAds, ad: any AppOpenCreative, charge: AllowanceCharge) {
            self.owner = owner
            self.ad = ad
            self.charge = charge
        }

        private var current: AppOpenAds? {
            guard let owner, owner.presentation === self else { return nil }
            return owner
        }

        func showed() { current?.lifecycle("show") }

        func impression() {
            guard let owner = current, !impressed else { return }
            impressed = true
            owner.allowance.impression(charge, date: owner.today())
            owner.lifecycle("impression")
        }

        func clicked() { current?.onClickedThrough() }

        func dismissed() {
            guard let owner = current else { return }
            owner.lifecycle("hide")
            end(owner, failed: false)
        }

        func failedToShow() {
            guard let owner = current else { return }
            if !impressed { owner.allowance.refund(charge) }
            owner.lifecycle("show_failed")
            end(owner, failed: true)
        }

        /// The presenting scene disconnected without an SDK dismissal or error callback (#3376): keep the charge
        /// (AL-10, AL-12) and end the presentation cleanly.
        func disconnected(_ owner: AppOpenAds) {
            guard owner.presentation === self else { return }
            end(owner, failed: false)
        }

        private func end(_ owner: AppOpenAds, failed: Bool) {
            owner.presentation = nil
            owner.onEnded(failed)
            owner.preload()
        }
    }
}
