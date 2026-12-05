import Darwin
import Foundation

/// Shared in-process mutex registry keyed by canonical lock-file path so separate
/// `WatchSnapshotStore` instances targeting the same lock file serialize both in-process
/// and across processes (via `Darwin.flock`).
private final class WatchLockRegistry: @unchecked Sendable {
    static let shared = WatchLockRegistry()

    private let guardLock = NSLock()
    private var locks: [String: NSLock] = [:]

    func lock(for key: String) -> NSLock {
        guardLock.withLock {
            if let existing = locks[key] { return existing }
            let created = NSLock()
            locks[key] = created
            return created
        }
    }
}

/// Watch-local persistence shared strictly between the Watch app and its WidgetKit extension.
///
/// Uses isolated `watch.v1.*` keys inside App Group `group.net.wizardfactory.todayweather` so
/// phone-owned preferences are never read, altered, or deleted.
/// Operates with zero phone-visit gating or 120-hour inactivity expiry.
public final class WatchSnapshotStore: @unchecked Sendable {
    public static let appGroupID = "group.net.wizardfactory.todayweather"
    public static let defaultInFlightLeaseTTL: TimeInterval = 15

    private enum Keys {
        static let selection = "watch.v1.selection"
        static let units = "watch.v1.units"
        static let savedPlaces = "watch.v1.savedPlaces"
        static let syncUpdatedAt = "watch.v1.syncUpdatedAt"
        static func snapshot(_ placeID: String) -> String { "watch.v1.snapshot.\(placeID)" }
        static func inFlightLease(_ placeID: String) -> String { "watch.v1.inflight.\(placeID)" }
    }

    private struct InFlightLease: Codable, Equatable {
        let token: String
        let identity: String
        let expiresAt: Date
    }

    public static let shared: WatchSnapshotStore = {
        let defaults = UserDefaults(suiteName: appGroupID) ?? .standard
        let lockURL = FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: appGroupID)?
            .appendingPathComponent("watch.v1.store.lock")
        return WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
    }()

    private let defaults: UserDefaults
    private let lockFileURL: URL?
    private let processLock: NSLock

    public init(defaults: UserDefaults, lockFileURL: URL? = nil) {
        self.defaults = defaults
        self.lockFileURL = lockFileURL?.standardizedFileURL
        let lockKey = lockFileURL?.standardizedFileURL.path ?? "mem:\(UUID().uuidString)"
        self.processLock = WatchLockRegistry.shared.lock(for: lockKey)
    }

    public func selectedPlace() -> WatchPlaceSelection {
        withStoreLock {
            read(WatchPlaceSelection.self, key: Keys.selection) ?? .currentLocation
        }
    }

    public func saveSelectedPlace(_ selection: WatchPlaceSelection) {
        withStoreLock {
            write(selection, key: Keys.selection)
        }
    }

    public func units() -> WatchUnits {
        withStoreLock {
            read(WatchUnits.self, key: Keys.units) ?? .mobileDefault
        }
    }

    public func saveUnits(_ units: WatchUnits) {
        withStoreLock {
            write(units, key: Keys.units)
        }
    }

    public func savedPlaces() -> [WatchSavedPlace] {
        withStoreLock {
            read([WatchSavedPlace].self, key: Keys.savedPlaces) ?? []
        }
    }

    /// Applies an optional versioned phone sync payload to seed saved places and units.
    /// Never overrides the Watch's active `selectedPlace()`.
    public func applyPhoneSync(_ payload: WatchSettingsSyncPayload) {
        withStoreLock {
            guard payload.schemaVersion >= 1,
                  payload.schemaVersion <= WatchSettingsSyncPayload.currentSchemaVersion else {
                return
            }
            if let prior = defaults.object(forKey: Keys.syncUpdatedAt) as? Date,
               prior > payload.updatedAt {
                return
            }
            write(payload.savedPlaces, key: Keys.savedPlaces)
            if let units = payload.units {
                write(units, key: Keys.units)
            }
            defaults.set(payload.updatedAt, forKey: Keys.syncUpdatedAt)
        }
    }

    public func snapshot(for placeID: String) -> WatchWeatherSnapshot? {
        withStoreLock {
            read(WatchWeatherSnapshot.self, key: Keys.snapshot(placeID))
        }
    }

    /// Saves a snapshot monotonically with unit-consistency and cross-process file locking:
    /// - If explicit selected units are stored, rejects any snapshot whose `units` disagree.
    /// - Refuses to overwrite an existing snapshot with an earlier `fetchedAt` (even across unit
    ///   differences), except when an explicit unit switch replaces a stale-unit cache with the
    ///   first response matching the newly selected units.
    @discardableResult
    public func saveSnapshot(_ snapshot: WatchWeatherSnapshot) -> Bool {
        withStoreLock {
            let explicitUnits = read(WatchUnits.self, key: Keys.units)
            if let explicitUnits, snapshot.units != explicitUnits {
                return false
            }
            let key = Keys.snapshot(snapshot.placeID)
            if let existing = read(WatchWeatherSnapshot.self, key: key) {
                let replacingStaleUnitWithSelectedUnit = (
                    explicitUnits != nil
                        && existing.units != explicitUnits
                        && snapshot.units == explicitUnits
                )
                if !replacingStaleUnitWithSelectedUnit && existing.fetchedAt > snapshot.fetchedAt {
                    return false
                }
            }
            write(snapshot, key: key)
            return true
        }
    }

    public func clearSnapshot(for placeID: String) {
        withStoreLock {
            defaults.removeObject(forKey: Keys.snapshot(placeID))
        }
    }

    public func beginInFlightLease(
        for placeID: String,
        identity: String,
        now: Date,
        ttl: TimeInterval = WatchSnapshotStore.defaultInFlightLeaseTTL
    ) -> String {
        withStoreLock {
            let token = UUID().uuidString
            let lease = InFlightLease(token: token, identity: identity, expiresAt: now.addingTimeInterval(ttl))
            write(lease, key: Keys.inFlightLease(placeID))
            return token
        }
    }

    public func endInFlightLease(for placeID: String, token: String) {
        withStoreLock {
            let key = Keys.inFlightLease(placeID)
            if let existing = read(InFlightLease.self, key: key), existing.token == token {
                defaults.removeObject(forKey: key)
            }
        }
    }

    public func hasActiveInFlightLease(for placeID: String, identity: String, now: Date) -> Bool {
        withStoreLock {
            guard let lease = read(InFlightLease.self, key: Keys.inFlightLease(placeID)) else {
                return false
            }
            return lease.identity == identity && lease.expiresAt > now
        }
    }

    private func withStoreLock<T>(_ body: () throws -> T) rethrows -> T {
        processLock.lock()
        defer { processLock.unlock() }

        guard let lockFileURL else {
            return try body()
        }

        let dir = lockFileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let fd = open(lockFileURL.path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        guard fd >= 0 else {
            return try body()
        }
        defer { close(fd) }

        while flock(fd, LOCK_EX) != 0 {
            if errno != EINTR { break }
        }
        defer { _ = flock(fd, LOCK_UN) }

        return try body()
    }

    private func read<T: Decodable>(_ type: T.Type, key: String) -> T? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    private func write<T: Encodable>(_ value: T, key: String) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        defaults.set(data, forKey: key)
    }
}
