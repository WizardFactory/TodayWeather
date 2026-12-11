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
    /// Posted (object: the store) after accepted units change through `saveUnits` or a phone sync.
    public static let unitsDidChangeNotification = Notification.Name("WatchSnapshotStore.unitsDidChange")
    /// Posted (object: the store) after a phone catalog is applied.
    public static let catalogDidChangeNotification = Notification.Name("WatchSnapshotStore.catalogDidChange")

    private enum StoreLockError: Error {
        case lockUnavailable
    }

    private enum Keys {
        static let selection = "watch.v1.selection"
        static let units = "watch.v1.units"
        static let savedPlaces = "watch.v1.savedPlaces"
        static let syncUpdatedAt = "watch.v1.syncUpdatedAt"
        static let syncRevision = "watch.v1.syncRevision"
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
    /// Identifies the backing storage, so observers can tell whether a notification posted by another
    /// store instance concerns the same data (same lock file, or the same defaults object).
    public let storageIdentity: String

    private var leaseFileURL: URL? {
        lockFileURL.map { URL(fileURLWithPath: $0.path + ".leases") }
    }

    public init(defaults: UserDefaults, lockFileURL: URL? = nil) {
        self.defaults = defaults
        self.lockFileURL = lockFileURL?.standardizedFileURL
        let lockKey = lockFileURL?.standardizedFileURL.path ?? "mem:\(UUID().uuidString)"
        self.processLock = WatchLockRegistry.shared.lock(for: lockKey)
        self.storageIdentity = lockFileURL.map { "file:" + $0.standardizedFileURL.path }
            ?? "defaults:\(ObjectIdentifier(defaults).hashValue)"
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
            NotificationCenter.default.post(name: Self.unitsDidChangeNotification, object: self)
        }
        return saved
    }

    public func savedPlaces() -> [WatchSavedPlace] {
        (try? withStrictStoreLock {
            read([WatchSavedPlace].self, key: Keys.savedPlaces) ?? []
        }) ?? []
    }

    /// The Watch selection with its catalog availability, read in one critical section.
    ///
    /// A saved selection is `.removed` only after a phone catalog has been applied and no longer
    /// lists it; before any sync there is no catalog to compare against.
    public func selectionState() -> WatchSelectionState {
        (try? withStrictStoreLock {
            let selection = read(WatchPlaceSelection.self, key: Keys.selection) ?? .currentLocation
            let catalog = read([WatchSavedPlace].self, key: Keys.savedPlaces)
            return WatchSelectionState(
                selection: selection,
                availability: Self.availability(of: selection, catalog: catalog),
                savedPlaces: catalog ?? []
            )
        }) ?? WatchSelectionState(selection: .currentLocation, availability: .currentLocation, savedPlaces: [])
    }

    /// The last applied phone revision and time, or `nil` before the first accepted catalog.
    public func appliedSyncMarker() -> (revision: UInt64, updatedAt: Date)? {
        (try? withStrictStoreLock {
            guard let updatedAt = defaults.object(forKey: Keys.syncUpdatedAt) as? Date else { return nil }
            let revision = (defaults.object(forKey: Keys.syncRevision) as? NSNumber)?.uint64Value ?? 0
            return (revision, updatedAt)
        }) ?? nil
    }

    /// Applies an optional versioned phone sync payload to seed saved places and units.
    /// Never overrides the Watch's active `selectedPlace()`.
    @discardableResult
    public func applyPhoneSync(_ payload: WatchSettingsSyncPayload) -> Bool {
        applyPhoneSyncResult(payload).isApplied
    }

    /// Applies a full phone catalog atomically when it is newer than the last applied one.
    ///
    /// - Rejects unsupported schemas and any payload whose `(revision, updatedAt)` is not strictly newer
    ///   (replays, duplicates and out-of-order deliveries).
    /// - Replaces the catalog; places that were removed or edited lose their cached snapshot so an old
    ///   identity can never be displayed for the new entry.
    /// - Keeps the explicit Watch selection. A selected place that is still listed has its request data
    ///   refreshed; a removed one stays selected and is reported as removed so the UI offers recovery.
    public func applyPhoneSyncResult(_ payload: WatchSettingsSyncPayload) -> WatchSyncApplyOutcome {
        guard payload.isSupportedSchema else {
            return .rejectedUnsupportedSchema(payload.schemaVersion)
        }
        let places = WatchSyncCatalog.sanitized(payload.savedPlaces)
        let units = WatchSyncCatalog.sanitized(payload.units)
        let outcome: WatchSyncApplyOutcome
        do {
            outcome = try withStrictStoreLock {
                let priorRevision = (defaults.object(forKey: Keys.syncRevision) as? NSNumber)?.uint64Value ?? 0
                if let priorUpdatedAt = defaults.object(forKey: Keys.syncUpdatedAt) as? Date,
                   !payload.isNewer(thanRevision: priorRevision, updatedAt: priorUpdatedAt) {
                    return .rejectedStale(appliedRevision: priorRevision)
                }
                let priorPlaces = read([WatchSavedPlace].self, key: Keys.savedPlaces) ?? []
                let priorUnits = read(WatchUnits.self, key: Keys.units) ?? .mobileDefault
                var incoming: [String: WatchSavedPlace] = [:]
                for place in places { incoming[place.id] = place }

                let invalidated = priorPlaces.filter { incoming[$0.id] != $0 }.map(\.id)
                try write(places, key: Keys.savedPlaces)
                var unitsChanged = false
                if let units, units != priorUnits {
                    try write(units, key: Keys.units)
                    unitsChanged = true
                }
                defaults.set(NSNumber(value: payload.revision), forKey: Keys.syncRevision)
                defaults.set(payload.updatedAt, forKey: Keys.syncUpdatedAt)
                for placeID in invalidated {
                    defaults.removeObject(forKey: Keys.snapshot(placeID))
                }

                var selectionRemoved = false
                var selectionUpdated = false
                if let selection = read(WatchPlaceSelection.self, key: Keys.selection), !selection.isCurrentLocation {
                    if let entry = incoming[selection.id] {
                        if entry.selection != selection {
                            try write(entry.selection, key: Keys.selection)
                            selectionUpdated = true
                        }
                    } else {
                        selectionRemoved = true
                    }
                }
                return .applied(WatchSyncChange(
                    unitsChanged: unitsChanged,
                    catalogChanged: priorPlaces != places,
                    selectionRemoved: selectionRemoved,
                    selectionUpdated: selectionUpdated,
                    invalidatedPlaceIDs: invalidated
                ))
            }
        } catch {
            return .lockUnavailable
        }
        if case .applied(let change) = outcome {
            if change.unitsChanged {
                NotificationCenter.default.post(name: Self.unitsDidChangeNotification, object: self)
            }
            NotificationCenter.default.post(name: Self.catalogDidChangeNotification, object: self)
        }
        return outcome
    }

    private static func availability(
        of selection: WatchPlaceSelection,
        catalog: [WatchSavedPlace]?
    ) -> WatchSelectionAvailability {
        guard !selection.isCurrentLocation else { return .currentLocation }
        guard let catalog else { return .available }
        return catalog.contains(where: { $0.id == selection.id }) ? .available : .removed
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
            // A late response for a saved place that the phone has since removed or edited never
            // lands in the cache.
            if !snapshot.selection.isCurrentLocation,
               let catalog = read([WatchSavedPlace].self, key: Keys.savedPlaces),
               !catalog.contains(where: { $0.selection == snapshot.selection }) {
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

    /// Whether a request for `selection` + `units` is still wanted: `units` are the active Watch units
    /// and a saved `selection` is listed in the synced catalog with the same request data (before any
    /// sync there is no catalog to compare against). Fails closed when the shared lock is unavailable.
    /// Mirrors the guards of `saveSnapshot`, so a request whose result could never be stored is not sent.
    public func acceptsRequest(for selection: WatchPlaceSelection, units: WatchUnits) -> Bool {
        (try? withStrictStoreLock {
            let activeUnits = read(WatchUnits.self, key: Keys.units) ?? .mobileDefault
            guard units == activeUnits else { return false }
            if !selection.isCurrentLocation,
               let catalog = read([WatchSavedPlace].self, key: Keys.savedPlaces),
               !catalog.contains(where: { $0.selection == selection }) {
                return false
            }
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
    /// - Parameter ownTokens: leases the caller itself holds. An active lease with one of these tokens
    ///   does not block: the caller takes it over (its own older request is being replaced).
    public func tryAcquireInFlightLease(
        for placeID: String,
        identity: String,
        now: Date,
        ttl: TimeInterval = WatchSnapshotStore.defaultInFlightLeaseTTL,
        ownTokens: Set<String> = []
    ) -> WatchInFlightLeaseAcquisition {
        do {
            return try withStrictStoreLock {
                let priorSequence = readSequenceLocked(for: placeID)
                if let existing = try readLeaseLocked(for: placeID),
                   existing.identity == identity,
                   existing.expiresAt > now,
                   !ownTokens.contains(existing.token) {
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
