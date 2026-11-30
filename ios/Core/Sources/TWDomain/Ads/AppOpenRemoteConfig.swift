import Foundation

/// App Open's Remote Config, one per process (#3260, plan "State ownership"): `tw_banner_enabled` of the latest valid
/// pair and the App Open keys, from every activation of the process at any time, also after the banner's 12-second
/// deadline (`RemoteBannerConfig.onActivated` hands each one over: the stored values, the fetch, a late fetch and each
/// Realtime update). Unlike the banner's policy it has no deadline. Decisions read `current`; Firebase is read only in
/// the activation callbacks, never on a decision's path.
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

    public init() {}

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
