import Foundation

/// App Open's Remote Config, one per process (#3260, plan "State ownership"): `tw_banner_enabled` of the latest valid
/// pair and the App Open keys, from every activation of the process at any time, also after the banner's 12-second
/// deadline (`RemoteBannerConfig.onActivated` hands each one over: the stored values, the fetch, a late fetch and each
/// Realtime update). Unlike the banner's policy it has no deadline.
///
/// Decisions read `current` after a `sync` (CODEX-3349-1, #3349): Firebase replaces its active values first and
/// delivers the activation's completion to the main actor later, so a decision in that gap would act on values that
/// are no longer the activated ones (a chance of 100 after 0 was activated, a switch already turned off). `sync` reads
/// the source's activated values now (`source`, an in-memory read once the first activation was read) and applies a
/// difference exactly as the activation's callback would; the callback that follows then changes nothing.
@MainActor
public final class AppOpenRemoteConfig {
    /// What App Open reads, as one value, so one activation that changes both is one change (RC-8).
    public struct Values: Equatable, Sendable {
        public var allAds: Bool
        public var settings: AppOpenSettings

        public init(allAds: Bool, settings: AppOpenSettings) {
            self.allAds = allAds
            self.settings = settings
        }

        /// Before any activation and without Firebase (RC-10).
        public static let `default` = Values(allAds: BannerPolicy.default.enabled, settings: .default)
    }

    /// The latest activation's values.
    public private(set) var current = Values.default
    /// Runs after each change of `current`, so the owner can drop or request an ad by reading the gates again.
    public var onChange: @MainActor () -> Void = {}

    /// The source's activated values now; nil while there is nothing to read (no Firebase, or before the first
    /// activation was read). Set by `follow`.
    public var source: @MainActor () -> [String: String]? = { nil }

    public init() {}

    /// The app's wiring: every activation `config` reads reaches this reader, and `sync` reads `config`'s source.
    public func follow(_ config: RemoteBannerConfig) {
        config.onActivated = { [weak self] values in self?.activated(values) }
        source = { [weak config] in config?.activatedNow() }
    }

    /// Reads the source's activated values now and applies them like an activation: `onChange` runs when they differ
    /// from `current`. The owner calls it before each decision reads `current`.
    public func sync() {
        if let values = source() { activated(values) }
    }

    /// An activation's `values`: each App Open key falls back on its own (RC-7); a valid pair sets the all-ads value, an
    /// invalid one keeps the last valid one (RC-13).
    public func activated(_ values: [String: String]) {
        let next = Values(allAds: RemoteBannerPolicy.parse(values)?.enabled ?? current.allAds,
                          settings: AppOpenPolicy.parse(values))
        guard next != current else { return }
        current = next
        onChange()
    }
}
