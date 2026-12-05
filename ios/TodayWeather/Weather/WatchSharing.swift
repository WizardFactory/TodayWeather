import Foundation
import TWStorage
import TWWatch
import WatchConnectivity

/// The phone's saved places and units as the versioned Watch catalog (#3339).
///
/// Saved-place identifiers start from the widget identity rule (`WidgetSharing.id`), so reordering the
/// list, editing another place or selecting a different place on the phone never changes them; the
/// sender then maps them through `WatchPlaceIdentityRegistry` so an address or name edit keeps the
/// identifier the Watch knows. The phone's selected place is deliberately not sent: the Watch keeps its
/// own explicit selection.
enum WatchSharing {
    static func phonePlace(_ place: Place) -> WatchPhonePlace {
        WatchPhonePlace(
            id: WidgetSharing.id(place),
            name: place.name,
            address: place.address,
            lat: place.location?.lat,
            long: place.location?.long,
            isCurrentPosition: place.currentPosition,
            isDisabled: place.disable
        )
    }

    static func units(_ units: UnitSettings) -> WatchUnits {
        WatchUnits(
            temperatureUnit: units.temperatureUnit,
            windSpeedUnit: units.windSpeedUnit,
            pressureUnit: units.pressureUnit,
            distanceUnit: units.distanceUnit,
            precipitationUnit: units.precipitationUnit,
            airUnit: units.airUnit
        )
    }

    /// The catalog content of `state`: enabled saved places with coordinates (not the current position)
    /// and the six units.
    static func content(_ state: AppState) -> WatchSyncContent {
        WatchSyncContent(
            savedPlaces: WatchSyncCatalog.savedPlaces(from: state.places.map(phonePlace)),
            units: units(state.units)
        )
    }

    /// `content(_:)` with saved-place identifiers mapped to their persistent Watch identities;
    /// `identities` is updated to the places of `state`.
    static func content(_ state: AppState, identities: inout WatchPlaceIdentityRegistry) -> WatchSyncContent {
        WatchSyncContent(
            savedPlaces: WatchSyncCatalog.savedPlaces(from: identities.assign(state.places.map(phonePlace))),
            units: units(state.units)
        )
    }
}

/// What a Watch catalog carries, compared to skip sends that would change nothing.
struct WatchSyncContent: Equatable, Sendable {
    let savedPlaces: [WatchSavedPlace]
    let units: WatchUnits
}

/// Events from the WatchConnectivity session.
enum WatchSyncTransportEvent: Equatable, Sendable {
    case activationCompleted(activated: Bool)
    /// Pairing or Watch app installation changed (`sessionWatchStateDidChange`).
    case watchStateChanged
    /// The session deactivated (for example after switching watches) and must be activated again.
    case deactivated
}

/// The WatchConnectivity surface the phone sender needs, replaceable in tests.
protocol WatchSyncTransport: AnyObject, Sendable {
    var isSupported: Bool { get }
    var isActivated: Bool { get }
    var isPaired: Bool { get }
    var isWatchAppInstalled: Bool { get }
    func activate()
    func updateApplicationContext(_ context: [String: Any]) throws
}

/// Phone end of the optional Watch settings sync.
///
/// Sends the latest catalog as the WatchConnectivity application context, which the system keeps and
/// delivers to the Watch app when it next runs. Every new catalog gets a strictly increasing revision
/// (`max(last + 1, now in milliseconds)`, persisted, so it also survives a reinstall's reset). Until the
/// session is activated and a paired Watch has the app installed, the newest payload waits and is sent
/// on activation or on a Watch state change. After a deactivation (switching to another Watch) the
/// session is activated again and the latest catalog is resent with a new revision, even when it was
/// already delivered to the previous Watch. Saved-place identifiers are persisted in
/// `identitiesKey` (see `WatchPlaceIdentityRegistry`). Nothing here blocks or changes the phone app.
final class WatchPhoneSync: @unchecked Sendable {
    static let revisionKey = "watchSync.revision"
    static let identitiesKey = "watchSync.placeIdentities"

    private let transport: any WatchSyncTransport
    private let defaults: UserDefaults
    private let now: @Sendable () -> Date
    private let lock = NSLock()
    private var pending: WatchSettingsSyncPayload?
    /// The newest published catalog, kept after delivery so a replacement Watch receives it.
    private var latestContent: WatchSyncContent?
    private var activationRequested = false

    init(transport: any WatchSyncTransport, defaults: UserDefaults = .standard, now: @escaping @Sendable () -> Date = { Date() }) {
        self.transport = transport
        self.defaults = defaults
        self.now = now
    }

    /// The live sender over `WCSession.default`.
    static func live() -> WatchPhoneSync {
        let transport = WCSessionTransport()
        let sync = WatchPhoneSync(transport: transport)
        transport.onEvent = { [weak sync] event in sync?.handle(event) }
        return sync
    }

    /// The payload waiting for an activated session with a reachable installed Watch app.
    var pendingPayload: WatchSettingsSyncPayload? {
        lock.withLock { pending }
    }

    /// Publishes the catalog of `state` when it differs from the last one published by this process.
    func publish(_ state: AppState) {
        lock.withLock {
            guard transport.isSupported else { return }
            var identities = loadIdentitiesLocked()
            let content = WatchSharing.content(state, identities: &identities)
            saveIdentitiesLocked(identities)
            if content != latestContent {
                latestContent = content
                pending = makePayloadLocked(content)
            }
            flushLocked()
        }
    }

    func handle(_ event: WatchSyncTransportEvent) {
        lock.withLock {
            guard transport.isSupported else { return }
            switch event {
            case .activationCompleted:
                activationRequested = false
            case .watchStateChanged:
                break
            case .deactivated:
                // Apple's Watch-switch flow: the session must be activated again for the new Watch,
                // which has not received the catalog yet, so the latest one is queued again.
                if pending == nil, let latestContent {
                    pending = makePayloadLocked(latestContent)
                }
                activationRequested = true
                transport.activate()
                return
            }
            flushLocked()
        }
    }

    private func makePayloadLocked(_ content: WatchSyncContent) -> WatchSettingsSyncPayload {
        WatchSettingsSyncPayload(
            revision: nextRevisionLocked(),
            updatedAt: now(),
            units: content.units,
            savedPlaces: content.savedPlaces
        )
    }

    private func loadIdentitiesLocked() -> WatchPlaceIdentityRegistry {
        guard let data = defaults.data(forKey: Self.identitiesKey),
              let registry = try? JSONDecoder().decode(WatchPlaceIdentityRegistry.self, from: data) else {
            return WatchPlaceIdentityRegistry()
        }
        return registry
    }

    private func saveIdentitiesLocked(_ registry: WatchPlaceIdentityRegistry) {
        guard let data = try? JSONEncoder().encode(registry),
              data != defaults.data(forKey: Self.identitiesKey) else { return }
        defaults.set(data, forKey: Self.identitiesKey)
    }

    private func nextRevisionLocked() -> UInt64 {
        let stored = (defaults.object(forKey: Self.revisionKey) as? NSNumber)?.uint64Value ?? 0
        let clock = UInt64(max(0, (now().timeIntervalSince1970 * 1_000).rounded(.down)))
        let next = max(stored &+ 1, clock)
        defaults.set(NSNumber(value: next), forKey: Self.revisionKey)
        return next
    }

    private func flushLocked() {
        guard let payload = pending, transport.isSupported else { return }
        guard transport.isActivated else {
            if !activationRequested {
                activationRequested = true
                transport.activate()
            }
            return
        }
        guard transport.isPaired, transport.isWatchAppInstalled else { return }
        do {
            try transport.updateApplicationContext(WatchSyncEnvelope.encode(payload))
            pending = nil
        } catch {
            // Kept for the next activation, Watch state change or publish.
        }
    }
}

/// `WCSession.default` as a `WatchSyncTransport`.
final class WCSessionTransport: NSObject, WatchSyncTransport, WCSessionDelegate, @unchecked Sendable {
    var onEvent: (@Sendable (WatchSyncTransportEvent) -> Void)?
    private let session: WCSession?

    override init() {
        session = WCSession.isSupported() ? WCSession.default : nil
        super.init()
    }

    var isSupported: Bool { session != nil }
    var isActivated: Bool { session?.activationState == .activated }
    var isPaired: Bool { session?.isPaired ?? false }
    var isWatchAppInstalled: Bool { session?.isWatchAppInstalled ?? false }

    func activate() {
        guard let session else { return }
        session.delegate = self
        session.activate()
    }

    func updateApplicationContext(_ context: [String: Any]) throws {
        try session?.updateApplicationContext(context)
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: (any Error)?) {
        onEvent?(.activationCompleted(activated: activationState == .activated))
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) {
        // Apple's multi-watch flow: activate again for the newly paired watch.
        onEvent?(.deactivated)
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        onEvent?(.watchStateChanged)
    }
}
