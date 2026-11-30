import Foundation

/// The Remote Config calls of `Monetization.loadConfig` (the Cordova plugin's bridge). Each `done` runs once, on the
/// main actor; true when the call succeeded.
@MainActor
public protocol BannerConfigSource: AnyObject {
    func setDefaults(_ defaults: [String: String], done: @escaping @MainActor (Bool) -> Void)
    func setSettings(fetchTimeoutSeconds: Double, minimumFetchIntervalSeconds: Double,
                     done: @escaping @MainActor (Bool) -> Void)
    /// The stored activated values loaded, so an offline start keeps the last fetched policy.
    func loadActivated(done: @escaping @MainActor (Bool) -> Void)
    func fetchAndActivate(done: @escaping @MainActor (Bool) -> Void)
    /// The source notifies, with the keys it changed, when a new template containing a change of
    /// `RemoteBannerConfig.realtimeKeys` was fetched.
    func observeFormatUpdates(_ notify: @escaping @MainActor (Set<String>) -> Void)
    func activateUpdate(done: @escaping @MainActor (Bool) -> Void)
    /// The currently activated values, including the defaults for absent keys.
    func values() -> [String: String]
}

/// The banner policy of an app open (`Monetization.loadConfig`, port of the Android `RemoteBannerConfig`): the
/// defaults, then the activated values, then a fetch; each valid pair applies. It is ready when the fetch has applied
/// or failed, or after 12 s. The delay then stays fixed. Late and live format switches still apply, and so does
/// `tw_banner_enabled`, the gate of every format (#3211), read from a valid pair.
/// Without Firebase, the defaults apply immediately.
@MainActor
public final class RemoteBannerConfig {
    public static let timeoutMs: Int64 = 12_000
    public static let fetchTimeoutSeconds: Double = 10
    public static let minimumFetchIntervalSeconds: Double = 3600

    public nonisolated static let nativeEnabledKey = "tw_native_enabled"
    public nonisolated static let interstitialEnabledKey = "tw_interstitial_enabled"
    /// The anchored banner (#3211), off unless the value is exactly "true".
    public nonisolated static let appBannerEnabledKey = "tw_app_banner_enabled"
    /// The forecast interstitial's chance per eligible return, an integer percentage (#3213).
    public nonisolated static let interstitialChanceKey = "tw_interstitial_chance"
    public nonisolated static let defaultInterstitialChance = 30

    /// The keys whose published change the banner, native card and interstitial apply in an open app (the format
    /// switches, the interstitial chance and `tw_banner_enabled`), as before #3260.
    public nonisolated static let formatKeys: Set<String> = [
        nativeEnabledKey, interstitialEnabledKey, appBannerEnabledKey, interstitialChanceKey, RemoteBannerPolicy.enabledKey,
    ]

    /// The keys whose published change a foreground session activates (Realtime API, `observeFormatUpdates`): the
    /// format keys, and for App Open's reader only (#3260) its own keys and the pair's delay (a delay-only fix can make
    /// the pair valid again, CODEX-3267-10). An update without a format key reaches App Open alone: the other formats
    /// keep their timing (CODEX-3267-20).
    public nonisolated static let realtimeKeys: Set<String> = formatKeys.union([
        RemoteBannerPolicy.delayKey, AppOpenPolicy.enabledKey, AppOpenPolicy.chanceKey, AppOpenPolicy.dailyCapKey,
    ])

    /// A published update with `updatedKeys` is activated in an open app.
    public nonisolated static func activatesUpdate(_ updatedKeys: Set<String>) -> Bool {
        !realtimeKeys.isDisjoint(with: updatedKeys)
    }
    public private(set) var nativeEnabled = true
    public private(set) var interstitialEnabled = true
    public private(set) var appBannerEnabled = false
    public private(set) var interstitialChance = RemoteBannerConfig.defaultInterstitialChance

    public private(set) var policy = BannerPolicy.default
    /// The policy is final: applied, failed or timed out (`isBannerPolicyReady`).
    public private(set) var ready = false
    /// Publishes activated and fetched switches, policy and readiness (`notifyPolicy`).
    public var onChange: @MainActor () -> Void = {}
    /// Every activation this configuration reads, before `onChange`: the stored values, the fetch, a fetch that answers
    /// after the deadline and each Realtime update. App Open's process-level reader (`AppOpenRemoteConfig`, #3260) takes
    /// them all; the banner, native and interstitial decisions here keep their timing.
    public var onActivated: @MainActor ([String: String]) -> Void = { _ in }

    private let source: (any BannerConfigSource)?
    private let clock: any AdsClock
    private let log: @MainActor (String) -> Void
    private var started = false
    private var closed = false
    private var timeout: (any AdsTimer)?

    public init(source: (any BannerConfigSource)?, clock: any AdsClock, log: @escaping @MainActor (String) -> Void = { _ in }) {
        self.source = source
        self.clock = clock
        self.log = log
    }

    public func load() {
        guard !started else { return }
        started = true
        guard let source else {
            ready = true
            onChange()
            return
        }
        timeout = clock.after(Self.timeoutMs) { [weak self] in self?.finish("timeout") }
        var defaults = RemoteBannerPolicy.defaults
        defaults[Self.nativeEnabledKey] = "true"
        defaults[Self.interstitialEnabledKey] = "true"
        defaults[Self.appBannerEnabledKey] = "false"
        defaults[Self.interstitialChanceKey] = String(Self.defaultInterstitialChance)
        // #3260: the App Open keys' in-app defaults (off, 30, 1); the other formats do not read them.
        defaults.merge(AppOpenPolicy.defaults) { current, _ in current }
        source.setDefaults(defaults) { [weak self] ok in
            guard let self, !self.closed else { return }
            guard ok else { return self.finish("bridge_or_fetch_failed") }
            source.setSettings(fetchTimeoutSeconds: Self.fetchTimeoutSeconds,
                               minimumFetchIntervalSeconds: Self.minimumFetchIntervalSeconds) { [weak self] ok in
                guard let self, !self.closed else { return }
                guard ok else { return self.finish("bridge_or_fetch_failed") }
                // The activated values first, so an offline start keeps the kill switch.
                source.loadActivated { [weak self] ok in
                    guard let self, self.applyStartupSnapshot(ok) else { return }
                    source.fetchAndActivate { [weak self] ok in
                        guard let self, self.applyStartupSnapshot(ok) else { return }
                        self.finish("applied")
                    }
                }
            }
        }
    }

    /// A timeout finalizes startup and its legacy banner decision. A late success can still disable either ad format.
    private func applyStartupSnapshot(_ success: Bool) -> Bool {
        guard !closed else {
            if success { refreshFormats() }
            return false
        }
        guard success, let source else {
            finish("bridge_or_fetch_failed")
            return false
        }
        let values = source.values()
        onActivated(values)
        applyFormats(values)
        if let parsed = RemoteBannerPolicy.parse(values) {
            policy = parsed
        } else {
            log("remote_config invalid_values")
        }
        onChange()
        return true
    }

    @discardableResult
    private func applyFormats(_ values: [String: String]) -> Bool {
        let native = values[Self.nativeEnabledKey, default: "true"] == "true"
        let interstitial = values[Self.interstitialEnabledKey, default: "true"] == "true"
        // The next draw reads the chance; a chance-only change does not re-run ad eligibility or preload.
        interstitialChance = Self.interstitialChance(values[Self.interstitialChanceKey])
        let appBanner = values[Self.appBannerEnabledKey] == "true"
        // The all-ads gate follows a valid pair; an invalid one keeps the current gate. The delay is not changed here.
        let allAds = RemoteBannerPolicy.parse(values)?.enabled ?? policy.enabled
        guard native != nativeEnabled || interstitial != interstitialEnabled || appBanner != appBannerEnabled
                || allAds != policy.enabled else { return false }
        nativeEnabled = native
        interstitialEnabled = interstitial
        appBannerEnabled = appBanner
        policy.enabled = allAds
        return true
    }

    /// Only ASCII digits from 0 to 100 are valid; anything else, including an absent key, gives the default.
    public nonisolated static func interstitialChance(_ value: String?) -> Int {
        guard let value, !value.isEmpty, value.utf8.allSatisfy({ (0x30...0x39).contains($0) }),
              let percent = Int(value), percent <= 100 else { return defaultInterstitialChance }
        return percent
    }

    private func activateFormatUpdate(_ updatedKeys: Set<String>) {
        source?.activateUpdate { [weak self] ok in
            guard ok else { return }
            // An update without a format key (App Open's keys, the delay alone) reaches App Open's reader only.
            if updatedKeys.isDisjoint(with: Self.formatKeys) { self?.refreshAppOpen() } else { self?.refreshFormats() }
        }
    }

    private func refreshAppOpen() {
        guard let source else { return }
        onActivated(source.values())
    }

    private func refreshFormats() {
        // Read the current activated values when a callback arrives, including when multiple updates completed together.
        guard let source else { return }
        let values = source.values()
        onActivated(values)
        if applyFormats(values) { onChange() }
    }

    private func finish(_ result: String) {
        guard !closed else { return }
        closed = true
        timeout?.cancel()
        timeout = nil
        log("remote_config \(result)")
        ready = true
        source?.observeFormatUpdates { [weak self] keys in self?.activateFormatUpdate(keys) }
        onChange()
    }
}
