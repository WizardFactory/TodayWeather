import Foundation
import TWModel

/// The Google Consent Mode v2 signals the app sends to Firebase Analytics (`ad_personalization` is always denied).
public struct AnalyticsConsent: Equatable, Sendable {
    public var analyticsStorage: Bool
    public var adStorage: Bool
    public var adUserData: Bool

    public init(analyticsStorage: Bool, adStorage: Bool = false, adUserData: Bool = false) {
        self.analyticsStorage = analyticsStorage
        self.adStorage = adStorage
        self.adUserData = adUserData
    }

    public static let denied = AnalyticsConsent(analyticsStorage: false, adStorage: false, adUserData: false)
}

/// The Firebase Analytics calls the app makes (the Cordova plugin's bridge).
@MainActor
public protocol AnalyticsSdk: AnyObject {
    func setCollectionEnabled(_ enabled: Bool)
    /// Consent mode: `analytics_storage`, `ad_storage` and `ad_user_data` as given; `ad_personalization` always denied.
    func setConsent(_ consent: AnalyticsConsent)
    func logEvent(_ name: String, _ parameters: [(String, AnalyticsParameter)])
    func setUserProperty(_ value: String, forName name: String)
}

/// Where the usage analytics choice and the SDK's collection state are kept. The Cordova app kept the choice in
/// WebView storage (`twAnalyticsConsentV1`) and the plugin persisted the collection flag on its own; a write can
/// fail.
@MainActor
public protocol AnalyticsConsentRecords: AnyObject {
    /// The stored choice as written (`"true"`, `"false"`), nil when there is none or it cannot be read.
    func readChoice() -> String?
    /// Writes the choice; false when it was not written.
    func writeChoice(_ value: Bool) -> Bool
    /// Removes the choice; false when it could not be removed.
    func removeChoice() -> Bool
    /// The collection state recorded after the SDK calls; false when there is none or it cannot be read.
    func readCollection() -> Bool
    /// Records the collection state; false when it was not written.
    func writeCollection(_ enabled: Bool) -> Bool
}

/// `Monetization`'s usage analytics (service.monetization.js), port of the Android `Analytics` with `ConsentStore`
/// and the iOS `att_status` user property of #2945. The SDK calls are synchronous here.
///
/// Collection runs with analytics storage granted (plus separate ATT/UMP-gated `ad_storage` / `ad_user_data`
/// measurement consent on iOS per `#3409`; `ad_personalization` stays denied) while the menu's 이용 통계 shows 켜짐: after
/// the user turned it on, or, without a stored choice, by default where the device region allows it (`AnalyticsRegion`,
/// AK 2026-11-24; `specs/analytics-default-on.md`). A stored choice wins over the region, and the default writes no
/// choice, so a stored value always means the user chose. A grant restores at the start only when both records still
/// hold it, as the plugin's persisted flag corroborated WebView storage, so a withdrawal whose choice could not be
/// written still holds when the collection state was written. Events follow `AnalyticsSchema` and carry
/// `measurement_version` and `trafficType`.
@MainActor
public final class UsageAnalytics {
    /// `screen_class` of the Cordova build's screen views, kept so reports continue.
    public static let screenClass = "Cordova"
    /// The values the `att_status` user property takes (`trackingStatuses`).
    public static let trackingStatuses = ["authorized", "denied", "restricted", "not_determined", "unavailable"]

    /// Whether collection is on, which the menu row shows (켜짐 or 꺼짐): the stored choice, else the region's default.
    public private(set) var choice = false
    /// Runs when `choice` changes.
    public var onChoiceChange: @MainActor (Bool) -> Void = { _ in }

    /// The device region's default without a stored choice: on outside the EEA, the United Kingdom and Switzerland.
    public let collectsByDefault: Bool
    private let sdk: any AnalyticsSdk
    private let records: any AnalyticsConsentRecords
    private let trafficType: String
    private let log: @MainActor (String) -> Void
    private var enabled = false
    private var started = false
    private var lastScreen: String?
    private var pendingScreen: String?
    private var trackingStatus: String?
    private var sentTrackingStatus: String?
    private var adMeasurementConsent = AdMeasurementConsent.denied
    private var appliedConsent: AnalyticsConsent?

    /// `trafficType` is `development` for builds with Google's test units or debug builds, `production` otherwise.
    /// `region` is the device's region (`Locale.current.region?.identifier`); nil when unknown.
    public init(sdk: any AnalyticsSdk, records: any AnalyticsConsentRecords, trafficType: String, region: String?,
                log: @escaping @MainActor (String) -> Void = { _ in }) {
        collectsByDefault = AnalyticsRegion.collectsByDefault(region: region)
        self.sdk = sdk
        self.records = records
        self.trafficType = trafficType
        self.log = log
    }

    /// Applies the stored choice, else the region's default (`init` with `storageReady`); later calls do nothing.
    public func start() {
        guard !started else { return }
        started = true
        let (value, stored) = startChoice()
        setChoice(value)
        _ = applyCollection(choice, stored: stored)
    }

    /// The choice of the dialog (`setCollectionEnabled`): collection stops at once and every consent type is denied
    /// before any file is written, then the choice is written and applied. False when it could not be fully applied
    /// (`LOC_PRIVACY_SAVE_FAILED`); collection is then off for this run. A choice that cannot be written keeps the stored
    /// value as it was (`specs/analytics-default-on.md`): a decline is never erased, and an old grant is withdrawn at the
    /// next start by the collection-state check, whose record now says off. Accepted residual (2026-11-24): without a
    /// stored grant, a withdrawal that cannot be persisted gives way to the region default at the next start.
    @discardableResult
    public func setCollectionEnabled(_ value: Bool) -> Bool {
        enabled = false
        pendingScreen = nil
        sdk.setCollectionEnabled(false)
        sdk.setConsent(.denied)
        appliedConsent = .denied
        let saved = writeChoice(value)
        setChoice(saved && value)
        // A failed grant leaves both records as they were (CODEX-3187-4): off for this run, nothing rewritten.
        if value && !saved {
            lastScreen = nil
            sentTrackingStatus = nil
            return false
        }
        return applyCollection(choice, stored: true) && saved
    }

    /// An event of the schema with its own fields only; false when it is dropped or not sent.
    @discardableResult
    public func track(_ name: String, _ params: [String: AnalyticsValue]) -> Bool {
        guard let safe = AnalyticsSchema.validate(name, params) else { return false }
        return emit(name, safe)
    }

    /// A route shown (`$stateChangeSuccess`): only after an opt-in, only the fixed names, not the same one twice in a
    /// row. The latest one before collection is enabled is sent once it is.
    public func screen(_ name: String) {
        guard choice else {
            pendingScreen = nil
            return
        }
        guard AnalyticsSchema.isScreen(name), !(lastScreen.map { JSString.equal($0, name) } ?? false) else { return }
        pendingScreen = name
        if emit("screen_view", [("screen_name", .text(name)), ("screen_class", .text(Self.screenClass))]) {
            lastScreen = name
            pendingScreen = nil
        }
    }

    /// The ATT status of the `request_policy` report (`setAdTrackingStatus`): kept, and set as the `att_status` user
    /// property while collection is enabled, again after a later opt-in.
    public func setAdTrackingStatus(_ status: String) {
        guard Self.trackingStatuses.contains(where: { JSString.equal($0, status) }) else { return }
        trackingStatus = status
        applyTrackingStatus()
    }

    /// Updates the separate advertising measurement consent (`ad_storage`, `ad_user_data`; `#3409`).
    /// Kept while collection is off without sending any grant; applied immediately while collection is enabled
    /// (deduplicated against the last sent consent) and restored on a later opt-in.
    public func setAdMeasurementConsent(_ consent: AdMeasurementConsent) {
        adMeasurementConsent = consent
        guard enabled else { return }
        let next = activeConsent()
        guard appliedConsent != next else { return }
        appliedConsent = next
        sdk.setConsent(next)
    }

    private func activeConsent() -> AnalyticsConsent {
        AnalyticsConsent(analyticsStorage: true, adStorage: adMeasurementConsent.adStorage,
                         adUserData: adMeasurementConsent.adUserData)
    }

    private func applyTrackingStatus() {
        guard enabled, let status = trackingStatus, status != sentTrackingStatus else { return }
        sentTrackingStatus = status
        sdk.setUserProperty(status, forName: "att_status")
    }

    private func emit(_ name: String, _ params: [(String, AnalyticsParameter)]) -> Bool {
        guard enabled else { return false }
        sdk.logEvent(name, params + [("measurement_version", .integer(AnalyticsSchema.measurementVersion)),
                                     ("traffic_type", .text(trafficType))])
        return true
    }

    /// The choice at the start and whether it was stored: only a readable stored "true" that the collection state confirms
    /// collects (an unconfirmed grant is withdrawn and written so); any other stored record, readable or not, leaves
    /// collection off. Without a stored choice the region decides, and nothing is written.
    private func startChoice() -> (value: Bool, stored: Bool) {
        switch records.readChoice() {
        case nil:
            return (collectsByDefault, false)
        case "true":
            if records.readCollection() { return (true, true) }
            _ = writeChoice(false)
            return (false, true)
        default:
            return (false, true)
        }
    }

    /// Writes the choice (`persistChoice`); when that fails the stored value stays as it was (shared spec, 2026-11-24): a
    /// decline is never erased into "no choice", and an old grant is withdrawn at the next start by the collection-state
    /// check.
    private func writeChoice(_ value: Bool) -> Bool {
        if records.writeChoice(value) { return true }
        log("collection storage_write_failed")
        return false
    }

    private func setChoice(_ value: Bool) {
        guard choice != value else { return }
        choice = value
        onChoiceChange(value)
    }

    /// Collection off and every consent type denied before any file is written; for a grant the collection state is
    /// recorded first, and only then are analytics storage granted and collection enabled. A failure leaves everything
    /// off without the SDK ever collecting. A failed stored grant is withdrawn and written so; a failed default writes no
    /// choice, so the next start tries the default again.
    private func applyCollection(_ value: Bool, stored: Bool) -> Bool {
        enabled = false
        lastScreen = nil
        sentTrackingStatus = nil
        sdk.setCollectionEnabled(false)
        sdk.setConsent(.denied)
        appliedConsent = .denied
        guard value else {
            _ = records.writeCollection(false)
            log("collection disabled")
            return true
        }
        guard records.writeCollection(true) else {
            setChoice(false)
            pendingScreen = nil
            _ = records.writeCollection(false)
            if stored { _ = writeChoice(false) }
            log("collection write_failed")
            return false
        }
        let consent = activeConsent()
        sdk.setConsent(consent)
        appliedConsent = consent
        sdk.setCollectionEnabled(true)
        enabled = true
        log(stored ? "collection enabled" : "collection enabled region_default")
        applyTrackingStatus()
        if let pending = pendingScreen { screen(pending) }
        return true
    }
}
