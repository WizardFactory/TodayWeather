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

public enum WatchInFlightLeaseAcquisition: Equatable, Sendable {
    case acquired(token: String, priorSequence: UInt64)
    case heldByOther(priorSequence: UInt64, expiresAt: Date)
    case lockUnavailable
}

/// Watch-local persistence shared strictly between the Watch app and its WidgetKit extension.
///
/// Uses isolated `watch.v1.*` keys inside App Group `group.net.wizardfactory.todayweather` so
/// phone-owned preferences are never read, altered, or deleted.
/// Operates with zero phone-visit gating or 120-hour inactivity expiry.
public final class WatchSnapshotStore: @unchecked Sendable {
    public static let appGroupID = "group.net.wizardfactory.todayweather"
    public static let defaultInFlightLeaseTTL: TimeInterval = 15
    public static let unitsDidChangeNotification = Notification.Name("WatchSnapshotStore.unitsDidChange")

    private enum StoreLockError: Error {
        case lockUnavailable
    }

    private enum Keys {
        static let selection = "watch.v1.selection"
        static let units = "watch.v1.units"
        static let savedPlaces = "watch.v1.savedPlaces"
        static let syncUpdatedAt = "watch.v1.syncUpdatedAt"
        static func snapshot(_ placeID: String) -> String { "watch.v1.snapshot.\(placeID)" }
        static func saveSequence(_ placeID: String) -> String { "watch.v1.snapshotSeq.\(placeID)" }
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

    private var leaseFileURL: URL? {
        lockFileURL.map { URL(fileURLWithPath: $0.path + ".leases") }
    }

    public init(defaults: UserDefaults, lockFileURL: URL? = nil) {
        self.defaults = defaults
        self.lockFileURL = lockFileURL?.standardizedFileURL
        let lockKey = lockFileURL?.standardizedFileURL.path ?? "mem:\(UUID().uuidString)"
        self.processLock = WatchLockRegistry.shared.lock(for: lockKey)
    }

    public func selectedPlace() -> WatchPlaceSelection {
        (try? withStrictStoreLock {
            read(WatchPlaceSelection.self, key: Keys.selection) ?? .currentLocation
        }) ?? .currentLocation
    }

    @discardableResult
    public func saveSelectedPlace(_ selection: WatchPlaceSelection) -> Bool {
        (try? withStrictStoreLock {
            try write(selection, key: Keys.selection)
            return true
        }) ?? false
    }

    public func units() -> WatchUnits {
        unitsIfAccessible() ?? .mobileDefault
    }

    internal func unitsIfAccessible() -> WatchUnits? {
        try? withStrictStoreLock {
            read(WatchUnits.self, key: Keys.units) ?? .mobileDefault
        }
    }

    @discardableResult
    public func saveUnits(_ units: WatchUnits) -> Bool {
        let saved = (try? withStrictStoreLock {
            try write(units, key: Keys.units)
            return true
        }) ?? false
        if saved {
            NotificationCenter.default.post(name: Self.unitsDidChangeNotification, object: nil)
        }
        return saved
    }

    public func savedPlaces() -> [WatchSavedPlace] {
        (try? withStrictStoreLock {
            read([WatchSavedPlace].self, key: Keys.savedPlaces) ?? []
        }) ?? []
    }

    /// Applies an optional versioned phone sync payload to seed saved places and units.
    /// Never overrides the Watch's active `selectedPlace()`.
    @discardableResult
    public func applyPhoneSync(_ payload: WatchSettingsSyncPayload) -> Bool {
        let applied = (try? withStrictStoreLock {
            guard payload.schemaVersion >= 1,
                  payload.schemaVersion <= WatchSettingsSyncPayload.currentSchemaVersion else {
                return false
            }
            if let prior = defaults.object(forKey: Keys.syncUpdatedAt) as? Date,
               prior > payload.updatedAt {
                return false
            }
            try write(payload.savedPlaces, key: Keys.savedPlaces)
            if let units = payload.units {
                try write(units, key: Keys.units)
            }
            defaults.set(payload.updatedAt, forKey: Keys.syncUpdatedAt)
            return true
        }) ?? false
        if applied && payload.units != nil {
            NotificationCenter.default.post(name: Self.unitsDidChangeNotification, object: nil)
        }
        return applied
    }

    /// Reads the stored snapshot for `placeID` ONLY when its units match the currently active
    /// Watch units (fail-closed on lock failure or unit mismatch).
    public func snapshot(for placeID: String) -> WatchWeatherSnapshot? {
        (try? withStrictStoreLock {
            guard let stored = read(WatchWeatherSnapshot.self, key: Keys.snapshot(placeID)) else {
                return nil
            }
            let activeUnits = read(WatchUnits.self, key: Keys.units) ?? .mobileDefault
            guard stored.units == activeUnits else {
                return nil
            }
            return stored
        }) ?? nil
    }

    public func snapshotSequence(for placeID: String) -> UInt64 {
        snapshotSequenceIfAccessible(for: placeID) ?? 0
    }

    public func snapshotSequenceIfAccessible(for placeID: String) -> UInt64? {
        try? withStrictStoreLock {
            readSequenceLocked(for: placeID)
        }
    }

    /// Saves a snapshot monotonically with strict unit-consistency and fail-closed cross-process locking:
    /// - Rejects any snapshot whose `units` disagree with the active Watch units.
    /// - Refuses to overwrite an existing snapshot with an earlier `fetchedAt` (even across unit
    ///   differences), except when a unit switch replaces a stale-unit cache with the first
    ///   response matching the newly selected units.
    /// - Increments a monotonic per-place sequence counter inside the same lock on every accepted write.
    @discardableResult
    public func saveSnapshot(_ snapshot: WatchWeatherSnapshot) -> Bool {
        (try? withStrictStoreLock {
            let activeUnits = read(WatchUnits.self, key: Keys.units) ?? .mobileDefault
            guard snapshot.units == activeUnits else {
                return false
            }
            let key = Keys.snapshot(snapshot.placeID)
            if let existing = read(WatchWeatherSnapshot.self, key: key) {
                let replacingStaleUnitWithSelectedUnit = (
                    existing.units != activeUnits && snapshot.units == activeUnits
                )
                if !replacingStaleUnitWithSelectedUnit && existing.fetchedAt > snapshot.fetchedAt {
                    return false
                }
            }
            try write(snapshot, key: key)
            let nextSequence = readSequenceLocked(for: snapshot.placeID) &+ 1
            defaults.set(NSNumber(value: nextSequence), forKey: Keys.saveSequence(snapshot.placeID))
            return true
        }) ?? false
    }

    @discardableResult
    public func clearSnapshot(for placeID: String) -> Bool {
        (try? withStrictStoreLock {
            defaults.removeObject(forKey: Keys.snapshot(placeID))
            return true
        }) ?? false
    }

    /// Atomically checks for an existing active lease, reads the current save sequence, and acquires
    /// a new lease inside a single strict lock critical section.
    /// When `lockFileURL != nil`, leases are persisted in `<lockFileURL.path>.leases` under `flock`
    /// so cross-process visibility does not depend on `cfprefsd` propagation delay.
    public func tryAcquireInFlightLease(
        for placeID: String,
        identity: String,
        now: Date,
        ttl: TimeInterval = WatchSnapshotStore.defaultInFlightLeaseTTL
    ) -> WatchInFlightLeaseAcquisition {
        do {
            return try withStrictStoreLock {
                let priorSequence = readSequenceLocked(for: placeID)
                if let existing = try readLeaseLocked(for: placeID),
                   existing.identity == identity,
                   existing.expiresAt > now {
                    return .heldByOther(priorSequence: priorSequence, expiresAt: existing.expiresAt)
                }
                let token = UUID().uuidString
                let lease = InFlightLease(
                    token: token,
                    identity: identity,
                    expiresAt: now.addingTimeInterval(ttl)
                )
                try writeLeaseLocked(lease, for: placeID, now: now)
                return .acquired(token: token, priorSequence: priorSequence)
            }
        } catch {
            return .lockUnavailable
        }
    }

    public func beginInFlightLease(
        for placeID: String,
        identity: String,
        now: Date,
        ttl: TimeInterval = WatchSnapshotStore.defaultInFlightLeaseTTL
    ) -> String? {
        switch tryAcquireInFlightLease(for: placeID, identity: identity, now: now, ttl: ttl) {
        case .acquired(let token, _):
            return token
        case .heldByOther, .lockUnavailable:
            return nil
        }
    }

    @discardableResult
    public func endInFlightLease(for placeID: String, token: String) -> Bool {
        (try? withStrictStoreLock {
            if let existing = try readLeaseLocked(for: placeID), existing.token == token {
                try removeLeaseLocked(for: placeID)
            }
            return true
        }) ?? false
    }

    internal struct PeerPollState: Sendable {
        let snapshot: WatchWeatherSnapshot?
        let sequence: UInt64
        let hasActiveLease: Bool
    }

    public func hasActiveInFlightLease(for placeID: String, identity: String, now: Date) -> Bool {
        (try? withStrictStoreLock {
            guard let lease = try readLeaseLocked(for: placeID) else {
                return false
            }
            return lease.identity == identity && lease.expiresAt > now
        }) ?? false
    }

    internal func peerPollState(for placeID: String, identity: String, units: WatchUnits, now: Date) -> PeerPollState? {
        try? withStrictStoreLock {
            let activeUnits = read(WatchUnits.self, key: Keys.units) ?? .mobileDefault
            let rawStored = read(WatchWeatherSnapshot.self, key: Keys.snapshot(placeID))
            let validStored = (rawStored?.units == activeUnits && rawStored?.units == units) ? rawStored : nil
            let sequence = readSequenceLocked(for: placeID)
            let lease = try readLeaseLocked(for: placeID)
            let hasActiveLease = (lease?.identity == identity) && ((lease?.expiresAt ?? .distantPast) > now)
            return PeerPollState(snapshot: validStored, sequence: sequence, hasActiveLease: hasActiveLease)
        }
    }

    private func withStrictStoreLock<T>(_ body: () throws -> T) throws -> T {
        processLock.lock()
        defer { processLock.unlock() }

        guard let lockFileURL else {
            return try body()
        }

        let dir = lockFileURL.deletingLastPathComponent()
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        } catch {
            throw StoreLockError.lockUnavailable
        }

        let fd = open(lockFileURL.path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        guard fd >= 0 else {
            throw StoreLockError.lockUnavailable
        }
        defer { close(fd) }

        while flock(fd, LOCK_EX) != 0 {
            if errno != EINTR {
                throw StoreLockError.lockUnavailable
            }
        }
        defer { _ = flock(fd, LOCK_UN) }

        return try body()
    }

    private func readSequenceLocked(for placeID: String) -> UInt64 {
        (defaults.object(forKey: Keys.saveSequence(placeID)) as? NSNumber)?.uint64Value ?? 0
    }

    private func readLeaseLocked(for placeID: String) throws -> InFlightLease? {
        if let leaseFileURL {
            let map = try readLeaseFileLocked(at: leaseFileURL)
            return map[placeID]
        }
        return read(InFlightLease.self, key: Keys.inFlightLease(placeID))
    }

    private func writeLeaseLocked(_ lease: InFlightLease, for placeID: String, now: Date) throws {
        if let leaseFileURL {
            var map = try readLeaseFileLocked(at: leaseFileURL)
            map = map.filter { $0.value.expiresAt > now }
            map[placeID] = lease
            try writeLeaseFileLocked(map, to: leaseFileURL)
            return
        }
        try write(lease, key: Keys.inFlightLease(placeID))
    }

    private func removeLeaseLocked(for placeID: String) throws {
        if let leaseFileURL {
            var map = try readLeaseFileLocked(at: leaseFileURL)
            map.removeValue(forKey: placeID)
            try writeLeaseFileLocked(map, to: leaseFileURL)
            return
        }
        defaults.removeObject(forKey: Keys.inFlightLease(placeID))
    }

    private func readLeaseFileLocked(at url: URL) throws -> [String: InFlightLease] {
        guard let data = try readLocalFileLocked(at: url.path) else {
            return [:]
        }
        if data.isEmpty {
            return [:]
        }
        do {
            return try JSONDecoder().decode([String: InFlightLease].self, from: data)
        } catch {
            throw StoreLockError.lockUnavailable
        }
    }

    private func readLocalFileLocked(at path: String) throws -> Data? {
        let fd = open(path, O_RDONLY)
        if fd < 0 {
            if errno == ENOENT {
                return nil
            }
            throw StoreLockError.lockUnavailable
        }
        defer { close(fd) }

        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = buffer.withUnsafeMutableBytes { ptr in
                Darwin.read(fd, ptr.baseAddress, ptr.count)
            }
            if count > 0 {
                data.append(buffer, count: count)
            } else if count == 0 {
                return data
            } else if errno == EINTR {
                continue
            } else {
                throw StoreLockError.lockUnavailable
            }
        }
    }

    private func writeLeaseFileLocked(_ map: [String: InFlightLease], to url: URL) throws {
        do {
            let data = try JSONEncoder().encode(map)
            try data.write(to: url, options: .atomic)
        } catch {
            throw StoreLockError.lockUnavailable
        }
    }

    private func read<T: Decodable>(_ type: T.Type, key: String) -> T? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    private func write<T: Encodable>(_ value: T, key: String) throws {
        let data = try JSONEncoder().encode(value)
        defaults.set(data, forKey: key)
    }
}
